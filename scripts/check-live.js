// Checks the live site after the nightly build: today's events, and what each one's goodies contain.
// Run with:  npm run test:live            (or: node scripts/check-live.js https://pable.up.railway.app)
// Prints a table and a list of problems. Exits with 1 if something important is wrong.
const fetch = require('node-fetch');
// --day 07-20 checks a preview day (built with npm run preview) instead of today
const args = process.argv.slice(2);
const DAY = (args[args.indexOf('--day') + 1] || '').match(/^\d{2}-\d{2}$/) && args.includes('--day') ? args[args.indexOf('--day') + 1] : '';
// --date 2027-01-07 checks a day already built ahead for going live (see /api/ahead/status)
const DATE = args.includes('--date') && /^\d{4}-\d{2}-\d{2}$/.test(args[args.indexOf('--date') + 1] || '') ? args[args.indexOf('--date') + 1] : '';
const BASE = (args.find(a => /^https?:/.test(a)) || process.env.PABLE_URL || 'https://pableapp.com').replace(/\/$/, '');
const DQ = DATE ? `?date=${DATE}` : DAY ? `?day=${DAY}` : '';

const SECTIONS = [
  ['youtubeVideos', 'videos'], ['newsreels', 'reels'], ['newspapers', 'papers'], ['nyt', 'nyt'], ['guardian', 'guardian'],
  ['images', 'images'], ['art', 'art'], ['coins', 'money'], ['books', 'books'], ['contemporaries', 'alive'], ['historicMaps', 'maps'], ['primarySources', 'docs']
];
const count = v => Array.isArray(v) ? v.length : (v && typeof v === 'object' ? Object.values(v).reduce((n, x) => n + (Array.isArray(x) ? x.length : 0), 0) : 0);

(async () => {
  const problems = [];
  const t0 = Date.now();
  const get = async p => { const r = await fetch(BASE + p, { timeout: 60000 }); return { status: r.status, body: await r.json().catch(() => null) }; };

  const health = await get('/api/health').catch(e => ({ status: 0, body: { error: e.message } }));
  console.log(`Health: ${health.status} ${JSON.stringify(health.body).slice(0, 200)}`);
  if (health.status !== 200) problems.push(`health check answered ${health.status}`);

  const evs = await get('/api/events/today' + DQ);
  if (DAY) console.log(`Preview day ${DAY}`);
  if (DATE) console.log(`Built ahead for ${DATE}`);
  if (!Array.isArray(evs.body)) { console.log('Events:', evs.status, evs.body); process.exit(1); }
  const events = evs.body.slice().sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99));
  console.log(`\n${events.length} events today (${Date.now() - t0} ms)\n`);
  if (events.length < 15) problems.push(`only ${events.length} events`);

  const kinds = {};
  events.forEach(e => kinds[e.kind || '?'] = (kinds[e.kind || '?'] || 0) + 1);
  console.log('Kinds:', JSON.stringify(kinds));
  const heavy = (kinds.war || 0) + (kinds.politics || 0);
  if (heavy > 8) problems.push(`wars and politics take ${heavy} of ${events.length}`);
  const top5 = events.slice(0, 5).map(e => e.kind);
  if (new Set(top5).size < 4) problems.push(`the first five are only ${new Set(top5).size} kinds: ${top5.join(', ')}`);

  console.log('\n #  year  kind        ' + SECTIONS.map(s => s[1].padStart(8)).join('') + '  title');
  for (let i = 0; i < events.length; i++) {
    const e = events[i];
    const idx = evs.body.indexOf(e);
    const g = (await get(`/api/goodies/${idx}` + DQ).catch(() => ({ body: null }))).body || {};
    const title = (e.pages?.[0]?.title || '').replace(/_/g, ' ').slice(0, 40);
    if (!g._ready) { problems.push(`#${i + 1} ${title}: goodies not built`); console.log(`${String(i + 1).padStart(2)}  ${String(e.year).padStart(4)}  NOT BUILT  ${title}`); continue; }
    const counts = SECTIONS.map(([k]) => count(g[k]));
    console.log(`${String(i + 1).padStart(2)}  ${String(e.year).padStart(4)}  ${(e.kind || '?').padEnd(10)}  ${counts.map(n => String(n || '·').padStart(8)).join('')}  ${title}${e.pick ? '  ★' : ''}`);
    const y = parseInt(e.year) || 0;
    if (!count(g.youtubeVideos)) problems.push(`#${i + 1} ${title}: no videos`);
    // the years each source covers well (the Library of Congress from the 1830s, the Archive to 1977; newsreels thin out after 1969)
    if (y >= 1836 && y <= 1977 && !count(g.newspapers)) problems.push(`#${i + 1} ${title} (${y}): no newspapers`);
    if (y >= 1910 && y <= 1969 && !count(g.newsreels)) problems.push(`#${i + 1} ${title} (${y}): no newsreels`);
    // the Times' archive runs from 1851, the Guardian's free archive from 1999: between them every event since 1900
    if (y >= 1900 && !count(g.nyt) && !(y >= 1999 && count(g.guardian))) problems.push(`#${i + 1} ${title} (${y}): no NYT${y >= 1999 ? ' or Guardian' : ''} articles`);
    // narrow first: videos only about the whole war or a person, when the event should have its own
    const lv = g.youtubeLevels;
    if (lv && count(g.youtubeVideos) && !(lv[1] || lv['1']) && !(lv[2] || lv['2'])) problems.push(`#${i + 1} ${title}: videos only about the war or a person, none about the event itself`);
    if (g._recheck?.removed?.length) problems.push(`#${i + 1} ${title}: ${g._recheck.removed.length} video(s) taken down since it was built, ${g._recheck.replaced.length + (g._recheck.added || []).length} replaced`);
    const filled = counts.filter(Boolean).length;
    if (filled < 4) problems.push(`#${i + 1} ${title}: only ${filled} sections have anything`);
  }

  console.log(`\n${problems.length ? problems.length + ' things to look at:' : 'No problems found.'}`);
  problems.forEach(p => console.log('  • ' + p));
  console.log(`\nDone in ${Math.round((Date.now() - t0) / 1000)} s. ★ = from the hand-picked calendar.`);
  process.exit(problems.some(p => /health|events|not built/.test(p)) ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
