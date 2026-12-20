/* ═══════════════════════════════════════════════════════════════════════
   PABLE — newspapers.js
   Period newspaper pages that actually report the event, with the spot on
   the page marked.

   How it works (Library of Congress — Chronicling America, 1770–1963):
     1. Search only the days right after the event, for the event's own
        distinctive words (a person's surname + the event word, say).
     2. For each candidate page, ask the Library's word-coordinates service
        where those words sit on the page.
     3. Keep the page only if ALL the words appear close together (an
        article, not a stray mention). Mark them, and crop to that area.
   Polite by design: one request at a time, a pause between them, and a
   back-off when the Library asks us to slow down — loc.gov blocks clients
   that burst.
   ═══════════════════════════════════════════════════════════════════════ */
'use strict';
const fetch = require('node-fetch');

const UA = `PableHistoryApp/5.0 (educational${process.env.PABLE_CONTACT ? '; ' + process.env.PABLE_CONTACT : ''})`;
const enc = encodeURIComponent;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const GAP_MS = 800;

// ── Rate-limited GET ──────────────────────────────────────────────────────
// Two lanes at most, each pausing between its own requests. The Library's full-text search takes 30–40 s,
// so one lane would stretch the nightly build; two stays well inside their limits and is still gentle.
const LANES = 2;
const lanes = Array.from({ length: LANES }, () => Promise.resolve());
let nextLane = 0;
function locGet(url, tries = 2, timeoutMs = 90000, as = 'json', laneSet = null) {
  const L = laneSet || { lanes, n: () => nextLane++ };
  const run = async () => {
    let last;
    for (let i = 0; i < tries; i++) {
      await sleep(GAP_MS);
      try {
        const r = await fetch(url, { timeout: timeoutMs, headers: { 'User-Agent': UA, Accept: as === 'json' ? 'application/json' : '*/*' } });
        if (r.status === 429) { await sleep(Math.min((+r.headers.get('retry-after') || 30) * 1000, 90000)); last = new Error('HTTP 429'); continue; }
        if (r.status >= 500) { last = new Error(`HTTP ${r.status}`); await sleep(2000 * (i + 1)); continue; }
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        if (as === 'text') return await r.text();
        if (as === 'buffer') return { type: r.headers.get('content-type') || '', data: await r.buffer() };
        return await r.json();
      } catch (e) { last = e; if (/HTTP 4\d\d/.test(e.message) && !/429/.test(e.message)) throw e; }
    }
    throw last;
  };
  const k = L.n() % L.lanes.length;
  const p = L.lanes[k].then(run, run);
  L.lanes[k] = p.catch(() => {});    // one failure must not stall the lane
  return p;
}
// Pictures and text files are quick; they get their own two lanes so they never wait behind a 40-second search
const fileLanes = { lanes: [Promise.resolve(), Promise.resolve()], i: 0, n() { return this.i++; } };
const locFile = (url, as, timeoutMs = 60000) => locGet(url, 3, timeoutMs, as, fileLanes);

// ── Which words to look for ───────────────────────────────────────────────
const STOP = new Set(('the of and in on at to for from with by a an is was were are be been into over after before during their his her its that this these those which who whom '
  + 'first second third great new old north south east west united states state states city town king queen emperor president prince duke lord general '
  + 'wikipedia event events day days year years history historical').split(' '));
const lastName = n => String(n || '').replace(/\(.*?\)/g, '').trim().split(/\s+/).filter(Boolean).pop() || '';
const clean = w => String(w).toLowerCase().replace(/[^a-z]/g, '');

// Words that name a KIND of event, and words too common to identify one
const EVENT_WORDS = new Set(['battle', 'siege', 'treaty', 'assassination', 'massacre', 'capture', 'surrender', 'coronation', 'execution', 'eruption', 'earthquake',
  'explosion', 'disaster', 'sinking', 'fire', 'flood', 'strike', 'riot', 'raid', 'rebellion', 'revolt', 'coup', 'election', 'declaration', 'invasion', 'launch', 'flight',
  'crash', 'wreck', 'storm', 'hurricane', 'tornado', 'epidemic', 'abdication', 'resignation', 'inauguration', 'armistice', 'trial', 'death', 'funeral']);
