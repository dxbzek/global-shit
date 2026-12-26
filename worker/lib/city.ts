import { TOWNS } from './cities.generated';
import { COUNTRY_LIST, matchCountries } from './match';
import { fold } from '../../shared/fold';
import { type Place, placeKey } from '../../shared/live';

/**
 * Which city a report puts its story in, or null.
 *
 * A dot on a city says it happened there, so a name alone is not enough.
 * "Moscow says", "Lincoln Center", "the Paris Agreement" and "Manchester United"
 * are in none of those. It takes a word that places something ("in", "near",
 * "outside", "the city of"), or a headline that is plainly about a city that is
 * not where a government sits. Anything less stays on the country, where it is
 * right if not exact.
 *
 * A summary tells more than the news: where the fund met that is paying, where
 * the expert works, what happened there in August. So a city that only it names
 * has to be in a country the headline is about, and none of those.
 */

interface Town extends Place {
  state: string;
}

/** The longest name there is, in words. */
const MOST_WORDS = 5;

/** A country's towns, each with every name it goes by. */
function* townsOf(iso2: string): Generator<{ town: Town; names: string[] }> {
  for (const row of TOWNS[iso2]?.split(';') ?? []) {
    const [called, lon, lat, people, state] = row.split(',') as [string, string, string, string, string?];
    const capital = called.startsWith('*');
    const names = (capital ? called.slice(1) : called).split('/');
    yield { town: { name: names[0]!, iso2, lon: +lon / 1e4, lat: +lat / 1e4, people: +people, ...(capital && { capital: true }), state: state ?? '' }, names };
  }
}

const asPlace = ({ state: _, ...place }: Town): Place => place;

/** The city that stands at this `placeKey`, whether or not it is in the news. */
export function cityAt(iso2: string, key: string): Place | null {
  for (const { town } of townsOf(iso2)) if (placeKey(town) === key) return asPlace(town);
  return null;
}

const WAYS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
const NAME_OF = new Map(COUNTRY_LIST.map((c) => [c.iso2, c.name]));

/** For each spot, where it is from the nearest town: "55 km south-west of Albany, Australia". */
export function nearestTowns(spots: ReadonlyArray<{ lat: number; lon: number }>): string[] {
  const best = spots.map(() => ({ off: Infinity, north: 0, east: 0, name: '', iso2: '' }));
  const narrow = spots.map((s) => Math.cos((s.lat * Math.PI) / 180));
  // Once through them all, and none is kept.
  for (const iso2 of Object.keys(TOWNS)) {
    for (const { town } of townsOf(iso2)) {
      for (let i = 0; i < spots.length; i++) {
        const { lat, lon } = spots[i]!;
        const north = lat - town.lat;
        if (Math.abs(north) >= best[i]!.off) continue;
        const east = (((lon - town.lon + 540) % 360) - 180) * narrow[i]!;
        const off = Math.hypot(north, east);
        if (off < best[i]!.off) best[i] = { off, north, east, name: town.name, iso2 };
      }
    }
  }
  return best.map(({ off, north, east, name, iso2 }) => {
    const km = off * 111.2;
    const country = NAME_OF.get(iso2);
    const town = country && country !== name ? `${name}, ${country}` : name;
    if (km < 5) return `At ${town}`;
    const way = WAYS[Math.round((Math.atan2(east, north) * 4) / Math.PI + 8) % 8]!;
    // To the kilometre says more than is known: a fire is not a point.
    return `${km < 50 ? Math.round(km) : Math.round(km / 5) * 5} km ${way} of ${town}`;
  });
}

/** Read the first time it is needed: it is a large part of a second's work saved at every start. */
let known: Map<string, Town[]> | null = null;
function townsCalled(name: string): readonly Town[] {
  if (!known) {
    known = new Map();
    for (const iso2 of Object.keys(TOWNS)) {
      for (const { town, names } of townsOf(iso2)) {
        for (const key of new Set(names.map(fold))) {
          const same = known.get(key);
          if (same) same.push(town);
          else known.set(key, [town]);
        }
      }
    }
  }
  return known.get(name) ?? [];
}

const words = (list: string): Set<string> => new Set(list.split(/[\s,]+/).filter(Boolean));

/** Countries that are a city. Anything else that is called what a country is, is taken for the country. */
const CITY_STATES = words('SG MC VA GI HK MO SM');
const COUNTRY_NAMES = new Map(COUNTRY_LIST.map((c) => [fold(c.name), c.iso2]));

/**
 * Towns whose name is more often a word, a person or a bigger place. They are
 * believed only in full: "in Reading, Pennsylvania" or "the town of Reading".
 */
