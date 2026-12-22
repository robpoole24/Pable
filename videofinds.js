// ─── Every video a YouTube search has ever found, kept for next time ────────
// A YouTube search costs 100 quota units; reading a channel's whole list costs about 1 per 50 videos. So each search's
// results are saved here — all of them, not only the ones that made the page — with the search and the event that
// found them. Before searching for a new event, Pable looks here first (and in the channel lists and the CSV library);
// when those already give enough good videos, no search runs at all. The library grows with every search, so related
// events later (the same war, person, disaster) cost nothing.
//
// Also keeps a short log of what happened with YouTube for each event, so an empty Videos section can be explained.
const { db } = require('./newsreels');

let ready = null;
function ensureSchema() {
  if (ready) return ready;
  const p = db();
  if (!p) return (ready = Promise.resolve(false));
  ready = (async () => {
    await p.query(`CREATE TABLE IF NOT EXISTS found_videos (
        video_id TEXT PRIMARY KEY, channel TEXT, title TEXT NOT NULL, description TEXT, thumb TEXT,
        subs BIGINT, views BIGINT, first_found TIMESTAMPTZ DEFAULT now(), last_found TIMESTAMPTZ DEFAULT now(),
        queries TEXT[] DEFAULT '{}', events TEXT[] DEFAULT '{}',
        tsv TSVECTOR GENERATED ALWAYS AS (setweight(to_tsvector('english', title), 'A') || setweight(to_tsvector('english', coalesce(description, '')), 'B')) STORED)`);
    await p.query('CREATE INDEX IF NOT EXISTS found_videos_tsv ON found_videos USING GIN (tsv)');
    return true;
  })().catch(e => { console.error('[videofinds] schema:', e.message); ready = null; return false; });
  return ready;
}

// items: [{ id, title, channel, thumb, desc, subs, views }] from one search
async function remember(items, { query = '', event = '' } = {}) {
  if (!items?.length || !(await ensureSchema())) return 0;
  const p = db();
  let n = 0;
  for (const v of items) {
    if (!v.id || !v.title) continue;
    try {
      await p.query(`INSERT INTO found_videos (video_id, channel, title, description, thumb, subs, views, queries, events)
          VALUES ($1,$2,$3,$4,$5,$6,$7, ARRAY[$8]::text[], ARRAY[$9]::text[])
        ON CONFLICT (video_id) DO UPDATE SET last_found = now(), subs = COALESCE(EXCLUDED.subs, found_videos.subs),
          views = COALESCE(EXCLUDED.views, found_videos.views),
          queries = CASE WHEN $8 = ANY(found_videos.queries) THEN found_videos.queries ELSE found_videos.queries || $8 END,
          events  = CASE WHEN $9 = '' OR $9 = ANY(found_videos.events) THEN found_videos.events ELSE found_videos.events || $9 END`,
        [v.id, v.channel || null, v.title, (v.desc || '').slice(0, 1000), v.thumb || null, v.subs ?? null, v.views ?? null, query.slice(0, 300), event.slice(0, 200)]);
      n++;
    } catch (e) { console.error('[videofinds] save:', e.message); }
  }
  return n;
}

// Saved videos whose title or description has one of these names as a phrase → same shape as a search result
async function lookup(names, { limit = 60 } = {}) {
  const phrases = [...new Set((names || []).map(n => String(n || '').replace(/["()|:]/g, ' ').trim()).filter(n => n.length >= 4))].slice(0, 6);
  if (!phrases.length || !(await ensureSchema())) return [];
  const q = phrases.map(n => `"${n}"`).join(' OR ');
  try {
    const r = await db().query(`SELECT video_id, channel, title, description, thumb, subs, views
        FROM found_videos WHERE tsv @@ websearch_to_tsquery('english', $1)
        ORDER BY ts_rank(tsv, websearch_to_tsquery('english', $1)) DESC, views DESC NULLS LAST LIMIT $2`, [q, limit]);
    return r.rows.map(x => ({ id: x.video_id, title: x.title, channel: x.channel, thumb: x.thumb, desc: x.description || '', subs: x.subs == null ? null : +x.subs, views: x.views == null ? null : +x.views }));
  } catch (e) { console.error('[videofinds] lookup:', e.message); return []; }
}

async function stats() {
  if (!(await ensureSchema())) return { saved: 0, note: 'no DATABASE_URL' };
  const r = await db().query(`SELECT count(*)::int AS saved, count(DISTINCT channel)::int AS channels,
      max(last_found) AS newest, (SELECT count(*)::int FROM (SELECT DISTINCT unnest(queries) FROM found_videos) q) AS searches FROM found_videos`);
  return r.rows[0];
}

// ── The per-event log (kept in Redis for a few days) ─────────────────────
let store = null;
const setStore = s => { store = s; };
const logKey = d => `pable:ytlog:${d}`;
async function log(day, entry) {
  if (!store) return;
  try { await store.rPush(logKey(day), JSON.stringify({ at: new Date().toISOString(), ...entry })); await store.expire(logKey(day), 5 * 86400); } catch (_) {}
}
async function readLog(day) {
  if (!store) return [];
  try { return (await store.lRange(logKey(day), 0, -1)).map(s => JSON.parse(s)); } catch (_) { return []; }
}

module.exports = { ensureSchema, remember, lookup, stats, setStore, log, readLog };
