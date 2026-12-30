/* ═══════════════════════════════════════════════════════════════════════
   PABLE — guardian.js
   The Guardian's coverage at the time, from its Open Platform API
   (GUARDIAN_API_KEY). The free API's archive is thin before 1999, so it is
   asked only for events from 1999 on; the NYT covers the years before.
   Same search plan as the Times (nyt.js): the title, then the name the
   papers printed, then the sentence's most specific name; an article is
   kept only when it mentions the event's own words.
   ═══════════════════════════════════════════════════════════════════════ */
'use strict';
const fetch = require('node-fetch');
const { queriesFor, keyWords } = require('./nyt');

const iso = d => d.toISOString().slice(0, 10);

async function guardianFor({ year, month, day, names = [], text = '', person = false }, { cache = null, max = 5, get = null } = {}) {
  const key = (process.env.GUARDIAN_API_KEY || '').trim();
  if (!key || !(year >= 1999)) return [];
  const words = keyWords(text, names);
  const when = new Date(Date.UTC(year, (month || 1) - 1, day || 1));
  // the paper's coverage at the time — from the day before to ten days after — not this week's news about the same name
  const from = iso(new Date(+when - 86400000)), to = iso(new Date(+when + 10 * 86400000));
  const out = [];
  for (const [qi, q] of queriesFor(names, text, { person }).entries()) {
    if (out.length >= max) break;
    const level = qi < 2 ? 1 : 2;
    const ck = `pable:guardian:v2:${q.toLowerCase()}|${from}|${to}`;
    let items = null;
    if (cache) { try { const hit = await cache.get(ck); if (hit) items = JSON.parse(hit); } catch (_) {} }
    if (!items) {
      const url = `https://content.guardianapis.com/search?q=${encodeURIComponent(`"${q}"`)}&from-date=${from}&to-date=${to}&order-by=relevance&show-fields=thumbnail,trailText,headline&page-size=10&api-key=${key}`;
      const d = get ? await get(url) : await fetch(url, { timeout: 20000 }).then(r => { if (!r.ok) throw new Error(`Guardian HTTP ${r.status}`); return r.json(); });
      items = (d.response?.results || []).map(r => ({
        url: r.webUrl, headline: r.fields?.headline || r.webTitle, date: String(r.webPublicationDate || '').slice(0, 10),
        thumbnail: r.fields?.thumbnail || null, trail: (r.fields?.trailText || '').replace(/<[^>]+>/g, '') || null }));
      if (cache) { try { await cache.setEx(ck, 180 * 86400, JSON.stringify(items)); } catch (_) {} }
    }
    for (const x of items) {
      if (out.length >= max || out.some(o => o.url === x.url)) continue;
      const t = `${x.headline || ''} ${x.trail || ''}`.toLowerCase();
      if (words.length && !words.some(w => t.includes(w))) continue;      // not about this event
      out.push({ ...x, level });
    }
  }
  return out;
}

module.exports = { guardianFor };
