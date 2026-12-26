/**
 * The weather, as the server hands it to the page: what the pictures of rain
 * and cloud are made of, which there are, and how far they can be trusted.
 */

/** Part of the world the satellites over the equator see: past this they look along the ground. */
export const NORTH = 70;
export const SOUTH = -60;

/** `near` is as fine as the satellites allow; `far` has a quarter of the pixels, for when it moves. */
export type Detail = 'near' | 'far';
export const STEP: Record<Detail, number> = { near: 0.1, far: 0.2 };
export const sizeOf = (detail: Detail): { cols: number; rows: number } => ({
  cols: Math.round(360 / STEP[detail]),
  rows: Math.round((NORTH - SOUTH) / STEP[detail]),
});

/**
 * Rain is stored as steps of a third of a doubling, since the difference between
 * 1 and 2 mm an hour matters as much as that between 10 and 20. 0 is dry.
 */
const LEAST = 0.1;
const STEPS = 3;
export const levelOf = (rate: number): number => (rate < LEAST ? 0 : Math.min(40, Math.round(STEPS * Math.log2(rate / LEAST)) + 1));
export const rateOf = (level: number): number => (level < 0.5 ? 0 : LEAST * 2 ** ((level - 1) / STEPS));
/** Cloud from none to as thick as it gets. */
export const CLOUD_LEVELS = 32;

/** How rain is spoken of, by millimetres in an hour averaged over ten kilometres. */
export const RAIN_WORDS: Array<{ from: number; word: string }> = [
  { from: 15, word: 'a storm' },
  { from: 5, word: 'heavy rain' },
  { from: 1.5, word: 'rain' },
  { from: 0.3, word: 'light rain' },
];
export const rainWord = (rate: number): string | null => RAIN_WORDS.find((w) => rate >= w.from)?.word ?? null;

// ---------------------------------------------------------------------------
// Checking the map against the ground
// ---------------------------------------------------------------------------

/**
 * What airports said at the time of a picture, against what it shows there.
 * Snow is counted apart, because satellites see it so much less well.
 */
export interface Check {
  /** Airports with rain, and those of them where the map has rain. */
  rain: number;
  rainSeen: number;
  snow: number;
  snowSeen: number;
  /** Airports with neither, and those of them where the map is dry. */
  dry: number;
  drySeen: number;
}

export const NO_CHECK: Check = { rain: 0, rainSeen: 0, snow: 0, snowSeen: 0, dry: 0, drySeen: 0 };

export const addCheck = (a: Check, b: Check): Check => ({
  rain: a.rain + b.rain,
  rainSeen: a.rainSeen + b.rainSeen,
  snow: a.snow + b.snow,
  snowSeen: a.snowSeen + b.snowSeen,
  dry: a.dry + b.dry,
  drySeen: a.drySeen + b.drySeen,
});

const airports = (c: Check): number => c.rain + c.snow + c.dry;

/** Ten degrees square, so that the part in view can be judged by itself. */
export const CELL = 10;
export const CELL_COLS = 360 / CELL;
export const CELL_ROWS = (NORTH - SOUTH) / CELL;

/** One square: how much of it was seen well, out of 100, and its airports. Written short, being sent often. */
export type CellRow = [cell: number, seen: number, rain: number, rainSeen: number, snow: number, snowSeen: number, dry: number, drySeen: number];

export interface Box {
  west: number;
  south: number;
  east: number;
  north: number;
}

/** What is known about the part of the world in this box, or about all of it. */
export function within(cells: CellRow[], box: Box | null): { seen: number; check: Check } {
  let check = NO_CHECK;
  let seen = 0;
  let area = 0;
  for (const [cell, good, rain, rainSeen, snow, snowSeen, dry, drySeen] of cells) {
    const west = (cell % CELL_COLS) * CELL - 180;
    const north = NORTH - Math.floor(cell / CELL_COLS) * CELL;
    if (box) {
      const beside = box.west <= box.east ? west < box.east && west + CELL > box.west : west < box.east || west + CELL > box.west;
      if (!beside || north <= box.south || north - CELL >= box.north) continue;
    }
    // Squares get narrower towards the poles.
    const size = Math.cos(((north - CELL / 2) * Math.PI) / 180);
    seen += good * size;
    area += size;
    check = addCheck(check, { rain, rainSeen, snow, snowSeen, dry, drySeen });
  }
  return { seen: area ? seen / area / 100 : 0, check };
}

