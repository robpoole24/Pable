/* ═══════════════════════════════════════════════════════════════════════
   PABLE — sources.js
   Everything Pable gathers for an event, built once at midnight Pacific.

   Who & what      Wikidata (which linked pages are real people, their
                   lifespans; where the event happened) + Wikipedia
                   redirects (other names the event goes by)
   Video           YouTube: (1) the full catalogues of trusted history
                   channels — Tasting History, Kings and Generals, … — read
                   cheaply once a week and matched against the event's
                   names, people and period; (2) at most two searches per
                   event. Quota-aware: stops when the day's budget or
                   Google's quota runs out and fills the gaps later.
   Coins           Smithsonian National Numismatic Collection, The Met,
                   Numista (rulers only, dated to the period)
   Art & artifacts The Met, Europeana, Smithsonian — public domain / open

   Results are kept per Wikipedia article for most of a year, because the
   same events come round on the same date next year.
   ═══════════════════════════════════════════════════════════════════════ */
'use strict';
const films = require('./films');
const videolibrary = require('./videolibrary');
const videofinds = require('./videofinds');
const fetch = require('node-fetch');

const UA = 'PableHistoryApp/5.0 (educational; robpoole24@gmail.com)';
let redis = null;
function init(r) { redis = r; videofinds.setStore(r); }

// ── Small helpers ────────────────────────────────────────────────────────
const enc = encodeURIComponent;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '')
  .toLowerCase().replace(/&amp;|&#39;|&quot;/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim();
const has = (hay, needle) => needle && (' ' + hay + ' ').includes(' ' + needle + ' ');
const uniq = (a) => [...new Set(a.filter(Boolean))];

// Recent problems, for /api/sources/status — nothing fails silently any more
const problems = [];
function note(source, msg) {
  const line = `${new Date().toISOString().slice(0, 19)} ${source}: ${String(msg).slice(0, 200)}`;
  problems.unshift(line); if (problems.length > 60) problems.pop();
  console.warn('[sources]', line);
}

async function getJSON(url, opts = {}) {
  const r = await fetch(url, { timeout: 15000, ...opts,
    headers: { 'User-Agent': UA, Accept: 'application/json', ...(opts.headers || {}) } });
  const text = await r.text();
  let body = null; try { body = JSON.parse(text); } catch (_) {}
  if (!r.ok) {
    const e = new Error(`HTTP ${r.status}${body?.error?.message ? ' — ' + body.error.message : ''}`);
    e.status = r.status; e.body = body; throw e;
  }
  if (body === null) throw new Error('reply was not JSON');
  return body;
}

// Run fn over items with at most n at a time
async function pool(items, n, fn) {
  const out = new Array(items.length); let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) { const k = i++; try { out[k] = await fn(items[k], k); } catch (_) { out[k] = null; } }
  }));
  return out;
}

async function rget(k) { if (!redis) return null; try { const v = await redis.get(k); return v ? JSON.parse(v) : null; } catch (_) { return null; } }
async function rset(k, v, ttl) { if (!redis) return; try { await redis.setEx(k, Math.max(60, Math.round(ttl)), JSON.stringify(v)); } catch (_) {} }

function secsToPacificMidnight() {
  const now = new Date();
  const p = new Date(now.toLocaleString('en-US', { timeZone: 'America/Los_Angeles' }));
  const m = new Date(p); m.setHours(24, 5, 0, 0);
  return Math.max(60, Math.round((m - p) / 1000));
}
const pacificDate = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' });

// Topic cache: keyed by Wikipedia article, kept ~11 months; empty answers kept 2 days
const TOPIC_DAYS = 330;
async function topic(section, key, fn, { days = TOPIC_DAYS, fresh = false } = {}) {
  const k = `pable:topic:v1:${section}:${norm(key).slice(0, 120)}`;
  if (!fresh) { const hit = await rget(k); if (hit) return hit.v; }
  const v = await fn();
  const empty = v == null || (Array.isArray(v) && !v.length);
  await rset(k, { v, at: Date.now() }, (empty ? 2 : days) * 86400);
  return v;
}

// ═══════════════════════════════════════════════════════════════════════
// WHO & WHAT — people, other names, places, period words
// ═══════════════════════════════════════════════════════════════════════
const RULER = /\b(king|queen|emperor|empress|sultan|caliph|tsar|czar|pharaoh|pope|shah|khan|doge|duke|duchess|prince|princess|elector|margrave|count|earl|regent|monarch|ruler|consul|dictator|president)\b/i;

function yearOf(t) {
  if (!t) return null;
  const m = String(t).match(/^(-?)0*(\d{1,4})-/);
  return m ? (m[1] ? -1 : 1) * parseInt(m[2], 10) : null;
}

async function sparql(q) {
  const d = await getJSON(`https://query.wikidata.org/sparql?format=json&query=${enc(q)}`,
    { headers: { Accept: 'application/sparql-results+json' } });
  return d.results?.bindings || [];
}

// Which of the event's linked Wikipedia pages are people, with lifespans
async function peopleFromPages(pages, eventYear) {
  const byQ = {};
  for (const p of pages || []) if (p?.wikibase_item) byQ[p.wikibase_item] = p;
  const qids = Object.keys(byQ);
  if (!qids.length) return [];
  let rows;
  try {
    rows = await sparql(`SELECT ?item ?birth ?death ?img WHERE {
      VALUES ?item { ${qids.map(q => 'wd:' + q).join(' ')} }
      ?item wdt:P31 wd:Q5 .
      OPTIONAL { ?item wdt:P569 ?birth } OPTIONAL { ?item wdt:P570 ?death } OPTIONAL { ?item wdt:P18 ?img } }`);
  } catch (e) { note('wikidata people', e.message); return []; }
  const seen = new Map();
  for (const r of rows) {
    const q = r.item.value.split('/').pop();
    if (!seen.has(q)) seen.set(q, { born: yearOf(r.birth?.value), died: yearOf(r.death?.value),
      // a portrait from Wikidata, for people whose Wikipedia article gives none (standard width 330)
      img: r.img?.value ? r.img.value.replace(/^http:/, 'https:').replace(/\?.*$/, '') + '?width=330' : null });
  }
  const out = [];
  for (const [q, life] of seen) {
    const p = byQ[q];
    // Must have been alive around the event (when we know)
    if (eventYear && life.born != null && life.born > eventYear + 5) continue;
    if (eventYear && life.died != null && life.died < eventYear - 5) continue;
    const name = p.normalizedtitle || p.titles?.normalized || String(p.title || '').replace(/_/g, ' ');
    out.push({ name, role: p.description || '', extract: (p.extract || '').slice(0, 400),
      thumbnail: p.thumbnail?.source || life.img || null, url: p.content_urls?.desktop?.page || null,
      born: life.born, died: life.died, ruler: RULER.test(p.description || ''), confirmed: true, qid: q });
  }
  return out.slice(0, 6);
}

// Where it happened (country / location labels from Wikidata)
async function placesFor(qid) {
  if (!qid) return [];
  try {
    const rows = await sparql(`SELECT DISTINCT ?l WHERE {
      wd:${qid} (wdt:P17|wdt:P276|wdt:P131|wdt:P495) ?p . ?p rdfs:label ?l FILTER(lang(?l) = "en") } LIMIT 8`);
    return uniq(rows.map(r => r.l.value)).slice(0, 5);
  } catch (e) { note('wikidata places', e.message); return []; }
}

// The war an event belongs to (Wikidata "part of" and "conflict"): General Order No. 11 (1862) → American Civil War
async function warsFor(qid) {
  if (!qid) return [];
  try {
    const rows = await sparql(`SELECT DISTINCT ?l WHERE {
      { wd:${qid} wdt:P361 ?w } UNION { wd:${qid} wdt:P607 ?w } UNION { wd:${qid} wdt:P361/wdt:P361 ?w }
      ?w rdfs:label ?l FILTER(lang(?l) = "en") } LIMIT 8`);
    return uniq(rows.map(r => r.l.value)).filter(l => BROAD_TITLE.test(norm(l))).slice(0, 3);
  } catch (e) { note('wikidata wars', e.message); return []; }
}

// Other names the event is known by (Wikipedia redirects)
async function altNamesFor(title) {
  if (!title) return [];
  try {
    const d = await getJSON(`https://en.wikipedia.org/w/api.php?action=query&format=json&formatversion=2&redirects=1&titles=${enc(title)}&prop=redirects&rdnamespace=0&rdlimit=100`);
    const page = d.query?.pages?.[0];
    const main = norm(page?.title || title);
    const mainSet = new Set(main.split(' '));
    const cands = (page?.redirects || []).map(r => r.title).filter(t => {
      const n = norm(t);
      if (!n || n === main || /[()]/.test(t) || t.length < 6 || t.length > 70) return false;
      if (/^[A-Z0-9 .-]{2,8}$/.test(t)) return false;                     // bare abbreviations
      const words = n.split(' ');
      if (words.length < 2 && t.length < 9) return false;
      if (words.every(w => mainSet.has(w)) && words.length >= mainSet.size - 1) return false;   // reordered / spelling variant
      return true;
    });
    // Prefer names that bring new words
    cands.sort((a, b) => newWords(b, mainSet) - newWords(a, mainSet) || a.length - b.length);
    const picked = [];
    for (const c of cands) if (!picked.some(p => norm(p) === norm(c))) picked.push(c);
    return picked.slice(0, 4);
  } catch (e) { note('wikipedia redirects', e.message); return []; }
}
const newWords = (t, set) => norm(t).split(' ').filter(w => w.length > 3 && !set.has(w)).length;

const STRONG_CULTURES = ['ancient rome', 'roman', 'ancient greek', 'byzantine', 'norman', 'viking', 'anglo saxon', 'saxon',
  'ottoman', 'mongol', 'aztec', 'inca', 'maya', 'mayan', 'ancient egypt', 'egyptian', 'persian', 'tudor', 'elizabethan',
  'victorian', 'georgian', 'regency', 'medieval', 'colonial', 'revolutionary war', 'american revolution', 'civil war',
  'napoleonic', 'ming', 'tang dynasty', 'edo', 'samurai', 'crusade', 'crusader', 'black death', 'prohibition',
  'great depression', 'world war i', 'world war ii', 'world war 1', 'world war 2', 'world war one', 'world war two', 'first world war', 'second world war', 'great war', 'ww1', 'ww2', 'wwi', 'wwii', 'soviet', 'cold war', 'hanseatic',
  'venetian', 'renaissance', 'baroque', 'sumerian', 'babylonian', 'assyrian', 'celtic', 'carthaginian', 'spartan',
  'pilgrim', 'puritan', 'frontier', 'confederate', 'gold rush', 'wild west', 'stuart', 'plantagenet', 'mughal',
  'qing', 'han dynasty', 'shogun', 'pirate', 'colonial america', 'continental army', 'jacobite', 'hapsburg', 'habsburg'];
const WEAK_CULTURES = ['french', 'english', 'british', 'spanish', 'italian', 'german', 'prussian', 'russian', 'dutch',
  'scottish', 'irish', 'american', 'chinese', 'japanese', 'polish', 'swedish', 'danish', 'portuguese', 'austrian', 'hungarian'];

function ordinal(n) { const s = ['th', 'st', 'nd', 'rd'], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); }

function periodContext(year, text) {
  const t = ' ' + norm(text).slice(0, 6000) + ' ';
  const strong = STRONG_CULTURES.filter(c => t.includes(' ' + c + ' ') && !eraConflict(c, year));
  const weak = WEAK_CULTURES.filter(c => t.includes(' ' + c + ' '));
  if (year >= 500 && year < 1500 && !strong.includes('medieval')) strong.push('medieval');
  const century = year > 0 ? `${ordinal(Math.floor((year - 1) / 100) + 1)} century` : null;
  return { year, strong: uniq(strong).slice(0, 6), weak: uniq(weak).slice(0, 4), century };
}


