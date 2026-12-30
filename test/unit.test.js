// Pable's automated tests — the parts that decide what people see, run without the internet.
// Run with:  npm test
const test = require('node:test');
const assert = require('node:assert/strict');

// ─── Which events make the day ─────────────────────────────────────────────
test('event kinds: each kind of story is recognised', () => {
  const { kindOf } = require('../eventkinds');
  const k = (text, title = '', description = '') => kindOf({ text, pages: [{ title, description }] });
  assert.equal(k('World War II: Battle of the Bulge begins', 'Battle_of_the_Bulge', 'German offensive'), 'war');
  assert.equal(k('Jeffrey Dahmer is arrested in Milwaukee', 'Jeffrey_Dahmer', 'American serial killer'), 'crime');
  assert.equal(k('Disneyland opens in Anaheim', 'Disneyland', 'Theme park in California'), 'openings');
  assert.equal(k('The Hindenburg catches fire', 'Hindenburg_disaster', '1937 airship accident'), 'disaster');
  assert.equal(k('Apollo 11 lands on the Moon', 'Apollo_11', 'First crewed Moon landing'), 'science');
  assert.equal(k('The Green Bay Packers win the first Super Bowl', 'Super_Bowl_I', ''), 'sports');
  assert.equal(k('Steamboat Willie premieres', 'Steamboat_Willie', '1928 animated short film'), 'culture');
  assert.equal(k('Elizabeth II becomes the oldest British monarch', 'Elizabeth_II', 'Queen of the United Kingdom'), 'politics');
  assert.equal(kindOf({ kind: 'crime', text: 'A treaty is signed' }), 'crime', 'a hand-picked kind wins');
});

test('event kinds: the first five on the page are all different kinds', () => {
  const { diversifyTop } = require('../eventkinds');
  const ev = (kind, n) => ({ kind, n });
  const list = [ev('war', 1), ev('war', 2), ev('politics', 3), ev('war', 4), ev('crime', 5), ev('culture', 6), ev('science', 7), ev('war', 8)];
  const out = diversifyTop(list, 5);
  assert.deepEqual(out.slice(0, 5).map(e => e.kind), ['war', 'politics', 'crime', 'culture', 'science']);
  assert.equal(out.length, list.length, 'nothing is lost');
});

test('main article: the specific event, not the planet or the whole war', () => {
  const { withMainPage, warOf } = require('../mainpage');
  const ev = withMainPage({
    year: '1966', text: 'Astronomer Richard Walker discovers Epimetheus, a moon of Saturn.',
    pages: [
      { title: 'Saturn', description: 'Sixth planet from the Sun', extract: 'Saturn is the sixth planet from the Sun.' },
      { title: 'Epimetheus_(moon)', description: 'Moon of Saturn', extract: 'Epimetheus is an inner satellite of Saturn, discovered in 1966.' }
    ]
  });
  assert.equal(ev.pages[0].title, 'Epimetheus_(moon)');
  assert.equal(typeof warOf, 'function');
});

test('impact: a whole war as the main article counts as backdrop, its start or end does not', () => {
  const { kindFactor } = require('../impact')._test;
  const ww1 = { title: 'World_War_I', description: 'Global war from 1914 to 1918' };
  assert.equal(kindFactor(ww1, 'World War I: Serbian army recaptures Belgrade'), 0.45);
  assert.equal(kindFactor(ww1, 'World War I: Germany declares war on Russia'), 1);
  assert.equal(kindFactor({ title: 'Battle_of_Verdun', description: '1916 battle' }, ''), 1);
  assert.ok(kindFactor({ title: 'Albania', description: 'Country in Southeastern Europe' }, '') < 1);
});

// ─── The hand-picked calendar ──────────────────────────────────────────────
test('calendar: every entry is well formed', () => {
  const cal = require('../data/event-calendar.json').events;
  const { KINDS } = require('../eventkinds');
  assert.ok(cal.length >= 40);
  for (const c of cal) {
    assert.match(c.date, /^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/, `${c.title}: date`);
    assert.ok(Number.isInteger(c.year) && c.year > 0 && c.year <= new Date().getFullYear(), `${c.title}: year`);
    assert.ok(c.title && c.text && c.text.length > 20, `${c.title}: title and text`);
    assert.ok(KINDS.includes(c.kind), `${c.title}: kind ${c.kind}`);
  }
});

test('calendar: the date check accepts the ways Wikipedia writes a date, and nothing else', () => {
  const { givesDate } = require('../moreevents')._test;
  assert.ok(givesDate('On July 22, 1991, Dahmer was arrested', 1991, 7, 22));
  assert.ok(givesDate('on 31 August 1888 the body', 1888, 8, 31));
  assert.ok(givesDate('held from August 15 to 18, 1969 at', 1969, 8, 15));
  assert.ok(givesDate('held August 15–18, 1969', 1969, 8, 15));
  assert.ok(givesDate('On July\u00a08, 1947, the', 1947, 7, 8), 'non-breaking space');
  assert.ok(givesDate('June 22nd, 1938', 1938, 6, 22));
  assert.ok(!givesDate('July 23, 1991', 1991, 7, 22), 'wrong day');
  assert.ok(!givesDate('July 22, 1992', 1991, 7, 22), 'wrong year');
  assert.ok(!givesDate('July 220, 1991', 1991, 7, 22));
});

// ─── Newspapers ────────────────────────────────────────────────────────────
test('newspapers: search words always include a name, not just "battle" or "american"', () => {
  const { queryTerms } = require('../newspapers')._test;
  const qs = queryTerms({ title: 'Assassination of Abraham Lincoln', text: 'President Lincoln is shot', people: ['Abraham Lincoln'] });
  assert.ok(qs.length >= 1);
  for (const q of qs) assert.ok(q.includes('lincoln'), JSON.stringify(q));
  assert.deepEqual(queryTerms({ title: 'Apollo 11', text: 'Neil Armstrong and Buzz Aldrin walk on the Moon', people: ['Neil Armstrong'] })[0], ['armstrong', 'apollo']);
});

