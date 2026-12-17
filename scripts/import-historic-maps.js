#!/usr/bin/env node
/* Import georeferenced historic maps (footprint + year) from Allmaps' open data into Pable's
   historic_maps table, for the "Then vs. Now" map overlay.

   node scripts/import-historic-maps.js --db "postgresql://…"            preview: reads the data, saves nothing
   node scripts/import-historic-maps.js --db "postgresql://…" --save     imports
   node scripts/import-historic-maps.js --db "…" --save annotations.json   use a file you already downloaded
   node scripts/import-historic-maps.js --url https://files.allmaps.org/maps.geojsonl   another of Allmaps' files

   With no file it reads https://files.allmaps.org/annotations.json (Allmaps' daily CC0
   export: David Rumsey's ~57,000 georeferenced maps and many other libraries'). Safe to run again:
   maps already imported are updated, never doubled, and keep any year found for them. The files
   carry no year field, so a year named in the title is used, and the rest are looked up by Pable
   the first time a map covers an event (historicmaps.js). Maps Allmaps could not warp are left out. */
'use strict';
const fs = require('fs'), os = require('os'), path = require('path');
const { Readable } = require('stream');
const args = process.argv.slice(2);
const opt = k => { const i = args.indexOf(k); if (i < 0) return null; const v = args[i + 1]; args.splice(i, 2); return v; };
const flag = k => { const i = args.indexOf(k); if (i < 0) return false; args.splice(i, 1); return true; };
const dbUrl = opt('--db'); const SAVE = flag('--save');
const SOURCE = opt('--url') || 'https://files.allmaps.org/annotations.json';   // Georeference Annotations: carry each map's year
const PEEK = SAVE ? Infinity : 5000;   // a preview reads only the first maps, while they download
if (dbUrl) process.env.DATABASE_URL = dbUrl;
let file = args[0] || null;
if (SAVE && !process.env.DATABASE_URL) { console.log('Usage: node scripts/import-historic-maps.js --db postgresql://… [--save] [maps.geojson]'); process.exit(1); }

// Text chunks from the URL (also saved to a file you can pass in next time) or from a file
async function* chunks() {
  if (file) { for await (const c of fs.createReadStream(file, { encoding: 'utf8', highWaterMark: 1 << 20 })) yield c; return; }
  const dest = path.join(os.tmpdir(), 'pable-allmaps-' + path.basename(new URL(SOURCE).pathname));
  console.log(`Reading ${SOURCE} …`);
  const r = await fetch(SOURCE);
  if (!r.ok) throw new Error(`download failed: HTTP ${r.status}`);
  const out = fs.createWriteStream(dest), dec = new TextDecoder();
  let got = 0, last = 0, finished = false;
  try {
    for await (const buf of Readable.fromWeb(r.body)) {
      got += buf.length; out.write(buf);
      if (got - last > 20e6) { last = got; process.stdout.write(`  ${(got / 1e6).toFixed(0)} MB read\r`); }
      yield dec.decode(buf, { stream: true });
    }
    finished = true;
  } finally {
    out.end();
    if (finished) console.log(`\n  ${(got / 1e6).toFixed(0)} MB saved to ${dest} (add that path to the command to skip the download next time)`);
  }
}