// ── Eras: a video or period word that names an era must fit the event's year ──
// (keeps "What Italian Soldiers Ate in World War II" off a 1914 event, and WWI food off WWII)
const ERAS = [
  [/\b(world war (ii|2|two)|ww ?(ii|2)|second world war)\b/, 1936, 1948],
  [/\b(world war (i|1|one)|ww ?(i|1)|first world war|great war)\b/, 1912, 1921],
  [/\bcold war\b/, 1945, 1992], [/\bvietnam war\b/, 1954, 1976], [/\bkorean war\b/, 1949, 1954],
  [/\bnapoleonic\b/, 1795, 1816], [/\b(american revolution|revolutionary war|continental army)\b/, 1763, 1785],
  [/\bgreat depression\b/, 1928, 1942], [/\bprohibition\b/, 1918, 1934], [/\bvictorian\b/, 1835, 1903],
  [/\bedwardian\b/, 1898, 1914], [/\b(tudor|tudors)\b/, 1480, 1605], [/\belizabethan\b/, 1555, 1605],
  [/\bvikings?\b/, 750, 1100], [/\bmedieval\b/, 450, 1520], [/\b(ancient rome|roman empire|roman republic)\b/, -800, 480],
  [/\bancient egypt\b/, -3200, -30], [/\bancient greece\b/, -1200, -140], [/\baztecs?\b/, 1300, 1530],
  [/\b(wild west|old west)\b/, 1850, 1900], [/\bcolonial america\b/, 1600, 1780],
  [/\b(american civil war|war between the states|confedera(te|cy))\b/, 1859, 1867], [/\benglish civil wars?\b/, 1640, 1653],
  [/\bspanish civil war\b/, 1936, 1939], [/\brussian civil war\b/, 1917, 1923], [/\birish civil war\b/, 1922, 1923],
  [/\b(roundheads?|cavaliers)\b/, 1640, 1653], [/\bwar of 1812\b/, 1812, 1815], [/\bmexican american war\b/, 1846, 1848],
  // "England's Brutal Civil War", "Rome's Civil Wars": another country's civil war, whatever the wording
  [/\b(england|englands|english|britain|britains|british|cromwell)\b.{0,30}\bcivil wars?\b|\bcivil wars?\b.{0,20}\b(england|britain)\b/, 1640, 1653],
  [/\b(spain|spains|spanish|franco)\b.{0,30}\bcivil war\b|\bcivil war\b.{0,20}\bspain\b/, 1936, 1939],
  [/\b(russia|russias|russian|bolsheviks?)\b.{0,30}\bcivil war\b|\bcivil war\b.{0,20}\brussia\b/, 1917, 1923],
  [/\b(rome|romes|roman|caesar|caesars|pompey)\b.{0,30}\bcivil wars?\b|\bcivil wars?\b.{0,20}\brome\b/, -133, -27],
  [/\b(ireland|irelands|irish)\b.{0,30}\bcivil war\b/, 1922, 1923], [/\b(china|chinas|chinese)\b.{0,30}\bcivil war\b/, 1927, 1950],
  [/\b(greece|greek)\b.{0,30}\bcivil war\b/, 1946, 1949], [/\b(finland|finnish)\b.{0,30}\bcivil war\b/, 1918, 1918],
];
// true when the text names one or more eras and none of them covers the year
function eraConflict(text, year) {
  if (!year) return false;
  const t = norm(text);
  const hits = ERAS.filter(([re]) => re.test(t));
  if (hits.length && !hits.some(([, lo, hi]) => year >= lo - 3 && year <= hi + 3)) return true;
  // explicit years ("1942", "the 1960s") that are all far from the event
  if (year >= 1000) {
    const ys = [...t.matchAll(/\b(1[0-9]{3}|20[0-2][0-9])(s)?\b/g)].map(m => +m[1]);
    if (ys.length && ys.every(y => Math.abs(y - year) > 40)) return true;
  }
  return false;
}
// Other names the same war goes by, so "World War One" and "WW1" titles count for "World War I"
const WAR_ALIASES = [
  [/^world war (i|one|1)$|^first world war$/, ['world war i', 'world war one', 'world war 1', 'ww1', 'wwi', 'first world war', 'great war']],
  [/^world war (ii|two|2)$|^second world war$/, ['world war ii', 'world war two', 'world war 2', 'ww2', 'wwii', 'second world war']],
  // a bare "Civil War" counts for the American one; titles naming another country's civil war are kept out by ERAS
  [/^(american|us|u s) civil war$/, ['american civil war', 'civil war', 'us civil war', 'u s civil war', 'war between the states']],
];
const aliasesOf = n => { const k = norm(n); for (const [re, list] of WAR_ALIASES) if (re.test(k)) return list; return []; };
// "World War I: The Serbian Army recaptures Belgrade …": the linked page is the whole war, the sentence is the event
const BROAD_TITLE = /^(world war (i|ii|one|two)|(the )?(\w+ ){0,3}(war|wars|revolution|campaign|crusade|front|theatre|theater)|cold war)$/;
const EVENT_LIKE = /\b(battle|siege|campaign|offensive|operation|raid|landing|landings|sinking|treaty|massacre|uprising|bombing|attack on|invasion of|capture of|fall of|retreat|armistice|truce)\b/i;
const SPEC_STOP = new Set(['army', 'armies', 'navy', 'forces', 'troops', 'fleet', 'empire', 'kingdom', 'republic', 'begins', 'ends', 'during', 'after', 'world',
  'their', 'there', 'which', 'against', 'between', 'under', 'invading', 'royal', 'imperial', 'united', 'states']);
// "serbian" → "serbi" (Serbia, Serbian); "hungarian" → "hungar" (Hungary); short words must match whole
const stem = w => w.length >= 8 ? w.slice(0, w.length - 3) : w.length >= 7 ? w.slice(0, w.length - 2) : w;
const DEMONYM_RE = /(ian|ish|ese|ean|ic|an)$/;
const PREFIX_DEMONYM = new Set(['austro', 'anglo', 'franco', 'russo', 'sino', 'greco', 'italo']);
// nationality words → the country, so a broad event still knows where it happened (for coins and the Met)
const DEMONYM_COUNTRY = { serbian: 'Serbia', hungarian: 'Hungary', austrian: 'Austria', austro: 'Austria', german: 'Germany', prussian: 'Prussia',
  french: 'France', british: 'United Kingdom', english: 'England', russian: 'Russia', ottoman: 'Ottoman Empire', turkish: 'Turkey', italian: 'Italy',
  japanese: 'Japan', chinese: 'China', american: 'United States', spanish: 'Spain', polish: 'Poland', greek: 'Greece', bulgarian: 'Bulgaria',
  romanian: 'Romania', belgian: 'Belgium', dutch: 'Netherlands', swedish: 'Sweden', danish: 'Denmark', norwegian: 'Norway', australian: 'Australia',
  canadian: 'Canada', mexican: 'Mexico', korean: 'Korea', vietnamese: 'Vietnam', finnish: 'Finland', soviet: 'Soviet Union', portuguese: 'Portugal',
  irish: 'Ireland', scottish: 'Scotland', egyptian: 'Egypt', indian: 'India', persian: 'Persia', iranian: 'Iran', israeli: 'Israel', cuban: 'Cuba', philippine: 'Philippines', filipino: 'Philippines' };
const COUNTRY_NAMES = new Set(Object.values(DEMONYM_COUNTRY).map(c => norm(c)));
function countriesIn(body) {
  const out = [];
  for (const w of String(body).split(/[\s,;:()–—-]+/).filter(x => /^[A-Z]/.test(x)).map(norm)) {
    if (DEMONYM_COUNTRY[w]) out.push(DEMONYM_COUNTRY[w]);
    else if (COUNTRY_NAMES.has(w)) out.push(Object.values(DEMONYM_COUNTRY).find(c => norm(c) === w));
  }
  return uniq(out);
}
function broadParts(ev, pageTitle) {
  const text = String(ev.text || '').replace(/\[\[.*?\]\]/g, '');
  const m = /^([^:]{3,60}):\s+(.+)$/.exec(text);
  const broad = BROAD_TITLE.test(norm(pageTitle)) || !!(m && norm(m[1]) === norm(pageTitle));
  if (!broad) return { broad: false, specificNames: [], specificWords: [], body: '' };
  const body = m ? m[2] : text;
  const titleWords = new Set(norm(pageTitle).split(' '));
  const words = body.split(/[\s,;:()–—-]+/).filter(w => /^[A-Z]/.test(w)).map(norm)
    .filter(w => w.length >= 5 && !titleWords.has(w) && !SPEC_STOP.has(w) && !EVENT_STOP.has(w) && !PREFIX_DEMONYM.has(w));
  const year = parseInt(ev.year, 10) || 0;
  const datedElsewhere = t => { const ys = [...t.matchAll(/\b(1[0-9]{3}|20[0-2][0-9])\b/g)].map(m => +m[1]); return ys.length && ys.every(y => Math.abs(y - year) > 2); };
  const specificNames = (ev.pages || []).slice(1).map(p => String(p.title || '').replace(/_/g, ' ')).filter(t => EVENT_LIKE.test(t) && !datedElsewhere(t));
  for (const mm of body.matchAll(/\b((?:Battle|Siege|Fall|Capture|Sack|Raid|Sinking) of (?:the )?[A-Z][\w'-]+(?: [A-Z][\w'-]+)?)/g)) specificNames.push(mm[1]);
  return { broad: true, specificNames: uniq(specificNames).slice(0, 4), specificWords: uniq(words).slice(0, 6), body, countries: countriesIn(body) };
}

// Everything above for one event (cached per article)
async function enrich(ev, fullText, opts = {}) {
  const pageTitle = ev.pages?.[0]?.title ? String(ev.pages[0].title).replace(/_/g, ' ') : '';
  const year = parseInt(ev.year, 10) || 0;
  const key = pageTitle || (ev.text || '').slice(0, 80);
  return topic('enrich', `v6|${key}|${broadParts(ev, pageTitle).broad ? norm(ev.text || '').slice(0, 80) : ''}|${year}`, async () => {
    const [people, altNames, places, wars] = await Promise.all([
      peopleFromPages(ev.pages || [], year),
      altNamesFor(pageTitle),
      placesFor(ev.pages?.[0]?.wikibase_item),
      warsFor(ev.pages?.[0]?.wikibase_item),
    ]);
    // a broad page (the whole of World War I) mentions everything; the period comes from this event's own sentence
    const broad = broadParts(ev, pageTitle).broad;
    return { people, altNames, places, wars, period: periodContext(year, broad ? `${pageTitle} ${ev.text || ''}` : (ev.text || '') + ' ' + (fullText || '')) };
  }, { days: 60, fresh: !!opts.fresh });
}

// ═══════════════════════════════════════════════════════════════════════
// YOUTUBE
// ═══════════════════════════════════════════════════════════════════════
class QuotaError extends Error {}
const num = (v) => (v == null || v === '') ? null : (parseInt(v, 10) || 0);
const YT = 'https://www.googleapis.com/youtube/v3';
const ytKey = () => (process.env.YOUTUBE_API_KEY || '').trim();
const ytBudget = () => parseInt(process.env.YT_DAILY_BUDGET || '8000', 10);

async function ytUnitsToday() { return (await rget(`pable:yt:units:${pacificDate()}`)) || 0; }
async function ytBlocked() { return !!(await rget('pable:yt:blocked')); }

// Every YouTube call goes through here: counts units, stops at the budget, spots Google's quota errors
async function yt(path, params, units) {
  const key = ytKey();
  if (!key) throw new QuotaError('no YOUTUBE_API_KEY');
  if (await ytBlocked()) throw new QuotaError('quota used up until midnight Pacific');
  const used = await ytUnitsToday();
  if (used + units > ytBudget()) throw new QuotaError(`daily budget reached (${used}/${ytBudget()} units)`);
  if (redis) { try { const k = `pable:yt:units:${pacificDate()}`; await redis.set(k, JSON.stringify(used + units), { EX: 2 * 86400 }); } catch (_) {} }
  const qs = Object.entries({ ...params, key }).map(([k, v]) => `${k}=${enc(v)}`).join('&');
  try {
    return await getJSON(`${YT}/${path}?${qs}`);
  } catch (e) {
    const reason = e.body?.error?.errors?.[0]?.reason || '';
    if (/quotaExceeded|dailyLimitExceeded|rateLimitExceeded/.test(reason)) {
      await rset('pable:yt:blocked', { reason, at: Date.now() }, secsToPacificMidnight());
      note('youtube', `Google says ${reason} — pausing until midnight Pacific`);
      throw new QuotaError(reason);
    }
    note('youtube', `${path}: ${e.message}${reason ? ' (' + reason + ')' : ''}`);
    throw e;
  }
}

