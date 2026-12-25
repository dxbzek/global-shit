import { listName } from '../names';
import type { AppMeta, CountryRow } from '../api';
import type { Store } from '../state';
import type { Watchlist } from '../prefs';
import { button, el } from './dom';

const RANK: Record<string, number> = { war: 0, conflict: 1, tension: 2, peace: 3, unknown: 4 };

type Cache = Map<string, { node: HTMLElement; key: string }>;
/** One line of a list: what identifies it, what it shows, and how to draw it. */
interface Line {
  id: string;
  key: string;
  draw: () => HTMLElement;
}

/**
 * The Countries panel: the map legend, which doubles as a status filter, and
 * every country as a list. The list is the keyboard and screen-reader
 * equivalent of the globe, so it is never truncated.
 */
export class CountriesView {
  private readonly legend: HTMLElement;
  private readonly sorts: HTMLElement;
  private readonly alerts: HTMLElement;
  private readonly watching: HTMLElement;
  private readonly list: HTMLElement;
  private readonly summary: HTMLElement;
  private readonly rows: Cache = new Map();
  private readonly pinned: Cache = new Map();

  constructor(
    root: HTMLElement,
    private readonly store: Store,
    private readonly meta: AppMeta,
    private readonly watchlist: Watchlist,
    private readonly open: (iso2: string) => void,
    alertsToggle: HTMLElement,
  ) {
    this.summary = el('span', { class: 'pane-count num' });
    this.legend = el('div', { class: 'legend', role: 'group', 'aria-label': 'Country status' });
    this.sorts = el('div', { class: 'chips', role: 'group', 'aria-label': 'Order countries by' });
    this.watching = el('div', { class: 'country-list', role: 'list', 'aria-label': 'Countries you watch' });
    this.alerts = el('section', { class: 'watching', hidden: 'hidden' }, [
      el('div', { class: 'watching-head' }, [el('h3', { class: 'eyebrow', text: 'Watching' }), alertsToggle]),
      this.watching,
    ]);
    this.list = el('div', { class: 'country-list', role: 'list', 'aria-label': 'All countries' });
    root.replaceChildren(
      el('header', { class: 'pane-head' }, [
        el('div', { class: 'pane-title' }, [el('h2', { text: 'Countries' }), this.summary]),
        this.legend,
      ]),
      el('div', { class: 'pane-scroll' }, [this.alerts, el('div', { class: 'list-head' }, [this.sorts]), this.list]),
    );
  }

  render(countries: ReadonlyMap<string, CountryRow>): void {
    const state = this.store.get();
    const all = [...countries.values()];

    const counts = new Map<string, number>();
    for (const c of all) counts.set(c.status, (counts.get(c.status) ?? 0) + 1);
    const focused = document.activeElement instanceof HTMLElement ? document.activeElement.dataset.key : undefined;
    this.legend.replaceChildren(
      // One that no country has is left out: "At peace" cannot be said of any
      // while there is no conflict dataset to say it.
      ...this.meta.statuses.filter((s) => counts.has(s.id) || state.statuses.includes(s.id)).map((s) =>
        button(
          {
            class: 'legend-row',
            'data-status': s.id,
            'data-key': `status-${s.id}`,
            'aria-pressed': String(state.statuses.includes(s.id)),
            title: `Show only countries marked "${s.label}"`,
          },
          [el('span', { class: 'dot' }), el('span', { text: s.label }), el('span', { class: 'count num', text: String(counts.get(s.id) ?? 0) })],
          () => this.store.toggleIn('statuses', s.id),
        ),
      ),
    );
    this.sorts.replaceChildren(
      ...([['news', 'Most news'], ['status', 'Status'], ['name', 'A to Z']] as const).map(([id, label]) =>
        button({ class: 'chip', 'data-key': `csort-${id}`, 'aria-pressed': String(state.countrySort === id) }, [label], () =>
          this.store.set({ countrySort: id }),
        ),
      ),
    );
    if (focused) document.querySelector<HTMLElement>(`[data-key="${CSS.escape(focused)}"]`)?.focus({ preventScroll: true });

    const shown = all
      .filter((c) => !state.statuses.length || state.statuses.includes(c.status))
      .filter((c) => !state.regions.length || (c.continent && state.regions.includes(c.continent)))
      .sort((a, b) => {
        const byName = listName(a).localeCompare(listName(b));
        if (state.countrySort === 'news') return b.newsCount24h - a.newsCount24h || b.localCount24h - a.localCount24h || byName;
        if (state.countrySort === 'status') return (RANK[a.status] ?? 5) - (RANK[b.status] ?? 5) || b.newsCount24h - a.newsCount24h || byName;
        return byName;
      });
    this.summary.textContent = shown.length === all.length ? String(all.length) : `${shown.length} of ${all.length}`;

    // The length of a row's bar is its share of the busiest country's news.
    const most = Math.max(1, ...all.map((c) => c.newsCount24h));
    this.list.style.setProperty('--most', String(most));
    this.watching.style.setProperty('--most', String(most));

    const line = (c: CountryRow): Line => {
      const watched = this.watchlist.has(c.iso2);
      const current = state.country === c.iso2;
      return {
        id: c.iso2,
        key: [c.status, c.newsCount24h, c.localCount24h, c.rising, watched, current].join(),
        draw: () => this.row(c, watched, current),
      };
    };
    // In order of status the list reads as groups, each under its own name.
    const lines = shown.flatMap((c, i): Line[] => {
      if (state.countrySort !== 'status' || c.status === shown[i - 1]?.status) return [line(c)];
      const n = shown.filter((x) => x.status === c.status).length;
      const heading: Line = {
        id: `group-${c.status}`,
        key: String(n),
        draw: () =>
          el('div', { class: 'country-group', role: 'presentation', 'data-status': c.status }, [
            el('span', { class: 'eyebrow', text: c.statusLabel }),
            el('span', { class: 'num', text: String(n) }),
          ]),
      };
      return [heading, line(c)];
    });
    this.fill(this.list, this.rows, lines);
    const watched = all.filter((c) => this.watchlist.has(c.iso2)).sort((a, b) => b.newsCount1h - a.newsCount1h || b.newsCount24h - a.newsCount24h || a.name.localeCompare(b.name));
    this.alerts.hidden = watched.length === 0;
    this.fill(this.watching, this.pinned, watched.map(line));
  }

