/* ═══════════════════════════════════════════════════════════════════════
   PABLE v4 — server.js
   
   Full server-side goodie pre-fetching.
   All API calls happen at midnight Pacific — users get cached data only.
   Zero quota usage per user visit.
   ═══════════════════════════════════════════════════════════════════════ */
require('dotenv').config();
const { getCurated } = require('./curation');
const sources = require('./sources');
const { impactScores } = require('./impact');
const newspapers = require('./newspapers');
const iapapers = require('./iapapers');
const blocked = require('./blocked');
const contemporaries = require('./contemporaries');
const words = require('./words');
const newsreels = require('./newsreels');
const historicmaps = require('./historicmaps');
const nyt = require('./nyt');
const guardian = require('./guardian');
const { applyOverrides } = require('./overrides');
const recheck = require('./recheck');
const { withMainPage, warOf, isPerson } = require('./mainpage');
const { kindOf, KINDS, HEAVY, diversifyTop } = require('./eventkinds');
const { moreEvents, calendarEvents } = require('./moreevents');
// permanent key/value store for the people catalog (no expiry)
const peopleStore = {
  get: k => redis ? redis.get(k) : Promise.resolve(null),
  set: (k, v) => redis ? redis.set(k, v) : Promise.resolve(),
  del: k => redis ? redis.del(k) : Promise.resolve()
};
const music   = require('./music');
const express = require('express');
const fetch   = require('node-fetch');
const https   = require('https');
const http    = require('http');
const cors    = require('cors');
const path    = require('path');
const { createClient } = require('redis');
const { AsyncLocalStorage } = require('async_hooks');
// A preview build (any day, for testing) runs inside this: everything that asks "what's today?" gets the preview's day
const previewDay = new AsyncLocalStorage();
const PREVIEW_DAY = /^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const AHEAD_DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

const app  = express();
const PORT = process.env.PORT || 3000;
app.use(cors());
app.use(express.json());
app.use((req, res, next) => {
  res.set('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.set('Pragma', 'no-cache');
  res.set('Expires', '0');
  next();
});
app.use(express.static(path.join(__dirname, 'public')));

// ─── Redis ────────────────────────────────────────────────────────────
let redis;
let buildInProgress = false; // mutex — only one build at a time

(async () => {
  try {
    redis = createClient({ url: process.env.REDIS_URL });
    redis.on('error', e => console.error('Redis:', e));
    await redis.connect();
    console.log('Redis connected');
    sources.init(redis);
    await ensureDailyCache();
  } catch (e) {
    console.error('Redis failed:', e.message);
  }
})();

// ─── Helpers ──────────────────────────────────────────────────────────
// The User-Agent Wikimedia asks for, with a contact only when PABLE_CONTACT is set on the server
const WIKI_UA = `PableHistoryApp/5.0 (educational${process.env.PABLE_CONTACT ? '; ' + process.env.PABLE_CONTACT : ''})`;

// Busy (429), server errors (5xx), timeouts and dropped connections are retried a few times, waiting as long as the site asks (Retry-After) or longer
// each time: Wikipedia answers 429 when several days are built back to back
async function apiFetch(url, opts = {}) {
  let last;
  for (let attempt = 0; attempt < 4; attempt++) {
    let r;
    try { r = await fetch(url, { timeout: 12000, ...opts }); }
    catch (e) { last = e; await new Promise(res => setTimeout(res, 2000 * 2 ** attempt)); continue; }   // timeout or dropped connection
    if (r.ok) return r.json();
    last = new Error(`HTTP ${r.status} from ${url.substring(0,80)}`);
    if (r.status !== 429 && r.status < 500) throw last;
    const wait = Math.min((+r.headers.get('retry-after') || 0) * 1000 || 2000 * 2 ** attempt, 30000);
    await new Promise(res => setTimeout(res, wait));
  }
  throw last;
}

// Pacific time helpers — all dates/times relative to America/Los_Angeles
function getPacificDateParts() {
  const now = new Date();
  // toLocaleDateString with en-CA gives YYYY-MM-DD format
  const date = now.toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' });
  const [yyyy, mm, dd] = date.split('-');
  return { yyyy, mm, dd, date };
}

function getTodayPacific() {
  return getPacificDateParts().date; // YYYY-MM-DD
}

function getMonthDayPacific() {
  const p = previewDay.getStore();
  if (p) return { mm: p.mm, dd: p.dd };
  const { mm, dd } = getPacificDateParts();
  return { mm, dd };
}

function getPacificMidnight() {
  // Find next midnight in Pacific time
  // Get current Pacific date, add one day, that's midnight Pacific
  const { date } = getPacificDateParts();
  const [yyyy, mm, dd] = date.split('-').map(Number);
  // Next day in Pacific
  const nextDay = new Date(yyyy, mm-1, dd+1, 0, 0, 5, 0);
  // This is midnight Pacific in local time — convert to UTC
  // by using the Pacific timezone offset
  const nextDayStr = `${yyyy}-${String(mm).padStart(2,'0')}-${String(dd+1).padStart(2,'0')}T00:00:05`;
  // Parse as Pacific time
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Los_Angeles',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false
  });
  // Simpler: find ms until next Pacific midnight
  const now = new Date();
  const pacificNow = new Date(now.toLocaleString('en-US', { timeZone: 'America/Los_Angeles' }));
  const pacificMidnight = new Date(pacificNow);
  pacificMidnight.setHours(24, 0, 5, 0);
  const msUntilMidnight = pacificMidnight - pacificNow;
  return new Date(now.getTime() + msUntilMidnight);
}

const CACHE_VERSION = 'v12';

// ─── Entity extraction ─────────────────────────────────────────────────
function extractEntities(article) {
  const entities = { people: [], places: [] };
  if (!article) return entities;

  const SKIP = new Set(['The','This','That','When','After','Before','During','While',
    'Their','These','Those','January','February','March','April','May','June','July',
    'August','September','October','November','December','Monday','Tuesday','Wednesday',
    'Thursday','Friday','Saturday','Sunday','Holy','Roman','King','Queen','Emperor',
    'Pope','Prince','Duke','Count','Lord','Saint','General','Admiral']);

  // Pattern 1: Titled names — "King Stefan Nemanja", "Emperor Barbarossa"
  const titledNames = /\b(?:King|Queen|Emperor|Empress|Pope|Prince|Duke|Count|Sultan|Caliph|Tsar|Pharaoh|General|Admiral|President|Chancellor)\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+){0,2})/g;
  let m;
  while ((m = titledNames.exec(article)) !== null) {
    const name = m[1].trim();
    if (name.length > 3 && !SKIP.has(name.split(' ')[0])) {
      entities.people.push(name);
      if (entities.people.length >= 8) break;
    }
  }

  // Pattern 2: Standard multi-word proper nouns
  const namePattern = /\b([A-Z][a-z]{2,}(?:\s+(?:von|de|of|the|I|II|III|IV|V|VI|VII|VIII|IX|X))?(?:\s+[A-Z][a-z]{2,}){0,2})\b/g;
  const seen = new Set(entities.people);
  while ((m = namePattern.exec(article)) !== null) {
    const name = m[1];
    if (seen.has(name) || name.length < 5) continue;
    seen.add(name);
    if (SKIP.has(name.split(' ')[0])) continue;
    entities.people.push(name);
    if (entities.people.length >= 8) break;
  }

  // Filter — reject single-word false positives
  const SKIP_SINGLE = new Set([
    'Adrian','Henry','Richard','John','Robert','William','Frederick','Stephen',
    'Philip','Louis','Charles','Edward','Thomas','George','James','Peter','Paul',
    'Francis','Martin','Gregory','Innocent','Alexander','Conrad','Otto','Rudolf',
    'German','Norman','French','English','Italian','Spanish','Roman','Greek',
    'Holy','Christian','Muslim','Jewish','Byzantine','Ottoman','Mongol','Saxon',
    'Crusade','Empire','Kingdom','Republic','Church','Pope','King','Queen','Duke'
  ]);

  entities.people = [...new Set(entities.people)]
    .filter(name => {
      const words = name.trim().split(/\s+/);
      if (words.length >= 2) return true;
      return name.length >= 8 && !SKIP_SINGLE.has(name);
    })
    .slice(0, 6);

  return entities;
}

// ─── Fetch full Wikipedia article ──────────────────────────────────────
async function fetchFullArticle(title) {
  if (!title) return null;
  try {
    const encoded = encodeURIComponent(title.replace(/ /g,'_'));
    const [summary, sections, images] = await Promise.all([
      apiFetch(`https://en.wikipedia.org/api/rest_v1/page/summary/${encoded}`,
        { headers: { 'User-Agent': WIKI_UA } }),
      apiFetch(`https://en.wikipedia.org/w/api.php?action=query&titles=${encoded}&prop=extracts&exintro=false&explaintext=true&exsectionformat=plain&format=json&origin=*`).catch(()=>null),
      apiFetch(`https://en.wikipedia.org/w/api.php?action=query&titles=${encoded}&prop=images&imlimit=20&format=json&origin=*`).catch(()=>null)
    ]);

    const pages    = sections?.query?.pages;
    const fullText = pages ? Object.values(pages)[0]?.extract || '' : '';

    const imgPages = images?.query?.pages;
    const imgList  = imgPages ? Object.values(imgPages)[0]?.images || [] : [];
    const mapImage = imgList.find(i =>
      /map|location|situe|battle.*plan|theater|theatre|southern|northern|kingdom|region/i.test(i.title) &&
      /\.(png|jpg|jpeg|svg)$/i.test(i.title)
    );

    let infoboxMapUrl = null;
    if (mapImage) {
      try {
        const imgTitle  = encodeURIComponent(mapImage.title.replace('File:',''));
        const imgInfo   = await apiFetch(
          `https://en.wikipedia.org/w/api.php?action=query&titles=File:${imgTitle}&prop=imageinfo&iiprop=url|thumburl&iiurlwidth=960&format=json&origin=*`
        );
        const imgData   = imgInfo?.query?.pages;
        const imgEntry  = imgData ? Object.values(imgData)[0]?.imageinfo?.[0] : null;
        infoboxMapUrl   = imgEntry?.thumburl || imgEntry?.url || null;
      } catch {}
    }

    return { ...summary, fullText, infoboxMapUrl };
  } catch { return null; }
}

