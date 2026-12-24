import type { Category } from '../types';

/**
 * Keyword classifier. Every category is a published, inspectable rule rather
 * than a model judgement, so a reader can see exactly why an item was filed
 * where it was. Items can carry more than one category.
 */

interface Rule {
  category: Category;
  /** Matched on word boundaries against title + summary. */
  terms: string[];
  /** Score added per distinct term found. */
  weight: number;
}

const RULES: Rule[] = [
  {
    category: 'war',
    weight: 3,
    terms: [
      'war', 'warfare', 'invasion', 'invade', 'invaded', 'offensive', 'airstrike',
      'air strike', 'strikes', 'shelling', 'bombardment', 'bombing', 'missile',
      'drone strike', 'drone attack', 'ceasefire', 'truce', 'front line',
      'frontline', 'troops', 'soldiers', 'military operation', 'insurgent',
      'insurgency', 'militant', 'militants', 'rebel', 'rebels', 'militia',
      'armed group', 'combat', 'killed in fighting', 'casualties', 'artillery',
      'occupied', 'occupation', 'siege', 'conflict', 'clashes', 'gunmen',
      'massacre', 'atrocities', 'war crimes', 'genocide', 'coup',
    ],
  },
  {
    category: 'politics',
    weight: 2,
    terms: [
      'election', 'elections', 'vote', 'voters', 'ballot', 'referendum',
      'parliament', 'congress', 'senate', 'president', 'prime minister',
      'chancellor', 'minister', 'cabinet', 'government', 'opposition',
      'coalition', 'impeachment', 'resign', 'resignation', 'sworn in',
      'inauguration', 'legislation', 'bill passed', 'policy', 'diplomat',
      'diplomacy', 'summit', 'treaty', 'sanctions', 'ambassador',
      'foreign ministry', 'state visit', 'protest', 'protests', 'demonstration',
      'strike action', 'court ruled', 'supreme court', 'indicted',
    ],
  },
  {
    category: 'economy',
    weight: 2,
    terms: [
      'economy', 'economic', 'inflation', 'interest rate', 'central bank',
      'recession', 'gdp', 'unemployment', 'jobs report', 'stocks', 'shares',
      'markets', 'bond', 'currency', 'exchange rate', 'devaluation', 'tariff',
      'tariffs', 'trade deal', 'trade war', 'exports', 'imports', 'debt',
      'default', 'bailout', 'budget', 'deficit', 'imf', 'world bank',
      'investment', 'merger', 'acquisition', 'bankruptcy', 'layoffs',
    ],
  },
  {
    category: 'energy',
    weight: 3,
    terms: [
      'oil', 'crude', 'brent', 'wti', 'opec', 'natural gas', 'lng', 'pipeline',
      'refinery', 'barrel', 'petrol', 'gasoline', 'diesel', 'fuel price',
      'electricity', 'power grid', 'blackout', 'power cut', 'nuclear plant',
      'nuclear reactor', 'renewable', 'solar power', 'wind farm', 'coal',
      'energy crisis', 'energy prices', 'gazprom', 'saudi aramco',
    ],
  },
  {
    category: 'disasters',
    weight: 3,
    terms: [
      'earthquake', 'quake', 'aftershock', 'tsunami', 'hurricane', 'typhoon',
      'cyclone', 'tornado', 'flood', 'flooding', 'flash flood', 'landslide',
      'mudslide', 'drought', 'famine', 'wildfire', 'bushfire', 'forest fire',
      'volcano', 'volcanic', 'eruption', 'heatwave', 'heat wave', 'blizzard',
      'storm surge', 'evacuated', 'evacuation', 'state of emergency',
      'death toll', 'rescuers', 'epidemic', 'outbreak', 'cholera', 'ebola',
      'humanitarian crisis', 'displaced', 'severe weather', 'winter storm',
      'snowstorm', 'tropical storm', 'avalanche', 'extreme heat',
    ],
  },
  {
    category: 'press',
    weight: 4,
    terms: [
      'press conference', 'press briefing', 'news conference', 'briefing room',
      'press secretary', 'addresses the nation', 'address to the nation',
      'statement to reporters', 'spokesperson said', 'live: ', 'speech at',
      'remarks at', 'testimony', 'testifies', 'hearing on', 'joint statement',
      'in his own words', 'full speech', 'q&a with',
    ],
  },
];

