// ─── Newspapers from the Internet Archive ──────────────────────────────────
// Two collections fill the years the Library of Congress doesn't reach (it stops at 1963):
//   newspaperarchive — about 600,000 US local papers, 1964–1977 (and some earlier), cleanly named by paper and date
//   newsstand        — about 1.4 million issues from anywhere, any date, uploaded by the public (dates and languages vary)
// For each event: list the English issues printed on the event day and the few days after, keep only issues whose
// name or title carries the same date (the public uploads have many wrong dates), read each issue's per-page text,
// and keep the page where the event's words appear together. Results look like the Library of Congress ones, so the
// same newsstand and reader show them.
//
// Rights: many of these were uploaded by individuals rather than the publishers. The big national papers uploaded
// without permission (NYT, WSJ, Washington Post, USA Today …) are left out, and every issue links back to the Archive.

const fetch = require('node-fetch');
const np = require('./newspapers');
const { analyze, queryTerms } = np._test;

const UA = `PableHistoryApp/5.0 (educational${process.env.PABLE_CONTACT ? '; ' + process.env.PABLE_CONTACT : ''})`;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const enc = encodeURIComponent;
const GAP_MS = 600;
let chain = Promise.resolve();
function iaGet(url, as = 'json', timeoutMs = 60000) {
  const run = chain.then(async () => {
    let last;
    for (let t = 0; t < 2; t++) {
      try {
        const r = await fetch(url, { timeout: timeoutMs, headers: { 'User-Agent': UA } });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return as === 'json' ? await r.json() : await r.text();
      } catch (e) { last = e; await sleep(1500); }
    }
    throw last;
  });
  chain = run.catch(() => {}).then(() => sleep(GAP_MS));
  return run;
}

const BIG_NATIONAL = /new york times|wall street journal|washington post|usa today|financial times|los angeles times|the times of london|the guardian|the economist/i;
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

// Does the issue's identifier or title spell out this date? (date: 'YYYY-MM-DD')
function namesDate(doc, date) {
  const [y, m, d] = date.split('-'), mi = +m - 1, di = +d;
  const s = `${doc.identifier || ''} ${doc.title || ''}`.toLowerCase();
  const pats = [
    `${y}-${m}-${d}`, `${y}_${m}_${d}`, `${y}.${m}.${d}`, `${y}${m}${d}`, `${d}${m}${y}`, `${d}-${m}-${y}`, `${d}_${m}_${y}`,
    `${MONTHS[mi]} ${di}, ${y}`, `${MONTHS[mi]} ${di} ${y}`, `${MONTHS[mi]}-${di}-${y}`, `${di} ${MONTHS[mi]} ${y}`
  ];
  return pats.some(p => s.includes(p));
}

// "san-antonio-express-news-1977-12-31" → "San Antonio Express News"; titles are used when they read well
function paperOf(doc) {
  const t = String(doc.title || '').replace(/\s*\(\s*[\d\s,./_-]{6,}\)\s*$/, '').replace(/\s*[-–—,]?\s*(\w+ \d{1,2},? \d{4}|\d{4}[-_.]\d{2}[-_.]\d{2}|\d{8}|volume.*|vol\..*)$/i, '').trim();
  if (t.length >= 4 && !/^\d/.test(t)) return t;
  return String(doc.identifier || '').replace(/[-_]?\d{4}[-_.]?\d{2}[-_.]?\d{2}.*$/, '').replace(/[-_]+/g, ' ').replace(/\b[a-z]/g, c => c.toUpperCase()).trim();
}
function prettyDate(d) {
  const t = new Date(d + 'T00:00:00Z'); if (isNaN(t)) return d || '';
  return t.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}
const iso = d => d.toISOString().slice(0, 10);

// ── Issues printed on the event day and the next few days ─────────────────
async function issuesFor(year, month, day, days = 4) {
  const start = new Date(Date.UTC(year, month - 1, day));
  const end = new Date(start.getTime() + (days - 1) * 86400000);
  const q = `(collection:newspaperarchive OR (collection:newsstand AND language:(eng OR english OR English))) AND date:[${iso(start)} TO ${iso(end)}] AND mediatype:texts`;
  const url = `https://archive.org/advancedsearch.php?q=${enc(q)}&fl[]=identifier&fl[]=title&fl[]=date&fl[]=imagecount&fl[]=collection&rows=300&output=json`;
  const d = await iaGet(url);
  const docs = (d.response?.docs || []).map(x => ({ ...x, date: String(x.date || '').slice(0, 10) }));
  return docs.filter(x => x.date && namesDate(x, x.date) && !BIG_NATIONAL.test(x.title || x.identifier) && +(x.imagecount || 1) <= 200);
}

// Spread the checks over different papers and days, earliest first (the first reports are usually the fullest)
function pickIssues(docs, n) {
  const byPaper = new Map();
  for (const x of docs.sort((a, b) => a.date.localeCompare(b.date))) {
    const k = paperOf(x).toLowerCase();
    if (!byPaper.has(k)) byPaper.set(k, []);
    byPaper.get(k).push(x);
  }
  const lists = [...byPaper.values()], out = [];
  for (let round = 0; out.length < n && lists.some(l => l.length > round); round++)
    for (const l of lists) if (l[round] && out.length < n) out.push(l[round]);
  return out;
}

