// The days built ahead: which of the coming days are ready to go live, how full their sections are, and each one's
// full check (the same table as npm run test:live). Run by scripts\overnight.ps1; by hand:
//   node scripts/check-ahead.js            (needs PABLE_ADMIN_KEY in the environment)
//   node scripts/check-ahead.js --summary  only the overview, not each day's table
const fetch = require('node-fetch');
const { execFileSync } = require('child_process');
const path = require('path');

const BASE = (process.env.PABLE_URL || 'https://pableapp.com').replace(/\/$/, '');
const KEY = (process.env.PABLE_ADMIN_KEY || '').trim();
const SUMMARY_ONLY = process.argv.includes('--summary');
const SHORT = { youtubeVideos: 'videos', newsreels: 'reels', newspapers: 'papers', nyt: 'nyt', guardian: 'guardian', images: 'images', art: 'art',
  coins: 'money', books: 'books', contemporaries: 'alive', historicMaps: 'maps', primarySources: 'docs' };

(async () => {
  if (!KEY) { console.log('Set PABLE_ADMIN_KEY first.'); process.exit(1); }
  let st;
  for (let attempt = 0; ; attempt++) {
    try {
      const r = await fetch(`${BASE}/api/ahead/status`, { headers: { 'x-admin-key': KEY }, timeout: 60000 });
      st = await r.json();
      if (!r.ok) throw new Error(st.error || `HTTP ${r.status}`);
      break;
    } catch (e) { if (attempt >= 3) { console.log(`Could not read ${BASE}/api/ahead/status: ${e.message}`); process.exit(1); } await new Promise(r => setTimeout(r, 15000 * (attempt + 1))); }
  }
  const days = st.days || [];
  const ahead = days.slice(1);
  const ready = ahead.filter(d => d.complete).length;
  console.log(`Days built ahead: ${ready} of the next ${st.window} ready (today ${st.today}). YouTube today: ${st.youtube?.usedToday ?? '?'} of ${st.youtube?.budget ?? '?'} units.`);
  if (st.state?.running) console.log(`Building now: ${st.state.date} (${st.state.done || 0} events done)`);
  if (st.state?.waiting) console.log(st.state.waiting);
  if (st.state?.error) console.log(`Last build failed: ${st.state.last}: ${st.state.error}`);
  console.log('\n date        events ready  ' + Object.values(SHORT).map(s => s.padStart(8)).join('') + '  built');
  for (const d of days) {
    const fill = Object.keys(SHORT).map(k => String(d.fill?.[k] ?? '·').padStart(8)).join('');
    console.log(` ${d.date}  ${String(d.events || '·').padStart(6)} ${String(d.built ? d.ready : '·').padStart(5)}  ${d.built ? fill : ''.padStart(96) + '  not built yet'}  ${d.builtAt ? d.builtAt.slice(0, 16).replace('T', ' ') : ''}${d.date === st.today ? '  (live)' : ''}${d.waitingOnYouTube ? `  ${d.waitingOnYouTube} waiting on YouTube` : ''}${d.built && d.current === false && d.date !== st.today ? '  built with older rules: will be built again' : ''}${d.overrides?.length ? `  overrides: ${d.overrides.join('; ')}` : ''}`);
  }
  console.log('\nNumbers are how many of the day\'s events have something in that section.');
  // the night-before backup: videos taken down since a day was built, and what replaced them
  if (st.recheck?.error) console.log(`\nLast video recheck stopped: ${st.recheck.error}`);
  const rechecked = days.filter(d => d.recheck);
  if (rechecked.length) {
    console.log(`\nVideo recheck (last run ${rechecked[0].recheck.at.slice(0, 16).replace('T', ' ')} UTC):`);
    for (const d of rechecked) {
      const r = d.recheck;
      console.log(`  ${d.date}: ${r.checked} videos checked, ${r.removed} gone, ${r.replaced} replaced from reserve, ${r.added} found again${r.short ? `, ${r.short} NOT REPLACED` : ''}`);
      for (const e of r.events || []) {
        for (const x of e.replaced) console.log(`      ${e.title}: ${x}`);
        for (const x of e.added) console.log(`      ${e.title}: added ${x}`);
        if (e.short) console.log(`      ${e.title}: ${e.short} gone with nothing at the same level to replace them`);
      }
    }
  }
  if (SUMMARY_ONLY) return;
  for (const d of ahead.filter(x => x.built)) {
    console.log(`\n════════ ${d.date} ════════`);
    let out = '';
    try { out = execFileSync(process.execPath, [path.join(__dirname, 'check-live.js'), BASE, '--date', d.date], { encoding: 'utf8', timeout: 10 * 60000 }); }
    catch (e) { out = (e.stdout || '') + (e.stderr || ''); }
    console.log(out.replace(/^Health:.*\n/, ''));
  }
})().catch(e => { console.error(e); process.exit(1); });
