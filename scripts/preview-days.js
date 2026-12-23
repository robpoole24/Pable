// Build and check several days in a row, without waiting for the 2 AM build.
//   npm run preview -- 07-20 12-07 02-14        those days
//   npm run preview -- --random 3               three random days
//   npm run preview -- --next 2                 tomorrow and the day after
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
const pad = n => String(n).padStart(2, '0');
const md = d => `${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

function daysFromArgs() {
  const n = i => Math.max(1, Math.min(5, parseInt(args[i + 1], 10) || 1));
  if (args.includes('--random')) {
    const out = new Set(), count = n(args.indexOf('--random'));
    while (out.size < count) { const d = new Date(2001, 0, 1 + Math.floor(Math.random() * 365)); out.add(md(d)); }
    return [...out];
  }
  if (args.includes('--next')) {
    const count = n(args.indexOf('--next'));
    return Array.from({ length: count }, (_, i) => { const d = new Date(); d.setDate(d.getDate() + i + 1); return md(d); });
  }
  return args.filter(a => /^\d{2}-\d{2}$/.test(a));
}

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function api(p, opts = {}) {
  const r = await fetch(BASE + p, { ...opts, headers: { 'x-admin-key': KEY, ...(opts.headers || {}) }, timeout: 60000 });
  const body = await r.json().catch(() => ({}));
  return { status: r.status, body };
}

(async () => {
  if (!KEY) { console.log('Set the admin key first:\n  $env:PABLE_ADMIN_KEY = [System.Net.NetworkCredential]::new(\'\', (Read-Host "Admin key" -AsSecureString)).Password'); process.exit(1); }
  const days = daysFromArgs();
  if (!days.length) { console.log('Which days? e.g.  npm run preview -- 07-20 12-07   or   npm run preview -- --random 2'); process.exit(1); }
  console.log(`Previewing ${days.join(', ')} on ${BASE}\n`);
  const summary = [];
  for (const day of days) {
    // wait for any build already running (the nightly one, or another preview)
    for (;;) {
      const r = await api(`/api/preview/build?day=${day}`, { method: 'POST' });
      if (r.status === 200) break;
      if (r.status === 409) { process.stdout.write(`  ${day}: another build is running, waiting…\r`); await sleep(60000); continue; }
      console.log(`  ${day}: could not start (${r.status}) ${JSON.stringify(r.body)}`); summary.push(`${day}: could not start`); break;
    }
    const t0 = Date.now();
    let st = {};
    for (;;) {
      await sleep(20000);
      st = (await api('/api/preview/status')).body || {};
      if (st.day !== day) continue;
      process.stdout.write(`  ${day}: ${st.phase} ${st.total ? `${st.done}/${st.total}` : ''} ${(st.last || '').slice(0, 40).padEnd(40)} ${Math.round((Date.now() - t0) / 60000)} min   \r`);
      if (!st.running) break;
    }
    console.log(`\n  ${day}: ${st.phase}${st.error ? ' — ' + st.error : ''} in ${Math.round((Date.now() - t0) / 60000)} min, ${st.youtubeUnits ?? '?'} YouTube units (today ${st.youtubeToday ?? '?'} of 8,000)\n`);
    if (st.phase !== 'done') { summary.push(`${day}: ${st.phase}`); continue; }
    // the same report as npm run test:live, for this day
    let report = '';
    try { report = execFileSync(process.execPath, [path.join(__dirname, 'check-live.js'), BASE, '--day', day], { encoding: 'utf8' }); }
    catch (e) { report = (e.stdout || '') + (e.stderr || ''); }
    console.log(report);
    fs.writeFileSync(`preview-report-${day}.txt`, report);
    const n = (report.match(/(\d+) things to look at/) || [])[1];
    summary.push(`${day}: ${n ? n + ' things to look at' : 'no problems found'} · see ${BASE}/?day=${day} · saved preview-report-${day}.txt`);
  }
  console.log('Summary\n  ' + summary.join('\n  '));
})().catch(e => { console.error(e); process.exit(1); });
