/* ═══════════════════════════════════════════════════════════════════════
   PABLE — contemporaries.js
   "Who else was alive": the best-known people whose lifetimes cover the
   year (and, when the records are precise enough, the day) of an event.

   Why a catalog: Wikidata's query service cannot answer "who was alive on
   this date" quickly (even a 5-year window times out from our server). So
   we build a catalog ONCE and keep it in Redis:

     for every birth year Y:
       1. Wikipedia search  incategory:"Y births"   → the most prominent
          articles for that year, already ranked by popularity
       2. Wikidata lookup BY ID (fast) → birth/death dates, how many
          language editions have an article (our measure of fame),
          description, portrait
       3. keep the best 15 for that year  →  pable:people:v1:Y

   "Alive in year X" is then 110 small reads (births X-110 … X), a filter,
   and a sort. The nightly build never calls Wikipedia or Wikidata for it.
   Building the catalog is a slow, polite, resumable background job
   (admin-started); it picks up again after a restart.
   ═══════════════════════════════════════════════════════════════════════ */
'use strict';
const fetch = require('node-fetch');

const UA = `PableHistoryApp/5.0 (educational${process.env.PABLE_CONTACT ? '; ' + process.env.PABLE_CONTACT : ''})`;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const GAP_MS = 1100;
const KEY = y => `pable:people:v1:${y}`;
const FLAG = 'pable:people:v1:build';
const KEEP_PER_YEAR = 15, MIN_LANGS = 12, MAX_AGE = 110;

// ── one outside request at a time ─────────────────────────────────────────
let lane = Promise.resolve();
function queued(fn) {
  const p = lane.then(async () => { await sleep(GAP_MS); return fn(); });
  lane = p.catch(() => {});
  return p;
}

async function getJSON(url, opts = {}, timeoutMs = 25000, tries = 2) {
  let last;
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { timeout: timeoutMs, ...opts, headers: { 'User-Agent': UA, Accept: 'application/json', ...(opts.headers || {}) } });
      if (r.status === 429) { await sleep(Math.min((+r.headers.get('retry-after') || 20) * 1000, 60000)); last = new Error('HTTP 429'); continue; }
      if (r.status >= 500) { last = new Error('HTTP ' + r.status); await sleep(3000); continue; }
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return await r.json();
    } catch (e) { last = e; }
  }
  throw last;
}

const yearOf = s => { const m = /^[+-]?(\d+)-/.exec(String(s || '')); return m ? (String(s).startsWith('-') ? -m[1] : +m[1]) : null; };
const clean = s => String(s || '').replace(/^\+/, '').replace(/T.*$/, '');
const catName = y => y > 0 ? `${y} births` : `${-y} BC births`;

// 1. Wikipedia: the most prominent people born in year y → [{title, qid}]
async function searchBirths(y) {
  const q = `incategory:"${catName(y)}"`;
  const url = 'https://en.wikipedia.org/w/api.php?action=query&format=json&generator=search&gsrnamespace=0&gsrlimit=50'
    + `&gsrsearch=${encodeURIComponent(q)}&prop=pageprops&ppprop=wikibase_item&redirects=1`;
  const j = await queued(() => getJSON(url));
  const pages = Object.values((j.query && j.query.pages) || {}).sort((a, b) => (a.index || 0) - (b.index || 0));
  return pages.filter(p => p.pageprops && p.pageprops.wikibase_item).map(p => ({ title: p.title, qid: p.pageprops.wikibase_item }));
}

