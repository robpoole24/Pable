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

/* { year, month, day, names:[…] } → [{ headline, url, date, summary, thumbnail }] */
async function nytFor({ year, month, day, names = [] }, { cache = null, max = 8 } = {}) {
  const key = (process.env.NYT_API_KEY || '').trim();
  if (!key || !(year >= 1851)) return [];
  const q = names.map(clean).filter(Boolean)[0];
  if (!q) return [];
  const when = new Date(Date.UTC(year, (month || 1) - 1, day || 1));
  // news then took days to travel: older events get a longer window after the day
  const after = year < 1900 ? 21 : 10;
  const begin = ymd(new Date(+when - 86400000)), end = ymd(new Date(+when + after * 86400000));
  const ck = `pable:nyt:v1:${q.toLowerCase()}|${begin}|${end}`;
  if (cache) { try { const hit = await cache.get(ck); if (hit) return JSON.parse(hit); } catch (_) {} }
  const url = `https://api.nytimes.com/svc/search/v2/articlesearch.json?q=${encodeURIComponent(`"${q}"`)}&begin_date=${begin}&end_date=${end}&sort=relevance&api-key=${key}`;
  const r = await spaced(() => fetch(url, { timeout: 25000, headers: { Accept: 'application/json' } }));
  if (r.status === 429) throw new Error('NYT rate limit — try again later');
  if (!r.ok) throw new Error(`NYT HTTP ${r.status}`);
  const d = await r.json();
  const out = (d.response?.docs || []).filter(x => x.web_url && (x.headline?.main || x.abstract)).slice(0, max).map(x => ({
    headline: x.headline?.main || x.abstract, url: x.web_url, date: String(x.pub_date || '').slice(0, 10),
    summary: x.abstract || x.snippet || x.lead_paragraph || '', thumbnail: imageOf(x), section: x.section_name || null,
  }));
  if (cache) { try { await cache.setEx(ck, 180 * 86400, JSON.stringify(out)); } catch (_) {} }
  return out;
}

module.exports = { nytFor, _test: { imageOf } };