test('newspapers: a story is found only where its words appear together', () => {
  const { analyze } = require('../newspapers')._test;
  const page = { width: 1000, height: 1000, searchTerms: { lincoln: [[100, 100, 50, 10], [120, 140, 50, 10]], assassinated: [[160, 120, 60, 10]] } };
  const a = analyze(page, ['lincoln', 'assassination']);
  assert.ok(a && a.hl.length === 3 && a.region.w > 0);
  const apart = { width: 1000, height: 1000, searchTerms: { lincoln: [[50, 50, 50, 10]], assassinated: [[900, 900, 60, 10]] } };
  assert.equal(analyze(apart, ['lincoln', 'assassination']), null);
});

test('Internet Archive papers: only issues whose name carries the date', () => {
  const { namesDate, paperOf } = require('../iapapers')._test;
  assert.ok(namesDate({ identifier: 'san-antonio-express-news-1977-12-31' }, '1977-12-31'));
  assert.ok(namesDate({ identifier: 'SERIAL_5.2007.12.20', title: 'Bethel Citizen, December 20, 2007' }, '2007-12-20'));
  assert.ok(namesDate({ identifier: 'express-20071221' }, '2007-12-21'));
  assert.ok(!namesDate({ identifier: '1913-may-12-atlanta-journal', title: '1913 May 12 Atlanta Journal' }, '1013-05-12'), 'misdated upload');
  assert.equal(paperOf({ title: 'Lompoc Record (1969-07-21)' }), 'Lompoc Record');
  assert.equal(paperOf({ title: 'x', identifier: 'san-antonio-express-news-1977-12-31' }), 'San Antonio Express News');
});

test('Internet Archive papers: the page with the story is found and its words marked', () => {
  const { parsePages, scorePage, articleText } = require('../iapapers')._test;
  const w = (x, y, t) => `<WORD coords="${x},${y + 40},${x + 200},${y}">${t}</WORD>`;
  const xml = `<OBJECT width="3400" height="5000"><PARAGRAPH><LINE>${w(100, 100, 'Weather')}</LINE></PARAGRAPH></OBJECT>`
    + `<OBJECT width="3400" height="5000"><PARAGRAPH><LINE>${w(500, 800, 'ARMSTRONG')}${w(720, 800, 'WALKS')}${w(900, 800, 'ON')}</LINE>`
    + `<LINE>${w(500, 860, 'the')}${w(720, 860, 'moon')}${w(900, 860, 'Apollo')}</LINE><LINE>${w(720, 920, 'Armstrong,')}</LINE></PARAGRAPH></OBJECT>`;
  const pages = parsePages(xml);
  assert.equal(pages.length, 2);
  assert.equal(scorePage(pages[0], ['armstrong', 'apollo']), null);
  const a = scorePage(pages[1], ['armstrong', 'apollo']);
  assert.ok(a && a.hl.length >= 3);
  assert.match(articleText(pages[1], a.region), /ARMSTRONG WALKS ON the moon Apollo/);
});

test('Internet Archive papers: the big national papers are left out, each issue checked once', async () => {
  const Module = require('module'), orig = Module._load;
  const asked = [];
  Module._load = function (r, ...a) {
    if (r === 'node-fetch') return async u => {
      asked.push(u);
      const body = u.includes('advancedsearch') ? { response: { docs: [
        { identifier: 'nyt-1969-07-21', title: 'The New York Times - July 21, 1969', date: '1969-07-21T00:00:00Z' },
        { identifier: 'lompoc-record-1969-07-21', title: 'Lompoc Record (1969-07-21)', date: '1969-07-21T00:00:00Z' }] } }
        : u.includes('/metadata/') ? { files: [{ name: 'lompoc-record-1969-07-21_djvu.xml' }], metadata: {} }
        : '<OBJECT width="100" height="100"></OBJECT>';
      return { ok: true, status: 200, json: async () => body, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) };
    };
    return orig.call(this, r, ...a);
  };
  try {
    delete require.cache[require.resolve('../iapapers')];
    const { iaPapersFor } = require('../iapapers');
    const debug = [];
    await iaPapersFor({ year: 1969, month: 7, day: 20, title: 'Apollo 11', text: 'Armstrong walks on the Moon', people: ['Neil Armstrong'] }, { debug });
    assert.ok(!asked.some(u => u.includes('nyt-1969')), 'NYT upload not opened');
    assert.equal(asked.filter(u => u.includes('/metadata/lompoc')).length, 1);
  } finally { Module._load = orig; delete require.cache[require.resolve('../iapapers')]; }
});

test('New York Times: pictures from both the old and new article formats', () => {
  const { imageOf } = require('../nyt')._test;
  assert.equal(imageOf({ multimedia: { thumbnail: { url: 'https://x/t.jpg' } } }), 'https://x/t.jpg');
  assert.equal(imageOf({ multimedia: [{ subtype: 'thumbnail', url: 'images/a.jpg' }] }), 'https://www.nytimes.com/images/a.jpg');
  assert.equal(imageOf({}), null);
});

// ─── Newsreels, films, maps ────────────────────────────────────────────────
test('newsreels: the year is read from the film title', () => {
  const { yearFromTitle } = require('../newsreels');
  assert.equal(yearFromTitle('Coronation Of Queen Elizabeth II (1953)'), 1953);
  assert.equal(yearFromTitle('SYND 15/12/41 PEARL HARBOR'), 1941);
  assert.equal(yearFromTitle('Untitled reel'), null);
});

test('films: History Buffs breakdowns are matched to the film in the title', () => {
  const { filmsFor, filmInTitle } = require('../films');
  const films = filmsFor(1863, 'The American Civil War: Battle of Gettysburg');
  assert.ok(Array.isArray(films));
  if (films.length) assert.ok(filmInTitle(`History Buffs: ${films[0].title}`, films));
  assert.equal(filmInTitle('Something unrelated entirely', films), null);
});

test('Then vs Now: older events look further back for maps', () => {
  const { windowFor } = require('../historicmaps');
  assert.ok(windowFor(1200).before > windowFor(1900).before);
});

