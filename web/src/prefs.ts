import type { Layer } from './globe';

/**
 * What this browser remembers between visits: watched countries, map layers,
 * what to go round the world for and when the reader was last here. None of it leaves the browser, except the
 * watched countries once the reader has asked for alerts about them.
 */

const read = <T>(key: string, fallback: T): T => {
  try {
    const raw = localStorage.getItem(`world-pulse:${key}`);
    return raw === null ? fallback : (JSON.parse(raw) as T);
  } catch {
    // Storage is blocked or holds something unreadable.
    return fallback;
  }
};

const write = (key: string, value: unknown): void => {
  try {
    localStorage.setItem(`world-pulse:${key}`, JSON.stringify(value));
  } catch {
    // Private browsing. Preferences then last as long as the page.
  }
};

const isCode = (v: unknown): v is string => typeof v === 'string' && /^[A-Z]{2}$/.test(v);

export class Watchlist {
  private codes = new Set((read<unknown[]>('watching', []) ?? []).filter(isCode));

  constructor(private readonly onChange: () => void) {
    // Another tab changed it.
    window.addEventListener('storage', (e) => {
      if (e.key !== 'world-pulse:watching') return;
      this.codes = new Set((read<unknown[]>('watching', []) ?? []).filter(isCode));
      this.onChange();
    });
  }

  get all(): ReadonlySet<string> {
    return this.codes;
  }

  has(iso2: string): boolean {
    return this.codes.has(iso2);
  }

  toggle(iso2: string): boolean {
    const on = !this.codes.has(iso2);
    if (on) this.codes.add(iso2);
    else this.codes.delete(iso2);
    write('watching', [...this.codes]);
    this.onChange();
    return on;
  }
}

export const alertsWanted = {
  get: () => read('alerts', false),
  set: (on: boolean) => write('alerts', on),
};

/** Whether the reader has been told that alerts exist. */
export const alertsOffered = {
  get: () => read('alerts-offered', false),
  set: () => write('alerts-offered', true),
};

/** What the button under the globe goes round the world for. */
export const tour = {
  get: () => read('tour', 'news'),
  set: (id: string) => write('tour', id),
};

/** The one-line introduction, shown until the reader has opened a country. */
export const introduced = {
  get: () => read('introduced', false),
  set: () => write('introduced', true),
};

/** Which of the two columns beside the globe are shown, on a screen wide enough for them. */
export interface Sides {
  left: boolean;
  right: boolean;
}

export const sides = {
  get: (): Sides => {
    const was = read<Partial<Sides> | null>('sides', null);
    return { left: was?.left !== false, right: was?.right !== false };
  },
  set: (value: Sides) => write('sides', value),
};

/** The storms are not the globe's own: they lie over it. */
export type Shown = Layer | 'storms';

const LAYERS: Record<Shown, boolean> = { night: true, quakes: true, storms: true, fires: true, names: true, pins: true };

export const layers = {
  get: (): Record<Shown, boolean> => ({ ...LAYERS, ...read<Partial<Record<Shown, boolean>>>('layers', {}) }),
  set: (value: Record<Shown, boolean>) => write('layers', value),
};

/** Whether rain and cloud were on the globe when the reader left. */
export const weatherOn = {
  get: () => read('weather', false),
  set: (on: boolean) => write('weather', on),
};

/** Shorter absences than this are a reload, not a visit. */
const AWAY_MS = 10 * 60_000;

/**
 * When the reader was last here, or null on a first visit or a quick reload.
 * Read once at startup, before this visit starts overwriting it.
 */
export function startVisit(now: () => number): number | null {
  const last = read<number | null>('last-here', null);
  const mark = () => {
    if (document.visibilityState === 'visible') write('last-here', now());
  };
  window.setInterval(mark, 60_000);
  window.addEventListener('pagehide', () => write('last-here', now()));
  return typeof last === 'number' && now() - last > AWAY_MS ? last : null;
}
