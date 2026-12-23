import type { Globe } from '../globe';
import type { StoryView } from '../api';
import { button, el } from './dom';

/** Headlines on the globe at once. More than this and they cover each other. */
const MOST = 3;
const SHOW_MS = 9000;

interface Callout {
  at: [number, number];
  node: HTMLElement;
  timer: number;
}

/**
 * Marks news on the globe where it happened, as it happens.
 *
 * A ring spreads from the country and the headline stands beside it for a few
 * seconds. These are ordinary page elements placed over the canvas, so the
 * type is crisp and they can be clicked, and they are repositioned only when
 * the globe actually redraws.
 */
export class Arrivals {
  private readonly shown = new Map<string, Callout>();

  constructor(
    private readonly root: HTMLElement,
    private readonly globe: Globe,
    private readonly open: (iso2: string) => void,
  ) {
    globe.onFrame(() => this.place());
  }

  announce(story: StoryView, iso2: string, centroid: [number, number], countryName: string): void {
    // A country speaks once at a time; its newest story replaces the last.
    this.remove(iso2);
    while (this.shown.size >= MOST) this.remove(this.shown.keys().next().value!);

    const node = el('div', { class: 'arrival' }, [
      el('span', { class: 'ripple', 'aria-hidden': 'true' }),
      button({ class: 'arrival-card', tabindex: '-1' }, [
        el('span', { class: 'arrival-place', text: countryName }),
        el('span', { class: 'arrival-title', text: story.title }),
        el('span', { class: 'arrival-outlet', text: story.outlet.name }),
      ], () => this.open(iso2)),
    ]);
    this.root.append(node);
    this.shown.set(iso2, { at: centroid, node, timer: window.setTimeout(() => this.remove(iso2), SHOW_MS) });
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

  private place(): void {
    if (!this.shown.size) return;
    const { clientWidth, clientHeight } = this.root;
    for (const { at, node } of this.shown.values()) {
      const p = this.globe.project(at);
      const visible = p !== null && p.x > 0 && p.y > 0 && p.x < clientWidth && p.y < clientHeight;
      node.style.visibility = visible ? 'visible' : 'hidden';
      if (!visible) continue;
      node.style.transform = `translate(${Math.round(p.x)}px, ${Math.round(p.y)}px)`;
      // The headline goes on whichever side has room for it.
      node.toggleAttribute('data-left', p.x > clientWidth * 0.55);
      node.toggleAttribute('data-up', p.y > clientHeight * 0.7);
    }
  }
}