// ─── Videos and money ──────────────────────────────────────────────────────
test('video library: saved videos load, and hand-picked Civil War videos come back for 1862', () => {
  const { library, curatedFor } = require('../videolibrary');
  const lib = library();
  assert.ok(lib.videos.length > 1000, `only ${lib.videos.length} videos`);
  const c = curatedFor({ year: 1862, wars: ['American Civil War'], text: 'American Civil War: General Grant issues General Order No. 11' });
  assert.ok(c.cooking.length >= 5, 'Tasting History Civil War episodes');
  assert.ok(c.cooking.every(v => v.rank === 30));
  const none = curatedFor({ year: 1700, wars: [], text: 'A treaty is signed' });
  assert.equal(none.cooking.length + none.fun.length + none.videos.length, 0);
});

test('money: coin purses are not coins, banknotes in the art are money', () => {
  const S = require('../sources')._test;
  assert.equal(S.artCategory({ caption: 'Drie-muntenset · Europeana', source: 'Europeana' }), 'money');
  assert.equal(S.artCategory({ caption: '1862 one dollar banknote', source: 'Europeana' }), 'money');
  assert.notEqual(S.artCategory({ caption: 'Coin purse with beadwork', source: 'Met' }), 'money');
  assert.notEqual(S.artCategory({ caption: 'Portrait of a banker counting coins', source: 'Met' }), 'money');
});

test('era check: videos about a different era are rejected', () => {
  const { eraConflict } = require('../sources');
  assert.equal(eraConflict('World War II: D-Day in colour', 1862), true);
  assert.equal(eraConflict('Life in the 1860s', 1862), false);
});

// ─── Who else was alive ────────────────────────────────────────────────────
test('who else was alive: the same seed gives the same picks, different seeds vary', () => {
  const { seeded } = require('../contemporaries')._test;
  const a = seeded('1862-12-17-x'), b = seeded('1862-12-17-x'), c = seeded('1862-12-17-y');
  const run = r => [r(), r(), r()].join();
  assert.equal(run(a), run(b));
  assert.notEqual(run(seeded('1862-12-17-x')), run(c));
});

// ─── Found in the browser test, December 21 ────────────────────────────────
test('main article: Apollo 8, not the launch site; Emma Goldman, not anarchism', () => {
  const { withMainPage } = require('../mainpage');
  const apollo = withMainPage({ year: 1968, text: 'Apollo program: Apollo 8 is launched from the Kennedy Space Center, placing its crew on a lunar trajectory.', pages: [
    { title: 'Apollo_program', description: '1961–1972 American crewed lunar exploration program', extract: 'The Apollo program landed the first humans on the Moon in 1969.' },
    { title: 'Apollo_8', description: 'First crewed space mission to orbit the Moon', extract: 'Apollo 8 was the first crewed spacecraft to reach the Moon.' },
    { title: 'Kennedy_Space_Center', description: 'NASA launch facility in Florida', extract: 'Since 1968, KSC has been NASA\'s primary launch center.' },
    { title: 'Moon', description: 'Natural satellite orbiting Earth', extract: 'The Moon is the only natural satellite of Earth.' }] });
  assert.equal(apollo.pages[0].title, 'Apollo_8');
  const goldman = withMainPage({ year: 1919, text: 'American anarchist Emma Goldman is deported to Russia.', pages: [
    { title: 'Anarchism', description: 'Political philosophy and movement', extract: 'Anarchism is a political philosophy.' },
    { title: 'Emma_Goldman', description: 'Russian-born anarchist (1869–1940)', extract: 'Emma Goldman was a Russian-born anarchist.' }] });
  assert.equal(goldman.pages[0].title, 'Emma_Goldman');
});

test('event kinds: a conference opening is politics, not an opening like a park or bridge', () => {
  const { kindOf } = require('../eventkinds');
  assert.equal(kindOf({ text: 'The Geneva Conference on the Arab–Israeli conflict opens.', pages: [{ title: 'Geneva_Conference_(1973)', description: 'Peace conference' }] }), 'politics');
  assert.equal(kindOf({ text: 'Disneyland opens in Anaheim', pages: [{ title: 'Disneyland', description: 'Theme park in California' }] }), 'openings');
  assert.equal(kindOf({ text: 'A bomb explodes on board Pan Am Flight 103', pages: [{ title: 'Pan_Am_Flight_103', description: '1988 aircraft bombing over Scotland' }] }), 'crime');
});

test('more events: nothing already on Wikipedia\'s list is added twice, however the title is written', async () => {
  const Module = require('module'), orig = Module._load;
  const stub = { note() {}, _lib: {
    getJSON: async u => { const t = decodeURIComponent(u.split(/summary\/|titles=/)[1]).replace(/_/g, ' '); return u.includes('summary') ? { title: t, type: 'standard', extract: t + ' was a thing that happened.' } : { query: { pages: [{ extract: '' }] } }; },
    sparql: async q => q.includes('Q744913') ? [
      { article: { value: 'https://en.wikipedia.org/wiki/Pan_Am_Flight_103' }, date: { value: '1988-12-21T00:00:00Z' }, links: { value: '60' } },
      { article: { value: 'https://en.wikipedia.org/wiki/Martinair_Flight_495' }, date: { value: '1992-12-21T00:00:00Z' }, links: { value: '20' } }]
      : q.includes('Q5916') ? [{ article: { value: 'https://en.wikipedia.org/wiki/Apollo_8' }, date: { value: '1968-12-21T00:00:00Z' }, links: { value: '80' } }] : [] } };
  Module._load = function (r, ...a) { return /(^|\/)sources$/.test(r) ? stub : orig.call(this, r, ...a); };
  try {
    delete require.cache[require.resolve('../moreevents')];
    const { moreEvents } = require('../moreevents');
    const existing = [{ text: 'x', pages: [{ title: 'Apollo_program' }, { title: 'Apollo_8' }] }, { text: 'y', pages: [{ title: 'Pan_Am_Flight_103' }] }];
    const added = await moreEvents(12, 21, existing);
    assert.deepEqual(added.map(e => e.pages[0].title), ['Martinair Flight 495']);
  } finally { Module._load = orig; delete require.cache[require.resolve('../moreevents')]; }
});

