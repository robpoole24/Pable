/* ═══════════════════════════════════════════════════════════════════════
   PABLE — overrides.js
   Rob's fixes for a day, kept in data/overrides.json and applied on every
   build of that day, so a mistake caught while checking days ahead stays
   fixed — whatever the automatic choice would have done.

   {
     "days": {
       "02-01": [
         { "year": 2007, "main": "Enhanced Fujita scale" },          lead with this article
         { "year": 1985, "match": "Ortega", "kind": "politics" },   set the kind ("match" picks one event of that year)
         { "year": 1901, "drop": true }                             leave the event out
       ]
     }
   }
   "match" is any words from the event's sentence or one of its article titles; it is needed only when the day has
   more than one event in that year. "main" may be an article the sentence does not link: it is put first.
   ═══════════════════════════════════════════════════════════════════════ */
'use strict';
const fs = require('fs'), path = require('path');
const { KINDS } = require('./eventkinds');

const FILE = path.join(__dirname, 'data', 'overrides.json');
const low = s => String(s || '').replace(/_/g, ' ').toLowerCase().trim();

function load(file = FILE) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')).days || {}; } catch (_) { return {}; }
}

// → { events, notes }: the day's candidate events with its overrides applied, and a line for each override saying
// what it did (or why it could not)
function applyOverrides(events, mm, dd, days = load()) {
  const rules = days[`${mm}-${dd}`] || [];
  const notes = [];
  let out = events.slice();
  for (const r of rules) {
    const year = parseInt(r.year, 10);
    const hits = out.filter(ev => parseInt(ev.year, 10) === year &&
      (!r.match || low(`${ev.text} ${(ev.pages || []).map(p => p.title).join(' ')}`).includes(low(r.match))));
    const what = `${year}${r.match ? ` "${r.match}"` : ''}`;
    if (!hits.length) { notes.push(`${what}: no event found`); continue; }
    if (hits.length > 1) { notes.push(`${what}: ${hits.length} events match, add "match" words to pick one`); continue; }
    const ev = hits[0];
    if (r.drop) { out = out.filter(e => e !== ev); notes.push(`${what}: left out`); continue; }
    let fixed = { ...ev, override: { ...(r.main ? { main: r.main } : {}), ...(r.kind ? { kind: r.kind } : {}) } };
    if (r.main) {
      const pages = ev.pages || [];
      const i = pages.findIndex(p => low(p.title) === low(r.main));
      const page = i >= 0 ? pages[i] : { title: String(r.main).replace(/ /g, '_') };
      fixed.pages = [page, ...pages.filter((_, k) => k !== i)];
      if (pages[0] && low(pages[0].title) !== low(r.main)) fixed.mainPageMovedFrom = String(pages[0].title).replace(/_/g, ' ');
      notes.push(`${what}: main article ${r.main}${i < 0 ? ' (not linked by the sentence)' : ''}`);
    }
    if (r.kind) {
      if (KINDS.includes(r.kind)) { fixed.kind = r.kind; notes.push(`${what}: kind ${r.kind}`); }
      else notes.push(`${what}: "${r.kind}" is not a kind (${KINDS.join(', ')})`);
    }
    out = out.map(e => e === ev ? fixed : e);
  }
  return { events: out, notes };
}

module.exports = { applyOverrides, load, FILE };