const WEAK = new Set(['american', 'british', 'english', 'french', 'german', 'russian', 'spanish', 'italian', 'civil', 'revolution', 'revolutionary', 'world', 'national', 'royal',
  'imperial', 'federal', 'colonial', 'party', 'brothers', 'company', 'army', 'navy', 'forces', 'union', 'empire', 'kingdom', 'republic']);

// Up to a few queries (each: 2–3 words that must ALL appear), most precise first.
// A query always needs at least one DISTINCTIVE word (a name), not just "battle" or "american".
function queryTerms({ title = '', text = '', people = [] }) {
  const b = broadQueryTerms({ title, text }); if (b) return b;
  const t = String(title).replace(/_/g, ' ').replace(/\(.*?\)/g, '');
  const titleWords = t.split(/[\s,–—-]+/).filter(Boolean);
  const proper = titleWords.filter(w => /^[A-Z]/.test(w)).map(clean).filter(w => w.length >= 3 && !STOP.has(w) && !EVENT_WORDS.has(w));
  const lower = titleWords.map(clean).filter(w => w.length >= 5);
  const eventWord = lower.find(w => EVENT_WORDS.has(w));
  const strong = w => w && !WEAK.has(w) && !EVENT_WORDS.has(w) && !STOP.has(w);
  const surnames = people.map(lastName).map(clean).filter(strong);
  // "Battle of Fredericksburg", "Siege of Orléans" …  — the sentence often names the specific thing
  const named = [];
  for (const m of String(text).matchAll(/\b(Battle|Siege|Treaty|Capture|Fall|Sack|Massacre|Raid|Surrender|Defeat) of (?:the )?([A-Z][a-zA-Z]+(?: [A-Z][a-zA-Z]+)?)/g))
    named.push({ kind: clean(m[1]) === 'defeat' ? 'battle' : clean(m[1]), name: clean(m[2].split(' ').pop()) });
  const qs = [];
  const add = arr => {
    const q = [...new Set(arr.filter(Boolean))].slice(0, 3);
    if (q.length >= 2 && q.some(strong) && !qs.some(x => x.join() === q.join())) qs.push(q);
  };
  for (const n of named) if (strong(n.name)) add([n.name, n.kind]);
  if (proper.length && eventWord) add([proper[proper.length - 1], eventWord]);
  if (surnames[0] && eventWord) add([surnames[0], eventWord]);
  if (proper.length >= 2) add(proper.slice(-3).filter(strong));
  if (surnames[0] && proper.length && surnames[0] !== proper[proper.length - 1]) add([surnames[0], proper[proper.length - 1]]);
  if (proper.length === 1 && strong(proper[0]) && !eventWord) { const w = lower.find(x => x !== proper[0] && !STOP.has(x)); if (w) add([proper[0], w]); }
  return qs.slice(0, 2);
}
// On-this-day entries often read "World War I: The Serbian Army recaptures Belgrade …". The page they link is the
// whole war, which no single newspaper page is "about". The sentence after the colon names the actual event,
// so search for its own names: the place first (Belgrade, Guadalcanal), not nationality words (Serbian).
const BROAD_TITLE = /^(world war (i|ii|one|two)|(the )?(\w+ ){0,3}(war|wars|revolution|campaign|crusade|front|theatre|theater)|cold war)$/i;
const DEMONYM = /(ian|ish|ese|ean|ic|an)$|^(austro|anglo|franco|russo|sino|greco|italo|german|dutch)$/;
function broadQueryTerms({ title = '', text = '' }) {
  const t = String(title).replace(/_/g, ' ').replace(/\(.*?\)/g, '').trim();
  const m = /^([^:]{3,60}):\s+(.+)$/.exec(String(text));
  const broad = BROAD_TITLE.test(t) || (m && clean(m[1]) === clean(t));
  if (!broad) return null;
  const body = m ? m[2] : String(text);
  const words = body.split(/[\s,–—-]+/).filter(Boolean);
  const strong = w => w && w.length >= 4 && !WEAK.has(w) && !EVENT_WORDS.has(w) && !STOP.has(w);
  const props = [...new Set(words.filter((w, i) => /^[A-Z]/.test(w) && i > 0 || (i === 0 && /^[A-Z][a-z]+$/.test(w) && !STOP.has(clean(w)))).map(clean))].filter(strong);
  if (!props.length) return [];
  // places and names before nationality words; later in the sentence breaks ties (the object of the action)
  const ranked = props.map((w, i) => ({ w, s: (DEMONYM.test(w) ? 0 : 10) + i })).sort((a, b) => b.s - a.s).map(x => x.w);
  const best = ranked[0];
  const eventWord = words.map(clean).find(w => EVENT_WORDS.has(w));
  const unit = words.map(clean).find(w => ['army', 'navy', 'forces', 'fleet', 'troops'].includes(w));
  const qs = [];
  const add = q => { q = [...new Set(q.filter(Boolean))]; if (q.length >= 2 && !qs.some(x => x.join() === q.join())) qs.push(q); };
  if (eventWord) add([best, eventWord]);
  if (unit) add([best, unit]);
  add([best, ranked[1]]);
  return qs.slice(0, 2);
}

