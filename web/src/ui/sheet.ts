/**
 * The bottom sheet that holds the panels on a phone.
 *
 * Drag its handle, or tap it, to move between three heights: a strip that
 * leaves the globe clear, half the screen, and all of it. The height lives in
 * one CSS variable that both the sheet and the globe above it are laid out by.
 */

export type Snap = 'low' | 'half' | 'full';

export class Sheet {
  private snap: Snap = 'half';

  constructor(
    private readonly app: HTMLElement,
    handle: HTMLElement,
  ) {
    let startY = 0;
    let startH = 0;
    let height = 0;
    let moved = false;
    let dragging = false;

    handle.addEventListener('pointerdown', (e) => {
      if (e.target instanceof Element && e.target.closest('[role="tab"]')) return;
      dragging = true;
      moved = false;
      startY = e.clientY;
      startH = height = this.pixels(this.snap);
      app.classList.add('is-dragging');
      handle.setPointerCapture(e.pointerId);
    });
    handle.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      if (Math.abs(e.clientY - startY) > 4) moved = true;
      height = Math.min(this.pixels('full'), Math.max(this.pixels('low'), startH - (e.clientY - startY)));
      app.style.setProperty('--sheet-h', `${height}px`);
    });
    const end = () => {
      if (!dragging) return;
      dragging = false;
      app.classList.remove('is-dragging');
      if (!moved) {
        this.set(this.snap === 'full' ? 'half' : this.snap === 'half' ? 'full' : 'half');
        return;
      }
      const nearest = (['low', 'half', 'full'] as const).reduce((a, b) =>
        Math.abs(this.pixels(b) - height) < Math.abs(this.pixels(a) - height) ? b : a,
      );
      this.set(nearest);
    };
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
    window.addEventListener('resize', () => this.set(this.snap));
    this.set('half');
  }

  private pixels(snap: Snap): number {
    const h = window.innerHeight;
    return snap === 'low' ? 132 : snap === 'half' ? Math.round(h * 0.54) : h - 64;
  }

  get position(): Snap {
    return this.snap;
  }

  set(snap: Snap): void {
    this.snap = snap;
    this.app.dataset.sheet = snap;
    this.app.style.setProperty('--sheet-h', `${this.pixels(snap)}px`);
  }
}