// Voices & Recordings: things that turn up in an Archive audio search but are not recordings of or about the event —
// whole audiobooks (one was Mein Kampf), game playthroughs, and songs or albums that only share a name
const NOT_A_RECORDING = /\b(mein kampf|audio ?book|librivox|let'?s play|playthrough|gameplay|walkthrough|civ ?\d|civilization [ivx\d]|minecraft|hearts of iron|total war|remix|full album|\bep\b|single|mixtape|nightcore|8-?bit)\b/i;
const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

// ─── PRE-FETCH GOODIES SERVER-SIDE ────────────────────────────────────
// This replaces all client-side API calls with one server-side pass at midnight
// Arguments for the newspaper search, built the same way wherever it is used
function newspaperArgs(ev) {
  const { mm, dd } = getMonthDayPacific();
  const curatedPeople = (ev.curated?.people || []).map(p => p.name);
  const apiPeople     = (ev.peopleSummaries || []).map(p => p.name);
  return {
    year: parseInt(ev.year) || 0, month: +mm, day: +dd,
    title: String(ev.pages?.[0]?.title || '').replace(/_/g, ' '),
    text: (ev.text || '').replace(/\[\[.*?\]\]/g, ''),
    people: [...new Set([...curatedPeople, ...apiPeople])].slice(0, 3)
  };
}

async function fetchGoodiesForEvent(ev, opts = {}) {
  const year      = parseInt(ev.year) || 0;
  const title     = (ev.text||'').replace(/\[\[.*?\]\]/g,'');
  const fullText  = ev.fullText || '';
  const pageTitle = String(ev.pages?.[0]?.title || '').replace(/_/g, ' ');
  const curated   = ev.curated || {};
  const people    = ev.peopleSummaries || [];
  const qe        = ev.queryExpansion || [pageTitle];

  // All people names for queries
  const curatedPeople = curated.people?.map(p=>p.name) || [];
  const apiPeople     = people.map(p=>p.name);
  const allPeople     = [...new Set([...curatedPeople, ...apiPeople])].slice(0,3);

  // Era flags
  const isRoman    = year < 500 && year > -100 && /roman|caesar|augustus|legion|senate/i.test(title+fullText);
  const isMedieval = year >= 500 && year < 1500;
  const isSpace    = /nasa|apollo|space|astronaut|rocket|moon|mars|orbit/i.test(title+fullText);
  const hasNewspaper = year >= 1770 && year <= 1963;
  const hasRecording = year >= 1877;

  const goodies = {};

  // ── YouTube (trusted channels + at most two searches; quota-aware) ──
  const ctx = sources.contextFor(ev);
  try {
    const yt = await sources.youtubeFor(ctx);
    const curatedVids = (curated.videos||[]).map(v => ({ id:v.id, title:v.title, channel:v.channel,
      thumb:`https://img.youtube.com/vi/${v.id}/mqdefault.jpg`, why:'curated' }));
    goodies.youtubeVideos = [...curatedVids, ...yt.videos.filter(v => !curatedVids.some(c => c.id === v.id))].slice(0,50);
    // the next-best videos, to replace one taken down before the day goes live; and how specific the shown ones are
    goodies.youtubeReserve = (yt.reserve || []).filter(v => !goodies.youtubeVideos.some(x => x.id === v.id));
    goodies.youtubeLevels = yt.levels || null;
    goodies.periodVideos  = yt.periodVideos;
    goodies.funVideos     = yt.funVideos || [];
    if (yt.pending) goodies._pending = { ...(goodies._pending||{}), youtube: true };
  } catch (e) { sources.note('youtube', e.message); }

  // ── Art & artifacts of the period (The Met · Europeana · Smithsonian) ──
  try { goodies.art = await sources.artFor(ctx); } catch (e) { sources.note('art', e.message); }

  // ── Internet Archive video ─────────────────────────────────────────
  try {
    // Build smarter queries — use exact page title and people names
    // Add relevance check: result title must share a word with our query
    const queries = [...new Set([pageTitle, ...allPeople.slice(0,2), ...qe.slice(0,2)])].filter(Boolean);
    let archiveDocs = [];
    for (const q of queries.slice(0,4)) {
      if (archiveDocs.length >= 6) break;
      const data = await apiFetch(
        `https://archive.org/advancedsearch.php?q=${encodeURIComponent(q)}+mediatype:movies&fl[]=identifier,title,description&sort[]=downloads+desc&rows=4&output=json`
      ).catch(()=>({response:{docs:[]}}));
      const qwords = q.toLowerCase().split(' ').filter(w=>w.length>3);
      for (const d of (data.response?.docs||[])) {
        // Relevance check — title must share a meaningful word with query
        const titleLower = (d.title||'').toLowerCase();
        const relevant   = qwords.some(w => titleLower.includes(w));
        if (relevant && !archiveDocs.find(x=>x.identifier===d.identifier)) archiveDocs.push(d);
      }
    }
    goodies.archiveVideo = archiveDocs.slice(0,5).map(d=>({ identifier:d.identifier, title:d.title }));
  } catch {}

  // ── Internet Archive audio ─────────────────────────────────────────
  // Only for post-1877 events; search pageTitle first (most specific), then people
  if (hasRecording) {
    try {
      const audioQueries = [pageTitle, ...allPeople.slice(0,1)].filter(Boolean);
      const pageTitleWords = pageTitle.toLowerCase().split(/\s+/).filter(w=>w.length>4);
      let audioItems = [];
      for (const q of audioQueries.slice(0,2)) {
        if (audioItems.length >= 4) break;
        const data = await apiFetch(
          `https://archive.org/advancedsearch.php?q=${encodeURIComponent(q)}+mediatype:audio&fl[]=identifier,title&sort[]=downloads+desc&rows=5&output=json`
        ).catch(()=>({response:{docs:[]}}));
        for (const item of (data.response?.docs||[])) {
          if (audioItems.find(x=>x.identifier===item.identifier)) continue;
          // Relevance: the result's title has the event's whole name (or the person's whole name), not just one shared word
          const resultTitle = String(item.title || '');
          const whole = n => n && norm(resultTitle).includes(norm(n));
          if (!whole(pageTitle.replace(/\s*\([^)]*\)$/, '')) && !whole(q)) continue;
          if (NOT_A_RECORDING.test(resultTitle)) continue;
          const meta = await apiFetch(`https://archive.org/metadata/${item.identifier}`).catch(()=>({files:[]}));
          if (meta.metadata?.['access-restricted-item'] || meta.is_dark) continue;     // locked on the Archive: it would not play
          const file = (meta.files||[]).find(f=>/\.mp3$/i.test(f.name));
          if (file) audioItems.push({ identifier:item.identifier, title:item.title,
            audioUrl:`https://archive.org/download/${item.identifier}/${encodeURIComponent(file.name)}` });
        }
      }
      goodies.archiveAudio = audioItems;
    } catch {}
  }

  // ── Wikimedia images ───────────────────────────────────────────────
  try {
    const queries = [...new Set([pageTitle, ...allPeople.slice(0,2)])].filter(Boolean);
    let images = [];
    for (const q of queries.slice(0,3)) {
      if (images.length >= 8) break;
      const data = await apiFetch(
        `https://en.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(q)}&gsrnamespace=6&prop=imageinfo&iiprop=url|extmetadata&iiurlwidth=500&format=json&origin=*&gsrlimit=8`
      ).catch(()=>({}));
      for (const p of Object.values(data.query?.pages||{})) {
        const url = p.imageinfo?.[0]?.url;
        if (!url || /\.(svg|gif)$/i.test(url) || /flag|icon|button|cricket|football/i.test(p.title||'')) continue;
        if (images.find(x=>x.url===url)) continue;
        images.push({ url, caption:(p.imageinfo[0].extmetadata?.ImageDescription?.value||p.title||'').replace(/<[^>]+>/g,'').substring(0,80), source:'Wikimedia' });
      }
    }
    goodies.images = images.slice(0,10);
  } catch {}

  // ── Music of the time and place (styles · composers · playable recordings · performances) ──
  try {
    goodies.music = await music.musicFor(ev, ctx);
    if (goodies.music.pending) goodies._pending = { ...(goodies._pending||{}), music: true };
  } catch (e) { sources.note('music', e.message); }

  // ── Newsreels of the time (1910–1985 by default): from the imported channel lists, no YouTube quota ──
  try {
    goodies.newsreels = await newsreels.newsreelsFor(ctx, { max: 50, eraConflict: sources.eraConflict });
  } catch (e) { sources.note('newsreels', e.message); goodies.newsreels = []; }

  // ── Then vs. Now: georeferenced old maps of the event's spot from around its year (imported from Allmaps) ──
  try {
    const here = ev.coordinates || ev.pages?.[0]?.coordinates;
    goodies.historicMaps = here ? await historicmaps.historicMapsFor({ lat: here.lat, lon: here.lon, year }, { max: 12 }) : [];
  } catch (e) { sources.note('historicmaps', e.message); goodies.historicMaps = []; }

  // ── Words of the Era: words that entered English around the event, checked against Merriam-Webster's first known use ──
  try {
    const mwKey = (process.env.MERRIAM_WEBSTER_DICTIONARY_API_KEY || '').trim();
    if (mwKey) {
      // a broad page (all of World War I) talks about everything; the event's own sentence comes first
      const about = ctx.broad ? `${title} ${pageTitle}` : `${title} ${fullText.slice(0, 3000)}`;
      goodies.wordsOfEra = await words.wordsOfEra({ year, text: about }, w =>
        cachedJSON(`pable:mw:dict:${w.toLowerCase()}`, 180 * 86400, `https://www.dictionaryapi.com/api/v3/references/collegiate/json/${encodeURIComponent(w.toLowerCase())}?key=${mwKey}`));
    }
  } catch (e) { sources.note('words of the era', e.message); }

  // ── Books ──────────────────────────────────────────────────────────
  try {
    const booksKey = process.env.GOOGLE_BOOKS_API_KEY;
    // Primary query: page title words (most specific to this event)
    // Secondary: key people — but only if pageTitle search finds nothing
    const pageTitleClean = pageTitle.replace(/_/g, ' ').replace(/,.*/, '').trim();
    // A broad page ("World War I"): books about this event's own place or battle come first, then the war
    const specQ = ctx.broad ? [...(ctx.specificNames || []), ...(ctx.countries || []).slice(0, 1).map(c => `${c} ${pageTitleClean}`)] : [];
    // narrow first: the event's own battle or place (1), the page itself (1, or 3 when the page is the whole war), a person
    // (4). A wider search runs only while fewer than BOOK_TARGET (6) books have been found.
    const BOOK_TARGET = parseInt(process.env.BOOK_TARGET || '6', 10);
    const queries = [];
    for (const [q, level] of [...specQ.map(q => [q, 1]), [pageTitleClean.split(' ').slice(0,4).join(' '), ctx.broad ? 3 : 1], ...allPeople.slice(0,1).map(q => [q, 4])])
      if (q && !queries.some(x => x.q === q)) queries.push({ q, level });
    // A book fits when its title has the topic as whole words ("World War I", "WWI", "Great War"),
    // never as part of another word ("War of the Worlds" is not about World War I)
    const wordsOf = t => ' ' + String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim() + ' ';
    const topicPhrases = [pageTitleClean, ...sources.aliasesOf(pageTitleClean)].map(x => wordsOf(x).trim()).filter(Boolean);
    const topicWords = wordsOf(pageTitleClean).trim().split(' ').filter(w => w.length >= 4);
    const bookFits = (title, q) => {
      const t = wordsOf(title);
      if (topicPhrases.some(ph => t.includes(' ' + ph + ' '))) return true;
      if (sources.eraConflict(title, parseInt(ev.year) || 0)) return false;           // "World War II" books on a 1914 event
      if (topicWords.length >= 2 && topicWords.every(w => t.includes(' ' + w + ' '))) return true;
      const qw = wordsOf(q).trim().split(' ').filter(w => w.length >= 5);
      return qw.length >= 2 && qw.every(w => t.includes(' ' + w + ' ') || t.includes(' ' + w.replace(/n$/, '') + ' '));
    };
    let books = [];
    const seen = new Set();

    // Prepend curated books
    for (const b of (curated.books||[])) {
      seen.add(b.title?.toLowerCase());
      books.push({ ...b, source:'Curated' });
    }

    for (const { q, level } of queries.slice(0,4)) {
      if (books.length >= 20) break;
      if (level >= 3 && books.length >= BOOK_TARGET) break;          // enough about the event itself: no wider books
      // Open Library
      const olData = await apiFetch(`https://openlibrary.org/search.json?q=${encodeURIComponent(q)}&limit=10&fields=key,title,author_name,first_publish_year,cover_i`).catch(()=>({docs:[]}));
      for (const b of (olData.docs||[])) {
        const t = (b.title||'').toLowerCase();
        if (!bookFits(b.title, q)) continue;
        if (seen.has(t)) continue; seen.add(t);
        books.push({ title:b.title, author:b.author_name?.[0]||'Unknown', year:b.first_publish_year,
          coverUrl:b.cover_i?`https://covers.openlibrary.org/b/id/${b.cover_i}-M.jpg`:null,
          url:b.key?`https://openlibrary.org${b.key}`:null, source:'Open Library', level });
      }
      // Google Books
      if (booksKey) {
        const gbData = await apiFetch(`https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(q)}&maxResults=10&langRestrict=en&key=${booksKey}`).catch(()=>({items:[]}));
        for (const item of (gbData.items||[])) {
          const vol = item.volumeInfo, t=(vol.title||'').toLowerCase();
          if (!bookFits(vol.title, q)) continue;
          if (seen.has(t)) continue; seen.add(t);
          books.push({ title:vol.title, author:vol.authors?.[0]||'Unknown',
            year:vol.publishedDate?.substring(0,4),
            coverUrl:vol.imageLinks?.thumbnail?.replace('http://','https://')||null,
            url:vol.infoLink||null, source:'Google Books', level });
        }
      }
    }
    goodies.books = books.map(b => ({ ...b, level: b.level || 1 })).sort((a, b) => a.level - b.level).slice(0,20);   // curated first, then narrowest
  } catch {}

  // ── Newspapers — pages from the days right after the event that report it, with the story marked ──
  if (hasNewspaper) {
    try {
      // the nightly build starts these early so they overlap with everything else (see buildAndCacheAllGoodies)
      goodies.newspapers = await (opts.newspapers || newspapers.newspapersFor(newspaperArgs(ev), { max: 10 }));
    } catch (e) { sources.note('newspapers', e.message); goodies.newspapers = []; }
  }
  // Internet Archive papers: the years after the Library of Congress stops (1964 on), and gaps before that
  if (year >= 1900 && (goodies.newspapers || []).length < 3) {
    try {
      const more = await iapapers.iaPapersFor(newspaperArgs(ev), { max: 6 });
      if (more.length) {
        goodies.newspapers = [...(goodies.newspapers || []), ...more].slice(0, 12);
        await newspapers.warmImages(more);
      }
    } catch (e) { sources.note('iapapers', e.message); }
  }

  // ── Who else was alive that day — read from the people catalog in Redis (no outside calls) ──
  try {
    const { mm, dd } = getMonthDayPacific();
    const shown = (ev.peopleSummaries || []).map(p => p && p.name).filter(Boolean)
      .concat((ev.curated?.people || []).map(p => p.name));
    goodies.contemporaries = await contemporaries.contemporariesFor(
      { year: parseInt(ev.year) || 0, month: +mm, day: +dd, exclude: shown, seed: ev.text || '' }, peopleStore, { max: 9 });
  } catch (e) { sources.note('contemporaries', e.message); goodies.contemporaries = []; }

  // ── Coins of the period (curated → Smithsonian NNC → The Met → Numista for rulers) ──
  try {
    const curatedCoins = (curated.coins||[]).map(c => ({ ...c, source: c.source || 'Curated' }));
    const found = curatedCoins.length >= 4 ? [] : await sources.coinsFor(ctx);
    // coins and banknotes that turned up among the art (Europeana's "1 centas", "Olympische munt") belong here, after the rest
    const fromArt = (goodies.art || []).filter(a => a.cat === 'money').map(a => ({ ...a, kind: 'coin' }));
    goodies.art = (goodies.art || []).filter(a => a.cat !== 'money');
    const money = [...curatedCoins, ...found, ...fromArt].filter((c, i, all) => all.findIndex(x => x.url === c.url) === i);
    goodies.coins = money.slice(0, 16);   // coins and paper money
  } catch (e) { sources.note('coins', e.message); }

  // ── Primary sources (Gutenberg) ────────────────────────────────────
  if (year < 1600) {
    try {
      const queries = [...allPeople.slice(0,2), pageTitle.split(' ').slice(0,2).join(' ')].filter(Boolean);
      let sources = [];
      const seen = new Set();
      for (const q of queries.slice(0,3)) {
        const data = await apiFetch(`https://gutendex.com/books/?search=${encodeURIComponent(q)}`).catch(()=>({results:[]}));
        for (const b of (data.results||[])) {
          const t = (b.title||'').toLowerCase();
          const qwords = q.toLowerCase().split(/\s+/).filter(w=>w.length>4);
          const ptWords = pageTitleClean?.toLowerCase().split(/\s+/).filter(w=>w.length>4) || [];
          const relevant = qwords.some(w=>t.includes(w)) || ptWords.some(w=>t.includes(w));
          if (!relevant) continue;
          if (seen.has(b.id)) continue; seen.add(b.id);
          sources.push({ title:b.title, author:b.authors?.[0]?.name||'Unknown',
            url:`https://gutenberg.org/ebooks/${b.id}`, source:'Project Gutenberg' });
        }
      }
      goodies.primarySources = sources.slice(0,6);
    } catch {}
  }

  // ── Documents the hand-picked calendar points to on the Internet Archive (FBI files and the like) ──
  if (ev.archive?.length) {
    const docs = [];
    for (const id of ev.archive.slice(0, 6)) {
      try {
        const m = await apiFetch(`https://archive.org/metadata/${encodeURIComponent(id)}`);
        if (!m?.metadata) continue;
        const creator = [].concat(m.metadata.creator || [])[0] || '';
        docs.push({ title: [].concat(m.metadata.title || id)[0], author: creator || 'Internet Archive', url: `https://archive.org/details/${id}`, source: 'Internet Archive' });
      } catch (_) {}
    }
    if (docs.length) goodies.primarySources = [...docs, ...(goodies.primarySources || [])].slice(0, 8);
  }

  // ── DPLA images ────────────────────────────────────────────────────
  try {
    const dplaKey = process.env.DPLA_API_KEY;
    if (dplaKey) {
      const data = await apiFetch(`https://api.dp.la/v2/items?q=${encodeURIComponent(pageTitle)}&page_size=4&api_key=${dplaKey}`).catch(()=>({docs:[]}));
      goodies.dplaImages = (data.docs||[]).filter(d=>d.object).slice(0,3).map(d=>({
        url:d.object, caption:(d.sourceResource?.title?.[0]||'DPLA').substring(0,80), source:'DPLA' }));
    }
  } catch {}

  // ── The New York Times: what it printed at the time (1851 to today; NYT_API_KEY) ──
  try {
    const { mm, dd } = getMonthDayPacific();
    const names = [pageTitle, ...(ctx.specificNames || [])];
    const person = isPerson(ev.pages?.[0] || {});
    goodies.nyt = await nyt.nytFor({ year, month: +mm, day: +dd, names, text: ev.text || '', person }, { cache: redis, max: 8 });
  } catch (e) { sources.note('nyt', e.message); }

  // ── Guardian (1999 on: the free API's archive is thin before that; see guardian.js) ──
  try {
    const { mm, dd } = getMonthDayPacific();
    const names = [pageTitle, ...(ctx.specificNames || [])];
    goodies.guardian = await guardian.guardianFor({ year, month: +mm, day: +dd, names, text: ev.text || '', person: isPerson(ev.pages?.[0] || {}) }, { cache: redis, max: 5, get: u => apiFetch(u) });
  } catch (e) { sources.note('guardian', e.message); }

  blocked.scrub(goodies);                 // never on Pable: Mein Kampf, Nazi speeches and propaganda (see blocked.js)
  goodies._ready = true;
  goodies._builtAt = new Date().toISOString();
  const sections = Object.keys(goodies).filter(k => !k.startsWith('_') && goodies[k]);
  console.log(`    → Built: ${sections.join(', ') || 'nothing'}`);
  return goodies;
}