// Trusted channels. "food"/"life" channels are matched on the period, the rest on names.
// Override in Railway with PABLE_YT_CHANNELS="@Handle:food,@Other,..."
const DEFAULT_CHANNELS = [
  // food & daily life: matched on the period, not on names
  '@TastingHistory:food', '@Townsends:food', '@WeirdHistoryFood:food', '@HistoryinaGlass:food', 'PLCfyaSfs-7czFdk5KWbGEOiPNVK-WL4bq:food:A Taste of History with Walter Staib',
  // playlists can carry the years they cover ("PL…:food:Label:1910-1920"): every video in them fits those years
  'PLx2QMoA1Th9deXXbo7htq21CUPqEPPGuc:food:The Victorian Way (English Heritage):1837-1901',
  'PLUTu75NRI9mzbTjQiu3AvnoiD-b-Qhww4:food:Handed Down Kitchen:1910-1919',
  'PLUTu75NRI9mw69OuxxBbnRkgfNHs-5CVU:food:Handed Down Kitchen',
  '@1940sCooking:food:1940s Cooking:1936-1955',
  // documentary / explainer channels: matched on event names and people
  '@KingsandGenerals', '@HistoriaCivilis', '@EpicHistoryTV', '@OverSimplified', '@ExtraHistory',
  '@HistoryMatters', '@TheArmchairHistorian', '@SimpleHistory', '@InvictaHistory', '@BazBattles',
  '@TheGreatWar', '@WorldWarTwo', '@FallofCivilizations', '@ToldinStone', '@sandrhomanhistory',
  '@TimelineChannel', '@TheHistoryGuyChannel', '@VoicesofthePast',
  '@WeirdHistory', '@AbsoluteHistory', '@HISTORY', '@HistoryHit', '@MarkFeltonProductions',
  '@Lindybeige', '@RealTimeHistory', '@Biographics', '@SmithsonianChannel',
  // movie-vs-reality channels: the event is usually named in the description, not the title
  '@HistoryBuffs:commentary', '@DrunkHistory:commentary:Drunk History',
  'v=6YcEUPaAVws:commentary:Reel History',          // historian Jared Frederick on history films (channel found from one of its videos)
  // Drunk History segments on other channels. The 5th field keeps only videos whose title or description says so.
  // "v=VIDEOID" means "the channel that posted this video" (for channels whose @handle we don't know).
  'PLD7nPL1U-R5pSwKIcVaIQrG5BnGMbHI5H:commentary:Drunk History (Comedy Central)',
  'v=Wi8kGPaV2jU:commentary:Drunk History UK (Comedy Central UK)::drunk history',
  '@funnyordie:commentary:Drunk History (Funny Or Die)::drunk history',
  'PLRcB4n4CGcy80LeWmr3kc33A2t-yopjV4:commentary:Drunk History::drunk history',
  'PLNMjaoAwa3q76U6JGXyU8du3bMqb1GZDw:commentary:Drunk History::drunk history',
];
function channelList() {
  const raw = (process.env.PABLE_YT_CHANNELS || '').trim();
  return (raw ? raw.split(',') : DEFAULT_CHANNELS).map(s => s.trim()).filter(Boolean).map(s => {
    const [first, kind, rawLabel, span, only] = s.split(':');
    const label = rawLabel && !/^-?\d+--?\d+$/.test(rawLabel) ? rawLabel : '';
    const m = /^(-?\d+)-(-?\d+)$/.exec(span || (/^\d+-\d+$/.test(rawLabel || '') ? rawLabel : '') || '');
    const era = m ? { from: +m[1], to: +m[2] } : null;
    const filter = only ? new RegExp('\\b' + only.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+') + '\\b', 'i') : null;
    const base = { kind: kind || 'history', era, label, only: filter, onlyText: only ? only.trim() : '' };
    if (/^(PL|UU|OL|FL)[\w-]{10,}$/.test(first)) return { ...base, handle: first, playlist: first, label: label || first };
    if (/^v=[\w-]{11}$/.test(first)) return { ...base, handle: first, fromVideo: first.slice(2) };
    return { ...base, handle: first.startsWith('@') ? first : '@' + first };
  });
}

const CATALOG_DAYS = 7;
let _catalogs = null;          // in memory: [{ handle, kind, title, videos:[{id,t,th,d}] }]
let _catalogRun = null;

async function loadCatalogs() {
  if (_catalogs) return _catalogs;
  const out = [];
  for (const c of channelList()) { const cat = await rget(`pable:yt:cat:${c.handle.toLowerCase()}`); if (cat) out.push({ ...cat, videos: [...(cat.videos || [])], kind: c.kind, era: c.era, label: c.label, only: c.only }); }
  // the saved video library (Rob's lists of known videos) goes in too, so those videos are always found
  _catalogs = videolibrary.mergeInto(out);
  return out;
}

// Read each channel's uploads list (1 unit per 50 videos). Weekly.
function refreshCatalogs(force = false) {
  if (_catalogRun) return _catalogRun;
  _catalogRun = (async () => {
    const report = [];
    for (const c of channelList()) {
      const k = `pable:yt:cat:${c.handle.toLowerCase()}`;
      const cur = await rget(k);
      const DLEN = 1500;   // the whole description, or near it: chapters and the places it names are often well down it
      if (!force && cur && cur.videos?.length && (cur.dlen || 400) >= DLEN && Date.now() - cur.at < CATALOG_DAYS * 86400000) { report.push(`${c.handle}: ${cur.videos.length} (fresh)`); continue; }
      try {
        let ch = await rget(`pable:yt:chan:${c.handle.toLowerCase()}`);
        if (c.playlist) ch = { id: null, title: c.label, uploads: c.playlist, subs: null, views: null };
        else if (!ch || ch.subs === undefined) {
          let lookup = { forHandle: c.handle };
          if (c.fromVideo) {
            const vd = await yt('videos', { part: 'snippet', id: c.fromVideo }, 1);
            const cid = vd.items?.[0]?.snippet?.channelId;
            if (!cid) { note('youtube channels', `${c.handle}: video not found`); report.push(`${c.handle}: video not found`); continue; }
            lookup = { id: cid };
          }
          const d = await yt('channels', { part: 'snippet,contentDetails,statistics', ...lookup }, 1);
          const it = d.items?.[0];
          if (!it) { note('youtube channels', `${c.handle} not found — check the handle`); report.push(`${c.handle}: not found`); continue; }
          ch = { id: it.id, title: it.snippet?.title, uploads: it.contentDetails?.relatedPlaylists?.uploads,
            subs: it.statistics?.hiddenSubscriberCount ? null : num(it.statistics?.subscriberCount), views: num(it.statistics?.viewCount) };
          await rset(`pable:yt:chan:${c.handle.toLowerCase()}`, ch, 120 * 86400);
        }
        const videos = []; let page = '';
        for (let n = 0; n < (c.only && !c.playlist ? 10 : 80); n++) {     // a filtered channel: its recent uploads, then a search (below)
          const d = await yt('playlistItems', { part: 'snippet', playlistId: ch.uploads, maxResults: 50, ...(page ? { pageToken: page } : {}) }, 1);
          for (const it of d.items || []) {
            const s = it.snippet || {};
            const id = s.resourceId?.videoId;
            if (!id || /^(private|deleted) video$/i.test(s.title || '')) continue;
            if (c.only && !c.only.test(`${s.title || ''} ${s.description || ''}`)) continue;   // e.g. only Drunk History on Comedy Central UK
            videos.push({ id, t: s.title, th: s.thumbnails?.medium?.url || s.thumbnails?.default?.url || '', d: (s.description || '').slice(0, DLEN) });
          }
          page = d.nextPageToken; if (!page) break;
        }
        // A big channel where we only want one show (Drunk History on Comedy Central UK): older segments sit past the
        // uploads we read, so search the channel for the show by name (100 units a page, once a week, 3 pages at most)
        if (c.only && !c.playlist && ch.id) {
          let sp = '';
          for (let n = 0; n < 3; n++) {
            const d = await yt('search', { part: 'snippet', channelId: ch.id, q: c.onlyText, type: 'video', maxResults: 50, ...(sp ? { pageToken: sp } : {}) }, 100);
            for (const it of d.items || []) {
              const id = it.id?.videoId, sn = it.snippet || {};
              if (!id || videos.some(v => v.id === id) || !c.only.test(`${sn.title || ''} ${sn.description || ''}`)) continue;
              videos.push({ id, t: decode(sn.title), th: sn.thumbnails?.medium?.url || sn.thumbnails?.default?.url || '', d: decode(sn.description || '').slice(0, DLEN) });
            }
            sp = d.nextPageToken; if (!sp) break;
          }
        }
        await rset(k, { handle: c.handle, title: ch.title, subs: ch.subs ?? null, views: ch.views ?? null, at: Date.now(), dlen: DLEN, videos }, 30 * 86400);
        report.push(`${c.handle}: ${videos.length}`);
      } catch (e) {
        report.push(`${c.handle}: ${e.message}`);
        if (e instanceof QuotaError) break;
      }
    }
    _catalogs = null;
    console.log('[sources] YouTube channel catalogues:', report.join(' · '));
    return report;
  })().finally(() => { _catalogRun = null; });
  return _catalogRun;
}

// How well a video title names this event (0 = not at all). Higher = more specific:
//   20  names the specific event (Battle of Kolubara)
//   15  the broad topic plus this event's own place or people (World War I + Belgrade/Serbia)
//   10  the event's page name (for a broad page: the whole war — these sort to the end)
//     8  the war the event belongs to (General Order No. 11 → "What Was It Like To Be A Civil War Soldier?")
//    7  one of the key people
// A title with Wikipedia's bracket ("Emma (novel)", "1 World Trade Center (1970–2001)") never appears that way on YouTube:
// search the name, plus the bracket's word when it says what kind of thing it is ("Emma" novel), but not its years
function searchName(n) {
  const m = /^(.*?)\s*\(([^)]*)\)\s*$/.exec(String(n || ''));
  if (!m) return `"${n}"`;
  return /\d/.test(m[2]) ? `"${m[1]}"` : `"${m[1]}" ${m[2]}`;
}
const unbracket = n => String(n || '').replace(/\s*\([^)]*\)\s*$/, '');
function nameScore(text, ctx) {
  const t = norm(text);
  if (eraConflict(text, ctx.year)) return 0;
  let s = 0;
  for (const n of ctx.specificNames || []) if (has(t, norm(n))) s = Math.max(s, 20);
  let broadHit = false;
  for (const n of ctx.eventNames) {
    for (const k of [...new Set([norm(n), norm(unbracket(n))])])
      if ((k.split(' ').length >= 2 || k.length >= 7) && has(t, k)) { s = Math.max(s, 10); broadHit = true; }
    for (const a of aliasesOf(n)) if (has(t, a)) { s = Math.max(s, 10); broadHit = true; }
  }
  for (const w of ctx.wars || []) if (has(t, norm(w)) || aliasesOf(w).some(a => has(t, a))) s = Math.max(s, 8);
  if (ctx.broad && (ctx.specificWords || []).length) {
    const tokens = t.split(' ');
    const yearNear = [...t.matchAll(/\b(1[0-9]{3}|20[0-2][0-9])\b/g)].some(m => Math.abs(+m[1] - ctx.year) <= 2);
    if (broadHit || yearNear) {
      // a place (Belgrade) is the most specific; then the people the sentence is about (Serbian), then the rest
      let dem = 0;
      for (const w of ctx.specificWords) {
        const isDem = DEMONYM_RE.test(w);
        const hit = tokens.some(x => x.length >= 4 && (x === w || x.startsWith(stem(w))));
        if (hit) s = Math.max(s, isDem ? (dem === 0 ? 15 : 13) : 18);
        if (isDem) dem++;
      }
    }
  }
  const peopleOK = !ctx.eventWords?.length || ctx.eventWords.some(w => has(t, w));
  if (peopleOK) for (const p of ctx.peopleNames) {
    const k = norm(p);
    const words = k.split(' ');
    if (has(t, k)) s = Math.max(s, 7);
    // "Roger II of Sicily" → also "Roger II"; "William the Conqueror" stays whole
    else if (words.length >= 3 && /^(i|ii|iii|iv|v|vi|vii|viii|ix|x|xi|xii)$/.test(words[1]) && has(t, words.slice(0, 2).join(' '))) s = Math.max(s, 6);
  }
  return s;
}
// How well a title fits the period (for food / daily-life channels)
function periodScore(text, ctx) {
  const t = norm(text);
  const p = ctx.period || {};
  let s = 0;
  for (const m of t.matchAll(/\b(\d{3,4})(s)?\b/g)) {
    const y = parseInt(m[1], 10);
    if (y < 400 || y > 2030) continue;
    if (m[2]) { const span = y % 100 === 0 ? 100 : 10; if (ctx.year >= y - 5 && ctx.year < y + span + 5) s = Math.max(s, 4); }
    else if (Math.abs(y - ctx.year) <= 25) s = Math.max(s, 4);
  }
  if (p.century && has(t, norm(p.century))) s = Math.max(s, 4);
  let culture = 0;
  for (const c of p.strong || []) {
    const forms = [c, c + 's', ...aliasesOf(c)];
    if (forms.some(f => has(t, f))) culture += c === 'medieval' ? 3 : 4;
  }
  s = Math.max(s, Math.min(culture, 8));
  if (s >= 3) for (const c of p.weak || []) if (has(t, c) || has(t, c + 's')) s += 1;
  return s;
}

// "Fun History": entertaining takes (Weird History, History Buffs, Drunk History). They get their own slider.
const FUN_CHANNEL = /weird history|history buffs|drunk history|reel history/i;
const isFun = ch => ch.kind === 'commentary' || (ch.kind !== 'food' && ch.kind !== 'life' && FUN_CHANNEL.test(`${ch.title || ''} ${ch.handle || ''}`));
const fromCatalog = (v, ch, why, s) => ({ id: v.id, title: v.t, channel: (ch.label && !/^(PL|UU|OL|FL)/.test(ch.label) ? ch.label : '') || ch.title || ch.handle, thumb: v.th, why, subs: ch.subs ?? null, rank: s || 0 });

// Does the description name the event itself? (Event names only — people names in descriptions are too noisy.)
// This is what finds "History Buffs: Braveheart" for the Battle of Stirling Bridge.
function descScore(desc, ctx, broadOK = true) {
  if (!desc) return 0;
  const t = norm(desc);
  for (const n of ctx.specificNames || []) if (has(t, norm(n))) return 8;
  if (!broadOK) return 0;
  for (const n of ctx.eventNames) {
    const k = norm(n); if ((k.split(' ').length >= 2 || k.length >= 7) && has(t, k)) return 5;
    for (const a of aliasesOf(n)) if (has(t, a)) return 5;
  }
  for (const w of ctx.wars || []) if (has(t, norm(w)) || aliasesOf(w).some(a => has(t, a))) return 4;
  return 0;
}

