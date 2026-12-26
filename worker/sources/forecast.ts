import type { StormPlace } from '../../shared/weather';
import { fetchPart, fetchText, HttpError, type FetchOptions } from '../lib/http';

/**
 * Where the forecast comes from: NOAA's Global Forecast System, open to anybody
 * and free. It is run every six hours, and is out about four hours later.
 *
 *   rain     how hard it rains at an hour to come
 *   clouds   what the infrared eye of a satellite would then see
 *   storms   where the model has each tropical cyclone go
 *
 * A file has seven hundred fields of an hour in half a gigabyte. Next to each lies
 * a list of where in it every field begins, so only the one that is needed is
 * fetched.
 *
 * https://registry.opendata.aws/noaa-gfs-bdp-pds/
 * https://nomads.ncep.noaa.gov/
 */

const GFS = 'https://noaa-gfs-bdp-pds.s3.amazonaws.com';
const TRACKS = 'https://nomads.ncep.noaa.gov/pub/data/nccf/com/ens_tracker/prod';
const HOUR = 3_600_000;

export type AheadKind = 'rain' | 'clouds';
const FIELDS: Record<AheadKind, { file: string; name: RegExp }> = {
  rain: { file: 'pgrb2', name: /:PRATE:surface:\d+ hour fcst:/ },
  // The channel at 10.3 micrometres, which is also what the mosaic of real ones is made of.
  clouds: { file: 'goessimpgrb2', name: /:SBTAGR13:/ },
};

const digits = (n: number, size: number): string => String(n).padStart(size, '0');
/** 20261226 and 06, for a run that began at six in the morning. */
function named(run: number): { day: string; hour: string } {
  const d = new Date(run);
  return { day: `${d.getUTCFullYear()}${digits(d.getUTCMonth() + 1, 2)}${digits(d.getUTCDate(), 2)}`, hour: digits(d.getUTCHours(), 2) };
}

const fileOf = (kind: AheadKind, run: number, ahead: number): string => {
  const { day, hour } = named(run);
  return `${GFS}/gfs.${day}/${hour}/atmos/gfs.t${hour}z.${FIELDS[kind].file}.0p25.f${digits(ahead, 3)}`;
};

const isMissing = (err: unknown): boolean => err instanceof HttpError && (err.status === 404 || err.status === 403);

/** Whether a run has got as far as this many hours ahead. */
export async function isOut(run: number, ahead: number, options: FetchOptions): Promise<boolean> {
  try {
    // The clouds are worked out from the rest, so they come last.
    await fetchText(`${fileOf('clouds', run, ahead)}.idx`, { ...options, retries: 1 });
    return true;
  } catch (err) {
    if (isMissing(err)) return false;
    throw err;
  }
}

export async function fetchAhead(kind: AheadKind, run: number, ahead: number, options: FetchOptions): Promise<Uint8Array> {
  const file = fileOf(kind, run, ahead);
  const lines = (await fetchText(`${file}.idx`, { ...options, retries: 1 })).split('\n');
  const line = lines.findIndex((l) => FIELDS[kind].name.test(l));
  const start = (l: string | undefined): number => Number(l?.split(':')[1] || NaN);
  const from = start(lines[line]);
  if (!Number.isFinite(from)) throw new Error(`no ${kind} in the forecast`);
  const next = start(lines[line + 1]);
  return fetchPart(file, from, Number.isFinite(next) ? next - 1 : null, { ...options, timeoutMs: 40_000, retries: 1 });
}

// ---------------------------------------------------------------------------

/** Where a run has each storm go, by the name the bulletins have for it. Null until that has been published. */
export async function fetchTracks(run: number, options: FetchOptions): Promise<Record<string, StormPlace[]> | null> {
  const { day, hour } = named(run);
  try {
    return readTracks(await fetchText(`${TRACKS}/gfs.${day}/${hour}/tctrack/avnx.t${hour}z.cyclone.trackatcfunix`, options));
  } catch (err) {
    if (isMissing(err)) return null;
    throw err;
  }
}

/** The letter the bulletins put after a storm's number, by the sea it is in. */
const SEAS: Record<string, string> = { AL: 'L', EP: 'E', CP: 'C', WP: 'W', SP: 'P', SI: 'S', AA: 'A', BB: 'B' };

/**
 * One line a storm and time, sometimes three of them for how far off winds of
 * three strengths blow: sea, number, when the run began, two marks of the
 * tracker's, hours ahead, and the place in tenths of a degree.
 *
 * It has the wind too. That is left alone: seen a quarter of a degree at a time a
 * storm is much weaker than it is, and nobody should be told so.
 */
export function readTracks(text: string): Record<string, StormPlace[]> {
  const tracks: Record<string, StormPlace[]> = {};
  for (const line of text.split('\n')) {
    const f = line.split(',').map((s) => s.trim());
    const sea = SEAS[f[0]!];
    const run = /^(\d{4})(\d\d)(\d\d)(\d\d)$/.exec(f[2] ?? '');
    const lat = /^(\d+)([NS])$/.exec(f[6] ?? '');
    const lon = /^(\d+)([EW])$/.exec(f[7] ?? '');
    const ahead = Number(f[5]);
    if (!sea || !/^\d\d$/.test(f[1] ?? '') || !run || !lat || !lon || !Number.isInteger(ahead) || !(Number(lat[1]) || Number(lon[1]))) continue;
    const at = Date.UTC(+run[1]!, +run[2]! - 1, +run[3]!, +run[4]!) + ahead * HOUR;
    const track = (tracks[f[1]! + sea] ??= []);
    if (track.some((p) => p.at === at)) continue;
    track.push({ at, lat: (Number(lat[1]) / 10) * (lat[2] === 'S' ? -1 : 1), lon: (Number(lon[1]) / 10) * (lon[2] === 'W' ? -1 : 1) });
  }
  for (const track of Object.values(tracks)) track.sort((a, b) => a.at - b.at);
  return tracks;
}