// 2. Wikidata: details for known IDs (a lookup by ID, which the service does quickly)
async function lookup(qids) {
  const out = new Map();
  for (let i = 0; i < qids.length; i += 120) {
    const ids = qids.slice(i, i + 120);
    const query = `SELECT ?p ?name ?desc ?b ?d ?s ?img ?art WHERE {
  VALUES ?p { ${ids.map(q => 'wd:' + q).join(' ')} }
  ?p wdt:P31 wd:Q5 ; wdt:P569 ?b ; wikibase:sitelinks ?s ; rdfs:label ?name . FILTER(lang(?name) = "en")
  OPTIONAL { ?p wdt:P570 ?d }
  OPTIONAL { ?p schema:description ?desc . FILTER(lang(?desc) = "en") }
  OPTIONAL { ?p wdt:P18 ?img }
  OPTIONAL { ?art schema:about ?p ; schema:isPartOf <https://en.wikipedia.org/> }
}`;
    const j = await queued(() => getJSON('https://query.wikidata.org/sparql?format=json', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/sparql-results+json' },
      body: new URLSearchParams({ query }).toString()
    }, 50000, 2));
    for (const r of j.results.bindings) {
      const id = r.p.value.split('/').pop();
      if (out.has(id)) continue;
      out.set(id, {
        n: r.name.value, b: clean(r.b.value), d: r.d ? clean(r.d.value) : null, l: +r.s.value,
        t: r.desc ? r.desc.value : '',
        i: r.img ? r.img.value.replace(/^http:/, 'https:').split('/').pop() : '',      // Commons file name
        u: r.art ? r.art.value : ''
      });
    }
  }
  return out;
}

// one birth year → what we keep
async function buildYear(y, found) {
  const hits = found || await searchBirths(y);
  return hits;
}
function pick(hits, details, y) {
  const rows = [];
  for (const h of hits) {
    const d = details.get(h.qid); if (!d || /^Q\d+$/.test(d.n)) continue;
    const by = yearOf(d.b); if (by !== y) continue;                    // only people really born that year
    if (d.l < MIN_LANGS) continue;
    rows.push(d);
  }
  return rows.sort((a, b) => b.l - a.l).slice(0, KEEP_PER_YEAR);
}

// ── background catalog build (resumable) ──────────────────────────────────
const status = { running: false, from: null, to: null, year: null, done: 0, skipped: 0, people: 0, errors: 0, lastError: '', startedAt: null };
async function buildCatalog(store, from, to) {
  if (status.running) return status;
  Object.assign(status, { running: true, from, to, year: null, done: 0, skipped: 0, people: 0, errors: 0, lastError: '', startedAt: new Date().toISOString() });
  try { await store.set(FLAG, JSON.stringify({ from, to })); } catch (_) {}
  (async () => {
    const years = [];
    for (let y = to; y >= from; y--) if (y !== 0) years.push(y);
    for (let i = 0; i < years.length; i += 5) {
      const batch = [];
      for (const y of years.slice(i, i + 5)) {
        status.year = y;
        let have = null; try { have = await store.get(KEY(y)); } catch (_) {}
        if (have) { status.skipped++; continue; }
        try { batch.push({ y, hits: await searchBirths(y) }); }
        catch (e) { status.errors++; status.lastError = `search ${y}: ${e.message}`; }
      }
      if (!batch.length) continue;
      try {
        const details = await lookup([...new Set(batch.flatMap(b => b.hits.map(h => h.qid)))]);
        for (const b of batch) {
          const rows = pick(b.hits, details, b.y);
          await store.set(KEY(b.y), JSON.stringify(rows));            // an empty list is saved too: "we looked"
          status.done++; status.people += rows.length;
        }
      } catch (e) { status.errors++; status.lastError = `lookup ${batch[0].y}…: ${e.message}`; }
    }
    status.running = false; status.year = null;
    if (!status.errors) { try { await store.del(FLAG); } catch (_) {} }
    console.log(`People catalog build finished: ${status.done} years, ${status.people} people, ${status.errors} errors`);
  })().catch(e => { status.running = false; status.lastError = e.message; });
  return status;
}
async function resumeIfNeeded(store) {
  try { const f = await store.get(FLAG); if (f && !status.running) { const { from, to } = JSON.parse(f); console.log('Resuming people catalog build', from, to); buildCatalog(store, from, to); } } catch (_) {}
}

