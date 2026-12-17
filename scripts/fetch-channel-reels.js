#!/usr/bin/env node
/* Find a channel's videos that the newsreel list doesn't have yet, by reading ALL of the channel's playlists.

   Why playlists: YouTube only ever lists a channel's newest 20,000 uploads, so a channel like British Movietone
   (50,000+ reels) can't be read through its uploads. Archive channels file their reels into playlists by decade
   and subject, and every playlist can be read in full.

   Preview first (saves nothing; shows the playlists and how many new reels it would add):
     node scripts/fetch-channel-reels.js --db "postgresql://…" --key YOUR_YOUTUBE_KEY --handle @britishmovietone --channel "British Movietone"
   Then save:
     … the same, with --save

   Cost: 1 quota unit per 50 playlists, plus 1 per 50 videos read (≈1,000–2,000 units for a big archive).
   If the quota runs out it stops cleanly; run it again after the reset and it skips what it already saved.
   Options: --skip-uploads (playlists only) · --csv new-reels.csv (also write what it found to a file) */
'use strict';
const fs = require('fs');
const args = process.argv.slice(2);
const opt = (k, d = null) => { const i = args.indexOf(k); if (i < 0) return d; const v = args[i + 1]; args.splice(i, 2); return v; };
const flag = k => { const i = args.indexOf(k); if (i < 0) return false; args.splice(i, 1); return true; };
const dbUrl = opt('--db'), key = opt('--key', process.env.YOUTUBE_API_KEY || ''), handle = opt('--handle'), channel = opt('--channel');
const csvOut = opt('--csv'), save = flag('--save'), skipUploads = flag('--skip-uploads');
if (dbUrl) process.env.DATABASE_URL = dbUrl;
if (!process.env.DATABASE_URL || !key || !handle || !channel) {
  console.log('Usage: node scripts/fetch-channel-reels.js --db postgresql://… --key YOUTUBE_KEY --handle @britishmovietone --channel "British Movietone" [--save] [--csv file.csv]');
  process.exit(1);
}
const { db, ensureSchema, filmYear, yearFromTitle } = require('../newsreels');

let units = 0;
class Quota extends Error {}
async function yt(path, params) {
  const url = `https://www.googleapis.com/youtube/v3/${path}?${new URLSearchParams({ ...params, key })}`;
  for (let t = 1; t <= 5; t++) {
    let res;
    try { res = await fetch(url); } catch (e) { if (t === 5) throw e; await new Promise(r => setTimeout(r, 3000 * t)); continue; }
    units++;
    const j = await res.json().catch(() => ({}));
    if (res.ok) return j;
    const reason = j.error?.errors?.[0]?.reason || String(res.status);
    if (/quota|dailyLimit|rateLimit/i.test(reason)) throw new Quota(reason);
    if (res.status >= 500 && t < 5) { await new Promise(r => setTimeout(r, 3000 * t)); continue; }
    if (res.status === 404) return { items: [] };                 // a playlist that was deleted or made private
    throw new Error(`${path}: ${reason}`);
  }
}
const csvCell = v => { const s = String(v ?? ''); return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };

