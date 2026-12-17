#!/usr/bin/env node
/* Fill in the year and full description for newsreels that came in without them (mostly British Movietone,
   which puts the film's date in the YouTube description, not the title).

   Preview first (saves nothing, shows 15 reels and the year it would pick):
     node scripts/enrich-newsreels.js --db "postgresql://…" --key YOUR_YOUTUBE_KEY
   Then save:
     node scripts/enrich-newsreels.js --db "postgresql://…" --key YOUR_YOUTUBE_KEY --save

   Options: --channel "British Movietone" (default)   --limit 5000 (stop after this many reels)
   Cost: 1 YouTube quota unit per 50 reels (about 400 for 20,000). If the quota runs out it stops cleanly;
   run it again after the reset (midnight Pacific) and it carries on with the reels it hasn't done. */
'use strict';
const args = process.argv.slice(2);
const opt = (k, d = null) => { const i = args.indexOf(k); if (i < 0) return d; const v = args[i + 1]; args.splice(i, 2); return v; };
const flag = k => { const i = args.indexOf(k); if (i < 0) return false; args.splice(i, 1); return true; };
const dbUrl = opt('--db'), key = opt('--key', process.env.YOUTUBE_API_KEY || ''), channel = opt('--channel', 'British Movietone');
const limit = parseInt(opt('--limit', '1000000'), 10), save = flag('--save');
if (dbUrl) process.env.DATABASE_URL = dbUrl;
if (!process.env.DATABASE_URL || !key) { console.log('Usage: node scripts/enrich-newsreels.js --db postgresql://… --key YOUTUBE_KEY [--save] [--channel "British Movietone"]'); process.exit(1); }
const { db, ensureSchema } = require('../newsreels');

const { filmYear } = require('../newsreels');

(async () => {
  const p = db(); await ensureSchema(p);
  const { rows } = await p.query(`SELECT video_id, title, yr FROM newsreel_clips WHERE channel = $1 AND description IS NULL ORDER BY video_id LIMIT $2`, [channel, save ? limit : 50]);
  console.log(`${channel}: ${rows.length.toLocaleString()} reels without a description${save ? '' : ' (preview: first 50)'}`);
  let units = 0, filled = 0, dated = 0, shown = 0;
  for (let i = 0; i < rows.length; i += 50) {
    const batch = rows.slice(i, i + 50);
    const url = `https://www.googleapis.com/youtube/v3/videos?part=snippet&maxResults=50&id=${batch.map(r => r.video_id).join(',')}&key=${encodeURIComponent(key)}`;
    // a dropped connection is retried (up to 5 times, waiting a little longer each time) instead of stopping the run
    let res = null;
    for (let t = 1; t <= 5 && !res; t++) {
      try { res = await fetch(url); }
      catch (e) { if (t === 5) { console.log(`\nCouldn't reach YouTube (${e.message}). ${filled.toLocaleString()} reels saved; run again to carry on.`); break; } await new Promise(r => setTimeout(r, 3000 * t)); }
    }
    if (!res) break;
    units++;
    const j = await res.json().catch(() => ({}));
    if (!res.ok) {
      const reason = j.error?.errors?.[0]?.reason || res.status;
      console.log(`\nYouTube said: ${reason}. Stopped after ${units - 1} units; ${filled.toLocaleString()} reels saved. Run again after the quota resets to continue.`);
      break;
    }
    const got = new Map((j.items || []).map(it => [it.id, it.snippet || {}]));
    const ids = [], descs = [], yrs = [];
    for (const r of batch) {
      const sn = got.get(r.video_id);
      const desc = sn ? String(sn.description || '').trim().slice(0, 2000) : '';   // '' = looked, nothing there (or video gone)
      const posted = sn?.publishedAt ? +sn.publishedAt.slice(0, 4) : null;
      const fy = filmYear(desc, posted);
      if (!save && shown < 15 && sn) {
        shown++;
        console.log(`\n— ${r.title}\n  posted ${posted} · year found: ${fy.year ?? 'none'} (${fy.how})${r.yr ? ` · already had ${r.yr}` : ''}\n  ${desc.replace(/\s+/g, ' ').slice(0, 300)}`);
      }
      ids.push(r.video_id); descs.push(desc); yrs.push(r.yr ? null : fy.year);
      if (!r.yr && fy.year) dated++;
    }
    if (save) {
      await p.query(`UPDATE newsreel_clips c SET description = u.d, yr = COALESCE(c.yr, u.y)
        FROM unnest($1::text[], $2::text[], $3::int[]) AS u(id, d, y) WHERE c.video_id = u.id`, [ids, descs, yrs]);
      filled += ids.length;
      process.stdout.write(`\r${filled.toLocaleString()} reels done · ${dated.toLocaleString()} newly dated · ${units} quota units`);
    }
    if (!save) break;                       // the preview needs only one call
  }
  if (!save) console.log(`\nPreview only: nothing saved (1 quota unit). If the years look right, run again with --save.`);
  else console.log(`\nDone: ${filled.toLocaleString()} reels updated, ${dated.toLocaleString()} newly dated, ${units} quota units.`);
  const { rows: tot } = await p.query('SELECT channel, count(*)::int n, count(yr)::int dated FROM newsreel_clips GROUP BY channel ORDER BY channel');
  console.table(tot);
  await p.end();
})().catch(e => { console.error(e.message); process.exit(1); });