// ── How long after the event do papers report it? ─────────────────────────
function windowDays(year) { return year <= 1810 ? 60 : year <= 1850 ? 21 : year <= 1900 ? 10 : 7; }
const iso = d => d.toISOString().slice(0, 10);
function dateRange(year, month, day) {
  const start = new Date(Date.UTC(year, month - 1, day));
  const end = new Date(start.getTime() + windowDays(year) * 86400000);
  return [iso(start), iso(end)];
}

// ── Find where on the page the words cluster ──────────────────────────────
// resp: { width, height, searchTerms: { word: [[x,y,w,h], …] } } in the page's own pixels.
// terms: the query words. Every word must appear (any form, e.g. assassination/assassinated) in the cluster.
function analyze(resp, terms, { winW = 0.42, winH = 0.32 } = {}) {
  const W = +resp.width, H = +resp.height;
  if (!W || !H) return null;
  const fam = t => t.slice(0, Math.min(t.length, 6));
  const hits = [];
  for (const [word, boxes] of Object.entries(resp.searchTerms || {})) {
    const fi = terms.findIndex(t => word.startsWith(fam(t)));
    if (fi < 0) continue;
    for (const b of boxes) hits.push({ f: fi, x: b[0] / W, y: b[1] / H, w: b[2] / W, h: b[3] / H });
  }
  let best = null;
  for (const a of hits) {
    const x0 = Math.max(0, a.x - 0.04), y0 = Math.max(0, a.y - 0.04);
    const inside = hits.filter(h => h.x >= x0 && h.x + h.w <= x0 + winW && h.y >= y0 && h.y + h.h <= y0 + winH);
    const fams = new Set(inside.map(h => h.f));
    if (fams.size < terms.length) continue;                 // every word must be here
    const score = inside.length + 3 * fams.size;
    if (!best || score > best.score) best = { score, inside };
  }
  if (!best || best.inside.length < terms.length + 1) return null;   // a single stray mention is not an article
  const xs = best.inside.map(h => h.x), ys = best.inside.map(h => h.y);
  const x1 = Math.max(...best.inside.map(h => h.x + h.w)), y1 = Math.max(...best.inside.map(h => h.y + h.h));
  let rx = Math.min(...xs) - 0.06, ry = Math.min(...ys) - 0.07, rx1 = x1 + 0.06, ry1 = y1 + 0.07;
  const minW = 0.36, minH = 0.24;
  if (rx1 - rx < minW) { const c = (rx + rx1) / 2; rx = c - minW / 2; rx1 = c + minW / 2; }
  if (ry1 - ry < minH) { const c = (ry + ry1) / 2; ry = c - minH / 2; ry1 = c + minH / 2; }
  rx = Math.max(0, rx); ry = Math.max(0, ry); rx1 = Math.min(1, rx1); ry1 = Math.min(1, ry1);
  const r4 = n => Math.round(n * 10000) / 10000;
  return {
    score: best.score,
    hl: best.inside.map(h => ({ x: r4(h.x), y: r4(h.y), w: r4(h.w), h: r4(h.h) })),
    region: { x: r4(rx * 100), y: r4(ry * 100), w: r4((rx1 - rx) * 100), h: r4((ry1 - ry) * 100) }
  };
}