(async () => {
  const p = db(); await ensureSchema(p);
  const have = new Set((await p.query('SELECT video_id FROM newsreel_clips')).rows.map(r => r.video_id));
  console.log(`The list already has ${have.size.toLocaleString()} reels (all channels).`);
  const found = new Map();                                       // video id → row
  let pending = [];
  const flush = async () => {
    if (!save || !pending.length) { pending = []; return; }
    const b = pending; pending = [];
    await p.query(`INSERT INTO newsreel_clips (video_id, channel, title, yr, description)
      SELECT * FROM unnest($1::text[], $2::text[], $3::text[], $4::int[], $5::text[]) ON CONFLICT (video_id) DO NOTHING`,
      [b.map(r => r.id), b.map(() => channel), b.map(r => r.title), b.map(r => r.yr), b.map(r => r.desc)]);
  };
  const take = items => {
    for (const it of items || []) {
      const sn = it.snippet || {}, id = sn.resourceId?.videoId;
      if (!id || have.has(id) || found.has(id) || /^(private|deleted) video$/i.test(sn.title || '')) continue;
      if (/^(LIVE|WATCH|FILE)\s*:/i.test(sn.title || '')) continue;   // today's news clips, not archive reels
      const desc = String(sn.description || '').trim().slice(0, 2000);
      const posted = sn.videoPublishedAt ? +sn.videoPublishedAt.slice(0, 4) : (sn.publishedAt ? +sn.publishedAt.slice(0, 4) : null);
      const fy = filmYear(desc, posted).year || yearFromTitle(sn.title);
      const row = { id, title: String(sn.title || '').trim(), yr: fy && fy >= 1895 && fy <= 1986 ? fy : null, desc: desc || null };
      found.set(id, row); pending.push(row);
    }
  };
  async function readPlaylist(pid, label) {
    let page = '', before = found.size;
    do {
      const d = await yt('playlistItems', { part: 'snippet', playlistId: pid, maxResults: 50, ...(page ? { pageToken: page } : {}) });
      take(d.items);
      if (pending.length >= 500) await flush();
      page = d.nextPageToken || '';
    } while (page);
    await flush();
    return found.size - before;
  }
  try {
    const ch = await yt('channels', { part: 'snippet,contentDetails,statistics', forHandle: handle });
    const c = ch.items?.[0];
    if (!c) { console.log(`No channel found for ${handle}. Check the @handle on the channel's YouTube page.`); process.exit(1); }
    console.log(`${c.snippet.title}: ${(+c.statistics.videoCount).toLocaleString()} videos on the channel.`);
    // every playlist the channel has made
    const lists = []; let page = '';
    do {
      const d = await yt('playlists', { part: 'snippet,contentDetails', channelId: c.id, maxResults: 50, ...(page ? { pageToken: page } : {}) });
      for (const it of d.items || []) lists.push({ id: it.id, title: it.snippet?.title, n: it.contentDetails?.itemCount || 0 });
      page = d.nextPageToken || '';
    } while (page);
    console.log(`${lists.length} playlists holding ${lists.reduce((a, l) => a + l.n, 0).toLocaleString()} entries (videos can sit in more than one).`);
    if (!save) {
      console.log('\nPreview: reading the 3 biggest playlists to see how many reels are new…');
      for (const l of [...lists].sort((a, b) => b.n - a.n).slice(0, 3)) console.log(`  ${l.title} (${l.n.toLocaleString()}): ${(await readPlaylist(l.id, l.title)).toLocaleString()} new`);
      const sample = [...found.values()].slice(0, 8);
      for (const r of sample) console.log(`  · ${r.yr ?? '????'} ${r.title.slice(0, 90)}`);
      console.log(`\n${found.size.toLocaleString()} new reels in just those 3 playlists. Nothing saved (${units} quota units). Run again with --save to read every playlist and add them.`);
    } else {
      if (!skipUploads) { const n = await readPlaylist(c.contentDetails.relatedPlaylists.uploads, 'uploads'); console.log(`uploads (newest 20,000): ${n.toLocaleString()} new`); }
      let i = 0;
      for (const l of lists) {
        i++;
        const n = await readPlaylist(l.id, l.title);
        process.stdout.write(`\r${i}/${lists.length} playlists · ${found.size.toLocaleString()} new reels saved · ${units} quota units   `);
      }
      console.log(`\nDone: ${found.size.toLocaleString()} new reels added for ${channel}, ${[...found.values()].filter(r => r.yr).length.toLocaleString()} of them dated. ${units} quota units.`);
    }
  } catch (e) {
    await flush().catch(() => {});
    if (e instanceof Quota) console.log(`\nYouTube quota used up (${e.message}). ${found.size.toLocaleString()} new reels ${save ? 'saved' : 'found'}; run again after the reset to carry on.`);
    else console.log(`\nStopped: ${e.message}. ${found.size.toLocaleString()} new reels ${save ? 'saved' : 'found'}; run again to carry on.`);
  }
  if (csvOut) {
    fs.writeFileSync(csvOut, 'channel,year,title,description,url\n' + [...found.values()].map(r => [channel, r.yr ?? '', r.title, r.desc ?? '', `https://www.youtube.com/watch?v=${r.id}`].map(csvCell).join(',')).join('\n'));
    console.log(`Also written to ${csvOut}`);
  }
  const { rows } = await p.query('SELECT channel, count(*)::int n, count(yr)::int dated FROM newsreel_clips GROUP BY channel ORDER BY channel');
  console.table(rows);
  await p.end();
})().catch(e => { console.error(e.message); process.exit(1); });
