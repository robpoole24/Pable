/* ═══════════════════════════════════════════════════════════════════════
   PABLE — impact.js
   How much did an event matter? Two open, hard-to-game signals:
     • Wikipedia readers — total views of the event's main article over the
       last 12 full months (Wikimedia pageviews API, humans only)
     • Reach — how many language editions of Wikipedia have the article
       (Wikidata sitelinks). Big events get written up everywhere.
   Both are log-scaled and blended, so a famous battle outranks a local
   incident without a viral page drowning everything else.
   ═══════════════════════════════════════════════════════════════════════ */
'use strict';
const fetch = require('node-fetch');

// Wikimedia asks for a contact in the User-Agent; set PABLE_CONTACT on the server if you want one sent.
const UA = `PableHistoryApp/5.0 (educational${process.env.PABLE_CONTACT ? '; ' + process.env.PABLE_CONTACT : ''})`;
const enc = encodeURIComponent;

const sleep = ms => new Promise(r => setTimeout(r, ms));
const errors = [];   // most recent failures, surfaced by diag()
const note = (what, e) => { errors.unshift(`${what}: ${e.message}`.slice(0, 160)); if (errors.length > 12) errors.pop(); };

async function getJSON(url) {
  let last;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const r = await fetch(url, { timeout: 20000, headers: { 'User-Agent': UA, Accept: 'application/json' } });
      if (r.status === 404) { const e = new Error('HTTP 404'); e.status = 404; throw e; }       // no data: not worth retrying
      if (r.status === 429 || r.status >= 500) {
        const wait = Math.min(+r.headers.get('retry-after') * 1000 || 800 * 2 ** attempt, 8000);
        last = new Error(`HTTP ${r.status}`); await sleep(wait); continue;
      }
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return await r.json();
    } catch (e) { if (e.status === 404) throw e; last = e; await sleep(500 * (attempt + 1)); }
  }
  throw last;
}

async function pool(items, n, fn) {
  const out = new Array(items.length); let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) { const k = i++; try { out[k] = await fn(items[k], k); } catch (_) { out[k] = null; } }
  }));
  return out;
}

// The 12 full calendar months before `now`, as YYYYMMDD00 strings
function viewRange(now = new Date()) {
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 0));        // last day of last month
  const start = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() - 11, 1)); // 12 months back
  const f = d => `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}00`;
  return [f(start), f(end)];
}

async function yearViews(title, get = getJSON, now) {
  const [a, b] = viewRange(now);
  try {
    const d = await get(`https://wikimedia.org/api/rest_v1/metrics/pageviews/per-article/en.wikipedia/all-access/user/${enc(title)}/monthly/${a}/${b}`);
    return (d.items || []).reduce((s, x) => s + (x.views || 0), 0);
  } catch (e) { if (e.status === 404) return 0; note(`views ${title}`, e); throw e; }
}

// Sitelinks that are real Wikipedia language editions (not Commons, Wikidata, Meta …)
const NOT_LANG = new Set(['commonswiki', 'specieswiki', 'wikidatawiki', 'metawiki', 'mediawikiwiki', 'sourceswiki', 'wikimaniawiki', 'foundationwiki', 'outreachwiki', 'incubatorwiki', 'testwiki', 'testwikidatawiki']);
const isLangWiki = k => /^[a-z_]+wiki$/.test(k) && !NOT_LANG.has(k);

// title -> number of Wikipedia language editions
async function languageCounts(titles, get = getJSON) {
  const result = new Map();
  for (let i = 0; i < titles.length; i += 25) {
    const batch = titles.slice(i, i + 25);
    const spaced = batch.map(t => t.replace(/_/g, ' '));
    let q, w;
    try {
    q = await get(`https://en.wikipedia.org/w/api.php?action=query&prop=pageprops&ppprop=wikibase_item&redirects=1&format=json&formatversion=2&titles=${enc(spaced.join('|'))}`);
    const norm = new Map((q.query?.normalized || []).map(x => [x.from, x.to]));
    const redir = new Map((q.query?.redirects || []).map(x => [x.from, x.to]));
    const qidByTitle = new Map((q.query?.pages || []).map(p => [p.title, p.pageprops?.wikibase_item]));
    const qidFor = new Map();
    batch.forEach((orig, j) => {
      let t = spaced[j]; t = norm.get(t) || t; t = redir.get(t) || t;
      const qid = qidByTitle.get(t); if (qid) qidFor.set(orig, qid);
    });
    const qids = [...new Set(qidFor.values())];
    if (!qids.length) continue;
    w = await get(`https://www.wikidata.org/w/api.php?action=wbgetentities&props=sitelinks&format=json&ids=${qids.join('|')}`);
    for (const [orig, qid] of qidFor) {
      const links = w.entities?.[qid]?.sitelinks || {};
      result.set(orig, Object.keys(links).filter(isLangWiki).length);
    }
    } catch (e) { note('languages batch', e); }
  }
  return result;
}

// Blend: 12·log10(views) ≈ 60 at 100k readers/yr, 72 at 1M;  0.4·languages ≈ 40 at 100 editions
const blend = (views, langs) => 12 * Math.log10((views || 0) + 1) + 0.4 * Math.min(langs || 0, 200);

// events: Wikipedia "On this day" entries. Returns Map(event -> { score, views, langs })
async function impactScores(events, { get = getJSON, now } = {}) {
  const titleOf = (ev, k) => ev.pages?.[k]?.title || null;
  const wanted = [...new Set(events.flatMap(ev => [titleOf(ev, 0), titleOf(ev, 1)]).filter(Boolean))];
  const [langs, views] = await Promise.all([
    languageCounts(wanted, get).catch(() => new Map()),
    pool(wanted, 3, t => yearViews(t, get, now)).then(arr => new Map(wanted.map((t, i) => [t, arr[i]])))
  ]);
  const one = t => (t && (views.get(t) != null || langs.has(t)))
    ? { views: views.get(t) ?? 0, langs: langs.get(t) ?? 0, score: blend(views.get(t), langs.get(t)) } : null;
  const out = new Map();
  for (const ev of events) {
    const a = one(titleOf(ev, 0)), b = one(titleOf(ev, 1));
    if (!a && !b) continue;
    // Main article counts fully; a second linked article adds a little (it is often the place or a person)
    const score = (a ? a.score : 0) + (b ? 0.2 * b.score : 0);
    out.set(ev, { score: Math.round(score * 10) / 10, views: a?.views ?? null, langs: a?.langs ?? null });
  }
  out.diag = { titlesAsked: wanted.length, viewsFound: [...views.values()].filter(v => v != null).length, languagesFound: langs.size, recentErrors: errors.slice(0, 6) };
  return out;
}

module.exports = { impactScores, _test: { viewRange, blend, isLangWiki, languageCounts } };