const MORE_OFTEN_ELSE = new Set([...words(`
  reading nice mobile bath sale deal march may split most male van man normal liberal liberty justice independence enterprise
  surprise paradise sunrise sunset union troy bend mission hope central republic federal reserve commerce college university
  police summit alliance anthem holiday eagle golden bear crystal spring springs green bell walker bush banning price king page
  gray star globe pacific welcome hamlet media center post harvest rugby fleet wells street stone sandwich battle hull ware eye
  tours angers lens gap drama saga metro oral hail salt best same bar opera casino villas naval real monster date tank bay queens
  young ore pen hit mango forest rifle marathon economy evergreen valley ridge prospect beacon alpine midway defiance progress
  retreat manage peer grave side cave rain band chop pop oh mary trump clinton jackson lincoln carter johnson nixon wilson monroe
  jefferson madison franklin hamilton cleveland harris nelson lawrence warren sterling marshall logan douglas grant grants
  sherman custer taylor carson austin houston dallas tyler jordan israel georgia lebanon cuba peru mexico poland china holland
  scotland ireland england wales france germany norway denmark brazil spain sweden finland palestine syria egypt jamaica panama
  california delaware nevada indiana wyoming florida oregon texas alabama iowa ohio kansas colorado montana virginia washington
  santiago victoria valencia florence cordoba granada sofia charlotte aurora savannah phoenix orlando christian francisco
  san santa saint port new north south east west lake park beach hill hills river island islands city town village
  christmas easter ramadan christian moses jesus buddha gandhi modi lenin stalin nehru kennedy churchill bolivar libertador
  independencia victoria constitucion esperanza concepcion trinidad dolores mercedes rosario carmen pilar luz
  greece toyota
  black white brown blue red orange rose rock friendly smart general major marine senator speaker
  imperial royal national american british french german english spanish roman indian arab turkey turkish
  goa bali java punjab sindh sinai crimea donbas darfur tigray kashmir sahel gulf arctic
  monday tuesday wednesday thursday friday saturday sunday january february april june july august september october november december
`), 'white house', 'capitol hill', 'old city', 'new city', 'red sea', 'west bank', 'green line', 'central park', 'new year', 'grand prix']);
/** Of those, cities so much larger than the rest of what is called that, that "in" settles it. */
const PLAIN_AFTER_IN = words('houston dallas austin charlotte phoenix orlando cleveland santiago valencia florence cordoba granada sofia savannah hull washington rosario concepcion aurora madison troy queens split nice reading bath hail victoria hamilton');

const DIRECTION = '(?:north|south|east|west|north-?east|north-?west|south-?east|south-?west)(?:ern)?';
const KIND = '(?:city|town|capital|port|village|township|suburb|municipality|resort|metropolis|hub|settlement|enclave|district)';
/** What puts a thing somewhere, and what may stand between it and the name. */
const PLACING = '(?:in|near|at|outside|inside|around|across|over|throughout|off|within|into|towards?|hits?|rocks?|strikes?|struck|reach(?:es|ed)?)';
const QUALIFIED = `(?:(?:the|a|of|and|central|downtown|inner|greater|upper|lower|nearby|besieged|occupied|coastal|famine-hit|war-torn|flood-hit|mainland|rural|suburban|parts|area|areas|outskirts|cent(?:re|er)|heart|middle|streets|${DIRECTION})\\s+)*`;
const PLACED = new RegExp(`(?:^|[^\\p{L}])${PLACING}\\s+${QUALIFIED}$`, 'iu');
const FIRED_ON = new RegExp(`(?:^|[^\\p{L}])(?:attacks?|strikes?|raids?|airstrikes?|assaults?|siege|offensive|shelling|bombardments?|barrages?|drones?|missiles?|rockets?|bombs?|march|advance) on\\s+${QUALIFIED}$`, 'iu');
/** "In the southern Turkish city of", "at the Red Sea port of". */
const PLACED_KIND = new RegExp(`(?:^|[^\\p{L}])(?:${PLACING}|to)\\s+(?:[\\p{L}'’-]+\\s+){0,5}${KIND}(?:\\s+of)?\\s+$`, 'iu');
const OF_THE = new RegExp(`(?:^|[^\\p{L}])(?:${KIND}|mayor|residents|people|streets|outskirts|parts|centre|center|suburbs?|skies|port|siege|battle|fall|km|miles?|kilomet(?:re|er)s?)\\s+(?:${DIRECTION}\\s+)?(?:of|from)\\s+${QUALIFIED}$`, 'iu');
/** "In" that places a person, a belief or a reporter, and not the news. */
const NOT_THE_NEWS = /(?:^|\P{L})(?:born|raised|based|headquartered|educated|studied|studying|lives?|living|grew up|listed|registered|confidence|faith|trust|interests?|believes?|reporters?|journalists?|correspondents?|reuters|afp|ap|cnn|bbc|writes?|reporting|emily|residence (?:will be|is))\s+(?:in|at|near|outside)\s+(?:the\s+)?$/iu;

/**
 * Where somebody works or studied: "a director of the Max Planck Institute for
 * Social Anthropology in Halle", "an independent shipping analyst in Shenzhen".
 * One person's calling, and then nothing they did: "a student shot dead in
 * Lagos" is the news, and so are "researchers at the university in Changsha".
 */
