// ─── What kind of event is it? ─────────────────────────────────────────────
// Wikipedia's day list leans hard on wars, treaties and rulers. Tagging each event by kind lets the daily pick
// make room for the stories people actually love to read: crimes, disasters, openings and fairs, films and music,
// sports, inventions, firsts and oddities.
// The first matching rule wins, so the order matters: a murder trial is crime, not politics.
const RULES = [
  ['crime',       /\b(murder\w*|serial killer|killer|kidnap\w*|abduct\w*|robbery|robbed|heist|stolen|theft|burglar\w*|arrested|arrest of|executed|execution|hanged|electrocuted|convicted|acquitted|verdict|trial of|gangster|mobster|outlaw|bandit|hijack\w*|crime|criminal|manhunt|fugitive|cult|poison\w*|forger\w*|con man|swindle|shooting|gunman|assassinat\w*|terroris\w*|bomb explodes on board|aircraft bombing)\b/i],
  ['disaster',    /\b(stampede|crowd crush|crush|burns|burned|burnt|destroyed by fire|earthquake|flood\w*|hurricane|typhoon|cyclone|tornado|eruption|erupts|volcan\w*|tsunami|avalanche|landslide|explosion|explodes|blast|fire|blaze|crash\w*|collision|sinks|sank|sinking|shipwreck|capsiz\w*|derail\w*|disaster|catastrophe|epidemic|pandemic|outbreak|famine|collapse\w*|blizzard|heat wave|meltdown|accident)\b/i],
  ['war',         /\b(wars?|genocide|violence|forces of|take control of|takes control of|battle|siege|invasion|invades?|army|armies|troops|military|naval|navy|fleet|offensive|bombing|bombard\w*|air raid|armistice|surrender\w*|ceasefire|occupation|occupies|insurgen\w*|guerrilla|rebels?|rebellion|uprising|mutiny|massacre|campaign against|conquers?|conquest|captures?|sacks?|garrison)\b/i],
  ['sports',      /\b(olympic\w*|championship|champion|super bowl|world series|world cup|stanley cup|grand slam|tournament|league|baseball|football|soccer|basketball|hockey|boxing|boxer|heavyweight|marathon|athlete|home run|touchdown|race|racing|wins the|world record|sprint|chess)\b/i],
  ['culture',     /\b(film|movie|premiere\w*|cinema|album|single|song|singer|band|concert|festival|novel|book|published|publishes|poem|poet|comic|cartoon|animated|broadcast|television|tv series|radio (?:show|drama|program\w*)|show|opera|ballet|theatre|theater|play|painting|painter|artist|sculpture|museum|gallery|exhibit\w*|award|oscar|grammy|emmy|fashion|magazine|newspaper)\b/i],
  ['science',     /\b(launch\w*|spacecraft|space|astronaut|cosmonaut|orbit\w*|moon|lunar|mars|satellite|telescope|planet|comet|asteroid|eclipse|discover\w*|invent\w*|patent\w*|scientist|experiment|vaccine|penicillin|surgery|transplant|medicine|medical|computer|internet|telephone|telegraph|radio|electric\w*|nuclear|atomic|reactor|flight|aircraft|airplane|aviat\w*|rocket|dna|genome|cloned?|element|physicist|chemist)\b/i],
  ['openings',    /\b(opens to the public|grand opening|world'?s fair|exposition|expo|amusement park|theme park|bridge|tunnel|canal|railway|railroad|subway|skyscraper|tower|stadium|zoo|first (?:store|restaurant|franchise))\b/i],
  ['exploration', /\b(expedition|explorer|explores?|circumnavigat\w*|voyage|reaches the|first to reach|summit|north pole|south pole|antarctic\w*|arctic|lands at|landfall|sights?|charts?)\b/i],
  ['religion',    /\b(pope|papal|church|saint|canoniz\w*|bishop|archbishop|cathedral|temple|mosque|synagogue|monastery|relig\w*|heresy|crusade|missionar\w*)\b/i],
  ['politics',    /\b(king|queen|emperor|empress|tsar|czar|sultan|shah|pharaoh|president|prime minister|chancellor|governor|elected|election|crowned|coronation|abdicat\w*|throne|reign|treaty|parliament|congress|senate|constitution|independence|declar\w*|law|act|amendment|government|republic|empire|kingdom|dynasty|annex\w*|unif\w*|ratif\w*|vote|suffrage|coup|revolution|regime|diplomat\w*|summit meeting|conference|deport\w*|exiled?|banish\w*|anarchis\w*|communis\w*|socialis\w*|fascis\w*|protest\w*|strike|junta|house arrest|opposition leader|dissident)\b/i],
];
const KINDS = [...RULES.map(r => r[0]), 'other'];

function kindOf(ev) {
  if (ev.kind && KINDS.includes(ev.kind)) return ev.kind;
  const p = ev.pages?.[0] || {};
  // a battle, or anything a sentence files under a war ("World War I: …", "Korean War: …"), is war — even when the
  // sentence also says "fire" or "accident"
  if (/^(battle|siege|sack|fall|capture|relief|storming) of\b/i.test(String(p.title || '').replace(/_/g, ' ')) ||
      /^[^:]{3,60}\b(war|wars|revolution|rebellion|uprising|crusade|campaign)\b[^:]*:\s/i.test(String(ev.text || ''))) return 'war';
  const text = `${String(ev.text || '').replace(/\[\[.*?\]\]/g, '')} ${(p.title || '').replace(/_/g, ' ')} ${p.description || ''}`;
  for (const [k, re] of RULES) if (re.test(text)) return k;
  return 'other';
}

// The kinds that crowd out everything else when left alone
const HEAVY = new Set(['war', 'politics']);

// Reorder so the first few events on the page are all different kinds (the best of each kind, by score);
// after that the order is by score again.
function diversifyTop(list, n = 5, kindFn = kindOf) {
  const top = [], seen = new Set(), rest = [];
  for (const ev of list) {
    const k = kindFn(ev);
    if (top.length < n && !seen.has(k)) { top.push(ev); seen.add(k); } else rest.push(ev);
  }
  return [...top, ...rest];
}

module.exports = { kindOf, KINDS, HEAVY, diversifyTop };
