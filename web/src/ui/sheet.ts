/**
 * The bottom sheet that holds the panels on a phone.
 *
 * Drag its head, flick it, or tap the grip, to move between three heights: a
 * strip that leaves the globe clear, half the screen, and all of it.
 *
 * While it moves it is laid out once, at the taller of where it is and where it
 * is going, and only slid. Changing its height on every frame would lay out
 * three hundred stories each time.
 */

export type Snap = 'low' | 'half' | 'full';

const SNAPS: readonly Snap[] = ['low', 'half', 'full'];
const SETTLE_MS = 320;
/** Pixels per millisecond that count as a flick rather than a placement. */
const FLICK = 0.45;

export class Sheet {
  private snap: Snap = 'half';
  /** How much of it is showing, in pixels. */
  private shown = 0;
  private settling: number | undefined;

  constructor(
    private readonly app: HTMLElement,
    head: HTMLElement,
  ) {
    let startY = 0;
    let startShown = 0;
    let held = false;
    let pointer = -1;
    let moved = false;
    let trail: Array<{ at: number; y: number }> = [];

    head.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      held = true;
      pointer = e.pointerId;
      moved = false;
      startY = e.clientY;
      trail = [{ at: e.timeStamp, y: e.clientY }];
      // Caught mid-slide, it carries on from where it is.
      startShown = this.catch();
    });
    // On the window, because a quick drag is off the head by its second event.
    window.addEventListener('pointermove', (e) => {
      if (!held || e.pointerId !== pointer) return;
      if (!moved) {
        if (Math.abs(e.clientY - startY) < 5) return;
        moved = true;
        this.lift();
      }
      trail.push({ at: e.timeStamp, y: e.clientY });
      if (trail.length > 8) trail.shift();
      const wanted = startShown - (e.clientY - startY);
      const [low, high] = [this.pixels('low'), this.pixels('full')];
      // Past either end it gives a little, then holds.
      const over = wanted > high ? wanted - high : wanted < low ? wanted - low : 0;
      this.slide(Math.min(high, Math.max(low, wanted)) + Math.sign(over) * Math.min(18, Math.abs(over) * 0.2));
    });
    const end = (e: PointerEvent) => {
      if (!held || e.pointerId !== pointer) return;
      held = false;
      if (!moved) {
        if (this.settling !== undefined) this.set(this.snap);
        if (e.type === 'pointerup' && !(e.target instanceof Element && e.target.closest('[role="tab"]'))) {
          this.set(this.snap === 'half' ? 'full' : 'half');
        }
        return;
      }
      const recent = trail.filter((p) => e.timeStamp - p.at < 100);
      const first = recent[0];
      const speed = first && e.timeStamp > first.at ? (first.y - e.clientY) / (e.timeStamp - first.at) : 0;
      this.set(this.nearest(speed));
    };
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
    // A drag that began on a tab must not also choose it.
    head.addEventListener('click', (e) => {
      if (!moved) return;
      e.stopPropagation();
      e.preventDefault();
      moved = false;
    }, true);
    window.addEventListener('resize', () => this.rest());
    this.shown = this.pixels('half');
    this.rest();
  }

  get position(): Snap {
    return this.snap;
  }

  set(snap: Snap): void {
    this.snap = snap;
    this.app.dataset.sheet = snap;
    const to = this.pixels(snap);
    if (Math.abs(to - this.shown) < 1 || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      this.rest();
      return;
    }
    if (!this.app.hasAttribute('data-sheet-lifted')) this.lift();
    // Two frames: the first lays it out where it is, the second sets it going.
    this.app.getBoundingClientRect();
    this.app.classList.add('is-settling');
    this.slide(to);
    window.clearTimeout(this.settling);
    this.settling = window.setTimeout(() => this.rest(), SETTLE_MS + 30);
  }

  private pixels(snap: Snap): number {
    const h = window.innerHeight;
    return snap === 'low' ? 132 : snap === 'half' ? Math.round(h * 0.48) : h - 64;
  }

  private nearest(speed: number): Snap {
    const by = SNAPS.map((s) => this.pixels(s));
    if (Math.abs(speed) > FLICK) {
      const next = speed > 0 ? by.findIndex((p) => p > this.shown + 1) : by.filter((p) => p < this.shown - 1).length - 1;
      return SNAPS[next] ?? (speed > 0 ? 'full' : 'low');
    }
    return SNAPS[by.reduce((best, p, i) => (Math.abs(p - this.shown) < Math.abs(by[best]! - this.shown) ? i : best), 0)]!;
  }

  /** Lays it out at full height, slid down to show only what it did before. */
  private lift(): void {
    this.app.setAttribute('data-sheet-lifted', '');
    this.app.style.setProperty('--sheet-h', `${this.pixels('full')}px`);
    this.slide(this.shown);
  }

  private slide(shown: number): void {
    this.shown = shown;
    this.app.style.setProperty('--sheet-y', `${this.pixels('full') - shown}px`);
  }

  /** Stops a slide where it is, and says where that is. */
  private catch(): number {
    if (this.settling === undefined) return this.shown;
    window.clearTimeout(this.settling);
    const head = this.app.querySelector('.sheet-head')!.getBoundingClientRect();
    this.app.classList.remove('is-settling');
    this.slide(window.innerHeight - head.top);
    return this.shown;
  }

  /** Laid out at exactly the height it came to rest at. */
  private rest(): void {
    window.clearTimeout(this.settling);
    this.settling = undefined;
    this.shown = this.pixels(this.snap);
    this.app.classList.remove('is-settling');
    this.app.removeAttribute('data-sheet-lifted');
    this.app.style.setProperty('--sheet-h', `${this.shown}px`);
    this.app.style.setProperty('--sheet-y', '0px');
  }
}