// ── the lookup used by the nightly build ──────────────────────────────────
// ev: { year, month, day, exclude: [names already shown as key figures] }
async function contemporariesFor(ev, store, { max = 8, debug } = {}) {
  const y = +ev.year;
  if (!isFinite(y) || y === 0) return [];
  const years = []; for (let by = y - MAX_AGE; by <= y; by++) if (by !== 0) years.push(by);
  const raw = await Promise.all(years.map(by => store.get(KEY(by)).catch(() => null)));
  const covered = raw.filter(r => r !== null && r !== undefined).length;
  debug && debug.push(`catalog covers ${covered} of ${years.length} birth years (${years[0]}–${years[years.length - 1]})`);
  if (covered < years.length * 0.6) return [];                      // not built for this era yet → hide the section
  const skip = new Set((ev.exclude || []).map(n => String(n).toLowerCase()));
  const md = (ev.month && ev.day) ? `${String(ev.month).padStart(2, '0')}-${String(ev.day).padStart(2, '0')}` : null;
  let people = [];
  for (const r of raw) { if (!r) continue; try { people.push(...JSON.parse(r)); } catch (_) {} }
  people = people.filter(p => {
    if (skip.has(p.n.toLowerCase())) return false;
    const by = yearOf(p.b), dy = p.d ? yearOf(p.d) : 9999;
    if (by === null || by > y || dy < y) return false;
    // when the event year is a birth/death year, use the day too — but only if the record has a real day (not a bare "01-01")
    const bmd = p.b.slice(-5), dmd = p.d ? p.d.slice(-5) : null;
    if (md && by === y && bmd !== '01-01' && bmd > md) return false;
    if (md && dy === y && dmd && dmd !== '01-01' && dmd < md) return false;
    return y - by >= 5;
  });
  // Not just the most famous names (it would be the same presidents for decades). Three groups, each a mix of fields,
  // picked with a seed from the event so every page differs but a page stays the same between visits:
  //   prime — one each from music, film, sport, science, writing, art, business… (at most one politician or royal)
  //   young — children then, famous later ("Billie Eilish was 6")
  //   elder — the oldest famous people still living
  const rnd = seeded(`${y}-${md || ''}-${ev.seed || ''}`);
  const out = (p, group) => ({
    name: p.n, born: yearOf(p.b), died: p.d ? yearOf(p.d) : null, age: y - yearOf(p.b), group, field: fieldOf(p.t),
    desc: String(p.t || '').replace(/\s*\(\s*\d{3,4}\s*[–-]\s*\d{0,4}\s*\)/g, '').trim(), links: p.l,
    img: p.i ? `https://commons.wikimedia.org/wiki/Special:FilePath/${p.i}?width=250` : '',
    url: p.u || `https://en.wikipedia.org/wiki/${encodeURIComponent(p.n.replace(/ /g, '_'))}`
  });
  const age = p => y - yearOf(p.b);
  const byFame = a => a.sort((x, z) => z.l - x.l);
  // pick n from the best few, by chance (the best are likelier)
  const choose = (list, n, pool = 12) => { const top = byFame(list.slice()).slice(0, Math.max(pool, n)); const got = []; while (got.length < n && top.length) got.push(top.splice(Math.floor(rnd() * rnd() * top.length), 1)[0]); return got; };
  const young = choose(people.filter(p => age(p) >= 5 && age(p) <= 15), 3, 15);
  const elder = choose(people.filter(p => age(p) >= 80), 2, 8);
  const taken = new Set([...young, ...elder]);
  const grown = people.filter(p => !taken.has(p) && age(p) > 15 && age(p) < 80);
  const fields = {}; for (const p of grown) (fields[fieldOf(p.t)] = fields[fieldOf(p.t)] || []).push(p);
  const order = Object.keys(fields).filter(f => f !== 'politics' && f !== 'other').sort(() => rnd() - 0.5);
  const prime = [];
  for (const f of order) { if (prime.length >= max - 3) break; prime.push(...choose(fields[f], 1, 4)); }
  for (const f of ['other', 'politics']) if (fields[f] && prime.length < max - 2) prime.push(...choose(fields[f], 1, 6));
  debug && debug.push(`picked ${prime.length} in their prime (${prime.map(p => fieldOf(p.t)).join(', ')}), ${young.length} young, ${elder.length} elder`);
  return [...prime.map(p => out(p, 'prime')), ...young.map(p => out(p, 'young')), ...elder.map(p => out(p, 'elder'))];
}

