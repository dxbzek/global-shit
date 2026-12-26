import type { Storm, StormPlace, StormPoint } from '../../shared/weather';

const HOUR = 3_600_000;
/** Longer after its last report than this, nobody can say where a storm is. */
const GUESS = 12 * HOUR;

/** A storm at a time still to come. How strong it will be then is not said. */
export type StormThen = StormPoint & { ahead?: boolean };

/** Where a storm was at a time: between two reports, or where the forecast has it, or without one on from the last the way it was going. */
export function stormAt({ track, ahead, over }: Storm, time: number): StormThen | null {
  const first = track[0];
  const last = track.at(-1);
  if (!first || !last || time < first.at - 3 * HOUR) return null;
  if (time <= first.at) return first;
  if (time > last.at && ahead?.length && !over) {
    const next = ahead.findIndex((p) => p.at >= time);
    if (next < 0) return null;
    const [a, b] = [ahead[next - 1] ?? last, ahead[next]!];
    // By the hour, so that what is said of it does not change with every frame.
    return { ...last, ...between(a, b, (time - a.at) / (b.at - a.at)), at: Math.round(time / HOUR) * HOUR, ahead: true };
  }
  if (time > last.at + (over ? 3 * HOUR : GUESS)) return null;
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
  return { ...(share < 0.5 ? a : b), ...between(a, b, share) };
}

function between(a: StormPlace, b: StormPlace, share: number): { lat: number; lon: number } {
  // The short way round, for one crossing the date line.
  const east = ((b.lon - a.lon + 540) % 360) - 180;
  return { lat: a.lat + (b.lat - a.lat) * share, lon: ((a.lon + east * share + 540) % 360) - 180 };
}