  /** Rebuilds only the rows that changed and moves only those out of order. */
  private fill(list: HTMLElement, cache: Cache, lines: Line[]): void {
    const keep = new Set<string>();
    let at = list.firstElementChild;
    for (const { id, key, draw } of lines) {
      keep.add(id);
      let entry = cache.get(id);
      if (!entry || entry.key !== key) {
        const node = draw();
        if (entry) {
          const inside = entry.node.contains(document.activeElement) ? (document.activeElement as HTMLElement).className : null;
          if (at === entry.node) at = node;
          entry.node.replaceWith(node);
          if (inside) node.querySelector<HTMLElement>(`.${inside.split(' ')[0]}`)?.focus({ preventScroll: true });
        }
        entry = { node, key };
        cache.set(id, entry);
      }
      if (entry.node === at) at = at.nextElementSibling;
      else list.insertBefore(entry.node, at);
    }
    for (const [id, entry] of cache) {
      if (keep.has(id)) continue;
      entry.node.remove();
      cache.delete(id);
    }
  }

  private row(c: CountryRow, watched: boolean, current: boolean): HTMLElement {
    return el('div', { class: 'country-row', role: 'listitem', 'data-status': c.status, 'data-current': current ? '' : null, style: `--n:${c.newsCount24h}` }, [
      button(
        {
          class: 'country-open',
          title: c.reason,
          'aria-label': [c.name, c.status === 'unknown' ? null : c.statusLabel, storiesToday(c), c.rising ? 'coverage rising' : null].filter(Boolean).join(', '),
          'aria-current': current ? 'true' : null,
        },
        [
          el('span', { class: 'dot' }),
          el('span', { class: 'country-name', text: listName(c), title: listName(c) === c.name ? null : c.name }),
          c.rising
            ? el('span', { class: 'rising', text: 'Rising', title: `${c.newsCount1h} stories in the last hour, well above its usual rate` })
            : null,
          c.newsCount24h || !c.localCount24h
            ? el('span', { class: 'country-count num', text: c.newsCount24h ? String(c.newsCount24h) : '' })
            : el('span', { class: 'country-count is-local num', text: `${c.localCount24h} local` }),
        ],
        () => this.open(c.iso2),
      ),
      starButton(this.watchlist, c.iso2, c.name, watched),
    ]);
  }
}

/** What the papers of a small place tell only its own readers is counted apart. */
export function storiesToday({ newsCount24h: n, localCount24h: local }: CountryRow): string | null {
  const stories = (count: number, kind = '') => `${count} ${kind}${count === 1 ? 'story' : 'stories'} today`;
  if (n) return local ? `${stories(n)}, and ${local} local` : stories(n);
  return local ? stories(local, 'local ') : null;
}

export function starButton(watchlist: Watchlist, iso2: string, name: string, watched: boolean): HTMLButtonElement {
  return button(
    {
      class: 'star',
      'aria-pressed': String(watched),
      'aria-label': watched ? `Stop watching ${name}` : `Watch ${name}`,
      title: watched ? `Stop watching ${name}` : `Watch ${name}: pins it here and marks its news`,
    },
    [el('span', { 'aria-hidden': 'true', text: watched ? '★' : '☆' })],
    () => watchlist.toggle(iso2),
  );
}
