import type { StormPoint } from '../../shared/weather';
import { fetchBytes, fetchText, HttpError, type FetchOptions } from '../lib/http';
import type { Report } from '../lib/sky';

/**
 * Where the weather comes from. All of it is NOAA's, open to anybody and free:
 *
 *   rain     Enterprise Rain Rate, the rain five weather satellites estimate
 *            between them, every ten minutes and twenty minutes late
 *   clouds   the Global Mosaic of Geostationary Satellite Imagery, hourly
 *   storms   "tcvitals", every tropical cyclone now in being as the American
 *            hurricane and typhoon centres report it, every six hours
 *   airports what the world's airports say is falling on them, to check the
 *            rain against
 *
 * https://registry.opendata.aws/noaa-ghe/ and /noaa-gmgsi/ and /noaa-gfs-bdp-pds/
 * https://aviationweather.gov/data/api/
 */

const RAIN = 'https://noaa-enterprise-rainrate-pds.s3.amazonaws.com';
const CLOUDS = 'https://noaa-gmgsi-pds.s3.amazonaws.com';
const STORMS = 'https://noaa-gfs-bdp-pds.s3.amazonaws.com';
const AIRPORTS = 'https://aviationweather.gov/data/cache/metars.cache.csv.gz';

const HOUR = 3_600_000;
const FILE = { timeoutMs: 40_000, retries: 1 };

export interface Listed {
  at: number;
  url: string;
}

const two = (n: number): string => String(n).padStart(2, '0');
/** 2026/12/24/16 for any time within that hour. */
const hourPath = (at: number): string => {
  const d = new Date(at);
  return `${d.getUTCFullYear()}/${two(d.getUTCMonth() + 1)}/${two(d.getUTCDate())}/${two(d.getUTCHours())}`;
};
/** 20261224160000 as a time. */
const stamped = (s: string): number =>
  Date.UTC(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8), +s.slice(8, 10), +s.slice(10, 12), +(s.slice(12, 14) || 0));

async function keysIn(bucket: string, prefix: string, options: FetchOptions): Promise<string[]> {
  const xml = await fetchText(`${bucket}/?list-type=2&prefix=${encodeURIComponent(prefix)}`, { ...options, retries: 1 });
  return [...xml.matchAll(/<Key>([^<]+)<\/Key>/g)].map((m) => m[1]!);
}

/**
 * The rain pictures of the hours that hold these times, oldest first.
 *
 * Each moment is published several times, as the number after GLB counts up
 * with every satellite that has reported. Only the last has the whole world.
 */
export async function listRain(times: number[], options: FetchOptions): Promise<Listed[]> {
  const hours = [...new Set(times.map(hourPath))];
  const keys = (await Promise.all(hours.map((h) => keysIn(RAIN, `BLEND/RainRate-Blend-INST/${h}/`, options)))).flat();
  const found = keys.flatMap((key) => {
    const m = /RRQPE-INST-GLB-(\d)_[^/]*_s(\d{14})/.exec(key);
    return m ? [{ satellites: Number(m[1]), at: stamped(m[2]!), url: `${RAIN}/${key}` }] : [];
  });
  const whole = Math.max(...found.map((f) => f.satellites));
  return found
    .filter((f) => f.satellites === whole)
    .sort((a, b) => a.at - b.at)
    .map(({ at, url }) => ({ at, url }));
}

export async function listClouds(times: number[], options: FetchOptions): Promise<Listed[]> {
  const hours = [...new Set(times.map(hourPath))];
  const keys = (await Promise.all(hours.map((h) => keysIn(CLOUDS, `GMGSI_LW/${h}/`, options)))).flat();
  return keys
    .flatMap((key) => {
      const m = /GLOBCOMPLIR_[^/]*_s(\d{14})/.exec(key);
      return m ? [{ at: stamped(m[1]!), url: `${CLOUDS}/${key}` }] : [];
    })
    .sort((a, b) => a.at - b.at);
}

export const fetchPicture = (url: string, options: FetchOptions): Promise<Uint8Array> => fetchBytes(url, { ...options, ...FILE });

// ---------------------------------------------------------------------------

export interface StormReport {
  id: string;
  name: string;
  point: StormPoint;
}

const CYCLE = 6 * HOUR;
export const cycleOf = (at: number): number => Math.floor(at / CYCLE) * CYCLE;

/** Every tropical cyclone as it was at midnight, six, noon or eighteen UTC. Null until that has been published. */
export async function fetchStorms(cycle: number, options: FetchOptions): Promise<StormReport[] | null> {
  const [year, month, day, hour] = hourPath(cycle).split('/');
  try {
    const text = await fetchText(`${STORMS}/gfs.${year}${month}${day}/${hour}/atmos/gfs.t${hour}z.syndata.tcvitals.tm00`, options);
    return readStorms(text);
  } catch (err) {
    if (err instanceof HttpError && (err.status === 404 || err.status === 403)) return null;
    throw err;
  }
}