// ── The per-page text with word positions (DjVu XML) ──────────────────────
// <OBJECT … width="3420" height="5220"> … <PARAGRAPH><LINE><WORD coords="left,bottom,right,top[,…]">word</WORD> …
const xmlText = s => String(s).replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
function parsePages(xml) {
  const parts = String(xml).split('<OBJECT').slice(1);
  return parts.map(part => {
    const head = part.slice(0, part.indexOf('>'));
    const width = +(/width="(\d+)"/.exec(head) || [])[1] || 0, height = +(/height="(\d+)"/.exec(head) || [])[1] || 0;
    const words = [];
    let para = 0;
    const re = /<PARAGRAPH|<WORD coords="(\d+),(\d+),(\d+),(\d+)[^"]*"[^>]*>([^<]*)<\/WORD>/g;
    let m;
    while ((m = re.exec(part))) {
      if (!m[1]) { para++; continue; }
      const l = +m[1], b = +m[2], r = +m[3], t = +m[4];
      words.push({ text: xmlText(m[5]), key: m[5].toLowerCase().replace(/[^a-z]/g, ''), box: [l, Math.min(t, b), Math.abs(r - l), Math.abs(b - t)], para });
    }
    return { width, height, words };
  });
}

// The best place on one page where all of a query's words appear together (or null)
function scorePage(page, terms) {
  const fam = t => t.slice(0, Math.min(t.length, 6));
  const searchTerms = {};
  for (const w of page.words) {
    if (w.key.length < 3 || !terms.some(t => w.key.startsWith(fam(t)))) continue;
    (searchTerms[w.key] = searchTerms[w.key] || []).push(w.box);
  }
  return analyze({ width: page.width, height: page.height, searchTerms }, terms);
}

// The words inside the story's area, in reading order, one paragraph per block
function articleText(page, region) {
  const x0 = region.x / 100 * page.width, y0 = region.y / 100 * page.height;
  const x1 = x0 + region.w / 100 * page.width, y1 = y0 + region.h / 100 * page.height;
  const paras = new Map();
  for (const w of page.words) {
    const cx = w.box[0] + w.box[2] / 2, cy = w.box[1] + w.box[3] / 2;
    if (cx < x0 || cx > x1 || cy < y0 || cy > y1) continue;
    if (!paras.has(w.para)) paras.set(w.para, []);
    paras.get(w.para).push(w.text);
  }
  return [...paras.values()].map(ws => ws.join(' ').replace(/-\s+(?=[a-z])/g, '')).filter(t => t.length > 25).join('\n\n').slice(0, 12000);
}

// The Archive's page pictures: add _w1200.jpg (or another width) to get the page at that width
const pageOf = (id, n) => `https://archive.org/download/${id}/page/n${n}`;

// Check one issue: which pages report the event?
async function checkIssue(doc, queries, debug, evDate = '') {
  const meta = await iaGet(`https://archive.org/metadata/${enc(doc.identifier)}`);
  const file = (meta.files || []).find(f => /_djvu\.xml$/.test(f.name));
  if (!file) { debug?.push(`  ${doc.identifier}: no page text`); return null; }
  const xml = await iaGet(`https://archive.org/download/${enc(doc.identifier)}/${file.name.split('/').map(enc).join('/')}`, 'text', 90000);
  const pages = parsePages(xml);
  const hits = [];
  pages.forEach((p, n) => {
    for (const terms of queries) {
      const a = scorePage(p, terms);
      if (a) { hits.push({ n, a, terms }); break; }
    }
  });
  if (!hits.length) { debug?.push(`  ${doc.identifier}: ${pages.length} pages, no page reports it`); return null; }
  hits.sort((x, y) => y.a.score - x.a.score || x.n - y.n);
  const best = hits[0];
  // the whole issue to flip through, opening on the page that reports the event
  const order = pages.map((_, n) => n);
  const place = String(meta.metadata?.coverage || meta.metadata?.location || '').split(/[;|]/)[0].trim();
  debug?.push(`  keep ${doc.identifier}: page ${best.n + 1} of ${pages.length} (${hits.length} pages mention it)`);
  return {
    article: articleText(pages[best.n], best.a.region),
    pages: order.map(n => pageOf(doc.identifier, n)),
    page: order.indexOf(best.n),
    url: `https://archive.org/details/${doc.identifier}/page/n${best.n}`,
    paper: paperOf(doc), place, date: prettyDate(doc.date), isoDate: doc.date, snippet: '',
    pageImg: pageOf(doc.identifier, best.n), hl: best.a.hl, region: null,
    score: best.a.score + (best.n === 0 ? 4 : 0) + (doc.date > evDate ? 3 : 0), terms: best.terms, source: 'the Internet Archive'
  };
}

// ── Public ────────────────────────────────────────────────────────────────
// ev: { year, month, day, title, text, people } — the same arguments as newspapers.newspapersFor
async function iaPapersFor(ev, { max = 6, checks = 12, debug = null } = {}) {
  const year = +ev.year;
  if (!(year >= 1900) || !ev.month || !ev.day) return [];
  const queries = queryTerms(ev);
  debug?.push(`queries: ${JSON.stringify(queries)}`);
  if (!queries.length) return [];
  let docs = [];
  try { docs = await issuesFor(year, +ev.month, +ev.day); } catch (e) { debug?.push(`search: ${e.message}`); return []; }
  const pick = pickIssues(docs, checks);
  debug?.push(`${docs.length} dated English issues, checking ${pick.length}`);
  const evDate = `${year}-${String(ev.month).padStart(2, '0')}-${String(ev.day).padStart(2, '0')}`;
  const found = [];
  for (const doc of pick) {
    if (found.length >= max) break;
    try { const p = await checkIssue(doc, queries, debug, evDate); if (p) found.push(p); }
    catch (e) { debug?.push(`  ${doc.identifier}: ${e.message}`); }
  }
  return found.sort((a, b) => b.score - a.score || a.isoDate.localeCompare(b.isoDate));
}

module.exports = { iaPapersFor, _test: { namesDate, paperOf, parsePages, scorePage, articleText, pickIssues } };