// ─── Enrich events ────────────────────────────────────────────────────
async function enrichEvents(events) {
  return Promise.all(events.map(async ev => {
    try {
      const title   = ev.pages?.[0]?.title;
      const article = await fetchFullArticle(title);
      const fullText = article?.fullText || ev.pages?.[0]?.extract || '';
      const entities = extractEntities(fullText);

      // People, other names, places and period words (Wikidata + Wikipedia)
      const extra = await sources.enrich(ev, fullText).catch(e => { sources.note('enrich', e.message); return {}; });

      const peopleSummaries = extra.people?.length ? extra.people : await Promise.all(
        entities.people.slice(0, 3).map(async name => {
          try {
            const encoded = encodeURIComponent(name.replace(/ /g,'_'));
            const s = await apiFetch(`https://en.wikipedia.org/api/rest_v1/page/summary/${encoded}`,
              { headers:{ 'User-Agent':WIKI_UA } });
            if (s.type === 'disambiguation' || !s.extract) return null;
            const desc = (s.description||'').toLowerCase();
            const isPerson = /king|queen|emperor|count|duke|prince|general|pope|sultan|president|founder|commander|lord|baron|leader|bishop|tsar|pharaoh|caliph|knight|ruler|monarch|chancellor/.test(desc);
            if (!isPerson) return null;
            return { name:s.title, role:s.description||'', extract:s.extract?.substring(0,400)||'',
              thumbnail:s.thumbnail?.source||null, url:s.content_urls?.desktop?.page||null };
          } catch { return null; }
        })
      );

      const pageTitle   = ev.pages?.[0]?.title || '';
      const peopleNames = peopleSummaries.filter(Boolean).map(p=>p.name);
      const curated     = getCurated(pageTitle+' '+(ev.text||''), peopleNames);
      const eventYear   = parseInt(ev.year) || 0;

      const geoMatches = fullText.match(/\b(Kingdom|Duchy|County|Empire|Republic|Principality|Caliphate|Sultanate|Dynasty)\s+of\s+[A-Z][a-zA-Z\s]{2,20}/g) || [];
      const geoTerms   = [...new Set(geoMatches.map(m=>m.trim()))].slice(0,2);

      const getEraLabel = y => {
        if (y<500) return 'Ancient'; if (y<1000) return 'Early Medieval';
        if (y<1400) return 'Medieval'; if (y<1600) return 'Renaissance';
        if (y<1776) return 'Early Modern'; if (y<1900) return 'Modern'; return '';
      };
      const eraLabel = getEraLabel(eventYear);

      const queryExpansion = [
        pageTitle, ...peopleNames.slice(0,2), ...geoTerms.slice(0,2),
        eraLabel && peopleNames[0] ? `${eraLabel} ${peopleNames[0].split(' ')[0]}` : null,
        eraLabel && geoTerms[0]    ? `${eraLabel} ${geoTerms[0].split(' ').slice(-1)[0]}` : null,
      ].filter(Boolean).filter((q,i,a)=>a.indexOf(q)===i).slice(0,6);

      const enriched = { ...ev, fullText, fullSummary:article?.extract||ev.pages?.[0]?.extract||'',
        entities, peopleSummaries:peopleSummaries.filter(Boolean),
        keyPeople:peopleSummaries.filter(Boolean), altNames:extra.altNames||[], places:extra.places||[], wars:extra.wars||[], period:extra.period||null,
        coordinates:article?.coordinates||ev.pages?.[0]?.coordinates||null,
        infoboxMapUrl:article?.infoboxMapUrl||null, queryExpansion, curated };

      // Goodies are built separately in buildAllGoodiesBackground
      return enriched;
    } catch { return ev; }
  }));
}

// ─── Event scoring and selection ──────────────────────────────────────
function getEra(year) {
  if (year<500) return 'ancient'; if (year<1000) return 'early_medieval';
  if (year<1400) return 'medieval'; if (year<1600) return 'renaissance';
  if (year<1776) return 'early_modern'; if (year<1900) return 'modern';
  if (year<1950) return 'early_20c'; if (year<2000) return 'late_20c';
  return 'contemporary';
}

function scoreEvent(ev) {
  let score = 0;
  const year    = parseInt(ev.year) || 0;
  const pageLen = ev.pages?.[0]?.extract?.length || 0;
  score += Math.min(pageLen / 80, 35);
  const eraBonus = { ancient:45, early_medieval:40, medieval:35, renaissance:28,
    early_modern:25, modern:15, early_20c:10, late_20c:5, contemporary:0 };
  score += eraBonus[getEra(year)] || 0;
  if (ev.pages?.[0]?.coordinates) score += 6;
  if (ev.pages?.[0]?.thumbnail)   score += 3;
  return score;
}

