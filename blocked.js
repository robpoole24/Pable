// ─── Never on Pable ──────────────────────────────────────────────────────────
// Rob's rule: no Mein Kampf, and no Nazi speeches or propaganda — not as a video, recording, song, film, book or
// document. Histories and newsreels ABOUT the Nazi era stay (that is the history); the propaganda itself does not.
// Every goodie is checked against this before it is saved and again when it is served, so nothing slips in through
// a new source or an old cache.
const NEVER = new RegExp([
  String.raw`\bmein\s*kampf\b`,
  // speeches by Nazi leaders (and Mussolini's), in English or German
  String.raw`\b(adolf\s+)?(hitler|goebbels|himmler|g(ö|oe|o)ring|heydrich|mussolini)'?s?\s+(last\s+|final\s+|famous\s+|full\s+|complete\s+)?(speech|speeches|rede|reden|address|addresses|radio address|broadcast)\b`,
  String.raw`\b(speech|speeches|rede|reden|address)\s+(by|of|from|des)\s+(adolf\s+)?(hitler|goebbels|himmler|g(ö|oe|o)ring|f(ü|ue|u)hrers?)\b`,
  String.raw`\bspeeches from hitler'?s germany\b`,
  String.raw`\bnazi\s+(speech|speeches|propaganda\s+(film|song|songs|march|reel|broadcast|poster|posters)|song|songs|march|marches|anthem|hymn|music)\b`,
  // the propaganda newsreel, films and songs themselves
  String.raw`\b(die\s+)?deutsche\s+wochenschau\b`, String.raw`\bwochenschau\b`,
  String.raw`\btriumph\s+(of\s+the\s+will|des\s+willens)\b`, String.raw`\bder\s+ewige\s+jude\b`, String.raw`\bthe\s+eternal\s+jew\b`,
  String.raw`\bjud\s+s(ü|ue|u)(ß|ss|s)\b`, String.raw`\bhorst[\s-]*wessel`, String.raw`\bsieg\s+heil\b`,
  String.raw`\b(ss|waffen[\s-]*ss|wehrmacht|luftwaffe|hitler\s*youth|hitlerjugend)\s+(march|marches|song|songs|lied|lieder|anthem)\b`,
  String.raw`\bsoldatenlied`, String.raw`\bnational\s*socialist\s+(song|songs|march|anthem|speech)`,
  // neo-Nazi material
  String.raw`\bwhite\s+power\b`, String.raw`\b14\s*words\b`, String.raw`\bturner\s+diaries\b`
].join('|'), 'i');

const TEXT_FIELDS = ['title', 'headline', 'caption', 'name', 'label', 'desc', 'description', 'summary', 'author', 'channel', 'performer', 'style'];
const isBlocked = item => item && typeof item === 'object' && TEXT_FIELDS.some(k => typeof item[k] === 'string' && NEVER.test(item[k]));

// Remove blocked items from every list inside the goodies (lists of lists too, like music.videos)
function scrub(value, depth = 0) {
  if (depth > 4 || !value || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.filter(x => !isBlocked(x)).map(x => scrub(x, depth + 1));
  for (const k of Object.keys(value)) if (value[k] && typeof value[k] === 'object') value[k] = scrub(value[k], depth + 1);
  return value;
}

module.exports = { NEVER, isBlocked, scrub };
