/* ═══════════════════════════════════════════════════════════════════════
   PABLE — contemporaries.js
   "Who else was alive": the best-known people whose lifetimes cover the
   exact date of the event (born on or before it, died on or after it).

   Source: Wikidata (query.wikidata.org). "Best known" = how many language
   editions of Wikipedia have an article about the person — the same
   measure the impact ranking uses. Only people with an English Wikipedia
   article are kept, so every name links somewhere real.

   Runs in the nightly build and is cached with the rest of the event's
   goodies, so visitors never trigger it. One request at a time, with a pause.
   ═══════════════════════════════════════════════════════════════════════ */
'use strict';
const fetch = require('node-fetch');

const UA = `PableHistoryApp/5.0 (educational${process.env.PABLE_CONTACT ? '; ' + process.env.PABLE_CONTACT : ''})`;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const GAP_MS = 1200;

// ── one request at a time ─────────────────────────────────────────────────
let lane = Promise.resolve();
function queued(fn) {
  const p = lane.then(async () => { await sleep(GAP_MS); return fn(); });
  lane = p.catch(() => {});
  return p;
}

function isoDate(y, m, d) {
  const yy = y < 0 ? '-' + String(-y).padStart(4, '0') : String(y).padStart(4, '0');
  return `${yy}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}T00:00:00Z`;
}
const yearOf = s => { const m = /^(-?\d+)-/.exec(String(s || '')); return m ? +m[1] : null; };

function buildQuery(date, minLinks) {
  return `SELECT ?p ?name ?desc ?b ?d ?s ?img ?art WHERE {
  ?p wdt:P31 wd:Q5 ; wdt:P569 ?b ; wdt:P570 ?d ; wikibase:sitelinks ?s .
  FILTER(?s >= ${minLinks})
  FILTER(?b <= "${date}"^^xsd:dateTime && ?d >= "${date}"^^xsd:dateTime)
  ?art schema:about ?p ; schema:isPartOf <https://en.wikipedia.org/> .
  ?p rdfs:label ?name . FILTER(lang(?name) = "en")
  OPTIONAL { ?p schema:description ?desc . FILTER(lang(?desc) = "en") }
  OPTIONAL { ?p wdt:P18 ?img }
} ORDER BY DESC(?s) LIMIT 60`;
}

async function sparql(query, timeoutMs = 45000, tries = 2) {
  const url = 'https://query.wikidata.org/sparql?format=json&query=' + encodeURIComponent(query);
  let last;
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { timeout: timeoutMs, headers: { 'User-Agent': UA, Accept: 'application/sparql-results+json' } });
      if (r.status === 429) { await sleep(Math.min((+r.headers.get('retry-after') || 20) * 1000, 60000)); last = new Error('HTTP 429'); continue; }
      if (r.status >= 500) { last = new Error('HTTP ' + r.status); await sleep(3000); continue; }
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return (await r.json()).results.bindings;
    } catch (e) { last = e; }
  }
  throw last;
}

// ev: { year, month, day, exclude: [names already shown as key figures] }
async function contemporariesFor(ev, { max = 8, debug } = {}) {
  const y = +ev.year;
  if (!isFinite(y) || !ev.month || !ev.day) return [];
  const date = isoDate(y, ev.month, ev.day);
  const skip = new Set((ev.exclude || []).map(n => String(n).toLowerCase()));
  const tiers = y >= 1500 ? [90, 50, 25] : [50, 30, 15];
  let people = [];
  for (const minLinks of tiers) {
    let rows;
    const t0 = Date.now();
    try { rows = await queued(() => sparql(buildQuery(date, minLinks), ev.fast ? 25000 : 45000, ev.fast ? 1 : 2)); }
    catch (e) { debug && debug.push(`min ${minLinks}: ${e.message} (${Date.now() - t0} ms)`); continue; }
    debug && debug.push(`min ${minLinks}: ${rows.length} rows (${Date.now() - t0} ms)`);
    const seen = new Set(), out = [];
    for (const r of rows) {
      const id = r.p.value;
      if (seen.has(id)) continue; seen.add(id);
      const name = r.name.value;
      if (skip.has(name.toLowerCase()) || /^Q\d+$/.test(name)) continue;
      const by = yearOf(r.b.value), dy = yearOf(r.d.value);
      if (by === null || dy === null) continue;
      if (by > y || dy < y) continue;                        // belt and braces: the query already filters this
      const age = y - by;
      if (age < 5) continue;                                 // a baby is alive, but not much of a contemporary
      out.push({
        name, born: by, died: dy, age,
        desc: r.desc ? r.desc.value : '',
        img: r.img ? r.img.value.replace(/^http:/, 'https:') + '?width=220' : '',
        url: r.art.value, links: +r.s.value
      });
    }
    people = out;
    if (people.length >= max) break;
  }
  return people.slice(0, max);
}


// How fast is Wikidata, and which query shapes does it like? (admin diagnostic)
async function ping() {
  const win = (a, b, min) => `SELECT ?p ?s ?b ?d WHERE {
  ?p wdt:P569 ?b . FILTER(?b >= "${isoDate(a, 1, 1)}"^^xsd:dateTime && ?b < "${isoDate(b, 1, 1)}"^^xsd:dateTime)
  ?p wdt:P31 wd:Q5 ; wdt:P570 ?d ; wikibase:sitelinks ?s . FILTER(?s >= ${min}) } LIMIT 500`;
  const variants = [
    ['any human, LIMIT 1', 'SELECT ?p WHERE { ?p wdt:P31 wd:Q5 } LIMIT 1'],
    ['born 1840-1844, 60+ languages', win(1840, 1845, 60)],
    ['born 1700-1704, 60+ languages', win(1700, 1705, 60)],
    ['born 1676-1775 (a lifetime window), 50+ languages', win(1676, 1776, 50)],
    ['born 1844-1944, 90+ languages', win(1844, 1944, 90)]
  ];
  const out = [];
  for (const [name, q] of variants) {
    const t0 = Date.now();
    try { const rows = await queued(() => sparql(q, 25000, 1)); out.push({ name, ms: Date.now() - t0, rows: rows.length }); }
    catch (e) { out.push({ name, ms: Date.now() - t0, error: e.message }); }
  }
  return out;
}

module.exports = { contemporariesFor, ping, _test: { buildQuery, isoDate, yearOf } };
