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
