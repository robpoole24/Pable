/* ═══════════════════════════════════════════════════════════════════════
   PABLE — recheck.js
   The night-before backup. A day built ahead is checked again each evening
   until it goes live: any video YouTube has taken down, made private or no
   longer lets us embed is replaced like for like.

   A video is replaced from the event's reserve (the next-best matches kept
   when it was built), at the same level first — a video about the event
   itself by another about the event itself — then by a more specific one.
   A wider one (only the war, only a person) comes in only to keep the event
   at its target number of videos. When the reserve runs out, the server
   matches the event again (searches are cached) and the same rules apply.
   ═══════════════════════════════════════════════════════════════════════ */
'use strict';

const lv = v => v.level || 4;
const brief = v => ({ id: v.id, title: v.title || '', level: lv(v) });

/* goodies + availability (Map id → { ok, why }) → { goodies, report }
   report: { removed: [{ id, title, level, why }], replaced: [{ out, in }], short } — short is how many removed videos
   could not be replaced while the event is below its target */
function replaceDead(g, avail, { target = 12 } = {}) {
  const dead = v => !!v && avail.has(v.id) && avail.get(v.id).ok === false;
  const shown = g.youtubeVideos || [];
  const reserve = (g.youtubeReserve || []).filter(v => !dead(v) && !shown.some(x => x.id === v.id))
    .sort((a, b) => lv(a) - lv(b) || (b.rank || 0) - (a.rank || 0));
  const removed = [], replaced = [];
  let short = 0;
  const out = [];
  const stillThere = shown.filter(v => !dead(v)).length;
  const liveCount = () => stillThere + replaced.length;       // what the event will show
  for (const v of shown) {
    if (!dead(v)) { out.push(v); continue; }
    removed.push({ ...brief(v), why: avail.get(v.id).why || 'unavailable' });
    // like for like: the same level, else a more specific one; a wider one only to stay at the target
    let i = reserve.findIndex(x => lv(x) <= lv(v));
    if (i < 0 && liveCount() < target) i = reserve.length ? 0 : -1;
    if (i >= 0) { const r = reserve.splice(i, 1)[0]; out.push({ ...r, replaces: v.id }); replaced.push({ out: brief(v), in: brief(r) }); }
    else if (liveCount() < target) short++;
  }
  const keep = list => Array.isArray(list) ? list.filter(v => !dead(v)) : list;
  const goodies = { ...g, youtubeVideos: out, youtubeReserve: reserve, funVideos: keep(g.funVideos), periodVideos: keep(g.periodVideos) };
  if (g.music && Array.isArray(g.music.videos)) goodies.music = { ...g.music, videos: keep(g.music.videos) };
  return { goodies, report: { removed, replaced, short } };
}

/* After the reserve: add freshly matched videos (already checked available) to bring the event back to its target,
   narrowest level first. → { goodies, added } */
function topUp(g, fresh, { target = 12 } = {}) {
  const have = new Set([...(g.youtubeVideos || []), ...(g.funVideos || [])].map(v => v.id));
  const cand = (fresh || []).filter(v => !have.has(v.id)).sort((a, b) => lv(a) - lv(b) || (b.rank || 0) - (a.rank || 0));
  const videos = (g.youtubeVideos || []).slice();
  const added = [];
  for (const v of cand) {
    if (videos.length >= target) break;
    videos.push(v); added.push(brief(v));
  }
  videos.sort((a, b) => lv(a) - lv(b) || (b.rank || 0) - (a.rank || 0));
  return { goodies: { ...g, youtubeVideos: videos }, added };
}

// every video id the goodies show or hold in reserve
const videoIds = g => [...(g.youtubeVideos || []), ...(g.youtubeReserve || []), ...(g.funVideos || []), ...(g.periodVideos || []),
  ...((g.music && g.music.videos) || [])].map(v => v && v.id).filter(Boolean);

module.exports = { replaceDead, topUp, videoIds };
