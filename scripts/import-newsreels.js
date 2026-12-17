#!/usr/bin/env node
/* Import a channel's video list (CSV of titles and URLs) into Pable's newsreel table.

   node scripts/import-newsreels.js newsreels-clean.csv            (a "channel" column names each row's channel)
   node scripts/import-newsreels.js --channel "British Pathé" pathe.csv
   node scripts/import-newsreels.js --channel "British Movietone" movietone.tsv   (a yt-dlp list: id<TAB>title per line)
   node scripts/import-newsreels.js --channel "AP Archive" ap1.csv ap2.csv

   The database comes from DATABASE_URL, or --db "postgresql://…" (use the Postgres service's
   public URL from Railway when running on your own computer). Safe to run again: videos already
   imported are updated, never doubled. The CSV needs a header row with a title column and a URL
   (or video id) column; any other columns are ignored. */
'use strict';
const fs = require('fs'), path = require('path');
const args = process.argv.slice(2);
const opt = k => { const i = args.indexOf(k); if (i < 0) return null; const v = args[i + 1]; args.splice(i, 2); return v; };
const dbUrl = opt('--db'); const channelArg = opt('--channel');
if (dbUrl) process.env.DATABASE_URL = dbUrl;
const files = args;
if (!files.length || !process.env.DATABASE_URL) {
  console.log('Usage: node scripts/import-newsreels.js --channel "British Pathé" [--db postgresql://…] list.csv [more.csv]');
  process.exit(1);
}
const { db, ensureSchema, yearFromTitle } = require('../newsreels');

// RFC 4180 CSV (quoted fields, doubled quotes, commas and line breaks inside quotes)
function parseCSV(text) {
  const rows = []; let row = [], f = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; continue; }
    if (c === '"') q = true; else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(f); rows.push(row); row = []; f = ''; }
    else f += c;
  }
  if (f || row.length) { row.push(f); rows.push(row); }
  return rows.filter(r => r.some(x => x.trim()));
}
const idFrom = v => { const s = String(v || '').trim(); const m = /(?:v=|youtu\.be\/|shorts\/|embed\/)([\w-]{11})/.exec(s); return m ? m[1] : (/^[\w-]{11}$/.test(s) ? s : null); };

(async () => {
  const p = db();
  await ensureSchema(p);
  for (const file of files) {
    const channel = channelArg || path.basename(file).replace(/\.csv$/i, '').replace(/[_-]+/g, ' ');
    const raw = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
    // A yt-dlp list (.tsv / .txt): one video per line, "id<TAB>title", no header
    const tsv = /\.(tsv|txt)$/i.test(file);
    const rows = tsv ? [['url', 'title'], ...raw.split(/\r?\n/).filter(l => l.includes('\t')).map(l => { const t = l.indexOf('\t'); return [l.slice(0, t).trim(), l.slice(t + 1).trim()]; })]
                     : parseCSV(raw);
    const head = rows.shift().map(h => h.trim().toLowerCase());
    const ti = head.findIndex(h => /^(video ?)?title$|^name$/.test(h));
    const ui = head.findIndex(h => /url|link|video ?id|^id$/.test(h));
    const ci = head.findIndex(h => /^channel/.test(h));
    const yi = head.findIndex(h => /^year$/.test(h));
    const di = head.findIndex(h => /^description$/.test(h));
    if (ti < 0 || ui < 0) { console.error(`${file}: need a title column and a URL/id column (found: ${head.join(', ')})`); continue; }
    let done = 0, skipped = 0;
    for (let i = 0; i < rows.length; i += 2000) {
      const ids = [], chans = [], titles = [], yrs = [], descs = [];
      for (const r of rows.slice(i, i + 2000)) {
        const id = idFrom(r[ui]), t = String(r[ti] || '').trim();
        if (!id || !t || ids.includes(id)) { skipped++; continue; }
        const given = yi >= 0 ? parseInt(r[yi], 10) : NaN;        // the list's own Year column, else the year in the title
        ids.push(id); titles.push(t); chans.push((ci >= 0 && r[ci]?.trim()) || channel);
        yrs.push(given >= 1880 && given <= 2030 ? given : yearFromTitle(t)); descs.push(di >= 0 ? String(r[di] || '').trim().slice(0, 2000) || null : null);
      }
      if (!ids.length) continue;
      // an import only adds: a year or description found earlier is never blanked out
      await p.query(`INSERT INTO newsreel_clips (video_id, channel, title, yr, description)
        SELECT * FROM unnest($1::text[], $2::text[], $3::text[], $4::int[], $5::text[])
        ON CONFLICT (video_id) DO UPDATE SET channel = EXCLUDED.channel, title = EXCLUDED.title,
          yr = COALESCE(EXCLUDED.yr, newsreel_clips.yr), description = COALESCE(EXCLUDED.description, newsreel_clips.description)`, [ids, chans, titles, yrs, descs]);
      done += ids.length;
      process.stdout.write(`\r${channel}: ${done.toLocaleString()} imported`);
    }
    console.log(`\r${channel}: ${done.toLocaleString()} imported, ${skipped} rows skipped (no id or title) — ${file}`);
  }
  const { rows } = await p.query('SELECT channel, count(*)::int n, count(yr)::int dated FROM newsreel_clips GROUP BY channel ORDER BY channel');
  console.table(rows);
  await p.end();
})().catch(e => { console.error(e.message); process.exit(1); });
