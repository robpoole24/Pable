// Build and check several days in a row, without waiting for the 2 AM build.
//   npm run preview -- 07-20 12-07 02-14        those days
//   npm run preview -- --random 3               three random days
//   npm run preview -- --next 2                 tomorrow and the day after
//   npm run preview -- --events --random 15     only choose each day's 20 events (about a minute a day, no YouTube
//                                               quota): checks event choice, main articles and kinds, and flags
//                                               anything that looks wrong
//   add --fresh to skip days that already have a saved report
// Needs the admin key in this PowerShell window first:
//   $env:PABLE_ADMIN_KEY = [System.Net.NetworkCredential]::new('', (Read-Host "Admin key" -AsSecureString)).Password
// Each day takes about 10–20 minutes and uses YouTube quota (about 2,000–3,500 units of the 8,000 a day), so two or
// three days per run is the sensible most. Each day's report is printed and saved as preview-report-MM-DD.txt.
// See a finished day in the browser at https://pableapp.com/?day=MM-DD
const fetch = require('node-fetch');
const { execFileSync } = require('child_process');
const fs = require('fs'), path = require('path');

const BASE = (process.env.PABLE_URL || 'https://pableapp.com').replace(/\/$/, '');
const KEY = (process.env.PABLE_ADMIN_KEY || '').trim();
const args = process.argv.slice(2);
const EVENTS_ONLY = args.includes('--events');
const pad = n => String(n).padStart(2, '0');
const md = d => `${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

function daysFromArgs() {
  const n = i => Math.max(1, Math.min(EVENTS_ONLY ? 40 : 5, parseInt(args[i + 1], 10) || 1));
  if (args.includes('--random')) {
    // --fresh: only days that have no saved report yet, so each run looks at new days
    const seen = d => args.includes('--fresh') && fs.existsSync(`preview-${EVENTS_ONLY ? 'events' : 'report'}-${d}.txt`);
    const left = Array.from({ length: 365 }, (_, i) => md(new Date(2001, 0, 1 + i))).filter(d => !seen(d));
    const out = new Set(), count = Math.min(n(args.indexOf('--random')), left.length);
    while (out.size < count) out.add(left[Math.floor(Math.random() * left.length)]);
    return [...out];
  }
  if (args.includes('--next')) {
    const count = n(args.indexOf('--next'));
    return Array.from({ length: count }, (_, i) => { const d = new Date(); d.setDate(d.getDate() + i + 1); return md(d); });
  }
  return args.filter(a => /^\d{2}-\d{2}$/.test(a));
}

const sleep = ms => new Promise(r => setTimeout(r, ms));
// The site can drop a connection now and then (a redeploy, a proxy timeout): a reset or timeout is tried again
// a few times, waiting longer each time, instead of ending the whole run
async function api(p, opts = {}) {
  for (let attempt = 0; ; attempt++) {
    try {
      const r = await fetch(BASE + p, { ...opts, headers: { 'x-admin-key': KEY, ...(opts.headers || {}) }, timeout: 60000 });
      const body = await r.json().catch(() => ({}));
      return { status: r.status, body };
    } catch (e) {
      if (attempt >= 5 || !/ECONNRESET|ETIMEDOUT|ECONNREFUSED|EAI_AGAIN|socket hang up|network timeout|request-timeout/i.test(`${e.code || ''} ${e.type || ''} ${e.message || ''}`)) throw e;
      const wait = 15000 * (attempt + 1);
      console.log(`  (${p.split('?')[0]}: ${e.code || e.type || e.message}, trying again in ${wait / 1000} s)`);
      await sleep(wait);
    }
  }
}

(async () => {
  if (!KEY) { console.log('Set the admin key first:\n  $env:PABLE_ADMIN_KEY = [System.Net.NetworkCredential]::new(\'\', (Read-Host "Admin key" -AsSecureString)).Password'); process.exit(1); }
  const days = daysFromArgs();
  if (!days.length) { console.log('Which days? e.g.  npm run preview -- 07-20 12-07   or   npm run preview -- --random 2'); process.exit(1); }
  console.log(`Previewing ${days.join(', ')} on ${BASE}\n`);
  const summary = [], allFlags = [], retried = new Set();
  // the flags file is written after every day, so a run that stops part-way still leaves this run's flags behind
  // (never the last run's)
  const saveFlags = (final = false) => {
    if (!EVENTS_ONLY) return;
    const out = allFlags.length ? allFlags.join('\n') : 'Nothing flagged.';
    fs.writeFileSync('preview-events-flags.txt', out + '\n');
    if (final) console.log(`\nFlagged across all days (${allFlags.length}), also saved as preview-events-flags.txt:\n` + out);
  };
  saveFlags();
  for (let di = 0; di < days.length; di++) {
    const day = days[di];
    try {
    // wait for any build already running (the nightly one, or another preview)
    for (;;) {
      const r = await api(`/api/preview/build?day=${day}${EVENTS_ONLY ? '&events=1' : ''}`, { method: 'POST' });
      if (r.status === 200) break;
      if (r.status === 409) { process.stdout.write(`  ${day}: another build is running, waiting…\r`); await sleep(60000); continue; }
      console.log(`  ${day}: could not start (${r.status}) ${JSON.stringify(r.body)}`); summary.push(`${day}: could not start`); break;
    }
    const t0 = Date.now();
    let st = {};
    for (;;) {
      await sleep(EVENTS_ONLY ? 5000 : 20000);
      st = (await api('/api/preview/status')).body || {};
      if (st.day !== day) continue;
      process.stdout.write(`  ${day}: ${st.phase} ${st.total ? `${st.done}/${st.total}` : ''} ${(st.last || '').slice(0, 40).padEnd(40)} ${Math.round((Date.now() - t0) / 60000)} min   \r`);
      if (!st.running) break;
    }
    console.log(`\n  ${day}: ${st.phase}${st.error ? ' — ' + st.error : ''} in ${Math.round((Date.now() - t0) / 60000)} min, ${st.youtubeUnits ?? '?'} YouTube units (today ${st.youtubeToday ?? '?'} of ${st.youtubeBudget ? st.youtubeBudget.toLocaleString() : '?'})\n`);
    // Wikipedia was busy (429) or did not answer in time: wait a minute and build the day once more, at the end of the list
    if (st.phase !== 'done' && /\b429\b|timeout|ECONNRESET|socket hang up/i.test(st.error || '') && !retried.has(day)) { retried.add(day); days.push(day); console.log(`  ${day}: Wikipedia was busy or slow, will try again at the end\n`); await sleep(60000); continue; }
    if (st.phase !== 'done') { summary.push(`${day}: ${st.phase}`); continue; }
    if (EVENTS_ONLY) {
      const { report, flags } = await eventsReport(day);
      console.log(report);
      fs.writeFileSync(`preview-events-${day}.txt`, report);
      allFlags.push(...flags.map(f => `${day}  ${f}`));
      saveFlags();
      summary.push(`${day}: ${flags.length} to look at · ${BASE}/?day=${day}`);
      continue;
    }
    // the same report as npm run test:live, for this day
    let report = '';
    try { report = execFileSync(process.execPath, [path.join(__dirname, 'check-live.js'), BASE, '--day', day], { encoding: 'utf8' }); }
    catch (e) { report = (e.stdout || '') + (e.stderr || ''); }
    console.log(report);
    fs.writeFileSync(`preview-report-${day}.txt`, report);
    const n = (report.match(/(\d+) things to look at/) || [])[1];
    summary.push(`${day}: ${n ? n + ' things to look at' : 'no problems found'} · see ${BASE}/?day=${day} · saved preview-report-${day}.txt`);
    } catch (e) {
      // one day going wrong (the site still unreachable after the retries) does not stop the others
      console.log(`\n  ${day}: failed — ${e.code || e.message}\n`);
      summary.push(`${day}: failed`);
    }
  }
  console.log('Summary\n  ' + summary.join('\n  '));
  saveFlags(true);
})().catch(e => { console.error(e); process.exit(1); });

// ── Events-only report: the day's 20 events, their main article and kind, and anything that looks wrong ──
// The same tests the server uses to choose the main article, so the report and the server agree on what a place or an idea is
const { isPlace, isConcept, ABOUT_PLACE } = require('../mainpage');
const WHOLE_WAR = /^(world war (i|ii)|cold war|(\w+ ){0,3}(war|wars|revolution)|(war|wars) of (the )?.{3,40}|napoleonic wars)$/i;
const WAR_ITSELF = /\b(begins|began|breaks out|outbreak|ends|ended|declares? war|declaration of war|armistice|surrenders?|ceasefire|peace treaty|treaty of)\b/i;
async function eventsReport(day) {
  const r = await fetch(`${BASE}/api/events/today?day=${day}`, { timeout: 60000 });
  const evs = (await r.json()).slice().sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99));
  const lines = [`Preview ${day} — ${evs.length} events`, ''], flags = [];
  const kinds = {};
  for (const e of evs) {
    const p = e.pages?.[0] || {}, title = String(p.title || '').replace(/_/g, ' '), desc = p.description || '';
    kinds[e.kind] = (kinds[e.kind] || 0) + 1;
    const f = [];
    const sent = String(e.text || '').replace(/^[^:]{3,60}:\s+/, '');
    if (isPlace(p) && !ABOUT_PLACE.test(sent) && !/\b(opens|opened|is dedicated|is completed|starts broadcasting|is established)\b/i.test(sent)) f.push('main article is a place');
    if (isConcept(p) || /^(\w+ )?(calendar year|decade|century)\b/i.test(desc)) f.push('main article is an idea or a year');
    if (/^list of/i.test(title)) f.push('main article is a list');
    if (WHOLE_WAR.test(title) && !WAR_ITSELF.test(sent)) f.push('main article is a whole war');
    if (e.kind === 'other') f.push('kind not recognised');
    const name = title.replace(/\s*\([^)]*\)$/, '').toLowerCase();
    const sentence = String(e.text || '').toLowerCase();
    const words = name.split(/[^a-z\u00c0-\u024f]+/).filter(w => w.length >= 5);
    if (name.length > 3 && !sentence.includes(name) && !words.some(w => sentence.includes(w)) && !(e.pages || []).slice(1).some(x => sentence.includes(String(x.title || '').replace(/_/g, ' ').replace(/\s*\([^)]*\)$/, '').toLowerCase())) && !e.pick) f.push('sentence never names the main article');
    lines.push(`${String((e.rank ?? 0) + 1).padStart(2)}  ${String(e.year).padStart(4)}  ${(e.kind || '?').padEnd(11)} ${String(e.impact?.score ?? '–').padStart(6)}  ${title}${e.mainPageMovedFrom ? `  (moved from ${e.mainPageMovedFrom})` : ''}${e.pick ? '  ★' : ''}`);
    lines.push(`                              ${desc.slice(0, 70)}`);
    lines.push(`                              “${String(e.text || '').slice(0, 110)}”`);
    if (f.length) { lines.push(`                              ⚑ ${f.join('; ')}`); flags.push(`${title}: ${f.join('; ')} — “${String(e.text || '').slice(0, 90)}”`); }
  }
  lines.push('', 'Kinds: ' + JSON.stringify(kinds));
  return { report: lines.join('\n'), flags };
}
