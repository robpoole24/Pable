/* ═══════════════════════════════════════════════════════════════════════
   PABLE — newsreels.js
   Newsreels shown in cinemas at the time of the event (British Pathé,
   Universal Newsreels, AP Archive / British Movietone, The Newsreel Archive,
   PeriscopeFilm).

   The channels are far too big to search on YouTube event by event (AP alone
   has ~650,000 videos), so their full title lists are imported once into
   Postgres (scripts/import-newsreels.js) with a full-text index. The nightly
   build asks the database for each event between NEWSREEL_FROM and
   NEWSREEL_TO (default 1910–1985): reels must name the event's own place,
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
// Pathé's reels start in the 1910s and Movietone ran to 1979, so events from 1910 to 1985 can have a Newsreels row.
// (A reel still has to be dated to the event — see the year rules in newsreelsFor — so the window only says when to look.)
const FROM = () => parseInt(process.env.NEWSREEL_FROM || '1910', 10);
const TO = () => parseInt(process.env.NEWSREEL_TO || '1985', 10);

// Titles and descriptions both count (Universal Newsreels lists every story of a reel in its description),
// titles more. Undated rows only ever match by naming the event exactly.
async function ensureSchema(p = db()) {
  if (!p) return false;
  await p.query(`CREATE TABLE IF NOT EXISTS newsreel_clips (
      video_id TEXT PRIMARY KEY, channel TEXT NOT NULL, title TEXT NOT NULL, description TEXT, yr INT,
      tsv TSVECTOR GENERATED ALWAYS AS (setweight(to_tsvector('english', title), 'A') || setweight(to_tsvector('english', coalesce(description, '')), 'B')) STORED)`);
  await p.query('CREATE INDEX IF NOT EXISTS newsreel_clips_tsv ON newsreel_clips USING GIN (tsv)');
  await p.query('CREATE INDEX IF NOT EXISTS newsreel_clips_yr ON newsreel_clips (yr)');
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

// British and American spellings, so "Pearl Harbor" also finds Pathé's "Pearl Harbour"
const SPELLINGS = [[/harbor/gi, 'harbour'], [/harbour/gi, 'harbor'], [/defense/gi, 'defence'], [/defence/gi, 'defense'], [/center/gi, 'centre'], [/centre/gi, 'center'], [/honor/gi, 'honour'], [/honour/gi, 'honor']];
const GENERIC = new Set(['mount', 'sea', 'river', 'lake', 'bay', 'island', 'islands', 'port', 'cape', 'fort', 'north', 'south', 'east', 'west', 'saint', 'new', 'great', 'little', 'upper', 'lower', 'horse', 'ridge', 'hill', 'valley', 'point', 'beach', 'city', 'royal']);
const variants = n => [...new Set([n, ...SPELLINGS.filter(([re]) => { re.lastIndex = 0; return re.test(n); }).map(([re, to]) => n.replace(re, to))])];
// "Attack on Pearl Harbor" → "Pearl Harbor"; "Battle of the Bulge" stays whole (the core alone, "the Bulge", is too vague)
const core = n => { const m = /^(?:the\s+)?(?:attack|raid|bombing|invasion|landings?|siege|sinking|liberation|fall|capture|evacuation|launch)\s+(?:on|of|at)\s+(?:the\s+)?(.+)$/i.exec(n); return m && m[1].split(' ').length >= 2 ? m[1] : null; };

// ctx: sources.contextFor(ev) (specificNames, specificWords, eventNames, peopleNames, broad, year)
// Pathé often uploads one reel many times under the same name: keep one of each title
const sameTitle = t => String(t || '').toLowerCase().replace(/\(\d{4}(-\d{4})?\)|\|\s*british path[eé]|selected originals\s*-\s*|\s*-\s*colour|\s*-\s*no sound|aka\b.*$/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

/* A later event about someone the newsreels filmed ("Elizabeth II becomes the oldest British monarch", 2007):
   their reels from the archive, from their own lifetime — the coronation, the tours, the weddings. */
