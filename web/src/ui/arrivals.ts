import type { AnyGlobe } from '../no-globe';
import type { StoryView } from '../api';
import { button, el } from './dom';

/** Headlines on the globe at once. More than this and they cover each other. */
const MOST = 3;
const SHOW_MS = 9000;
/** Between a place and its headline. */
const GAP = 20;
/** The same for one straight beside it. Less, so that both fit half a phone's width. */
const BESIDE = 14;
/** Kept clear at the edge of the map by a headline that is moved to fit. */
const EDGE = 8;

/** Where a story is told: in its city if it has one, or else in its country. */
export interface Scene {
  iso2: string;
  at: [number, number];
  name: string;
  /** Where its headline leads. */
  open: () => void;
}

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
 * A ring spreads from the place and, unless another small story is being
 * told, the headline stands beside it for a few seconds. These are ordinary
 * page elements placed over the canvas, so the type is crisp and they can be
 * clicked, and they are repositioned only when the globe actually redraws.
 */
export class Arrivals {
  private readonly shown = new Map<string, Callout>();
  /** Where those are, measured when a headline arrives. */
  private barred: Array<[number, number, number, number]> = [];

  constructor(
    private readonly root: HTMLElement,
    private readonly globe: AnyGlobe,
    /** What lies over the map and must not have a headline under it. */
    private readonly over: HTMLElement[],
  ) {
    globe.onFrame(() => this.place());
  }

  /** Whether a headline is out, rather than only rings. */
  get telling(): boolean {
    return [...this.shown.values()].some((c) => !c.quiet);
  }

  /** Whether the headline from there can be read, and not only its ring seen. */
  legible(iso2: string): boolean {
    const node = this.shown.get(iso2)?.node;
    return node !== undefined && node.style.visibility === 'visible' && !node.hasAttribute('data-ring-only');
  }

  announce(story: StoryView, { iso2, at, name, open }: Scene, quiet: boolean): void {
    // A ring never takes the place of a headline: when news comes in a rush,
    // each would be gone before anyone had read it.
    if (quiet && this.shown.get(iso2)?.quiet === false) return;
    // A country speaks once at a time; its newest story replaces the last.
    this.remove(iso2);
    while (this.shown.size >= MOST) {
      const ring = [...this.shown].find(([, c]) => c.quiet)?.[0];
      if (quiet && !ring) return;
      this.remove(ring ?? this.shown.keys().next().value!);
    }

    const node = el('div', { class: 'arrival' }, [
      el('span', { class: 'ripple', 'aria-hidden': 'true' }),
      button({ class: 'arrival-card', tabindex: '-1' }, [
        el('span', { class: 'arrival-place', text: name }),
        el('span', { class: 'arrival-title', text: story.title }),
        el('span', { class: 'arrival-outlet', text: `${story.outlet.name}${story.original ? ', translated' : ''}` }),
      ], open),
    ]);
    // Out of sight until it has its place, or it is seen in the corner first.
    node.style.visibility = 'hidden';
    this.root.append(node);
    const card = node.querySelector<HTMLElement>('.arrival-card')!;
    this.shown.set(iso2, { at, node, quiet, size: [card.offsetWidth, card.offsetHeight], timer: window.setTimeout(() => this.remove(iso2), SHOW_MS) });
    const map = this.root.getBoundingClientRect();
    this.barred = this.over
      .map((n) => n.getBoundingClientRect())
      .filter((r) => r.width > 0 && r.height > 0)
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
   * Puts each headline by its place wherever there is room, newest first:
   * at a corner of it, else straight above or below, else beside it. One that
   * would run off the map or touch a newer one is left out, and its place
   * keeps only the ring.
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
      const within = (v: number, room: number) => Math.max(EDGE, Math.min(room - EDGE, Math.round(v)));
      const [right, left, below, above] = [x + GAP, x - GAP - cw, y + GAP, y - GAP - ch];
      const middle = within(x - cw / 2, w - cw);
      const spots: Array<[number, number]> = [[right, below], [left, below], [right, above], [left, above], [middle, below], [middle, above]];
      for (const top of [within(y - ch / 2, h - ch), EDGE]) spots.push([x + BESIDE, top], [x - BESIDE - cw, top]);
      const spot = quiet ? undefined : spots.find(([x0, y0]) => {
        const inside = x0 >= 0 && y0 >= 0 && x0 + cw <= w && y0 + ch <= h;
        return inside && !taken.some(([a, b, c, d]) => x0 < c && x0 + cw > a && y0 < d && y0 + ch > b);
      });
      if (spot) {
        taken.push([spot[0], spot[1], spot[0] + cw, spot[1] + ch]);
        node.style.setProperty('--along', `${spot[0] - x}px`);
        node.style.setProperty('--down', `${spot[1] - y}px`);
      }
      node.toggleAttribute('data-ring-only', !spot);
    }
  }
}