/**
 * Active hostilities: terms that report fighting actually happening, as
 * distinct from the wider "war and conflict" category.
 *
 * The two bars are deliberately different. The category is a browsing aid and
 * can afford to be generous: a reader filtering for war news is happy to see
 * an arms-sale story or a defence-policy piece. A country's conflict *status*
 * is an evidential claim, and the same generosity there is how Japan ends up
 * coloured as a war zone because of a missile-production agreement and a
 * history piece about 1945.
 *
 * Terms excluded on purpose, each observed producing a false status in live
 * data: "missile" (arms sales and production), "strikes" (industrial action),
 * "troops" and "soldiers" (deployments, parades, veterans), "conflict" itself
 * (as in "avert fresh conflict"), and "crisis".
 */
export const ACTIVE_HOSTILITY_TERMS = [
  'war', 'warfare', 'invasion', 'invade', 'invaded', 'invading', 'offensive',
  'airstrike', 'air strike', 'shelling', 'shelled', 'bombardment', 'bombing',
  'bombed', 'ceasefire', 'truce', 'front line', 'frontline', 'military operation',
  'insurgency', 'militants', 'rebels', 'militia', 'armed group', 'combat zone', 'in combat',
  'artillery', 'occupied', 'occupation', 'siege', 'besieged', 'clashes',
  'gunmen', 'massacre', 'atrocities', 'war crimes', 'genocide', 'coup',
  'drone strike', 'drone attack', 'air raid', 'rocket attack', 'missile strike',
  'missile attack', 'ground operation', 'paramilitary', 'ethnic cleansing',
];

/*
 * Deaths are evidence of fighting only when something military caused them.
 * "Killed in" and "death toll" used to count on their own, and marked Peru as
 * a conflict zone for a mudslide and South Africa for two bus crashes.
 */
const ARMS =
  '(?:air ?|drone |missile |rocket )?strikes?|airstrikes?|air ?raids?|shelling|bombardments?|missiles?|drones?|barrage|troops|soldiers|army|military|forces';
const HARM = 'kill(?:s|ed|ing)?|dead|wound(?:s|ed|ing)?|injur(?:e|es|ed|ing)|pound(?:s|ed|ing)?|slam(?:s|med)?|destroy(?:s|ed|ing)?';
const ARMED_HARM: [string, RegExp][] = [
  ['deadly strikes', new RegExp(`\\b(?:${ARMS}|attacks)\\b(?:\\W+[\\w'\u2019-]+){0,8}?\\W+(?:${HARM})\\b`, 'i')],
  ['deadly strikes', new RegExp(`\\b(?:${HARM})\\b(?:\\W+[\\w'\u2019-]+){0,5}?\\W+(?:in|by|after|as)\\b(?:\\W+[\\w'\u2019-]+){0,3}?\\W+(?:${ARMS})\\b`, 'i')],
  ['deadly strikes', /\bdeadly (?:[\w-]+ )?(?:(?:air|drone|missile) )?(?:strikes?|airstrikes?|raids?)\b/i],
  ['strikes', /\blaunch(?:es|ed|ing)?\b(?: [\w-]+){0,3} (?:strikes|(?:air|drone|missile) (?:strikes?|raids?)|airstrikes?) (?:on|against)\b/i],
  ['fighting', /\b(?:amid|heavy|intensif\w+|intense|renewed|fierce) fighting\b|\bfighting (?:between|grips|threatens|rages|intensifies|continues|erupts|spreads|with (?:gangs|rebels|militants|insurgents))\b/i],
];

/** What else kills, strikes or involves soldiers. */
const NOT_ARMED =
  /\b(crash\w*|accident\w*|collision|collid\w+|derail\w*|lightning|(?:earth)?quakes?|storms?|cyclones?|hurricanes?|typhoons?|tornado\w*|floods?|flooding|landslides?|mudslides?|avalanches?|wildfires?|hunger strikes?|walkouts?|unions?|exercises?|drills?|training|sharks?|bears?|dogs?|cyber\w*|heart attacks?|drug|smuggl\w+|virus|outbreak)\b/i;