// Streams Feature objects out of a GeoJSON FeatureCollection or one-feature-per-line GeoJSON
// without loading the whole file: tracks brace depth, ignoring braces inside strings.
async function* features() {
  let depth = 0, inStr = false, esc = false, buf = '', target = 0, sniffed = false;
  for await (const chunk of chunks()) {
    if (!sniffed) { sniffed = true; target = /^\s*\{[^]*?"(features|items)"\s*:\s*\[/.test(chunk.slice(0, 600)) ? 2 : 1; }
    for (let i = 0; i < chunk.length; i++) {
      const c = chunk[i];
      if (depth >= target) buf += c;
      if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue; }
      if (c === '"') { inStr = true; continue; }
      if (c === '{') { depth++; if (depth === target) buf = '{'; }
      else if (c === '}') { if (depth === target) { try { yield JSON.parse(buf); } catch {} buf = ''; } depth--; }
    }
  }
}

// Leaves of a nested object as [path, value]
function flat(o, pre = '', out = []) {
  if (o === null || o === undefined) return out;
  if (Array.isArray(o)) { o.forEach((v, i) => flat(v, `${pre}.${i}`, out)); return out; }
  if (typeof o === 'object') { for (const [k, v] of Object.entries(o)) flat(v, pre ? `${pre}.${k}` : k, out); return out; }
  out.push([pre, o]); return out;
}
// Footprint box: the feature's own geometry, or else the box around the map's ground control points
function bboxOf(f) {
  if (Array.isArray(f.bbox) && f.bbox.length >= 4) return f.bbox.slice(0, 4).map(Number);
  let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
  const walk = x => { if (!Array.isArray(x)) return; if (typeof x[0] === 'number') { a = Math.min(a, x[0]); c = Math.max(c, x[0]); b = Math.min(b, x[1]); d = Math.max(d, x[1]); } else x.forEach(walk); };
  if (f.geometry?.coordinates) walk(f.geometry.coordinates);
  else { const seek = o => { if (!o || typeof o !== 'object') return; if (o.geometry?.coordinates) walk(o.geometry.coordinates); for (const v of Object.values(o)) if (v && typeof v === 'object' && v !== o.geometry) seek(v); }; seek(f.body || f); }
  if (!isFinite(a)) return null;
  // ground control points sit inside the map, so widen their box a little toward the map's edges
  const padX = (c - a) * 0.1, padY = (d - b) * 0.1;
  return f.geometry ? [a, b, c, d] : [a - padX, b - padY, c + padX, d + padY];
}
// A year stated in the title: "… in 1588", "{1863}", "1775." — only when the title names exactly one plausible year
function yearInTitle(t) {
  const ys = [...new Set((String(t).match(/(?<![\d.\/-])1[4-9]\d\d(?![\d\/-])/g) || []).map(Number))];
  return ys.length === 1 ? ys[0] : null;
}
const isUrl = v => typeof v === 'string' && /^https?:\/\//.test(v);
function extract(f) {
  const leaves = flat(f.properties || f);
  if (f.id !== undefined) leaves.push(['id', f.id]);
  let id = null, year = null, label = '', provider = '', manifest = '', imageUrl = '', errors = 0;
  for (const [k, v] of leaves) {
    const s = typeof v === 'string' ? v : '';
    const m = /annotations\.allmaps\.org\/maps\/([0-9a-f]{16})/.exec(s);
    if (m && !id) id = m[1];
    if (!id && /(^|\.)(map_?id|id)$/i.test(k) && /^[0-9a-f]{16}$/.test(s)) id = s;
    const last = k.split('.').filter(x => !/^\d+$/.test(x)).pop() || '';
    if (/^(year|yr|map_?year)$/i.test(last) && !/gcps|features/i.test(k) && !year) { const y = parseInt(String(v).match(/\b(1[0-9]{3}|20[0-2][0-9])\b/)?.[1], 10); if (y) year = y; }
    if (/label|title/i.test(k) && !/provider|homepage|seeAlso|rendering/i.test(k) && s && !isUrl(s) && s.length > label.length && s.length < 400) label = s;
    if (/provider|organi[sz]ation|institution|holder/i.test(k) && s && !/^(Agent|Organization)$/i.test(s)) provider = provider || s;
    if (isUrl(s) && /manifest/i.test(k + s) && !/allmaps\.org/.test(s)) manifest = manifest || s;
    if (isUrl(s) && /image|resource|source/i.test(k) && !/allmaps\.org/.test(s)) imageUrl = imageUrl || s;
    if (/error/i.test(k) && (s.trim() || v === true)) errors++;
  }
  const bbox = bboxOf(f);
  let yearFrom = year ? 'field' : null;
  if (!year && (year = yearInTitle(label))) yearFrom = 'title';
  return { id, year, yearFrom, label: label.trim(), provider: provider || imageUrl || manifest, manifest, bbox, errors };
}

(async () => {
  let n = 0, kept = 0, noYear = 0, noId = 0, noBox = 0, broken = 0, shown = 0, fromTitle = 0;
  const byProv = {}, batch = [];
  let p = null;
  if (SAVE) { const hm = require('../historicmaps'); p = require('../newsreels').db(); await hm.ensureSchema(p); }
  const flush = async () => {
    if (!batch.length) return;
    if (SAVE) {
      const rows = [...new Map(batch.map(r => [r[0], r])).values()];   // a map listed twice in one batch counts once
      const col = i => rows.map(r => r[i]);
      // a re-import never forgets a year (or title) found by an earlier look-up
      await p.query(`INSERT INTO historic_maps (id, label, yr, provider, manifest, minlon, minlat, maxlon, maxlat, area, yr_checked)
        SELECT * FROM unnest($1::text[], $2::text[], $3::int[], $4::text[], $5::text[], $6::float8[], $7::float8[], $8::float8[], $9::float8[], $10::float8[], $11::bool[])
        ON CONFLICT (id) DO UPDATE SET label = COALESCE(EXCLUDED.label, historic_maps.label), yr = COALESCE(EXCLUDED.yr, historic_maps.yr),
          provider = EXCLUDED.provider, manifest = COALESCE(EXCLUDED.manifest, historic_maps.manifest),
          minlon = EXCLUDED.minlon, minlat = EXCLUDED.minlat, maxlon = EXCLUDED.maxlon, maxlat = EXCLUDED.maxlat, area = EXCLUDED.area,
          yr_checked = historic_maps.yr_checked OR EXCLUDED.yr_checked`,
        [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(col));
    }
    batch.length = 0;
  };
  for await (const f of features()) {
    if (n >= PEEK) break;
    n++;
    if (!SAVE && shown < 2) { shown++; console.log(`\nSample record ${shown} (fields found):`); for (const [k, v] of flat(f.properties || f).filter(([k]) => !/gcps|features\.\d|coordinates|resourceMask|selector|@context/i.test(k)).slice(0, 45)) console.log(`  ${k} = ${String(v).slice(0, 90)}`); }
    const r = extract(f);
    if (!r.id) { noId++; continue; }
    if (!r.year) noYear++;   // kept: Pable looks the year up when the map is first needed
    if (r.errors) { broken++; continue; }
    const b = r.bbox;
    if (!b || !b.every(isFinite) || b[2] - b[0] > 180 || b[2] < b[0] || b[3] < b[1]) { noBox++; continue; }
    kept++; if (r.yearFrom === 'title') fromTitle++;
    const prov = require('../historicmaps').providerName(r.provider); byProv[prov] = (byProv[prov] || 0) + 1;
    if (!SAVE && kept <= 5) console.log(`  → ${r.year || 'year to look up'} · ${r.label.slice(0, 70)} · ${prov} · [${b.map(x => x.toFixed(2)).join(', ')}]`);
    batch.push([r.id, r.label || null, r.year || null, r.provider || null, r.manifest || null, b[0], b[1], b[2], b[3], (b[2] - b[0]) * (b[3] - b[1]), !!r.year]);
    if (batch.length >= 2000) { await flush(); process.stdout.write(`  ${kept.toLocaleString()} maps ${SAVE ? 'saved' : 'read'}…\r`); }
  }
  await flush();
  console.log(`\n${n.toLocaleString()} records · ${kept.toLocaleString()} usable (${fromTitle.toLocaleString()} dated from the title, ${noYear.toLocaleString()} to be dated when first needed) · skipped: ${broken.toLocaleString()} that would not warp, ${noBox.toLocaleString()} without a usable footprint, ${noId.toLocaleString()} without an id`);
  console.table(Object.entries(byProv).sort((a, b) => b[1] - a[1]).slice(0, 15).map(([provider, maps]) => ({ provider, maps })));
  if (!SAVE) console.log(`Preview of the first ${PEEK.toLocaleString()} maps only — nothing saved. Add --save to import them all.`);
  if (p) await p.end();
})().catch(e => { console.error(e.message); process.exit(1); });
