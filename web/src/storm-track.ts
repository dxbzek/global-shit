import type { Storm, StormPoint } from '../../shared/weather';

const HOUR = 3_600_000;
/** Longer after its last report than this, nobody can say where a storm is. */
const GUESS = 12 * HOUR;

/** Where a storm was at a time: between two reports, or on from the last one the way it was going. */
export function stormAt({ track, over }: Storm, time: number): StormPoint | null {
  const first = track[0];
  const last = track.at(-1);
  if (!first || !last || time < first.at - 3 * HOUR || time > last.at + (over ? 3 * HOUR : GUESS)) return null;
  if (time <= first.at) return first;
  if (time >= last.at) {
    const km = (last.speed * (time - last.at)) / HOUR;
    const way = (last.heading * Math.PI) / 180;
    const lat = last.lat + (km * Math.cos(way)) / 111.2;
    const lon = last.lon + (km * Math.sin(way)) / (111.2 * Math.cos((last.lat * Math.PI) / 180));
    return { ...last, lat, lon: ((lon + 540) % 360) - 180 };
  }
  const i = track.findIndex((p) => p.at > time);
  const [a, b] = [track[i - 1]!, track[i]!];
  const share = (time - a.at) / (b.at - a.at);
  // The short way round, for one crossing the date line.
  const east = ((b.lon - a.lon + 540) % 360) - 180;
  return { ...(share < 0.5 ? a : b), lat: a.lat + (b.lat - a.lat) * share, lon: ((a.lon + east * share + 540) % 360) - 180 };
}
