import type { Storm } from '../../../shared/weather';
import { now } from '../clock';
import type { Globe } from '../globe';
import { stormAt, type StormThen } from '../storm-track';
import { ago, ahead, button, el, icon, STORM_SIGN } from './dom';

const COMPASS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
const compass = (degrees: number): string => COMPASS[Math.round(degrees / 45) % 8]!;

/** Tropical storms by name, each with the line it has come along. */
export class Storms {
  private readonly root = el('div', { class: 'storms' });
  private readonly lines = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  private readonly shown = new Map<string, { storm: Storm; at: StormThen; node: HTMLElement; line: SVGPathElement; card: HTMLElement }>();
  private open: string | null = null;
  /** Those there are now. */
  private live: Storm[] = [];
  /** With the weather on, those there were at the time it shows. */
  private then: { storms: Storm[]; time: number } | null = null;

  constructor(private readonly globe: Globe, map: HTMLElement) {
    this.lines.setAttribute('aria-hidden', 'true');
    this.root.append(this.lines);
    // Under everything else that lies over the map.
    map.querySelector('#arrivals')!.before(this.root);
    globe.onFrame(() => this.place());
    document.addEventListener('pointerdown', (e) => {
      if (this.open && !this.root.contains(e.target as Node)) this.toggle(null);
    });
  }

  set(live: Storm[]): void {
    this.live = live;
    this.show();
  }

  at(then: { storms: Storm[]; time: number } | null): void {
    this.then = then;
    this.show();
  }

  /** Whether the reader wants them at all. */
  setVisible(on: boolean): void {
    this.root.hidden = !on;
    if (!on) this.toggle(null);
    this.place();
  }

  private show(): void {
    const { storms, time } = this.then ?? { storms: this.live, time: now() };
    const seen = new Set<string>();
    for (const storm of storms) {
      const at = stormAt(storm, time);
      if (!at) continue;
      seen.add(storm.id);
      const there = this.shown.get(storm.id) ?? this.add(storm);
      const changed = there.at.at !== at.at || there.storm !== storm;
      there.storm = storm;
      there.at = at;
      if (changed) this.describe(storm.id);
    }
    for (const [id, { node, line }] of this.shown) {
      if (seen.has(id)) continue;
      node.remove();
      line.remove();
      this.shown.delete(id);
      if (this.open === id) this.open = null;
    }
    this.place();
  }

  private add(storm: Storm) {
    const card = el('div', { class: 'storm-card menu', hidden: 'hidden' });
    const node = el('div', { class: 'storm' }, [
      button({ class: 'storm-name', 'aria-expanded': 'false', 'aria-label': `${storm.kind} ${storm.name}` }, [
        icon(STORM_SIGN),
        el('span', { text: storm.name }),
      ], () => this.toggle(this.open === storm.id ? null : storm.id)),
      card,
    ]);
    node.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || !this.open) return;
      e.stopPropagation();
      this.toggle(null);
    });
    const line = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    this.lines.append(line);
    this.root.append(node);
    const entry = { storm, at: storm.track[0]! as StormThen, node, line, card };
    this.shown.set(storm.id, entry);
    this.describe(storm.id);
    return entry;
  }

  private toggle(id: string | null): void {
    this.open = id;
    for (const [key, { node, card }] of this.shown) {
      card.hidden = key !== id;
      node.toggleAttribute('data-open', key === id);
      node.querySelector('button')!.setAttribute('aria-expanded', String(key === id));
    }
  }

  private describe(id: string): void {
    const { storm, at, card } = this.shown.get(id)!;
    const name = el('strong', { text: `${storm.kind} ${storm.name}` });
    if (at.ahead && at.at > now() + 1_800_000) {
      card.replaceChildren(
        name,
        el('span', { text: `Forecast to be here ${ahead(at.at)}` }),
        el('span', { class: 'detail', text: 'How strong it will be then is not shown. The line is where it has been and where the forecast has it go. For a warning, go by your weather service.' }),
      );
      return;
    }
    card.replaceChildren(
      name,
      el('span', { text: `Winds of ${at.wind} km/h${at.pressure ? `, pressure ${at.pressure} hPa` : ''}` }),
      el('span', { text: at.speed ? `Moving ${compass(at.heading)} at ${at.speed} km/h` : 'Hardly moving' }),
      el('span', { class: 'detail', text: `Reported ${ago(at.ahead ? storm.track.at(-1)!.at : at.at)}. The line is where it has been in the last day.` }),
    );
  }

  private place(): void {
    if (!this.shown.size || this.root.hidden) return;
    const { clientWidth: w, clientHeight: h } = this.root;
    for (const { storm, at, node, line } of this.shown.values()) {
      const p = this.globe.project([at.lon, at.lat]);
      const visible = p !== null && p.x > 0 && p.y > 0 && p.x < w && p.y < h;
      node.style.visibility = visible ? 'visible' : 'hidden';
      let path = '';
      if (visible) {
        node.style.transform = `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px)`;
        node.toggleAttribute('data-left', p.x > w - 250);
        node.toggleAttribute('data-up', p.y > h - 300);
        const been = [...storm.track, ...(at.ahead ? storm.ahead! : [])].filter((t) => t.at < at.at || t === at).map((t) => this.globe.project([t.lon, t.lat]));
        path = [...been, p].flatMap((q) => (q ? [`${q.x.toFixed(1)} ${q.y.toFixed(1)}`] : [])).join('L');
      }
      line.setAttribute('d', path && `M${path}`);
    }
  }
}