async function buildDailyEvents() {
  const { mm, dd } = getMonthDayPacific();
  console.log(`Building daily events for ${mm}/${dd} Pacific…`);

  const data = await apiFetch(
    `https://en.wikipedia.org/api/rest_v1/feed/onthisday/events/${mm}/${dd}`,
    { headers:{ 'User-Agent':WIKI_UA } }
  );

  // Rank by real-world impact: readers of the main Wikipedia article over the past year + how many
  // language editions it has. If Wikimedia can't be reached, fall back to the older heuristic.
  // the linked article that is really about the event goes first (Epimetheus, not Saturn; the battle, not the whole war)
  // Wikipedia's list leans on wars and rulers, so the hand-picked calendar and Wikidata add crimes, fairs, openings,
  // films, sports and oddities for this day (see moreevents.js)
  let extra = [];
  try { extra = await moreEvents(+mm, +dd, data.events || []); } catch (e) { console.warn('More events failed:', e.message); }
  console.log(`More events: ${extra.length} (${extra.map(e => `${e.year} ${e.pages?.[0]?.title} [${e.kind}]`).join(' | ')})`);
  // Rob's fixes for this day (data/overrides.json): pinned main articles and kinds, events left out
  const { events: candidates, notes: overrideNotes } = applyOverrides([...(data.events || []), ...extra].map(withMainPage), mm, dd);
  if (overrideNotes.length) console.log(`Overrides for ${mm}-${dd}: ${overrideNotes.join(' | ')}`);
  let impact = new Map();
  try { impact = await impactScores(candidates); }
  catch (e) { console.warn('Impact scoring failed, using fallback order:', e.message); }
  console.log(`Impact scores for ${impact.size} of ${candidates.length} events`);
  const scored = candidates.map(ev => {
    const im = impact.get(ev);
    const tagged = { ...ev, kind: kindOf(ev), ...(im ? { impact: im } : {}) };
    // events with impact data always outrank those without; the old heuristic breaks ties
    return { ev: tagged, score: (im ? 1000 + im.score : 0) + scoreEvent(ev) / 1000 };
  }).sort((a,b)=>b.score-a.score);
  // One war shouldn't fill the top of every day just because it lasted years: each further event from the same war
  // gives up a little (×0.92, ×0.84 …), so a tide-turning battle still leads but the rest make room for other history
  const perWar = {};
  for (const x of scored) {
    const w = warOf(x.ev); if (!w || !x.ev.impact) continue;
    const n = perWar[w] = (perWar[w] || 0) + 1;
    if (n > 1) { const f = Math.max(0.7, 1 - 0.08 * (n - 1)); x.ev = { ...x.ev, impact: { ...x.ev.impact, score: Math.round(x.ev.impact.score * f * 10) / 10, sameWar: n } }; x.score = 1000 + x.ev.impact.score + scoreEvent(x.ev) / 1000; }
  }
  scored.sort((a,b)=>b.score-a.score);

  // Most-significant first — but history is not only recent, and not only wars and rulers:
  //  • the hand-picked calendar's events for today come in (up to 3)
  //  • the best event of each era before 1900 gets a slot (page views favour recent events)
  //  • the best event of each other kind (crime, disaster, sports, culture …) gets a slot when it is worth reading
  //  • wars and politics together take at most 7 of the 20, and no era more than 7
  const ERA_CAP = 7, HEAVY_CAP = 7, PICKS = 3;
  const RESERVE_MIN = 55;   // impact score an old event needs to earn a reserved slot
  const KIND_MIN = 40;      // …and an event of an under-served kind
  const RESERVED_ERAS = ['ancient', 'early_medieval', 'medieval', 'renaissance', 'early_modern', 'modern'];
  const eraCounts = {}, kindCounts = {};
  const selected  = [];
  const heavy = () => selected.filter(e => HEAVY.has(e.kind)).length;
  const take = ev => { const era = getEra(parseInt(ev.year)||0); selected.push(ev); eraCounts[era] = (eraCounts[era] || 0) + 1; kindCounts[ev.kind] = (kindCounts[ev.kind] || 0) + 1; };
  for (const { ev } of scored.filter(x => x.ev.pick).slice(0, PICKS)) take(ev);
  for (const era of RESERVED_ERAS) {
    const best = scored.find(({ ev }) => getEra(parseInt(ev.year)||0) === era && !selected.includes(ev));
    if (best && (best.ev.impact?.score ?? 0) >= RESERVE_MIN) take(best.ev);   // only if it genuinely mattered
  }
  for (const kind of KINDS.filter(k => !HEAVY.has(k) && k !== 'other')) {
    if (kindCounts[kind]) continue;
    const best = scored.find(({ ev }) => ev.kind === kind && !selected.includes(ev));
    if (best && (best.ev.impact?.score ?? 0) >= KIND_MIN) take(best.ev);
  }
  for (const { ev } of scored) {
    if (selected.length >= 20) break;
    if (selected.includes(ev)) continue;
    if (HEAVY.has(ev.kind) && heavy() >= HEAVY_CAP) continue;
    if ((eraCounts[getEra(parseInt(ev.year)||0)] || 0) < ERA_CAP) take(ev);
  }
  for (const { ev } of scored) {
    if (selected.length >= 20) break;
    if (!selected.includes(ev)) take(ev);
  }
  // Show the chosen 20 by impact, with the first five all different kinds (among the strong ones)
  selected.sort((a, b) => (b.impact?.score ?? -1) - (a.impact?.score ?? -1));
  const topScore = selected[0]?.impact?.score ?? 0;
  const strong = selected.filter(e => (e.impact?.score ?? 0) >= topScore * 0.6);
  const ordered = diversifyTop(strong, 5);
  selected.splice(0, selected.length, ...ordered, ...selected.filter(e => !strong.includes(e)));
  selected.forEach((e, i) => { selected[i] = { ...e, rank: i }; });   // the page shows them in this order
  console.log('Kinds today:', JSON.stringify(kindCounts));
  console.log('Selected by impact:', selected.map(e => `${e.year} ${(e.pages?.[0]?.title||'').slice(0,30)} (${e.impact?.score ?? '–'})`).join(' | '));

  console.log(`Selected ${selected.length} events. Enriching (Wikipedia only)…`);
  const enriched = await enrichEvents(selected);
  console.log('Done. Era distribution:', eraCounts);
  return enriched;
}

// Build and cache ALL goodies for all events — blocks until complete
// This is the only place goodies are ever built. Never triggered by a user request.
async function buildAndCacheAllGoodies(events, today, { force = false, ttl: keepFor = null, onEach = null } = {}) {
  const midnight = getPacificMidnight();
  const ttl = keepFor || Math.max(Math.floor((midnight - new Date()) / 1000), 3600);
  // The Library of Congress search is slow (30–40 s each), so start every event's newspaper lookup now.
  // They share two polite lanes and finish while the rest of each event is being built.
  const alreadyBuilt = await Promise.all(events.map(async (_, i) => {
    if (force) return false;
    try { const raw = await redis.get(`pable:goodies:${CACHE_VERSION}:${today}:${i}`); return !!(raw && JSON.parse(raw)._ready); } catch (_) { return false; }
  }));
  const paperJobs = events.map((ev, i) => {
    const y = parseInt(ev.year) || 0;
    if (alreadyBuilt[i] || y < 1770 || y > 1963) return null;
    return newspapers.newspapersFor(newspaperArgs(ev), { max: 10 }).catch(e => { sources.note('newspapers', e.message); return []; });
  });
  for (let i = 0; i < events.length; i++) {
    const ev        = events[i];
    const goodieKey = `pable:goodies:${CACHE_VERSION}:${today}:${i}`;
    const existing  = force ? null : await redis.get(goodieKey).catch(()=>null);
    if (existing) {
      const g = JSON.parse(existing);
      if (g._ready) { console.log(`  [${i+1}/${events.length}] Already cached: ${ev.pages?.[0]?.title||ev.year}`); continue; }
    }
    try {
      console.log(`  [${i+1}/${events.length}] Building: ${ev.pages?.[0]?.title||ev.year}`);
      const goodies = await fetchGoodiesForEvent(ev, { newspapers: paperJobs[i] || undefined });
      await redis.setEx(goodieKey, ttl, JSON.stringify(goodies));
    } catch (e) {
      console.error(`  [${i+1}/${events.length}] Error: ${e.message}`);
    }
    if (onEach) onEach(i + 1, ev);
  }
  console.log('All goodies built and cached.');
}

async function ensureDailyCache() {
  if (!redis) return;
  if (buildInProgress) { console.log('Build already in progress — skipping'); return; }
  buildInProgress = true;
  const today = getTodayPacific();
  try {
    const eventKey   = `pable:events:${CACHE_VERSION}:${today}`;
    const goodie0Key = `pable:goodies:${CACHE_VERSION}:${today}:0`;

    // Check if everything is fully built — verify ALL slots have real content
    const evCached = await redis.get(eventKey).catch(()=>null);
    if (evCached) {
      const events = JSON.parse(evCached);
      const goodieChecks = await Promise.all(
        events.map((_, i) =>
          redis.get(`pable:goodies:${CACHE_VERSION}:${today}:${i}`).catch(()=>null)
        )
      );
      const allBuilt = goodieChecks.every(g => {
        if (!g) return false;
        const parsed = JSON.parse(g);
        // Must be marked ready AND have at least some real content
        return parsed._ready === true && (
          parsed.images?.length > 0 ||
          parsed.youtubeVideos?.length > 0 ||
          parsed.books?.length > 0 ||
          parsed.music != null
        );
      });
      if (allBuilt) {
        console.log(`Full cache hit for ${today} — all ${events.length} events + goodies verified ready`);
        return;
      }
      console.log(`Cache incomplete — ${goodieChecks.filter(Boolean).length}/${events.length} goodies found, rebuilding…`);
    }

    // Build events if needed
    let events;
    if (evCached) {
      events = JSON.parse(evCached);
      // Ensure events have _goodieIndex (may be missing from older cache)
      events = events.map((ev, i) => ev._goodieIndex !== undefined ? ev : { ...ev, _goodieIndex: i });
      console.log('Events already cached, building goodies…');
    } else {
      console.log('Building events…');
      events = await buildDailyEvents();
      const ttl = Math.max(Math.floor((getPacificMidnight() - new Date()) / 1000), 3600);
        // Tag each event with its cache index BEFORE storing
      // This survives client-side sorting — events carry their own goodie slot number
      const taggedEvents = events.map((ev, i) => ({ ...ev, _goodieIndex: i }));
      await redis.setEx(eventKey, ttl, JSON.stringify(taggedEvents));
      events = taggedEvents;
      console.log(`Events cached (${events.length})`);
    }

    // Build ALL goodies completely before serving users
    console.log('Building goodies for all events…');
    await sources.refreshCatalogs().catch(e => sources.note('catalogues', e.message));
    await buildAndCacheAllGoodies(events, today);
    console.log('✓ Daily cache complete — ready to serve');

  } catch (e) {
    console.error('Cache build failed:', e.message);
  } finally {
    buildInProgress = false;
  }
}

function schedulePacificMidnight() {
  const midnight = getPacificMidnight();
  const ms = Math.max(midnight - new Date(), 60000); // at least 1 min gap
  console.log(`Next Pacific midnight refresh in ${Math.round(ms/3600000 * 10)/10}h`);
  setTimeout(async () => {
    console.log('Pacific midnight — publishing today (built ahead when it was), then building ahead');
    await ensureDailyCache();
    schedulePacificMidnight();
    buildAhead().catch(e => sources.note('build ahead', e.message));
  }, ms);
}
// Delay scheduler start by 10s to avoid racing with startup build
setTimeout(schedulePacificMidnight, 10000);

// ─── Build days ahead ─────────────────────────────────────────────────
// Each coming day is built (events and goodies) under its own date, exactly where the midnight build looks. At midnight
// that build is found complete and goes live as it is — the build that was checked days before, not a fresh one.
// A day is rebuilt only when something is missing, or on request (POST /api/ahead/build). A full day can use up to
// PABLE_AHEAD_UNITS YouTube units (default 3,500 of the daily budget), so this builds as many days as the day's quota
// leaves room for and goes on the next day: a week ahead within a few days, then one day a night.
const AHEAD_DAYS  = Math.max(0, Math.min(30, parseInt(process.env.PABLE_AHEAD_DAYS || '7', 10)));
const AHEAD_UNITS = +process.env.PABLE_AHEAD_UNITS || 3500;
// The rules a day was built with. Change this when event choice or matching changes in a way days already built ahead
// should get: every coming day built with older rules is then built again (nearest first, as quota allows).
const BUILD_RULES = '2026-12-30 levels in every section';
let aheadState = { running: false };

