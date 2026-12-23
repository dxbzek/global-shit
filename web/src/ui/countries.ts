import type { AppMeta, CountryRow } from '../api';
import type { Store } from '../state';
import type { Watchlist } from '../prefs';
import { button, el } from './dom';

const RANK: Record<string, number> = { war: 0, conflict: 1, tension: 2, peace: 3, unknown: 4 };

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
  private readonly rows = new Map<string, { node: HTMLElement; key: string }>();
  private readonly pinned = new Map<string, { node: HTMLElement; key: string }>();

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
      ...this.meta.statuses.map((s) =>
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
      ...([['status', 'By status'], ['news', 'Most news'], ['name', 'A to Z']] as const).map(([id, label]) =>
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
        const byName = a.name.localeCompare(b.name);
        if (state.countrySort === 'news') return b.newsCount24h - a.newsCount24h || byName;
        if (state.countrySort === 'status') return (RANK[a.status] ?? 5) - (RANK[b.status] ?? 5) || b.newsCount24h - a.newsCount24h || byName;
        return byName;
      });
    this.summary.textContent = shown.length === all.length ? String(all.length) : `${shown.length} of ${all.length}`;

    this.fill(this.list, this.rows, shown, state.country);
    const watched = all.filter((c) => this.watchlist.has(c.iso2)).sort((a, b) => b.newsCount1h - a.newsCount1h || b.newsCount24h - a.newsCount24h || a.name.localeCompare(b.name));
    this.alerts.hidden = watched.length === 0;
    this.fill(this.watching, this.pinned, watched, state.country);
  }

  /** Rebuilds only the rows that changed and moves only those out of order. */
  private fill(list: HTMLElement, cache: Map<string, { node: HTMLElement; key: string }>, rows: CountryRow[], current: string | null): void {
    const keep = new Set<string>();
    let at = list.firstElementChild;
    for (const c of rows) {
      keep.add(c.iso2);
      const watched = this.watchlist.has(c.iso2);
      const key = [c.status, c.newsCount24h, c.rising, watched, current === c.iso2].join();
      let entry = cache.get(c.iso2);
      if (!entry || entry.key !== key) {
        const node = this.row(c, watched, current === c.iso2);
        if (entry) {
          const inside = entry.node.contains(document.activeElement) ? (document.activeElement as HTMLElement).className : null;
          if (at === entry.node) at = node;
          entry.node.replaceWith(node);
          if (inside) node.querySelector<HTMLElement>(`.${inside.split(' ')[0]}`)?.focus({ preventScroll: true });
        }
        entry = { node, key };
        cache.set(c.iso2, entry);
      }
      if (entry.node === at) at = at.nextElementSibling;
      else list.insertBefore(entry.node, at);
    }
    for (const [iso2, entry] of cache) {
      if (keep.has(iso2)) continue;
      entry.node.remove();
      cache.delete(iso2);
    }
  }

  private row(c: CountryRow, watched: boolean, current: boolean): HTMLElement {
    const news = c.newsCount24h ? `, ${c.newsCount24h} ${c.newsCount24h === 1 ? 'story' : 'stories'} today` : '';
    return el('div', { class: 'country-row', role: 'listitem', 'data-status': c.status, 'data-current': current ? '' : null }, [
      button(
        {
          class: 'country-open',
          title: c.reason ?? c.statusLabel,
          'aria-label': `${c.name}: ${c.statusLabel}${news}${c.rising ? ', coverage rising' : ''}`,
          'aria-current': current ? 'true' : null,
        },
        [
          el('span', { class: 'dot' }),
          el('span', { class: 'country-name', text: c.name }),
          c.rising
            ? el('span', { class: 'rising', text: 'Rising', title: `${c.newsCount1h} stories in the last hour, well above its usual rate` })
            : null,
          el('span', { class: 'country-count num', text: c.newsCount24h ? String(c.newsCount24h) : '' }),
        ],
        () => this.open(c.iso2),
      ),
      starButton(this.watchlist, c.iso2, c.name, watched),
    ]);
  }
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