// ─── What a video's description says ─────────────────────────────────────
// Descriptions carry the context a title leaves out ("WWII in Colour, episode 7: … Omaha Beach, Pointe du Hoc"), but
// also boilerplate: links, sponsors, "sign up to History Hit", lists of the channel's other videos. That is removed
// first, so a promo or a list of other topics never makes a match.
const BOILER = /https?:\/\/|www\.|\bsubscribe\b|\bpatreon\b|\bsponsor|\bmerch\b|\bsign up\b|\bjoin (?:the|us|our)\b|\bmembers?hip\b|\bfollow (?:us|me)\b|\binstagram\b|\btwitter\b|\bfacebook\b|\btiktok\b|\bdiscord\b|\bpodcast\b|\bnewsletter\b|©|all rights reserved|\blicen[cs]e|\bmusic by\b|\baffiliate\b|\bpromo code\b|\bcheck out\b|\bwatch (?:more|next|our)\b|\bplaylist\b|\bnetflix for history\b|@\w/i;
function cleanDesc(desc) {
  return String(desc || '').split(/\r?\n/).map(l => l.trim()).filter(l => l && !BOILER.test(l) && !/^#\w+(\s+#\w+)*$/.test(l)).join('\n');
}
// Chapters: "0:00 Intro / 12:31 The D-Day landings / 1:02:10 Aftermath" → [{ start: 751, label: 'The D-Day landings' }]
function chaptersOf(desc) {
  const out = [];
  for (const line of String(desc || '').split(/\r?\n/)) {
    const m = /^\s*[\[(]?((?:\d{1,2}:)?\d{1,2}:\d{2})[\])]?\s*[-–—:|•]?\s*(.{3,120})$/.exec(line);
    if (!m) continue;
    const start = m[1].split(':').map(Number).reduce((a, b) => a * 60 + b, 0);
    out.push({ start, label: m[2].trim() });
  }
  return out.length >= 2 ? out : [];         // one timestamp is a mention, not a chapter list
}
// How specific a title is: 1 names the event itself, 2 its own place or people with the topic, 3 only the war (or, for
// a broad page, only the whole war's name), 4 only a person. For a broad page ("World War II: …") the event itself is
// one of its specific names (20); otherwise the event's own name or aliases (10) already are the event.
const levelOf = (sc, ctx = {}) => ctx.broad ? (sc >= 20 ? 1 : sc >= 13 ? 2 : sc >= 8 ? 3 : 4) : (sc >= 10 ? 1 : sc >= 8 ? 3 : 4);

/* The description's clues for one video, given how well its title alone names the event:
   { score, level, start, chapter, otherEra }
   • a chapter that names the event: the video plays from there, and counts as about the event (level 1)
   • a title naming only the war or a person, with a description naming the event ("WWII in Colour: Victory in the
     West" + "… the Normandy landings, Omaha Beach …"): level 2
   • a weak title with a description clearly about another era: otherEra (dropped) */
function descClues(desc, title, ctx, titleScore) {
  const raw = String(desc || '');
  const clean = cleanDesc(raw);
  let score = titleScore, level = levelOf(titleScore, ctx), start = null, chapter = null;
  if (level > 1) for (const c of chaptersOf(raw)) {
    if (eraConflict(c.label, ctx.year)) continue;
    const cs = nameScore(c.label, ctx);
    if (levelOf(cs, ctx) === 1) { score = Math.max(score, cs); level = 1; start = c.start; chapter = c.label; break; }
  }
  const ds = descScore(clean, ctx, false);                  // a specific name of a broad page's event (8)
  const ev = descScore(clean, ctx, true);                   // …or the event's own name or aliases (5), the war (4)
  const namesEvent = ds === 8 || (!ctx.broad && ev === 5);
  if (start == null && level > 2 && namesEvent) { level = 2; score = Math.max(score, titleScore >= 6 ? titleScore + 1 : 9); }
  const otherEra = level > 1 && !namesEvent && clean.length > 40 && eraConflict(clean, ctx.year);
  return { score, level, start, chapter, otherEra };
}
// Fill from level 1 down; levels 3 and 4 only while fewer than the target are shown. The rest is the reserve.
function fillByLevel(list, target, cap = 50) {
  const out = [], reserve = [];
  for (const lv of [1, 2, 3, 4]) {
    const these = list.filter(v => (v.level || 4) === lv).sort((a, b) => (b.rank || 0) - (a.rank || 0));
    for (const v of these) {
      if (out.length < cap && (lv <= 2 || out.length < target)) out.push(v); else reserve.push(v);
    }
  }
  return { videos: out, reserve: reserve.slice(0, 15) };
}

const PERIOD_VAGUE = new Set(['medieval', 'renaissance', 'baroque']);
function periodFits(text, ctx) {
  const n = ' ' + norm(text) + ' ';
  const words = [...(ctx.period?.strong || []).filter(c => !PERIOD_VAGUE.has(c)).flatMap(c => [c, ...aliasesOf(c)]), ...placeWords(ctx)];
  return words.some(w => w && n.includes(' ' + w + ' '));
}

// Movie reviews, narrow first: with `target` films about the event itself reviewed, reviews of films about the whole
// war are left out (Gods and Generals for Fredericksburg, not Glory or Free State of Jones)
function narrowFilms(items, target = 3) {
  const own = new Set(items.filter(x => x.v.film && x.v.level === 1).map(x => x.v.film));
  return own.size >= target ? items.filter(x => !(x.v.film && x.v.level === 3)) : items;
}

async function catalogMatches(ctx) {
  const cats = await loadCatalogs();
  const direct = [], period = [], fun = [];
  // Films about this event, so History Buffs' "how accurate is this movie?" breakdown can be found
  const filmList = films.filmsFor(ctx.year, [ctx.text, ...(ctx.eventNames || []), ...(ctx.specificNames || []), ...(ctx.peopleNames || []), ...(ctx.wars || [])].join(' | '));
  for (const ch of cats) {
    const funCh = isFun(ch);
    const into = funCh ? fun : direct;
    for (const v of ch.videos || []) {
      if (/#shorts?\b/i.test(v.t)) continue;
      if (ch.only && !ch.only.test(`${v.t} ${v.d || ''}`)) continue;
      const cooking = ch.kind === 'food' || ch.kind === 'life';
      if (cooking) {
        if (eraConflict(v.t, ctx.year)) continue;
        const ns = nameScore(v.t, ctx);
        if (ns >= 6) { period.push({ s: 6 + ns / 2, subs: ch.subs || 0, v: fromCatalog(v, ch, 'period', 6 + ns / 2) }); continue; }
        if (ch.era && ctx.year >= ch.era.from && ctx.year <= ch.era.to) { period.push({ s: 6, subs: ch.subs || 0, v: fromCatalog(v, ch, 'period', 6) }); continue; }
        if (ch.era) continue;                         // a dated playlist outside its years: never
        const ps = periodScore(v.t, ctx);             // the title has to say the period
        if (ps >= 4 && periodFits(v.t, ctx)) period.push({ s: ps, subs: ch.subs || 0, v: fromCatalog(v, ch, 'period', ps) });
        continue;
      }
      if (ch.kind === 'commentary' && filmList.length) {
        const film = films.filmInTitle(v.t, filmList);
        if (film) { const fs = film.specific ? 14 : 9; fun.push({ s: fs, subs: ch.subs || 0, v: { ...fromCatalog(v, ch, 'film', fs), film: film.title, level: film.specific ? 1 : 3 } }); continue; }
      }
      const ns0 = nameScore(v.t, ctx);
      const clue = ns0 >= 6 || v.d ? descClues(v.d, v.t, ctx, ns0) : { score: ns0, level: levelOf(ns0, ctx), start: null };
      if (clue.otherEra) continue;
      const ns = clue.score;
      if (ns >= 6) { into.push({ s: ns + 1, subs: ch.subs || 0, v: { ...fromCatalog(v, ch, clue.start != null ? 'chapter' : ns > ns0 ? 'description' : 'name', ns + 1), level: clue.level ?? levelOf(ns, ctx), ...(clue.start != null ? { start: clue.start, chapter: clue.chapter } : {}) } }); continue; }
      const ds = descScore(ch.kind === 'commentary' ? v.d : (v.d || '').slice(0, 150), ctx, ch.kind === 'commentary');
      if (ds && !eraConflict(v.t, ctx.year)) { into.push({ s: ds, subs: ch.subs || 0, v: { ...fromCatalog(v, ch, 'description', ds), level: ds === 8 || (!ctx.broad && ds === 5) ? 2 : 3 } }); continue; }
      // fun channels: a segment dated to the event's own year ("The 1914 Christmas Truce")
      if (funCh && ctx.year >= 1500 && !eraConflict(v.t, ctx.year) && [...norm(v.t).matchAll(/\b(1[0-9]{3}|20[0-2][0-9])\b/g)].some(m => +m[1] === ctx.year)) {
        fun.push({ s: 4, subs: ch.subs || 0, v: fromCatalog(v, ch, 'year', 4) }); continue;
      }
    }
  }
  const top = (a, n) => a.sort((x, y) => (y.s - x.s) || (y.subs - x.subs)).map(x => x.v).filter((v, i, arr) => arr.findIndex(z => z.id === v.id) === i).slice(0, n);
  // a dated playlist can match dozens: keep the cooking slider varied (at most 4 from any one channel)
  const varied = (list, n) => { const per = {}; return list.filter(v => (per[v.channel] = (per[v.channel] || 0) + 1) <= 12).slice(0, n); };
  // equally good matches take turns by channel (Weird History, Reel History, History Buffs …), 15 at most from one channel
  const mixed = (list, n, cap = 15) => {
    const out = [], per = {};
    for (let i = 0; i < list.length;) {
      let j = i; while (j < list.length && list[j].s === list[i].s) j++;
      const groups = {}; for (const x of list.slice(i, j)) (groups[x.v.channel] = groups[x.v.channel] || []).push(x);
      const queues = Object.values(groups);
      for (let k = 0; queues.some(q => k < q.length); k++) for (const q of queues) if (q[k] && (per[q[k].v.channel] = (per[q[k].v.channel] || 0) + 1) <= cap) out.push(q[k]);
      i = j;
    }
    return out.map(x => x.v).filter((v, i, arr) => arr.findIndex(z => z.id === v.id) === i).slice(0, n);
  };
  const sorted = a => a.sort((x, y) => (y.s - x.s) || (y.subs - x.subs));
  // movie reviews, narrow first: with FILM_TARGET (3) reviews of films about the event itself, none of films about the whole war
  const funKept = narrowFilms(fun, parseInt(process.env.FILM_TARGET || '3', 10));
  return { direct: mixed(sorted(direct), 50, 25), period: varied(top(period, 80), 40), fun: mixed(sorted(funKept), 40) };
}

// Is each video still there and playable on Pable? 1 unit for up to 50. → Map id → { ok, why }. A failed call throws:
// a video is never marked gone because YouTube didn't answer.
async function ytAvailability(ids) {
  const out = new Map(), list = uniq((ids || []).filter(Boolean));
  for (let i = 0; i < list.length; i += 50) {
    const batch = list.slice(i, i + 50);
    const d = await yt('videos', { part: 'status', id: batch.join(','), maxResults: 50 }, 1);
    const got = new Map((d.items || []).map(it => [it.id, it]));
    for (const id of batch) {
      const it = got.get(id);
      if (!it) out.set(id, { ok: false, why: 'taken down or private' });
      else if (!['public', 'unlisted'].includes(it.status?.privacyStatus)) out.set(id, { ok: false, why: it.status?.privacyStatus || 'not public' });
      else if (it.status?.embeddable === false) out.set(id, { ok: false, why: 'no longer allowed on other sites' });
      else if (it.status?.uploadStatus && !['processed', 'uploaded'].includes(it.status.uploadStatus)) out.set(id, { ok: false, why: it.status.uploadStatus });
      else out.set(id, { ok: true });
    }
  }
  return out;
}

// Subscribers + views, so search results from unknown channels can be judged. 2 units per search.
const minSubs  = () => parseInt(process.env.YT_MIN_SUBS  || '25000', 10);
const minViews = () => parseInt(process.env.YT_MIN_VIEWS || '3000', 10);
async function ytStats(videoIds, channelIds) {
  const views = {}, subs = {}, descs = {}, secs = {};
  const vids = uniq(videoIds), chans = uniq(channelIds);
  if (vids.length) {
    // the full description and the length come with the views at no extra cost (one unit for up to 50 videos)
    const d = await yt('videos', { part: 'statistics,snippet,contentDetails', id: vids.join(','), maxResults: 50 }, 1);
    for (const it of d.items || []) {
      views[it.id] = num(it.statistics?.viewCount);
      descs[it.id] = decode(it.snippet?.description || '').slice(0, 3000);
      const m = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(it.contentDetails?.duration || '');
      if (m) secs[it.id] = (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0);
    }
  }
  const need = [];
  for (const c of chans) { const hit = await rget(`pable:yt:chstat:${c}`); if (hit) subs[c] = hit.subs; else need.push(c); }
  if (need.length) {
    const d = await yt('channels', { part: 'statistics', id: need.join(','), maxResults: 50 }, 1);
    for (const it of d.items || []) {
      const v = it.statistics?.hiddenSubscriberCount ? null : num(it.statistics?.subscriberCount);
      subs[it.id] = v; await rset(`pable:yt:chstat:${it.id}`, { subs: v }, 30 * 86400);
    }
  }
  return { views, subs, descs, secs };
}

async function ytSearch(q, ctx) {
  const k = `pable:yt:q2:${norm(q).slice(0, 150)}`;
  const hit = await rget(k);
  if (hit) { videofinds.remember(hit, { query: q, event: ctx?.key || '' }).catch(() => {}); return hit; }   // older searches fill the library too
  const d = await yt('search', { part: 'snippet', q, type: 'video', videoEmbeddable: 'true', maxResults: 15,
    relevanceLanguage: 'en', safeSearch: 'strict' }, 100);
  const raw = (d.items || []).filter(it => it.id?.videoId);
  const st = await ytStats(raw.map(it => it.id.videoId), raw.map(it => it.snippet?.channelId));
  const items = raw.map(it => ({ id: it.id.videoId, title: decode(it.snippet?.title), channel: it.snippet?.channelTitle,
    thumb: it.snippet?.thumbnails?.medium?.url || '', desc: st.descs?.[it.id.videoId] || decode(it.snippet?.description || '').slice(0, 200),
    secs: st.secs?.[it.id.videoId] ?? null, subs: st.subs[it.snippet?.channelId] ?? null, views: st.views[it.id.videoId] ?? null }));
  await rset(k, items, (items.length ? TOPIC_DAYS : 7) * 86400);
  await videofinds.remember(items, { query: q, event: ctx?.key || '' }).catch(() => {});   // every result, for next time
  return items;
}
const decode = (s) => String(s || '').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');

// Videos for one event → { videos, periodVideos, pending }
async function youtubeFor(ctx, { fresh = false } = {}) {
  const run = async () => {
    const { direct, period: matchedPeriod, fun } = await catalogMatches(ctx);
    // hand-picked videos for the event's war or era (curated-videos.js) lead each slider
    const picked = videolibrary.curatedFor(ctx);
    const lead = (first, rest) => [...first, ...rest.filter(v => !first.some(x => x.id === v.id))];
    const videos = lead(picked.videos, direct);
    const funVideos = lead(picked.fun, fun);
    const period = lead(picked.cooking, matchedPeriod);
    let pending = false;
    // what happened, for the YouTube log: where videos came from and why others were dropped
    const why = { notAbout: 0, otherEra: 0, shorts: 0, songOrTrailer: 0, smallChannel: 0, fewViews: 0, kept: 0, fromSmaller: 0, chapters: 0, liftedByDescription: 0 };
    const held = [];
    const add = (items, source = 'search') => {
      let kept = 0;
      for (const v of items) {
        if (videos.length >= 70) break;
        if (videos.some(x => x.id === v.id) || funVideos.some(x => x.id === v.id)) continue;
        // the title first; then the description's clues (a chapter about the event, the event named, another era)
        const ts = nameScore(v.title, ctx);
        const clue = descClues(v.desc, v.title, ctx, ts);
        const sc = clue.score;
        if (clue.otherEra) { why.otherEra++; continue; }
        if (sc < 6) { why.notAbout++; continue; }                                                   // must actually be about the event
        if (/#shorts?\b/i.test(v.title + ' ' + (v.desc || '')) || (v.secs != null && v.secs <= 60)) { why.shorts++; continue; }     // one-minute clips
        if (clue.start != null) why.chapters++; else if (sc > ts) why.liftedByDescription++;
        if (NOT_HISTORY_VIDEO.test(v.title)) { why.songOrTrailer++; continue; }                     // songs named after the event, trailers
        // smaller channels and less-watched videos are held back, and used only if the event would otherwise have few videos
        if (v.subs != null && v.subs < minSubs()) { why.smallChannel++; held.push({ v, sc, source, level: clue.level }); continue; }
        if (v.views != null && v.views < minViews()) { why.fewViews++; held.push({ v, sc, source, level: clue.level }); continue; }
        const item = { id: v.id, title: v.title, channel: v.channel, thumb: v.thumb, why: source, subs: v.subs ?? null, views: v.views ?? null, rank: sc, level: clue.level,
          ...(clue.start != null ? { start: clue.start, chapter: clue.chapter } : {}) };
        kept++; why.kept++;
        if (FUN_CHANNEL.test(v.channel || '')) { if (!funVideos.some(x => x.id === v.id)) funVideos.push(item); continue; }
        videos.push(item);
      }
      return kept;
    };
    const fromLists = videos.length;
    const ENOUGH = parseInt(process.env.YT_ENOUGH || '8', 10);   // with this many good videos already, don't search
    // a broad page ("World War I"): search for this event, not the whole war
    const q1 = ctx.broad
      ? (ctx.specificNames?.length ? ctx.specificNames.slice(0, 2).map(n => `"${n}"`).join('|')
         : (ctx.specificWords?.length ? `"${ctx.eventNames[0]}" ${ctx.specificWords.slice(0, 2).join(' ')}` : ''))
      : ctx.eventNames.slice(0, 3).map(searchName).join('|');
    // the person search is for a real person (Wikidata gave a birth year), never a place like "Manhattan" or "Zimbabwe"
    const person = (ctx.people || []).filter(p => p.born != null).map(p => p.name).find(p => !ctx.eventNames.some(n => norm(n).includes(norm(p))));
    // 1. videos earlier searches found (free)
    const names = ctx.broad ? (ctx.specificNames || []) : [...(ctx.specificNames || []), ...ctx.eventNames.slice(0, 3)];
    let fromLibrary = 0;
    try { fromLibrary = add(await videofinds.lookup([...names, ...(person ? [person] : [])]), 'saved'); } catch (_) {}
    // 2. a YouTube search (100 units) only when the lists and the library haven't given enough
    const searches = [];
    try {
      if (q1 && videos.length < ENOUGH) { const r = await ytSearch(q1, ctx); searches.push({ q: q1, found: r.length, kept: add(r) }); }
      if (videos.length < 6 && person) { const q = `"${person}"`; const r = await ytSearch(q, ctx); searches.push({ q, found: r.length, kept: add(r) }); }
    } catch (e) {
      if (e instanceof QuotaError) pending = true; else note('youtube search', e.message);
      searches.push({ q: q1, error: e.message });
    }
    // A lesser-known event (a pope of 401, the Kingston ash spill) is mostly covered by smaller channels: when the big
    // ones give fewer than YT_FEW (5) videos, add the best of the smaller ones that are still real channels with an audience
    const FEW = parseInt(process.env.YT_FEW || '5', 10);
    if (videos.length < FEW) {
      const floorSubs = parseInt(process.env.YT_MIN_SUBS_SMALL || '2000', 10), floorViews = parseInt(process.env.YT_MIN_VIEWS_SMALL || '500', 10);
      const extra = held.filter(h => (h.v.subs == null || h.v.subs >= floorSubs) && (h.v.views == null || h.v.views >= floorViews))
        .sort((a, b) => b.sc - a.sc || (b.v.views || 0) - (a.v.views || 0));
      for (const h of extra) {
        if (videos.length >= FEW * 2) break;
        if (videos.some(x => x.id === h.v.id) || funVideos.some(x => x.id === h.v.id)) continue;
        videos.push({ id: h.v.id, title: h.v.title, channel: h.v.channel, thumb: h.v.thumb, why: h.source + '-small', subs: h.v.subs ?? null, views: h.v.views ?? null, rank: h.sc - 1, level: h.level || levelOf(h.sc, ctx) });
        why.fromSmaller++;
      }
    }
    videofinds.log(pacificDate(), { event: ctx.key, year: ctx.year, fromLists, fromLibrary, curated: picked.videos.length + picked.fun.length,
      searches: searches.length ? searches : (q1 ? `skipped: ${videos.length} already` : 'no search words'), dropped: why, final: videos.length, fun: funVideos.length, pending }).catch(() => {});
    videos.sort((a, b) => (b.rank || 0) - (a.rank || 0));               // specific at the front, general at the end
    // narrow first: the event itself, then its own place, people or name; the whole war and people alone only to reach
    // the target. What doesn't make it is kept as the reserve, to replace a video that is taken down.
    const TARGET = parseInt(process.env.YT_TARGET || '12', 10);
    const filledBy = fillByLevel(videos.map(v => ({ ...v, level: v.level || (v.why === 'curated' || v.curated ? 1 : levelOf(v.rank || 0, ctx)) })), TARGET, 50);
    videos.splice(0, videos.length, ...filledBy.videos);
    const levels = { 1: 0, 2: 0, 3: 0, 4: 0 }; for (const v of videos) levels[v.level]++;
    funVideos.sort((a, b) => (b.rank || 0) - (a.rank || 0));
    return { videos, reserve: filledBy.reserve, levels, funVideos: funVideos.slice(0, 40), periodVideos: period.filter(v => !videos.some(x => x.id === v.id)).slice(0, 40), pending };
  };
  if (fresh) return run();
  // Only keep complete answers long-term; a run cut short by quota is retried later
  const k = `pable:topic:v8:yt:${norm(ctx.key).slice(0, 160)}`;   // v8: levels, description clues, chapters
  const hit = await rget(k);
  if (hit && !hit.v.pending) return hit.v;
  const v = await run();
  if (!v.pending) await rset(k, { v, at: Date.now() }, (v.videos.length ? 45 : 3) * 86400);
  return v;
}

// ═══════════════════════════════════════════════════════════════════════
// COINS & ART
// ═══════════════════════════════════════════════════════════════════════
const MET = 'https://collectionapi.metmuseum.org/public/collection/v1';
const COIN_WORDS = /\b(coins?|denarius|denarii|penny|pennies|pfennig|solidus|dirham|dinar|florin|ducat|groat|stater|drachm|tetradrachm|obol|aureus|sestertius|follis|thaler|taler|doubloon|escudo|guinea|sovereign|shilling|mohur|rupee|real|reales|livre|sou|ecu|écu|noble|angel|bracteate|hyperpyron|miliaresion|cash coin|mon|tremissis|siliqua|antoninianus|cents?|dollars?|halfpenny|farthing|dimes?|pistareen|pesos?|francs?|lira|groschen|kreuzer|kopeks?|kopecks?|krona|ore|half dollar|pence)\b/i;

// Things with "coin" in the name that aren't coins: they belong with the artifacts, not the coins
const NOT_COIN = /\b(coin[ -]?(purse|bank|box|holder|scale|scales|weight|weights|balance|tray|cabinet|case|dish|silver|spoon|mould|mold|die|press|counter|sorter|changer|glass|pendant|bracelet|necklace|brooch|ring)|purse|piggy ?bank|money ?box|reticule|wallet|spoons?|ladle|tankard|beaker|cup|bowl|teapot|jewel+ery|necklace|bracelet|brooch|pendant)\b/i;
const isCoin = o => COIN_WORDS.test(`${o.objectName} ${o.classification} ${o.title}`) && !NOT_COIN.test(`${o.objectName} ${o.classification} ${o.title}`);

// Wikimedia Commons sorts coins by year ("Category:1862 coins", "Category:1862 coins of the United States"):
// for events that name no ruler, the coins struck that year, the event's own country first
// A YouTube result that is a song, a music video or a trailer named after the event, not a history video about it
const NOT_HISTORY_VIDEO = /\b(official (music )?video|official audio|official visuali[sz]er|lyric video|lyrics?\)|\(lyrics|music video|official trailer|teaser trailer|\(audio\)|full album|remix|ft\.|feat\.)/i;
// Files that turn up in Commons' year-of-coins categories but are not money
const NOT_MONEY_THING = /\b(monitor|device|medical|machine|camera|computer|telephone|radio|clock|watch|vehicle|car|truck|bus|train|aircraft|building|house|logo|map|poster|book|stamp|medal|badge|pin|token dispenser|vending)\b/i;
async function commonsYearCoins(ctx) {
  const y = ctx.year; if (!(y >= 1500 && y <= 2000)) return [];
  const where = uniq([...(ctx.countries || []), ...(ctx.places || [])]).slice(0, 3);
  const wanted = where.map(p => norm(p)).filter(Boolean);
  const out = [];
  const take = async (cat, own) => {
    const d = await getJSON(`https://commons.wikimedia.org/w/api.php?action=query&format=json&formatversion=2&generator=categorymembers&gcmtitle=${enc('Category:' + cat)}&gcmtype=file&gcmlimit=40&prop=imageinfo&iiprop=url&iiurlwidth=330`);
    for (const pg of d.query?.pages || []) {
      const ii = pg.imageinfo?.[0];
      if (!ii?.thumburl || /\.(svg|pdf|tiff?)$/i.test(ii.url || '')) continue;
      const t = String(pg.title || '').replace(/^File:/, '').replace(/\.\w+$/, '').replace(/_/g, ' ');
      if (NOT_COIN.test(t) || NOT_MONEY_THING.test(t)) continue;
      const here = own || wanted.some(w => norm(t).includes(w) || (DEMONYMS[w] || []).some(d => norm(t).includes(d)));
      out.push({ url: ii.thumburl, caption: t.slice(0, 110), source: 'Wikimedia Commons', link: ii.descriptionurl || null, kind: 'coin', here });
    }
  };
  for (const yy of [y, y - 1, y + 1]) {
    if (out.filter(c => c.here).length >= 8) break;
    for (const p of where) { try { await take(`${yy} coins of ${/^united (states|kingdom)$/i.test(p) ? 'the ' + p : p}`, true); } catch (_) {} }
    try { await take(`${yy} coins`, false); } catch (_) {}
  }
  const seen = new Set();
  const uniqOut = out.filter(c => !seen.has(c.url) && seen.add(c.url));
  // the event's own country first; coins from elsewhere only if there are none from there
  const own = uniqOut.filter(c => c.here);
  return (own.length ? own : uniqOut).slice(0, 10).map(({ here, ...c }) => c);
}

// ── American Numismatic Society (MANTIS, numismatics.org): 600,000+ objects, searchable by year and department,
//    photos public domain. A Numishare site: an Atom search, then each record's NUDS/XML for its photo. ──────────
const ANS_SEARCH = 'https://numismatics.org/search/apis/search';
// the society files coins by department, not country: these countries have a department of their own
const ANS_DEPT = { 'united states': 'North American', 'united states of america': 'North American', 'confederate states of america': 'North American', canada: 'North American',
  mexico: 'Latin American', brazil: 'Latin American', peru: 'Latin American', argentina: 'Latin American', chile: 'Latin American', colombia: 'Latin American',
  cuba: 'Latin American', venezuela: 'Latin American', bolivia: 'Latin American', guatemala: 'Latin American', haiti: 'Latin American',
  china: 'East Asian', japan: 'East Asian', korea: 'East Asian', vietnam: 'East Asian', india: 'South Asian', 'sri lanka': 'South Asian', pakistan: 'South Asian' };
async function getText(url) {
  const r = await fetch(url, { timeout: 20000, headers: { 'User-Agent': UA, Accept: 'application/xml, application/atom+xml, text/xml' } });
  if (!r.ok) { const e = new Error(`HTTP ${r.status}`); e.status = r.status; throw e; }
  return r.text();
}
const xmlDecode = t => String(t || '').replace(/&#34;|&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
// Before 1500 the American Numismatic Society's Roman and Byzantine departments are the richest source there is: an
// event in or about the Roman world (Rome, a pope, an emperor, Constantinople) gets the coins struck around its year.
function ansAncientDept(ctx) {
  const y = ctx.year;
  const hay = norm([ctx.text, ...(ctx.places || []), ...(ctx.countries || []), ...(ctx.eventNames || []), ...(ctx.peopleNames || [])].join(' '));
  if (y >= -30 && y <= 491 && /\b(rom[ae]n?|romans|italy|italia|pope|papal|emperor|caesar|augustus|constantinople|byzantine|gaul|britannia|hispania|carthage|ravenna|milan|vandals?|goths?|huns?)\b/.test(hay)) return 'Roman';
  if (y > 491 && y <= 1453 && /\b(byzantine|constantinople|eastern roman|roman empire|emperor of the romans|komnenos|palaiologos)\b/.test(hay)) return 'Byzantine';
  return null;
}
async function ansAncient(ctx, dept) {
  const y = ctx.year, coins = [], seen = new Set();
  for (const span of [3, 10, 25]) {
    if (coins.length >= 8) break;
    const q = `year_num:[${y - span} TO ${y + span}] AND imagesavailable:true AND department_facet:"${dept}"`;
    let xml = '';
    try { xml = await getText(`${ANS_SEARCH}?q=${enc(q)}&format=atom`); } catch (_) { continue; }
    for (const m of xml.matchAll(/<entry>[\s\S]*?<title>([\s\S]*?)<\/title>[\s\S]*?<id>([^<]+)<\/id>[\s\S]*?<\/entry>/g)) {
      const title = xmlDecode(m[1]).trim(), id = m[2].trim();
      const type = title.replace(/\.\s*[\d.]+$/, '').trim();
      if (seen.has(type.toLowerCase()) || NOT_COIN.test(title) || /counterfeit|\bdie\b|medal|uncertain object/i.test(title)) continue;
      seen.add(type.toLowerCase()); coins.push({ id, title: type });
      if (coins.length >= 8) break;
    }
  }
  return coins;
}
async function ansCoins(ctx) {
  const y = ctx.year;
  if (y < 1500) {
    const dept = ansAncientDept(ctx);
    if (!dept) return [];
    return ansPictures(await ansAncient(ctx, dept));
  }
  if (!(y >= 1500)) return [];
  const where = uniq([...(ctx.countries || []), ...(ctx.places || [])]).filter(p => p && p.split(' ').length <= 4).slice(0, 2);
  if (!where.length) return [];
  const coins = [], notes = [], seen = new Set();
  for (const place of where) {
    const pn = norm(place), dept = ANS_DEPT[pn];
    const named = [pn, ...(DEMONYMS[pn] || []), ...(pn === 'united states of america' ? ['united states'] : [])];
    // coins first (paper left out, so the 100-a-page results aren't all notes), then everything — notes included
    for (const [span, noPaper] of [[0, true], [0, false], [3, true]]) {
      if (coins.length >= 8 && !noPaper && notes.length >= 8) continue;
      if (coins.length >= 8 && noPaper) continue;
      const q = [span ? `year_num:[${y - span} TO ${y + span}]` : `year_num:${y}`, 'imagesavailable:true', dept ? `department_facet:"${dept}"` : `"${place}"`].join(' AND ') + (noPaper ? ' AND NOT paper' : '');
      let xml = '';
      try { xml = await getText(`${ANS_SEARCH}?q=${enc(q)}&format=atom`); } catch (e) { if (noPaper) continue; throw e; }
      for (const m of xml.matchAll(/<entry>[\s\S]*?<title>([\s\S]*?)<\/title>[\s\S]*?<id>([^<]+)<\/id>[\s\S]*?<\/entry>/g)) {
        const title = xmlDecode(m[1]).trim(), id = m[2].trim();
        const type = title.replace(/\.\s*[\d.]+$/, '').replace(/,\s*\d{4}[,.]\d{1,2}[,.]\d{1,2}$|,\s*\d{4}-\d{2}-\d{2}$/, '').trim();   // one of each kind, not 12 copies
        if (seen.has(type.toLowerCase())) continue;
        if (!named.some(w => norm(title).includes(w))) continue;                    // the event's own country
        if (NOT_COIN.test(title) || /counterfeit|\bdie\b|medal|uncertain object/i.test(title)) continue;
        seen.add(type.toLowerCase());
        (/^paper\b/i.test(title) ? notes : coins).push({ id, title: type });
      }
    }
  }
  // money of the era: coins, then the paper money of the time (the Civil War's notes, fractional currency and scrip, say)
  // a spread of what people carried: gold, silver and copper (or tokens) in turn
  const metal = t => /^gold\b/i.test(t) ? 0 : /^silver\b/i.test(t) ? 1 : 2;
  const byMetal = [0, 1, 2].map(k => coins.filter(c => metal(c.title) === k));
  coins.length = 0;
  for (let i = 0; byMetal.some(g => i < g.length); i++) for (const g of byMetal) if (g[i]) coins.push(g[i]);
  const picks = [...coins.slice(0, 8), ...notes.slice(0, Math.max(6, 14 - Math.min(coins.length, 8)))].slice(0, 16);
  return ansPictures(picks);
}
// Each ANS record's own XML gives its photo (the obverse, 350 px, public domain)
async function ansPictures(picks) {
  const recs = await pool(picks, 4, async p => {
    const x = await getText(`https://numismatics.org/collection/${encodeURIComponent(p.id)}.xml`);
    const obv = /<mets:fileGrp USE="obverse">[\s\S]*?<mets:file USE="reference"[^>]*>\s*<mets:FLocat[^>]*xlink:href="([^"]+)"/.exec(x)
      || /<mets:file USE="reference"[^>]*>\s*<mets:FLocat[^>]*xlink:href="([^"]+)"/.exec(x);
    const paper = /^paper\b/i.test(p.title);
    return obv ? { url: obv[1].replace(/^http:/, 'https:'), caption: (paper ? p.title.replace(/^paper\s+/i, '') + ' · paper money' : p.title).slice(0, 120), source: 'American Numismatic Society',
      link: `https://numismatics.org/collection/${p.id}`, kind: /^paper\b/i.test(p.title) ? 'note' : 'coin' } : null;
  });
  return recs.filter(Boolean);
}