/**
 * Headlines that list many countries at once. A digest naming a dozen
 * places is not evidence about any one of them.
 */
const DIGEST = /\bin brief\b|\bbriefing\b|\broundup\b|\bround-up\b|\bwhat we know\b|\blive updates?\b|\bnews in brief\b|\bthis week in\b|\bmorning mail\b/i;

/**
 * Civil-unrest context. "Clashes" covers both a border firefight and scuffles
 * at a demonstration, and the second is not armed conflict; a march in Paris
 * was enough to colour France as a war zone. When the only hostility term is
 * one of these and the headline is plainly about a protest, it does not count.
 */
const PROTEST = /\bprotest|\bmarch(es|ing)?\b|\bdemonstrat|\brally\b|\brallies\b|\bpicket|\bstrike action\b/i;
const UNREST_ONLY = new Set(['clashes', 'clash']);

/** What people are tried for, and the words that say this is about the trial. */
const TRIED = new Set(['war crimes', 'atrocities', 'genocide', 'massacre', 'coup', 'war', 'militia', 'militants', 'rebels']);
const COURT = /\b(?:court|sentenc\w+|convict\w*|trials?|tribunal|arrest\w*|charged|charges|prosecut\w+|jail\w*|judges?|extradit\w+|lawsuit|sues?|acquit\w*|pardon\w*|death row|ICC|ICJ)\b/i;

/**
 * Trade disputes have truces too: "Can US and China maintain their brittle
 * truce in 2027?" The word needs another hostility term beside it.
 */
const WEAK_ALONE = new Set(['truce']);

/**
 * Hostility words used as metaphor. A trade war is not a war, and these
 * phrases were colouring peaceful countries: "Germany wants to avoid China
 * trade war" made Germany a conflict zone.
 */
const METAPHOR =
  /\b(coalition|thumb|star|trade|tariff|price|bidding|turf|culture|chip|currency|class|cyber|hybrid|information|propaganda|drug|streaming|format|flame|edit|bus|console)[- ]wars?\b|\bwar of words\b|\bwar on (drugs|poverty|terror|waste|cash|woke|christmas)\b|\bwar chest\b|\bprice war\b|\bwar paint\b|\bwar gaming\b|\btug of war\b|\b(economic|cyber|hybrid|trade|legal|political|psychological|information) warfare\b|\bpitch invasions?\b|\bwar criminals?\b|\bwar[- ](?:torn|ravaged|weary|scarred|hit|wracked)\b|\bproxy wars?\b|\bacts? of war\b|\bwar (?:widow|hero|film|movie|memorial|machine)s?\b|\bsince (?:the )?war\b|\binva(?:de|des|ded|ding)\b.*\b(?:pitch|field|court|stage)\b|\binvasion day\b|\bbets? on (the )?war\b/i;

/**
 * Historical reference, not current fighting. "The Bundestag has debated the
 * genocide Germany carried out in Namibia a century ago" is not evidence that
 * Namibia is at war.
 */
const HISTORICAL =
  /\b(world war|ww[12]|wwii|wwi|cold war|civil war of|great war)\b|\b(years|decades|centur(y|ies)) ago\b|\b(?:1[89]\d\d|20[01]\d)\b|\banniversar/i;

/**
 * Warning, risk and hypothetical framing. "Iran's supreme leader warns US,
 * Israel against war" reports a threat, not hostilities, and marked Israel as
 * a conflict zone on the strength of a speech.
 */
const HYPOTHETICAL =
  /\bwarns?\b|\bwarned\b|\bwarning\b|\b(risk|threat|fear|fears|prospect|brink|verge|spectre|specter) of\b|\bcould (lead to|trigger|spark|mean)\b|\bwould (be|mean|lead to|trigger|spark)\b|\bif war\b|\bprepares? for war\b|\bavoid (a )?war\b|\bagainst war\b|\bwar (?:is )?loom|\bno (?:immediate )?plans?\b|\brul(?:es|ed|ing) out\b|\bplan(?:s|ned)?(?: to)? strikes?\b|\bwar[- ]?game/i;

