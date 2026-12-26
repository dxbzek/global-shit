import type { Fire } from '../../shared/hazards';
import { nearestTowns } from '../lib/city';
import { apart, findFires, readSightings, type Blaze } from '../lib/fires';
import { fetchIfChanged, fetchJson, type FetchOptions, type Validators } from '../lib/http';

/**
 * Where the fires come from, both NASA's and free to anybody:
 *
 *   FIRMS  every spot that two weather satellites saw glowing in the last day,
 *          about three hours after they passed
 *   EONET  the names of American fires, from the agencies that fight them, and
 *          which of them were lit on purpose
 *
 * https://firms.modaps.eosdis.nasa.gov/active_fire/
 * https://eonet.gsfc.nasa.gov/docs/v3
 */

const SEEN = ['noaa-20-viirs-c2/csv/J1', 'noaa-21-viirs-c2/csv/J2'].map(
  (file) => `https://firms.modaps.eosdis.nasa.gov/data/active_fire/${file}_VIIRS_C2_Global_24h.csv`,
);
const NAMES = 'https://eonet.gsfc.nasa.gov/api/v3/events?category=wildfires&source=IRWIN&status=all&days=30';

const DAY = 86_400_000;
/** More than these on the globe say no more. The strongest are kept. */
const MOST = 150;
/** Kilometres beyond a fire's own edge that it may be from where it is said to have begun. */
const NEAR = 8;
/** A burn that was planned is over in days. A fire in the same place later is another. */
const PLANNED_LASTS = 5 * DAY;

export interface NamedFire {
  lat: number;
  lon: number;
  at: number;
  name: string;
  planned: boolean;
}

interface Events {
  events: Array<{ title: string; geometry: Array<{ date: string; type: string; coordinates: unknown }> }>;
}

/** "Wildfire Big Rock, Jefferson, Idaho" and "Prescribed Fire Unit 5, Baker, Florida". */
export function readNames({ events }: Events): NamedFire[] {
  return events.flatMap(({ title, geometry }) => {
    const [, kind, called] = /^(Prescribed Fire|Wildfire|Incident)\s+([^,]+)/.exec(title) ?? [];
    const last = geometry.at(-1);
    if (!kind || !called || last?.type !== 'Point') return [];
    const [lon, lat] = last.coordinates as [number, number];
    return [{ lat, lon, at: Date.parse(last.date), name: called.trim().replace(/\s+fire$/i, ''), planned: kind.startsWith('Pre') }];
  });
}

/**
 * The fires now burning, or null where neither satellite has sent anything new.
 * `seen` is what each file was marked with the last time, and is brought up to date.
 */
export async function fetchFires(seen: Record<string, Validators>, now: number, options: FetchOptions): Promise<Fire[] | null> {
  // They answer in full whatever they are asked, so it is for this end to notice.
  const how = { ...options, timeoutMs: 40_000, retries: 1, tagsHold: true };
  const files = [];
  // One after the other, as each is three megabytes.
  for (const url of SEEN) files.push(await fetchIfChanged(url, how, seen[url] ?? {}));
  if (!files.some((f) => f.changed)) return null;
  const sightings = [];
  for (const [i, url] of SEEN.entries()) {
    let file = files[i]!;
    if (!file.changed) file = await fetchIfChanged(url, how, {});
    if (!file.changed) continue;
    for (const s of readSightings(file.body)) sightings.push(s);
    seen[url] = file.validators;
  }
  // Without the names it is still the same fires.
  const names = await fetchJson<Events>(NAMES, { ...options, timeoutMs: 20_000 }).then(readNames).catch((err: Error) => {
    console.warn(`names of fires: ${err.message}`);
    return [];
  });
  return describe(findFires(sightings, now), names);
}

/** Says where each one is, leaves out those lit on purpose, and names the ones that have a name. */
export function describe(blazes: readonly Blaze[], names: readonly NamedFire[]): Fire[] {
  const kept = blazes.flatMap((blaze) => {
    const named = names
      .map((n) => ({ ...n, off: apart(blaze.lat, blaze.lon, n.lat, n.lon) }))
      .filter((n) => n.off <= blaze.km / 2 + NEAR && (!n.planned || Math.abs(blaze.last - n.at) < PLANNED_LASTS))
      .sort((a, b) => a.off - b.off)[0];
    return named?.planned ? [] : [{ ...blaze, ...(named && { name: named.name }) }];
  });
  const strongest = kept.slice(0, MOST);
  const towns = nearestTowns(strongest);
  return strongest.map((fire, i) => ({ id: `${fire.lat.toFixed(1)},${fire.lon.toFixed(1)}`, ...fire, place: towns[i]! }));
}
