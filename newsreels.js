/* ═══════════════════════════════════════════════════════════════════════
   PABLE — newsreels.js
   Newsreels shown in cinemas at the time of the event (British Pathé,
   Universal Newsreels, AP Archive / British Movietone, The Newsreel Archive,
   PeriscopeFilm).

   The channels are far too big to search on YouTube event by event (AP alone
   has ~650,000 videos), so their full title lists are imported once into
   Postgres (scripts/import-newsreels.js) with a full-text index. The nightly
   build asks the database for each event between NEWSREEL_FROM and
   NEWSREEL_TO (default 1930–1970): reels must name the event's own place,
   battle or people, and be dated to the event (or undated but naming it
   exactly). Ordered by relevance, up to 50.
   ═══════════════════════════════════════════════════════════════════════ */
'use strict';
let pool = null;
function db() {
  if (pool !== null) return pool;
  const url = process.env.DATABASE_URL || '';
  if (!url) { pool = false; return pool; }
  const { Pool } = require('pg');
  const internal = /\.railway\.internal\b|localhost|127\.0\.0\.1/.test(url);
  pool = new Pool({ connectionString: url, max: 4, ssl: internal ? false : { rejectUnauthorized: false } });
  pool.on('error', e => console.error('[newsreels] db:', e.message));
  return pool;
}
const FROM = () => parseInt(process.env.NEWSREEL_FROM || '1930', 10);
const TO = () => parseInt(process.env.NEWSREEL_TO || '1970', 10);

async function ensureSchema(p = db()) {
  if (!p) return false;
  await p.query(`CREATE TABLE IF NOT EXISTS newsreels (
      video_id TEXT PRIMARY KEY, channel TEXT NOT NULL, title TEXT NOT NULL, yr INT,
      tsv TSVECTOR GENERATED ALWAYS AS (to_tsvector('english', title)) STORED)`);
  await p.query('CREATE INDEX IF NOT EXISTS newsreels_tsv ON newsreels USING GIN (tsv)');
  await p.query('CREATE INDEX IF NOT EXISTS newsreels_yr ON newsreels (yr)');
  return true;
}

// The year a reel was made, from its title: "Pearl Harbour (1941)", "SYND 8-12-41 ...", "1942: ..."
function yearFromTitle(t) {
  const s = String(t || '');
  const y4 = /\b(18[89]\d|19\d\d)\b/.exec(s);
  if (y4) return +y4[1];
  const d = /\b(\d{1,2})[\/.\- ](\d{1,2})[\/.\- ](\d{2})\b/.exec(s);       // AP / Movietone "SYND 15/12/41"
  if (d && +d[1] <= 31 && +d[2] <= 12) return 1900 + +d[3];
  return null;
}

// ctx: sources.contextFor(ev) (specificNames, specificWords, eventNames, peopleNames, broad, year)
async function newsreelsFor(ctx, { max = 50, eraConflict = null, debug = null } = {}) {
  const y = +ctx.year;
  const p = db();
  if (!p || !(y >= FROM() && y <= TO())) return [];
  const strong = [], weak = [];
  for (const n of ctx.specificNames || []) strong.push(n);
  if (!ctx.broad) for (const n of [...(ctx.eventNames || [])]) if (n && n.split(' ').length >= 2) strong.push(n);
  for (const n of ctx.peopleNames || []) if (n && n.split(' ').length >= 2) strong.push(n);
  for (const w of ctx.specificWords || []) if (!/(ian|ish|ese|ean|ic|an)$/.test(w)) weak.push(w);
  if (!ctx.broad) for (const n of ctx.eventNames || []) if (n && n.split(' ').length === 1 && n.length >= 5) weak.push(n);
  for (const pl of ctx.places || []) if (pl && pl.split(' ').length <= 2) weak.push(pl);
  if (!strong.length && !weak.length) return [];
  const params = [y];
  const q = list => list.length ? list.map(t => { params.push(t); return `phraseto_tsquery('english', $${params.length})`; }).join(' || ') : null;
  const sq = q([...new Set(strong)]), wq = q([...new Set(weak)]);
  const parts = [];
  if (sq) parts.push(`(tsv @@ (${sq}) AND (yr IS NULL OR yr BETWEEN $1 - 1 AND $1 + 3))`);
  if (wq) parts.push(`(tsv @@ (${wq}) AND yr BETWEEN $1 - 1 AND $1 + 2)`);
  const sql = `SELECT video_id, channel, title, yr,
      ts_rank(tsv, ${[sq, wq].filter(Boolean).join(' || ')}) AS r,
      ${sq ? `(tsv @@ (${sq}))::int` : '0'} AS strong
    FROM newsreels WHERE ${parts.join(' OR ')}
    ORDER BY strong DESC, (yr IS NOT NULL AND abs(yr - $1) <= 1)::int DESC, r DESC LIMIT ${Math.min(120, max * 2)}`;
  debug?.push({ strong, weak });
  const { rows } = await p.query(sql, params);
  return rows.filter(r => !(eraConflict && eraConflict(r.title, y))).slice(0, max).map(r => ({
    id: r.video_id, title: r.title, channel: r.channel, year: r.yr,
    thumb: `https://i.ytimg.com/vi/${r.video_id}/mqdefault.jpg`, why: r.strong ? 'names the event' : 'place and date'
  }));
}

async function status() {
  const p = db(); if (!p) return { connected: false, note: 'Set DATABASE_URL on the Pable service (a reference to the Postgres service).' };
  await ensureSchema(p);
  const { rows } = await p.query('SELECT channel, count(*)::int AS videos, count(yr)::int AS dated, min(yr) AS first, max(yr) AS last FROM newsreels GROUP BY channel ORDER BY channel');
  return { connected: true, window: `${FROM()}–${TO()}`, channels: rows };
}

module.exports = { db, ensureSchema, newsreelsFor, status, yearFromTitle };
