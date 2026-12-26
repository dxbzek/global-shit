import { HEAT } from './heat.generated';

/**
 * Finds the large fires in what satellites saw glowing.
 *
 * They report every glowing spot 375 metres across, some sixty thousand a day.
 * Most are fields and grass that burn for an afternoon, and some are no fire at
 * all: gas flares, steelworks, volcanoes. What is wanted is what a reader would
 * call a large fire, so spots that touch are taken together, those where NASA
 * found something other than a fire last year are left out, and what remains has
 * to be strong and to have lasted.
 */

export interface Sighting {
  lat: number;
  lon: number;
  at: number;
  /** Megawatts. */
  mw: number;
  satellite: string;
}

export interface Blaze {
  lat: number;
  lon: number;
  km: number;
  mw: number;
  last: number;
}

const HOUR = 3_600_000;
/** Spots in the same or neighbouring squares of this many degrees are one fire. Wider, and half of South Sudan is one. */
const CELL = 0.02;
const COLS = 360 / CELL;
/** Megawatts, for a fire to be a large one. */
const STRONG = 300;
/** Grass set alight in the afternoon is out by night. A wildfire is mostly seen again on the next pass. */
const LASTED = 6 * HOUR;
/** As strong as this it is shown from the first, or a new one would be half a day late. */
const FIERCE = 1000;
/** Two satellites pass every twelve hours, and are read three later. Not seen for longer, it is out or under cloud. */
export const GONE = 15 * HOUR;
/** A satellite is over a fire for seconds. Spots further apart in time are of another pass. */
const ONE_PASS = 10 * 60_000;
const KM = 111.2;

const row = (lat: number): number => Math.floor((lat + 90) / CELL + 1e-6);
const col = (lon: number): number => (Math.floor((lon + 180) / CELL + 1e-6) + COLS) % COLS;
/** The square a place is in, as `scripts/build-heat.mjs` numbers them too. */
export const cellOf = (lat: number, lon: number): number => row(lat) * COLS + col(lon);

function* around(cell: number): Generator<number> {
  const [y, x] = [Math.floor(cell / COLS), cell % COLS];
  for (const dy of [-1, 0, 1]) for (const dx of [-1, 0, 1]) yield (y + dy) * COLS + ((x + dx + COLS) % COLS);
}

/** Kilometres between two places near each other. */
export function apart(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const east = ((bLon - aLon + 540) % 360) - 180;
  return KM * Math.hypot(bLat - aLat, east * Math.cos((((aLat + bLat) / 2) * Math.PI) / 180));
}

/** Where something other than a fire glowed for days last year. */
function heat(): Set<number> {
  const cells = new Set<number>();
  let at = 0;
  for (const step of HEAT.split(',')) cells.add((at += parseInt(step, 36)));
  return cells;
}

/** The sightings of one satellite as NASA lists them, a line each. */
export function readSightings(csv: string): Sighting[] {
  const end = csv.indexOf('\n');
  const names = csv.slice(0, end).trim().split(',');
  const [lat, lon, date, time, satellite, confidence, frp] = ['latitude', 'longitude', 'acq_date', 'acq_time', 'satellite', 'confidence', 'frp'].map((n) => names.indexOf(n)) as [number, number, number, number, number, number, number];
  if (Math.min(lat, lon, date, time, satellite, confidence, frp) < 0) throw new Error('fire sightings in unknown columns');
  const sightings: Sighting[] = [];
  for (let from = end + 1; from > 0 && from < csv.length; ) {
    const to = csv.indexOf('\n', from);
    const f = csv.slice(from, to < 0 ? undefined : to).split(',');
    from = to + 1;
    // Low is mostly sun on water or on a roof.
    if (f.length < names.length || f[confidence] === 'low') continue;
    const clock = f[time]!.padStart(4, '0');
    const at = Date.parse(`${f[date]}T${clock.slice(0, 2)}:${clock.slice(2)}:00Z`);
    const s = { lat: Number(f[lat]), lon: Number(f[lon]), at, mw: Number(f[frp]), satellite: f[satellite]! };
    if (Number.isFinite(s.at) && Number.isFinite(s.lat) && Number.isFinite(s.lon) && s.mw > 0) sightings.push(s);
  }
  return sightings;
}

/** The large fires among all sightings of the last day, the strongest first. */
export function findFires(sightings: readonly Sighting[], now: number): Blaze[] {
  const known = heat();
  const cells = new Map<number, Sighting[]>();
  for (const s of sightings) {
    const cell = cellOf(s.lat, s.lon);
    const there = cells.get(cell);
    if (there) there.push(s);
    else cells.set(cell, [s]);
  }
  // A furnace is not always seen in the very square it stands in.
  for (const cell of [...cells.keys()]) for (const near of around(cell)) if (known.has(near)) cells.delete(cell);

  const fires: Blaze[] = [];
  for (const [cell, first] of cells) {
    cells.delete(cell);
    const spots = [...first];
    for (const queue = [cell]; queue.length; ) {
      for (const near of around(queue.pop()!)) {
        const there = cells.get(near);
        if (!there) continue;
        cells.delete(near);
        queue.push(near);
        for (const s of there) spots.push(s);
      }
    }
    const fire = asFire(spots, now);
    if (fire) fires.push(fire);
  }
  return fires.sort((a, b) => b.mw - a.mw);
}

function asFire(spots: Sighting[], now: number): Blaze | null {
  // Its heat is what one satellite saw at one time. Two see the same fire twice.
  spots.sort((a, b) => (a.satellite < b.satellite ? -1 : a.satellite > b.satellite ? 1 : a.at - b.at));
  let [mw, pass, all, lat, east] = [0, 0, 0, 0, 0];
  let [begun, last] = [Infinity, 0];
  let [south, north, west, far] = [Infinity, -Infinity, Infinity, -Infinity];
  const from = spots[0]!.lon;
  spots.forEach((s, i) => {
    const before = spots[i - 1];
    pass = before?.satellite === s.satellite && s.at - before.at <= ONE_PASS ? pass + s.mw : s.mw;
    mw = Math.max(mw, pass);
    begun = Math.min(begun, s.at);
    last = Math.max(last, s.at);
    // From its first spot, so that one across the date line is not as wide as the world.
    const x = ((s.lon - from + 540) % 360) - 180;
    all += s.mw;
    lat += s.lat * s.mw;
    east += x * s.mw;
    [south, north, west, far] = [Math.min(south, s.lat), Math.max(north, s.lat), Math.min(west, x), Math.max(far, x)];
  });
  if (now - last > GONE || !(mw >= FIERCE || (mw >= STRONG && last - begun >= LASTED))) return null;
  lat /= all;
  return {
    lat: Math.round(lat * 1e3) / 1e3,
    lon: Math.round((((from + east / all + 540) % 360) - 180) * 1e3) / 1e3,
    km: Math.max(1, Math.round(apart(south, from + west, north, from + far))),
    mw: Math.round(mw),
    last,
  };
}