function pacificDatePlus(n) { const [y, m, d] = getTodayPacific().split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); }
function daysFromToday(date) {
  const [y, m, d] = getTodayPacific().split('-').map(Number), [Y, M, D] = date.split('-').map(Number);
  return Math.round((Date.UTC(Y, M - 1, D) - Date.UTC(y, m - 1, d)) / 86400000);
}
const aheadDates = () => Array.from({ length: AHEAD_DAYS }, (_, i) => pacificDatePlus(i + 1));
// kept until that day is over, and an hour more
const ttlForDate = date => Math.max(3600, Math.floor((getPacificMidnight() - new Date()) / 1000) + daysFromToday(date) * 86400 + 3600);
// goodies that are really there: built, and with something in them
const goodiesReady = g => !!g && g._ready === true && (g.images?.length > 0 || g.youtubeVideos?.length > 0 || g.books?.length > 0 || g.music != null);

// What a day holds: { date, built, events, ready, complete, builtAt, fill: { section: events with something } }
const FILL = ['youtubeVideos', 'newsreels', 'newspapers', 'nyt', 'guardian', 'images', 'art', 'coins', 'books', 'contemporaries', 'historicMaps', 'primarySources'];
const filled = v => Array.isArray(v) ? v.length > 0 : !!(v && typeof v === 'object' && Object.values(v).some(x => Array.isArray(x) && x.length));
async function dayStatus(date) {
  const raw = await redis.get(`pable:events:${CACHE_VERSION}:${date}`).catch(() => null);
  if (!raw) return { date, built: false, events: 0, ready: 0, complete: false };
  const events = JSON.parse(raw);
  const goodies = await Promise.all(events.map((_, i) => redis.get(`pable:goodies:${CACHE_VERSION}:${date}:${i}`).then(g => g && JSON.parse(g)).catch(() => null)));
  const fill = Object.fromEntries(FILL.map(k => [k, goodies.filter(g => g && filled(g[k])).length]));
  const meta = JSON.parse(await redis.get(`pable:ahead:${date}`).catch(() => null) || 'null') || {};
  const rc = JSON.parse(await redis.get(`pable:recheck:${date}`).catch(() => null) || 'null');
  const ready = goodies.filter(goodiesReady).length;
  const current = meta.rules === BUILD_RULES;
  return { date, built: true, events: events.length, ready, complete: ready === events.length && events.length > 0 && current, rules: meta.rules || 'older', current,
    waitingOnYouTube: goodies.filter(g => g?._pending?.youtube || g?._pending?.music).length, builtAt: meta.builtAt || null, overrides: meta.overrides || [], fill,
    recheck: rc ? { at: rc.at, checked: rc.checked, removed: rc.removed, replaced: rc.replaced, added: rc.added, short: rc.short, events: rc.events } : null };
}

// Build one day under its own date. force: choose its events again (after an override was added), then its goodies.
async function buildDay(date, { force = false, onEach = null } = {}) {
  const [, mm, dd] = date.split('-');
  const eventKey = `pable:events:${CACHE_VERSION}:${date}`, ttl = ttlForDate(date);
  return previewDay.run({ mm, dd }, async () => {
    let events = force ? null : JSON.parse(await redis.get(eventKey).catch(() => null) || 'null');
    if (!events) {
      events = (await buildDailyEvents()).map((ev, i) => ({ ...ev, _goodieIndex: i }));
      await redis.setEx(eventKey, ttl, JSON.stringify(events));
      // a new list no longer lines up with goodies built for the old one
      for (let i = 0; i < 30; i++) await redis.del(`pable:goodies:${CACHE_VERSION}:${date}:${i}`).catch(() => {});
    }
    await sources.refreshCatalogs().catch(e => sources.note('catalogues', e.message));
    await buildAndCacheAllGoodies(events, date, { ttl, onEach });
    const overrides = events.filter(e => e.override).map(e => `${e.year} ${String(e.pages?.[0]?.title || '').replace(/_/g, ' ')}`);
    await redis.setEx(`pable:ahead:${date}`, ttl, JSON.stringify({ builtAt: new Date().toISOString(), events: events.length, overrides, rules: BUILD_RULES }));
    return events.length;
  });
}

// Build the coming days that are not complete, nearest first, while the day's YouTube quota leaves room
async function buildAhead() {
  if (!redisReady() || !AHEAD_DAYS || buildInProgress) return;
  if (!(await redis.get(`pable:events:${CACHE_VERSION}:${getTodayPacific()}`).catch(() => null))) return;   // today comes first
  for (const date of aheadDates()) {
    const st = await dayStatus(date);
    if (st.complete) continue;
    // built with older rules: choose its events and build its goodies again, so it is checked as it will really be
    const again = st.built && !st.current;
    const yt = (await sources.status().catch(() => ({ youtube: {} }))).youtube || {};
    if (yt.budget && (yt.unitsToday || 0) + AHEAD_UNITS > yt.budget) {
      aheadState = { ...aheadState, running: false, waiting: `${date} waits for tomorrow's YouTube quota (${yt.unitsToday} of ${yt.budget} used today)` };
      return;
    }
    if (buildInProgress) return;
    buildInProgress = true;
    aheadState = { running: true, date, phase: again ? `rebuilding (built with ${st.rules} rules)` : 'building', done: 0, started: new Date().toISOString() };
    try {
      const n = await buildDay(date, { force: again, onEach: (k, ev) => Object.assign(aheadState, { done: k, last: ev.pages?.[0]?.title || '' }) });
      aheadState = { running: false, last: date, events: n, finished: new Date().toISOString() };
      console.log(`✓ Built ahead: ${date}`);
    } catch (e) {
      aheadState = { running: false, last: date, error: e.message };
      sources.note('build ahead', `${date}: ${e.message}`);
      return;
    } finally { buildInProgress = false; }
  }
}
setInterval(() => buildAhead().catch(e => sources.note('build ahead', e.message)), 60 * 60 * 1000);
setTimeout(() => buildAhead().catch(e => sources.note('build ahead', e.message)), 5 * 60 * 1000);

// ─── The night-before backup ──────────────────────────────────────────
// Each evening (8 PM Pacific) every coming day is checked again, nearest first: a video YouTube has taken down, made
// private or stopped letting us embed is replaced like for like (recheck.js) — from the event's reserve at the same
// level, then by matching the event again. What changed is kept with the day for the morning report.
const RECHECK_HOUR = parseInt(process.env.PABLE_RECHECK_HOUR || '20', 10);   // Pacific
const YT_TARGET = parseInt(process.env.YT_TARGET || '12', 10);
let recheckState = { running: false };

async function recheckDay(date) {
  const raw = await redis.get(`pable:events:${CACHE_VERSION}:${date}`).catch(() => null);
  if (!raw) return null;
  const events = JSON.parse(raw);
  const day = { date, at: new Date().toISOString(), checked: 0, removed: 0, replaced: 0, added: 0, short: 0, events: [] };
  const [, mm, dd] = date.split('-');
  for (let i = 0; i < events.length; i++) {
    const key = `pable:goodies:${CACHE_VERSION}:${date}:${i}`;
    const g = JSON.parse(await redis.get(key).catch(() => null) || 'null');
    if (!g?._ready) continue;
    const ids = recheck.videoIds(g);
    if (!ids.length) continue;
    const avail = await sources.ytAvailability(ids);            // throws on quota: the rest waits for tomorrow
    day.checked += ids.length;
    let { goodies, report } = recheck.replaceDead(g, avail, { target: YT_TARGET });
    let added = [];
    // the reserve ran out and the event is below its target: match it again (searches are cached), narrowest first
    if (report.removed.length && goodies.youtubeVideos.length < YT_TARGET) {
      const fresh = await previewDay.run({ mm, dd }, () => sources.youtubeFor(sources.contextFor(events[i]), { fresh: true })).catch(() => null);
      const cand = [...(fresh?.videos || []), ...(fresh?.reserve || [])].filter(v => !avail.has(v.id) || avail.get(v.id).ok);
      if (cand.length) {
        const more = await sources.ytAvailability(cand.map(v => v.id).filter(id => !avail.has(id)));
        ({ goodies, added } = recheck.topUp(goodies, cand.filter(v => (more.get(v.id) || avail.get(v.id) || { ok: true }).ok), { target: YT_TARGET }));
      }
    }
    if (report.removed.length) {
      goodies._recheck = { at: day.at, removed: report.removed, replaced: report.replaced, added };
      const ttl = await redis.ttl(key).catch(() => 3600);
      await redis.setEx(key, Math.max(ttl, 600), JSON.stringify(goodies));
      day.removed += report.removed.length; day.replaced += report.replaced.length; day.added += added.length;
      const stillShort = Math.max(0, report.short - added.length);
      day.short += stillShort;
      day.events.push({ i, title: String(events[i].pages?.[0]?.title || '').replace(/_/g, ' '), removed: report.removed.map(r => `${r.title} (${r.why})`),
        replaced: report.replaced.map(r => `${r.out.title} → ${r.in.title}${r.in.level > r.out.level ? ' (wider)' : ''}`), added: added.map(a => a.title), short: stillShort });
    }
  }
  await redis.setEx(`pable:recheck:${date}`, ttlForDate(date), JSON.stringify(day));
  return day;
}

async function recheckAhead({ dates = aheadDates() } = {}) {
  if (!redisReady() || recheckState.running) return;
  recheckState = { running: true, started: new Date().toISOString(), done: [] };
  try {
    for (const date of dates) {
      if (aheadState.running && aheadState.date === date) continue;   // being built right now: checked next time
      recheckState.date = date;
      const d = await recheckDay(date);
      if (d) recheckState.done.push({ date, removed: d.removed, replaced: d.replaced, short: d.short });
    }
    recheckState = { ...recheckState, running: false, finished: new Date().toISOString(), date: null };
  } catch (e) {
    recheckState = { ...recheckState, running: false, error: e instanceof sources.QuotaError ? `YouTube quota: ${e.message}` : e.message };
  }
}
// once a day, at RECHECK_HOUR Pacific
setInterval(async () => {
  try {
    const hour = +new Date().toLocaleString('en-US', { timeZone: 'America/Los_Angeles', hour: 'numeric', hour12: false });
    if (hour !== RECHECK_HOUR || !redisReady()) return;
    const k = `pable:recheck:ran:${getTodayPacific()}`;
    if (await redis.get(k).catch(() => null)) return;
    await redis.setEx(k, 2 * 86400, '1');
    await recheckAhead();
  } catch (e) { sources.note('recheck', e.message); }
}, 10 * 60 * 1000);

// ─── Fill in YouTube for events whose build ran out of quota ──────────
// Runs every hour; does nothing unless some of today's events are waiting.
async function retryPendingYouTube() {
  if (!redis || buildInProgress) return;
  // today first, then any preview days built this week (a preview that ran out of quota fills in the same way)
  const previews = await redis.sMembers('pable:previewdays').catch(() => []);
  for (const day of [getTodayPacific(), ...aheadDates(), ...previews.map(d => `preview:${d}`)]) {
    const more = await retryPendingFor(day);
    if (more === 'quota') break;
  }
}
async function retryPendingFor(today) {
  const raw = await redis.get(`pable:events:${CACHE_VERSION}:${today}`).catch(()=>null);
  if (!raw) return;
  const events = JSON.parse(raw);
  let filled = 0;
  for (let i = 0; i < events.length; i++) {
    const key = `pable:goodies:${CACHE_VERSION}:${today}:${i}`;
    const g = JSON.parse(await redis.get(key).catch(()=>null) || 'null');
    if (!g?._pending?.youtube && !g?._pending?.music) continue;
    const ctx = sources.contextFor(events[i]);
    if (g._pending.youtube) {
      const yt = await sources.youtubeFor(ctx).catch(()=>null);
      if (!yt || yt.pending) return 'quota';            // still out of quota — try next hour
      const curatedVids = (g.youtubeVideos||[]).filter(v => v.why === 'curated');
      g.youtubeVideos = [...curatedVids, ...yt.videos.filter(v => !curatedVids.some(c => c.id === v.id))].slice(0,50);
      g.periodVideos  = yt.periodVideos;
      g.funVideos     = yt.funVideos || [];
      delete g._pending.youtube;
    }
    if (g._pending.music) {
      const m = await music.musicFor(events[i], ctx, { videosOnly: true }).catch(()=>null);
      if (!m || m.pending) return 'quota';
      g.music = { ...(g.music||{}), videos: m.videos, pending: false };
      delete g._pending.music;
    }
    const ttl = await redis.ttl(key).catch(()=>3600);
    await redis.setEx(key, Math.max(ttl, 60), JSON.stringify(g));
    filled++;
  }
  if (filled) console.log(`YouTube filled in for ${filled} event(s) on ${today} that were waiting on quota`);
  return filled;
}
setInterval(() => retryPendingYouTube().catch(e => sources.note('youtube retry', e.message)), 60 * 60 * 1000);