async function metSearch(params) {
  const qs = Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => `${k}=${enc(v)}`).join('&');
  const d = await getJSON(`${MET.replace('/v1', '/v1.1')}/search?${qs}&limit=60&offset=0`);
  return d.objectIDs || d.objects || [];
}
async function metObjects(ids) {
  return (await pool(ids, 6, id => getJSON(`${MET}/objects/${id}`))).filter(Boolean);
}
const metItem = (o, kind) => ({ url: o.primaryImageSmall, big: o.primaryImage, caption: [o.title, o.objectDate, o.culture || o.country].filter(Boolean).join(' · ').slice(0, 110),
  source: 'The Met', link: o.objectURL, kind, cls: [o.classification, o.objectName, o.department].filter(Boolean).join(' ') });

const siMediaOf = d => d?.online_media?.media?.find(x => x.type === 'Images' || /image/i.test(x.type || ''));
async function siItems(rows, kind, dbg) {
  dbg?.push(`smithsonian ${kind} rows: ${(rows || []).length}`);
  const list = (rows || []).slice(0, 12);
  const imgs = await pool(list, 4, async r => {
    const d = r.content?.descriptiveNonRepeating || {};
    const m = siMediaOf(d);
    return m?.thumbnail || m?.content || null;
  });
  dbg?.push(`smithsonian ${kind} with image: ${imgs.filter(Boolean).length}${imgs.find(Boolean) ? ' e.g. ' + imgs.find(Boolean) : ''}`);
  const out = [];
  list.forEach((r, i) => {
    const img = imgs[i];
    if (!img) return;
    const d = r.content?.descriptiveNonRepeating || {};
    const ix = r.content?.indexedStructured || {};
    out.push({ url: img.includes('ids.si.edu') && !img.includes('max=') ? img + '&max=480' : img,
      caption: [r.title, ix.date?.[0], ix.place?.[0]].filter(Boolean).join(' · ').slice(0, 110),
      source: 'Smithsonian', link: d.guid || d.record_link || null, kind });
  });
  return out;
}
async function siSearch(q, rows = 12) {
  const key = (process.env.SMITHSONIAN_API_KEY || '').trim();
  if (!key) return [];
  const d = await getJSON(`https://api.si.edu/openaccess/api/v1.0/search?q=${enc(q)}&rows=${rows}&api_key=${key}`);
  return d.response?.rows || [];
}
const decades = (y, span) => { const out = []; for (let d = Math.floor((y - span) / 10) * 10; d <= y + span; d += 10) if (d > 0) out.push(`date:${d}s`); return out; };