test('videos: songs and trailers named after the event are left out', () => {
  const { NOT_HISTORY_VIDEO: re } = require('../sources')._test;
  assert.ok(re.test("SKYND - 'John Wayne Gacy' (Official Video)"));
  assert.ok(re.test('Some Band - Lizzie Borden (Lyric Video)'));
  assert.ok(re.test('Conversations with a Killer | Official Trailer | Netflix'));
  assert.ok(!re.test('John Wayne Gacy Jr: The Killer Clown'));
  assert.ok(!re.test('The Truth About John Wayne Gacy: A Graveyard Under His House'));
});

test('money: things in the coin categories that are not money are left out', () => {
  const { NOT_MONEY_THING: re } = require('../sources')._test;
  assert.ok(re.test('Holter Monitor'));
  assert.ok(!re.test('1FrancMonaco1978face'));
  assert.ok(!re.test('1978 dollar obv'));
});

test('saved search library: without a database it quietly finds nothing', async () => {
  const saved = process.env.DATABASE_URL; delete process.env.DATABASE_URL;
  try {
    const vf = require('../videofinds');
    assert.deepEqual(await vf.lookup(['Pan Am Flight 103']), []);
    assert.equal(await vf.remember([{ id: 'x', title: 'y' }]), 0);
  } finally { if (saved) process.env.DATABASE_URL = saved; }
});

// ─── Found in the live check, December 22 ──────────────────────────────────
test('main article: the V-2 rocket, not Hitler; Vespasian, not the year AD 69', () => {
  const { withMainPage } = require('../mainpage');
  const v2 = withMainPage({ year: 1942, text: 'World War II: Adolf Hitler signs the order to develop the V-2 rocket as a weapon.', pages: [
    { title: 'Adolf_Hitler', description: 'Dictator of Germany from 1933 to 1945', extract: 'Adolf Hitler was an Austrian-born German politician.' },
    { title: 'V-2_rocket', description: 'German long-range ballistic missile', extract: 'The V-2 was the world\'s first long-range guided ballistic missile.' }] });
  assert.equal(v2.pages[0].title, 'V-2_rocket');
  const ad69 = withMainPage({ year: 69, text: 'Vespasian is proclaimed Emperor of Rome; his predecessor, Vitellius, attempts to abdicate.', pages: [
    { title: 'AD_69', description: 'Calendar year', extract: 'AD 69 was a common year.' },
    { title: 'Vespasian', description: 'Roman emperor from AD 69 to 79', extract: 'Vespasian was Roman emperor from 69 to 79.' }] });
  assert.equal(ad69.pages[0].title, 'Vespasian');
  const gacy = withMainPage({ year: 1978, text: 'Police arrest John Wayne Gacy at his home near Chicago.', pages: [
    { title: 'John_Wayne_Gacy', description: 'American serial killer (1942–1994)', extract: 'John Wayne Gacy was an American serial killer.' },
    { title: 'Chicago', description: 'City in Illinois, United States', extract: 'Chicago is a city.' }] });
  assert.equal(gacy.pages[0].title, 'John_Wayne_Gacy', 'a person who is the story stays first');
});

test('event kinds: fires, violence and armies taking a city', () => {
  const { kindOf } = require('../eventkinds');
  assert.equal(kindOf({ text: 'The Library of Congress in Washington, D.C., burns.', pages: [{ title: 'Library_of_Congress', description: 'US Congress research library' }] }), 'disaster');
  assert.equal(kindOf({ text: 'ZANU and ZAPU reach an agreement that ends the violence in the Matabeleland region known as the Gukurahundi.', pages: [{ title: 'Gukurahundi', description: 'Civil conflict and genocide in Zimbabwe (1982–87)' }] }), 'war');
  assert.equal(kindOf({ text: 'The forces of the Catholic Monarchs, Ferdinand and Isabella, take control of Almería.', pages: [{ title: 'Catholic_Monarchs_of_Spain' }] }), 'war');
});

test('New York Times: only articles that mention the event\'s own words', () => {
  const { keyWords, mentions } = require('../nyt')._test;
  const w = keyWords('World War II: Battle of the Bulge: German troops demand the surrender of United States troops at Bastogne, Belgium, prompting the famous one word reply by Brigadier General Anthony McAuliffe: "Nuts!"', ['Battle of the Bulge']);
  assert.ok(w.includes('bastogne') && w.includes('mcauliffe'));
  assert.ok(!w.includes('anthony') && !w.includes('general') && !w.includes('united'));
  assert.ok(mentions({ headline: { main: 'Nazis Ring Bastogne; Garrison Refuses to Yield' } }, w));
  assert.ok(!mentions({ headline: { main: "MacArthur's Next Step; In Luzon Invasion Our Forces Face Hazards" } }, w));
});

// ─── Found in the browser test, December 22 (afternoon) ────────────────────
test('money: early events in the Roman world get Roman or Byzantine coins from the ANS', () => {
  const { ansAncientDept } = require('../sources')._test;
  assert.equal(ansAncientDept({ year: 401, text: 'Pope Innocent I succeeds Pope Anastasius I', places: [], eventNames: ['Pope Innocent I'], peopleNames: [] }), 'Roman');
  assert.equal(ansAncientDept({ year: 1204, text: 'Crusaders sack Constantinople', places: [], eventNames: [], peopleNames: [] }), 'Byzantine');
  assert.equal(ansAncientDept({ year: 880, text: 'Luoyang is captured by rebel leader Huang Chao', places: ['China'], eventNames: ['Luoyang'], peopleNames: [] }), null);
});

test('keyboard: the title screen, event cards and wax seal can be opened without a mouse', () => {
  const fs = require('fs'), path = require('path');
  const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  const app = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
  assert.match(html, /id="splash-enter"[^>]*role="button"[^>]*tabindex="0"/);
  assert.match(app, /class="event-card"[^>]*role="button"[^>]*tabindex="0"/);
  assert.match(app, /id="wax-seal"[^>]*role="button"[^>]*tabindex="0"/);
});