// ── Tidy up a search result ───────────────────────────────────────────────
function paperName(title) {
  return String(title || '').replace(/^Image \d+ of /, '').replace(/,\s*[A-Z][a-z]+ \d{1,2}, \d{4}.*$/, '').replace(/\s+\[.*?\]\)/, ')').trim();
}
const cap = s => String(s || '').replace(/\b[a-z]/g, c => c.toUpperCase());
function prettyDate(d) {
  const t = new Date(d + 'T00:00:00Z'); if (isNaN(t)) return d || '';
  return t.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}
const iiifBase = r => { const u = (r.image_url || []).find(x => /iiif/.test(x)); return u ? u.split('/full/')[0] : null; };
const cleanSnippet = s => String(s || '').replace(/\[\[\/?tag\]\]/g, '').replace(/\s+/g, ' ').replace(/^\W+/, '').trim().slice(0, 260);


// ── The article itself, as text ───────────────────────────────────────────
// Each page has an ALTO layout file: every text block with its position. Keep the blocks inside the highlighted
// story, in reading order (column by column, top to bottom). It is the Library's machine reading of the scan,
// so some words come out garbled, but it can be read, enlarged and read aloud.
const decodeXml = s => String(s || '').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
function altoUrl(wordCoordinatesUrl) {
  try { const seg = new URL(wordCoordinatesUrl).searchParams.get('segment'); return seg ? `https://tile.loc.gov/storage-services${seg}` : null; } catch (_) { return null; }
}
function articleFromAlto(xml, region) {
  const page = /<Page\b[^>]*\bWIDTH="([\d.]+)"[^>]*\bHEIGHT="([\d.]+)"/.exec(xml) || /<Page\b[^>]*\bHEIGHT="([\d.]+)"[^>]*\bWIDTH="([\d.]+)"/.exec(xml);
  if (!page || !region) return '';
  let W = +page[1], H = +page[2];
  if (/<Page\b[^>]*\bHEIGHT="[\d.]+"[^>]*\bWIDTH=/.test(xml) && !/<Page\b[^>]*\bWIDTH="[\d.]+"[^>]*\bHEIGHT=/.test(xml)) { const t = W; W = H; H = t; }
  const pad = 2;                                        // percent of the page
  const x0 = (region.x - pad) / 100 * W, x1 = (region.x + region.w + pad) / 100 * W;
  const y0 = (region.y - pad) / 100 * H, y1 = (region.y + region.h + pad) / 100 * H;
  const blocks = [];
  for (const m of xml.matchAll(/<TextBlock\b([^>]*)>([\s\S]*?)<\/TextBlock>/g)) {
    const at = k => { const r = new RegExp(`\\b${k}="([\\d.]+)"`).exec(m[1]); return r ? +r[1] : NaN; };
    const bx = at('HPOS'), by = at('VPOS'), bw = at('WIDTH'), bh = at('HEIGHT');
    const cx = bx + bw / 2, cy = by + bh / 2;
    if (!(cx >= x0 && cx <= x1 && cy >= y0 && cy <= y1)) continue;
    const lines = [];
    for (const ln of m[2].matchAll(/<TextLine\b[^>]*>([\s\S]*?)<\/TextLine>/g)) {
      const words = [...ln[1].matchAll(/<String\b[^>]*\bCONTENT="([^"]*)"/g)].map(w => decodeXml(w[1]));
      const hyp = /<HYP\b/.test(ln[1]);
      if (words.length) lines.push({ text: words.join(' '), hyp });
    }
    let text = '';
    for (const l of lines) text += /-$/.test(l.text) ? l.text.slice(0, -1) : l.text + (l.hyp ? '' : ' ');
    text = text.replace(/-\s*$/, '').replace(/(\w)- (\w)/g, '$1$2').replace(/\s+/g, ' ').trim();
    if (text.length > 2) blocks.push({ x: bx, y: by, w: bw, text });
  }
  if (!blocks.length) return '';
  // reading order: columns left to right (blocks whose left edges are close share a column), then top to bottom
  const colW = Math.max(...blocks.map(b => b.w)) * 0.5;
  blocks.sort((a, b) => (Math.round(a.x / colW) - Math.round(b.x / colW)) || (a.y - b.y));
  return blocks.map(b => b.text).join('\n\n').slice(0, 12000);
}
// Every page of the same issue, so a reader can turn the pages
async function issuePages(r) {
  const issue = (r.segmentof || [])[0] || (r.url || '').split('?')[0];
  if (!issue) return [];
  const d = await locFile(`${issue.replace(/^http:/, 'https:')}${issue.includes('?') ? '&' : '?'}fo=json`, 'text', 45000);
  const ids = [...new Set([...String(d).matchAll(/service:ndnp:[\w:.-]+?:\d{4}(?=\/|")/g)].map(m => m[0]))];
  return ids.sort().slice(0, 40).map(id => `https://tile.loc.gov/image-services/iiif/${id}`);
}

// ── Pictures, kept on our own server ──────────────────────────────────────
// The Library's image server is slow for big crops and sometimes refuses a burst. Pictures are fetched once (during
// the nightly build, or the first time someone opens them), kept on disk, and served from here.
const fs = require('fs'), path = require('path'), crypto = require('crypto'), os = require('os');
const IMG_DIR = path.join(os.tmpdir(), 'pable-np-img');
try { fs.mkdirSync(IMG_DIR, { recursive: true }); } catch (_) {}
const IMG_OK = /^https:\/\/tile\.loc\.gov\/image-services\/iiif\/service:ndnp:[\w:.-]+\/(full|pct:[\d.,]+)\/(!\d+,\d+|pct:[\d.]+|\d+,)\/0\/default\.jpg$/;
// Internet Archive page pictures (see iapapers.js), at the two widths the page asks for
const IA_IMG_OK = /^https:\/\/archive\.org\/download\/[\w.-]+\/page\/n\d+_w(1200|2400)\.jpg$/;
const imgFile = u => path.join(IMG_DIR, crypto.createHash('sha1').update(u).digest('hex') + '.jpg');
const imgBusy = new Map();
async function cachedImage(u) {
  if (!IMG_OK.test(u) && !IA_IMG_OK.test(u)) return null;
  const f = imgFile(u);
  try { return fs.readFileSync(f); } catch (_) {}
  if (imgBusy.has(u)) return imgBusy.get(u);
  const p = (async () => {
    const r = await locFile(u, 'buffer', 90000);
    if (!/^image\//.test(r.type) || !r.data?.length) throw new Error('not an image');
    try { fs.writeFileSync(f, r.data); } catch (_) {}
    // keep the folder from growing without end: about 600 pictures
    try { const all = fs.readdirSync(IMG_DIR); if (all.length > 600) all.map(n => ({ n, t: fs.statSync(path.join(IMG_DIR, n)).mtimeMs })).sort((a, b) => a.t - b.t).slice(0, all.length - 500).forEach(x => fs.unlinkSync(path.join(IMG_DIR, x.n))); } catch (_) {}
    return r.data;
  })().finally(() => imgBusy.delete(u));
  imgBusy.set(u, p);
  return p;
}
// The sizes the page asks for (kept in step with newsImg() in public/app.js)
function npImageUrls(p) {
  if (p.pageImg) return [`${p.pageImg}_w1200.jpg`];
  if (!p.iiif) return [];
  const out = [`${p.iiif}/full/!1200,1800/0/default.jpg`];
  if (p.region) { const r = p.region; out.unshift(`${p.iiif}/pct:${r.x.toFixed(2)},${r.y.toFixed(2)},${r.w.toFixed(2)},${r.h.toFixed(2)}/!1400,1400/0/default.jpg`); }
  return out;
}
async function warmImages(papers) {
  for (const p of papers) for (const u of npImageUrls(p)) { try { await cachedImage(u); } catch (_) {} }
}

// ── Public: papers that report this event ─────────────────────────────────
// ev: { year, month, day, title (Wikipedia page title), text (event sentence), people: [names] }
async function newspapersFor(ev, { max = 10, debug = null } = {}) {
  const year = +ev.year;
  if (!(year >= 1770 && year <= 1963) || !ev.month || !ev.day) return [];
  const queries = queryTerms(ev);
  debug?.push(`queries: ${JSON.stringify(queries)}`);
  const [d0, d1] = dateRange(year, +ev.month, +ev.day);
  const found = [], seen = new Set();
  for (const terms of queries) {
    if (found.length >= max) break;
    let results = [];
    try {
      const d = await locGet(`https://www.loc.gov/collections/chronicling-america/?q=${enc(terms.join(' '))}&dates=${d0}/${d1}&fo=json&c=20&dl=page&at=results,pagination`);
      results = d.results || [];
    } catch (e) { debug?.push(`search ${terms.join('+')}: ${e.message}`); continue; }
    debug?.push(`search ${terms.join('+')} ${d0}..${d1}: ${results.length} pages`);
    for (const r of results) {
      if (found.length >= max) break;
      const key = `${r.number_lccn?.[0]}|${r.date}`;
      if (!r.word_coordinates_url || seen.has(key)) continue;
      seen.add(key);
      try {
        const base = r.word_coordinates_url.split('&q=')[0];
        const resp = await locGet(`${base}&q=${enc(terms.join(' '))}&relevant_snippet=1`, 2, 45000);
        const entry = Object.values(resp)[0];
        const a = entry && analyze(entry, terms);
        if (!a) { debug?.push(`  skip ${key}: words not together`); continue; }
        let article = '', pages = [];
        const alto = altoUrl(r.word_coordinates_url);
        if (alto) { try { article = articleFromAlto(await locFile(alto, 'text', 45000), a.region); } catch (e) { debug?.push(`  text ${key}: ${e.message}`); } }
        try { pages = await issuePages(r); } catch (e) { debug?.push(`  pages ${key}: ${e.message}`); }
        const here = iiifBase(r);
        found.push({
          article, pages, page: Math.max(0, pages.indexOf(here)),
          url: r.url, paper: paperName(r.title), place: [cap(r.location_city?.[0]), cap(r.location_state?.[0])].filter(Boolean).join(', '),
          date: prettyDate(r.date), isoDate: r.date, snippet: cleanSnippet(entry.relevant_snippet), iiif: iiifBase(r),
          hl: a.hl, region: a.region, score: a.score + (r.date === d0 ? 2 : 0), terms
        });
        debug?.push(`  keep ${key}: ${a.hl.length} marks, ${article.length} characters of text, ${pages.length} pages`);
      } catch (e) { debug?.push(`  words ${key}: ${e.message}`); }
    }
    if (found.length >= 6) break;      // the most precise query already found plenty
  }
  const out = found.sort((a, b) => b.score - a.score || a.isoDate.localeCompare(b.isoDate)).slice(0, max);
  if (!debug) await warmImages(out);            // nightly build: have the pictures ready before anyone asks
  return out;
}

async function ping() {
  const variants = {
    'tiny search (c=1, results only)': 'https://www.loc.gov/collections/chronicling-america/?q=lincoln&dates=1865-04-15/1865-04-25&fo=json&c=1&dl=page&at=results,pagination',
    'same, no trimming':               'https://www.loc.gov/collections/chronicling-america/?q=lincoln&dates=1865-04-15/1865-04-25&fo=json&c=1',
    'site root':                       'https://www.loc.gov/?fo=json&at=pagination'
  };
  const out = {};
  for (const [name, url] of Object.entries(variants)) {
    const t0 = Date.now();
    try {
      const r = await fetch(url, { timeout: 40000, headers: { 'User-Agent': UA, Accept: 'application/json' } });
      const body = await r.text();
      out[name] = { status: r.status, ms: Date.now() - t0, bytes: body.length, retryAfter: r.headers.get('retry-after'), server: r.headers.get('server') };
    } catch (e) { out[name] = { error: e.message.slice(0, 120), ms: Date.now() - t0 }; }
  }
  return out;
}

module.exports = { newspapersFor, ping, cachedImage, warmImages, _test: { analyze, queryTerms, dateRange, paperName, windowDays, articleFromAlto, altoUrl } };
