/* ═══════════════════════════════════════════════════════════════════════
   PABLE — words.js
   "Words of the Era": words people were actually starting to say around the
   time of the event (trench slang in 1915, "snafu" in 1942), with meaning,
   first known use and etymology from Merriam-Webster.

   Candidates come from a hand-made list of period words, tagged by era and
   subject, plus a few distinctive words from the event's own text. Every
   candidate is checked against Merriam-Webster's "first known use": a word is
   only shown if it entered English near the event (within ~15 years for modern
   events, the same or neighbouring century for older ones). So a word that is
   centuries old ("empire") never appears as a "word of the era".
   Lookups are cached for 180 days (the dictionary route's cache).
   ═══════════════════════════════════════════════════════════════════════ */
'use strict';

// [word, from, to, tags, note]   from/to = the years it was new or in fashion
const LEXICON = [
  // American Revolution
  ['minuteman', 1770, 1790, 'war army revolution', 'Colonial militia ready to fight at a minute’s notice'],
  ['loyalist', 1770, 1790, 'war revolution politics', 'A colonist who stayed loyal to the Crown'],
  ['tarring', 1760, 1790, 'revolution crowd', ''],
  // Napoleonic / early 1800s
  ['guillotine', 1789, 1800, 'revolution politics', 'Named for Dr. Joseph-Ignace Guillotin'],
  ['shrapnel', 1800, 1820, 'war army', 'Named for its inventor, Henry Shrapnel'],
  ['steamboat', 1785, 1830, 'sea river transport', ''],
  ['locomotive', 1810, 1840, 'rail transport', ''],
  ['telegram', 1845, 1870, 'telegraph news', ''],
  ['scientist', 1830, 1850, 'science', 'Coined by William Whewell'],
  ['photograph', 1835, 1860, 'science art', 'Coined by John Herschel'],
  // US Civil War era
  ['skedaddle', 1860, 1866, 'war army', 'Soldier slang for running off in a hurry'],
  ['copperhead', 1861, 1866, 'war politics', 'A Northerner who sympathized with the South'],
  ['greenback', 1862, 1870, 'war money', 'Union paper money, green on the back'],
  ['carpetbagger', 1865, 1880, 'politics reconstruction', ''],
  ['hardtack', 1830, 1866, 'war army navy food', 'The rock-hard ration biscuit'],
  ['bummer', 1855, 1866, 'war army', 'A soldier who foraged (or looted) on the march'],
  ['shoddy', 1832, 1866, 'war money', 'Cheap reclaimed cloth; Civil War contractors made it a byword'],
  // Gilded Age
  ['robber baron', 1870, 1905, 'money business', ''],
  ['telephone', 1870, 1885, 'science telegraph', ''],
  ['automobile', 1883, 1905, 'transport', ''],
  // World War I
  ['shell shock', 1912, 1922, 'war trench army', 'What doctors first called combat trauma'],
  ['camouflage', 1912, 1922, 'war army navy', 'From French camoufler, “to disguise”'],
  ['cushy', 1912, 1922, 'war army trench', 'British army slang, from Hindi/Urdu khush “pleasant”'],
  ['blighty', 1912, 1922, 'war army trench', 'Soldier slang for Britain and home'],
  ['U-boat', 1912, 1922, 'war navy sea', 'From German Unterseeboot'],
  ['doughboy', 1910, 1922, 'war army', 'Nickname for an American infantryman'],
  ['trench coat', 1912, 1922, 'war trench army', ''],
  ['tank', 1914, 1920, 'war army', 'The code name for a secret armored vehicle'],
  ['ace', 1914, 1922, 'war air', 'A pilot with five or more kills'],
  ['zeppelin', 1898, 1920, 'war air', 'Named for Count Ferdinand von Zeppelin'],
  ['slacker', 1898, 1922, 'war home politics', 'One who dodged war work'],
  // 1920s–1930s
  ['flapper', 1905, 1930, 'culture', ''],
  ['speakeasy', 1885, 1933, 'prohibition crime', ''],
  ['bootlegger', 1885, 1933, 'prohibition crime', ''],
  ['dust bowl', 1930, 1942, 'farm depression', ''],
  ['hooverville', 1929, 1942, 'depression politics', 'A shantytown named for President Hoover'],
  ['g-man', 1928, 1940, 'crime politics', 'Slang for an FBI agent'],
  ['radio', 1900, 1930, 'science news', ''],
  // World War II
  ['blitz', 1936, 1948, 'war air army', 'From German Blitzkrieg, “lightning war”'],
  ['snafu', 1939, 1950, 'war army navy air', 'G.I. slang, polite version: “situation normal, all fouled up”'],
  ['jeep', 1938, 1950, 'war army', ''],
  ['gremlin', 1938, 1950, 'war air', 'RAF pilots blamed gremlins for mechanical trouble'],
  ['radar', 1938, 1950, 'war science navy air', 'From “radio detection and ranging”'],
  ['flak', 1936, 1950, 'war air', 'From German Fliegerabwehrkanone'],
  ['bazooka', 1940, 1950, 'war army', 'Named for a comedian’s homemade trombone'],
  ['kamikaze', 1942, 1950, 'war navy air', 'Japanese for “divine wind”'],
  ['quisling', 1938, 1950, 'war politics', 'From Norwegian collaborator Vidkun Quisling'],
  ['jerry can', 1938, 1950, 'war army', ''],
  ['walkie-talkie', 1936, 1950, 'war army science', ''],
  ['GI', 1935, 1950, 'war army', 'Short for “government issue”'],
  ['genocide', 1940, 1950, 'war law politics', 'Coined by lawyer Raphael Lemkin in 1944'],
  // Cold War, space and 1950s–60s
  ['fallout', 1945, 1965, 'war science nuclear', ''],
  ['iron curtain', 1944, 1960, 'politics cold war', ''],
  ['sputnik', 1955, 1962, 'space science', 'Russian for “fellow traveler”'],
  ['cosmonaut', 1957, 1970, 'space', ''],
  ['astronaut', 1925, 1970, 'space', ''],
  ['countdown', 1950, 1965, 'space science', ''],
  ['beatnik', 1955, 1965, 'culture', ''],
  ['teenager', 1938, 1960, 'culture', ''],
  ['brainwashing', 1948, 1960, 'war politics', 'Translated from Chinese xǐnǎo during the Korean War'],
  ['moonwalk', 1966, 1975, 'space', ''],
  ['hippie', 1950, 1972, 'culture', ''],
  // Later 20th century
  ['meltdown', 1960, 1985, 'nuclear science', ''],
  ['internet', 1970, 1995, 'science computer', ''],
  ['glasnost', 1983, 1992, 'politics cold war', 'Russian for “openness”'],
];

