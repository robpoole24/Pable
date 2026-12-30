// ─── What kind of event is it? ─────────────────────────────────────────────
// Wikipedia's day list leans hard on wars, treaties and rulers. Tagging each event by kind lets the daily pick
// make room for the stories people actually love to read: crimes, disasters, openings and fairs, films and music,
// sports, inventions, firsts and oddities.
// The first matching rule wins, so the order matters: a murder trial is crime, not politics.
const RULES = [
  ['crime',       /\b(murder\w*|serial killer|killer|kidnap\w*|abduct\w*|robbery|robbed|heist|stolen|theft|burglar\w*|arrested|arrest of|executed|execution|hanged|electrocuted|convicted|acquitted|verdict|trial of|gangster|mobster|outlaw|bandit|hijack\w*|crime|criminal|manhunt|fugitive|cult (?:leader|members?|followers)|(?:doomsday|japanese|religious) cult|poison\w*|forger\w*|con man|swindle|shooting|gunman|assassinat\w*|terroris\w*|bomb explodes on board|aircraft bombing|riots?|rioters|purge|killings|cyberattacks?|ransomware|malware|data breach|hackers?|imprisonment|(?:is|are|was|were) found guilty|sentenced|extradit\w*|released from [\w ]*prison)\b/i],
  ['disaster',    /\b(smog|air pollution|runs aground|ran aground|burns \d|stampede|crowd crush|crush|burns (?:down|to the ground)|burns(?=\s*[.,;])|burned down|burnt down|power (?:crisis|outage|failure)|blackout|infrastructure failure|destroyed by fire|earthquakes?|flood\w*|hurricane|typhoon|cyclone|tornado|eruption|erupts|volcan\w*|tsunami|avalanche|landslide|explosion|explodes|blast|fire|blaze|crash\w*|collision|sinks|sank|sinking|shipwreck|capsiz\w*|derail\w*|disaster|catastrophe|epidemic|pandemic|outbreak|famine|collapse\w*|blizzard|heat wave|meltdown|accident)\b/i],
  ['war',         /\b(wars?|genocide|violence|forces of|take control of|takes control of|battle|siege|invasion|invades?|army|armies|troops|military|naval|navy|fleet|offensive|bombing|bombard\w*|air raid|armistice|surrender\w*|ceasefire|clashes|occupation|occupies|insurgen\w*|guerrilla|rebels?|rebellion|uprising|mutiny|massacre|campaign against|conquers?|conquest|captures?|captured|sacks?|garrison|peacekeeping|liberat\w*|concentration camp|is defeated|are defeated|militant|jihadis\w*)\b/i],
  ['sports',      /\b(olympic\w*|intercalated games|multi-sport|championship|champion|super bowl|world series|world cup|stanley cup|grand slam|tournament|(?<!national )league(?! of nations)|baseball|football|soccer|basketball|hockey|boxing|boxer|heavyweight|marathon|athlete|home run|touchdown|(?<!space |arms )race|racing|wins the|world record|sprint|chess)\b/i],
  ['culture',     /\b(cantata|diary|awards|film|movie|premiere\w*|cinema|album|single(?!-aisle)|song|singer|songwriter|musician|beatles|rock band|video game|writer|literature|holiday|flag day|arbor day|celebrat\w*|fete|encyclop\w*|band|concert|festival|novel|book|published|publishes|poem|poet|comic|cartoon|animated|broadcast|television|tv series|radio (?:show|drama|program\w*)|show|opera|ballet|theatre|theater|play|painting|painter|artist|sculpture|museum|gallery|exhibit\w*|award|oscar|grammy|emmy|fashion|magazine|newspaper)\b/i],
  ['science',     /\b(insulin|diabetes|hormone|ufo|unidentified flying|tornado\w*|launch\w*|spacecraft|space|astronaut|cosmonaut|orbit\w*|moon|lunar|mars|satellite|telescope|planet|comet|asteroid|eclipse|discover\w*|invent\w*|patent\w*|scientist|experiment|vaccine|penicillin|surgery|transplant|medicine|medical|computer|internet|telephone|telegraph|radio|electric\w*|nuclear|atomic|reactor|flight|aircraft|airplane|aviat\w*|rocket|dna|genome|cloned?|element|physicist|chemist|spaceflight|spaceplane|learned society|difference engine|mathemat\w*|operating system|software|microsoft|airliner|automobile|car|manufactur\w*)\b/i],
  ['openings',    /\b(opens to the public|grand opening|airport|dam|reservoir|world'?s fair|exposition|expo|amusement park|theme park|bridge|tunnel|canal|railway|railroad|subway|skyscraper|tower|stadium|zoo|first (?:store|restaurant|franchise))\b/i],
  ['exploration', /\b(arrives? at|resupply camp|gold rush|sailing trip|settlers|colonists|colony|expedition|explorer|explores?|circumnavigat\w*|voyage|reaches the|first to reach|summit|north pole|south pole|antarctic\w*|arctic|lands at|landfall|sights?|charts?)\b/i],
  ['religion',    /\b(theolog\w*|guru|sikh\w*|khalsa|biblical|scrolls|pope|papal|vatican|curia|church|ecumenical council|council of (?:trent|nicaea|chalcedon|ephesus|constance|basel|florence|clermont|toledo|whitby|constantinople|the church)|ecumenical|muslim|islamic|prophet|miracle|apparition|ahmadiyya|hindu\w*|buddhis\w*|islam\b|jesuits?|yuga|christianity|scientology|saint|canoniz\w*|bishop|archbishop|cathedral|temple|mosque|synagogue|monastery|relig\w*|heresy|crusade|missionar\w*)\b/i],
  ['politics',    /\b(king|queen|emperor|empress|tsar|czar|sultan|shah|pharaoh|president|prime minister|chancellor|governor|elected|election|crowned|coronation|abdicat\w*|throne|reign|treaty|parliament|congress|senate|constitution|independence|declar\w*|law|act|amendment|government|republic|empire|kingdom|dynasty|annex\w*|unif\w*|ratif\w*|vote|suffrage|coup|revolution|regime|diplomat\w*|summit meeting|conference|deport\w*|exiled?|banish\w*|anarchis\w*|communis\w*|socialis\w*|fascis\w*|protest\w*|strike|junta|house arrest|opposition leader|dissident|united nations|league of nations|convention|agreement|supreme court|political party|expuls\w*|european union|nazi|leader|premier|chairman|meets? with|dictatorship|democracy|revolutions|appointed|appoints|is banned|bans|director of|purchase[ds]?|cedes|ceded|territory|territorial|compact of|royal charter|deposed|deposes|resigns|authority of|ordinances?|organi[sz]ation of american states|legal tender|secret police|claimant|pretender|revolutionary)\b/i],
];
const KINDS = [...RULES.map(r => r[0]), 'other'];

// Signals strong enough to settle the kind before the general rules: "Fiji becomes independent" is politics even though
// nothing in it says king or treaty; "The Hoover Dam is dedicated" is an opening; a Fields Medal is science, not an award show
const FIRST = [
  ['religion', /\b(pope(?! air force| field)|antipope|conclave|papal bull|state religion|cult of the|hijrah|of muhammad|miracle of|apparitions?|(?:spanish|franciscan|jesuit|catholic|first|christian) mission\b)/i],
  ['crime',    /\b(burned at the stake|suicide bomb\w*|bomb attack|vehicle-ramming|ramming attack|drove a (?:van|truck|car) into|stabbing|slashing|detain\w*|terror attacks?|sniper|bombs? (?:explode|detonate)s?|bomb (?:prematurely )?detonates|series of bombs|provisional ira|al-qaeda|witchcraft trial|hijack\w*|sarin|gas attack|cyberattacks?|ransomware|malware|data breach|(?:is|are|was|were) found guilty)\b/i],
  ['politics', /\b(becomes? (?:an? )?independen\w*|declares? (?:its )?independence|recogni[sz]e[sd]? the independence|independence (?:of|from)|joins the united nations|joins the un\b|admitted to the united nations|becomes the \w+ (?:u\.s\. )?state|ratif(?:y|ies)|self-rule|autonomous republics?|supreme court|v\. \w|nobel peace prize|joins the (?:united arab emirates|european union|nato|commonwealth)|(?:general|parliamentary|presidential|legislative|federal) elections?|wins the \d{4} [\w ]*election|takes office|sworn in|is inaugurated|admitted as (?:the )?[\w .]*states?|member of nato|declaration(?! of war)|propaganda|royal family|general strike|wildcat strike|sets (?:himself|herself) on fire|self-immolat\w*|currency|chairman of|council of ministers|missile crisis|confrontation|standoff|(?:becomes|declared) (?:the )?(?:first )?[\w ]*republic|republic day|joint comprehensive plan|chosen as|provisional president|elected (?:the )?[\w -]*president|multi-party|free elections|is constituted|national emergency|state of emergency|lockdown|dissolves|abolish\w*|scandal|attorney general|stock (?:market|exchange)|financial crisis|economic crisis|dow jones|nikkei|joins? the (?:eu|eurozone|european economic community|schengen)|adopts the euro|eurozone|truce|debates?|special status|bifurcat\w*|roman province|becomes a [\w ]*province|trade unions?|claims the throne|ascends the throne|coup|activists|protesters?|treason|political party|elections?|re-elected|is elected|ratif(?:y|ies|ied)|treaty|treaties|speech|is banned|appointed (?:the )?(?:first )?(?:director|minister|prime minister|chancellor|governor|secretary|ambassador|chief|head)|becomes the capital|withdraw\w* from the (?:commonwealth|united nations|european union|eu|nato|league)|decriminali[sz]\w*|legali[sz]\w*|rall(?:y|ies) (?:are |is )?held|eight-hour|(?:stage|stages|staged|calls?) a strike|strikers|(?:railroad|rail|miners'?|labou?r|workers'?|dock|steel) strike|court of human rights|court of justice)\b/i],
  // a race and the accident in it are the sport's story ("Ayrton Senna is killed in an accident during the San Marino Grand Prix")
  ['sports',   /\b(grand prix|formula one|indianapolis 500|tour de france)\b/i],
  // the sky: a comet hitting Jupiter is astronomy, not a disaster
  ['science',  /\b((?:the|a) comet|comets|jupiter|asteroids?|nebula|galax(?:y|ies)|astronom\w*|sunspots?)\b/i],
  ['disaster', /\b(collides?|collision|crashes|covid-19|plague|pandemic)\b/i],
  ['culture',  /\b(premieres?|premiered|episode|sitcom)\b/i],
  // an aircraft's or a medicine's own page ("Wide-body airliner", "Antiretroviral medication"): read from the description only,
  // so troops "with tanks and aircraft" stay war
  ['science',  /\b(airliner|aircraft|airplane|medication|vaccine)$/i, 'head'],
  ['science',  /\b(approves the [\w -]*drug|maiden (?:\([^)]*\) )?flight|locomotive|inoculat\w*|vaccinat\w*|social network\w*|supernova|programming language|extinct\w*|last known|species|the last [\w ]{3,30} dies|first flight|deciphe\w*|hieroglyph\w*|wind gust|ceases manufacture|fields medal|nobel prize in (?:physics|chemistry|physiology|medicine)|abel prize|turing award)\b/i],
  ['culture',  /\b(nobel prize in literature|unveiled|actress|actor)\b/i],
  ['openings', /\b(is dedicated|are dedicated|dedicat\w+ (?:the|a)\b|opening of the|founds the (?:city|town)|(?:is|are) launched in|begins sea trials|is christened|maiden voyage|begins operation|(?:dike|dam|levee) [\w ]*is closed|opens(?! fire)\b|(?:city|town) of [\w .]+ is founded|\(now \w+\)[^.]* is founded)\b/i],
];


function kindOf(ev) {
  if (ev.kind && KINDS.includes(ev.kind)) return ev.kind;
  const p = ev.pages?.[0] || {};
  // a battle, or anything a sentence files under a war ("World War I: …", "Korean War: …"), is war — even when the
  // sentence also says "fire" or "accident"
  if (/^(battle|siege|sack|fall|capture|relief|storming) of\b/i.test(String(p.title || '').replace(/_/g, ' ')) ||
      /^[^:]{3,60}\b(war|wars|revolution|rebellion|uprising|crusade|campaign)\b[^:]*:\s/i.test(String(ev.text || ''))) return 'war';
  const text = `${String(ev.text || '').replace(/\[\[.*?\]\]/g, '')} ${(p.title || '').replace(/_/g, ' ')} ${p.description || ''}`;
  // a work's own page ("2004 video game", "1978 musical by Lloyd Webber"): culture, whatever its title says (Grand Theft Auto)
  if (/^(\d{3,4} )?(\w+ )?(video game|film|novel|album|single|song|musical|opera|television series|tv series|play)\b/i.test(p.description || '')) return 'culture';
  // a law's own page ("1968 United States law regarding federal holidays"): politics
  if (/\b(law|legislation|statute)\b/i.test(p.description || '')) return 'politics';
  const MEETING = /\b(conference|summit|talks|negotiations|session|congress|parliament|trial|offensive|exhibition|exposition|fair|olympic\w*|games)\b/i;
  for (const [k, re, only] of FIRST) {
    // 'head': the description's own noun ("Wide-body airliner"), not "1988 aircraft bombing" or "German dive bomber"
    const said = only === 'head' ? String(p.description || '').split(/,|;|\s(?:in|of|on|at|by|for|from|with|used|built|designed|developed|made)\s/)[0].trim() : String(ev.text || '') + (k !== 'openings' && k !== 'disaster' ? ' ' + (p.description || '') : '');
    if (re.test(said) && !(k === 'openings' && MEETING.test(String(ev.text || '')))) return k;
  }
  if (/\b(city|town|capital|village|settlement|municipality)\b/i.test(p.description || '') && /\b(is|was) founded\b/i.test(String(ev.text || ''))) return 'openings';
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