// ─── Never on Pable ────────────────────────────────────────────────────────
test('never on Pable: Mein Kampf, Nazi speeches and propaganda are removed everywhere; histories of the era stay', () => {
  const { isBlocked, scrub } = require('../blocked');
  const t = title => isBlocked({ title });
  for (const bad of ["Adolf Hitler's Mein Kampf - Complete Audio Book mp3", "Speeches from Hitler's Germany", 'Hitler Speech 1939 (English subtitles)',
    'Goebbels speech: Total War', 'Die Deutsche Wochenschau Nr. 712', 'Triumph of the Will (1935) full film', 'Horst-Wessel-Lied',
    'Waffen-SS march', 'Speech by Adolf Hitler at the Reichstag', 'Nazi propaganda film about the Eastern Front'])
    assert.ok(t(bad), bad);
  for (const ok of ['The Rise of Adolf Hitler | Documentary', 'Battle of the Bulge | Movietone Moment', 'How Nazi Propaganda Worked',
    'Hitler orders the V-2 rocket', 'The Nuremberg Trials', 'World War II: The Fall of Berlin', 'Churchill speech: We shall fight on the beaches'])
    assert.ok(!t(ok), ok);
  const g = { youtubeVideos: [{ title: 'Hitler speech 1933' }, { title: 'The Battle of the Bulge' }],
    archiveAudio: [{ title: "Adolf Hitler's Mein Kampf - Complete Audio Book mp3" }],
    music: { videos: [{ title: 'Horst-Wessel-Lied (Nazi anthem)' }, { title: 'Glenn Miller - In the Mood' }] },
    books: [{ title: 'Mein Kampf', author: 'Adolf Hitler' }, { title: 'The Rise and Fall of the Third Reich', author: 'William L. Shirer' }] };
  scrub(g);
  assert.deepEqual(g.youtubeVideos.map(v => v.title), ['The Battle of the Bulge']);
  assert.equal(g.archiveAudio.length, 0);
  assert.deepEqual(g.music.videos.map(v => v.title), ['Glenn Miller - In the Mood']);
  assert.deepEqual(g.books.map(b => b.title), ['The Rise and Fall of the Third Reich']);
});

// ─── Found in the live check, December 23 ──────────────────────────────────
test('main article: the specific treaty, the tribunal, the kingdom — not "Treaty", a prison or a doctrine', () => {
  const { withMainPage } = require('../mainpage');
  const treaty = withMainPage({ year: 1936, text: 'Colombia becomes a signatory to the Buenos Aires copyright treaty.', pages: [
    { title: 'Colombia', description: 'Country in South America', extract: 'Colombia is a country.' },
    { title: 'Treaty', description: 'Express agreement between nations under international law', extract: 'A treaty is a formal agreement.' },
    { title: 'Buenos_Aires_Convention', description: '1910 North American multi-lateral agreement regarding copyrights', extract: 'The Buenos Aires Convention is a copyright treaty signed in 1910.' },
    { title: 'Copyright', description: 'Legal concept regulating rights of a creative work', extract: 'Copyright is a type of intellectual property.' }] });
  assert.equal(treaty.pages[0].title, 'Buenos_Aires_Convention');
  const sugamo = withMainPage({ year: 1948, text: 'Seven Japanese military and political leaders convicted of war crimes by the International Military Tribunal for the Far East are executed by Allied occupation authorities at Sugamo Prison in Tokyo, Japan.', pages: [
    { title: 'Japan', description: 'Country in East Asia', extract: 'Japan is an island country.' },
    { title: 'Sugamo_Prison', description: 'Former prison in Tokyo, Japan', extract: 'Sugamo Prison was a prison in Tokyo.' },
    { title: 'International_Military_Tribunal_for_the_Far_East', description: 'Post–World War II war crimes trials', extract: 'The tribunal was convened in 1946.' }] });
  assert.equal(sugamo.pages[0].title, 'International_Military_Tribunal_for_the_Far_East');
  const arian = withMainPage({ year: 484, text: 'The Arian Vandal Kingdom ceases its persecution of Nicene Christianity.', pages: [
    { title: 'Arianism', description: 'Christological doctrine attributed to Arius', extract: 'Arianism is a doctrine.' },
    { title: 'Vandal_Kingdom', description: 'Germanic-Iranic Kingdom in North Africa', extract: 'The Vandal Kingdom was a Germanic kingdom.' },
    { title: 'Nicene_Christianity', description: 'Denominations adhering to the Nicene Creed', extract: 'Nicene Christianity.' }] });
  assert.equal(arian.pages[0].title, 'Vandal_Kingdom');
});

test('event kinds: a battle, or anything filed under a war, is war', () => {
  const { kindOf } = require('../eventkinds');
  assert.equal(kindOf({ text: 'World War I: During the Battle of Sarikamish, Ottoman forces mistook one another for Russian troops. The following friendly fire incident leaves 2,000 Ottomans dead.', pages: [{ title: 'Battle_of_Sarikamish', description: 'Battle between Russia and the Ottoman Empire' }] }), 'war');
  assert.equal(kindOf({ text: 'Korean War: General Walton Walker dies in a jeep accident.', pages: [{ title: 'Korean_War' }] }), 'war');
  assert.equal(kindOf({ text: 'The Hindenburg catches fire', pages: [{ title: 'Hindenburg_disaster', description: '1937 airship accident' }] }), 'disaster');
});

test('videos: Wikipedia\'s brackets are not searched as if they were part of the name', () => {
  const { searchName } = require('../sources')._test;
  assert.equal(searchName('Emma (novel)'), '"Emma" novel');
  assert.equal(searchName('1 World Trade Center (1970–2001)'), '"1 World Trade Center"');
  assert.equal(searchName('Battle of the Bulge'), '"Battle of the Bulge"');
});