// ---------------------------------------------------------------------------
// The score
// ---------------------------------------------------------------------------

export type WeatherBand = 'good' | 'fair' | 'low';
export const WEATHER_BANDS: Record<WeatherBand, { from: number; label: string; rule: string }> = {
  good: { from: 70, label: 'Good', rule: 'Airports mostly agree with it, and it is fresh.' },
  fair: { from: 45, label: 'Fair', rule: 'Good for where the big areas of rain are. It misses some rain, and shows some that is not there.' },
  low: { from: 0, label: 'Low', rule: 'Old, seen badly, or little on the ground to check it against.' },
};
/** The same of a forecast, which is wrong in other ways. */
const AHEAD_RULES: Record<WeatherBand, string> = {
  good: 'Forecasts like this one mostly came true.',
  fair: 'Good for where the big areas of rain will be. Showers can come elsewhere, or some hours sooner or later.',
  low: 'Good for the kind of weather to expect. Do not go by the place and the hour of any one shower.',
};

export interface WeatherScorePart {
  id: 'airports' | 'age' | 'sight' | 'method';
  label: string;
  points: number;
  max: number;
  detail: string;
}

export interface WeatherScore {
  total: number;
  band: WeatherBand;
  summary: string;
  parts: WeatherScorePart[];
}

export interface Judged {
  /** In the part being judged. Null where a picture came too late to be checked. */
  check: Check | null;
  /** The same for the whole world, at the time or failing that the last known. */
  world: Check | null;
  /** From 0 to 1, how much of it satellites see from well above. */
  seen: number;
  /** Minutes old, for the picture that stands for now. One of the past was fresh at its time. */
  minutesOff: number;
}

/** Fewer airports than this say little by themselves, and lean on the world's. */
const ENOUGH = 40;
const FRESH_MIN = 20;
const STALE_MIN = 240;

