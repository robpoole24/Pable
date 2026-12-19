/* ═══════════════════════════════════════════════════════════════════════
   PABLE — films.js
   Hollywood (and other big-studio) films about historical events, so Pable can
   find History Buffs' breakdown of "how accurate is this movie?" for an event.
   Pable never shows the films themselves, only the History Buffs review.

   [film title, from year, to year (the years the film depicts), what it's about]
   "what it's about" is a pattern matched against the event's name, sentence,
   linked pages and people. A film only counts when the event's year is inside
   the years it depicts (±1), so "Gladiator" can't turn up on a 1940s event.
   A film whose pattern is only a whole war (World War I) ranks below one about
   the event itself.
   ═══════════════════════════════════════════════════════════════════════ */
'use strict';
const W1 = 'world war i\\b|world war one|first world war|great war|\\bwwi\\b|\\bww1\\b';
const W2 = 'world war ii|world war two|second world war|\\bwwii\\b|\\bww2\\b';
const AC = 'american civil war|\\bcivil war\\b|war between the states';
const FILMS = [
  // Ancient world
  ['300', -481, -479, 'thermopylae|leonidas|xerxes|spartan|persian war'],
  ['Troy', -1250, -1180, 'trojan war|\\btroy\\b|achilles|hector|agamemnon'],
  ['Alexander', -356, -323, 'alexander the great|gaugamela|issus|granicus|hydaspes|macedon'],
  ['Gladiator', 170, 195, 'marcus aurelius|commodus|marcomannic'],
  ['Spartacus', -73, -71, 'spartacus|third servile war|servile war'],
  ['Ben-Hur', 20, 40, 'pontius pilate|crucifixion of jesus|judaea'],
  ['Cleopatra', -50, -30, 'cleopatra|mark antony|battle of actium|julius caesar'],
  ['Agora', 380, 415, 'hypatia|library of alexandria'],
  ['The Eagle', 117, 140, 'ninth legion|hadrian'],
  ['Centurion', 117, 125, 'ninth legion|picts'],
  ['King Arthur', 450, 520, 'battle of badon|arthur'],
  // Medieval
  ['Braveheart', 1270, 1305, 'william wallace|stirling bridge|falkirk|edward i of england|scottish independence'],
  ['Outlaw King', 1306, 1314, 'robert the bruce|robert i of scotland|loudoun hill|bannockburn'],
  ['Kingdom of Heaven', 1183, 1188, 'saladin|battle of hattin|siege of jerusalem|baldwin iv|balian'],
  ['Robin Hood', 1189, 1216, 'richard the lionheart|richard i of england|king john|magna carta'],
  ['The Lion in Winter', 1180, 1189, 'henry ii of england|eleanor of aquitaine'],
  ['Becket', 1160, 1171, 'thomas becket|henry ii of england'],
  ['The Last Duel', 1380, 1387, 'jean de carrouges|jacques le gris|last judicial duel'],
  ['The King', 1413, 1415, 'henry v of england|agincourt|battle of shrewsbury'],
  ['Henry V', 1413, 1415, 'henry v of england|agincourt'],
  ['Joan of Arc', 1428, 1431, 'joan of arc|siege of orleans|orleans'],
  ['The Messenger', 1428, 1431, 'joan of arc|siege of orleans'],
  ['El Cid', 1060, 1099, 'el cid|rodrigo diaz|siege of valencia'],
  ['Alexander Nevsky', 1240, 1242, 'alexander nevsky|battle on the ice|lake peipus|teutonic order'],
  ['The 13th Warrior', 920, 925, 'ibn fadlan'],
  ['Kagemusha', 1572, 1575, 'takeda shingen|battle of nagashino|oda nobunaga'],
  ['Ran', 1550, 1600, 'sengoku'],
  ['Apocalypto', 1500, 1520, 'maya civilization|mayan'],
  // Early modern
  ['Elizabeth', 1554, 1563, 'elizabeth i|mary i of england|accession of elizabeth'],
  ['Elizabeth: The Golden Age', 1585, 1588, 'spanish armada|babington plot|mary queen of scots|walter raleigh'],
  ['Mary Queen of Scots', 1561, 1587, 'mary queen of scots|mary stuart|darnley|bothwell|execution of mary'],
  ['Anne of the Thousand Days', 1526, 1536, 'anne boleyn'],
  ['A Man for All Seasons', 1529, 1535, 'thomas more'],
  ['The Other Boleyn Girl', 1520, 1536, 'anne boleyn|mary boleyn'],
  ['Cromwell', 1640, 1653, 'oliver cromwell|english civil war|execution of charles i|naseby'],
  ['To Kill a King', 1645, 1660, 'oliver cromwell|thomas fairfax|execution of charles i'],
  ['The Favourite', 1702, 1714, 'queen anne|sarah churchill|abigail masham'],
  ['Amadeus', 1781, 1791, 'mozart|salieri'],
  ['Barry Lyndon', 1756, 1789, 'seven years.? war'],
  ['The Last of the Mohicans', 1757, 1757, 'fort william henry|french and indian war'],
  ['Master and Commander', 1805, 1806, 'napoleonic wars at sea|hms surprise'],
  ['Mutiny on the Bounty', 1787, 1790, 'hms bounty|william bligh|fletcher christian|mutiny on the bounty'],
  ['The Bounty', 1787, 1790, 'hms bounty|william bligh|fletcher christian'],
  ['Marie Antoinette', 1770, 1793, 'marie antoinette|louis xvi'],
  ['The Patriot', 1775, 1783, 'american revolution|revolutionary war|battle of cowpens|camden|guilford'],
  ['1776', 1776, 1776, 'declaration of independence|continental congress'],
  ['Napoleon', 1793, 1821, 'napoleon|austerlitz|waterloo|borodino|toulon|coronation of napoleon'],
  ['Waterloo', 1815, 1815, 'battle of waterloo|hundred days'],
  ['War and Peace', 1805, 1812, 'battle of austerlitz|borodino|french invasion of russia'],
  ['The Duellists', 1800, 1816, 'napoleonic'],
  ['Amazing Grace', 1787, 1807, 'william wilberforce|slave trade act'],
  ['Amistad', 1839, 1841, 'la amistad|amistad'],
  ['The Revenant', 1823, 1823, 'hugh glass'],
  ['The Alamo', 1836, 1836, 'battle of the alamo|alamo|davy crockett|jim bowie|santa anna'],
  // 19th century
  ['Glory', 1862, 1863, `54th massachusetts|fort wagner|robert gould shaw|${AC}`],
  ['Gettysburg', 1863, 1863, `battle of gettysburg|gettysburg|pickett|${AC}`],
  ['Gods and Generals', 1861, 1863, `stonewall jackson|fredericksburg|chancellorsville|first bull run|manassas|${AC}`],
  ['Lincoln', 1865, 1865, 'thirteenth amendment|13th amendment|abraham lincoln'],
  ['Shenandoah', 1863, 1865, `shenandoah valley|${AC}`],
  ['Andersonville', 1864, 1865, `andersonville|camp sumter|henry wirz|${AC}`],
  ['Ride with the Devil', 1861, 1865, `quantrill|lawrence massacre|bushwhacker|${AC}`],
  ['Cold Mountain', 1864, 1865, `battle of the crater|siege of petersburg|${AC}`],
  ['Gone with the Wind', 1861, 1865, `atlanta campaign|fall of atlanta|siege of atlanta|${AC}`],
  ['The Conspirator', 1865, 1865, 'assassination of abraham lincoln|mary surratt|john wilkes booth'],
  ['Manhunt', 1865, 1865, 'assassination of abraham lincoln|john wilkes booth|edwin stanton'],
  ['The Hunley', 1864, 1864, 'h\\. ?l\\. hunley|\\bhunley\\b|housatonic'],
  ['12 Years a Slave', 1841, 1853, 'solomon northup'],
  ['Harriet', 1849, 1863, 'harriet tubman|underground railroad|combahee'],
  ['Free State of Jones', 1862, 1876, `newton knight|jones county|${AC}`],
  ['Zulu', 1879, 1879, 'rorke.?s drift|anglo-zulu war'],
  ['Zulu Dawn', 1879, 1879, 'isandlwana|anglo-zulu war'],
  ['The Charge of the Light Brigade', 1854, 1854, 'light brigade|balaclava|crimean war'],
  ['Khartoum', 1884, 1885, 'siege of khartoum|charles gordon|mahdi'],
  ['The Last Samurai', 1876, 1877, 'satsuma rebellion|saigo takamori|battle of shiroyama'],
  ['Gangs of New York', 1846, 1863, 'new york city draft riots|five points'],
  ['Tombstone', 1879, 1882, 'o.?k.? corral|wyatt earp|doc holliday'],
  ['The Greatest Showman', 1835, 1891, 'p\\. ?t\\. barnum|barnum'],
  ['The Elephant Man', 1884, 1890, 'joseph merrick'],
  // World War I
  ['1917', 1917, 1917, 'operation alberich|hindenburg line|' + W1],
  ['Lawrence of Arabia', 1916, 1918, 't\\. ?e\\. lawrence|arab revolt|aqaba|damascus|' + W1],
  ['Gallipoli', 1915, 1915, 'gallipoli|the nek|anzac|dardanelles'],
  ['Paths of Glory', 1914, 1918, W1],
  ['All Quiet on the Western Front', 1914, 1918, 'western front|' + W1],
  ['War Horse', 1914, 1918, W1],
  ['They Shall Not Grow Old', 1914, 1918, W1],
  ['Wonder Woman', 1918, 1918, 'armistice of 11 november 1918'],
  ['The Lost Battalion', 1918, 1918, 'lost battalion|meuse.?argonne'],
  ['Sergeant York', 1918, 1918, 'alvin york|meuse.?argonne'],
  ['Titanic', 1912, 1912, 'titanic'],
  ['A Night to Remember', 1912, 1912, 'titanic'],
  ['Michael Collins', 1916, 1922, 'michael collins|easter rising|irish war of independence|irish civil war'],
  ['The Wind That Shakes the Barley', 1919, 1923, 'irish war of independence|irish civil war'],
  // Interwar and World War II
  ['The King.?s Speech', 1925, 1939, 'george vi|edward viii|abdication'],
  ['Darkest Hour', 1940, 1940, 'winston churchill|dunkirk|operation dynamo|may 1940'],
  ['Dunkirk', 1940, 1940, 'dunkirk|operation dynamo'],
  ['Battle of Britain', 1940, 1940, 'battle of britain'],
  ['Saving Private Ryan', 1944, 1944, 'd-day|normandy landings|omaha beach|operation overlord'],
  ['The Longest Day', 1944, 1944, 'd-day|normandy landings|operation overlord|pegasus bridge|pointe du hoc'],
  ['A Bridge Too Far', 1944, 1944, 'operation market garden|arnhem|nijmegen'],
  ['Fury', 1945, 1945, 'invasion of germany|western allied invasion of germany'],
  ['Band of Brothers', 1944, 1945, 'easy company|bastogne|operation market garden|eagle.?s nest'],
  ['Battle of the Bulge', 1944, 1945, 'battle of the bulge|ardennes offensive|bastogne'],
  ['Patton', 1943, 1945, 'george s\\. patton|patton|operation husky|battle of the bulge'],
  ['The Great Escape', 1944, 1944, 'stalag luft iii|great escape'],
  ['The Bridge on the River Kwai', 1942, 1943, 'burma railway|death railway|river kwai'],
  ['Midway', 1941, 1942, 'battle of midway|doolittle raid|pearl harbor'],
  ['Pearl Harbor', 1941, 1942, 'attack on pearl harbor|pearl harbor|doolittle raid'],
  ['Tora! Tora! Tora!', 1941, 1941, 'attack on pearl harbor|pearl harbor'],
  ['The Thin Red Line', 1942, 1943, 'guadalcanal|mount austen|galloping horse'],
  ['Hacksaw Ridge', 1945, 1945, 'battle of okinawa|okinawa|desmond doss'],
  ['Letters from Iwo Jima', 1945, 1945, 'iwo jima'],
  ['Flags of Our Fathers', 1945, 1945, 'iwo jima|raising the flag on iwo jima'],
  ['The Pacific', 1942, 1945, 'guadalcanal|peleliu|okinawa|cape gloucester'],
  ['Enemy at the Gates', 1942, 1943, 'battle of stalingrad|stalingrad|vasily zaitsev'],
  ['Stalingrad', 1942, 1943, 'battle of stalingrad|stalingrad'],
  ['Downfall', 1945, 1945, 'battle of berlin|death of adolf hitler|f.?hrerbunker'],
  ['Valkyrie', 1944, 1944, '20 july plot|claus von stauffenberg|operation valkyrie'],
  ['Schindler.?s List', 1939, 1945, 'oskar schindler|krak.?w ghetto|plasz.?w'],
  ['The Pianist', 1939, 1945, 'warsaw ghetto|warsaw uprising|w.?adys.?aw szpilman'],
  ['Defiance', 1941, 1944, 'bielski partisans'],
  ['The Imitation Game', 1939, 1945, 'alan turing|enigma|bletchley park'],
  ['Greyhound', 1942, 1942, 'battle of the atlantic'],
  ['U-571', 1942, 1942, 'enigma|battle of the atlantic'],
  ['Das Boot', 1941, 1941, 'u-boat|battle of the atlantic'],
  ['Inglourious Basterds', 1944, 1944, 'occupied france'],
  ['The Monuments Men', 1943, 1945, 'monuments men|ghent altarpiece'],
  ['Unbroken', 1943, 1945, 'louis zamperini'],
  ['Operation Mincemeat', 1943, 1943, 'operation mincemeat|operation husky'],
  ['Oppenheimer', 1942, 1954, 'manhattan project|trinity|j\\. ?robert oppenheimer|hiroshima|nagasaki'],
  ['The Dam Busters', 1943, 1943, 'operation chastise|dambusters'],
  ['Memphis Belle', 1943, 1943, 'memphis belle'],
  ['Red Tails', 1944, 1945, 'tuskegee airmen'],
  ['Midway', 1942, 1942, 'battle of midway'],
  // Postwar, Cold War and later
  ['Thirteen Days', 1962, 1962, 'cuban missile crisis'],
  ['Bridge of Spies', 1957, 1962, 'francis gary powers|rudolf abel|u-2 incident'],
  ['The Death of Stalin', 1953, 1953, 'death of joseph stalin|joseph stalin|lavrentiy beria|nikita khrushchev'],
  ['Hidden Figures', 1961, 1962, 'john glenn|friendship 7|katherine johnson|mercury program|project mercury'],
  ['The Right Stuff', 1947, 1963, 'chuck yeager|project mercury|mercury seven|sound barrier'],
  ['First Man', 1961, 1969, 'neil armstrong|apollo 11|gemini 8|moon landing'],
  ['Apollo 13', 1970, 1970, 'apollo 13'],
  ['Selma', 1965, 1965, 'selma to montgomery|bloody sunday|voting rights act'],
  ['Malcolm X', 1946, 1965, 'malcolm x'],
  ['JFK', 1963, 1967, 'assassination of john f\\. kennedy|lee harvey oswald|jim garrison'],
  ['Jackie', 1963, 1963, 'assassination of john f\\. kennedy|jacqueline kennedy'],
  ['We Were Soldiers', 1965, 1965, 'ia drang'],
  ['Hamburger Hill', 1969, 1969, 'hamburger hill|hill 937'],
  ['The Post', 1971, 1971, 'pentagon papers'],
  ['All the President.?s Men', 1972, 1974, 'watergate'],
  ['Frost/Nixon', 1977, 1977, 'frost.?nixon|richard nixon'],
  ['Argo', 1979, 1981, 'iran hostage crisis|canadian caper'],
  ['Munich', 1972, 1973, 'munich massacre|operation wrath of god'],
  ['Black Hawk Down', 1993, 1993, 'battle of mogadishu|black hawk down'],
  ['Hotel Rwanda', 1994, 1994, 'rwandan genocide'],
  ['Chernobyl', 1986, 1986, 'chernobyl'],
  ['Apollo 11', 1969, 1969, 'apollo 11|moon landing'],
  ['Catch Me If You Can', 1963, 1969, 'frank abagnale'],
  ['Killers of the Flower Moon', 1918, 1926, 'osage murders|osage nation'],
  ['Bonnie and Clyde', 1932, 1934, 'bonnie and clyde|clyde barrow|bonnie parker'],
  ['Public Enemies', 1933, 1934, 'john dillinger'],
  ['The Untouchables', 1929, 1931, 'al capone|eliot ness'],
  ['Cinderella Man', 1933, 1935, 'james j\\. braddock'],
  ['Seabiscuit', 1937, 1938, 'seabiscuit'],
].map(([title, from, to, about]) => {
  // the part of the pattern that names a particular event, without the whole-war names
  const own = about.split(W1).join('').split(W2).join('').split(AC).join('').split('|').filter(Boolean).join('|');
  return { title, from, to, re: new RegExp(`\\b(?:${about})`, 'i'), own: own ? new RegExp(`\\b(?:${own})`, 'i') : null };
});

const normT = s => String(s || '').toLowerCase().replace(/['’]/g, '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();

// Films about this event: [{ title, specific }]. text = everything that names the event.
function filmsFor(year, text) {
  const t = String(text || '');
  return FILMS.filter(f => year >= f.from - 1 && year <= f.to + 1 && f.re.test(t))
    .map(f => ({ title: f.title.replace(/\.\?/g, '’'), key: normT(f.title.replace(/\.\?/g, '')), specific: !!(f.own && f.own.test(t)) }))
    .sort((a, b) => b.specific - a.specific);
}
// Is this video (by title) History Buffs' breakdown of one of these films? → the film, or null
function filmInTitle(videoTitle, films) {
  const t = ' ' + normT(videoTitle) + ' ';
  return films.find(f => f.key && t.includes(' ' + f.key + ' ')) || null;
}

module.exports = { filmsFor, filmInTitle, FILMS };
