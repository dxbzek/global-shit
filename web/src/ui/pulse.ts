import type { PulseSlice } from '../api';
import { el } from './dom';

/**
 * The last day of reporting, a bar for each half hour.
 *
 * It answers "is a lot happening right now?" without anybody reading a number,
 * and being the only chart in the app it carries no legend: one series, named
 * by its caption, with the exact value of any bar on hover or by arrow key.
 */

const clock = (iso: string): string =>
  new Date(iso).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });

export class PulseStrip {
  readonly root: HTMLElement;
  private readonly bars: HTMLElement;
  private readonly readout: HTMLElement;
  private readonly axis: HTMLElement;
  private slices: PulseSlice[] = [];
  private cursor = -1;

  constructor() {
    this.bars = el('div', { class: 'pulse-bars', role: 'img', tabindex: '0' });
    this.readout = el('span', { class: 'pulse-readout num' });
    this.axis = el('div', { class: 'pulse-axis num', 'aria-hidden': 'true' });
    this.root = el('figure', { class: 'pulse' }, [
      el('figcaption', { class: 'pulse-caption' }, [
        el('span', { text: 'Reports published, last 24 hours' }),
        this.readout,
      ]),
      this.bars,
      this.axis,
    ]);

    // The whole column of a bar is its hit area, however short the bar.
    this.bars.addEventListener('pointermove', (e) => {
      const box = this.bars.getBoundingClientRect();
      this.point(Math.floor(((e.clientX - box.left) / box.width) * this.slices.length));
    });
    this.bars.addEventListener('pointerleave', () => this.point(-1));
    this.bars.addEventListener('blur', () => this.point(-1));
    this.bars.addEventListener('keydown', (e) => {
      const step = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
      if (!step) return;
      e.preventDefault();
      e.stopPropagation();
      const from = this.cursor < 0 ? this.slices.length - (step < 0 ? 0 : 1) : this.cursor;
      this.point(Math.min(this.slices.length - 1, Math.max(0, from + step)));
    });
  }

  update(slices: PulseSlice[]): void {
    if (!slices.length || JSON.stringify(slices) === JSON.stringify(this.slices)) return;
    this.slices = slices;
    const most = Math.max(1, ...slices.map((s) => s.reports));
    const total = slices.reduce((n, s) => n + s.reports, 0);
    while (this.bars.childElementCount < slices.length) this.bars.append(el('i'));
    slices.forEach((s, i) => {
      const bar = this.bars.children[i] as HTMLElement;
      bar.style.setProperty('--h', String(s.reports / most));
      bar.toggleAttribute('data-empty', s.reports === 0);
    });
    const peak = slices.reduce((a, b) => (b.reports > a.reports ? b : a));
    this.bars.setAttribute(
      'aria-label',
      `${total} reports in the last 24 hours, busiest at ${clock(peak.at)} with ${peak.reports} in half an hour. Use the left and right arrow keys to read each bar.`,
    );
    const mark = (i: number) => el('span', { text: clock(slices[i]!.at) });
    this.axis.replaceChildren(mark(0), mark(Math.round(slices.length / 2)), el('span', { text: 'Now' }));
    this.point(this.cursor);
  }

  private point(index: number): void {
    this.bars.children[this.cursor]?.removeAttribute('data-on');
    const slice = this.slices[index];
    this.cursor = slice ? index : -1;
    if (slice) {
      this.bars.children[index]?.setAttribute('data-on', '');
      const end = new Date(Date.parse(slice.at) + 30 * 60_000).toISOString();
      this.readout.textContent = `${clock(slice.at)} to ${clock(end)}: ${slice.reports}`;
    } else {
      this.readout.textContent = `${this.slices.reduce((n, s) => n + s.reports, 0)} in all`;
    }
  }
}