/**
 * Who the hostilities belong to, as named in the headline.
 *
 * A war named in a headline often belongs to somewhere else, and the country
 * the headline leads with is a bystander: "Chinese firm agrees to build rail
 * tunnels in Qatar amid Iran war" is not evidence about Qatar, and "Tunisians
 * drawn into Russia's war in Ukraine" is not evidence about Tunisia.
 *
 * This returns the proper-noun spans bound to the hostility by a possessive
 * ("Russia's war"), a preposition ("war in Ukraine") or attribution ("Iran
 * war"). The caller resolves them to countries and requires that the country
 * it is about is one of them. Capitalisation is the proper-noun signal, so
 * this reads the original title, not a lowercased copy.
 */
/**
 * Regions larger than a country. A war bound to one of these belongs to no
 * single state: "Hong Kong poised for capital inflow amid unrest in France,
 * Middle East war" is not evidence about Hong Kong.
 *
 * Kept separate from an unresolvable phrase, because those are usually a
 * region INSIDE the country and the war is genuinely its own - "Ethiopia
 * acquires Russian fighter jets amid war in Tigray" is evidence about
 * Ethiopia, and treating every unresolvable phrase as disqualifying dropped
 * it.
 */
export const SUPRANATIONAL =
  /^(the )?(middle east|near east|far east|europe|africa|asia|north america|south america|latin america|central america|the americas|americas|eurasia|oceania|balkans|sahel|horn of africa|caucasus|south caucasus|gulf|persian gulf|arabian peninsula|levant|maghreb|west africa|east africa|central africa|southern africa|north africa|central asia|south asia|southeast asia|south east asia|east asia|western europe|eastern europe|pacific|indo[- ]pacific|mediterranean|red sea|black sea|baltics|scandinavia|west bank and gaza|global south|west|western world)$/i;

const PROPER = "[A-Z][\\w'\u2019-]*(?: [A-Z][\\w'\u2019-]*){0,2}";
// Many papers write headlines With Capitals, "Drone Strike On Kyiv" included.
const either = (words: string) => words.replace(/\b[a-z]/g, (c) => `[${c.toUpperCase()}${c}]`);
const OWNED = [
  new RegExp(`(${PROPER})['\u2019]s ${either('(?:war|invasion|offensive|occupation)')}`, 'g'),
  new RegExp(
    either('(?:war|conflict|fighting|invasion|offensive|occupation|ceasefire|truce|shelling|bombing|attacks?|raids?|(?:air ?|drone |missile )?strikes?) (?:in|with|against|on|of) (?:the )?') +
      `(${PROPER})`,
    'g',
  ),
  new RegExp(`(${PROPER}) ${either('(?:war|conflict)')}\\b`, 'g'),
];

export function hostilityOwnerPhrases(title: string): string[] {
  const out: string[] = [];
  const add = (m: RegExpMatchArray | null, g = 1) => {
    const v = m?.[g]?.trim();
    if (v && v.length > 2 && !/^(?:The|This|That|These|His|Her|Their|Our|Its|And|How|Why|What|When|After|Amid|Since)$/.test(v)) out.push(v);
  };
  for (const re of OWNED) {
    for (const m of title.matchAll(re)) add(m);
  }
  return out;
}

/**
 * Active-hostility terms found in a HEADLINE.
 *
 * Headline only, not the summary: a country genuinely at war appears in the
 * headline, while summaries drag in background and analysis. Checking the
 * summary is what let a story about a Polish court crisis and one about an
 * American political movement count as conflict evidence.
 */
export function activeHostilityTerms(title: string): string[] {
  if (DIGEST.test(title)) return [];
  if (METAPHOR.test(title) || HISTORICAL.test(title) || HYPOTHETICAL.test(title)) return [];

  const text = ` ${title.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ')} `;
  const hits = ACTIVE_HOSTILITY_TERMS.filter(
    (term) => text.includes(` ${term} `) || text.includes(` ${term}s `),
  );

  // A trial for them is news about a court, however long after the fact.
  if (hits.length && hits.every((h) => TRIED.has(h)) && COURT.test(title)) return [];
  // Civil unrest reported only as "clashes" is not armed conflict.
  if (hits.length && hits.every((h) => UNREST_ONLY.has(h)) && PROTEST.test(title)) return [];

  for (const [name, pattern] of ARMED_HARM) {
    // Security forces who kill protesters are not fighting a war.
    if (name === 'deadly strikes' && (NOT_ARMED.test(title) || PROTEST.test(title))) continue;
    if (!hits.includes(name) && pattern.test(title)) hits.push(name);
  }

  if (hits.every((h) => WEAK_ALONE.has(h))) return [];

  return hits;
}

