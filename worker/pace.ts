/**
 * How hard to work, by who is waiting for news.
 *
 *   watching  at least one page is open
 *   recent    nobody now, but somebody within the last half hour, or a phone
 *             that has asked for alerts, which are no use an hour late
 *   quiet     nobody for a while; stay current enough to open instantly
 *
 * `stretch` multiplies each source's own interval. `batch` caps the sources
 * asked per sweep, which keeps one invocation under 50 upstream requests.
 */
export const PACE = {
  watching: { sweepMs: 20_000, stretch: 1, batch: 20 },
  recent: { sweepMs: 60_000, stretch: 2, batch: 20 },
  quiet: { sweepMs: 300_000, stretch: 5, batch: 28 },
} as const;

const RECENT_MS = 30 * 60_000;

/** Between two requests that count towards one limit upstream. */
export const APART_MS = 5 * 60_000;

/**
 * How long to leave a source alone after this many failures in a row. It
 * doubles from the source's own interval, up to half an hour unless the source
 * says otherwise, so one that is down or limiting us is not retried at pace.
 */
export const restFor = ({ every, restsUpTo = 1800 }: { every: number; restsUpTo?: number }, failures: number): number =>
  Math.min(restsUpTo, every * 2 ** failures) * 1000;

/** Of those due, longest due first: only one at a time of any that share a limit. */
export function oneOfEach<T extends { limit?: string }>(due: readonly T[]): T[] {
  const taken = new Set<string>();
  return due.filter(({ limit }) => !limit || (!taken.has(limit) && Boolean(taken.add(limit))));
}

export interface Waiting {
  /** Pages open now. */
  pages: number;
  /** Phones and computers that have alerts on. */
  devices: number;
  /** Since anybody last asked for anything. */
  idleMs: number;
}

/** `scale` is one in production. Tests against the fixture bridge shorten every wait. */
export function paceFor({ pages, devices, idleMs }: Waiting, scale = 1): { sweepMs: number; stretch: number; batch: number } {
  const pace = pages ? PACE.watching : devices || idleMs < RECENT_MS * scale ? PACE.recent : PACE.quiet;
  return { ...pace, sweepMs: pace.sweepMs * scale, stretch: pace.stretch * scale };
}
