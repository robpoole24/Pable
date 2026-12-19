#!/usr/bin/env node
/* Build Pable's saved video library from your CSV lists of known videos.

   node scripts/build-video-library.js this_date_in_history_videos.csv [more.csv …]

   Each CSV needs a header row with at least: channel, title, url (or video id). Optional columns
   (used when present): description, era, historical_dates, published_at, is_compilation.
   Writes data/video-library.json, which Pable reads on every build before it asks YouTube — so a
   video in your lists is always found, even when the weekly channel refresh misses it or the
   YouTube quota runs out. Run it again with an updated CSV and commit the new JSON. Videos already
   in the library from earlier runs are kept (a newer row for the same video replaces it). */
'use strict';
const fs = require('fs'), path = require('path');
const files = process.argv.slice(2);
if (!files.length) { console.log('Usage: node scripts/build-video-library.js list.csv [more.csv]'); process.exit(1); }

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
// the video id: the last 11 characters of a YouTube link (handles "https://youtube.comXXXXXXXXXXX" too)
const idFrom = v => { const s = String(v || '').trim(); const m = /(?:v=|youtu\.be\/|shorts\/|embed\/)([\w-]{11})/.exec(s) || /([\w-]{11})$/.exec(s); return m ? m[1] : null; };
const COMMENTARY = /history buffs|reel history|drunk history/i;

const out = path.join(__dirname, '..', 'data', 'video-library.json');
const lib = new Map();
try { for (const v of JSON.parse(fs.readFileSync(out, 'utf8')).videos || []) lib.set(v.id, v); } catch (_) {}
const before = lib.size;
for (const file of files) {
  const rows = parseCSV(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  const head = rows.shift().map(h => h.trim().toLowerCase());
  const col = re => head.findIndex(h => re.test(h));
  const ci = col(/^channel/), ti = col(/^(video ?)?title$/), ui = col(/url|link|video ?id|^id$/), di = col(/^description$/),
    ei = col(/^era/), hi = col(/historical_?dates?/), pi = col(/published/), xi = col(/compilation/);
  if (ci < 0 || ti < 0 || ui < 0) { console.error(`${file}: needs channel, title and url columns (found: ${head.join(', ')})`); continue; }
  let n = 0;
  for (const r of rows) {
    const id = idFrom(r[ui]); const t = (r[ti] || '').trim(); const ch = (r[ci] || '').trim();
    if (!id || !t || !ch) continue;
    const d = (di >= 0 ? r[di] || '' : '').replace(/\s+/g, ' ').trim();
    lib.set(id, {
      id, ch, t,
      d: d.slice(0, COMMENTARY.test(ch) ? 1500 : 500),
      era: ei >= 0 ? (r[ei] || '').split(';').map(x => x.trim()).filter(x => x && !/^general/i.test(x)) : [],
      dates: hi >= 0 ? (r[hi] || '').trim() : '',
      at: pi >= 0 ? (r[pi] || '').slice(0, 10) : '',
      comp: xi >= 0 && /^y/i.test(r[xi] || ''),
    });
    n++;
  }
  console.log(`${file}: ${n} videos`);
}
const videos = [...lib.values()].sort((a, b) => a.ch.localeCompare(b.ch) || a.t.localeCompare(b.t));
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify({ built: new Date().toISOString().slice(0, 10), count: videos.length, videos }) + '\n');
const per = {}; for (const v of videos) per[v.ch] = (per[v.ch] || 0) + 1;
console.log(`\n${videos.length} videos in the library (${videos.length - before >= 0 ? '+' : ''}${videos.length - before} since last run) → ${path.relative(process.cwd(), out)}`);
console.table(Object.entries(per).map(([channel, videos]) => ({ channel, videos })));