/**
 * Good news is deliberately the narrowest rule in the app, because a loose
 * one produces grim results. An item is only labelled good news when ALL of
 * these hold:
 *
 *   1. its headline contains a term from GOOD_SIGNALS below (a concrete
 *      positive outcome, not merely a hopeful adjective). A summary is not
 *      enough: "arrest campaign targeted released prisoners" sat under a
 *      headline about military raids,
 *   2. neither headline nor summary contains a term from GOOD_BLOCKERS, which
 *      name harm. This stops "aid reaches survivors of the massacre" and
 *      "breakthrough in murder investigation" from being filed as good news,
 *   3. it is not also filed under war or disasters.
 *
 * What ends something bad (peace, a rescue, the end of an outbreak) could never
 * pass 2 and 3, because the report has to say what ended. ENDINGS are judged by
 * the headline alone, which must neither name a new harm nor speak of it as
 * something hoped for.
 *
 * Items from r/UpliftingNews still have to clear the same tests; the
 * subreddit's own framing is not treated as evidence.
 *
 * This rule is documented in the README under "How good news is labelled".
 */
const GOOD_SIGNALS = [
  'cure', 'cured', 'vaccine approved', 'breakthrough treatment',
  'medical breakthrough', 'scientific breakthrough', 'cancer-free',
  'full recovery', 'rescued', 'saved', 'saves lives', 'found alive', 'found safe',
  'reunited', 'donated', 'donates', 'fundraiser', 'free meals',
  'record low poverty', 'lifted out of poverty', 'eradicated',
  'conservation success', 'population rebounds',
  'species recovery', 'back from the brink', 'new species', 'reforestation',
  'cleaned up', 'restored', 'historic milestone', 'scholarship',
  'honoured', 'honored', 'successful launch', 'returns home',
  'exonerated', 'world record',
  'life expectancy rose',
];

/** More of them, for which one word is too little. */
const GOOD_PATTERNS = [
  /\b(?:wins?|won|awarded|receives?|takes?) (?:\S+ ){0,5}prize\b/i,
  /\barchaeologists? (?:\S+ ){0,3}(?:uncover|unearth|discover|find)|\b(?:mosaic|tomb|temple|fossil|shipwreck|manuscript)s? (?:\S+ ){0,3}(?:uncovered|unearthed|discovered|found)\b|\barcha?eological (?:discovery|find)\b/i,
  /\b(?:grants?|allows?|lets?) women\b|\bfirst (?:woman|female|black|indigenous|african|arab|asian) (?:\S+ )?to\b/i,
  /\b(?:charity|appeal|villagers|neighbou?rs|students|fans) raises? \S+|\braises? \S+ (?:million )?(?:to save|for charity)\b/i,
  /\bbrings? (?:\S+ ){0,2}joy\b|\b(?:discovers?|finds?|meets?) (?:her|his|their) (?:long-lost )?(?:twin|sisters?|brothers?|birth (?:mother|father|parents))\b/i,
  /\b(?:inaugurates?|opens|reopens) (?:\S+ ){0,3}(?:hospital|clinic|school|library|health (?:facilities|cent(?:er|re)))\b/i,
  /\b(?:new|first|gene) (?:\S+ ){0,3}(?:treatment|therapy|vaccine) (?:\S+ ){0,2}(?:approved|works|shows promise|cures?)\b/i,
];