// ─── Found in the preview days, December 23 (07-20, 07-22, 11-22) ──────────
test('main article: JFK\'s assassination, Aung San Suu Kyi, the Battle of Cape Finisterre, the Siege of Jerusalem', () => {
  const { withMainPage } = require('../mainpage');
  const jfk = withMainPage({ year: 1963, text: 'U.S. President John F. Kennedy is assassinated and Texas Governor John Connally is seriously wounded by Lee Harvey Oswald.', pages: [
    { title: 'John_F._Kennedy', description: 'President of the United States from 1961 to 1963', extract: 'x' },
    { title: 'Lee_Harvey_Oswald', description: 'Assassin of John F. Kennedy (1939–1963)', extract: 'Lee Harvey Oswald was a U.S. Marine veteran who assassinated Kennedy on November 22, 1963.' },
    { title: 'Assassination_of_John_F._Kennedy', description: '1963 assassination in Dallas, Texas', extract: 'John F. Kennedy was assassinated on November 22, 1963, in Dallas.' },
    { title: 'Texas', description: 'U.S. state', extract: 'x' }] });
  assert.equal(jfk.pages[0].title, 'Assassination_of_John_F._Kennedy');
  const burma = withMainPage({ year: 1989, text: "Burma's ruling junta puts opposition leader Aung San Suu Kyi under house arrest.", pages: [
    { title: 'Myanmar', description: 'Country in Southeast Asia', extract: 'x' },
    { title: 'Aung_San_Suu_Kyi', description: 'Burmese politician (born 1945)', extract: 'x' }] });
  assert.equal(burma.pages[0].title, 'Aung_San_Suu_Kyi');
  const fin = withMainPage({ year: 1805, text: 'Napoleonic Wars: War of the Third Coalition: Battle of Cape Finisterre: An inconclusive naval action is fought.', pages: [
    { title: 'Napoleonic_Wars', description: '1803–1815 series of wars led by Napoleon', extract: 'x' },
    { title: 'War_of_the_Third_Coalition', description: '1805–1806 conflict during the Napoleonic Wars', extract: 'The War of the Third Coalition was a European conflict spanning 1805 to 1806.' },
    { title: 'Battle_of_Cape_Finisterre_(1805)', description: '1805 battle of the War of the Third Coalition', extract: 'The Battle of Cape Finisterre was fought on 22 July 1805.' }] });
  assert.equal(fin.pages[0].title, 'Battle_of_Cape_Finisterre_(1805)');
  const titus = withMainPage({ year: 70, text: 'Siege of Jerusalem: Titus, son of emperor Vespasian, storms the Fortress of Antonia north of the Temple Mount.', pages: [
    { title: 'AD_70', description: 'Calendar year', extract: 'x' },
    { title: 'Siege_of_Jerusalem_(70_CE)', description: 'Part of the First Jewish–Roman War', extract: 'The siege of Jerusalem in 70 CE.' },
    { title: 'Titus', description: 'Roman emperor from AD 79 to 81', extract: 'x' }] });
  assert.equal(titus.pages[0].title, 'Siege_of_Jerusalem_(70_CE)');
});

test('event kinds: a stampede is a disaster; a junta arresting an opposition leader is politics', () => {
  const { kindOf } = require('../eventkinds');
  assert.equal(kindOf({ text: 'During the Cambodian water festival, a stampede in Koh Pich, Phnom Penh, kills 347 people.', pages: [{ title: 'Phnom_Penh_stampede', description: '2010 crowd crush in Phnom Penh' }] }), 'disaster');
  assert.equal(kindOf({ text: "Burma's ruling junta puts opposition leader Aung San Suu Kyi under house arrest.", pages: [{ title: 'Aung_San_Suu_Kyi', description: 'Burmese politician (born 1945)' }] }), 'politics');
});

// Real "On this day" entries from the 15-day preview run (Dec 23): the article each event should lead with
test('main article: the real cases from the preview runs', () => {
  const { withMainPage } = require('../mainpage');
  for (const c of require('./fixtures/mainpage-cases.json')) {
    const ev = withMainPage({ year: c.year, text: c.text, pages: c.pages.map(([title, description, extract]) => ({ title, description, extract })) });
    assert.equal(ev.pages[0].title, c.want, c.text);
  }
});

test('event kinds: the real cases from the preview runs', () => {
  const { kindOf } = require('../eventkinds');
  for (const c of require('./fixtures/kind-cases.json'))
    assert.equal(kindOf({ text: c.text, pages: [{ title: c.title, description: c.description }] }), c.want, c.text);
});

test('main article: what a company caused, not the company (the oil spill, not Exxon)', () => {
  const { withMainPage } = require('../mainpage');
  const { kindOf } = require('../eventkinds');
  const ev = withMainPage({ year: 1989, text: 'An Exxon oil tanker runs aground in Prince William Sound, causing the Exxon Valdez oil spill.', pages: [
    { title: 'ExxonMobil', description: 'American multinational oil and gas corporation', extract: 'ExxonMobil Corporation is an American multinational oil and gas corporation.' },
    { title: 'Prince_William_Sound', description: 'Sound of the Gulf of Alaska', extract: 'Prince William Sound is a sound off the Gulf of Alaska.' },
    { title: 'Exxon_Valdez_oil_spill', description: '1989 industrial disaster in Alaska', extract: 'The Exxon Valdez oil spill was a major environmental disaster.' }] });
  assert.equal(ev.pages[0].title, 'Exxon_Valdez_oil_spill');
  assert.equal(kindOf(ev), 'disaster');
});