const share = (part: number, whole: number): number => (whole ? part / whole : 0);
const percent = (x: number): string => `${Math.round(x * 100)}%`;
const count = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString('en')} ${n === 1 ? one : many}`;

/** How often it is right where it rains, and how often where it does not. */
function hits(check: Check): { wet: number; dry: number } {
  return { wet: share(check.rainSeen + check.snowSeen, check.rain + check.snow), dry: share(check.drySeen, check.dry) };
}

/**
 * How much of what airports see the map gets right, beyond what luck would.
 *
 * Most airports are dry at any moment, so a map with no rain at all would
 * "agree" with four in five of them. The share of rain it finds and the share
 * of dry places it leaves dry are therefore added, less one: a blank map and a
 * coin both come to 0, and a perfect one to 1.
 */
export function skill(check: Check): number {
  const { wet, dry } = hits(check);
  return check.rain + check.snow && check.dry ? Math.max(0, wet + dry - 1) : 0;
}

/** What airports here say of it, and those of the world where there are too few here, from 0 to 1. */
function weigh(check: Check | null, world: Check | null): { here: Check | null; all: Check | null; trust: number; known: number } {
  const here = check && airports(check) ? check : null;
  const all = world && airports(world) ? world : null;
  // A few airports are no sample. They count for what they are, and the rest
  // is what the map manages everywhere, at half: nobody has checked it here.
  const trust = here ? Math.min(1, airports(here) / ENOUGH) * Math.min(1, (here.rain + here.snow) / 5) : 0;
  const known = (here ? trust * skill(here) : 0) + (all ? (1 - trust) * skill(all) * (here && airports(here) >= ENOUGH ? 1 : 0.5) : 0);
  return { here, all, trust, known };
}

function total(parts: WeatherScorePart[], rules: (band: WeatherBand) => string): WeatherScore {
  const sum = parts.reduce((n, p) => n + p.points, 0);
  const band = (Object.keys(WEATHER_BANDS) as WeatherBand[]).find((b) => sum >= WEATHER_BANDS[b].from)!;
  return { total: sum, band, summary: rules(band), parts };
}

export function scoreWeather({ check, world, seen, minutesOff }: Judged): WeatherScore {
  const { here, all, trust, known } = weigh(check, world);

  const airportPart = (): string => {
    if (!all && !here) return 'Airport reports have not arrived, so nothing counts here yet.';
    if (!check) return 'Airports were not asked at that time. Counted at half of how the map does worldwide now.';
    if (!here) return 'No airport reports from here. Counted at half of how the map does worldwide.';
    const said: string[] = [];
    if (here.rain) said.push(`rain at ${here.rainSeen} of ${count(here.rain, 'airport')} that had it (${percent(share(here.rainSeen, here.rain))})`);
    if (here.snow) said.push(`snow at ${here.snowSeen} of ${here.rain ? here.snow : `${count(here.snow, 'airport')} that had it`} (${percent(share(here.snowSeen, here.snow))})`);
    const dry = `${here.drySeen.toLocaleString('en')} of ${count(here.dry, 'dry airport')} are dry on it (${percent(share(here.drySeen, here.dry))})`;
    if (!said.length) return `No airport here has rain. ${dry[0]!.toUpperCase()}${dry.slice(1)}.${trust < 1 ? ' Too little to go by alone, so how it does worldwide counts too.' : ''}`;
    return `The map shows ${said.join(', and ')}. ${dry}.`;
  };

  const age = Math.max(0, Math.min(1, 1 - (minutesOff - FRESH_MIN) / (STALE_MIN - FRESH_MIN)));
  const mins = Math.round(minutesOff);
  const parts: WeatherScorePart[] = [
    { id: 'airports', label: 'Checked against airports', points: Math.round(50 * known), max: 50, detail: airportPart() },
    {
      id: 'age',
      label: 'How fresh it is',
      points: Math.round(20 * age),
      max: 20,
      detail: mins < 1 ? 'The satellites took it at this time.' : `The satellites took it ${mins < 90 ? count(mins, 'minute') : count(Math.round(mins / 60), 'hour')} before now.`,
    },
    {
      id: 'sight',
      label: 'Seen from above',
      points: Math.round(15 * seen),
      max: 15,
      detail: seen > 0.995 ? 'Satellites see all of it from well above.' : `Satellites see ${percent(seen)} of it from well above. In the rest rain cannot be told, and none is drawn.`,
    },
    {
      id: 'method',
      label: 'Measured or estimated',
      points: 5,
      max: 15,
      detail: 'Estimated from how cold the cloud tops are. Rain gauges and radar would count in full.',
    },
  ];
  return total(parts, (band) => WEATHER_BANDS[band].rule);
}

/** Further ahead than this nothing is given for how near it is. */
const FAR_HOURS = 96;

export interface JudgedAhead {
  /** How forecasts made as long before as this one did, once their time had come. In the part being judged. */
  check: Check | null;
  world: Check | null;
  /** From now until the time it is for. */
  hours: number;
  /** From the start of the model's run until then. */
  run: number;
}

export function scoreForecast({ check, world, hours, run }: JudgedAhead): WeatherScore {
  const { here, all, trust, known } = weigh(check, world);
  const lead = AHEAD_LEADS[leadOf(run)]!;
  const made = lead < 24 ? 'a few hours' : lead === 24 ? 'a day' : `${lead / 24} days`;
  const airportPart = (): string => {
    if (!all && !here) return 'No earlier forecast has been checked yet, so nothing counts here.';
    if (!here) return `No airport reports from here. Counted at half of how forecasts made ${made} before do worldwide.`;
    const more = trust < 1 ? ' Too little to go by alone, so how they do worldwide counts too.' : '';
    const had = (right: number, of: number): string => `${right.toLocaleString('en')} (${percent(share(right, of))})`;
    const dry = `Of ${count(here.dry, 'dry report')} they had ${had(here.drySeen, here.dry)} dry.`;
    const falls = [
      ...(here.rain ? [`${count(here.rain, 'airport report')} of rain, forecasts made ${made} before had ${had(here.rainSeen, here.rain)}`] : []),
      ...(here.snow ? [`${here.snow.toLocaleString('en')} of snow ${here.rain ? '' : `forecasts made ${made} before had `}${had(here.snowSeen, here.snow)}`] : []),
    ];
    if (!falls.length) return `No airport here had rain. ${dry.replace('they', `forecasts made ${made} before`)}${more}`;
    return `Of ${falls.join(', and of ')}. ${here.dry ? dry : ''}${more}`;
  };
  const off = Math.round(hours);
  return total([
    { id: 'airports', label: 'How past ones came true', points: Math.round(50 * known), max: 50, detail: airportPart() },
    {
      id: 'age',
      label: 'How near it is',
      points: Math.round(20 * Math.max(0, Math.min(1, 1 - hours / FAR_HOURS))),
      max: 20,
      detail: off < 1 ? 'It is for this hour.' : `It is for ${count(off, 'hour')} from now. The further off, the less is sure.`,
    },
    { id: 'sight', label: 'Whole world covered', points: 15, max: 15, detail: 'The model works out every place, those that satellites hardly see as well.' },
    { id: 'method', label: 'Measured or worked out', points: 0, max: 15, detail: 'Worked out from how the air was some hours ago. Nobody can measure what has not happened yet.' },
  ], (band) => AHEAD_RULES[band]);
}

/** Hours before its time that a forecast is looked at again, to see whether it came true. */
export const AHEAD_LEADS = [6, 24, 48, 72] as const;
/** Which of them speaks best for one made this many hours before. */
export const leadOf = (hours: number): number =>
  AHEAD_LEADS.reduce((best, lead, i) => (Math.abs(lead - hours) < Math.abs(AHEAD_LEADS[best]! - hours) ? i : best), 0);

// ---------------------------------------------------------------------------
// What the server sends
// ---------------------------------------------------------------------------

export interface RainFrame {
  /** When the satellites looked, in milliseconds. */
  at: number;
  /** For the whole world. Null where the picture came too late to be checked. */
  check: Check | null;
}

/**
 * What a picture file says about itself. The file is four bytes giving the
 * length of this, then this as JSON, then the picture: a byte for each cell from
 * the north-west corner, packed with zlib.
 */
export interface PictureHead {
  at: number;
  /** Of rain only. In a forecast, how earlier ones did. */
  cells?: CellRow[];
}

export interface StormPlace {
  at: number;
  lon: number;
  lat: number;
}

export interface StormPoint extends StormPlace {
  /** Strongest sustained wind, km/h. */
  wind: number;
  /** At its middle, in hectopascals, where given. */
  pressure: number | null;
  /** Which way it moves, in degrees from north, and how fast in km/h. */
  heading: number;
  speed: number;
}

export interface Storm {
  id: string;
  name: string;
  /** What a storm this strong is called where it is. */
  kind: string;
  track: StormPoint[];
  /** Where the forecast has it go. */
  ahead?: StormPlace[];
  /** No longer in the latest bulletin. */
  over?: boolean;
}

/** The hours and days to come, as the last finished run of the model has them. */
export interface Ahead {
  /** When the run began. The next one has other pictures of the same times. */
  run: number;
  rain: number[];
  clouds: number[];
}

/**
 * What /api/weather answers. The pictures are at /api/weather/rain/<at>/<detail>
 * and /api/weather/clouds/<at>/<detail>, and those of the forecast at
 * /api/weather/ahead/<run>/rain/<at> and /api/weather/ahead/<run>/clouds/<at>.
 */
export interface WeatherIndex {
  now: number;
  rain: RainFrame[];
  clouds: number[];
  /** Null until there is a forecast. */
  ahead: Ahead | null;
  storms: Storm[];
  /** The last worldwide check, for pictures that have none of their own. */
  world: Check | null;
  /** What could not be fetched, and since when. Empty when all is well. */
  late: Array<{ what: 'rain' | 'clouds' | 'storms' | 'airports' | 'forecast'; since: number; why: string }>;
}
