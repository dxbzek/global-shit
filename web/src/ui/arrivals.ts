import type { Globe } from '../globe';
import type { StoryView } from '../api';
import { button, el } from './dom';

/** Headlines on the globe at once. More than this and they cover each other. */
const MOST = 3;
const SHOW_MS = 9000;
/** Between a country's centre and its headline. Matches the stylesheet. */
const GAP = 20;

interface Callout {
  at: [number, number];
  node: HTMLElement;
  /** Only the ring: worth a glance, not worth covering the map for. */
  quiet: boolean;
  /** Measured once: it does not change, and reading it every frame is slow. */
  size: [number, number];
  timer: number;
}

/**
 * Marks news on the globe where it happened, as it happens.
 *
 * A ring spreads from the country and, if the news is large, the headline
 * stands beside it for a few seconds. These are ordinary page elements placed over the canvas, so the
 * type is crisp and they can be clicked, and they are repositioned only when
 * the globe actually redraws.
 */
export class Arrivals {
  private readonly shown = new Map<string, Callout>();
  /** Where those are, measured when a headline arrives. */
  private barred: Array<[number, number, number, number]> = [];

  constructor(
    private readonly root: HTMLElement,
    private readonly globe: Globe,
    private readonly open: (iso2: string) => void,
    /** What lies over the map and must not have a headline under it. */
    private readonly over: HTMLElement[],
  ) {
    globe.onFrame(() => this.place());
  }

  announce(story: StoryView, iso2: string, centroid: [number, number], countryName: string, quiet: boolean): void {
    // A country speaks once at a time; its newest story replaces the last.
    this.remove(iso2);
    while (this.shown.size >= MOST) this.remove(this.shown.keys().next().value!);

    const node = el('div', { class: 'arrival' }, [
      el('span', { class: 'ripple', 'aria-hidden': 'true' }),
      button({ class: 'arrival-card', tabindex: '-1' }, [
        el('span', { class: 'arrival-place', text: countryName }),
        el('span', { class: 'arrival-title', text: story.title }),
        el('span', { class: 'arrival-outlet', text: `${story.outlet.name}${story.original ? ', translated' : ''}` }),
      ], () => this.open(iso2)),
    ]);
    this.root.append(node);
    const card = node.querySelector<HTMLElement>('.arrival-card')!;
    this.shown.set(iso2, { at: centroid, node, quiet, size: [card.offsetWidth, card.offsetHeight], timer: window.setTimeout(() => this.remove(iso2), SHOW_MS) });
    const map = this.root.getBoundingClientRect();
    this.barred = this.over
      .map((n) => n.getBoundingClientRect())
      .filter((r) => r.width > 0)
      .map((r) => [r.left - map.left, r.top - map.top, r.right - map.left, r.bottom - map.top]);
    this.place();
    this.globe.render();
  }

  private remove(iso2: string): void {
    const callout = this.shown.get(iso2);
    if (!callout) return;
    window.clearTimeout(callout.timer);
    this.shown.delete(iso2);
    callout.node.classList.add('is-leaving');
    window.setTimeout(() => callout.node.remove(), 250);
  }

  /**
   * Puts each headline on whichever side of its country has room, newest
   * first. One that would run off the map or touch a newer one is left out,
   * and its country keeps only the ring.
   */
  private place(): void {
    if (!this.shown.size) return;
    const { clientWidth: w, clientHeight: h } = this.root;
    const taken = [...this.barred];
    for (const { at, node, size, quiet } of [...this.shown.values()].reverse()) {
      const p = this.globe.project(at);
      const visible = p !== null && p.x > 0 && p.y > 0 && p.x < w && p.y < h;
      node.style.visibility = visible ? 'visible' : 'hidden';
      if (!visible) continue;
      const x = Math.round(p.x);
      const y = Math.round(p.y);
      node.style.transform = `translate(${x}px, ${y}px)`;

      const [cw, ch] = size;
      const sides = [[false, false], [true, false], [false, true], [true, true]] as const;
      const side = quiet ? undefined : sides.find(([left, up]) => {
        const x0 = left ? x - GAP - cw : x + GAP;
        const y0 = up ? y - GAP - ch : y + GAP;
        const inside = x0 >= 0 && y0 >= 0 && x0 + cw <= w && y0 + ch <= h;
        if (!inside || taken.some(([a, b, c, d]) => x0 < c && x0 + cw > a && y0 < d && y0 + ch > b)) return false;
        taken.push([x0, y0, x0 + cw, y0 + ch]);
        return true;
      });
      node.toggleAttribute('data-left', side?.[0] ?? false);
      node.toggleAttribute('data-up', side?.[1] ?? false);
      node.toggleAttribute('data-ring-only', !side);
    }
  }
}