// a field from the Wikidata description: "American singer, songwriter…" → music
const FIELDS = [
  ['politics', /\b(politician|president|prime minister|king|queen|monarch|emperor|empress|statesman|stateswoman|chancellor|dictator|prince|princess|duke|duchess|royal|pope|senator|governor|diplomat|first lady|sultan|tsar|shah)\b/i],
  ['music', /\b(singer|musician|composer|rapper|songwriter|guitarist|pianist|violinist|conductor|drummer|band|opera)\b/i],
  ['screen', /\b(actor|actress|film|director|comedian|television|presenter|screenwriter|animator|filmmaker)\b/i],
  ['sport', /\b(footballer|player|athlete|boxer|tennis|cricketer|racing|driver|golfer|swimmer|basketball|baseball|wrestler|cyclist|skier|sprinter|chess|olympic|mountaineer)\b/i],
  ['science', /\b(physicist|chemist|scientist|mathematician|biologist|astronomer|inventor|engineer|physician|economist|psychologist|naturalist|geologist|astronaut|cosmonaut|computer)\b/i],
  ['writing', /\b(writer|novelist|poet|author|playwright|journalist|philosopher|historian|essayist)\b/i],
  ['art', /\b(painter|sculptor|artist|architect|photographer|designer|illustrator|cartoonist|fashion)\b/i],
  ['business', /\b(businessman|businesswoman|entrepreneur|industrialist|founder|banker|investor|inventor)\b/i],
  ['faith', /\b(priest|bishop|cardinal|theologian|rabbi|imam|saint|nun|monk|preacher|missionary)\b/i],
  ['military', /\b(general|admiral|soldier|military|officer|commander)\b/i],
  ['exploration', /\b(explorer|aviator|navigator|pilot)\b/i],
];
const fieldOf = d => (FIELDS.find(([, re]) => re.test(d || '')) || ['other'])[0];
// small seeded random (mulberry32), so a page's picks stay put between visits but differ between events
function seeded(str) { let h = 1779033703; for (const c of String(str)) h = Math.imul(h ^ c.charCodeAt(0), 3432918353), h = (h << 13) | (h >>> 19);
  return () => { h |= 0; h = (h + 0x6D2B79F5) | 0; let t = Math.imul(h ^ (h >>> 15), 1 | h); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

// one birth year, end to end, with timings (admin diagnostic; saves nothing unless asked)
async function testYear(y, store, save) {
  const t = {}; let t0 = Date.now();
  const hits = await searchBirths(y); t.searchMs = Date.now() - t0; t0 = Date.now();
  const details = await lookup(hits.map(h => h.qid)); t.lookupMs = Date.now() - t0;
  const rows = pick(hits, details, y);
  if (save && store) await store.set(KEY(y), JSON.stringify(rows));
  return { year: y, candidates: hits.length, detailed: details.size, kept: rows.length, ...t, saved: !!save,
           people: rows.map(r => `${r.n} (${r.b.slice(0, 4)}–${r.d ? r.d.slice(0, 4) : ''}) langs=${r.l} img=${!!r.i} — ${r.t}`) };
}

function getStatus() { return { ...status }; }
module.exports = { contemporariesFor, buildCatalog, resumeIfNeeded, testYear, getStatus, _test: { catName, yearOf, pick, KEY, fieldOf, seeded } };