/** The end of something bad. See above for how these are judged. */
const ENDINGS = [
  /\bpeace (?:deal|agreement|treaty|accord) (?:is |was )?(?:signed|reached|agreed|sealed)|\b(?:signs?|signed|reach(?:es|ed)?|agreed?|seals?) (?:\S+ ){0,3}peace (?:deal|agreement|treaty|accord)|\btruce holds\b/i,
  /\b(?:ceasefire|truce) (?:begins|takes effect|comes into force|holds)\b/i,
  /\bfree of (?:ebola|cholera|malaria|polio|measles|mpox|marburg)|\b(?:ebola|cholera|malaria|polio|measles|mpox|marburg)[- ]free\b|\bend (?:of|to) (?:\S+ ){0,3}(?:ebola|cholera|malaria|polio|measles|mpox|marburg) (?:outbreak|epidemic)|\b(?:ebola|cholera|malaria|polio|measles|mpox|marburg) (?:outbreak |epidemic )?(?:declared |is )?(?:over|eliminated|eradicated)\b/i,
  /\b(?:hostages?|captives?|kidnapped|abducted|nationals|students|pupils|crew|sailors|aid workers) (?:\S+ ){0,4}(?:freed|released|reunited)|\b(?:freed|released|reunited) (?:after|from) (?:\S+ ){0,4}(?:captivity|kidnap\w*|abduction)/i,
  /\b(?:found|pulled(?: out)?|rescued) (?:alive|safe)\b|\b(?:all|\d+|two|three|four|five|six|seven|eight|nine|ten|dozens|hundreds) (?:\S+ ){0,3}rescued\b/i,
  /\baid (?:delivered|reaches)\b/i,
  /\b(?:homicides?|crime|poverty|unemployment|emissions|infections)(?: rates?)? (?:\S+ ){0,3}(?:fell|falls?|drops?|dropped|declines?|declined)\b/i,
];
const NOT_ENDED = /\b(?:kill\w*|dead|deaths?|die[sd]?|bod(?:y|ies)|murder\w*|massacre\w*|missing|attack\w*|(?:air)?strikes?|violat\w*|breach\w*|warn\w*|threat\w*|reject\w*|stall\w*|doubt\w*|fail\w*|collapse\w*|fragile|shaky|talks|hopes?|could|may|might|would|will|if|unless|until|before|calls? for|urges?|seeks?|wants?|demands?|pushes|no|not|never|without|hours after)\b|\?/i;

const GOOD_BLOCKERS = [
  'killed', 'dead', 'death', 'deaths', 'died', 'dies', 'murder', 'murdered',
  'massacre', 'genocide', 'atrocity', 'atrocities', 'war crime', 'rape',
  'assault', 'abuse', 'torture', 'kidnap', 'kidnapped', 'hostage', 'shooting',
  'shot', 'stabbed', 'bomb', 'bombing', 'explosion', 'attack', 'attacked',
  'crash', 'collapse', 'disaster', 'outbreak', 'epidemic', 'famine', 'starving',
  'injured', 'wounded', 'casualties', 'toll', 'missing', 'fraud', 'corruption',
  'convicted', 'sentenced', 'jailed', 'arrested', 'war', 'strike', 'invasion',
  'lawsuit', 'sues', 'banned', 'warning', 'warns', 'threat', 'threatens',
  'crisis', 'scandal', 'resign', 'layoffs', 'bankruptcy', 'protest',
  'arrest', 'raid', 'raided', 'detained', 'prisoner', 'crime', 'drug',
  'accused', 'charged', 'body', 'bodies', 'grim', 'fewer', 'squeeze',
  'shortage', 'cuts', 'slump', 'fears', 'stalled', 'stalls', 'suicide',
  'hatred', 'could close', 'lack of funding', 'slower than', 'setback', 'auction',
  'lottery', 'election', 'campaign funds', 'super pac',
];

/** Oils that are eaten, which is not what "Energy" is about. */
const KITCHEN_OIL = /\b(?:olive|palm|cooking|vegetable|sunflower|edible|coconut|argan|fish|seed) oils?\b/g;

/** Word-boundary term test that tolerates multi-word phrases. */
function contains(haystack: string, term: string): boolean {
  const at = haystack.indexOf(term);
  if (at < 0) return false;
  // Re-scan every occurrence so a boundary failure does not mask a later hit.
  let from = at;
  for (;;) {
    const i = haystack.indexOf(term, from);
    if (i < 0) return false;
    const before = i === 0 ? ' ' : haystack[i - 1]!;
    const afterIdx = i + term.length;
    const after = afterIdx >= haystack.length ? ' ' : haystack[afterIdx]!;
    if (!/[a-z0-9]/.test(before) && (!/[a-z0-9]/.test(after) || /[sd]/.test(after))) return true;
    from = i + 1;
  }
}