// subject tags → words that show a text is about them
const TAG_WORDS = {
  war: /\b(war|battle|siege|army|armies|troops|soldiers?|invasion|offensive|campaign|front|fighting)\b/i,
  trench: /\b(trench|trenches|western front|no man|artillery|shell)\b/i,
  army: /\b(army|armies|infantry|troops|regiment|division|soldiers?)\b/i,
  navy: /\b(navy|naval|fleet|ships?|submarine|u-boat|destroyer|battleship)\b/i,
  sea: /\b(sea|ocean|ship|ships|sank|sinking|voyage)\b/i,
  air: /\b(air|aircraft|plane|planes|pilot|bomb|bombing|luftwaffe|raf|airship)\b/i,
  revolution: /\b(revolution|revolutionary|independence|rebellion|colonies|colonial)\b/i,
  politics: /\b(president|election|parliament|congress|government|party|treaty|minister)\b/i,
  money: /\b(money|bank|currency|dollar|gold|economy|tax|market)\b/i,
  space: /\b(space|orbit|rocket|satellite|moon|astronaut|cosmonaut|nasa|apollo|launch)\b/i,
  science: /\b(science|scientist|invent|invention|discovered|radio|telegraph|electric)\b/i,
  nuclear: /\b(nuclear|atomic|reactor|radiation)\b/i,
  rail: /\b(railway|railroad|locomotive|train)\b/i,
  transport: /\b(railway|railroad|steam|car|automobile|ship|canal)\b/i,
  telegraph: /\b(telegraph|telephone|cable|wire)\b/i,
  prohibition: /\b(prohibition|alcohol|liquor|speakeasy)\b/i,
  crime: /\b(gang|gangster|crime|criminal|robbery|fbi)\b/i,
  depression: /\b(depression|unemploy|drought|dust)\b/i,
  reconstruction: /\b(reconstruction|freedmen|carpetbag)\b/i,
  culture: /\b(music|jazz|rock|film|movie|fashion|youth)\b/i,
  food: /\b(food|ration|rations|hunger|famine)\b/i,
  law: /\b(trial|court|law|tribunal|crimes)\b/i,
  'cold war': /\b(cold war|soviet|ussr|communis)\b/i,
};