test('impact: a famous person counts less, and their fame is capped', () => {
  const { kindFactor } = require('../impact')._test;
  assert.equal(kindFactor({ title: 'Dwight_D._Eisenhower', description: 'World War II general, U.S. president from 1953 to 1961' }, ''), 0.55);
  assert.equal(kindFactor({ title: 'Mount_Erebus_disaster', description: '1979 aircraft accident in Antarctica' }, ''), 1);
  assert.ok(kindFactor({ title: 'Submarine', description: 'Watercraft capable of independent underwater operation' }, '') < 1);
  // a conflict known by its description is a backdrop too; a revolution dated to the event's own year is the event
  assert.equal(kindFactor({ title: 'The_Troubles', description: 'Late 1960s–1998 conflict in Northern Ireland' }, 'The Troubles: A bomb kills two children', 1993), 0.45);
  assert.equal(kindFactor({ title: 'Yemeni_revolution', description: 'Yemeni upheaval occurring simultaneously with the Arab Spring (2011)' }, 'Arab Spring: Saleh signs a deal', 2011), 1);
  assert.equal(kindFactor({ title: 'Wright_Flyer', description: 'First powered aircraft built by the Wright brothers' }, ''), 0.85);
});

// ─── Building days ahead ───────────────────────────────────────────────────
test('overrides: Rob\'s fixes for a day pin the main article, set the kind, leave an event out, and say what they did', () => {
  const { applyOverrides } = require('../overrides');
  const { kindOf } = require('../eventkinds');
  const evs = [
    { year: 2007, text: 'The National Weather Service switches to the Enhanced Fujita scale.', pages: [{ title: 'National_Weather_Service' }, { title: 'Enhanced_Fujita_scale' }] },
    { year: 1985, text: 'Daniel Ortega becomes president of Nicaragua.', pages: [{ title: 'Nicaragua' }] },
    { year: 1985, text: 'Something else happens.', pages: [{ title: 'Something' }] },
    { year: 1901, text: 'An event to leave out.', pages: [{ title: 'Leave_out' }] }];
  const { events, notes } = applyOverrides(evs, '02', '01', { '02-01': [
    { year: 2007, main: 'Enhanced Fujita scale' }, { year: 1985, match: 'Ortega', kind: 'politics' }, { year: 1985, main: 'Daniel Ortega' },
    { year: 1901, drop: true }, { year: 1999, drop: true }, { year: 2007, kind: 'weather' }] });
  assert.equal(events.length, 3);
  assert.equal(events[0].pages[0].title, 'Enhanced_Fujita_scale');
  assert.equal(events[0].mainPageMovedFrom, 'National Weather Service');
  assert.equal(kindOf(events[1]), 'politics');
  assert.equal(events[2].pages[0].title, 'Something', 'two events that year and no match words: neither is touched');
  assert.ok(notes.some(n => /2 events match/.test(n)) && notes.some(n => /1999: no event found/.test(n)) && notes.some(n => /"weather" is not a kind/.test(n)));
  assert.equal(applyOverrides(evs, '03', '01', {}).events.length, 4, 'a day without overrides is unchanged');
});

test('newspapers: the NYT and Guardian search the name the papers printed, not only the Wikipedia title', () => {
  const { queriesFor } = require('../nyt');
  assert.deepEqual(queriesFor(['Grigori Rasputin'], 'Grigori Rasputin, adviser to the Tsarina, is murdered.', { person: true }), ['Grigori Rasputin', 'Rasputin', 'Tsarina']);
  assert.deepEqual(queriesFor(['December 2013 Volgograd bombings'], 'A suicide bomber kills 18 at Volgograd-1 railway station in Russia.').slice(0, 2), ['December 2013 Volgograd bombings', 'Volgograd']);
  assert.equal(queriesFor(['2020 Petrinja earthquake'], 'An earthquake strikes Croatia near Petrinja.')[1], 'Petrinja');
  assert.ok(queriesFor(['Battle of the Bulge'], 'World War II: American troops hold Bastogne.').includes('Bastogne'));
});

test('newspapers: the Guardian keeps only articles about the event, from its own days, and only from 1999 on', async () => {
  const { guardianFor } = require('../guardian');
  const was = process.env.GUARDIAN_API_KEY; process.env.GUARDIAN_API_KEY = 'test';
  const asked = [];
  const get = async url => { asked.push(decodeURIComponent(url)); return { response: { results: [
    { webUrl: 'https://g/1', webTitle: 'Volgograd station attack kills 16', webPublicationDate: '2013-12-29T12:00:00Z', fields: { trailText: 'Suicide bomber in Volgograd' } },
    { webUrl: 'https://g/2', webTitle: 'Premier League roundup', webPublicationDate: '2013-12-29T12:00:00Z', fields: { trailText: 'Football' } }] } }; };
  try {
    const got = await guardianFor({ year: 2013, month: 12, day: 29, names: ['December 2013 Volgograd bombings'], text: 'A suicide bomber kills 16 at the Volgograd-1 railway station.' }, { get });
    assert.deepEqual(got.map(x => x.url), ['https://g/1']);
    assert.equal(got[0].level, 1, 'found by the event\'s own name: level 1');
    assert.ok(asked[0].includes('from-date=2013-12-28') && asked[0].includes('to-date=2014-01-08'), 'the days around the event, not today');
    assert.ok(asked.some(u => u.includes('"Volgograd"')), 'searched the name the papers used');
    assert.deepEqual(await guardianFor({ year: 1972, month: 1, day: 30, names: ['Bloody Sunday'], text: 'x' }, { get }), []);
  } finally { if (was === undefined) delete process.env.GUARDIAN_API_KEY; else process.env.GUARDIAN_API_KEY = was; }
});

// ─── Videos: what the description says, and narrow before broad ───────────
test('videos: descriptions lose their boilerplate, and chapters are read', () => {
  const { cleanDesc, chaptersOf } = require('../sources')._test;
  assert.equal(cleanDesc('A real line\nSubscribe now!\nhttps://x.y\n#ww2 #history\nSign up to History Hit\nAnother real line'), 'A real line\nAnother real line');
  assert.deepEqual(chaptersOf('0:00 Intro\n14:05 Pearl Harbor\n1:02:30 - D-Day: The Normandy landings'),
    [{ start: 0, label: 'Intro' }, { start: 845, label: 'Pearl Harbor' }, { start: 3750, label: 'D-Day: The Normandy landings' }]);
  assert.deepEqual(chaptersOf('Filmed at 10:30 in the morning.'), [], 'one time is a mention, not chapters');
});

