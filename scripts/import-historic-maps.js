#!/usr/bin/env node
/* Import georeferenced historic maps (footprint + year) from Allmaps' open data into Pable's
   historic_maps table, for the "Then vs. Now" map overlay.

   node scripts/import-historic-maps.js --db "postgresql://…"            preview: reads the data, saves nothing
   node scripts/import-historic-maps.js --db "postgresql://…" --save     imports
   node scripts/import-historic-maps.js --db "…" --save maps.geojson     use a file you already downloaded

   With no file it downloads https://files.allmaps.org/maps-flattened.geojson (Allmaps' daily CC0
   export: David Rumsey's ~57,000 georeferenced maps and many other libraries'). Safe to run again:
   maps already imported are updated, never doubled. Maps with no year, or that Allmaps could not
   warp, are left out. */
'use strict';
const fs = require('fs'), os = require('os'), path = require('path');
const { Readable } = require('stream');
const args = process.argv.slice(2);
const opt = k => { const i = args.indexOf(k); if (i < 0) return null; const v = args[i + 1]; args.splice(i, 2); return v; };
const flag = k => { const i = args.indexOf(k); if (i < 0) return false; args.splice(i, 1); return true; };
const dbUrl = opt('--db'); const SAVE = flag('--save');
const SOURCE = opt('--url') || 'https://files.allmaps.org/maps-flattened.geojson';
if (dbUrl) process.env.DATABASE_URL = dbUrl;
let file = args[0] || null;
if (SAVE && !process.env.DATABASE_URL) { console.log('Usage: node scripts/import-historic-maps.js --db postgresql://… [--save] [maps.geojson]'); process.exit(1); }

async function download() {
  const dest = path.join(os.tmpdir(), 'pable-allmaps-maps.geojson');
  console.log(`Downloading ${SOURCE} …`);
  const r = await fetch(SOURCE);
  if (!r.ok) throw new Error(`download failed: HTTP ${r.status}`);
  const total = +r.headers.get('content-length') || 0; let got = 0, last = 0;
  const out = fs.createWriteStream(dest);
  for await (const chunk of Readable.fromWeb(r.body)) {
    got += chunk.length; if (!out.write(chunk)) await new Promise(res => out.once('drain', res));
    if (got - last > 20e6) { last = got; process.stdout.write(`  ${(got / 1e6).toFixed(0)} MB${total ? ' of ' + (total / 1e6).toFixed(0) : ''}\r`); }
  }
  await new Promise(res => out.end(res));
  console.log(`  ${(got / 1e6).toFixed(0)} MB saved to ${dest}`);
  return dest;
}

