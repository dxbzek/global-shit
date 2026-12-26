/**
 * Keeps the page from being closed by the browser twice for the same reason.
 *
 * A phone ends a page that takes more room than it will give, without a word,
 * and opens it again by itself. Ended a second time, the reader gets a black
 * page saying that a problem repeatedly occurred. The page is not told that it
 * was ended, but it can tell: it never got to say that it was leaving. After
 * that it asks less of the phone, and then nothing of the globe, for a day each.
 */

/** 0 is everything, 1 a lighter globe, 2 the news without one. */
export type Less = 0 | 1 | 2;

export interface Held {
  less: Less;
  /** When to ask a step more again. */
  until: number;
}

const DAY = 24 * 60 * 60_000;

/** What to go by on this visit. */
export function takeStock(before: Held | null, ended: boolean, now: number): Held {
  let { less, until } = before ?? { less: 0 as Less, until: 0 };
  if (less > 0 && now >= until) [less, until] = [(less - 1) as Less, now + DAY];
  if (ended) [less, until] = [Math.min(2, less + 1) as Less, now + DAY];
  return { less, until };
}

/** Kept by the tab, so that another one does not look like this one having been ended. */
const DRAWING = 'world-pulse:drawing';
const HELD = 'world-pulse:less';

const quietly = <T>(fn: () => T): T | null => {
  try {
    return fn();
  } catch {
    // Storage is blocked. The page then always asks for everything.
    return null;
  }
};

export class Steady {
  readonly less: Less;
  /** The page was ended last time, just before this. */
  readonly ended: boolean;

  /** `watched` is whether this is a device that ends pages. */
  constructor(private readonly watched: boolean) {
    this.ended = watched && quietly(() => sessionStorage.getItem(DRAWING)) !== null;
    const held = takeStock(
      quietly(() => JSON.parse(localStorage.getItem(HELD) ?? 'null') as Held | null),
      this.ended,
      Date.now(),
    );
    this.less = watched ? held.less : 0;
    if (!watched) return;
    this.hold(held);
    if (this.less === 2) {
      this.mark(false);
      return;
    }
    // Out of sight a page may be ended at any time, and that says nothing about it.
    const mark = () => this.mark(document.visibilityState === 'visible');
    mark();
    document.addEventListener('visibilitychange', mark);
    window.addEventListener('pageshow', mark);
    window.addEventListener('pagehide', () => this.mark(false));
  }

  private mark(drawing: boolean): void {
    quietly(() => (drawing ? sessionStorage.setItem(DRAWING, '1') : sessionStorage.removeItem(DRAWING)));
  }

  private hold(held: Held): void {
    quietly(() => (held.less ? localStorage.setItem(HELD, JSON.stringify(held)) : localStorage.removeItem(HELD)));
  }

  /** The device stopped drawing, and the reader wants to go on: with less, where that may have been why. */
  easier(): void {
    if (this.watched) this.hold({ less: 1, until: Date.now() + DAY });
    window.location.reload();
  }

  /** The reader wants the globe, whole, whatever came of it before. */
  again(): void {
    this.hold({ less: 0, until: 0 });
    window.location.reload();
  }
}