test('videos: the description lifts a war-level video that is about the event, starts a chapter, and drops another era', () => {
  const S = require('../sources'), T = S._test;
  const ctx = S.contextFor({ year: 1944, text: 'World War II: Operation Overlord begins: Allied troops land on the beaches of Normandy.', pages: [{ title: 'Normandy_landings' }, { title: 'Operation_Overlord' }], altNames: ['D-Day'], wars: ['World War II'] });
  const clue = (t, d) => T.descClues(d, t, ctx, T.nameScore(t, ctx));
  assert.equal(clue('D-Day: The Normandy Landings Explained', 'Join our Patreon https://patreon.com').level, 1);
  assert.equal(clue('WWII in Colour: Victory in the West', 'The last year in Europe: the Normandy landings, Omaha Beach, the Rhine.').level, 2);
  assert.equal(clue('World War II: The Eastern Front', 'Germany and the Soviet Union, 1941 to 1945.').level, 3);
  const ch = clue('World War II: The Complete Story', '0:00 Intro\n14:05 Pearl Harbor\n1:02:30 D-Day: The Normandy landings\n1:30:00 Berlin');
  assert.equal(ch.level, 1); assert.equal(ch.start, 3750);
  assert.equal(clue('World War II: The Eastern Front', 'Sign up to History Hit https://x — the Normandy landings box set').level, 3, 'a promo line does not count');
});

test('videos: fill from the event down; the war and people alone only to reach the target, the rest kept in reserve', () => {
  const { fillByLevel } = require('../sources')._test;
  const v = (id, level, rank = 10) => ({ id, level, rank });
  const many = [v('e1', 1), v('e2', 1), ...Array.from({ length: 12 }, (_, i) => v('w' + i, 3)), v('p1', 4)];
  const a = fillByLevel(many, 12);
  assert.equal(a.videos.length, 12); assert.deepEqual(a.videos.slice(0, 2).map(x => x.id), ['e1', 'e2']);
  assert.ok(a.reserve.some(x => x.id === 'p1'), 'what did not fit is the reserve');
  const specific = [...Array.from({ length: 14 }, (_, i) => v('e' + i, 1)), v('w', 3)];
  const b = fillByLevel(specific, 12);
  assert.equal(b.videos.length, 14, 'every video about the event itself is shown');
  assert.ok(!b.videos.some(x => x.id === 'w'), 'no war-level video once the event has enough of its own');
});

// ─── The night-before backup ───────────────────────────────────────────────
test('recheck: a video taken down is replaced like for like from the reserve; wider only to keep the target', () => {
  const { replaceDead, topUp, videoIds } = require('../recheck');
  const v = (id, level, rank = 10) => ({ id, title: id, level, rank });
  const g = { _ready: true,
    youtubeVideos: [v('e1', 1), v('e2', 1), v('p1', 2), ...Array.from({ length: 9 }, (_, i) => v('x' + i, 1))],
    youtubeReserve: [v('w1', 3), v('e9', 1), v('p9', 2)],
    funVideos: [v('f1', 1), v('fdead', 1)], periodVideos: [], music: { videos: [v('mdead', 4)] } };
  const avail = new Map(videoIds(g).map(id => [id, { ok: true }]));
  avail.set('e2', { ok: false, why: 'taken down or private' }); avail.set('fdead', { ok: false, why: 'private' }); avail.set('mdead', { ok: false, why: 'private' });
  const { goodies, report } = replaceDead(g, avail, { target: 12 });
  assert.equal(goodies.youtubeVideos[1].id, 'e9', 'the event itself, by another about the event itself, in the same place');
  assert.equal(goodies.youtubeVideos.length, 12);
  assert.deepEqual(goodies.funVideos.map(x => x.id), ['f1']);
  assert.deepEqual(goodies.music.videos, []);
  assert.equal(report.removed[0].why, 'taken down or private');
  // a level-2 video gone, with only a war-level one left: used only because the event would drop below its target
  const g2 = { youtubeVideos: Array.from({ length: 12 }, (_, i) => v('a' + i, 2)), youtubeReserve: [v('w', 3)] };
  const a2 = new Map([['a0', { ok: false }]]);
  assert.equal(replaceDead(g2, a2, { target: 12 }).goodies.youtubeVideos[0].id, 'w');
  assert.equal(replaceDead(g2, a2, { target: 5 }).goodies.youtubeVideos.length, 11, 'above the target, nothing wider comes in');
  // nothing in reserve: counted short, then topped up from a fresh match, narrowest first
  const g3 = { youtubeVideos: [v('b0', 1), v('b1', 1)], youtubeReserve: [] };
  const r3 = replaceDead(g3, new Map([['b1', { ok: false }]]), { target: 12 });
  assert.equal(r3.report.short, 1);
  const t = topUp(r3.goodies, [v('war', 3), v('ev', 1), v('b0', 1)], { target: 3 });
  assert.deepEqual(t.goodies.youtubeVideos.map(x => x.id), ['b0', 'ev', 'war']);
  assert.deepEqual(t.added.map(x => x.id), ['ev', 'war']);
});

test('movie reviews: with three reviews of films about the event itself, none of films about the whole war', () => {
  const films = require('../films');
  const { narrowFilms } = require('../sources')._test;
  const list = films.filmsFor(1862, 'American Civil War: Battle of Fredericksburg, Stonewall Jackson');
  assert.ok(list.find(f => f.title === 'Gods and Generals').specific, 'a film about the battle itself');
  assert.ok(list.some(f => !f.specific), 'and films about the whole war that year');
  const it = (film, level) => ({ s: level === 1 ? 14 : 9, v: { id: film, film, level } });
  const three = [it('A', 1), it('B', 1), it('C', 1), it('Glory', 3)];
  assert.deepEqual(narrowFilms(three, 3).map(x => x.v.film), ['A', 'B', 'C']);
  const one = [it('A', 1), it('Glory', 3)];
  assert.equal(narrowFilms(one, 3).length, 2, 'too few about the event: the whole-war reviews stay');
});
