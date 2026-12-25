/**
 * How finely to draw while things move, on this computer.
 *
 * Everything is always drawn at the screen's own sharpness once it stands
 * still. While it moves, a computer that cannot keep up gets fewer pixels to
 * fill, because a globe that trails the hand is worse than one that is soft for
 * as long as it turns. One that keeps up never sees any of this.
 */

/** Of the pixels along each side. */
const SHARES = [1, 0.75, 0.55, 0.4];
/** Milliseconds from one frame to the next. Over the first the hand notices, under the second there is room to spare. */
const SLOW = 29;
const FAST = 19;
/** What it should come to after fewer pixels. */
const AIM = 18;
/** Slower than this even so, and the globe does not turn by itself. */
const STRUGGLING = 45;
/** Frames judged together. The middle one counts, so a hiccup does not. */
const WINDOW = 9;
/** Milliseconds of slow frames before the idle turn is given up: a page is always busy at first. */
const PATIENCE = 1500;
/** Longer than this is a page that was out of sight. */
const AWAY = 2500;

export class Pace {
  private level = 0;
  private gaps: number[] = [];
  /** What the last step down was meant to help, until it is known whether it did. */
  private trying: { level: number; ms: number } | null = null;
  private stuck = false;
  private good = 0;
  private climbs = 0;
  /** Even so few pixels are too many for it to be always moving. */
  private struggling = false;
  private idled = 0;

  get share(): number {
    return SHARES[this.level]!;
  }

  /** Whether it has power to spare, for a globe that turns by itself as sharp as when it stands still. */
  get easy(): boolean {
    return !this.level && !this.struggling;
  }

  /** There is something else to draw, so what was learned may no longer hold. */
  reset(): void {
    this.gaps = [];
    this.trying = null;
    this.stuck = this.struggling = false;
    this.good = this.climbs = this.idled = 0;
  }

  /** The time a frame took, while one follows another. `idle` when it was only the globe turning by itself. */
  sample(ms: number, idle = false): void {
    if (ms > AWAY) return;
    this.gaps.push(ms);
    if (this.gaps.length < WINDOW) return;
    const typical = this.gaps.sort((a, b) => a - b)[WINDOW >> 1]!;
    this.gaps = [];
    if (idle) {
      this.idled = typical > SLOW ? this.idled + typical * WINDOW : 0;
      if (this.idled < PATIENCE) return;
      this.idled = 0;
    }
    const { trying } = this;
    this.trying = null;
    if (trying && typical > trying.ms * 0.85) {
      // It is not the pixels: a battery saver, say, or something else is slow.
      this.level = trying.level;
      this.stuck = true;
    }
    if (typical <= SLOW) {
      this.struggling = false;
      this.good = typical < FAST ? this.good + 1 : 0;
      // Now and then it was only busy for a while.
      if (this.level && this.good >= 14 && this.climbs < 2) {
        this.climbs += 1;
        this.good = 0;
        this.level -= 1;
      }
      return;
    }
    this.good = 0;
    const last = SHARES.length - 1;
    if (!this.stuck && this.level < last) {
      this.trying = { level: this.level, ms: typical };
      const enough = SHARES.findIndex((s) => typical * (s / this.share) ** 2 <= AIM);
      this.level = Math.max(this.level + 1, enough < 0 ? last : enough);
    } else this.struggling = typical > STRUGGLING;
  }
}