// Streams Feature objects out of a GeoJSON FeatureCollection (or one-feature-per-line GeoJSON)
// without loading the whole file: tracks brace depth, ignoring braces inside strings.
async function* features(fname) {
  let depth = 0, inStr = false, esc = false, buf = '', target = 0, sniffed = false;
  for await (const chunk of fs.createReadStream(fname, { encoding: 'utf8', highWaterMark: 1 << 20 })) {
    if (!sniffed) { sniffed = true; target = /^\s*\{\s*"type"\s*:\s*"FeatureCollection"/.test(chunk) || /^\s*\{[^]*?"features"\s*:/.test(chunk.slice(0, 4000)) ? 2 : 1; }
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
function bboxOf(f) {
  if (Array.isArray(f.bbox) && f.bbox.length >= 4) return f.bbox.slice(0, 4).map(Number);
  let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
  const walk = x => { if (!Array.isArray(x)) return; if (typeof x[0] === 'number') { a = Math.min(a, x[0]); c = Math.max(c, x[0]); b = Math.min(b, x[1]); d = Math.max(d, x[1]); } else x.forEach(walk); };
  walk(f.geometry?.coordinates);
  return isFinite(a) ? [a, b, c, d] : null;
}
const isUrl = v => typeof v === 'string' && /^https?:\/\//.test(v);
function extract(f) {
  const leaves = flat(f.properties || {});
  if (f.id !== undefined) leaves.push(['id', f.id]);
  let id = null, year = null, label = '', provider = '', manifest = '', imageUrl = '', errors = 0;
  for (const [k, v] of leaves) {
    const s = typeof v === 'string' ? v : '';
    const m = /annotations\.allmaps\.org\/maps\/([0-9a-f]{16})/.exec(s);
    if (m && !id) id = m[1];
    if (!id && /(^|\.)(map_?id|id)$/i.test(k) && /^[0-9a-f]{16}$/.test(s)) id = s;
    const last = k.split('.').filter(x => !/^\d+$/.test(x)).pop() || '';
    if (/^(year|yr|date|map_?year)$/i.test(last) && !year) { const y = parseInt(String(v).match(/\b(1[0-9]{3}|20[0-2][0-9])\b/)?.[1], 10); if (y) year = y; }
    if (/label|title/i.test(k) && s && !isUrl(s) && s.length > label.length && s.length < 400) label = s;
    if (/provider|organi[sz]ation|institution|holder/i.test(k) && s && !/^(Agent|Organization)$/i.test(s)) provider = provider || s;
    if (isUrl(s) && /manifest/i.test(k + s) && !/allmaps\.org/.test(s)) manifest = manifest || s;
    if (isUrl(s) && /image|resource|source/i.test(k) && !/allmaps\.org/.test(s)) imageUrl = imageUrl || s;
    if (/error/i.test(k) && (s.trim() || v === true)) errors++;
  }
  const bbox = bboxOf(f);
  return { id, year, label: label.trim(), provider: provider || imageUrl || manifest, manifest, bbox, errors };
}

(async () => {
  if (!file) file = await download();
  let n = 0, kept = 0, noYear = 0, noId = 0, noBox = 0, broken = 0, shown = 0;
  const byProv = {}, batch = [];
  let p = null;
  if (SAVE) { const hm = require('../historicmaps'); p = require('../newsreels').db(); await hm.ensureSchema(p); }
  const flush = async () => {
    if (!batch.length) return;
    if (SAVE) {
      const col = i => batch.map(r => r[i]);
      await p.query(`INSERT INTO historic_maps (id, label, yr, provider, manifest, minlon, minlat, maxlon, maxlat, area)
        SELECT * FROM unnest($1::text[], $2::text[], $3::int[], $4::text[], $5::text[], $6::float8[], $7::float8[], $8::float8[], $9::float8[], $10::float8[])
        ON CONFLICT (id) DO UPDATE SET label = EXCLUDED.label, yr = EXCLUDED.yr, provider = EXCLUDED.provider, manifest = EXCLUDED.manifest,
          minlon = EXCLUDED.minlon, minlat = EXCLUDED.minlat, maxlon = EXCLUDED.maxlon, maxlat = EXCLUDED.maxlat, area = EXCLUDED.area`,
        [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map(col));
    }
    batch.length = 0;
  };
  for await (const f of features(file)) {
    n++;
    if (!SAVE && shown < 2) { shown++; console.log(`\nSample record ${shown} (fields found):`); for (const [k, v] of flat(f.properties || {}).slice(0, 40)) console.log(`  ${k} = ${String(v).slice(0, 90)}`); }
    const r = extract(f);
    if (!r.id) { noId++; continue; }
    if (!r.year) { noYear++; continue; }
    if (r.errors) { broken++; continue; }
    const b = r.bbox;
    if (!b || !b.every(isFinite) || b[2] - b[0] > 180 || b[2] < b[0] || b[3] < b[1]) { noBox++; continue; }
    kept++;
    const prov = require('../historicmaps').providerName(r.provider); byProv[prov] = (byProv[prov] || 0) + 1;
    if (!SAVE && kept <= 5) console.log(`  → ${r.year} · ${r.label.slice(0, 70)} · ${prov} · [${b.map(x => x.toFixed(2)).join(', ')}]`);
    batch.push([r.id, r.label || null, r.year, r.provider || null, r.manifest || null, b[0], b[1], b[2], b[3], (b[2] - b[0]) * (b[3] - b[1])]);
    if (batch.length >= 2000) { await flush(); process.stdout.write(`  ${kept.toLocaleString()} maps ${SAVE ? 'saved' : 'read'}…\r`); }
  }
  await flush();
  console.log(`\n${n.toLocaleString()} records · ${kept.toLocaleString()} usable · skipped: ${noYear.toLocaleString()} without a year, ${broken.toLocaleString()} that would not warp, ${noBox.toLocaleString()} without a usable footprint, ${noId.toLocaleString()} without an id`);
  console.table(Object.entries(byProv).sort((a, b) => b[1] - a[1]).slice(0, 15).map(([provider, maps]) => ({ provider, maps })));
  if (!SAVE) console.log('Preview only — nothing saved. Add --save to import.');
  if (p) await p.end();
})().catch(e => { console.error(e.message); process.exit(1); });
