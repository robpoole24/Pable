/* ═══════════════════════════════════════════════════════════════════════
   PABLE — historicmaps.js
   "Then vs. Now": old maps of the event's place, drawn from the era, laid
   over today's map with a slider.

   The maps are georeferenced IIIF maps published by Allmaps (allmaps.org,
   CC0 data): David Rumsey's ~57,000 georeferenced maps plus those of many
   other libraries. Their footprints and years are imported once into
   Postgres (scripts/import-historic-maps.js). The nightly build asks for
   maps whose footprint covers the event's spot and whose year is close to
   the event's, preferring maps from before it and detailed maps over maps
   of whole countries. The browser then warps the chosen map into place with
   the Allmaps Leaflet plugin (public/vendor/allmaps-leaflet.js).
   ═══════════════════════════════════════════════════════════════════════ */
'use strict';
const { db } = require('./newsreels');

async function ensureSchema(p = db()) {
  if (!p) return false;
  await p.query(`CREATE TABLE IF NOT EXISTS historic_maps (
      id TEXT PRIMARY KEY, label TEXT, yr INT NOT NULL, provider TEXT, manifest TEXT,
      minlon DOUBLE PRECISION NOT NULL, minlat DOUBLE PRECISION NOT NULL,
      maxlon DOUBLE PRECISION NOT NULL, maxlat DOUBLE PRECISION NOT NULL,
      area DOUBLE PRECISION NOT NULL)`);
  await p.query('CREATE INDEX IF NOT EXISTS historic_maps_yr ON historic_maps (yr)');
  await p.query('CREATE INDEX IF NOT EXISTS historic_maps_lat ON historic_maps (minlat, maxlat)');
  return true;
}

const PROVIDERS = [
  [/davidrumsey/i, 'David Rumsey Map Collection'], [/leventhal|digitalcommonwealth|bpl\.org/i, 'Leventhal Map & Education Center'],
  [/nls\.uk/i, 'National Library of Scotland'], [/loc\.gov/i, 'Library of Congress'], [/bnf\.fr|gallica/i, 'Bibliothèque nationale de France'],
  [/leiden/i, 'Leiden University Libraries'], [/tudelft/i, 'TU Delft Library'], [/archive\.org/i, 'Internet Archive'],
  [/nypl/i, 'New York Public Library'], [/stanford/i, 'Stanford Libraries'], [/harvard/i, 'Harvard Library'],
];
const providerName = s => { const t = String(s || ''); for (const [re, n] of PROVIDERS) if (re.test(t)) return n; return t.replace(/^https?:\/\//, '').replace(/\/.*$/, '') || 'Allmaps'; };

// How far from the event a map may be. Maps are rare before 1600, so older events reach further.
function windowFor(year) {
  if (year < 1500) return { before: 300, after: 250 };
  if (year < 1700) return { before: 100, after: 60 };
  if (year < 1850) return { before: 50, after: 25 };
  return { before: 40, after: 15 };
}

// Lower is better: years away from the event (after the event counts more) plus a cost for big maps.
function rank(m, year) {
  const dy = m.yr <= year ? year - m.yr : (m.yr - year) * 1.5;
  return dy + 3 * Math.log2(1 + m.area * 100);
}
const labelKey = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').replace(/\b(sheet|no|plate|pl)\b \d+/g, '').trim().slice(0, 60);

/* Maps for one spot and year: { lat, lon, year } → [{ id, annotation, label, year, provider, manifest }] */
async function historicMapsFor({ lat, lon, year }, { max = 12 } = {}) {
  const p = db(); if (!p) return [];
  lat = Number(lat); lon = Number(lon); year = parseInt(year, 10);
  if (!isFinite(lat) || !isFinite(lon) || !isFinite(year) || year > 2000) return [];
  const w = windowFor(year);
  const { rows } = await p.query(`SELECT id, label, yr, provider, manifest, area FROM historic_maps
      WHERE yr BETWEEN $3 AND $4 AND minlat <= $1 AND maxlat >= $1 AND minlon <= $2 AND maxlon >= $2 AND area <= 4000
      ORDER BY abs(yr - $5) LIMIT 400`, [lat, lon, year - w.before, year + w.after, year]);
  const seen = new Set(), out = [];
  for (const m of rows.sort((a, b) => rank(a, year) - rank(b, year))) {
    const k = labelKey(m.label) + '|' + m.yr;
    if (seen.has(k)) continue; seen.add(k);
    out.push({ id: m.id, annotation: `https://annotations.allmaps.org/maps/${m.id}`, label: m.label || 'Untitled map',
      year: m.yr, provider: providerName(m.provider), manifest: m.manifest || null });
    if (out.length >= max) break;
  }
  return out;
}

async function status() {
  const p = db(); if (!p) return { connected: false };
  try {
    await ensureSchema(p);
    const { rows } = await p.query(`SELECT provider, count(*)::int n, min(yr) first, max(yr) last FROM historic_maps GROUP BY provider`);
    const by = {};
    for (const r of rows) { const k = providerName(r.provider), b = by[k] || (by[k] = { provider: k, maps: 0, first: r.first, last: r.last });
      b.maps += r.n; b.first = Math.min(b.first, r.first); b.last = Math.max(b.last, r.last); }
    const providers = Object.values(by).sort((a, b) => b.maps - a.maps);
    return { connected: true, total: providers.reduce((s, r) => s + r.maps, 0), providers: providers.slice(0, 25) };
  } catch (e) { return { connected: true, error: e.message }; }
}

module.exports = { ensureSchema, historicMapsFor, status, providerName, windowFor };
