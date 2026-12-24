import { listName } from '../names';
import type { AppMeta, CountryRow } from '../api';
import { tour } from '../prefs';
import { button, el } from './dom';

/** What counts as trouble, gravest first. */
const TROUBLE = ['war', 'conflict', 'tension'];
/** The rest have too little of it to be worth a stop. */
const MOST = 40;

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

const most = (countries: Iterable<CountryRow>, of: (c: CountryRow) => number): CountryRow[] =>
  [...countries]
    .filter((c) => of(c) > 0)
    .sort((a, b) => of(b) - of(a) || listName(a).localeCompare(listName(b)))
    .slice(0, MOST);

/** Something to go round the world for. */
interface Subject {
  id: string;
  label: string;
  /** Topics a country's page opens on. None means all of its news. */
  topics: string[];
  stops: (countries: Iterable<CountryRow>) => CountryRow[];
}

/**
 * Goes round the world, one country after another, for whatever the reader
 * picks: the most news, good news, wars, any topic. It stands on the map, says
 * which country the globe is showing, and turns to the next.
 */
export class Rounds {
  readonly root: HTMLElement;
  private readonly here: HTMLButtonElement;
  private readonly menu: HTMLElement;
  private readonly subjects: Subject[];
  private subject: Subject;
  private countries: CountryRow[] = [];
  private stops: CountryRow[] = [];
  private current: string | null = null;

  constructor(categories: AppMeta['categories'], private readonly go: (iso2: string, topics: string[]) => void) {
    const topic = ({ id, label }: AppMeta['categories'][number]): Subject => ({
      id, label, topics: [id], stops: (all) => most(all, (c) => c.topics[id] ?? 0),
    });
    const good = categories.filter((c) => c.id === 'good');
    this.subjects = [
      { id: 'news', label: 'Most news', topics: [], stops: (all) => most(all, (c) => c.newsCount24h) },
      ...good.map(topic),
      { id: 'war', label: 'Wars and conflicts', topics: [], stops: inTrouble },
      ...categories.filter((c) => c.id !== 'good' && c.id !== 'war').map(topic),
    ];
    this.subject = this.subjects.find((s) => s.id === tour.get()) ?? this.subjects[0]!;

    const step = (by: 1 | -1, name: string, key: string, path: string) =>
      button({ class: 'rounds-step', 'aria-label': `${name} country`, title: `${name} country (${key})` }, [icon(path)], () => this.step(by));
    this.here = button({ class: 'rounds-here', 'aria-haspopup': 'true', 'aria-expanded': 'false', title: 'Choose what to go round the world for' }, [], () =>
      this.show(this.menu.hidden),
    );
    this.menu = el('div', { class: 'menu rounds-menu', role: 'group', 'aria-label': 'Go round the world for', hidden: 'hidden' });
    this.root = el('div', { class: 'rounds', role: 'group', 'aria-label': 'Go from country to country', hidden: 'hidden' }, [
      step(-1, 'Previous', 'p', 'M9.8 3.5 5.3 8l4.5 4.5'),
      this.here,
      step(1, 'Next', 'n', 'M6.2 3.5 10.7 8l-4.5 4.5'),
      this.menu,
    ]);

    document.addEventListener('pointerdown', (e) => {
      if (!this.root.contains(e.target as Node)) this.show(false);
    });
    this.menu.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      this.show(false);
      this.here.focus();
    });
  }

  private show(on: boolean): void {
    this.menu.hidden = !on;
    this.here.setAttribute('aria-expanded', String(on));
    if (!on) return;
    this.menu.replaceChildren(
      ...this.subjects.map((s) => {
        const n = s.stops(this.countries).length;
        return button(
          { 'data-key': `tour-${s.id}`, 'aria-pressed': String(s === this.subject), disabled: n ? null : 'disabled', 'aria-label': `${s.label}, ${n} ${n === 1 ? 'country' : 'countries'}` },
          [el('span', { text: s.label }), el('span', { class: 'num', text: String(n) })],
          () => this.choose(s),
        );
      }),
    );
    // It opens upwards, and a phone has little map above it.
    this.menu.style.maxHeight = `${this.root.offsetTop - 16}px`;
  }

  private choose(subject: Subject): void {
    this.subject = subject;
    tour.set(subject.id);
    this.show(false);
    this.stops = subject.stops(this.countries);
    this.here.focus({ preventScroll: true });
    if (this.stops[0]) this.go(this.stops[0].iso2, subject.topics);
    this.draw();
  }

  private at(): number {
    return this.stops.findIndex((c) => c.iso2 === this.current);
  }

  step(by: 1 | -1): void {
    const n = this.stops.length;
    if (!n) return;
    const at = this.at();
    // From anywhere else, forwards starts at the first and back at the last.
    this.go(this.stops[at < 0 ? (by > 0 ? 0 : n - 1) : (at + by + n) % n]!.iso2, this.subject.topics);
  }

  render(countries: CountryRow[], current: string | null): void {
    // News keeps arriving and would reorder them. Someone on the way round
    // keeps the order they set out in, or they would be sent somewhere twice.
    const order = new Map(this.stops.some((c) => c.iso2 === current) ? this.stops.map((c, i) => [c.iso2, i]) : []);
    this.countries = countries;
    this.current = current;
    const place = (c: CountryRow) => order.get(c.iso2) ?? order.size;
    this.stops = this.subject.stops(countries).sort((a, b) => place(a) - place(b));
    this.draw();
  }

  private draw(): void {
    // Kept in reach when a filter leaves nowhere to go, as another choice may.
    this.root.hidden = this.countries.length === 0;
    const at = this.at();
    const stop = this.stops[at];
    const war = this.subject.id === 'war';
    const total = this.stops.length;
    this.here.dataset.status = war ? ((stop ?? this.stops[0])?.status ?? 'unknown') : 'none';
    this.here.replaceChildren(
      ...(war ? [el('span', { class: 'dot' })] : []),
      ...(stop
        ? [
            el('strong', { text: listName(stop) }),
            el('span', { class: 'rounds-subject', text: war ? stop.statusLabel : this.subject.label }),
            el('span', { class: 'count num', text: `${at + 1} of ${total}` }),
          ]
        : [el('strong', { text: this.subject.label }), el('span', { class: 'count num', text: `${total} ${total === 1 ? 'country' : 'countries'}` })]),
      icon('M4.5 9.8 8 6.3l3.5 3.5'),
    );
  }
}

function icon(path: string): SVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('aria-hidden', 'true');
  const line = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  line.setAttribute('d', path);
  svg.append(line);
  return svg;
}
