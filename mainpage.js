/* ═══════════════════════════════════════════════════════════════════════
   PABLE — mainpage.js
   Which linked Wikipedia article is the event itself?

   Wikipedia's "On this day" entries list their links in the order they
   appear, so the first one is often the big subject the event belongs to,
   not the event:
     "Saturn's moon Epimetheus is discovered…"     → Saturn  (should be Epimetheus)
     "World War I: The Battle of Verdun ends…"      → World War I  (should be the battle)
   Everything in Pable — the story ranking, the front page, every search —
   reads the first article, so this moves the article that is really about
   the event to the front. A linked article wins when its summary mentions
   the event's year, or it describes itself as part of another linked
   article ("Moon of Saturn", "battle of World War I"), and it is not a
   person, place or organisation. When nothing clearly beats the first
   link, the order is left alone.
   ═══════════════════════════════════════════════════════════════════════ */
'use strict';

const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/['’]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const bare = t => String(t || '').replace(/_/g, ' ').replace(/\s*\([^)]*\)\s*$/, '').trim();       // "Epimetheus (moon)" → "Epimetheus"
const WAR_TITLE = /^(world war (i|ii|one|two)|first world war|second world war|cold war|(the )?(\w+ ){0,3}(war|wars|revolution|crusade)|(the )?(war|wars) of (the )?[\w' ]{3,40}|napoleonic wars)$/;
const PERSON = /\b(born|astronomer|politician|statesman|actor|actress|singer|songwriter|rapper|musician|writer|author|novelist|poet|painter|sculptor|artist|architect|composer|conductor|philosopher|theologian|scientist|physicist|chemist|biologist|mathematician|engineer|inventor|explorer|aviator|astronaut|cosmonaut|businessman|businesswoman|entrepreneur|footballer|cricketer|boxer|wrestler|athlete|player|coach|activist|journalist|lawyer|judge|jurist|soldier|officer|general|admiral|commander|monk|nun|saint|pope|bishop|cardinal|king|queen|emperor|empress|prince|princess|duke|duchess|sultan|tsar|pharaoh|president|prime minister|chancellor|governor|senator|diplomat|spy|criminal|murderer|outlaw|assassin|killer|terrorist|gunman|perpetrator|dictator|tyrant|leader|revolutionary|warlord|chieftain|anarchist|serial killer|founder|pioneer|priest|diarist|noble|nobleman|noblewoman|aristocrat|driver|racing driver|heroine|hero|conquistador|pioneers|brothers|sisters|inventors|founders|founding father|magnate|patriarch|metropolitan|abbot|imam|rabbi|regent)\b/i;
const PLACE_ORG = /\b(continent|church|cathedral|abbey|temple|mosque|monastery|personal union|confederation|alliance|coalition|commune|prefecture|census-designated place|unincorporated community|observatory|laboratory|country|sovereign state|state of|province|capital|city|town|village|municipality|island|river|mountain|region|territory|county|district|company|corporation|airline|agency|institute|university|college|school|organi[sz]ation|political party|newspaper|band|army|navy|air force|military|team|club|facility|launch site|spaceport|base|center|centre|station|airport|harbou?r|port|museum|building|stadium|arena|venue|park|prison|jail|penitentiary|camp|cemetery|hospital|palace|castle|hotel|theatre|theater|lake|great lakes|sea|ocean|bay|gulf|strait|sound|fjord|channel|estuary|lagoon|archipelago|cape|plateau|desert|forest|valley|peninsula|planet|department|ministry|commission|bureau|dependency|colony|protectorate|polity|kingdom|empire|caliphate|sultanate|duchy|oceanic|volcano|oblast|u\.?s\.? state|government)\b|\bstate\s*$/i;
// An idea, a field or a kind of thing ("Anarchism", "Jazz"): the backdrop. When one comes first, the person or thing
// the sentence is about goes first instead, even a person ("Emma Goldman is deported" is her story, not anarchism's).
// A year's own page ("AD 69: calendar year") is never the event
const YEAR_PAGE = /^(\w+ )?(calendar year|leap year|common year|year of the|decade|century|millennium|month|day of the year)\b/i;   // "January — 1st month in the Julian and Gregorian calendars"
// Things a person orders, builds, signs or launches: a weapon, a vehicle, a law, a document, a work
const THING = /\b(rocket|missile|weapon|bomb|gun|rifle|tank|aircraft|airplane|plane|ship|submarine|vehicle|car|locomotive|spacecraft|satellite|law|act|bill|decree|edict|order|treaty|proclamation|document|letter|manifesto|novel|book|poem|painting|symphony|opera|song|film|album|invention|device|machine|computer|program|programme|project|operation|plan|policy|reform|oath|pledge|anthem|motto|canal|dam|waterway|orbiter|battleship|vessel)\b/i;
const CONCEPT = /\b(philosophy|ideology|political movement|social movement|movement|religion|faith|field of|branch of|academic discipline|concept|theory|genre|art style|language|ethnic group|profession|occupation|type of|form of|sport played|agreement between|under international law|legal concept|legal instrument|doctrine|christolog\w*|theolog\w*|heresy|belief system|denominations?|method of|system of|commemoration of|government system|system where|mode of governance|form of government|people of|indigenous|ethnic|chemical element|period of history|historical period|historical era)\b/i;
// An office held by many people over the centuries: "Prime Minister of the United Kingdom — Head of government", "Roman emperor"
const OFFICE = /\b(head of government|head of state|church official|of higher rank|ruler of the|head of the|title of|imperial title|state representative)\b/i;
const OFFICE_TITLE = /^(president|prime minister|premier|king|queen|emperor|empress|chancellor|governor|mayor|pope|archbishop|bishop|chairman|secretary|minister|speaker|tsar|sultan|caliph|shah|khan|great khan)( of\b|$)/i;
const EVENT_WORD = /\b(battle|siege|war|treaty|massacre|disaster|incident|expedition|eclipse|election|revolution|invasion|crisis|earthquake|flood|uprising|rebellion|coup|attack|bombing|crash|famine|conference|declaration|campaign|flight|launch|mission|explosion|fire|strike|trial|assassination|coronation|armistice|landing|landings|raid|offensive|operation|discovery|sinking|shipwreck|riot|protest|act|accident|trials|convention|conventions|treaties|accords?|pact|murders?|killings?|shootings?|detonation|debates?|purge)\b/i;

// The head of a description, before "in/of/on…": "City in Volgograd Oblast" is a city; "Tropical cyclones in the South
// Atlantic Ocean" is not an ocean
const head = d => String(d || '').replace(/\s*\([^)]*\)\s*$/, '').split(/,|;|\s(?:in|of|on|at|near|across|between|from|for|during|by|off|against|over|to|with|that|which|above|below|owned|led|used|made)\s/)[0].trim();
// judged by the head noun (the last two words of the head): "Ocean liner" is a ship, "Dwarf planet" a place, "City" a city
// An article about an event: its head noun is an event word ("First spaceflight", "1888 aviation accident", "Battle …")
const EVENT_HEAD = /\b(attempt|edition|cup|championship|olympics|games|season|grand prix|event|offensive|battles?|siege|wars?|treaty|massacre|disaster|incident|expedition|election|revolution|invasion|crisis|earthquake|flood|uprising|rebellion|coup|attacks?|bombings?|crash|famine|conference|declaration|campaign|flight|spaceflight|launch|mission|explosion|fire|strike|trial|assassination|coronation|armistice|landings?|raid|offensive|operation|discovery|sinking|shipwreck|riots?|protest|accident|convention|pact|murders?|shootings?|eruption|resolution|ceremony|scandal|race|match|final|game|tournament|festival|exposition|fair|record)$/i;
const isEventPage = p => EVENT_HEAD.test(head(p.description).split(/\s+/).pop() || '') || /^(speed|world|land|altitude|distance) record\b/i.test(head(p.description)) || /^(battle|siege|sack|fall|capture|assassination|murder|siege) of\b/i.test(bare(p.title));
const PLACE_PAIR = /(political party|sovereign state|launch site|air force|great lakes|census-designated place|unincorporated community|personal union|dwarf planet|military coalition|military alliance|oceanic division)$/i;
const isPlace = p => { const h = head(p.description).split(/\s+/); if (/^(country|city|town|village|island|state|capital|region|province|county)\b/i.test(p.description || '')) return true; return PLACE_ORG.test(h[h.length - 1] || '') || PLACE_PAIR.test(h.slice(-2).join(' ')) || PLACE_PAIR.test(h.slice(-3).join(' ')); };
// A general kind of thing, written in Wikipedia's sentence case with a plain description: "Submarine — Watercraft capable
// of independent underwater operation", "Patent", "Democracy", "Tropical cyclone". An office held by many people
// ("Prime Minister of the United Kingdom — Head of government") counts too, unless the description gives a span of years.
const GENERIC_TITLE = t => /^[A-Z][^A-Z0-9]*$/.test(bare(t));
// "American aviation pioneers" is not generic: its first word names a people or a country
const DEMONYM = /^((?!Human\b|Woman\b|Urban\b|Organic\b|Public\b|Electric\b|Basic\b)[A-Z][a-z]+(an|ian|ese|ish|ic|i)|French|Dutch|Swiss|Greek|Thai|Norse|Soviet|Arab|Celtic|Gothic|Inca|Maya|Basque|Czech|Slovak|Welsh|Scots|Irish|NASA|US|UK|EU|UN)\b/;
const GENERIC_DESC = d => !!d && !DEMONYM.test(d) && !/\p{Lu}/u.test(d.slice(1).replace(/\bI\b/g, '')) && !/\d/.test(d.replace(/\d+(st|nd|rd|th)[- ]century/gi, ''));
// A kind of thing is written as a common noun in its own article ("A submarine is…", "…one of three types of plague");
// a proper name is not ("Ceres is a dwarf planet")
const commonNoun = p => {
  const x = String(p.extract || ''); if (!x) return true;
  if (/^(A|An) /.test(x)) return true;
  const w = bare(p.title).split(/\s+/).pop().toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^\\p{L}])${w}s?([^\\p{L}]|$)`, 'u').test(x.replace(/^\S+\s*/, ''));   // lower case, after the first word
};
const isConcept = p => {
  const d = p.description || '';
  if (PERSON.test(head(d)) && /\(\s*(born\s+)?(c\.\s?)?\d{3,4}\s*[–-]|\(born /.test(d)) return false;   // "Founder of the Latter Day Saint movement (1805–1844)" is Joseph Smith
  if (CONCEPT.test(d) && !(/^\d{3,4}\b/.test(d) && !/\b(movement|ideology|philosophy|religion)\b/i.test(d))) return true;   // "1994 agreement between Israel and Jordan" is one treaty                                                     // a movement is an idea even with its years
  if (/\b(from|since|until) \d{3,4}|\d{3,4}\s*[–-]\s*\d{2,4}|\(born/.test(d)) return false;     // a span of years: one holder, one thing
  return OFFICE.test(d) || OFFICE_TITLE.test(bare(p.title)) || (GENERIC_TITLE(p.title) && GENERIC_DESC(d) && commonNoun(p));
};
const isPerson = p => {
  const d = p.description || '';
  if (isConcept(p) || /^\d{1,4}s?\b/.test(d)) return false;
  if (PERSON.test(head(d)) && !/\brevolutionary war\b/i.test(d)) return true;
  // a lifespan in brackets, when the description is not of an event, a thing or a place ("Irish rebellion (1579–1583)")
  if (/\(\s*(born\s+)?(c\.\s?)?\d{3,4}\s*[–-]\s*(c\.\s?)?\d{3,4}\s*\)\s*$|\(born \d{3,4}\)\s*$|\(died \d{3,4}\)\s*$/.test(d)) return !EVENT_WORD.test(d) && !THING.test(d) && !isPlace(p) && !PLACE_ORG.test(d) && !/\b(period|era|history|dynasty|regime|group|organi[sz]ation|empire|kingdom|continuation|company|railway|series|programme|program)\b/i.test(d);
  return !d && /^[^.(]{2,80}\((born|b\.|c\.\s?\d|\d{1,2} \w+ \d{3,4}|\w+ \d{1,2}, \d{3,4}|\d{3,4}\s*[–-])/.test(p.extract || '');
};

// A whole war, conflict or wave of unrest, the backdrop to many days: "American Civil War", "The Troubles — Late
// 1960s–1998 conflict in Northern Ireland", "Arab Spring — 2010s protests and revolutions in the Arab world"
const CONFLICT_DESC = /^(late |early |mid-)?(\d{3,4}s?|\d{1,2}(st|nd|rd|th)[- ]century)(\s*[–-]\s*\d{2,4}s?)?\s+(conflicts?|protests|revolutions|wars|insurgency|unrest|troubles|sociopolitical change)\b/i;
// …unless it is dated to the event's own year with no span of years ("Yemeni revolution — … (2011)"): then it is the event
const datedTo = (p, year) => !!year && new RegExp(`\\b${year}\\b`).test(`${bare(p.title)} ${p.description || ''}`) && !/\d{3,4}\s*[–-]\s*\d{2,4}|\bfrom \d{3,4} to \d{2,4}|\d{3,4}s\b/.test(p.description || '');
const isWhole = (p, year) => (WAR_TITLE.test(norm(bare(p.title))) || CONFLICT_DESC.test(p.description || '')) && !datedTo(p, year);
// Other names an article gives itself: "Zidovudine (ZDV), also known as azidothymidine (AZT)", "General relativity,
// also known as the general theory of relativity"
const aliasesOf = p => {
  const x = String(p.extract || '').slice(0, 300), out = [];
  for (const m of x.matchAll(/\(([A-Z][A-Z0-9-]{1,9})\)/g)) out.push(norm(m[1]));
  for (const m of x.matchAll(/\b(?:also (?:known |called |referred to )?(?:simply |historically )?as|or simply|formerly) (?:the )?([^,.;()"]{3,60})/g)) out.push(...m[1].split(/ or /).map(norm));
  // "the internationally recognized government of the Republic of China": the state it governed
  for (const m of x.matchAll(/\bgovernment of (?:the )?((?:Republic|Kingdom|Empire|Principality|Federation|State|Commonwealth) of [A-Z][\w-]+(?: [A-Z][\w-]+)?)/g)) out.push(norm(m[1]));
  return out.filter(a => a.length > 2);
};
const STOP = new Set(['the', 'of', 'and', 'in', 'on', 'a', 'an', 'de', 'la', 'le', 'du', 'del', 'for', 'to', 'at']);
// every word of the title is somewhere in the sentence, not necessarily together ("Nazi book burnings" in "the Nazis
// stage massive public book burnings", "Andromeda Galaxy" in "the Andromeda nebula is actually another island galaxy")
const partlyNamed = (p, S) => { const w = norm(bare(p.title)).split(' ').filter(x => x.length > 2 && !STOP.has(x));
  return w.length > 1 && w.every(x => new RegExp(` ${x}(s|es)? `).test(S)); };

function pageScore(p, ev, text, all) {
  const year = parseInt(ev.year, 10);
  const title = bare(p.title);
  const t = norm(title);
  let s = 0;
  if (t && (' ' + norm(text) + ' ').includes(' ' + t + ' ')) s += 2;                   // named in the event's sentence
  else if (aliasesOf(p).some(a => (' ' + norm(text) + ' ').includes(' ' + a + ' '))) s += 2;   // by another name ("AZT")
  // its key word early in the sentence ("Joe Biden debates Donald Trump" for "… presidential debate")
  const kw = t.split(' ').pop().replace(/e?s$/, '');
  if (kw.length > 4 && !(' ' + norm(text) + ' ').includes(' ' + t + ' ') && new RegExp(`^.{0,${Math.floor(norm(text).length / 2)}}\\b${kw}`).test(norm(text))) s += 1;
  if (year && new RegExp(`\\b${year}\\b`).test(`${bare(p.title)} ${p.description || ''}`)) s += 3;          // dated to the event
  else if (year && new RegExp(`\\b${year}\\b`).test(p.extract || '')) s += 2;                           // its article mentions the year
  if (EVENT_WORD.test(`${title} ${p.description || ''}`)) s += 1;
  if (t && new RegExp(`\\bfrom (the )?${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} to\\b`).test(norm(text))) s -= 2;   // "switches from the Fujita scale to the new Enhanced Fujita scale": the new one
  // describes itself as part of another linked article: "Moon of Saturn", "1916 battle of World War I"
  const desc = ' ' + norm(p.description) + ' ';
  if (all.some(o => o !== p && norm(bare(o.title)).length > 3 && !isPerson(o) && new RegExp(` (of|in|during|from|at|on|with) (the |a |an )?${norm(bare(o.title)).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} `).test(desc))) s += 2;
  // named early in the sentence, where its subject and object are ("Congress passes the Crittenden–Johnson Resolution … in the wake of Bull Run")
  const at = t ? norm(text).indexOf(t) : -1;
  if (at >= 0 && at < norm(text).length / 2) s += 1;
  // named only in a trailing aside ("ten days before the start of the 1968 Summer Olympics", "in the wake of Bull Run")
  if (at > 0 && /\b(before|after|ahead of|wake of|following|prior to|days? before|weeks? before)\b/.test(norm(text).slice(Math.max(0, at - 40), at))) s -= 2;
  if (isWhole(p, year)) s -= 3;                                                        // a whole war is the backdrop, not the event
  if (isPlace(p)) s -= 2;
  if (isConcept(p)) s -= 3;                                       // "Treaty", "Copyright": the kind of thing, not this one
  return s;
}

// The event is the place's own: it is renamed, founded, becomes independent, joins the UN
const ABOUT_PLACE = /\b(renamed|is founded|was founded|founds|incorporated|becomes (?:a|an|the) [\w .]*(?:state|city|capital|republic|dominion)|joins|(?:becomes?|declares?|gains?|proclaims?|wins?) (?:its )?independen\w+|independen\w+ from|self-rule|autonomous|admitted|annex\w*|ratif\w*|secedes?|member of|falls to|is established|established as|is captured|is liberated|is sacked)\b/i;

// → the same event with the article about the event first (a copy; the original is not changed)
function withMainPage(ev) {
  const pages = ev && Array.isArray(ev.pages) ? ev.pages : [];
  if (pages.length < 2) return ev;
  const text = String(ev.text || '').replace(/\[\[.*?\]\]/g, '').replace(/^[^:]{3,60}:\s+/, '');   // "World War I: …" → the sentence
  const scored = pages.map((p, i) => ({ p, i, s: pageScore(p, ev, text, pages), person: isPerson(p), place: isPlace(p), concept: isConcept(p) || YEAR_PAGE.test(p.description || '') }));
  const first = scored[0], rest = scored.slice(1);
  const whole_ = String(ev.text || '').replace(/\[\[.*?\]\]/g, '');
  const S = ' ' + norm(whole_) + ' ';
  // named in the sentence, allowing a plural ("V-2 rockets" names "V-2 rocket"); a person by surname alone ("the Beilis affair")
  const named = x => { const p = x.p || x, t = norm(bare(p.title)); if (t.length > 2 && (S.includes(' ' + t + ' ') || S.includes(' ' + t + 's ') || S.includes(' ' + t + 'es '))) return true;
    if (aliasesOf(p).some(a => S.includes(' ' + a + ' '))) return true;
    if ((x.person ?? isPerson(p))) { const last = t.split(' ').pop(); return last.length > 3 && S.includes(' ' + last + ' '); } return false; };
  const moveTo = x => ({ ...ev, pages: [x.p, ...pages.filter((_, i) => i !== x.i)], mainPageMovedFrom: bare(first.p.title) });
  const byScore = (a, b) => (b.s - a.s) || (isEventPage(b.p) - isEventPage(a.p));   // a tie goes to the article about an event
  const specificThing = x => !x.person && !x.place && !x.concept && !/^list of/i.test(bare(x.p.title));
  const ABOUT_OPENING = /\b(establishes|(?:is|are|was|were) established|establishment of|founds|founded|founding of|opens|opening of|dedicat\w*|is built|was built|completed|discover\w*)\b/i;   // the place or body itself is the story ("Tombaugh discovers Pluto")

  const ft = norm(bare(first.p.title));
  const year = parseInt(ev.year, 10);
  const whole = x => isWhole(x.p, year);
  const pos = x => { const t = norm(bare(x.p.title)); let i = norm(whole_).indexOf(t); if (i < 0) for (const a of aliasesOf(x.p)) { const j = norm(whole_).indexOf(a); if (j >= 0) { i = j; break; } }
    if (i < 0 && partlyNamed(x.p, S)) i = norm(whole_).indexOf(t.split(' ').filter(w => w.length > 2 && !STOP.has(w))[0]); return i < 0 ? Infinity : i; };
  const byPos = (a, b) => pos(a) - pos(b);
  // "Serbia declares war on the Ottoman Empire, leading to the Serbian Wars for Independence": the war it starts
  if (/\bdeclares? war\b/i.test(text)) {
    const starts = x => new RegExp(`\\(${year}\\s*[–-]`).test(x.p.title.replace(/_/g, ' ')) || new RegExp(`\\bfrom ${year}\\b|^${year}\\b`).test(x.p.description || '');
    const w = rest.find(x => named(x) && starts(x) && /\b(wars?|conflicts?)\b/i.test(`${x.p.title.replace(/_/g, ' ')} ${x.p.description || ''}`));
    if (w) return moveTo(w);
  }
  // "World War II: Battle of the Bulge: Malmedy massacre: …": the last heading is the event itself
  const heads = (/^(?:[^:]{3,60}:\s+)+/.exec(whole_) || [''])[0].split(/:\s+/).map(norm).filter(Boolean);
  if (heads.length > 1) { const h = scored.find(x => norm(bare(x.p.title)) === heads[heads.length - 1]); if (h && h !== first) return moveTo(h); if (h) return ev; }
  // "…is discovered at Spindletop in Beaumont, Texas", "…discovered the Buddha's remains in Piprahwa": where it was found
  const disc = /\bdiscover\w*\b/.exec(norm(text));
  if (disc && !(specificThing(first) && !(GENERIC_TITLE(first.p.title) && GENERIC_DESC(first.p.description)))) {   // not away from the Staffordshire Hoard
    const where = scored.filter(x => !x.person && !x.concept && named(x)).map(x => ({ x, i: norm(text).indexOf(norm(bare(x.p.title)), disc.index) }))
      .filter(o => o.i > disc.index && /\b(at|in|near|on) (the )?$/.test(norm(text).slice(Math.max(0, o.i - 9), o.i)) &&
        /\b(field|site|mine|cave|village|town|city|island|region|state|county|province|river|valley|desert|mountain|lake|bay|sea|ocean|country|suburb|area|park|reef|well)\b/i.test(head(o.x.p.description))).sort((a, b) => a.i - b.i)[0];
    if (where) return where.x === first ? ev : moveTo(where.x);
  }
  const early = x => (' ' + norm(text).split(' ').slice(0, 6).join(' ') + ' ').includes(' ' + norm(bare(x.p.title)) + ' ');
  const dated = x => ev.year && new RegExp(`\\b${parseInt(ev.year, 10)}\\b`).test(`${bare(x.p.title)} ${x.p.description || ''}`);
  // a list is never the event ("List of railway companies involved in the 1923 grouping"): the first other article instead
  if (/^list of/i.test(bare(first.p.title))) { const o = rest.filter(x => !/^list of/i.test(bare(x.p.title)) && !x.concept).sort(byScore)[0]; if (o) return moveTo(o); }
  // something founded, launched or released, named at the start of the sentence ("Facebook … is founded by Mark Zuckerberg",
  // "The original Chrysler Corporation is founded by Walter Chrysler"): its own article, not its founder's
  if (!first.concept && !first.place && !first.person && !WAR_TITLE.test(ft) && early(first) &&
      /\b(is|are|was|were) (founded|established|launched|released|introduced|published|incorporated|formed|created|unveiled|stolen)\b/i.test(text)) return ev;
  // a place first that the sentence does not name, when it names another ("French rule ends in Haiti" with Saint-Domingue
  // linked first): the place it names
  if (first.place && !named(first)) {
    // an article about the event itself, dated to its year ("In Romania, the Iron Guard assassinates over 60 …" → Jilava massacre)
    const evp = rest.filter(x => specificThing(x) && isEventPage(x.p) && datedTo(x.p, year)).sort(byScore)[0];
    if (evp) return moveTo(evp);
    // the specific thing it names ("Romania becomes a signatory of the Tripartite Pact, joining the Axis powers")
    // an event first ("An Exxon oil tanker runs aground …, causing the Exxon Valdez oil spill": the spill, not the company)
    const thing = rest.filter(x => specificThing(x) && !whole(x) && named(x) && !PLACE_ORG.test(head(x.p.description))).sort((a, b) => (isEventPage(b.p) - isEventPage(a.p)) || byPos(a, b))[0];
    if (thing) return moveTo(thing);
    const n = rest.filter(x => x.place && named(x)).sort(byPos)[0];
    // a person named before that place ("Sandinista Daniel Ortega becomes president of Nicaragua", "H. Rap Brown … Georgia")
    // …or anywhere, when the place is only where it happened ("While on tour … in Paris, Rudolf Nureyev defects")
    const setting = n && new RegExp(`\\b(in|at|near|while in) ${norm(bare(n.p.title)).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(norm(text));
    const who = rest.filter(x => x.person && named(x) && (!n || setting || pos(x) < pos(n))).sort(byPos)[0];
    if (who) return moveTo(who);
    if (n) return moveTo(n);
    // "…ending conflict on the Egyptian front of the Yom Kippur War", with only Israel and Egypt linked besides
    const war = rest.find(x => whole(x) && named(x)); if (war) return moveTo(war);
  }
  // a place first and the event is another place being dedicated or opened in it ("In Huntsville, … Eisenhower dedicates the
  // Marshall Space Flight Center"): that one
  const FACILITY = /\b(center|centre|facility|station|airport|stadium|arena|museum|building|bridge|church|cathedral|abbey|temple|hospital|park|observatory|laboratory|university|college|school|tunnel|canal|dam|monument|memorial|theatre|theater|library|zoo)\b/i;
  if (first.place && (/\b(dedicat\w*|opens|opened|inaugurat\w*)\b/i.test(text) || (/\b(city|town|state|country|village|capital|county|province|region|suburb)\b/i.test(head(first.p.description)) && !ABOUT_PLACE.test(text)))) {
    const n = rest.find(x => named(x) && FACILITY.test(head(x.p.description)) && norm(text).indexOf(norm(bare(x.p.title))) > norm(text).indexOf(ft));
    if (n) return moveTo(n);
  }
  // something discovered, named at the start ("Ceres, the largest object in the asteroid belt, is discovered")
  if (first.place && early(first) && /\bdiscover\w*/i.test(text)) return ev;
  // the sentence is filed under the first article ("Shanghai massacre of 1927: …"): that is the event, unless it is a whole war or an idea
  const filed = /^([^:]{3,60}):\s+/.exec(whole_);
  const BACKDROP = /\b(program|programme|project|series|space race|era|period|dynasty|campaign|occupation|expedition|mission)s?\b/i;   // "Apollo program: Apollo 8 is launched"
  if (filed && !first.concept && !whole(first) && !BACKDROP.test(`${bare(first.p.title)} ${first.p.description || ''}`) && norm(filed[1]).startsWith(ft) && !/\bday$/.test(norm(filed[1])) && !(GENERIC_TITLE(first.p.title) && GENERIC_DESC(first.p.description)) && ft.length > 3) return ev;
  // a named kind of thing that is itself the subject, at the start of the sentence ("The polio vaccine, developed by
  // Dr. Jonas Salk, is declared safe"): it stays, when it is more than one word and not an office
  if (first.concept && !OFFICE.test(first.p.description || '') && !OFFICE_TITLE.test(bare(first.p.title)) && ft.split(' ').length > 1 &&
      (' ' + norm(text).split(' ').slice(0, 6).join(' ') + ' ').includes(' ' + ft + ' ')) return ev;
  // a general page whose name is part of another linked page's ("Dreadnought" → "HMS Dreadnought (1906)",
  // "Space Shuttle" → "Space Shuttle Columbia"): the specific one
  if (ft.length > 3 && !first.person) {
    const own = x => norm(bare(x.p.title).replace(/,.*$/, ''));                        // "Marin County, California" is not a kind of California
    const longer = whole(first) ? null : rest.find(x => !x.concept && !x.person && !(x.place && !first.place) && !/^list of/i.test(bare(x.p.title)) && own(x) !== ft && (' ' + own(x) + ' ').includes(' ' + ft + ' '));
    if (longer && !(first.place && ABOUT_PLACE.test(text))) return moveTo(longer);
  }
  // a capital standing for its country ("Following a request from Ankara…"), when the country is linked too
  const cap = /^capital(?: city)? of (.+)$/i.exec(first.p.description || '');
  if (cap && !ABOUT_PLACE.test(text)) { const c = rest.find(x => norm(bare(x.p.title)) === norm(cap[1])); if (c) return moveTo(c); }

  // an idea, an office, a kind of thing or a calendar year first ("Patent", "Prime Minister of the United Kingdom",
  // "Submarine", "AD 69"): the person or thing the sentence names goes first. Something founded or opened can be a place.
  if (first.concept) {
    // an article about the event itself, dated to its year ("1964 murders of activists in Mississippi",
    // "2024 Joe Biden–Donald Trump presidential debate"): before any person
    const eventPage = rest.filter(x => specificThing(x) && year && new RegExp(`\\b${year}\\b`).test(`${bare(x.p.title)} ${x.p.description || ''}`) && EVENT_WORD.test(`${bare(x.p.title)} ${x.p.description || ''}`)).sort(byScore)[0];
    if (eventPage) return moveTo(eventPage);
    // an event whose words are all in the sentence ("Censorship: … the Nazis stage massive public book burnings")
    const told = rest.filter(x => specificThing(x) && isEventPage(x.p) && partlyNamed(x.p, S)).sort(byScore)[0];
    if (told) return moveTo(told);
    // "Archaeologists in Knossos, Crete, discover the first clay tablet … in a script later called Linear B": what was found
    const dv = /\bdiscover\w*\b/.exec(norm(text));
    if (dv) { const f = rest.filter(x => specificThing(x) && named(x) && norm(text).indexOf(norm(bare(x.p.title))) > dv.index).sort(byPos)[0]; if (f) return moveTo(f); }
    const opening = ABOUT_OPENING.test(text);
    const cands = rest.filter(x => named(x) && !x.concept && (!x.place || opening));
    const pick = cands.filter(x => opening && x.place)[0] || cands.filter(x => !x.place).sort(byScore)[0];
    if (pick) return moveTo(pick);
    const dated = rest.filter(x => specificThing(x) && x.s >= 3).sort(byScore)[0];
    if (dated) return moveTo(dated);
    // the place, when the idea is named in the sentence too ("Homosexuality is decriminalized in … New South Wales") or
    // the place is what the sentence starts with ("The Arian Vandal Kingdom ceases…");
    // not for a dated thing ("19th-century sheep farming boom") or one the sentence only describes (Romen Theatre)
    const place = rest.find(x => x.place && named(x));
    if (place && (named(first) || early(place)) && !/\d/.test(first.p.description || '')) return moveTo(place);
    return ev;
  }
  // a whole war first ("World War II: General Sikorski becomes prime minister…"): the specific thing or person named
  if (whole(first)) {
    // "American Civil War: Tennessee secedes" with "Tennessee in the American Civil War" linked
    const inWar = rest.find(x => { const m = new RegExp(`^(.+) (in|during) (the )?${ft.replace(/^the /, '')}$`).exec(norm(bare(x.p.title))); return m && S.includes(' ' + m[1] + ' '); });
    if (inWar) return moveTo(inWar);
    // "Union forces capture Richmond, Virginia": the place taken
    const taken = rest.find(x => x.place && named(x) && new RegExp(`\\b(capture|captures|take|takes|seize|seizes|occupy|occupies|besiege|besieges|liberate|liberates|enter|enters|fall of) (the city of )?${norm(bare(x.p.title)).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(norm(text)));
    if (taken) return moveTo(taken);
    // "Florida becomes the third state to secede": the state's own story, not the Union's
    if (ABOUT_PLACE.test(text)) { const st = rest.filter(x => x.place && named(x)).sort(byPos)[0]; if (st && pos(st) < norm(text).length / 2) return moveTo(st); }
    const best = rest.filter(x => x.s >= 3 && specificThing(x) && !whole(x)).sort(byScore)[0];
    if (best) return moveTo(best);
    const who = rest.find(x => (x.person || specificThing(x)) && named(x) && !whole(x));
    if (who) return moveTo(who);
    const where = rest.filter(x => x.place && named(x) && x.s >= 3).sort(byScore)[0];   // "…that would form the Confederate States of America"
    if (where) return moveTo(where);
    return ev;
  }
  // a famous person first, when the sentence is about a thing they ordered, made or changed ("Hitler signs the order to
  // develop the V-2 rocket", "Wilson … completing the Panama Canal"): that thing's article is the event's
  if (first.person) {
    // "Tsar Peter the Great founds the city of Saint Petersburg": the city's story
    if (/\b(founds|founded|establishes|dedicates|rebuil\w*|renames)\b[^.]*\b(city|town|capital|port|fortress|colony)\b/i.test(text)) {
      const town = rest.find(x => x.place && named(x)); if (town) return moveTo(town);
    }
    const thing = rest.find(x => !x.person && !x.concept && named(x) && THING.test(`${bare(x.p.title)} ${x.p.description || ''}`) && !isPlace({ description: x.p.description }));
    if (thing) return moveTo(thing);
    // "John D. Rockefeller incorporates Standard Oil": the company
    if (/\b(incorporates|founds|establishes|forms|creates|launches|sets up)\b/i.test(text)) {
      const org = rest.find(x => !x.person && named(x) && /\b(company|corporation|conglomerate|multinational|retailer|firm|trust|bank|newspaper|magazine|party|organi[sz]ation|band|brand|order|society)\b/i.test(x.p.description || ''));
      if (org) return moveTo(org);
    }
    // what they discovered, wrote or started ("Otto Hahn discovers nuclear fission", "Einstein submits … the general
    // theory of relativity", "Robespierre inaugurates … the Cult of the Supreme Being", "Hubble's discovery that the
    // Andromeda nebula is another galaxy"): the earliest such article the sentence names
    if (/\b(discover\w*|submits|publishes|proposes|formulates|presents|patents|inaugurates|introduces|unveils)\b/i.test(text)) {
      const found = /\bdiscover\w*\b/i.test(text);   // a discovery can be a place ("discover the archipelago of Franz Josef Land")
      const ofOther = x => rest.some(o => o !== x && named(o) && S.includes(' ' + norm(bare(x.p.title)) + ' of ' + norm(bare(o.p.title)).replace(/^the /, '')));
      const work = rest.filter(x => !x.person && (!x.place || found) && !whole(x) && !OFFICE_TITLE.test(bare(x.p.title)) && !ofOther(x) && (named(x) || partlyNamed(x.p, S))).sort(byPos)[0];
      if (work) return moveTo(work);
      // named by what it is ("James Madison introduces twelve proposed amendments" → "First ten amendments to the U.S. Constitution")
      const what = rest.find(x => !x.person && !x.place && !whole(x) && (() => { const w = norm(head(x.p.description)).split(' ').pop(); return w && w.length > 5 && S.includes(' ' + w + ' '); })());
      if (what) return moveTo(what);
    }
    // "Julius Caesar crosses the Rubicon, signalling the start of civil war": the war it started
    if (/\b(start|beginning|outbreak|end) of (the )?([\w-]+ ){0,2}(war|revolution|rebellion)\b|\bwar (begins|breaks out|ends)\b/i.test(text)) {
      const war = rest.find(x => WAR_TITLE.test(norm(bare(x.p.title)))); if (war) return moveTo(war);
    }
    // the person is the story: appointed, elected, crowned, sworn in ("Winston Churchill is appointed Prime Minister")
    if (early(first) && /^[^.]{0,80}\b(is|are|was) (appointed|elected|crowned|sworn in|proclaimed|named|consecrated|enthroned)\b|^[^.]{0,60}\b(becomes|takes office)\b/i.test(text)) return ev;
    const best = rest.filter(x => x.s >= 4 && specificThing(x)).sort(byScore)[0];
    if (best) return moveTo(best);
    // "Arbogast has Eugenius elected emperor": the person the event happened to, when their article is dated to it
    const other = rest.filter(x => x.person && named(x) && x.s >= first.s + 3).sort(byScore)[0];
    if (other) return moveTo(other);
    return ev;
  }
  if (first.place && (ABOUT_PLACE.test(text) || new RegExp(`discover\\w*(?: of)? (?:the )?${ft.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(norm(text)))) return ev;   // "the discovery of Pluto is announced"                                // "Mobile, Alabama, falls to the Union Army"
  // an event whose words are all in the sentence, after a heading that is not one ("Censorship: … the Nazis stage massive
  // public book burnings"): that event
  const told = rest.filter(x => specificThing(x) && !whole(x) && isEventPage(x.p) && (named(x) || partlyNamed(x.p, S))).sort(byPos)[0];
  if (told && !isEventPage(first.p) && !first.person && !first.place && !dated(first)) return moveTo(told);
  const best = rest.filter(x => x.s >= 3 && specificThing(x)).sort(byScore)[0];
  // the first article is itself an event ("SpaceX COTS Demo Flight 1 — First spaceflight of the Dragon"): it is not swapped
  // for a thing that took part in it (the Falcon 9 rocket)
  if (best && best.s >= first.s + 2 && !(isEventPage(first.p) && !isEventPage(best.p))) return moveTo(best);
  // a publisher, studio or company first and the sentence is about what it put out ("Marvel Comics publishes the first
  // issue of The Incredible Hulk"): that
  if (!first.person && !first.concept && /\b(publisher|company|corporation|studio|label|broadcaster|network|manufacturer|developer)\b/i.test(first.p.description || '') &&
      /\b(publishes|releases|launches|introduces|unveils|debuts|airs|premieres)\b/i.test(text)) {
    const work = rest.filter(x => !x.person && !x.place && named(x)).sort(byPos)[0]; if (work) return moveTo(work);
  }
  // a sport, a company or a series first ("Seven-time Formula One champion Michael Schumacher suffers a head injury"),
  // not an event and not dated: the person the sentence names
  if (!first.place && !first.person && !isEventPage(first.p) && !dated(first) && !ABOUT_OPENING.test(text) &&
      /\b(championship|sport|motorsport|company|corporation|organi[sz]ation|league|team|band|network|franchise|party|agency|brand|competition|association)\b/i.test(first.p.description || '')) {
    const who = rest.find(x => x.person && named(x)); if (who) return moveTo(who);
  }
  // a country, a city or a colony first: the specific thing the sentence is about (the Buenos Aires Convention, the
  // Second Desmond Rebellion), else the person it names. Not when the event is the place's own (renamed, founded,
  // independent, joins the UN).
  if (first.place && !ABOUT_PLACE.test(text)) {
    const specific = rest.filter(x => specificThing(x) && x.s >= Math.max(first.s, 1)).sort(byScore)[0];
    if (specific) return moveTo(specific);
    const who = rest.find(x => x.person && named(x));
    if (who) return moveTo(who);
  }
  return ev;
}

// The war an event belongs to, for spreading the day's top stories ("World War I: …", or a linked war article)
function warOf(ev) {
  const m = /^([^:]{3,60}):\s+/.exec(String(ev.text || '').replace(/\[\[.*?\]\]/g, ''));
  if (m && WAR_TITLE.test(norm(m[1]))) return norm(m[1]).replace(/^first world war$/, 'world war i').replace(/^second world war$/, 'world war ii');
  for (const p of ev.pages || []) { const t = norm(bare(p.title)); if (WAR_TITLE.test(t)) return t; }
  return null;
}

module.exports = { withMainPage, warOf, isPerson, isConcept, isPlace, isEventPage, isWhole, ABOUT_PLACE, WAR_TITLE, _test: { pageScore, isPerson, isConcept, isPlace } };