async function archiveReels(ctx, { max = 50, debug = null } = {}) {
  const p = db(); if (!p) return [];
  const main = (ctx.eventNames || [])[0] || '';
  const people = (ctx.people || []).filter(x => x.name && x.name.split(' ').length >= 2 && (x.born == null || x.born < TO()) && (x.died == null || x.died > FROM())).slice(0, 2);
  if (!people.length) return [];
  const out = [], seen = new Set();
  for (const person of people) {
    // the person's other names too, when the event is about them ("Queen Elizabeth II" for Elizabeth II)
    const names = [...new Set([person.name, ...(norm(main) === norm(person.name) ? (ctx.eventNames || []).slice(1) : [])]
      .map(n => String(n).replace(/\s*\([^)]*\)$/, '').trim()).filter(n => n.split(' ').length >= 2))];
    // "Elizabeth II" was "Princess Elizabeth" before her reign ("Queen Elizabeth" is left out: before 1952 that was her mother)
    const regnal = /^([A-Z][a-z]+) (I|II|III|IV|V|VI|VII|VIII|IX|X)$/.exec(person.name);
    if (regnal) names.push(`Princess ${regnal[1]}`, `Prince ${regnal[1]}`);
    const params = [Math.max(FROM(), person.born || FROM()), Math.min(TO(), person.died || TO())];
    const tq = names.map(n => { params.push(n); return `plainto_tsquery('english', $${params.length})`; }).join(' || ');
    const { rows } = await p.query(`SELECT video_id, channel, title, yr, ts_rank(tsv, ${tq}) r FROM newsreel_clips
      WHERE tsv @@ (${tq}) AND yr BETWEEN $1 AND $2 ORDER BY r DESC, yr LIMIT 300`, params);
    debug?.push({ archive: person.name, names, found: rows.length });
    for (const r of rows) {
      const k = sameTitle(r.title); if (!k || seen.has(k)) continue; seen.add(k);
      out.push({ id: r.video_id, title: r.title, channel: r.channel, year: r.yr, thumb: `https://i.ytimg.com/vi/${r.video_id}/mqdefault.jpg`,
        why: 'from the archive', archive: true, about: person.name });
      if (out.length >= max) return out;
    }
  }
  return out;
}
const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

async function newsreelsFor(ctx, { max = 50, eraConflict = null, debug = null } = {}) {
  const y = +ctx.year;
  const p = db();
  if (!p) return [];
  if (y > TO()) return archiveReels(ctx, { max, debug });
  if (!(y >= FROM() && y <= TO())) return [];
  const names = [], people = [], places = [], rites = [];
  // a full name must have all its words, in any order ("Queen Elizabeth II Coronation" for "Coronation of Elizabeth II");
  // its short form ("Pearl Harbor") must appear as a phrase
  const addName = n => { if (!n || n.split(' ').length < 2) return; for (const v of variants(n)) names.push('all:' + v); const c = core(n); if (c) names.push(...variants(c)); };
  for (const n of ctx.specificNames || []) addName(n);
  if (!ctx.broad) for (const n of ctx.eventNames || []) addName(n);
  for (const n of ctx.peopleNames || []) if (n && n.split(' ').length >= 2) people.push(n);
  const singles = [...(ctx.specificWords || []).filter(w => !/(ian|ish|ese|ean|ic|an)$/.test(w)),
    ...(!ctx.broad ? (ctx.eventNames || []).filter(n => n && n.split(' ').length === 1 && n.length >= 5) : []),
    ...(ctx.places || []).filter(pl => pl && pl.split(' ').length <= 2)];
  // a single word only counts if it is rare across all the reels ("Guadalcanal", not "horse" or "mount")
  for (const w of [...new Set(singles.map(x => String(x).toLowerCase()))].filter(w => !GENERIC.has(w))) {
    try { const { rows } = await p.query("SELECT count(*)::int n FROM newsreel_clips WHERE tsv @@ phraseto_tsquery('english', $1)", [w]); if (rows[0].n > 0 && rows[0].n <= 400) places.push(w); } catch (_) {}
  }
  // a ceremony ("Coronation of Elizabeth II"): reels named just "Coronation Day" count when they're from that year
  for (const n of [...(ctx.specificNames || []), ...(!ctx.broad ? ctx.eventNames || [] : [])]) {
    const m = /^(coronation|funeral|wedding|investiture|inauguration|jubilee)\b/i.exec(String(n || '').trim());
    if (m) rites.push(m[1].toLowerCase());
  }
  if (!names.length && !people.length && !places.length && !rites.length) return [];
  const params = [y];
  const q = list => { list = [...new Set(list)]; return list.length ? list.map(t => { const all = t.startsWith('all:'); params.push(all ? t.slice(4) : t); return `${all ? 'plainto_tsquery' : 'phraseto_tsquery'}('english', $${params.length})`; }).join(' || ') : null; };
  const nq = q(names), pq = q(people), wq = q(places), rq = q(rites);
  const parts = [];
  if (nq) parts.push(`(tsv @@ (${nq}) AND (yr IS NULL OR yr BETWEEN $1 - 1 AND $1 + 3))`);
  if (pq) parts.push(`(tsv @@ (${pq}) AND yr BETWEEN $1 - 1 AND $1 + 2)`);
  if (wq) parts.push(`(tsv @@ (${wq}) AND yr BETWEEN $1 - 1 AND $1 + 1)`);
  if (rq) parts.push(`(tsv @@ (${rq}) AND yr BETWEEN $1 - 1 AND $1 + 1)`);
  // 3 = names the event, 2 = names one of its people, 1 = its place and date
  const tier = `CASE ${nq ? `WHEN tsv @@ (${nq}) THEN 3 ` : ''}${rq ? `WHEN tsv @@ (${rq}) AND yr BETWEEN $1 - 1 AND $1 + 1 THEN 3 ` : ''}${pq ? `WHEN tsv @@ (${pq}) THEN 2 ` : ''}ELSE 1 END`;
  const sql = `SELECT video_id, channel, title, yr, ${tier} AS tier, ts_rank(tsv, ${[nq, rq, pq, wq].filter(Boolean).join(' || ')}) AS r
    FROM newsreel_clips WHERE ${parts.join(' OR ')}
    ORDER BY tier DESC, (yr IS NOT NULL AND abs(yr - $1) <= 1)::int DESC, r DESC LIMIT 400`;
  debug?.push({ names: [...new Set(names)], people: [...new Set(people)], places, rites });
  const { rows } = await p.query(sql, params);
  const seen = new Set();
  return rows.filter(r => !(eraConflict && eraConflict(r.title, y)))
    .filter(r => { const k = sameTitle(r.title); if (!k || seen.has(k)) return false; seen.add(k); return true; })
    .slice(0, max).map(r => ({
    id: r.video_id, title: r.title, channel: r.channel, year: r.yr,
    thumb: `https://i.ytimg.com/vi/${r.video_id}/mqdefault.jpg`, why: ['', 'place and date', 'names its people', 'names the event'][r.tier]
  }));
}

