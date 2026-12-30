// Starts the real server (no Redis, no database, no API keys) and checks that it answers sensibly:
// the page loads, admin pages are locked, bad requests are refused, and nothing crashes.
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');
const http = require('node:http');

const PORT = 4300 + Math.floor(Math.random() * 500);
const KEY = 'test-admin-key';
let server, output = '';

function get(p, headers = {}, method = 'GET') {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: PORT, path: p, headers, method, timeout: 15000 }, res => {
      let body = ''; res.on('data', c => body += c); res.on('end', () => resolve({ status: res.statusCode, type: res.headers['content-type'] || '', body }));
    });
    req.on('timeout', () => req.destroy(new Error(`timeout on ${p}`)));
    req.on('error', reject);
    req.end();
  });
}

test.before(async () => {
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;            // otherwise the test runner swallows the server's output
  server = spawn(process.execPath, ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...env, PORT: String(PORT), REDIS_URL: 'redis://127.0.0.1:1', DATABASE_URL: '', PABLE_ADMIN_KEY: KEY, YOUTUBE_API_KEY: '', NYT_API_KEY: '', GUARDIAN_API_KEY: '' },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  server.stdout.on('data', d => output += d); server.stderr.on('data', d => output += d);
  for (let i = 0; i < 120; i++) {
    if (/on port/.test(output)) return;
    if (server.exitCode != null) throw new Error('server exited:\n' + output);
    await new Promise(r => setTimeout(r, 250));
  }
  throw new Error('server did not start:\n' + output);
});
test.after(() => { server?.kill(); });

test('the home page loads with the current scripts', async () => {
  const r = await get('/');
  assert.equal(r.status, 200);
  assert.match(r.type, /html/);
  assert.match(r.body, /app\.js\?v=\d+\.\d+/);
});

test('the scripts and styles are served', async () => {
  for (const f of ['/app.js', '/style.css', '/frontpage.js', '/readtools.js']) {
    const r = await get(f);
    assert.equal(r.status, 200, f);
    assert.ok(r.body.length > 1000, `${f} is nearly empty`);
  }
});

test('a page link that is not a file still opens the app', async () => {
  const r = await get('/event/3');
  assert.equal(r.status, 200);
  assert.match(r.type, /html/);
});

test('admin pages are locked without the key, open with it', async () => {
  const locked = await get('/api/videolibrary/status');
  assert.ok([401, 403].includes(locked.status), `got ${locked.status}`);
  const wrong = await get('/api/videolibrary/status', { 'x-admin-key': 'nope' });
  assert.ok([401, 403].includes(wrong.status));
  const open = await get('/api/videolibrary/status', { 'x-admin-key': KEY });
  assert.equal(open.status, 200);
  assert.ok(JSON.parse(open.body).videos > 1000);
});

test('unknown API paths answer with JSON, not the web page', async () => {
  const r = await get('/api/does-not-exist');
  assert.equal(r.status, 404);
  assert.match(r.type, /json/);
});

test('the newspaper picture relay refuses addresses that are not newspaper pages', async () => {
  for (const u of ['https://example.com/x.jpg', 'http://169.254.169.254/latest/meta-data', 'https://archive.org/download/x/../../etc/passwd']) {
    const r = await get('/api/np/img?u=' + encodeURIComponent(u));
    assert.equal(r.status, 400, u);
  }
});

test('the audio relay does not fetch arbitrary addresses', async () => {
  const r = await get('/api/audio/proxy?url=' + encodeURIComponent('http://169.254.169.254/latest/meta-data'));
  assert.ok(r.status >= 400, `got ${r.status}`);
});

test('without the cache, today\'s events and goodies fail softly', async () => {
  const ev = await get('/api/events/today');
  assert.ok(ev.status < 500 || /json/.test(ev.type), `events: ${ev.status}`);
  const g = await get('/api/goodies/0');
  assert.ok(g.status < 500 || /json/.test(g.type), `goodies: ${g.status}`);
  assert.equal(server.exitCode, null, 'server still running');
});

test('the app can be installed: manifest, icons, service worker and offline page are served', async () => {
  const m = await get('/manifest.webmanifest');
  assert.equal(m.status, 200);
  const man = JSON.parse(m.body);
  assert.equal(man.display, 'standalone');
  for (const ic of man.icons) { const r = await get(ic.src); assert.equal(r.status, 200, ic.src); assert.match(r.type, /png/); }
  assert.ok(man.icons.some(i => i.purpose === 'maskable' && i.sizes === '512x512'));
  const sw = await get('/sw.js'); assert.equal(sw.status, 200); assert.match(sw.type, /javascript/);
  const off = await get('/offline.html'); assert.equal(off.status, 200);
  const home = await get('/'); assert.match(home.body, /rel="manifest"/); assert.match(home.body, /serviceWorker/);
});

test('asset links answer with a list (empty until the Play signing key is set)', async () => {
  const r = await get('/.well-known/assetlinks.json');
  assert.equal(r.status, 200);
  assert.ok(Array.isArray(JSON.parse(r.body)));
});

test('days built ahead: status and rebuilds need the admin key, a real date and one in the coming 30 days', async () => {
  assert.ok([401, 403].includes((await get('/api/ahead/status')).status));
  assert.ok([401, 403].includes((await get('/api/ahead/build?date=2030-01-07', {}, 'POST')).status));
  assert.equal((await get('/api/ahead/build?date=2027-13-45', { 'x-admin-key': KEY }, 'POST')).status, 400);
  assert.equal((await get('/api/ahead/build?date=2001-01-01', { 'x-admin-key': KEY }, 'POST')).status, 400, 'a past day');
  assert.equal((await get('/api/ahead/build?date=2099-01-01', { 'x-admin-key': KEY }, 'POST')).status, 400, 'too far ahead');
  assert.equal((await get('/api/ahead/status', { 'x-admin-key': KEY })).status, 503, 'no Redis: says so, does not hang');
  assert.ok([401, 403].includes((await get('/api/ahead/recheck', {}, 'POST')).status));
  assert.equal((await get('/api/ahead/recheck?date=2027-99-01', { 'x-admin-key': KEY }, 'POST')).status, 400);
  const ev = await get('/api/events/today?date=2027-01-07');
  assert.ok([404, 503].includes(ev.status), 'a day not built is not built on demand');
});

test('preview days: building one needs the admin key and a real MM-DD day', async () => {
  const locked = await get('/api/preview/build?day=07-20', {}, 'POST');
  assert.ok([401, 403].includes(locked.status));
  const bad = await get('/api/preview/build?day=13-45', { 'x-admin-key': KEY }, 'POST');
  assert.equal(bad.status, 400);
  const st = await get('/api/preview/status');
  assert.equal(st.status, 200);
  assert.equal(JSON.parse(st.body).running ?? false, false);
});
