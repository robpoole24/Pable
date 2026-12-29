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
const { isPerson, isWhole } = require('./mainpage');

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
const PERSON_CAP = 125;   // ≈ 1M readers a year and 120 languages: past that, more fame says nothing about the event
const blend = (views, langs) => 12 * Math.log10((views || 0) + 1) + 0.4 * Math.min(langs || 0, 200);

// Is the linked article about the EVENT, or about a place / organization / person involved in it?
// "Albania joins the UN" links to Albania — a huge page whatever happened that day — so such pages are discounted.
const EVENT_LIKE = /\b(wars?|battles?|sieges?|treaty|treaties|massacre|shootings?|disasters?|tragedy|incident|expeditions?|eclipse|elections?|revolutions?|invasions?|crisis|earthquakes?|floods?|uprising|rebellion|coup|attacks?|bombings?|crash|famine|plague|conference|accord|declaration|crusade|campaign|flight|launch|mission|programs?|programme|conflicts?|movement|dam|explosion|fire|strike|trial|assassination|abdication|coronation|armistice|ceasefire|annexation|independence)\b/i;
const PLACE_OR_ORG = /\b(country|sovereign state|u\.?s\.? state|state of the united states|province|capital|city in|city and|island|multinational|company|corporation|airline|agency|academy|institute|university|organi[sz]ation|newspaper|region|territory|county|state in)\b/i;
const STRUCTURE = /\b(viaduct|bridge|tunnel|subway|metro|railway|railroad|canal|battleship|cruiser|ship|liner|airship|locomotive|skyscraper|tower|cathedral|airport|station|aircraft|airliner|airplane|rocket|spacecraft|satellite)\b/i;   // the Wright Flyer, Sputnik: the event is its story
// A whole war as the main article ("World War I: a smaller battle…" with no article of its own) is the backdrop:
// its readership is the whole war's, so it would put every one of its days at the top. Unless the event is the war
// beginning or ending, it counts a little below a place.
const WAR_TITLE = /^(world war (i|ii|one|two)|first world war|second world war|cold war|(the )?(\w+ ){0,3}(war|wars|revolution|crusade)|(the )?(war|wars) of (the )?[\w' ]{3,40}|napoleonic wars)$/i;
const WAR_ITSELF = /\b(begins|began|breaks out|outbreak|ends|ended|declares? war|declaration of war|armistice|surrenders?|ceasefire|peace treaty|treaty of)\b/i;
// The Troubles ("Late 1960s–1998 conflict in Northern Ireland") and the Arab Spring count as whole wars too; a revolution
// dated to the event's own year with no span ("Yemeni revolution … (2011)") is the event itself.
function kindFactor(page, evText = '', year) {
  const text = `${(page?.title || '').replace(/_/g, ' ')} ${page?.description || ''}`;
  const wholeWar = page && (year != null ? isWhole(page, parseInt(year, 10)) : (WAR_TITLE.test((page.title || '').replace(/_/g, ' ').trim()) || isWhole(page)));
  if (wholeWar && !WAR_ITSELF.test(String(evText).replace(/^[^:]{3,60}:\s+/, ''))) return 0.45;
  // a person: their readership is their whole life's (a president's page is read millions of times a year), so one
  // signing or speech of theirs would top every day they appear on. Counted lower, and capped (see PERSON_CAP).
  if (page && isPerson(page)) return 0.55;
  if (EVENT_LIKE.test(text)) return 1;
  if (STRUCTURE.test(text)) return 0.85;   // a bridge, ship or building: the event (opening, launch, wreck) is its story
  if (PLACE_OR_ORG.test(page?.description || '')) return 0.5;
  return 0.65;                       // a person, a field, a thing: the event is one moment in a bigger subject
}

// events: Wikipedia "On this day" entries. Returns Map(event -> { score, views, langs })
async function impactScores(events, { get = getJSON, now } = {}) {
  const titleOf = (ev, k) => ev.pages?.[k]?.title || null;
  const pageOf = (ev, k) => ev.pages?.[k] || null;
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
    const fa = kindFactor(pageOf(ev, 0), ev.text, ev.year), fb = kindFactor(pageOf(ev, 1), ev.text, ev.year);
    const cap = f => f === 0.55 ? PERSON_CAP : Infinity;
    const score = (a ? Math.min(a.score, cap(fa)) * fa : 0) + (b ? 0.2 * Math.min(b.score, cap(fb)) * fb : 0);
    out.set(ev, { score: Math.round(score * 10) / 10, views: a?.views ?? null, langs: a?.langs ?? null, kind: fa === 1 ? 'event' : fa === 0.85 ? 'structure/vessel' : fa === 0.5 ? 'place/org' : fa === 0.45 ? 'whole war (backdrop)' : fa === 0.55 ? 'person' : 'topic' });
  }
  out.diag = { titlesAsked: wanted.length, viewsFound: [...views.values()].filter(v => v != null).length, languagesFound: langs.size, recentErrors: errors.slice(0, 6) };
  return out;
}

module.exports = { impactScores, _test: { viewRange, blend, isLangWiki, languageCounts, kindFactor } };