const WHERE_THEY_WORK = new RegExp(
  '(?:^|\\P{L})(?:[Pp]rofessor|[Ll]ecturer|[Dd]ean|[Dd]irector|[Rr]esearcher|[Ff]ellow(?=\\s+(?:at|of|in|with)\\s)|[Aa]nalyst|[Ee]conomist|[Ss]trategist|[Hh]istorian|[Aa]nthropologist|[Cc]urator|[Ss]tudent|[Gg]raduate|[Ee]xpert|[Ss]cholar|[Ll]awyer|[Cc]onsultant|(?:[Ff]ormer |[Ee]x-)[Mm]ayor)' +
    // Names, and small words that are not verbs.
    "(?:,?\\s+(?:\\p{Lu}[\\p{L}'’&-]*|(?!(?:shot|dead|found|hurt|held|was|were|is|are|has|had|who|that|to|said|told|after|when|while)\\s)\\p{Ll}+(?<!(?:ed|ing|s))|is|was(?=\\s+a\\s)|studies|affairs|relations|politics|economics|sciences|arts|sports|markets|rights)){0,16}" +
    '\\s+(?:in|at|near|of)\\s+$',
  'u',
);
/** "The British School at Athens", which is a school. */
const IN_ITS_NAME = /(?:School|University|College|Institute|Academy)\s+(?:at|of)\s+$/;
/** What came before the news, and is told to explain it. */
const BEFORE_THE_NEWS =
  /(?:^|\P{L})(?:recent(?:ly)?|previous(?:ly)?|earlier this (?:month|year)|last (?:month|year|spring|summer|autumn|fall|winter))\s+(?:[\p{L}\p{N}.'’-]+\s+){0,6}(?:in|at|near|outside|on)\s+(?:the\s+)?$/iu;
/** "Days after he met with Xi in Miami", "following talks between their leaders in Miami": the news is what came of it. */
const SINCE_THEN =
  /(?:^|\P{L})(?:(?:days|weeks|months|years|a (?:week|month|year)|decades) after|(?:following|since) (?:\p{L}+ ){0,3}?(?:talks|discussions|negotiations|meetings?|summits?|visits?) (?:between|among|during|by))\b[^,.;:]*\s(?:in|at|near)\s+(?:the\s+)?$/iu;
/** Said of where a government sits, it is the government. */
const GOVERNS = /(?:^|\P{L})(?:leaders(?:hip)?|officials|envoys?|ambassadors?|diplomats?|governments?|authorities|administration|politicians|policy-?makers|lawmakers|regime|rulers?|all(?:y|ies)|power(?:\s+\p{L}+)?|influence)\s+in\s+$/iu;
/** "The US Embassy in Vilnius said." What happens to one, or before it, is there. */
const ITS_EMBASSY = /\b(?:embassy|consulate|mission)\s+in\s+$/iu;
const SAID = /^,?\s+(?:has\s+)?(?:said|says|confirmed|announced|told|added|wrote|noted|stated)\b/i;
const TOWARDS = /(?:^|\P{L})towards?\s+$/iu;
/** "Sparking widespread anger at Moscow." */
const ANGER_AT = /(?:^|\P{L})(?:anger|angry|fury|furious|outrage|frustrat(?:ion|ed)|annoyance|criticism|swipes?|jabs?)\s+(?:at|with|of|against)\s+$/iu;
const MOVING = /\b(?:launched|fired|head(?:s|ed|ing)?|advanc\w+|mov(?:es|ed|ing)|edg(?:es|ed|ing)|march\w*|drones?|missiles?|rockets?|travel\w*|fl(?:ew|ies|ying)|driv\w+|convoys?|troops)\b/i;
/** "Some 90 kilometres east of Libreville" is not in it. */
const SO_FAR = new RegExp(`(\\d[\\d,.]*)[\\s-]*(km|kms|kilomet(?:re|er)s?|miles?)\\s+(?:\\([^)]*\\)\\s+)?(?:to\\s+the\\s+)?(?:${DIRECTION}\\s+)?(?:of|from|outside|off)\\s+(?:(?:his|her|their|its|my|our)\\s+\\p{L}+\\s+(?:in|at)\\s+)?${QUALIFIED}$`, 'iu');
const NEAR_KM = 30;
function isFar(before: string): boolean {
  // The city south of Shanghai is Ningbo.
  if (new RegExp(`\\bcity\\s+(?:to\\s+the\\s+)?${DIRECTION}\\s+of\\s+$`, 'iu').test(before)) return true;
  // "Just miles from Bethlehem", of Gaza.
  if (/(?:^|[^\p{L}\d\s-])?(?:just|only|mere|few|some|many|hundreds of|thousands of)\s+(?:km|kilomet(?:re|er)s|miles)\s+(?:away\s+)?from\s+$/iu.test(before)) return true;
  const [, n, unit] = SO_FAR.exec(before) ?? [];
  return n !== undefined && Number(n.replace(/,/g, '')) * (/^mi/i.test(unit!) ? 1.6 : 1) > NEAR_KM;
}
/** "South of Nablus", which in a headline is where it happened. */
const BESIDE = new RegExp(`(?:^|\\P{L})${DIRECTION}\\s+of\\s+$`, 'iu');

/** What a city's name begins, and is not the city. */
const WIDER = words(`
  state states province provinces region regions county counties district districts oblast governorate prefecture division island islands
  peninsula bay sea gulf strait straits channel river valley mountain mountains lake lakes desert basin plateau delta coast
  agreement accord accords declaration convention protocol summit talks process treaty pact consensus club group round
  united fc cf sc ac afc cfc rovers wanderers athletic albion hotspur villa forest palace wednesday
  street road avenue lane square times post herald tribune gazette star sun mail daily journal chronicle review
  bank airlines airways motors energy oil gas petroleum steel cement company corporation inc ltd plc holdings capital partners securities
  city times-union bulls giants jets mets yankees knicks lakers clippers dodgers chargers rams kings galaxy raptors leafs jays
  jazz heat magic hornets saints pelicans cowboys mavericks stars rangers astros rockets texans cubs bears blackhawks sox celtics
  patriots bruins eagles phillies flyers sixers 76ers steelers pirates penguins ravens orioles browns cavaliers guardians reds
  bengals pistons tigers lions wings bucks brewers packers vikings twins wolves timberwolves lynx seahawks mariners kraken storm
  broncos rockies nuggets avalanche suns cardinals coyotes diamondbacks spurs grizzlies titans predators hawks braves falcons
  dolphins marlins panthers lightning buccaneers rays kings warriors 49ers sharks raiders athletics
  protocol syndrome pride wars war spring massacre
`);
/** What is in the city it is named after. Then a headline is about the city even where a government sits. */
const LOCAL = words(`
  airport hospital university police mayor court high supreme magistrates crown school schools college cathedral mosque church synagogue temple
  prison jail museum zoo stadium arena metro subway underground tube tram railway station port harbour harbor market markets bridge tower
  resident residents man woman men women teenager teen boy girl couple family driver drivers doctor teacher student students
  nightclub restaurant hotel hostel mall shop pub bar bakery factory building apartment apartments flat flats house home homes tenants renters
  suburb suburbs neighborhood neighbourhood street streets shooting stabbing fire blaze blast explosion bombing crash attack attacks siege flood floods
  earthquake quake protest protests rally riot riots strike marathon festival carnival derby parade traffic buses trains taxi taxis
  sewage sewers beach beaches residence aquarium planetarium slum slums square runway taxiway rush commuter nightlife homeowners
  council councillor councillors governor firefighters hospitals commuters shoppers crowds landlord skyline
`);
/** What New York has that is the state's. */
const OF_THE_STATE = words('governor state legislature lawmakers senate senator assembly court attorney');
/** What a capital has that is nowhere near it, because it is the country's. */
const BEYOND = words('island islands sea strait gulf border borders embassy army navy troops forces');
const DAYS = words('monday tuesday wednesday thursday friday saturday sunday today tomorrow yesterday');

/** Games are played away, and a club is named after a city it may be nowhere near. */
const SPORT =
  /\b(?:beats?|beaten|draws?|drew|wins?|won|win over|defeat(?:s|ed)?|thrash(?:es|ed)?|edge[sd]? (?:past|out)?|victory|loss|coach|manager|striker|midfielder|defender|goalkeeper|winger|transfer|sign(?:s|ing|ed)|loan|league|cup|championships?|play-?offs?|final|semi-?finals?|quarter-?finals?|match|goals?|season|fixture|kick-?off|football|soccer|rugby|cricket|basketball|nba|nfl|nhl|mlb|innings|wickets?|points?|games?|players?|squad|club|team|motogp|formula 1|grand prix)\b/i;

/** States by name, as text gives them after or instead of a town. */
const STATES: Record<string, Record<string, string>> = {
  US: {
    alabama: 'AL', alaska: 'AK', arizona: 'AZ', arkansas: 'AR', california: 'CA', colorado: 'CO', connecticut: 'CT', delaware: 'DE', florida: 'FL',
    georgia: 'GA', hawaii: 'HI', idaho: 'ID', illinois: 'IL', indiana: 'IN', iowa: 'IA', kansas: 'KS', kentucky: 'KY', louisiana: 'LA', maine: 'ME',
    maryland: 'MD', massachusetts: 'MA', michigan: 'MI', minnesota: 'MN', mississippi: 'MS', missouri: 'MO', montana: 'MT', nebraska: 'NE', nevada: 'NV',
    'new hampshire': 'NH', 'new jersey': 'NJ', 'new mexico': 'NM', 'new york': 'NY', 'north carolina': 'NC', 'north dakota': 'ND', ohio: 'OH',
    oklahoma: 'OK', oregon: 'OR', pennsylvania: 'PA', 'rhode island': 'RI', 'south carolina': 'SC', 'south dakota': 'SD', tennessee: 'TN', texas: 'TX',
    utah: 'UT', vermont: 'VT', virginia: 'VA', 'west virginia': 'WV', 'washington state': 'WA', wisconsin: 'WI', wyoming: 'WY',
  },
  CA: {
    alberta: 'AB', 'british columbia': 'BC', manitoba: 'MB', 'new brunswick': 'NB', newfoundland: 'NL', 'nova scotia': 'NS', ontario: 'ON',
    'prince edward island': 'PE', quebec: 'QC', saskatchewan: 'SK', yukon: 'YT', 'northwest territories': 'NT', nunavut: 'NU',
  },
  AU: {
    'new south wales': 'NSW', nsw: 'NSW', victoria: 'VIC', queensland: 'QLD', 'south australia': 'SA', 'western australia': 'WA', tasmania: 'TAS', 'northern territory': 'NT',
  },
};
function statesNamed(text: string): Set<string> {
  const found = new Set<string>();
  let rest = ` ${fold(text).replace(/[^\p{L}\p{N}]+/gu, ' ')} `;
  // The longest first, and used up: West Virginia is not also Virginia.
  const all = Object.entries(STATES).flatMap(([iso2, names]) => Object.entries(names).map(([name, code]) => [name, `${iso2}-${code}`] as const));
  for (const [name, code] of all.sort((a, b) => b[0].length - a[0].length)) {
    if (!rest.includes(` ${name} `)) continue;
    found.add(code);
    rest = rest.replaceAll(` ${name} `, ' | ');
  }
  return found;
}

/** A town this many times the size of its namesake is the one that is meant. */
const CLEARLY = 3;
/** The least people, in thousands, a city has to have to be known by its name alone. */
const KNOWN_ALONE = 100;

interface Reading {
  /** ISO codes the report was matched to. */
  countries: readonly string[];
  home: string | null | undefined;
  states: Set<string>;
  /** When it was published. */
  when: number;
  /** Its headline is of a court case. */
  inCourt: boolean;
}

/** Which of the towns of one name is meant, or null if it cannot be told. */
function pick(name: string, { countries, home, states }: Reading): Town | null {
  const all = townsCalled(name);
  const mine = all.filter((t) => countries.includes(t.iso2));
  if (!mine.length) return null;
  // One in a state that is named, before a larger one elsewhere.
  const stated = mine.filter((t) => t.state && states.has(`${t.iso2}-${t.state}`));
  if (stated.length) return stated.reduce((a, b) => (b.people > a.people ? b : a));

  const size = (t: Town) => t.people * (t.capital ? 4 : 1);
  const ranked = [...mine].sort((a, b) => size(b) - size(a));
  const [best, next] = ranked as [Town, Town?];
  if (next && size(best) < CLEARLY * size(next)) return null;
  // Another state is named, and it is not large enough to need none.
  if (best.state && best.people < 500 && [...states].some((s) => s.startsWith(best.iso2))) return null;
  // Better known somewhere the report says nothing of. A paper means its own.
  if (home && home !== best.iso2 && countries.includes(home) && countries[0] !== best.iso2 && best.people < 500) return null;
  if (home !== best.iso2 && all.some((t) => !countries.includes(t.iso2) && size(t) >= CLEARLY * size(best) && t.people >= KNOWN_ALONE)) return null;
  return best;
}

interface Word {
  text: string;
  at: number;
  end: number;
  capital: boolean;
}
const WORD = /[\p{L}\p{N}][\p{L}\p{N}\p{M}]*(?:[.'’‘-]+[\p{L}\p{N}][\p{L}\p{N}\p{M}]*)*\.?/gu;
/** Abbreviations keep their stop, so that St. Louis is two words side by side. */
const read = (text: string): Word[] =>
  [...text.matchAll(WORD)].map(([w, ], i, all) => {
    const at = all[i]!.index!;
    const word = /^(?:St|Ste|Ft|Mt)\.$/.test(w) ? w : w.replace(/\.$/, '');
    return { text: word, at, end: at + word.length, capital: /^\p{Lu}/u.test(word) };
  });

interface Found {
  town: Town;
  grade: 'placed' | 'named';
  sentence: string;
  /** The day is given with it. */
  dated: boolean;
}

/** Where governments sit that are not capitals of a country here. */
const SEATS = words('erbil benghazi geneva hargeisa ramallah pretoria');

const MONTHS = 'january february march april may june july august september october november december'.split(' ');
const DAY = new RegExp(`\\b(?:(\\d{1,2}) (${MONTHS.join('|')})|(${MONTHS.join('|')}) (\\d{1,2})),? (\\d{4})\\b`, 'gi');
/** How long before a report is another matter: what a caption says of an old picture. */
const EARLIER_MS = 10 * 86_400_000;
/** Told as history, as in "arrives at the airport in Lod on September 11, 2005". */
function longAgo(sentence: string, when: number): boolean {
  const year = new Date(when).getUTCFullYear();
  if ([...sentence.matchAll(/\b(?:1[5-9]|20)\d\d(?=s?\b)/g)].some(([y]) => +y < year - (new Date(when).getUTCMonth() < 2 ? 1 : 0))) return true;
  return [...sentence.matchAll(DAY)].some(([, d1, m1, m2, d2, y]) => Date.UTC(+y!, MONTHS.indexOf((m1 ?? m2)!.toLowerCase()), +(d1 ?? d2)!) < when - EARLIER_MS);
}
/** Months before a report that something in it happened, and it is another matter. The months to come are nearer than these. */
const OLD_FROM = 2;
const OLD_TO = 9;
const MONTH = new RegExp(`(?:(in|since|on|the|a|an|from|of|during|until|last|early|mid|late|\\d{1,2})[\\s-]+)?\\b(${MONTHS.map((m) => m[0]!.toUpperCase() + m.slice(1)).join('|')})\\b(?=(?:[^.;]{0,24}?\\b(20\\d\\d)\\b)?)`, 'g');
const TO_COME = /\b(?:will|scheduled|planned|upcoming|next|due|set to|to be held|to take place|until)\b/i;
/** Told of a month long gone, as in "since August, when he lost his opening match in Cincinnati". */
function monthsAgo(near: string, sentence: string, when: number): boolean {
  const now = new Date(when);
  return [...near.matchAll(MONTH)].some(([, led, month, year]) => {
    // A march and "may" are words too.
    if (!led && /^Ma/.test(month!)) return false;
    const ago = now.getUTCMonth() - MONTHS.indexOf(month!.toLowerCase());
    if (year) return (now.getUTCFullYear() - +year) * 12 + ago >= OLD_FROM;
    return !TO_COME.test(sentence) && (ago + 12) % 12 >= OLD_FROM && (ago + 12) % 12 <= OLD_TO;
  });
}
/** "In Athens on December 22", "in Dubai on Thursday": that is the event, whoever the headline is about. */
const DATED = new RegExp(`^,?\\s+(?:on\\s+|late\\s+|early\\s+)*(?:${[...DAYS].join('|')}|${MONTHS.map((m) => `${m}\\s+\\d`).join('|')}|\\d{1,2}\\s+(?:${MONTHS.join('|')}))`, 'i');
/** What a court hears happened long before, and mostly in the same city. */
const IN_COURT = /\b(?:courts?|sentence[sd]?|convict(?:ed|ion|s)?|jail(?:ed|s)?|trial|charge[sd]|verdict|guilty|acquitt(?:ed|al)|custody|released|prosecut\w+|lawsuit|appeals?)\b/i;
const sentenceAround = (text: string, at: number): string => {
  const from = Math.max(text.lastIndexOf('. ', at) + 1, 0);
  const to = text.indexOf('. ', at);
  return text.slice(from, to < 0 ? undefined : to);
};

/** "In Shanghai, Guangzhou and Chongqing": in none of them more than another. "In Antalya, Turkey, and" is another matter. */
function isListed(rest: string, iso2: string): boolean {
  // "Commitments adopted in The Hague and Ankara", "trading in Tokyo and Shanghai".
  const [, other] = /^\s+and\s+(?:in\s+)?(\p{Lu}[\p{L}'’-]+(?:\s\p{Lu}[\p{L}'’-]+)?)/u.exec(rest) ?? [];
  if (other) {
    const towns = [other, other.split(' ')[0]!].map((n) => townsCalled(fold(n))).find((t) => t.length) ?? [];
    if (towns.some((t) => t.capital || t.people >= 1000) && !towns.some((t) => t.iso2 === iso2)) return true;
  }
  // Nor in "Beijing–Brasilia relations", or "in Baku or Yerevan".
  if (/^(?:\s+or\s+|\s?[–—-]\s?(?=\p{Lu}[\p{L}]+\s+(?:relations|ties|talks|axis|flights?|route|line)))\p{Lu}/u.test(rest)) return true;
  const [, second] = /^,\s+(\p{Lu}[\p{L}'’-]+(?:\s\p{Lu}[\p{L}'’-]+)?)(?:,|\s+and|\s+&)\s+\p{Lu}/u.exec(rest) ?? [];
  if (!second) return false;
  const name = fold(second);
  return !COUNTRY_NAMES.has(name) && !statesNamed(second).size;
}

/** Stands among the towns a report is not about for all there are. */
const ELSEWHERE: Town = { name: '', iso2: '', lon: 0, lat: 0, people: 0, state: '' };
const elsewhere = (wider: Set<Town>) => wider.add(ELSEWHERE);

/** Every city a piece of text names, in order, and how sure it is that the news is there. */
function citiesIn(text: string, reading: Reading, headline: boolean, wider: Set<Town>): Found[] {
  const all = read(text);
  const lettered = all.filter((w) => /^\p{L}{4,}/u.test(w.text));
  // "Fire In Lagos Kills Three": capitals say nothing about what is a name.
  const titled = lettered.length > 3 && lettered.filter((w) => w.capital).length / lettered.length > 0.75;
  const found: Found[] = [];
  const touching = (a: Word | undefined, b: Word | undefined) => Boolean(a && b && /^\s+$/.test(text.slice(a.end, b.at)));

  for (let i = 0; i < all.length; i++) {
    if (!all[i]!.capital) continue;
    for (let n = Math.min(MOST_WORDS, all.length - i); n > 0; n--) {
      const run = all.slice(i, i + n);
      if (run.some((w, k) => k > 0 && !touching(run[k - 1], w))) continue;
      const last = run[n - 1]!;
      if (n > 1 && !last.capital && !/^\d/.test(last.text)) continue;
      const owned = /['’]s$/.test(last.text);
      const name = fold(run.map((w) => w.text).join(' ').replace(/['’]s$/, ''));
      if (name.length < 3) continue;
      if (!townsCalled(name).length) {
        // São Tomé and Príncipe is not São Tomé.
        if (n === 1 || !COUNTRY_NAMES.has(name)) continue;
        i += n - 1;
        break;
      }

      const next = all[i + n];
      const prev = all[i - 1];
      const start = all[i];
      const after = touching(last, next) ? fold(next!.text) : '';
      const before = text.slice(0, run[0]!.at);
      const doubtful = MORE_OFTEN_ELSE.has(name);
      const inFull = new RegExp(`${KIND}\\s+of\\s+$`, 'iu').test(before) || (/^\s*,\s*\p{Lu}/u.test(text.slice(last.end)) && statesNamed(text.slice(last.end, last.end + 24)).size > 0);

      // Whatever comes of it, what it is made of is not looked at again: New York is not York.
      i += n - 1;
      const placing = PLACED.test(before);
      const town = pick(name, reading);
      if (!town) {
        // It says where, and it is somewhere the report was not matched to. Whatever
        // else is named is not where it happened.
        if (headline && placing && !doubtful && !COUNTRY_NAMES.has(name) && townsCalled(name)[0]!.people >= 20) elsewhere(wider);
        break;
      }
      if (!CITY_STATES.has(town.iso2) && COUNTRY_NAMES.has(name)) break;
      if (!owned && (WIDER.has(after) || (name === 'new york' && OF_THE_STATE.has(after))) && !(after === 'city' && !next!.capital)) {
        // "Zaporizhzhia region" in a headline is also what its summary means by "Zaporizhzhia".
        wider.add(town);
        break;
      }
      // Part of a longer name: "Lincoln Center", "Jack London".
      const longer = !owned && touching(last, next) && next!.capital && !LOCAL.has(after) && !DAYS.has(after);
      const sided = prev && /^(?:North|South|East|West|Central|Downtown|Greater|Inner|Northern|Southern|Eastern|Western|Old)$/.test(prev.text) && touching(prev, start);
      const surnamed = prev?.capital && touching(prev, start) && !sided && !new RegExp(`^${PLACING}$`, 'i').test(prev.text) && !/^(?:The|From|To|Of|For|As|After|Why|How|When|And|Or|But|While|Before|Since|Until|Is|Are|Was)$/i.test(prev.text);
      if (!titled && (longer || (surnamed && !new RegExp(`${KIND}\\s+$`, 'iu').test(before)))) break;

      // "A step in Washington's push" is about the government there.
      // So is "near Tehran's Qeshm Island", a day's drive from it.
      const beyond = all.slice(i + 1, i + 4).some((w) => BEYOND.has(fold(w.text)));
      const theirs = owned && town.capital && !CITY_STATES.has(town.iso2) && (beyond || (!next?.capital && !LOCAL.has(next ? fold(next.text) : '')));
      const placed = !theirs && (placing || FIRED_ON.test(before) || (after === 'city' && !next!.capital) || PLACED_KIND.test(before) || OF_THE.test(before) || (headline && BESIDE.test(before))) && !NOT_THE_NEWS.test(before);
      // "Across the Dnipro" is the river, and "in the Congo" is not a town.
      if (prev && /^the$/i.test(prev.text) && touching(prev, start)) break;
      if (isListed(text.slice(last.end), town.iso2)) break;
      const sentence = sentenceAround(text, run[0]!.at);
      const dated = DATED.test(text.slice(last.end));
      if (longAgo(sentence, reading.when)) break;
      if (isFar(before) || IN_ITS_NAME.test(before)) break;
      if (!headline) {
        const lead = before.slice(-220);
        if (WHERE_THEY_WORK.test(lead) || BEFORE_THE_NEWS.test(lead) || SINCE_THEN.test(lead)) break;
        if (owned && /^\s+(?:recent|last|previous|former)\b/i.test(text.slice(last.end))) break;
        if (ITS_EMBASSY.test(before) && SAID.test(text.slice(last.end))) break;
        const governs = town.capital || SEATS.has(name);
        if (governs && (GOVERNS.test(before) || ANGER_AT.test(before) || (TOWARDS.test(before) && !MOVING.test(before.slice(-60))))) break;
        const said = sentence.indexOf(run[0]!.text);
        // "Since October", after it, is until now.
        const near = `${sentence.slice(Math.max(0, said - 60), said)}| ${sentence.slice(said, said + 45).replace(/\bsince\s+\p{Lu}\p{L}+/u, '')}`;
        if (!reading.inCourt && monthsAgo(near, sentence, reading.when)) break;
      }
      if (placed && (!doubtful || inFull || PLAIN_AFTER_IN.has(name))) {
        found.push({ town, grade: 'placed', sentence, dated });
      } else if (headline && !doubtful && town.people >= KNOWN_ALONE && !SPORT.test(text) && !NOT_THE_NEWS.test(before)) {
        const local = LOCAL.has(after);
        // Where a government sits is how papers say the government. Any other city
        // is only what a headline is about if it begins with it: "a boost from Abidjan".
        const begins = !prev || /(?:[:;.,!?|]\s+|["“‘]|\s[–—-]\s+)$/.test(before);
        const whole = CITY_STATES.has(town.iso2);
        if (local || whole || (begins && !town.capital && !SEATS.has(name) && !titled)) found.push({ town, grade: 'named', sentence, dated });
      }
      break;
    }
  }
  return found;
}

/** The countries a headline puts its news in, as "off Oman" and "in Peru" do. */
function countriesPlaced(title: string): Set<string> {
  const all = read(title);
  const found = new Set<string>();
  for (let i = 0; i < all.length; i++) {
    for (let n = Math.min(MOST_WORDS, all.length - i); n > 0; n--) {
      const iso2 = COUNTRY_NAMES.get(fold(title.slice(all[i]!.at, all[i + n - 1]!.end).replace(/['’]s$/, '')));
      if (!iso2) continue;
      if (PLACED.test(title.slice(0, all[i]!.at))) found.add(iso2);
      i += n - 1;
      break;
    }
  }
  return found;
}

/** A headline over many things, or none: a summary's first city is one of them. */
const MANY_THINGS =
  /^(?:re-?cap|digest|today in|briefing|things to do|opinion|editorial|comment|column|experience|letter from)\b|\bneed to know\b|\b(?:video news|news in brief|year in (?:review|pictures)|around the world)\b|\bround-?up\b|\btop \d+\b|\b\d+ (?:figures|things|moments|stories|reasons|ways|photos|pictures|highlights|takeaways|charts)\b/i;
/** Prices are everywhere's, and what comes with them is a picture of a port or the time in Beijing. */
const MARKETS =
  /\b(?:oil|crude|brent|gold|fuel|stocks?|shares|markets?)\b(?:\s+[\p{L}]+){0,2}\s+(?:settles?|slides?|slips?|falls?|fell|drops?|rises?|rose|jumps?|surges?|soars?|eases?|mixed|flat|steady|declines?|gains?|climbs?|rebounds?|recovers?|tumbles?|plunges?)\b/iu;
/** One person's own story, which happened wherever they were. What is quoted is somebody else's. */
const QUOTED = /["“][^"”]*["”]|(?<![\p{L}])['‘][^'’]*(?:['’]\p{L}[^'’]*)*['’](?!\p{L})/gu;
/** "Barbarez: I turned down offers" is what Barbarez said. */
const SPEAKER = /^(?:\p{Lu}[\p{L}.'’-]+\s?){1,4}:\s/u;
const PERSONAL = /(?<![\p{L}\p{N}.'’-])(?:I|I['’](?:m|ve|d|ll)|[Mm]y|[Mm]e)(?![\p{L}\p{N}.'’-])/u;

/** The city a summary puts the news in, for a headline that does not say. */
function citySummarised(title: string, told: string, reading: Reading, wider: Set<Town>): Town | null {
  if (MANY_THINGS.test(title) || MARKETS.test(title) || new RegExp(`\\bin ${new Date(reading.when).getUTCFullYear()}\\W*$`).test(title)) return null;
  if (!SPEAKER.test(title) && PERSONAL.test(title.replace(QUOTED, ' '))) return null;
  const said = countriesPlaced(title);
  const cities = citiesIn(told, reading, false, wider);
  const first = cities.find((c) => !said.size || said.has(c.town.iso2));
  if (!first) return null;
  // "Wants a hearing for the Israeli right in Washington and for Jews abroad in Jerusalem."
  if (cities.some((c) => c.sentence === first.sentence && c.town.iso2 !== first.town.iso2)) return null;
  // A headline about Vanuatu is not news from Manila, wherever the money was voted.
  const { inTitle, nouns } = matchCountries(title, null, reading.home);
  if (nouns.length && !inTitle.includes(first.town.iso2) && !first.dated) return null;
  return first.town;
}

/**
 * The city a report's news is in. The headline is believed before the summary,
 * and of the summary only what places something.
 */
export function cityOf(title: string, summary: string | null | undefined, countries: readonly string[], home?: string | null, publishedAt?: string): Place | null {
  if (!countries.length) return null;
  const told = (summary ?? '').slice(0, 400);
  const reading: Reading = { countries, home, states: statesNamed(`${title} . ${told}`), when: publishedAt ? Date.parse(publishedAt) : Date.now(), inCourt: IN_COURT.test(title) };
  const wider = new Set<Town>();
  const inTitle = citiesIn(title, reading, true, wider);
  const town = (inTitle.find((c) => c.grade === 'placed') ?? inTitle[0])?.town ?? citySummarised(title, told, reading, wider);
  if (!town || wider.has(town) || wider.has(ELSEWHERE)) return null;
  return asPlace(town);
}
