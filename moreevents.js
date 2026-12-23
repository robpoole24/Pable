// ─── More events than Wikipedia's day list ───────────────────────────────────
// Wikipedia's "On this day" list (40–60 lines, heavy on wars and rulers) used to be the only source of candidates.
// Two more sources now join it, in the same shape ({ text, year, pages: [Wikipedia summary] }), so everything
// downstream (impact scoring, goodies) treats them alike:
//   1. The hand-picked calendar (data/event-calendar.json): crimes, fairs, openings, films, sports, oddities.
//      Each entry is checked against its Wikipedia article: if the article doesn't give that date, it is skipped.
//   2. Wikidata: things dated to this month and day — openings, fairs, crimes, disasters, launches, sporting events —
//      popular enough to have articles in many languages.
const fs = require('fs'), path = require('path');
const S = require('./sources');
const { getJSON, sparql } = S._lib;
const { kindOf } = require('./eventkinds');

const enc = encodeURIComponent;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

let calendarCache = null;
function calendar() {
  if (!calendarCache) {
    try { calendarCache = JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'event-calendar.json'), 'utf8')).events || []; }
    catch (e) { S.note?.('calendar', e.message); calendarCache = []; }
  }
  return calendarCache;
}

const summary = title => getJSON(`https://en.wikipedia.org/api/rest_v1/page/summary/${enc(String(title).replace(/ /g, '_'))}`);
async function articleText(title) {
  const d = await getJSON(`https://en.wikipedia.org/w/api.php?action=query&prop=extracts&explaintext=1&redirects=1&format=json&formatversion=2&titles=${enc(title)}`);
  return d.query?.pages?.[0]?.extract || '';
}
// Does the article give this date? "July 22, 1991", "22 July 1991", "August 15–18, 1969"
function givesDate(text, year, month, day) {
  // any kind of space (Wikipedia often puts a non-breaking one between month and day), "15–18" or "15 to 18", "22nd"
  const M = MONTHS[month - 1], d = `${day}(?:st|nd|rd|th)?`, range = '(?:\\s*(?:[–—-]|to|and)\\s*\\d{1,2}(?:st|nd|rd|th)?)?', sp = '[\\s\\u00a0\\u202f]+';
  return new RegExp(`\\b${M}${sp}${d}${range},?${sp}${year}\\b|\\b${d}${range}${sp}${M},?${sp}${year}\\b`).test(text);
}
const firstSentence = s => { const m = /^(.{40,260}?[.!?])(\s|$)/.exec(String(s || '').replace(/\s+/g, ' ').trim()); return m ? m[1] : String(s || '').slice(0, 220); };

// ── 1. The hand-picked calendar ─────────────────────────────────────────
async function calendarEvents(month, day, { debug = null } = {}) {
  const md = `${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const out = [];
  for (const c of calendar().filter(c => c.date === md)) {
    try {
      const [page, text] = await Promise.all([summary(c.title), articleText(c.title)]);
      if (!page?.title || page.type === 'disambiguation') { debug?.push(`calendar ${c.title}: no article`); continue; }
      if (!givesDate(text, c.year, month, day)) { debug?.push(`calendar ${c.title}: article doesn't give ${md}-${c.year}, skipped`); continue; }
      out.push({ text: c.text || firstSentence(page.extract), year: c.year, pages: [page], kind: c.kind, pick: true, archive: c.archive || [], source: 'calendar' });
      debug?.push(`calendar ${c.title}: ok`);
    } catch (e) { debug?.push(`calendar ${c.title}: ${e.message}`); }
  }
  return out;
}