/** War words too loose to file a story under war by themselves. */
const LOOSE = new Set(['war', 'strikes', 'conflict', 'combat', 'casualties', 'truce', 'front line', 'frontline', 'offensive', 'coup', 'rebel']);
/** Not terms of the rule, but in a headline they say what it is about. */
const MILITARY = /\b(?:military (?:action|exercises?|drills?|target|offensive)|warzone|war zone|army|armed forces|air ?force|hostilities|ship attacks?|bombs|hamas|besieged|conscription|POWs|(?:\w+ian|\w+i|planned|for) strikes|strikes on|attacks? (?:on|ukraine)|attacked off|truce in (?!20)|sh(?:oots?|ot) down|fighter jets?|drones?|us conflict)\b/i;

/**
 * Whether a story is about war, rather than one that mentions it.
 *
 * Summaries drag in background: a tribute to an actor, a power cut and a fire
 * in a library were all filed under war for one word in theirs. So the
 * headline has to say it, or the summary has to say it twice over.
 */
function aboutWar(title: string, summary?: string | null): boolean {
  if (METAPHOR.test(title)) return false;
  if (activeHostilityTerms(title).length || MILITARY.test(title)) return true;
  if (HISTORICAL.test(title)) return false;
  const firm = (text: string) => RULES.find((r) => r.category === 'war')!.terms.filter((t) => !LOOSE.has(t) && contains(text, t)).length;
  const headline = ` ${title.toLowerCase()} `;
  return firm(headline) > 0 || firm(` ${(summary ?? '').toLowerCase().slice(0, 800)} `) > 1
    || (contains(headline, 'war') && !HYPOTHETICAL.test(title))
    || (['strikes', 'truce', 'conflict'].some((t) => contains(headline, t)) && firm(` ${(summary ?? '').toLowerCase()} `) > 0);
}

export interface Classification {
  categories: Category[];
  /** Per-category explanation of the terms that triggered it. */
  why: Record<string, string[]>;
}

export function categorize(
  title: string,
  summary?: string | null,
  hints: string[] = [],
): Classification {
  const text = ` ${title.toLowerCase()} ${(summary ?? '').toLowerCase().slice(0, 800)} ${hints.join(' ').toLowerCase()} `.replace(KITCHEN_OIL, ' ');

  const scores = new Map<Category, number>();
  const why: Record<string, string[]> = {};

  for (const rule of RULES) {
    const hit = rule.terms.filter((t) => contains(text, t));
    if (!hit.length) continue;
    scores.set(rule.category, (scores.get(rule.category) ?? 0) + hit.length * rule.weight);
    why[rule.category] = hit.slice(0, 5);
  }

  const warlike = scores.has('war');
  if (warlike && !aboutWar(title, summary)) {
    scores.delete('war');
    delete why.war;
  }

  // The good-news rule, applied last so it can see nothing else first.
  const headline = ` ${title.toLowerCase()} `;
  const found = (patterns: RegExp[]) => patterns.flatMap((p) => title.match(p)?.[0].toLowerCase() ?? []);
  const ended = NOT_ENDED.test(title.replace(/\bno (?:new|more) (?:cases|deaths)\b/i, '')) ? [] : found(ENDINGS);
  const blocked = warlike || scores.has('disasters') || GOOD_BLOCKERS.some((t) => contains(text, t));
  const goodHits = [...ended, ...(blocked ? [] : [...GOOD_SIGNALS.filter((t) => contains(headline, t)), ...found(GOOD_PATTERNS)])];
  if (goodHits.length) {
    scores.set('good', 4 * goodHits.length);
    why.good = goodHits.slice(0, 5);
  }

  const categories = [...scores.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([c]) => c);

  return { categories, why };
}

/** The full category list, in the order the UI shows them. */
export const CATEGORY_ORDER: Category[] = [
  'war',
  'politics',
  'economy',
  'energy',
  'disasters',
  'good',
  'press',
];

export const CATEGORY_LABELS: Record<Category, string> = {
  war: 'War and conflict',
  politics: 'Politics',
  economy: 'Economy',
  energy: 'Energy',
  disasters: 'Disasters',
  good: 'Good news',
  press: 'Press conferences',
};
