import { el } from './dom';

/** Shown once the reader is this close, in metres up. Further off, no one distance is true of the whole view. */
const BELOW = 3e6;
/** The bar is as long as fits in this many pixels, at a round number. */
const LONGEST = 110;

const coordinate = (degrees: number, places: number, [up, down]: [string, string]): string =>
  `${Math.abs(degrees).toFixed(places)}° ${degrees < 0 ? down : up}`;

/** How long the bar is and what it says, for so much ground to a pixel. */
export function bar(metresPerPixel: number): { pixels: number; label: string } {
  const most = metresPerPixel * LONGEST;
  const ten = 10 ** Math.floor(Math.log10(most));
  const metres = [5, 2, 1].map((n) => n * ten).find((n) => n <= most) ?? ten;
  return { pixels: metres / metresPerPixel, label: metres >= 1000 ? `${metres / 1000} km` : `${metres} m` };
}

/** A scale, and the place in the middle of the view. */
export class Scale {
  private readonly length = el('span', { class: 'scale-bar' });
  private readonly says = el('span', { class: 'num' });
  private readonly where = el('span', { class: 'scale-where num' });
  readonly root = el('div', { class: 'scale', 'aria-hidden': 'true', hidden: true }, [
    el('span', { class: 'scale-row' }, [this.length, this.says]),
    this.where,
  ]);

  show({ lon, lat, height, metresPerPixel }: { lon: number; lat: number; height: number; metresPerPixel: number }): void {
    this.root.hidden = height > BELOW;
    if (this.root.hidden) return;
    const { pixels, label } = bar(metresPerPixel);
    this.length.style.width = `${pixels.toFixed(1)}px`;
    this.says.textContent = label;
    // As many places as the middle of the view can be told by.
    const places = Math.min(5, Math.max(1, Math.round(Math.log10(111_000 / metresPerPixel) - 0.6)));
    this.where.textContent = `${coordinate(lat, places, ['N', 'S'])}  ${coordinate(lon, places, ['E', 'W'])}`;
  }
}