// Endpoints that spend API quota or rebuild the cache need the admin key
// (Railway variable PABLE_ADMIN_KEY; send it as ?key=… or an x-admin-key header)
function requireAdmin(req, res, next) {
  const want = (process.env.PABLE_ADMIN_KEY || '').trim();
  const got  = String(req.get('x-admin-key') || req.query.key || '').trim();
  if (!want) return res.status(403).json({ error: 'Set PABLE_ADMIN_KEY in Railway to use this.' });
  if (got !== want) return res.status(403).json({ error: 'Admin key required.' });
  next();
}

// ─── Routes ───────────────────────────────────────────────────────────

// node-redis queues commands while it is disconnected and never answers them, so check first
const redisReady = () => !!(redis && redis.isReady);

app.get('/api/events/today', async (req, res) => {
  try {
    const today    = getTodayPacific();
    const cacheKey = `pable:events:${CACHE_VERSION}:${today}`;
    if (!redisReady()) return res.status(503).json({ error: 'Pable is starting up — try again in a minute.' });
    // a day built ahead (see buildAhead): shown when the page asks for it with ?date=YYYY-MM-DD, never built here
    if (AHEAD_DATE.test(String(req.query.date || ''))) {
      const raw = await redis.get(`pable:events:${CACHE_VERSION}:${req.query.date}`);
      return raw ? res.json(JSON.parse(raw)) : res.status(404).json({ error: `${req.query.date} has not been built yet`, date: req.query.date });
    }
    // a preview day (built for testing with POST /api/preview/build): shown only when the page asks for it, never rebuilt here
    if (PREVIEW_DAY.test(String(req.query.day || ''))) {
      const raw = await redis.get(`pable:events:${CACHE_VERSION}:preview:${req.query.day}`);
      return raw ? res.json(JSON.parse(raw)) : res.status(404).json({ error: `No preview built for ${req.query.day}`, day: req.query.day });
    }
    if (redis) {
      const cached = await redis.get(cacheKey);
      if (cached) return res.json(JSON.parse(cached));
    }
    // Cache miss (e.g. after manual flush) — trigger a full rebuild
    console.log('Cache miss on /api/events/today — triggering rebuild');
    await ensureDailyCache();
    // Try again after rebuild
    if (redis) {
      const cached = await redis.get(cacheKey);
      if (cached) return res.json(JSON.parse(cached));
    }
    res.status(503).json({ error: 'Cache build failed — check server logs' });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Serve pre-cached goodies for a specific event — never built on demand
app.get('/api/goodies/:index', async (req, res) => {
  const today     = getTodayPacific();
  const idx       = parseInt(req.params.index);
  const day       = AHEAD_DATE.test(String(req.query.date || '')) ? req.query.date : PREVIEW_DAY.test(String(req.query.day || '')) ? `preview:${req.query.day}` : today;
  const goodieKey = `pable:goodies:${CACHE_VERSION}:${day}:${idx}`;
  try {
    if (!redisReady()) return res.json({ _ready: false });
    if (redis) {
      const cached = await redis.get(goodieKey);
      if (cached) return res.json(blocked.scrub(JSON.parse(cached)));   // also for anything cached before the rule
    }
    res.json({ _ready: false }); // not built yet
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Audio proxy — streams archive.org audio server-side to avoid CORS
app.get('/api/audio/proxy', async (req, res) => {
  const { url } = req.query;
  if (!url) return res.status(400).json({ error: 'url required' });
  if (!url.startsWith('https://archive.org/') && !url.startsWith('http://archive.org/')) {
    return res.status(403).json({ error: 'Only archive.org URLs allowed' });
  }
  const makeRequest = (targetUrl) => {
    const mod = targetUrl.startsWith('https') ? https : http;
    mod.get(targetUrl, { headers:{ 'User-Agent':WIKI_UA } }, (audioRes) => {
      if ([301,302,303].includes(audioRes.statusCode)) {
        const loc = audioRes.headers.location;
        if (loc) return makeRequest(loc);
      }
      if (audioRes.statusCode !== 200) {
        return res.status(audioRes.statusCode).json({ error:`Archive returned ${audioRes.statusCode}` });
      }
      res.set('Content-Type', audioRes.headers['content-type']||'audio/mpeg');
      res.set('Access-Control-Allow-Origin', '*');
      res.set('Accept-Ranges', 'bytes');
      if (audioRes.headers['content-length']) res.set('Content-Length', audioRes.headers['content-length']);
      audioRes.pipe(res);
      audioRes.on('error', e => { if (!res.headersSent) res.status(500).end(); });
    }).on('error', e => { if (!res.headersSent) res.status(500).json({ error:e.message }); });
  };
  makeRequest(url);
});

// Cache status
app.get('/api/cache/status', async (req, res) => {
  if (!redis) return res.status(503).json({ error:'Redis not connected' });
  const today = getTodayPacific();
  const results = {};
  for (const v of [CACHE_VERSION, 'v10', 'v9']) {
    const key = `pable:events:${v}:${today}`;
    const raw = await redis.get(key).catch(()=>null);
    const ttl = await redis.ttl(key).catch(()=>-1);
    if (raw) {
      const events = JSON.parse(raw);
      const sample = events[0];
      results[key] = { count:events.length, ttl_seconds:ttl,
        hasCurated:!!sample?.curated, hasFullText:!!sample?.fullText,
        hasGoodies:!!sample?.goodies, hasYouTube:!!(sample?.goodies?.youtubeVideos?.length),
        sampleTitle:sample?.pages?.[0]?.title||sample?.text?.substring(0,60), rebuildRunning: !!goodiesRebuild || buildInProgress };
    } else { results[key] = null; }
  }
  res.json(results);
});

// Cache clear + full rebuild — this request blocks until ALL goodies are built
// Expect this to take 3-5 minutes. Use only when you need a manual refresh.
app.post('/api/cache/clear', requireAdmin, async (req, res) => {
  if (!redis) return res.status(503).json({ error:'Redis not connected' });
  const today = getTodayPacific();
  // Clear all cached data
  for (const v of [CACHE_VERSION,'v12','v11','v10','v9','v8','v7','v6','v5','v4','v3']) {
    await redis.del(`pable:events:${v}:${today}`).catch(()=>{});
    for (let i=0; i<25; i++) await redis.del(`pable:goodies:${v}:${today}:${i}`).catch(()=>{});
  }
  try {
    // Build events
    const events   = await buildDailyEvents();
    const midnight = getPacificMidnight();
    const ttl      = Math.max(Math.floor((midnight - new Date()) / 1000), 3600);
    await redis.setEx(`pable:events:${CACHE_VERSION}:${today}`, ttl, JSON.stringify(events));
    // Build ALL goodies synchronously — this request waits until complete
    await sources.refreshCatalogs().catch(e => sources.note('catalogues', e.message));
    await buildAndCacheAllGoodies(events, today);
    res.json({ ok:true, built:events.length, ttl, ready:true,
      message:`All ${events.length} events and goodies fully cached.` });
  } catch (e) { res.status(500).json({ error:e.message }); }
});

// Rebuild today's goodies in the background, keeping today's 20 events and their order.
// Returns at once; watch progress with GET /api/cache/status. Uses fresh YouTube quota for new searches.
let goodiesRebuild = null;
app.post('/api/cache/rebuild-goodies', requireAdmin, async (req, res) => {
  if (!redis) return res.status(503).json({ error: 'Redis not connected' });
  if (goodiesRebuild || buildInProgress) return res.json({ started: false, message: 'A build is already running. Check /api/cache/status.' });
  const today = getTodayPacific();
  const raw = await redis.get(`pable:events:${CACHE_VERSION}:${today}`).catch(() => null);
  if (!raw) return res.status(409).json({ error: "Today's events aren't built yet." });
  const events = JSON.parse(raw);
  buildInProgress = true;          // the old goodies stay up until each event's new ones are saved
  goodiesRebuild = (async () => {
    try { await sources.refreshCatalogs().catch(e => sources.note('catalogues', e.message)); await buildAndCacheAllGoodies(events, today, { force: true }); }
    catch (e) { console.error('Goodies rebuild failed:', e.message); }
    finally { buildInProgress = false; goodiesRebuild = null; }
  })();
  res.json({ started: true, events: events.length, message: 'Rebuilding goodies for all events in the background (about 10–15 minutes). Pages fill in as each one finishes.' });
});

// Nuclear option — flush ALL today's cache keys and rebuild from scratch
app.post('/api/cache/flush', requireAdmin, async (req, res) => {
  if (!redis) return res.status(503).json({ error: 'Redis not connected' });
  const today = getTodayPacific();
  let deleted = 0;
  for (const v of [CACHE_VERSION,'v12','v11','v10','v9','v8','v7','v6','v5','v4','v3']) {
    const d1 = await redis.del(`pable:events:${v}:${today}`).catch(()=>0);
    deleted += d1;
    for (let i = 0; i < 25; i++) {
      const d2 = await redis.del(`pable:goodies:${v}:${today}:${i}`).catch(()=>0);
      deleted += d2;
    }
  }
  console.log(`Flushed ${deleted} Redis keys for ${today}`);
  res.json({ flushed: deleted, today, message: 'Cache cleared. Now POST /api/cache/clear to rebuild.' });
});

// YouTube test
app.get('/api/youtube/test', requireAdmin, async (req, res) => {
  const key = process.env.YOUTUBE_API_KEY;
  if (!key) return res.json({ error:'No YouTube key' });
  const q = req.query.q || 'Friedrich Barbarossa';
  try {
    const data = await apiFetch(`https://www.googleapis.com/youtube/v3/search?part=snippet&q=${encodeURIComponent(q)}&type=video&videoEmbeddable=true&maxResults=5&key=${key}`);
    res.json({ query:q, total:data.pageInfo?.totalResults, count:data.items?.length,
      items:(data.items||[]).map(i=>({ id:i.id?.videoId, title:i.snippet?.title, channel:i.snippet?.channelTitle })),
      error:data.error||null });
  } catch (e) { res.json({ error:e.message }); }
});

// ─── Sources: status & a live test for one article ────────────────────
app.get('/api/sources/status', async (req, res) => {
  try { res.json(await sources.status()); } catch (e) { res.status(500).json({ error: e.message }); }
});
// /api/sources/test?title=Battle_of_Hastings&year=1066[&yt=1&key=ADMIN]
app.get('/api/sources/test', requireAdmin, async (req, res) => {
  const title = String(req.query.title || 'Battle of Hastings').replace(/_/g, ' ');
  const year  = parseInt(req.query.year, 10) || 1066;
  const out = { title, year };
  try {
    const sum = await apiFetch(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title.replace(/ /g,'_'))}`,
      { headers:{ 'User-Agent':WIKI_UA } }).catch(()=>null);
    // Linked pages the way the live feed gives them: the pages named in the article's opening paragraph
    const introRes = await apiFetch(`https://en.wikipedia.org/w/api.php?action=query&format=json&formatversion=2&redirects=1&prop=extracts&exintro=1&explaintext=1&titles=${encodeURIComponent(title)}`).catch(()=>null);
    const introText = (introRes?.query?.pages?.[0]?.extract || '').toLowerCase();
    const linkRes = await apiFetch(`https://en.wikipedia.org/w/api.php?action=query&format=json&formatversion=2&redirects=1&prop=links&pllimit=500&plnamespace=0&titles=${encodeURIComponent(title)}`).catch(()=>null);
    const named = (linkRes?.query?.pages?.[0]?.links||[]).map(l=>l.title).filter(t => t.length > 3 && introText.includes(t.toLowerCase())).slice(0, 40);
    const links = named.length ? await apiFetch(`https://en.wikipedia.org/w/api.php?action=query&format=json&formatversion=2&titles=${encodeURIComponent(named.join('|'))}&prop=pageprops|description|pageimages&ppprop=wikibase_item&pithumbsize=200`).catch(()=>null) : null;
    const pages = [{ title, wikibase_item: sum?.wikibase_item, description: sum?.description }]
      .concat((links?.query?.pages||[]).map(p => ({ title:p.title, normalizedtitle:p.title, wikibase_item:p.pageprops?.wikibase_item,
        description:p.description, thumbnail: p.thumbnail ? { source:p.thumbnail.source } : undefined })));
    // &text= : the on-this-day sentence itself (e.g. "World War I: The Serbian Army recaptures Belgrade …")
    const ev = { year, text: req.query.text ? String(req.query.text) : (sum?.extract || title), pages };
    const extra = await sources.enrich(ev, sum?.extract || '', { fresh: true });
    out.people = (extra.people||[]).map(p => `${p.name} (${p.born ?? '?'}–${p.died ?? '?'})${p.ruler?' ruler':''}`);
    out.altNames = extra.altNames; out.places = extra.places; out.wars = extra.wars; out.period = extra.period;
    const ctx = sources.contextFor({ ...ev, keyPeople: extra.people, altNames: extra.altNames, places: extra.places, wars: extra.wars, period: extra.period });
    out.focus = { broad: !!ctx.broad, specificNames: ctx.specificNames, specificWords: ctx.specificWords, places: ctx.places };
    ctx.debug = [];
    const coins = await sources.coinsFor(ctx, { fresh: true });
    out.coins = { count: coins.length, bySource: coins.reduce((a,c)=>(a[c.source]=(a[c.source]||0)+1,a),{}), trail: ctx.debug, sample: coins.slice(0,6).map(c=>c.caption) };
    delete ctx.debug;
    const mus = await music.musicFor(ev, ctx, { noVideos: req.query.yt !== '1' }).catch(e => ({ error: e.message }));
    out.music = mus.error ? mus : { label: mus.label, region: mus.region,
      composers: (mus.composers||[]).map(c => `${c.name} (${c.born}–${c.died ?? ''})${c.recording ? ' ♪ ' + c.recording.title : ''}`),
      recordings: (mus.recordings||[]).map(r => `${r.title} — ${r.source}`), videos: (mus.videos||[]).map(v => `${v.title} — ${v.channel} [${v.style}]`) };
    const art = await sources.artFor(ctx, { fresh: true });
    out.art = { count: art.length, bySource: art.reduce((a,c)=>(a[c.source]=(a[c.source]||0)+1,a),{}), sample: art.slice(0,4).map(c=>c.caption) };
    if (req.query.yt === '1') {
      const yt = await sources.youtubeFor(ctx, { fresh: true });
      out.youtube = { videos: yt.videos.map(v => `${v.rank ?? ''} ${v.title} — ${v.channel} [${v.why}]`), period: yt.periodVideos.map(v => `${v.title} — ${v.channel}`), fun: (yt.funVideos||[]).map(v => `${v.rank ?? ''} ${v.title} — ${v.channel} [${v.why}]`), pending: yt.pending };
    } else out.youtube = 'add &yt=1 to also test YouTube (uses up to 200 quota units)';
    out.status = await sources.status();
    res.json(out);
  } catch (e) { out.error = e.message; res.status(500).json(out); }
});
app.post('/api/sources/refresh-channels', requireAdmin, async (req, res) => {
  // default: only channels still missing (cheap); add ?force=1 to re-read every channel
  res.json({ report: await sources.refreshCatalogs(req.query.force === '1') });
});

// ─── Merriam-Webster & FRED (the browser asks; keys stay on the server) ──
async function cachedJSON(key, ttlSec, url) {
  if (redis) { const hit = await redis.get(key).catch(()=>null); if (hit) return JSON.parse(hit); }
  const data = await apiFetch(url);
  if (redis) await redis.setEx(key, ttlSec, JSON.stringify(data)).catch(()=>{});
  return data;
}
app.get('/api/dictionary/:word', async (req, res) => {
  const w = String(req.params.word||'').toLowerCase();
  const k = (process.env.MERRIAM_WEBSTER_DICTIONARY_API_KEY||'').trim();
  if (!/^[a-z][a-z' -]{1,30}$/.test(w) || !k) return res.json([]);
  try { res.json(await cachedJSON(`pable:mw:dict:${w}`, 180*86400, `https://www.dictionaryapi.com/api/v3/references/collegiate/json/${encodeURIComponent(w)}?key=${k}`)); }
  catch (e) { sources.note('merriam-webster', e.message); res.json([]); }
});
app.get('/api/thesaurus/:word', async (req, res) => {
  const w = String(req.params.word||'').toLowerCase();
  const k = (process.env.MERRIAM_WEBSTER_THESAURUS_API_KEY||'').trim();
  if (!/^[a-z][a-z' -]{1,30}$/.test(w) || !k) return res.json([]);
  try { res.json(await cachedJSON(`pable:mw:thes:${w}`, 180*86400, `https://www.dictionaryapi.com/api/v3/references/thesaurus/json/${encodeURIComponent(w)}?key=${k}`)); }
  catch (e) { sources.note('merriam-webster thesaurus', e.message); res.json([]); }
});
app.get('/api/fred/cpi', async (req, res) => {
  const k = (process.env.FRED_API_KEY||'').trim();
  if (!k) return res.json({ observations: [] });
  try {
    const d = await cachedJSON('pable:fred:cpi:annual', 7*86400,
      `https://api.stlouisfed.org/fred/series/observations?series_id=CPIAUCSL&api_key=${k}&file_type=json&frequency=a`);
    res.json({ observations: d.observations || [] });
  } catch (e) { sources.note('fred', e.message); res.json({ observations: [] }); }
});

// Health check
app.get('/api/health', async (req, res) => {
  const redisOk = redis ? await redis.ping().then(()=>true).catch(()=>false) : false;
  res.json({ status:'ok', redis:redisOk, cacheVersion:CACHE_VERSION, timezone:'Pacific',
    keys:{ dpla:!!process.env.DPLA_API_KEY, nasa:!!process.env.NASA_API_KEY,
      smithsonian:!!process.env.SMITHSONIAN_API_KEY, europeana:!!process.env.EUROPEANA_API_KEY,
      fred:!!process.env.FRED_API_KEY, mw_dict:!!process.env.MERRIAM_WEBSTER_DICTIONARY_API_KEY,
      mw_thes:!!process.env.MERRIAM_WEBSTER_THESAURUS_API_KEY,
      google_books:!!process.env.GOOGLE_BOOKS_API_KEY, youtube:!!process.env.YOUTUBE_API_KEY,
      numista:!!process.env.NUMISTA_API_KEY, guardian:!!process.env.GUARDIAN_API_KEY,
      newsdata:!!process.env.NEWSDATA_API_KEY, admin:!!process.env.PABLE_ADMIN_KEY }});
});

// Any other /api path the page asks for: answer with an empty JSON reply, not the web page
// Admin preview: how today's candidate events rank by impact. Read-only — no cache writes, no YouTube.
app.get('/api/events/preview-order', requireAdmin, async (req, res) => {
  try {
    const { mm, dd } = getMonthDayPacific();
    const data = await apiFetch(`https://en.wikipedia.org/api/rest_v1/feed/onthisday/events/${mm}/${dd}`,
      { headers:{ 'User-Agent':WIKI_UA } });
    const debug = [];
    const extra = await moreEvents(+mm, +dd, data.events || [], { debug }).catch(e => { debug.push(e.message); return []; });
    const events = [...(data.events || []), ...extra].map(withMainPage);
    const impact = await impactScores(events);
    const perWar = {};
    const rows = events.map(ev => {
      const im = impact.get(ev);
      return { ev, year: ev.year, page: ev.pages?.[0]?.title || null, kind: kindOf(ev), from: ev.source || 'wikipedia', pick: !!ev.pick, movedFrom: ev.mainPageMovedFrom || null, war: warOf(ev), score: im?.score ?? null, pageKind: im?.kind ?? null, views: im?.views ?? null, languages: im?.langs ?? null };
    }).sort((a,b) => (b.score ?? -1) - (a.score ?? -1));
    for (const r of rows) { if (!r.war || r.score == null) continue; const n = perWar[r.war] = (perWar[r.war] || 0) + 1; if (n > 1) r.score = Math.round(r.score * Math.max(0.7, 1 - 0.08 * (n - 1)) * 10) / 10; delete r.ev; }
    rows.forEach(r => delete r.ev);
    rows.sort((a,b) => (b.score ?? -1) - (a.score ?? -1));
    const kinds = rows.reduce((o, r) => (o[r.kind] = (o[r.kind] || 0) + 1, o), {});
    res.json({ date: `${mm}/${dd}`, candidates: rows.length, added: extra.length, kinds, moreDebug: debug, scored: rows.filter(r => r.score != null).length, diagnostics: impact.diag, ranked: rows });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Newspaper pictures, served from our own copy (fetched from the Library of Congress once, then kept)
app.get('/api/np/img', async (req, res) => {
  const u = String(req.query.u || '');
  try {
    const data = await newspapers.cachedImage(u);
    if (!data) return res.status(400).end();
    res.set('Content-Type', 'image/jpeg'); res.set('Cache-Control', 'public, max-age=604800, immutable');
    res.end(data);
  } catch (e) { res.status(502).end(); }
});

// Admin test: what newspapers would Pable show for an event? e.g. ?title=Assassination_of_Abraham_Lincoln&year=1865&month=4&day=15&people=Abraham%20Lincoln
app.get('/api/newspapers/test', requireAdmin, async (req, res) => {
  try {
    const debug = [];
    const q = req.query;
    const papers = await newspapers.newspapersFor({
      year: +q.year, month: +q.month, day: +q.day, title: q.title || '', text: q.text || String(q.title || '').replace(/_/g, ' '),
      people: String(q.people || '').split('|').filter(Boolean)
    }, { max: 5, debug });
    res.json({ count: papers.length, debug, papers: papers.map(p => ({ paper: p.paper, place: p.place, date: p.date, marks: p.hl.length, pages: (p.pages || []).length, textChars: (p.article || '').length, textStart: (p.article || '').slice(0, 300), url: p.url })) });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Admin test: Internet Archive papers for an event, e.g. ?title=Apollo_11&year=1969&month=7&day=20&people=Neil%20Armstrong|Buzz%20Aldrin
app.get('/api/iapapers/test', requireAdmin, async (req, res) => {
  try {
    const debug = [], q = req.query;
    const papers = await iapapers.iaPapersFor({
      year: +q.year, month: +q.month, day: +q.day, title: q.title || '', text: q.text || String(q.title || '').replace(/_/g, ' '),
      people: String(q.people || '').split('|').filter(Boolean)
    }, { max: 6, debug });
    res.json({ count: papers.length, debug, papers: papers.map(p => ({ paper: p.paper, date: p.date, marks: p.hl.length, pages: p.pages.length, textStart: (p.article || '').slice(0, 300), picture: `${p.pageImg}_w1200.jpg`, url: p.url })) });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Admin: check the hand-picked calendar against Wikipedia (every entry, or ?month=7&day=22)
app.get('/api/calendar/check', requireAdmin, async (req, res) => {
  try {
    const { calendar } = require('./moreevents');
    const days = req.query.month ? [[+req.query.month, +req.query.day]]
      : [...new Set(calendar().map(c => c.date))].map(d => d.split('-').map(Number));
    const debug = [];
    let ok = 0;
    for (const [m, d] of days) ok += (await calendarEvents(m, d, { debug })).length;
    res.json({ entries: calendar().length, ok, problems: debug.filter(x => !/: ok$/.test(x)), all: debug });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Admin: what happened with YouTube for each event (default: today, Pacific), and how big the saved search library is
// e.g. /api/youtube/log  or  /api/youtube/log?date=2026-12-21&empty=1 (only events that ended with no videos)
app.get('/api/youtube/log', requireAdmin, async (req, res) => {
  try {
    const vf = require('./videofinds');
    const day = String(req.query.date || new Date().toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' }));
    let entries = await vf.readLog(day);
    if (req.query.empty) entries = entries.filter(e => !e.final);
    const searched = entries.reduce((n, e) => n + (Array.isArray(e.searches) ? e.searches.filter(x => !x.error).length : 0), 0);
    res.json({ day, events: entries.length, searches: searched, skipped: entries.filter(e => /^skipped/.test(e.searches)).length,
      library: await vf.stats(), youtube: (await sources.status()).youtube.unitsToday, entries });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ─── Days built ahead ─────────────────────────────────────────────────
// GET  /api/ahead/status                       the coming days: built or not, how full each section is
// POST /api/ahead/build?date=YYYY-MM-DD        build that day again now (choosing its events again, so new overrides
//                                              apply); see it at /?date=YYYY-MM-DD
app.get('/api/ahead/status', requireAdmin, async (req, res) => {
  if (!redisReady()) return res.status(503).json({ error: 'Redis not connected' });
  const yt = (await sources.status().catch(() => ({ youtube: {} }))).youtube || {};
  res.json({ today: getTodayPacific(), window: AHEAD_DAYS, unitsPerDay: AHEAD_UNITS, youtube: { usedToday: yt.unitsToday, budget: yt.budget },
    state: aheadState, recheck: recheckState, days: await Promise.all([getTodayPacific(), ...aheadDates()].map(dayStatus)) });
});
// POST /api/ahead/recheck[?date=YYYY-MM-DD]   check the coming days' videos now (all of them, or one day)
app.post('/api/ahead/recheck', requireAdmin, async (req, res) => {
  const date = String(req.query.date || '');
  if (date && !AHEAD_DATE.test(date)) return res.status(400).json({ error: 'Give the date as YYYY-MM-DD' });
  if (!redisReady()) return res.status(503).json({ error: 'Redis not connected' });
  if (recheckState.running) return res.status(409).json({ error: 'A recheck is already running', recheck: recheckState });
  recheckAhead(date ? { dates: [date] } : {}).catch(e => sources.note('recheck', e.message));
  res.json({ started: true, dates: date ? [date] : aheadDates(), status: '/api/ahead/status' });
});
app.post('/api/ahead/build', requireAdmin, async (req, res) => {
  const date = String(req.query.date || '');
  if (!AHEAD_DATE.test(date)) return res.status(400).json({ error: 'Give the date as YYYY-MM-DD, e.g. ?date=2027-01-07' });
  const n = daysFromToday(date);
  if (n < 1 || n > 30) return res.status(400).json({ error: 'Only the coming 30 days can be built ahead (today is live)' });
  if (!redisReady()) return res.status(503).json({ error: 'Redis not connected' });
  if (buildInProgress) return res.status(409).json({ error: 'A build is already running', ahead: aheadState, preview: previewState });
  buildInProgress = true;
  aheadState = { running: true, date, phase: 'building', done: 0, started: new Date().toISOString(), requested: true };
  buildDay(date, { force: true, onEach: (k, ev) => Object.assign(aheadState, { done: k, last: ev.pages?.[0]?.title || '' }) })
    .then(n => { aheadState = { running: false, last: date, events: n, finished: new Date().toISOString() }; })
    .catch(e => { aheadState = { running: false, last: date, error: e.message }; })
    .finally(() => { buildInProgress = false; });
  res.json({ started: true, date, see: `/?date=${date}`, status: '/api/ahead/status' });
});

// ─── Preview any day (for testing — nothing live changes) ─────────────
// POST /api/preview/build?day=07-20 builds that day's events and goodies exactly as the 2 AM build would, kept for a
// week under their own name. See it at /?day=07-20; follow progress at /api/preview/status. One build at a time.
let previewState = { running: false };
app.post('/api/preview/build', requireAdmin, async (req, res) => {
  const day = String(req.query.day || '');
  if (!PREVIEW_DAY.test(day)) return res.status(400).json({ error: 'Give the day as MM-DD, e.g. ?day=07-20' });
  if (!redisReady()) return res.status(503).json({ error: 'Redis not connected' });
  if (buildInProgress || previewState.running) return res.status(409).json({ error: 'A build is already running', preview: previewState });
  const [mm, dd] = day.split('-');
  const eventsOnly = !!req.query.events;        // ?events=1: only choose the day's events (a minute or two, no quota)
  buildInProgress = true;
  previewState = { running: true, day, eventsOnly, phase: 'choosing events', done: 0, total: 0, started: new Date().toISOString() };
  const units0 = (await sources.status().catch(() => ({ youtube: {} }))).youtube?.unitsToday || 0;
  previewDay.run({ mm, dd }, async () => {
    try {
      const events = await buildDailyEvents();
      await redis.setEx(`pable:events:${CACHE_VERSION}:preview:${day}`, 7 * 86400, JSON.stringify(events));
      try { await redis.sAdd('pable:previewdays', day); await redis.expire('pable:previewdays', 7 * 86400); } catch (_) {}
      // the day's list changed, so any goodies built for it before no longer line up: clear them
      if (eventsOnly) for (let i = 0; i < 25; i++) await redis.del(`pable:goodies:${CACHE_VERSION}:preview:${day}:${i}`).catch(() => {});
      if (eventsOnly) { Object.assign(previewState, { running: false, phase: 'done', total: events.length, finished: new Date().toISOString(), youtubeUnits: 0 }); return; }
      Object.assign(previewState, { phase: 'building goodies', total: events.length });
      await buildAndCacheAllGoodies(events, `preview:${day}`, { force: true, ttl: 7 * 86400, onEach: (n, ev) => Object.assign(previewState, { done: n, last: ev.pages?.[0]?.title || '' }) });
      const units1 = (await sources.status().catch(() => ({ youtube: {} }))).youtube?.unitsToday || 0;
      Object.assign(previewState, { running: false, phase: 'done', finished: new Date().toISOString(), youtubeUnits: units1 - units0 });
    } catch (e) {
      Object.assign(previewState, { running: false, phase: 'failed', error: e.message });
    } finally { buildInProgress = false; }
  });
  res.json({ started: true, day, see: `/?day=${day}`, status: '/api/preview/status' });
});
app.get('/api/preview/status', async (req, res) => {
  const out = { ...previewState };
  try { const yt = (await sources.status()).youtube || {}; out.youtubeToday = yt.unitsToday; out.youtubeBudget = yt.budget ?? (+process.env.YT_DAILY_BUDGET || null); } catch (_) {}
  res.json(out);
});

// Admin: who else was alive on a date? (reads the people catalog)  e.g. ?year=1776&month=12&day=14
app.get('/api/contemporaries/test', requireAdmin, async (req, res) => {
  try {
    const debug = [], q = req.query;
    const people = await contemporaries.contemporariesFor({ year: +q.year, month: +q.month, day: +q.day, exclude: String(q.exclude || '').split('|').filter(Boolean) }, peopleStore, { max: 8, debug });
    res.json({ count: people.length, debug, people: people.map(p => ({ name: p.name, lived: `${p.born}–${p.died ?? ''}`, age: p.age, desc: p.desc, languages: p.links, image: !!p.img })) });
  } catch (e) { res.status(500).json({ error: e.message }); }
});
// Admin: try ONE birth year end to end with timings (saves only with &save=1)  e.g. ?year=1740
app.get('/api/contemporaries/catalog-test', requireAdmin, async (req, res) => {
  try { res.json(await contemporaries.testYear(+req.query.year, peopleStore, req.query.save === '1')); }
  catch (e) { res.status(500).json({ error: e.message }); }
});
// Admin: start (or resume) the catalog build in the background, e.g. ?from=1400&to=1990
app.get('/api/contemporaries/build', requireAdmin, async (req, res) => {
  const from = parseInt(req.query.from), to = parseInt(req.query.to);
  if (!isFinite(from) || !isFinite(to) || from > to) return res.status(400).json({ error: 'give from and to (birth years), from <= to' });
  res.json(await contemporaries.buildCatalog(peopleStore, from, to));
});
app.get('/api/contemporaries/status', requireAdmin, (req, res) => res.json(contemporaries.getStatus()));

// Admin: what's in the newsreel lists, by channel
app.get('/api/newsreels/status', requireAdmin, async (req, res) => {
  try { res.json(await newsreels.status()); } catch (e) { res.status(500).json({ error: e.message }); }
});
// Admin: newsreels for one event, e.g. ?title=Attack_on_Pearl_Harbor&year=1941&text=...
app.get('/api/newsreels/test', requireAdmin, async (req, res) => {
  try {
    const title = String(req.query.title || '').replace(/_/g, ' ');
    const ev = { year: +req.query.year, text: req.query.text ? String(req.query.text) : title, pages: [{ title }], keyPeople: String(req.query.people || '').split('|').filter(Boolean).map(name => ({ name })) };
    const ctx = sources.contextFor(ev);
    const debug = [];
    const reels = await newsreels.newsreelsFor(ctx, { max: 50, eraConflict: sources.eraConflict, debug });
    res.json({ count: reels.length, looked_for: debug, reels: reels.map(r => `${r.year ?? '?'} · ${r.title} — ${r.channel} [${r.why}]`) });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Admin: the saved video library (data/video-library.json) and the hand-picked lists
app.get('/api/videolibrary/status', requireAdmin, (req, res) => res.json(require('./videolibrary').stats()));

// Admin: Then vs. Now maps — how many are imported, and which a spot and year would get
app.get('/api/historicmaps/status', requireAdmin, async (req, res) => res.json(await historicmaps.status()));
app.get('/api/historicmaps/test', requireAdmin, async (req, res) => {
  try {
    const maps = await historicmaps.historicMapsFor({ lat: req.query.lat, lon: req.query.lon, year: req.query.year }, { max: 12 });
    res.json({ count: maps.length, maps: maps.map(m => `${m.year} · ${m.label} — ${m.provider} (${m.annotation})`) });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Admin: how fast does the Library of Congress answer THIS server?
app.get('/api/newspapers/ping', requireAdmin, async (req, res) => {
  try { res.json(await newspapers.ping()); } catch (e) { res.status(500).json({ error: e.message }); }
});

// Digital Asset Links: lets the Android app (a Trusted Web Activity) show Pable full screen, without a browser bar.
// Set ANDROID_PACKAGE (e.g. com.altruisticapps.pable) and PLAY_SHA256 (the app signing key's SHA-256 fingerprint
// from Play Console → Setup → App signing; several can be separated by commas) in Railway.
app.get('/.well-known/assetlinks.json', (req, res) => {
  const pkg = (process.env.ANDROID_PACKAGE || '').trim();
  const prints = String(process.env.PLAY_SHA256 || '').split(',').map(s => s.trim().toUpperCase()).filter(Boolean);
  res.set('Cache-Control', 'public, max-age=3600');
  res.json(pkg && prints.length ? [{
    relation: ['delegate_permission/common.handle_all_urls'],
    target: { namespace: 'android_app', package_name: pkg, sha256_cert_fingerprints: prints }
  }] : []);
});

app.all('/api/*', (req, res) => res.status(404).json({ error: 'not found' }));

app.get('*', (req, res) => res.sendFile(path.join(__dirname,'public','index.html')));
app.listen(PORT, () => console.log(`Pable v4 on port ${PORT}`));
setTimeout(() => contemporaries.resumeIfNeeded(peopleStore), 5 * 60 * 1000);   // pick up an interrupted catalog build