/**
 * One line a storm, in columns that have been the same since the 1980s:
 * centre, number, name, date, time, latitude and longitude in tenths, where it
 * is heading in degrees, how fast in tenths of a metre a second, the pressure
 * at its middle and round it, how wide it is, its strongest wind in metres a second.
 */
export function readStorms(text: string): StormReport[] {
  const storms = new Map<string, StormReport>();
  for (const line of text.split('\n')) {
    const f = line.trim().split(/\s+/);
    const at = /^\d{8}$/.test(f[3] ?? '') && /^\d{4}$/.test(f[4] ?? '') ? stamped(f[3]! + f[4]!) : NaN;
    const lat = /^(\d+)([NS])$/.exec(f[5] ?? '');
    const lon = /^(\d+)([EW])$/.exec(f[6] ?? '');
    const wind = Number(f[12]);
    const id = f[1] ?? '';
    // From 90 up they are areas being watched, which mostly come to nothing.
    if (!Number.isFinite(at) || !lat || !lon || !(wind > 0) || !(parseInt(id, 10) < 90)) continue;
    const pressure = Number(f[9]);
    storms.set(id, {
      id,
      name: f[2]![0]! + f[2]!.slice(1).toLowerCase(),
      point: {
        at,
        lat: (Number(lat[1]) / 10) * (lat[2] === 'S' ? -1 : 1),
        lon: (Number(lon[1]) / 10) * (lon[2] === 'W' ? -1 : 1),
        wind: Math.round(wind * 3.6),
        pressure: pressure > 800 ? pressure : null,
        heading: Math.max(0, Number(f[7]) || 0),
        speed: Math.max(0, Math.round((Number(f[8]) || 0) * 0.36)),
      },
    });
  }
  return [...storms.values()];
}

/** What a storm of this strength is called in the sea it is in, which the letter after its number gives. */
export function stormKind(id: string, wind: number): string {
  if (wind < 63) return 'Tropical depression';
  const sea = id.slice(-1);
  if (!'LECW'.includes(sea)) return 'Tropical cyclone';
  if (wind < 119) return 'Tropical storm';
  return sea === 'W' ? 'Typhoon' : 'Hurricane';
}

// ---------------------------------------------------------------------------

/** What airports say is falling, in reports made within `minutes` of a time. */
export async function fetchReports(at: number, minutes: number, options: FetchOptions): Promise<Report[]> {
  const bytes = await fetchBytes(AIRPORTS, { ...options, timeoutMs: 20_000, retries: 1 });
  const packed = bytes[0] === 0x1f && bytes[1] === 0x8b;
  const text = packed
    ? await new Response(new Response(bytes).body!.pipeThrough(new DecompressionStream('gzip'))).text()
    : new TextDecoder().decode(bytes);
  return readReports(text, at, minutes);
}

const SNOW = /SN|SG|GS|PL|IC/;
const RAINS = /RA|DZ|GR|UP/;

export function readReports(csv: string, at: number, minutes: number): Report[] {
  const start = csv.indexOf('raw_text,');
  if (start < 0) throw new Error('airport reports without a heading');
  const lines = csv.slice(start).split('\n');
  const names = lines[0]!.trim().split(',');
  const [time, latitude, longitude, off, weather] = ['observation_time', 'latitude', 'longitude', 'present_weather_sensor_off', 'wx_string'].map((n) => names.indexOf(n)) as [number, number, number, number, number];
  if (time < 0 || latitude < 0 || longitude < 0 || weather < 0) throw new Error('airport reports in unknown columns');

  const reports: Report[] = [];
  for (const line of lines.slice(1)) {
    // The report as it was sent comes first, in quotes, and may have commas in it.
    const quoted = /^"((?:[^"]|"")*)"/.exec(line);
    const raw = quoted?.[1] ?? line.split(',', 1)[0]!;
    const f = `_${line.slice(quoted ? quoted[0].length : raw.length)}`.split(',');
    if (!f[latitude] || !f[longitude] || Math.abs(Date.parse(f[time]!) - at) > minutes * 60_000) continue;
    // A machine that cannot tell whether it is raining says nothing about it,
    // which must not be taken for a dry day.
    if (f[off] === 'TRUE' || / \/\/ /.test(raw)) continue;
    const falling = f[weather]!.split(' ').filter(Boolean);
    // "In the vicinity" is neither here nor not here.
    if (falling.some((w) => w.startsWith('VC'))) continue;
    const said = falling.join(' ');
    reports.push({ lat: Number(f[latitude]), lon: Number(f[longitude]), falls: SNOW.test(said) ? 'snow' : RAINS.test(said) ? 'rain' : null });
  }
  return reports;
}
