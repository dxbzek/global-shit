import { TOWNS } from './cities.generated';
import { COUNTRY_LIST } from './match';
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
 */

interface Town extends Place {
  state: string;
}

/** Without accents, apostrophes, stops or hyphens, so that "Sao Paulo" is São Paulo. */
const fold = (s: string): string =>
  s
    .normalize('NFD')
    .replace(/[\p{M}'’‘ʻʼ.]/gu, '')
    .toLowerCase()
    .replace(/[-–\s]+/g, ' ')
    .replace(/[łøđıßæœðþə]/g, (c) => PLAIN[c]!)
    .trim();
const PLAIN: Record<string, string> = { ł: 'l', ø: 'o', đ: 'd', ı: 'i', ß: 'ss', æ: 'ae', œ: 'oe', ð: 'd', þ: 'th', ə: 'a' };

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
const NOT_THE_NEWS = /(?:^|\P{L})(?:born|raised|based|headquartered|educated|studied|studying|lives?|living|grew up|listed|registered|confidence|faith|trust|interests?|believes?|reporters?|journalists?|correspondents?|reuters|afp|ap|cnn|bbc|writes?|reporting|emily)\s+(?:in|at|near|outside)\s+(?:the\s+)?$/iu;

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

type Grade = 'placed' | 'named';

/** Where governments sit that are not capitals of a country here. */
const SEATS = words('erbil benghazi geneva hargeisa ramallah pretoria');

const MONTHS = 'january february march april may june july august september october november december'.split(' ');
const DAY = new RegExp(`\\b(?:(\\d{1,2}) (${MONTHS.join('|')})|(${MONTHS.join('|')}) (\\d{1,2})),? (\\d{4})\\b`, 'gi');
/** How long before a report is another matter: what a caption says of an old picture. */
const EARLIER_MS = 10 * 86_400_000;
/** Told as history, as in "arrives at the airport in Lod on September 11, 2005". */
function longAgo(sentence: string, when: number): boolean {
  const year = new Date(when).getUTCFullYear();
  if ([...sentence.matchAll(/\b(?:1[5-9]|20)\d\d\b/g)].some(([y]) => +y < year - (new Date(when).getUTCMonth() < 2 ? 1 : 0))) return true;
  return [...sentence.matchAll(DAY)].some(([, d1, m1, m2, d2, y]) => Date.UTC(+y!, MONTHS.indexOf((m1 ?? m2)!.toLowerCase()), +(d1 ?? d2)!) < when - EARLIER_MS);
}
const sentenceAround = (text: string, at: number): string => {
  const from = Math.max(text.lastIndexOf('. ', at) + 1, 0);
  const to = text.indexOf('. ', at);
  return text.slice(from, to < 0 ? undefined : to);
};

/** "In Shanghai, Guangzhou and Chongqing": in none of them more than another. "In Antalya, Turkey, and" is another matter. */
function isListed(rest: string): boolean {
  const [, second] = /^,\s+(\p{Lu}[\p{L}'’-]+(?:\s\p{Lu}[\p{L}'’-]+)?)(?:,|\s+and|\s+&)\s+\p{Lu}/u.exec(rest) ?? [];
  if (!second) return false;
  const name = fold(second);
  return !COUNTRY_NAMES.has(name) && !statesNamed(second).size;
}

/** Stands among the towns a report is not about for all there are. */
const ELSEWHERE: Town = { name: '', iso2: '', lon: 0, lat: 0, people: 0, state: '' };
const elsewhere = (wider: Set<Town>) => wider.add(ELSEWHERE);

/** Every city a piece of text names, in order, and how sure it is that the news is there. */
function citiesIn(text: string, reading: Reading, headline: boolean, wider: Set<Town>): Array<{ town: Town; grade: Grade }> {
  const all = read(text);
  const lettered = all.filter((w) => /^\p{L}{4,}/u.test(w.text));
  // "Fire In Lagos Kills Three": capitals say nothing about what is a name.
  const titled = lettered.length > 3 && lettered.filter((w) => w.capital).length / lettered.length > 0.75;
  const found: Array<{ town: Town; grade: Grade }> = [];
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
      if (name.length < 3 || !townsCalled(name).length) continue;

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
      if (!owned && WIDER.has(after) && !(after === 'city' && !next!.capital)) {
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
      const placed = !theirs && (placing || FIRED_ON.test(before) || (after === 'city' && !next!.capital) || PLACED_KIND.test(before) || OF_THE.test(before)) && !NOT_THE_NEWS.test(before);
      // "Across the Dnipro" is the river, and "in the Congo" is not a town.
      if (prev && /^the$/i.test(prev.text) && touching(prev, start)) break;
      if (isListed(text.slice(last.end))) break;
      if (longAgo(sentenceAround(text, run[0]!.at), reading.when)) break;
      if (placed && (!doubtful || inFull || PLAIN_AFTER_IN.has(name))) {
        found.push({ town, grade: 'placed' });
      } else if (headline && !doubtful && town.people >= KNOWN_ALONE && !SPORT.test(text) && !NOT_THE_NEWS.test(before)) {
        const local = LOCAL.has(after);
        // Where a government sits is how papers say the government. Any other city
        // is only what a headline is about if it begins with it: "a boost from Abidjan".
        const begins = !prev || /(?:[:;.,!?|]\s+|["“‘]|\s[–—-]\s+)$/.test(before);
        const whole = CITY_STATES.has(town.iso2);
        if (local || whole || (begins && !town.capital && !SEATS.has(name) && !titled)) found.push({ town, grade: 'named' });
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

/**
 * The city a report's news is in. The headline is believed before the summary,
 * and of the summary only what places something.
 */
export function cityOf(title: string, summary: string | null | undefined, countries: readonly string[], home?: string | null, publishedAt?: string): Place | null {
  if (!countries.length) return null;
  const told = (summary ?? '').slice(0, 400);
  const reading: Reading = { countries, home, states: statesNamed(`${title} . ${told}`), when: publishedAt ? Date.parse(publishedAt) : Date.now() };
  const wider = new Set<Town>();
  const inTitle = citiesIn(title, reading, true, wider);
  const said = countriesPlaced(title);
  const first = inTitle.find((c) => c.grade === 'placed') ?? inTitle[0] ?? citiesIn(told, reading, false, wider).find((c) => !said.size || said.has(c.town.iso2));
  if (!first || wider.has(first.town) || wider.has(ELSEWHERE)) return null;
  return asPlace(first.town);
}
