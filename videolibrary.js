/* ═══════════════════════════════════════════════════════════════════════
   PABLE — videolibrary.js
   The saved video library (data/video-library.json, built from Rob's CSV
   lists by scripts/build-video-library.js) and the hand-picked lists
   (curated-videos.js).

   The library is checked on every build before YouTube: its videos are
   added to the channel catalogues the matching reads, so a known video is
   always found — even when the weekly channel refresh misses it, or the
   YouTube quota has run out. The weekly refresh still adds anything new.
   ═══════════════════════════════════════════════════════════════════════ */
'use strict';
const fs = require('fs'), path = require('path');
const curated = require('./curated-videos');

let _lib = null;
function library() {
  if (_lib) return _lib;
  try { _lib = JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'video-library.json'), 'utf8')); }
  catch (_) { _lib = { videos: [] }; }
  _lib.byId = new Map(_lib.videos.map(v => [v.id, v]));
  return _lib;
}

const key = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
const FOOD = /tasting history|townsends|english heritage|victorian way|taste of history|1940s cooking|history in a glass|handed down kitchen|weird history food/i;
const COMMENTARY = /history buffs|reel history|drunk history/i;
const thumb = id => `https://i.ytimg.com/vi/${id}/mqdefault.jpg`;
const asCatalogVideo = v => ({ id: v.id, t: v.t, th: thumb(v.id), d: v.d || '' });

/* Add the library's videos to the catalogues read from YouTube: into the matching channel's catalogue
   (by name), or as a catalogue of its own for a channel YouTube hasn't been read for yet. */
function mergeInto(catalogs) {
  const lib = library();
  if (!lib.videos.length) return catalogs;
  const byChannel = new Map();
  for (const v of lib.videos) { const k = key(v.ch); if (!byChannel.has(k)) byChannel.set(k, { name: v.ch, videos: [] }); byChannel.get(k).videos.push(v); }
  for (const [k, group] of byChannel) {
    const cat = catalogs.find(c => key(c.title) === k || key(c.label) === k || key(c.handle).replace(/^v/, '') === k);
    if (cat) {
      const have = new Map((cat.videos || []).map(v => [v.id, v]));
      for (const v of group.videos) {
        const cur = have.get(v.id);
        if (!cur) { cat.videos.push(asCatalogVideo(v)); continue; }
        if ((v.d || '').length > (cur.d || '').length) cur.d = v.d;      // the library's longer description helps matching
      }
    } else {
      catalogs.push({ handle: `library:${k}`, title: group.name, label: group.name, subs: null, fromLibrary: true,
        kind: FOOD.test(group.name) ? 'food' : COMMENTARY.test(group.name) ? 'commentary' : 'history',
        videos: group.videos.map(asCatalogVideo) });
    }
  }
  return catalogs;
}

/* The hand-picked lists that fit this event: { cooking, fun, videos } as slider items */
function curatedFor(ctx) {
  const lib = library();
  const hay = [...(ctx.wars || []), ...(ctx.eventNames || []), ctx.text || ''].join(' | ');
  const out = { cooking: [], fun: [], videos: [], topics: [] };
  for (const c of curated) {
    if (!(ctx.year >= c.from && ctx.year <= c.to) || !c.match.test(hay)) continue;
    out.topics.push(c.topic);
    for (const slot of ['cooking', 'fun', 'videos']) for (const id of c[slot] || []) {
      if (out[slot].some(x => x.id === id)) continue;
      const v = lib.byId.get(id);
      out[slot].push({ id, title: v ? v.t : '', channel: v ? v.ch : '', thumb: thumb(id), why: 'curated', rank: 30, curated: c.topic });
    }
  }
  return out;
}

const stats = () => { const lib = library(); const per = {}; for (const v of lib.videos) per[v.ch] = (per[v.ch] || 0) + 1; return { built: lib.built || null, videos: lib.videos.length, channels: per, curatedTopics: curated.map(c => c.topic) }; };

module.exports = { library, mergeInto, curatedFor, stats };