// ── 2. Wikidata: things dated to this day ───────────────────────────────
// Classes by kind. Only items that are directly one of these (not every subclass) keep the query fast.
const WD_CLASSES = {
  crime:    ['Q132821', 'Q750215', 'Q2223653', 'Q83267', 'Q53706', 'Q318296', 'Q3882219', 'Q1139665'],   // murder, mass murder, terrorist attack, crime, robbery, kidnapping, assassination, mass shooting
  openings: ['Q172754', 'Q194195', 'Q2416723', 'Q464980', 'Q12280', 'Q483110', 'Q11303'],             // world's fair, amusement park, theme park, exhibition, bridge, stadium, skyscraper
  disaster: ['Q3839081', 'Q8065', 'Q7944', 'Q744913', 'Q8068', 'Q906512', 'Q1371150', 'Q2252077'],    // disaster, natural disaster, earthquake, aviation accident, flood, shipwreck, explosion, fire
  science:  ['Q5916', 'Q2133344', 'Q752783', 'Q1371849'],                                              // spaceflight, space mission, human spaceflight, space probe
  sports:   ['Q16510064', 'Q500834', 'Q18608583'],                                                   // sporting event, tournament, recurring sporting event
  culture:  ['Q868557', 'Q182832', 'Q4504495'],                                                     // music festival, concert, award ceremony
};
async function wikidataEvents(month, day, { minLinks = 15, debug = null } = {}) {
  if (month === 1 && day === 1) return [];       // year-only dates are stored as January 1, so that day is meaningless
  const found = new Map();
  for (const [kind, classes] of Object.entries(WD_CLASSES)) {
    try {
      const rows = await sparql(`SELECT ?item ?date ?links ?article WHERE {
        VALUES ?cls { ${classes.map(q => 'wd:' + q).join(' ')} }
        ?item wdt:P31 ?cls ; (wdt:P585|wdt:P580|wdt:P1619|wdt:P619) ?date ; wikibase:sitelinks ?links .
        FILTER(?links >= ${minLinks} && MONTH(?date) = ${month} && DAY(?date) = ${day})
        ?article schema:about ?item ; schema:isPartOf <https://en.wikipedia.org/> .
      } LIMIT 40`);
      for (const r of rows) {
        const title = decodeURIComponent(r.article.value.split('/wiki/')[1] || '').replace(/_/g, ' ');
        const year = parseInt(String(r.date.value).replace(/^\+/, ''), 10);
        if (!title || !year || found.has(title)) continue;
        found.set(title, { title, year, kind, links: +r.links.value });
      }
      debug?.push(`wikidata ${kind}: ${rows.length} rows`);
    } catch (e) { debug?.push(`wikidata ${kind}: ${e.message}`); }
  }
  const best = [...found.values()].sort((a, b) => b.links - a.links).slice(0, 25);
  const out = [];
  for (const w of best) {
    try {
      const page = await summary(w.title);
      if (!page?.title || page.type === 'disambiguation') continue;
      // an opening's article describes the place ("Lusail Stadium is a football stadium…"): say what happened that day
      const text = w.kind === 'openings' ? `${page.title} opens.` : firstSentence(page.extract);
      const ev = { text, year: w.year, pages: [page], source: 'wikidata' };
      // keep Wikidata's kind only when the words agree or say nothing (an "event" item can be anything)
      const k = kindOf(ev);
      ev.kind = k === 'other' ? w.kind : k;
      out.push(ev);
    } catch (e) { debug?.push(`wikidata ${w.title}: ${e.message}`); }
  }
  return out;
}

// ── Public ───────────────────────────────────────────────────────────────
// existing: Wikipedia's own day list, so the same article isn't added twice
async function moreEvents(month, day, existing = [], { debug = null } = {}) {
  // compare titles the same way however they are written ("Pan_Am_Flight_103" = "Pan Am Flight 103"), across all of each event's links
  const key = t => { try { t = decodeURIComponent(t); } catch (_) {} return String(t || '').replace(/_/g, ' ').trim().toLowerCase(); };
  const have = new Set(existing.flatMap(ev => (ev.pages || []).map(p => key(p?.title))).filter(Boolean));
  const [cal, wd] = await Promise.all([
    calendarEvents(month, day, { debug }).catch(e => { debug?.push(`calendar: ${e.message}`); return []; }),
    wikidataEvents(month, day, { debug }).catch(e => { debug?.push(`wikidata: ${e.message}`); return []; })
  ]);
  const out = [];
  for (const ev of [...cal, ...wd]) {
    const t = key(ev.pages[0].title);
    if (have.has(t)) {                       // already on Wikipedia's list: mark that one as hand-picked instead
      const same = existing.find(x => (x.pages || []).some(p => key(p?.title) === t));
      if (same && ev.pick) Object.assign(same, { pick: true, kind: ev.kind, archive: ev.archive });
      continue;
    }
    have.add(t); out.push(ev);
  }
  return out;
}

module.exports = { moreEvents, calendarEvents, wikidataEvents, calendar, _test: { givesDate, firstSentence } };
