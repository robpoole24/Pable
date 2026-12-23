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
const PERSON = /\b(born|astronomer|politician|statesman|actor|actress|singer|songwriter|rapper|musician|writer|author|novelist|poet|painter|sculptor|artist|architect|composer|conductor|philosopher|theologian|scientist|physicist|chemist|biologist|mathematician|engineer|inventor|explorer|aviator|astronaut|cosmonaut|businessman|businesswoman|entrepreneur|footballer|cricketer|boxer|wrestler|athlete|player|coach|activist|journalist|lawyer|judge|jurist|soldier|officer|general|admiral|commander|monk|nun|saint|pope|bishop|cardinal|king|queen|emperor|empress|prince|princess|duke|duchess|sultan|tsar|pharaoh|president|prime minister|chancellor|governor|senator|diplomat|spy|criminal|murderer|outlaw|assassin|killer|terrorist|gunman|perpetrator|dictator|tyrant|leader|revolutionary|warlord|chieftain|anarchist|serial killer|founder|pioneer)\b/i;
const PLACE_ORG = /\b(country|sovereign state|state of|province|capital|city|town|village|municipality|island|river|mountain|region|territory|county|district|company|corporation|airline|agency|institute|university|college|school|organi[sz]ation|political party|newspaper|band|army|navy|air force|military|team|club|facility|launch site|spaceport|base|center|centre|station|airport|harbou?r|port|museum|building|stadium|arena|venue|park|prison|jail|penitentiary|camp|cemetery|hospital|palace|castle|hotel|theatre|theater|lake|great lakes|sea|ocean|bay|gulf|strait|desert|forest|valley|peninsula|planet|department|ministry|commission|bureau)\b/i;
// An idea, a field or a kind of thing ("Anarchism", "Jazz"): the backdrop. When one comes first, the person or thing
// the sentence is about goes first instead, even a person ("Emma Goldman is deported" is her story, not anarchism's).
// A year's own page ("AD 69: calendar year") is never the event
const YEAR_PAGE = /\b(calendar year|leap year|common year|year of the|decade|century|millennium)\b/i;
// Things a person orders, builds, signs or launches: a weapon, a vehicle, a law, a document, a work
const THING = /\b(rocket|missile|weapon|bomb|gun|rifle|tank|aircraft|airplane|plane|ship|submarine|vehicle|car|locomotive|spacecraft|satellite|law|act|bill|decree|edict|order|treaty|proclamation|document|letter|manifesto|novel|book|poem|painting|symphony|opera|song|film|album|invention|device|machine|computer|program|programme|project|operation|plan|policy|reform)\b/i;
const CONCEPT = /\b(philosophy|ideology|political movement|social movement|movement|religion|faith|field of|branch of|academic discipline|concept|theory|genre|art style|language|ethnic group|profession|occupation|type of|form of|sport played|agreement between|under international law|legal concept|legal instrument|doctrine|christolog\w*|theolog\w*|heresy|belief system|denominations?|method of|system of|holiday)\b/i;
const EVENT_WORD = /\b(battle|siege|war|treaty|massacre|disaster|incident|expedition|eclipse|election|revolution|invasion|crisis|earthquake|flood|uprising|rebellion|coup|attack|bombing|crash|famine|conference|declaration|campaign|flight|launch|mission|explosion|fire|strike|trial|assassination|coronation|armistice|landing|landings|raid|offensive|operation|discovery|sinking|shipwreck|riot|protest|act|accident|trials|convention|conventions|treaties|accords?|pact)\b/i;