// ── The film's year from a YouTube description (used by the import scripts) ──
const FIRST = 1895, LAST = 1986;          // newsreel years (British Movietone News ran 1929–1979; a little room either side)
// The film's year from a description. Full dates ("21/07/1935", "21.07.35", "21 July 1935") win over bare years;
// any year from the YouTube era (when it was posted) is ignored.
const MONTHS = 'jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?';
function filmYear(text, postedYear) {
  const t = String(text || '');
  const ok = y => y >= FIRST && y <= LAST && y !== postedYear;
  const full = [];
  for (const m of t.matchAll(/\b(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{4}|\d{2})\b/g)) {
    let y = +m[3]; if (m[3].length === 2) y += 1900;
    if (+m[1] <= 31 && +m[2] <= 12 && ok(y)) full.push(y);
  }
  for (const m of t.matchAll(new RegExp(`\\b\\d{1,2}(?:st|nd|rd|th)?\\s+(?:${MONTHS})\\.?,?\\s+(\\d{4})\\b`, 'gi'))) if (ok(+m[1])) full.push(+m[1]);
  for (const m of t.matchAll(new RegExp(`\\b(?:${MONTHS})\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?,?\\s+(\\d{4})\\b`, 'gi'))) if (ok(+m[1])) full.push(+m[1]);
  if (full.length) return { year: full[0], how: 'date' };
  const bare = [...t.matchAll(/\b(1[89]\d\d)\b/g)].map(m => +m[1]).filter(ok);
  if (!bare.length) return { year: null, how: 'none' };
  const counts = {}; bare.forEach(y => counts[y] = (counts[y] || 0) + 1);
  const best = Object.entries(counts).sort((a, b) => b[1] - a[1] || a[0] - b[0])[0];
  return { year: +best[0], how: 'year' };
}


async function status() {
  const p = db(); if (!p) return { connected: false, note: 'Set DATABASE_URL on the Pable service (a reference to the Postgres service).' };
  await ensureSchema(p);
  const { rows } = await p.query('SELECT channel, count(*)::int AS videos, count(yr)::int AS dated, min(yr) AS first, max(yr) AS last FROM newsreel_clips GROUP BY channel ORDER BY channel');
  return { connected: true, window: `${FROM()}–${TO()}`, channels: rows };
}

module.exports = { db, ensureSchema, newsreelsFor, archiveReels, status, yearFromTitle, filmYear };