// Merriam-Webster "date": "1915", "1915, in the meaning defined above", "14th century", "before 12th century"
function firstUse(date) {
  const d = String(date || '').replace(/\{[^}]*\}/g, '');
  const y = /\b(1[0-9]{3}|20[0-9]{2})\b/.exec(d);
  if (y) return { year: +y[1], label: y[1] };
  const c = /(\d{1,2})(st|nd|rd|th) century/.exec(d);
  if (c) return { century: +c[1], label: `${c[1]}${c[2]} century`, before: /before/.test(d) };
  return null;
}
function fitsYear(fu, year) {
  if (!fu) return false;
  if (fu.year) return year >= 1500 ? (fu.year >= year - 15 && fu.year <= year + 3) : Math.abs(fu.year - year) <= 60;
  if (fu.before) return false;
  const c = Math.floor((year - 1) / 100) + 1;          // the event's century
  return year < 1500 ? Math.abs(fu.century - c) <= 1 : false;
}
const clean = s => String(s || '').replace(/\{it\}|\{\/it\}|\{b\}|\{\/b\}|\{sc\}|\{\/sc\}/g, '').replace(/\{[a-z_]+\|([^|}]*)[^}]*\}/g, '$1').replace(/\{[^}]*\}/g, '').replace(/\s+/g, ' ').trim();
function readEntry(list, word) {
  if (!Array.isArray(list)) return null;
  const want = word.toLowerCase().replace(/[^a-z ]/g, '');
  const e = list.find(x => x && typeof x === 'object' && String(x.hwi?.hw || '').replace(/\*/g, '').toLowerCase().replace(/[^a-z ]/g, '') === want) ||
            list.find(x => x && typeof x === 'object' && String(x.meta?.id || '').split(':')[0].toLowerCase() === word.toLowerCase());
  if (!e || !(e.shortdef || []).length) return null;
  const et = (e.et || []).find(x => x[0] === 'text');
  return { word: String(e.hwi?.hw || word).replace(/\*/g, ''), pos: e.fl || '', definition: e.shortdef[0],
           etymology: et ? clean(et[1]) : '', date: e.date || '' };
}

// lookup(word) → Merriam-Webster collegiate JSON (cached by the caller)
async function wordsOfEra({ year, text }, lookup, { max = 3 } = {}) {
  year = +year; if (!year || !lookup) return [];
  const t = String(text || '');
  const tagsHit = Object.entries(TAG_WORDS).filter(([, re]) => re.test(t)).map(([k]) => k);
  const pool = LEXICON.filter(([, a, b]) => year >= a - 3 && year <= b + 3)
    .map(([w, , , tags, note]) => ({ w, note, s: tags.split(' ').filter(x => tagsHit.includes(x)).length }))
    .sort((a, b) => b.s - a.s);
  const out = [];
  for (const c of pool.slice(0, 10)) {
    if (out.length >= max) break;
    try {
      const e = readEntry(await lookup(c.w), c.w);
      const fu = e && firstUse(e.date);
      if (!e || !fitsYear(fu, year)) continue;
      out.push({ ...e, firstUse: fu.label, note: c.note, onTopic: c.s > 0 });
    } catch (_) {}
  }
  return out;
}

module.exports = { wordsOfEra, _test: { firstUse, fitsYear, readEntry, LEXICON } };