const isPerson = p => PERSON.test(p.description || '') || /\(\s*(born\s+)?\d{3,4}\s*[–-]\s*\d{3,4}\s*\)\s*$|\(born \d{3,4}\)\s*$/.test(p.description || '') || /^[^.(]{2,80}\((born|b\.|c\.\s?\d|\d{1,2} \w+ \d{3,4}|\w+ \d{1,2}, \d{3,4}|\d{3,4}\s*[–-])/.test(p.extract || '');

function pageScore(p, ev, text, all) {
  const year = parseInt(ev.year, 10);
  const title = bare(p.title);
  const t = norm(title);
  let s = 0;
  if (t && (' ' + norm(text) + ' ').includes(' ' + t + ' ')) s += 2;                   // named in the event's sentence
  if (year && new RegExp(`\\b${year}\\b`).test(`${p.description || ''} ${p.extract || ''}`)) s += 3;   // dated to the event
  if (EVENT_WORD.test(`${title} ${p.description || ''}`)) s += 1;
  // describes itself as part of another linked article: "Moon of Saturn", "1916 battle of World War I"
  const desc = ' ' + norm(p.description) + ' ';
  if (all.some(o => o !== p && norm(bare(o.title)).length > 3 && desc.includes(' ' + norm(bare(o.title)) + ' '))) s += 2;
  if (WAR_TITLE.test(t)) s -= 3;                                                       // a whole war is the backdrop, not the event
  if (PLACE_ORG.test(p.description || '')) s -= 2;
  if (CONCEPT.test(p.description || '')) s -= 3;                                       // "Treaty", "Copyright": the kind of thing, not this one
  return s;
}

// → the same event with the article about the event first (a copy; the original is not changed)
function withMainPage(ev) {
  const pages = ev && Array.isArray(ev.pages) ? ev.pages : [];
  if (pages.length < 2) return ev;
  const text = String(ev.text || '').replace(/\[\[.*?\]\]/g, '').replace(/^[^:]{3,60}:\s+/, '');   // "World War I: …" → the sentence
  const scored = pages.map((p, i) => ({ p, i, s: isPerson(p) ? -99 : pageScore(p, ev, text, pages) }));
  const first = scored[0];
  // named in the sentence, allowing a plural ("V-2 rockets" names "V-2 rocket")
  const whole = String(ev.text || '').replace(/\[\[.*?\]\]/g, '');
  const named = p => { const t = norm(bare(p.title)), s = ' ' + norm(whole) + ' '; return t.length > 2 && (s.includes(' ' + t + ' ') || s.includes(' ' + t + 's ') || s.includes(' ' + t + 'es ')); };
  const moveTo = x => ({ ...ev, pages: [x.p, ...pages.filter((_, i) => i !== x.i)], mainPageMovedFrom: bare(first.p.title) });
  // an idea or a calendar year first ("Anarchism", "AD 69"): the person or thing the sentence names goes first
  if ((CONCEPT.test(first.p.description || '') || YEAR_PAGE.test(first.p.description || '')) && !named(first.p)) {
    const subject = scored.slice(1).find(x => named(x.p) && !PLACE_ORG.test(x.p.description || ''));
    if (subject) return moveTo(subject);
  }
  // a famous person first, when the sentence is about a thing they ordered or made ("Hitler signs the order to develop
  // the V-2 rocket"): that thing's article is the event's, not the person's (whose readership would rank it first)
  if (isPerson(first.p)) {
    const thing = scored.slice(1).find(x => x.s > -99 && named(x.p) && !PLACE_ORG.test(x.p.description || '') && THING.test(x.p.description || ''));
    if (thing) return moveTo(thing);
  }
  const best = scored.slice(1).filter(x => x.s >= 3 && !PLACE_ORG.test(x.p.description || '')).sort((a, b) => b.s - a.s)[0];
  if (best && best.s >= first.s + 2) return moveTo(best);
  // a country or a general idea first ("Colombia becomes a signatory to the Buenos Aires copyright treaty"), and one of the
  // other links is the specific thing (the Buenos Aires Convention): that one, even when the sentence words it differently
  const firstDesc = first.p.description || '';
  if (PLACE_ORG.test(firstDesc) || CONCEPT.test(firstDesc)) {
    const specific = scored.slice(1).filter(x => x.s > -99 && x.s >= Math.max(first.s, 0) && !PLACE_ORG.test(x.p.description || '') && !CONCEPT.test(x.p.description || '') && !YEAR_PAGE.test(x.p.description || '') && !/^list of/i.test(bare(x.p.title)))
      .sort((a, b) => b.s - a.s)[0];
    if (specific) return moveTo(specific);
    // "Burma's ruling junta puts opposition leader Aung San Suu Kyi under house arrest": her story, not the country's
    if (PLACE_ORG.test(firstDesc)) { const who = scored.slice(1).find(x => isPerson(x.p) && named(x.p)); if (who) return moveTo(who); }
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

module.exports = { withMainPage, warOf, _test: { pageScore, isPerson } };
