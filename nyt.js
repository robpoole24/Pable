/* ═══════════════════════════════════════════════════════════════════════
   PABLE — nyt.js
   "The New York Times": what the Times printed about the event at the
   time — its Article Search API covers 1851 to today. Headlines,
   summaries and links (nytimes.com pages may ask readers to subscribe).

   Uses NYT_API_KEY. The free key allows about 5 requests a minute and
   500 a day, so calls are spaced 12.5 s apart and every answer is kept
   (the nightly build asks once per event).
   ═══════════════════════════════════════════════════════════════════════ */
'use strict';
const fetch = require('node-fetch');

let chain = Promise.resolve(), last = 0;
const GAP = 12500;
// one request at a time, 12.5 s apart (the free key's rate limit)
function spaced(fn) {
  const run = chain.then(async () => { const wait = last + GAP - Date.now(); if (wait > 0) await new Promise(r => setTimeout(r, wait)); last = Date.now(); return fn(); });
  chain = run.catch(() => {});
  return run;
}

const ymd = d => d.toISOString().slice(0, 10).replace(/-/g, '');
const clean = s => String(s || '').replace(/\s*\([^)]*\)\s*$/, '').replace(/"/g, '').trim();

// The Times' "multimedia" changed shape in 2025: an object with default/thumbnail, or (older) an array of crops with relative URLs
function imageOf(doc) {
  const m = doc.multimedia;
  if (m && !Array.isArray(m)) return m.thumbnail?.url || m.default?.url || null;
  if (Array.isArray(m) && m.length) {
    const pick = m.find(x => /thumb|square|wide/i.test(x.subtype || x.crop_name || '')) || m[0];
    return pick?.url ? (pick.url.startsWith('http') ? pick.url : `https://www.nytimes.com/${pick.url}`) : null;
  }
  return null;
}

// The event's own distinctive words, from its sentence: names of places and people ("Bastogne", "McAuliffe"),
// not words that fit any day ("World", "War", "German", "United States")
const COMMON = new Set(('world war united states american british german french russian soviet japanese italian army navy forces troops ' +
  'general president king queen emperor government city state national first second third great new north south east west ' +
  'january february march april may june july august september october november december the during after before ' +
  'battle siege treaty brigadier colonel captain lieutenant sergeant admiral police court ' +
  'john james william george charles thomas henry robert anthony david michael richard joseph edward frank paul peter mary elizabeth anne margaret').split(' '));
function keyWords(text, names = []) {
  const out = [];
  const body = String(text || '').replace(/^[^:]{3,60}:\s+/, '');
  for (const m of body.matchAll(/\b([A-Z][a-zA-Z\u00C0-\u017F'-]{3,})\b/g)) {
    const w = m[1].toLowerCase().replace(/'s$/, '');
    if (m.index === 0 || COMMON.has(w) || out.includes(w)) continue;
    out.push(w);
  }
  for (const n of names) for (const w of clean(n).toLowerCase().split(/[^a-z\u00C0-\u017F]+/)) if (w.length >= 5 && !COMMON.has(w) && !out.includes(w)) out.push(w);
  return out;
}
// Words in a Wikipedia title that a newspaper of the day would not have used as the name of the story
const GENERIC = new Set(('bombing bombings earthquake earthquakes flight disaster massacre attack attacks shooting shootings expedition ' +
  'treaty incident crash fire riots riot election elections uprising revolution affair case trial murder murders killing killings ' +
  'assassination tsunami hurricane typhoon cyclone storm flood floods explosion sinking wreck rebellion campaign offensive operation ' +
  'agreement accords protests strike scandal crisis invasion landing landings mission eruption famine stampede collapse film').split(' '));

/* What to search for, best first (at most three):
   1. the title, without Wikipedia's brackets ("Battle of the Bulge")
   2. the name the papers printed: a person's surname ("Rasputin" for "Grigori Rasputin"), or the title's own distinctive
      word ("Volgograd" for "December 2013 Volgograd bombings", "Petrinja" for "2020 Petrinja earthquake")
   3. the sentence's most specific name that is not in the title ("Bastogne") */
function queriesFor(names = [], text = '', { person = false } = {}) {
  const title = clean(names[0] || '');
  const words = keyWords(text, names);
  const titleWords = title.split(/[^A-Za-z\u00C0-\u017F'-]+/).filter(Boolean);
  const plain = titleWords.filter(w => /^[A-Z\u00C0-\u017F]/.test(w) && w.length >= 4 && !COMMON.has(w.toLowerCase()) && !GENERIC.has(w.toLowerCase()) && !/^\d+$/.test(w));
  const own = person ? plain[plain.length - 1] : plain.sort((a, b) => b.length - a.length)[0];
  const lt = title.toLowerCase();
  const fromText = words.map(w => w.replace(/^[^a-z\u00C0-\u017F]+|[^a-z\u00C0-\u017F]+$/g, '')).find(w => w.length >= 5 && !lt.includes(w) && !GENERIC.has(w));
  const qs = [title, own && titleWords.length > 1 ? own : '', fromText ? fromText.replace(/^./, c => c.toUpperCase()) : ''];
  return [...new Set(qs.filter(q => q && q.length >= 3))].slice(0, 3);
}

// Does a Times article mention the event's own words?
const mentions = (doc, words) => { const t = `${doc.headline?.main || ''} ${doc.abstract || ''} ${doc.snippet || ''} ${doc.lead_paragraph || ''}`.toLowerCase(); return words.some(w => t.includes(w)); };

/* { year, month, day, names:[…], text } → [{ headline, url, date, summary, thumbnail }]
   Searches the article title first, then the sentence's most specific name ("Bastogne" — the papers of December 1944
   did not yet say "Battle of the Bulge"), and keeps only articles that mention the event's own words. */
async function nytFor({ year, month, day, names = [], text = '', person = false }, { cache = null, max = 8 } = {}) {
  const key = (process.env.NYT_API_KEY || '').trim();
  if (!key || !(year >= 1851)) return [];
  const words = keyWords(text, names);
  const queries = queriesFor(names, text, { person });
  if (!queries.length) return [];
  const when = new Date(Date.UTC(year, (month || 1) - 1, day || 1));
  // news then took days to travel: older events get a longer window after the day
  const after = year < 1900 ? 21 : 10;
  const begin = ymd(new Date(+when - 86400000)), end = ymd(new Date(+when + after * 86400000));
  const out = [];
  for (const [qi, q] of queries.entries()) {
    if (out.length >= Math.min(max, 3)) break;          // three good articles are enough: save the key's 500 a day
    const level = qi < 2 ? 1 : 2;                        // the title or the name the papers printed: the event; the sentence's other name: its place or people
    const ck = `pable:nyt:v2:${q.toLowerCase()}|${begin}|${end}`;
    let docs = null;
    if (cache) { try { const hit = await cache.get(ck); if (hit) docs = JSON.parse(hit); } catch (_) {} }
    if (!docs) {
      const url = `https://api.nytimes.com/svc/search/v2/articlesearch.json?q=${encodeURIComponent(`"${q}"`)}&begin_date=${begin}&end_date=${end}&sort=relevance&api-key=${key}`;
      const r = await spaced(() => fetch(url, { timeout: 25000, headers: { Accept: 'application/json' } }));
      if (r.status === 429) throw new Error('NYT rate limit — try again later');
      if (!r.ok) throw new Error(`NYT HTTP ${r.status}`);
      const d = await r.json();
      docs = (d.response?.docs || []).filter(x => x.web_url && (x.headline?.main || x.abstract)).map(x => ({
        headline: x.headline?.main || x.abstract, url: x.web_url, date: String(x.pub_date || '').slice(0, 10),
        summary: x.abstract || x.snippet || x.lead_paragraph || '', thumbnail: imageOf(x), section: x.section_name || null,
        _text: `${x.headline?.main || ''} ${x.abstract || ''} ${x.snippet || ''} ${x.lead_paragraph || ''}`.slice(0, 1500)
      }));
      if (cache) { try { await cache.setEx(ck, 180 * 86400, JSON.stringify(docs)); } catch (_) {} }
    }
    for (const x of docs) {
      if (out.length >= max || out.some(o => o.url === x.url)) continue;
      if (words.length && !mentions({ headline: { main: x._text } }, words)) continue;     // not about this event
      const { _text, ...item } = x; out.push({ ...item, level });
    }
  }
  return out;
}

module.exports = { nytFor, queriesFor, keyWords, mentions, _test: { imageOf, keyWords, mentions, queriesFor } };
