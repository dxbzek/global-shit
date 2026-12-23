import { listName } from '../names';
import type { CountryRow } from '../api';
import { button, el } from './dom';

/** What counts as trouble, gravest first. */
const TROUBLE = ['war', 'conflict', 'tension'];

/** The countries marked at war, in conflict or in tension: gravest first, then by how much news. */
export const inTrouble = (countries: Iterable<CountryRow>): CountryRow[] =>
  [...countries]
    .filter((c) => TROUBLE.includes(c.status))
    .sort(
      (a, b) =>
        TROUBLE.indexOf(a.status) - TROUBLE.indexOf(b.status) ||
        b.newsCount24h - a.newsCount24h ||
        listName(a).localeCompare(listName(b)),
    );

/**
 * Goes round the countries in trouble, one after another. It stands on the map,
 * says which one the globe is showing, and turns to the next.
 */
export class Rounds {
  readonly root: HTMLElement;
  private readonly back: HTMLButtonElement;
  private readonly here: HTMLButtonElement;
  private readonly on: HTMLButtonElement;
  private stops: CountryRow[] = [];
  private current: string | null = null;

  constructor(private readonly go: (iso2: string) => void) {
    const arrow = (path: string) => {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('viewBox', '0 0 16 16');
      svg.setAttribute('aria-hidden', 'true');
      const line = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      line.setAttribute('d', path);
      svg.append(line);
      return svg;
    };
    this.back = button({ class: 'rounds-step', 'aria-label': 'Previous country in conflict', title: 'Previous country in conflict (p)' }, [], () => this.step(-1));
    this.back.append(arrow('M9.8 3.5 5.3 8l4.5 4.5'));
    this.here = button({ class: 'rounds-here' }, [], () => {
      const stop = this.stops[this.at()] ?? this.stops[0];
      if (stop) this.go(stop.iso2);
    });
    this.on = button({ class: 'rounds-step', 'aria-label': 'Next country in conflict', title: 'Next country in conflict (n)' }, [], () => this.step(1));
    this.on.append(arrow('M6.2 3.5 10.7 8l-4.5 4.5'));
    this.root = el('div', { class: 'rounds', role: 'group', 'aria-label': 'Countries at war, in conflict or in tension', hidden: 'hidden' }, [this.back, this.here, this.on]);
  }

  private at(): number {
    return this.stops.findIndex((c) => c.iso2 === this.current);
  }

  step(by: 1 | -1): void {
    const n = this.stops.length;
    if (!n) return;
    const at = this.at();
    // From anywhere else, forwards starts at the gravest and back at the last.
    this.go(this.stops[at < 0 ? (by > 0 ? 0 : n - 1) : (at + by + n) % n]!.iso2);
  }

  render(countries: Iterable<CountryRow>, current: string | null): void {
    this.stops = inTrouble(countries);
    this.current = current;
    this.root.hidden = this.stops.length === 0;
    const at = this.at();
    const stop = this.stops[at];
    const total = String(this.stops.length);
    this.here.dataset.status = (stop ?? this.stops[0])?.status ?? 'unknown';
    this.here.replaceChildren(
      el('span', { class: 'dot' }),
      ...(stop
        ? [
            el('strong', { text: listName(stop) }),
            el('span', { class: 'rounds-status', text: stop.statusLabel }),
            el('span', { class: 'count num', text: `${at + 1} of ${total}` }),
          ]
        : [el('strong', { text: 'Wars and conflicts' }), el('span', { class: 'count num', text: total })]),
    );
    this.here.title = stop ? `Show ${stop.name} again` : 'Go through the countries at war, in conflict or in tension, one by one (n)';
  }
}