// ── Nomisma.org: open numismatic hub (CC BY). Coins are found by the RULER or MINT who issued them,
//    so a coin only appears when it was struck under someone actually in the story. ─────────────
const NOMISMA = 'https://nomisma.org/query';
const NM_PREFIX = `PREFIX nmo: <http://nomisma.org/ontology#>
PREFIX skos: <http://www.w3.org/2004/02/skos/core#>
PREFIX foaf: <http://xmlns.com/foaf/0.1/>
PREFIX dcterms: <http://purl.org/dc/terms/>
PREFIX xsd: <http://www.w3.org/2001/XMLSchema#>
PREFIX rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#>
`;
async function nmQuery(q) {
  let lastErr;
  for (let i = 0; i < 3; i++) {
    try {
      const d = await getJSON(`${NOMISMA}?query=${enc(NM_PREFIX + q)}&output=json`, { timeout: 20000, headers: { Accept: 'application/sparql-results+json' } });
      return d.results?.bindings || [];
    } catch (e) {
      lastErr = e;
      const slow = e.type === 'request-timeout' || /timeout/i.test(e.message || '');
      if (!slow && ![429, 500, 502, 503, 504].includes(e.status)) throw e;
      await sleep(1500 * (i + 1));
    }
  }
  throw lastErr;
}
const sparqlStr = (t) => String(t).toLowerCase().replace(/["\\\n\r]/g, ' ').trim();
const nmYear = (v) => { const m = String(v || '').match(/^(-?)0*(\d{1,4})/); return m ? (m[1] ? -1 : 1) * parseInt(m[2], 10) : null; };

// A person in the story → the Nomisma id for that same person.
// 1) Nomisma links its people to Wikidata / DBpedia, so match on those (no name guessing)
// 2) otherwise an exact English label, or a label that begins with a multi-word base name
//    ("Roger II (494-548/1101-1154)"). A name is never cut down to one word ("Constantine").
async function nmAuthority(p) {
  const name = String(p.name || '');
  const full = sparqlStr(name).replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
  const base = full.split(/\s+(?:of|the|de|von|van|da|di)\s+/)[0].trim();
  const cands = uniq([full, base.includes(' ') ? base : null]).filter(c => c && c.length > 3);
  const hit = await topic('nm-auth3', `${p.qid || ''}|${name}`, async () => {
    const ends = [];
    if (/^Q\d+$/.test(p.qid || '')) ends.push(`/${p.qid}`);
    const slug = name.trim().replace(/\s+/g, '_').replace(/[^\p{L}\p{N}_.,'()-]/gu, '');
    if (slug.length > 3) ends.push(`/${slug}`);
    if (ends.length) {
      const rows = await nmQuery(`SELECT ?a WHERE { ?a skos:closeMatch|skos:exactMatch ?m .
        FILTER(STRSTARTS(str(?a), "http://nomisma.org/id/") && (${ends.map(e => `STRENDS(str(?m), "${e.replace(/["\\]/g, '')}")`).join(' || ')})) } LIMIT 3`);
      if (rows.length) return [rows[0].a.value];
    }
    for (const n of cands) {
      const rows = await nmQuery(`SELECT ?a WHERE { ?a skos:prefLabel ?label .
        FILTER(lang(?label) = "en" && lcase(str(?label)) = "${n}")
        FILTER(STRSTARTS(str(?a), "http://nomisma.org/id/")) } LIMIT 3`);
      if (rows.length) return [rows[0].a.value];
    }
    const n = cands[cands.length - 1];
    if (n && n.split(' ').length >= 2) {
      const rows = await nmQuery(`SELECT ?a WHERE { ?a skos:prefLabel ?label .
        FILTER(lang(?label) = "en" && REGEX(lcase(str(?label)), "^${n}([ ,(]|$)"))
        FILTER(STRSTARTS(str(?a), "http://nomisma.org/id/")) } LIMIT 3`);
      if (rows.length) return [rows[0].a.value];
    }
    return [];
  }, { days: 120 });
  return hit?.[0] || null;
}

// No ruler known? Coins struck at a mint in the event's place, in the event's years (tagged dates, not guesses)
async function nomismaByMint(ctx) {
  const y = ctx.year, out = [];
  if (!y || y > 1500) return out;
  for (const place of (ctx.places || []).slice(0, 3)) {
    try {
      const n = sparqlStr(place).replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
      if (n.length < 3) continue;
      const mint = (await topic('nm-mint', n, async () => {
        const rows = await nmQuery(`SELECT ?m WHERE { ?m a nmo:Mint ; skos:prefLabel ?label .
          FILTER(lang(?label) = "en" && lcase(str(?label)) = "${n}") } LIMIT 1`);
        return rows.map(r => r.m.value);
      }, { days: 120 }))?.[0];
      ctx.debug?.push(`nomisma mint ${place}: ${mint || 'none'}`);
      if (!mint) continue;
      const rows = await nmQuery(`SELECT ?coin ?label ?thumb ?coll WHERE {
        ?type nmo:hasMint <${mint}> ; skos:prefLabel ?label ; nmo:hasStartDate ?start ; nmo:hasEndDate ?end .
        FILTER(lang(?label) = "en")
        FILTER(xsd:integer(STR(?start)) <= ${y + 25} && xsd:integer(STR(?end)) >= ${y - 25})
        ?coin nmo:hasTypeSeriesItem ?type .
        { ?coin foaf:thumbnail ?thumb } UNION { ?coin nmo:hasObverse/foaf:thumbnail ?thumb }
        OPTIONAL { ?coin nmo:hasCollection/skos:prefLabel ?coll FILTER(lang(?coll) = "en") }
      } LIMIT 30`);
      ctx.debug?.push(`nomisma mint rows for ${place}: ${rows.length}`);
      for (const r of rows.slice(0, 6)) out.push({ url: r.thumb.value, caption: [r.label.value, r.coll?.value].filter(Boolean).join(' · ').slice(0, 110),
        source: 'Nomisma', link: r.coin.value, kind: 'coin' });
    } catch (e) { note('nomisma mint', `${place}: ${e.message}`); ctx.debug?.push(`nomisma mint error ${place}: ${e.message}`); }
  }
  return out;
}

async function nomismaCoins(ctx) {
  const out = [];
  const y = ctx.year;
  for (const p of ctx.rulers.slice(0, 3)) {
    try {
      const auth = await nmAuthority(p);
      ctx.debug?.push(`nomisma authority for ${p.name}: ${auth || 'none found'}`);
      if (!auth) continue;
      // 1) this ruler's coin TYPES, nearest in time to the event first (a cheap query)
      const trows = await nmQuery(`SELECT ?type ?label ?denom ?start ?end WHERE {
        ?type nmo:hasAuthority <${auth}> ; skos:prefLabel ?label .
        FILTER(lang(?label) = "en")
        OPTIONAL { ?type nmo:hasStartDate ?start } OPTIONAL { ?type nmo:hasEndDate ?end }
        OPTIONAL { ?type nmo:hasDenomination/skos:prefLabel ?denom FILTER(lang(?denom) = "en") }
      } LIMIT 800`);
      const types = new Map();
      for (const r of trows) {
        const id = r.type.value; if (types.has(id)) continue;
        const st = nmYear(r.start?.value), en = nmYear(r.end?.value);
        let dist = 500;                                     // undated types rank last
        if (st != null || en != null) { const a = st ?? en, b = en ?? st; dist = y < a ? a - y : y > b ? y - b : 0; }
        types.set(id, { id, label: r.label.value, denom: r.denom?.value, dist });
      }
      const near = [...types.values()].filter(t => !y || t.dist <= 60).sort((a, b) => a.dist - b.dist).slice(0, 16);
      ctx.debug?.push(`nomisma types for ${p.name}: ${types.size} (${near.length} within 60 years)`);
      if (!near.length) continue;
      // 2) a photographed specimen of each of those types — different types, not four copies of one
      const crows = await nmQuery(`SELECT ?type ?coin ?thumb ?coll WHERE {
        VALUES ?type { ${near.map(t => `<${t.id}>`).join(' ')} }
        ?coin nmo:hasTypeSeriesItem ?type .
        { ?coin foaf:thumbnail ?thumb } UNION { ?coin nmo:hasObverse/foaf:thumbnail ?thumb }
        OPTIONAL { ?coin nmo:hasCollection/skos:prefLabel ?coll FILTER(lang(?coll) = "en") }
      } LIMIT 120`);
      const byType = new Map();
      for (const r of crows) if (!byType.has(r.type.value)) byType.set(r.type.value, r);
      let n = 0;
      for (const t of near) {
        const r = byType.get(t.id); if (!r) continue;
        out.push({ url: r.thumb.value, caption: [p.name, t.denom, t.label, r.coll?.value].filter(Boolean).join(' · ').slice(0, 120),
          source: 'Nomisma', link: r.coin.value, kind: 'coin' });
        if (++n >= 4) break;
      }
      ctx.debug?.push(`nomisma coins for ${p.name}: ${n}`);
    } catch (e) { note('nomisma', `${p.name}: ${e.message}`); ctx.debug?.push(`nomisma error ${p.name}: ${e.message}`); }
  }
  return out;
}

// ── Wikimedia Commons: coins filed under the ruler's own category ("Coins of Roger II of Sicily") ──
async function commonsCoins(ctx) {
  const out = [];
  for (const p of ctx.rulers.slice(0, 2)) {
    try {
      const cats = [`Coins of ${p.name}`, `Coins of the reign of ${p.name}`, `${p.name} coins`];
      for (const cat of cats) {
        if (out.length >= 6) break;
        const d = await getJSON(`https://commons.wikimedia.org/w/api.php?action=query&format=json&formatversion=2&generator=categorymembers&gcmtitle=${enc('Category:' + cat)}&gcmtype=file&gcmlimit=12&prop=imageinfo&iiprop=url|extmetadata&iiurlwidth=330`);
        for (const pg of d.query?.pages || []) {
          const ii = pg.imageinfo?.[0];
          if (!ii?.thumburl || /\.(svg|pdf|tiff?)$/i.test(ii.url || '')) continue;
          const t = String(pg.title || '').replace(/^File:/, '').replace(/\.\w+$/, '');
          out.push({ url: ii.thumburl, caption: t.slice(0, 110), source: 'Wikimedia Commons',
            link: ii.descriptionurl || null, kind: 'coin' });
        }
      }
    } catch (e) { note('commons coins', `${p.name}: ${e.message}`); }
  }
  return out;
}

// ── Is a Met object from the right part of the world? (the Met's dating filter alone lets in Chinese cash
//    coins and Persian dinars for an English battle) ───────────────────────────────────────────────
const DEMONYMS = {
  'united kingdom': ['british', 'english', 'scottish', 'welsh', 'anglo saxon'], england: ['english', 'british', 'anglo saxon'],
  'kingdom of england': ['english', 'british', 'anglo saxon', 'norman'], 'great britain': ['british', 'english'], scotland: ['scottish'], wales: ['welsh'],
  ireland: ['irish'], france: ['french', 'frankish'], italy: ['italian', 'sicilian', 'venetian', 'florentine', 'roman'],
  sicily: ['sicilian', 'norman', 'italian'], germany: ['german', 'holy roman'], spain: ['spanish', 'castilian', 'aragonese'],
  portugal: ['portuguese'], netherlands: ['dutch', 'flemish'], belgium: ['flemish', 'belgian'], austria: ['austrian'], russia: ['russian'],
  turkey: ['ottoman', 'turkish', 'byzantine'], greece: ['greek', 'byzantine'], egypt: ['egyptian'], iran: ['persian', 'iranian'],
  china: ['chinese'], japan: ['japanese'], india: ['indian', 'mughal'], mexico: ['mexican', 'aztec'], peru: ['inca', 'peruvian'],
  'united states': ['american', 'colonial american'], denmark: ['danish', 'viking'], norway: ['norwegian', 'viking'], sweden: ['swedish', 'viking'],
};
const GENERIC_ERAS = new Set(['medieval', 'renaissance', 'baroque', 'colonial', 'frontier', 'gold rush', 'cold war', 'pirate', 'revolutionary war',
  'american revolution', 'civil war', 'world war i', 'world war ii', 'ww1', 'ww2', 'wwi', 'wwii', 'prohibition', 'great depression']);
function placeWords(ctx) {
  const w = [];
  for (const p of ctx.places || []) { const n = norm(p); if (n.length > 3 && !['battle', 'siege', 'city', 'island', 'islands', 'north', 'south', 'east', 'west'].includes(n)) w.push(n); for (const d of DEMONYMS[n] || []) w.push(d); }
  for (const c of [...(ctx.period?.strong || []), ...(ctx.period?.weak || [])]) if (!GENERIC_ERAS.has(c)) w.push(c);
  return uniq(w);
}
function metPlaceOK(o, ctx) {
  const words = placeWords(ctx);
  if (!words.length) return false;
  const hay = norm([o.culture, o.country, o.region, o.subregion, o.locale, o.city, o.state, o.county, o.geographyType, o.title, o.objectName].join(' '));
  return words.some(w => has(hay, w));
}
function cultureWords(ctx) {
  const out = [...(ctx.period?.strong || []), ...(ctx.period?.weak || [])].filter(c => !GENERIC_ERAS.has(c));
  for (const p of ctx.places || []) for (const d of DEMONYMS[norm(p)] || []) out.push(d);
  return uniq(out);
}
function metNamed(o, ctx) {
  const hay = norm([o.title, o.artistDisplayName, o.tags?.map(t => t.term).join(' ')].join(' '));
  return [...ctx.eventNames, ...ctx.peopleNames].some(n => { const k = norm(n); return k.length > 5 && has(hay, k); });
}

async function coinsFor(ctx, opts = {}) {
  const y = ctx.year;
  return topic('coins', `v7|${ctx.key}|${y}`, async () => {
    const coins = [];
    let stage = ''; const counts = {};
    const push = (arr) => { for (const c of arr) if (c.url && !coins.some(x => x.url === c.url) && coins.length < 24) { coins.push(c); counts[stage] = (counts[stage] || 0) + 1; } };

    // 0. Rulers in the story: Nomisma (type-by-issuer) then Wikimedia Commons ruler categories
    stage = 'nomisma'; try { push(await nomismaCoins(ctx)); if (coins.length < 10) push(await nomismaByMint(ctx)); } catch (e) { note('nomisma', e.message); }
    stage = 'commons'; if (coins.length < 16) { try { push(await commonsCoins(ctx)); } catch (e) { note('commons coins', e.message); } }

    // (Smithsonian NMAH coins skipped: its open API publishes no image links for coin records.)

    // 1. The American Numismatic Society's own collection: coins (and paper money) of the event's year and country
    stage = 'ans'; if (coins.length < 16) { try { push(await ansCoins(ctx)); } catch (e) { note('ans coins', e.message); } }

    // 2. The Met — coins made within ~30 years, from the right place when known
    if (coins.length < 20) {
      try {
        stage = 'met'; const tries = [...ctx.rulers.slice(0, 2).map(p => ({ q: `${p.name} coin` })), ...ctx.places.slice(0, 2).map(p => ({ geoLocation: p })), ...cultureWords(ctx).slice(0, 2).map(w => ({ q: `${w} coin` }))]; if (!tries.length) tries.push({});
        for (const extra of tries) {
          if (coins.length >= 20) break;
          const ids = await metSearch({ q: 'coin', hasImages: 'true', dateBegin: y - 30, dateEnd: y + 30, ...extra });
          const objs = await metObjects(ids.slice(0, 18));
          push(objs.filter(o => o.isPublicDomain && o.primaryImageSmall && isCoin(o) && (metPlaceOK(o, ctx) || metNamed(o, ctx))
            && (o.objectBeginDate == null || o.objectBeginDate <= y + 30) && (o.objectEndDate == null || o.objectEndDate >= y - 80)).map(o => metItem(o, 'coin')));
        }
      } catch (e) { note('met coins', e.message); }
    }

    // 3. Numista — only for rulers, and only coins dated to their time
    stage = 'numista'; const nkey = (process.env.NUMISTA_API_KEY || '').trim();
    if (nkey && coins.length < 20) {
      for (const p of ctx.rulers.slice(0, 2)) {
        try {
          const d = await getJSON(`https://api.numista.com/v3/types?q=${enc(p.name)}&lang=en&count=10&category=coin`, { headers: { 'Numista-API-Key': nkey } });
          push((d.types || []).filter(t => t.obverse_thumbnail && t.min_year != null && t.min_year <= y + 40 && (t.max_year ?? t.min_year) >= y - 40)
            .map(t => ({ url: t.obverse_thumbnail, caption: [t.title, t.issuer?.name, t.min_year].filter(Boolean).join(' · '),
              source: 'Numista', link: `https://en.numista.com/catalogue/pieces${t.id}.html`, kind: 'coin' })));
        } catch (e) { note('numista', e.message); }
      }
    }
    // 4. Numista by country, when the story names no ruler (e.g. "World War I: The Serbian Army recaptures Belgrade")
    stage = 'numista-country';
    if (nkey && coins.length < 10 && y >= 1500) {
      for (const place of (ctx.countries || ctx.places || []).slice(0, 2)) {
        if (coins.length >= 20) break;
        try {
          const d = await getJSON(`https://api.numista.com/v3/types?q=${enc(place)}&lang=en&count=50&category=coin`, { headers: { 'Numista-API-Key': nkey } });
          push((d.types || []).filter(t => t.obverse_thumbnail && t.min_year != null && norm(t.issuer?.name || '').includes(norm(place).split(' ')[0])
              && t.min_year <= y + 2 && (t.max_year ?? t.min_year) >= y - 15)
            .sort((a, b) => Math.abs(a.min_year - y) - Math.abs(b.min_year - y)).slice(0, 4)
            .map(t => ({ url: t.obverse_thumbnail, caption: [t.title, t.issuer?.name, t.min_year].filter(Boolean).join(' · '),
              source: 'Numista', link: `https://en.numista.com/catalogue/pieces${t.id}.html`, kind: 'coin' })));
        } catch (e) { note('numista', e.message); }
      }
    }
    // 5. Coins struck that year (Wikimedia Commons), when the sources above found few
    stage = 'commons-year';
    if (coins.length < 6) { try { push(await commonsYearCoins(ctx)); } catch (e) { note('commons year coins', e.message); } }
    ctx.debug?.push('coin stages: ' + JSON.stringify(counts));
    return coins;
  }, { fresh: !!opts.fresh });
}

// Fine art (paintings, sculpture, drawings, prints, manuscripts) vs artifacts (tools, weapons, everyday objects)
const ART_WORDS = /\b(paintings?|portrait|landscape|sculpture|statue|statuette|bust|relief|drawings?|prints?|engravings?|etchings?|woodcuts?|lithograph|fresco|mosaic|icon|miniature|illuminat\w*|manuscript|tapestry|photograph\w*|watercolou?r|sketch|mural|caricature|cartoon|map|panel|magazine|book|volume|broadside|letters?|certificates?|currency|banknotes?|poster|atlas|chart|plan|view)\b/i;
const ARTIFACT_WORDS = /\b(swords?|daggers?|spears?|lances?|armou?r|helmets?|shields?|muskets?|pistols?|rifles?|guns?|cannons?|axes?|knives|knife|tools?|vessels?|jars?|bowls?|cups?|plates?|dish(?:es)?|pots?|lamps?|keys?|chests?|chairs?|tables?|cabinets?|clocks?|watch|textiles?|costume|dress|coat|waistcoat|buckles?|buttons?|bells?|bottles?|flasks?|jugs?|pitchers?|teapots?|tea ?sets?|spoons?|forks?|brooch(?:es)?|fibulae?|fibula|rings?|bracelets?|necklaces?|pendants?|combs?|toys?|mirrors?|seals?|trunks?|candlesticks?|furniture|tankards?|goblets?|pipes?|saddles?|stirrups?|spurs?|arrowheads?|bullas?|amphorae?|amphora|tiles?|mugs?|bowl|ewers?|trays?|boxes|box|pins?|needles?|scissors|hammers?|anvils?|powder horn|canteen|bayonet|sabre|saber|cutlass|halberd|crossbow|bow|arrow|chalice|censer|reliquary|casket|snuffbox|fan|glove|shoe|boot|hat|cap|bonnet|flag|banner|uniform|drum|fife|violin|lute|harp|flute|horn)\b/i;
const FINE_ART_CLASS = /\b(paintings?|drawings?|prints?|sculpture|photographs?|manuscripts?|miniatures?|illuminated)\b/i;
// Money in any of the languages European museums use: "1 centas" (Lithuanian), "Olympische munt" (Dutch), "Münze" …
// Such items go to Money of the Era, not Art.
const MONEY_ART = /\b(coins?|coin ?sets?|munt\w*|münz\w*|monet[ae]|monnaies?|pièces? de monnaie|monedas?|centas|centai|centų|pensas|pensai|pensų|penny|pennies|pence|shillings?|dollars?|cents?|euro ?cents?|banknotes?|bank ?notes?|bankbiljet\w*|geldscheine?|billets? de banque|ducats?|florins?|guilders?|gulden|sovereigns?|farthings?)\b/i;
function artCategory(a) {
  const title = String(a.caption || '').split(' · ')[0];
  if (MONEY_ART.test(title) && !/\b(paintings?|portrait of|purse|box|bank\b(?! ?note))/i.test(title)) return 'money';
  if (ARTIFACT_WORDS.test(title) && !ART_WORDS.test(title)) return 'artifact';
  if (ART_WORDS.test(title)) return 'art';
  if (FINE_ART_CLASS.test(a.cls || '')) return 'art';
  return a.source === 'Europeana' ? 'art' : 'artifact';   // Europeana results are images (mostly pictures); other unlabelled museum objects are usually things people used
}
async function artFor(ctx, opts = {}) {
  const items = await artForRaw(ctx, opts);
  return items.map(a => ({ ...a, cat: a.cat || artCategory(a) }));
}
async function artForRaw(ctx, opts = {}) {
  const y = ctx.year;
  return topic('art', `v4|${ctx.key}|${y}`, async () => {
    const art = [];
    const push = (arr, max = 30) => { for (const a of arr) if (a.url && !art.some(x => x.url === a.url) && art.length < max) art.push(a); };
    const span = y < 1000 ? 75 : y < 1800 ? 40 : 15;

    // The Met — the people, the place, the event, from the period
    try {
      const qs = uniq([...ctx.peopleNames.slice(0, 2), ctx.eventNames[0], ...ctx.places.slice(0, 1)]);
      for (const q of qs) {
        if (art.length >= 8) break;
        const ids = await metSearch({ q, hasImages: 'true', dateBegin: y - span, dateEnd: y + span });
        const objs = await metObjects(ids.slice(0, 8));
        push(objs.filter(o => o.isPublicDomain && o.primaryImageSmall && !COIN_WORDS.test(`${o.objectName} ${o.classification}`) && (metPlaceOK(o, ctx) || metNamed(o, ctx))).map(o => metItem(o, 'art')), 8);
      }
    } catch (e) { note('met art', e.message); }

    // Europeana — open-licensed images from European collections, dated to the period
    const ekey = (process.env.EUROPEANA_API_KEY || '').trim();
    if (ekey && y > 0) {
      try {
        const q = uniq([ctx.eventNames[0], ...ctx.peopleNames.slice(0, 2)]).map(s => `"${s}"`).join(' OR ');
        const yr = `YEAR:[${y - span * 2} TO ${y + span * 2}]`;
        const d = await getJSON(`https://api.europeana.eu/record/v2/search.json?wskey=${ekey}&query=${enc(q)}&qf=TYPE:IMAGE&qf=${enc(yr)}&reusability=open&media=true&thumbnail=true&rows=10`);
        push((d.items || []).filter(it => it.edmPreview?.[0] && it.title?.[0] && !/^[-\s]*$/.test(it.title[0])).map(it => ({ url: it.edmPreview[0], caption: [it.title?.[0], it.year?.[0], it.dataProvider?.[0]].filter(Boolean).join(' · ').slice(0, 110),
          source: 'Europeana', link: it.guid || null, kind: 'art' })), 12);
      } catch (e) { note('europeana', e.message); }
    }

    // Smithsonian — portraits and objects of the people (great for American history)
    try {
      for (const p of ctx.peopleNames.slice(0, 2)) {
        if (art.length >= 30) break;
        push(await siItems(await siSearch(`"${p.replace(/"/g, '')}" AND online_media_type:Images`, 6), 'art'));
      }
    } catch (e) { note('smithsonian art', e.message); }
    return art;
  }, { fresh: !!opts.fresh });
}

// ═══════════════════════════════════════════════════════════════════════
// Context for one event — what every source above works from
// ═══════════════════════════════════════════════════════════════════════
const EVENT_STOP = new Set(['battle', 'siege', 'treaty', 'party', 'wars', 'with', 'from', 'that', 'this', 'over', 'into', 'kingdom', 'empire',
  'first', 'second', 'third', 'great', 'king', 'queen', 'declaration', 'signing', 'founding', 'death', 'birth', 'attack', 'invasion', 'revolt', 'rebellion',
  'massacre', 'coronation', 'assassination', 'launch', 'opens', 'opening', 'ships', 'museum', 'tea']);
const uniqBy = (a, f) => { const seen = new Set(); return a.filter(x => { const k = f(x); if (!k || seen.has(k)) return false; seen.add(k); return true; }); };
function warsOf(ev, pageTitle) {
  const out = [...(ev.wars || [])];
  const m = /^([^:]{3,60}):\s+/.exec(String(ev.text || '').replace(/\[\[.*?\]\]/g, ''));
  if (m && BROAD_TITLE.test(norm(m[1]))) out.push(m[1].trim());
  for (const pg of (ev.pages || []).slice(1)) { const t = String(pg.title || '').replace(/_/g, ' ').replace(/\s*\([^)]*\)$/, ''); if (BROAD_TITLE.test(norm(t))) out.push(t); }
  return uniq(out.filter(w => norm(w) !== norm(pageTitle))).slice(0, 3);
}
function contextFor(ev) {
  const pageTitle = ev.pages?.[0]?.title ? String(ev.pages[0].title).replace(/_/g, ' ') : '';
  const people = [...(ev.keyPeople || []), ...(ev.curated?.people || [])].map(p => ({ name: p.name, ruler: p.ruler ?? RULER.test(p.role || ''), qid: p.qid }));
  const peopleNames = uniq(people.map(p => p.name)).slice(0, 5);
  const bp = broadParts(ev, pageTitle);
  return {
    // a broad page ("World War I") is shared by many events: the key must name this one
    key: bp.broad ? `${pageTitle}|${bp.body.slice(0, 80)}` : (pageTitle || String(ev.text || '').slice(0, 80)),
    text: String(ev.text || '').replace(/\[\[.*?\]\]/g, ''),
    year: parseInt(ev.year, 10) || 0,
    eventNames: uniq([pageTitle, ...(ev.altNames || [])]).slice(0, 4),
    peopleNames,
    // the people with their lifespans (newsreels from a person's own lifetime, for a later event about them)
    people: uniqBy([...(ev.keyPeople || []), ...(ev.curated?.people || [])], p => p.name).map(p => ({ name: p.name, born: p.born ?? null, died: p.died ?? null })).slice(0, 5),
    rulers: people.filter(p => p.ruler),
    // a broad page's places are the whole war's; the sentence's own countries come first
    places: bp.broad ? uniq([...(bp.countries || []), ...(ev.places || [])]).slice(0, 4) : (ev.places || []),
    period: ev.period || periodContext(parseInt(ev.year, 10) || 0, ev.text || ''),
    ...broadParts(ev, pageTitle),
    // the war the event belongs to: General Order No. 11 → American Civil War (ranks below the event itself)
    wars: bp.broad ? [] : warsOf(ev, pageTitle),
    // distinctive words of the event's own name — a video about a person must also mention one of these
    eventWords: uniq(uniq([pageTitle, ...(ev.altNames || [])]).flatMap(n => norm(n).split(' ')).filter(w => w.length >= 4 && !EVENT_STOP.has(w))).slice(0, 8),
  };
}

async function status() {
  const cats = await loadCatalogs();
  return { youtube: { unitsToday: await ytUnitsToday(), budget: ytBudget(), blocked: await rget('pable:yt:blocked'),
      channels: channelList().map(c => { const cat = cats.find(x => x.handle?.toLowerCase() === c.handle.toLowerCase());
        return { handle: c.handle, kind: c.kind, title: cat?.title || null, videos: cat?.videos?.length || 0, updated: cat ? new Date(cat.at).toISOString().slice(0, 10) : null }; }) },
    keys: { youtube: !!ytKey(), smithsonian: !!process.env.SMITHSONIAN_API_KEY, europeana: !!process.env.EUROPEANA_API_KEY, numista: !!process.env.NUMISTA_API_KEY },
    recentProblems: problems.slice(0, 30) };
}

module.exports = { init, enrich, contextFor, aliasesOf, eraConflict, youtubeFor, ytAvailability, coinsFor, artFor, refreshCatalogs, status, note, QuotaError,
  _lib: { getJSON, topic, sparql, ytSearch, norm, pool, uniq, rget, rset },
  _test: { narrowFilms, cleanDesc, chaptersOf, descClues, levelOf, fillByLevel, searchName, ansAncientDept, NOT_HISTORY_VIDEO, NOT_MONEY_THING, catalogMatches, commonsYearCoins, ansCoins, channelList, eraConflict, broadParts, artCategory, norm, nameScore, descScore, metPlaceOK, placeWords, periodScore, periodContext, altNamesFor } };
