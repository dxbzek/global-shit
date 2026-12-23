import type { AppMeta, StoryView } from '../api';
import type { Model } from '../model';
import { DEFAULT_STATE, hasActiveFilters, type AppState, type Store } from '../state';
import { now } from '../clock';
import { button, el, exactTime, skeleton, timeAgo } from './dom';
import { StoryList, type StoryContext } from './story';

/** How long a story that just arrived keeps its "New" tag. */
const NEW_MS = 3 * 60_000;

/** Below this much scroll the reader is at the top and sees arrivals land. */
const AT_TOP = 40;

/**
 * The Latest panel: what is happening, newest first, updated as it arrives.
 *
 * The category row is always visible because it is what people reach for. The
 * rest of the filters fold away, and whatever is applied is always spelled out
 * above the list, so a short feed is never a mystery.
 */
export class FeedView {
  private readonly controls: HTMLElement;
  private readonly applied: HTMLElement;
  private readonly filters: HTMLElement;
  private readonly summary: HTMLElement;
  private readonly note: HTMLElement;
  private readonly filtersButton: HTMLButtonElement;
  private readonly pill: HTMLButtonElement;
  private readonly scroller: HTMLElement;
  private readonly list: StoryList;
  private readonly filtersId = 'feed-filters';
  private filtersOpen = false;
  /** Arrived while the page was open, and when. */
  private readonly fresh = new Map<string, number>();
  /** Arrived above the fold while the reader was further down. */
  private unseen = new Set<string>();

  constructor(
    private readonly root: HTMLElement,
    private readonly store: Store,
    private readonly meta: AppMeta,
    private readonly lastVisit: number | null,
    context: StoryContext,
  ) {
    this.summary = el('span', { class: 'pane-count num' });
    this.controls = el('div', { class: 'feed-controls' });
    this.applied = el('div', { class: 'applied' });
    this.filters = el('div', { class: 'filters', id: this.filtersId, hidden: 'hidden' });
    this.note = el('div', { class: 'feed-note' });
    this.list = new StoryList(context, 'Latest stories');
    this.filtersButton = button({ class: 'filters-toggle', 'aria-controls': this.filtersId }, ['Filters'], () => {
      this.filtersOpen = !this.filtersOpen;
      this.renderControls();
      if (this.filtersOpen) this.scroller.scrollTop = 0;
    });
    this.pill = button({ class: 'new-pill', hidden: 'hidden' }, [], () => {
      this.scroller.scrollTo({ top: 0, behavior: 'smooth' });
      this.clearUnseen();
    });
    this.scroller = el('div', { class: 'pane-scroll' }, [this.filters, this.applied, this.note, this.list.root]);

    root.replaceChildren(
      el('header', { class: 'pane-head' }, [
        el('div', { class: 'pane-title' }, [el('h2', { text: 'Latest' }), this.summary, this.filtersButton]),
        this.controls,
      ]),
      el('div', { class: 'pill-anchor' }, [this.pill]),
      this.scroller,
    );
    this.scroller.addEventListener('scroll', () => {
      if (this.scroller.scrollTop < AT_TOP) this.clearUnseen();
    }, { passive: true });
    this.note.append(...Array.from({ length: 6 }, () => el('div', { class: 'story' }, [skeleton(10, '38%'), skeleton(38)])));
  }

  scrollToTop(): void {
    this.scroller.scrollTop = 0;
    this.clearUnseen();
  }

  private clearUnseen(): void {
    if (!this.unseen.size) return;
    this.unseen.clear();
    this.pill.hidden = true;
  }

  /** Marks stories that just arrived, before `renderList` draws them. */
  arrive(stories: StoryView[]): void {
    const at = now();
    const away = this.scroller.scrollTop >= AT_TOP;
    for (const s of stories) {
      this.fresh.set(s.id, at);
      if (away && this.store.get().sort === 'newest') this.unseen.add(s.id);
    }
    const n = this.unseen.size;
    this.pill.hidden = n === 0;
    this.pill.textContent = `${n} new ${n === 1 ? 'story' : 'stories'}`;
  }

  renderList(model: Model): void {
    if (model.pending) return;
    const state = this.store.get();
    for (const [id, at] of this.fresh) if (now() - at > NEW_MS) this.fresh.delete(id);

    const { stories, total } = model;
    this.summary.textContent = model.error && !stories.length ? '' : `${total} ${total === 1 ? 'story' : 'stories'}`;
    if (model.counts) {
      this.summary.title = `${model.counts.items} reports from the last 7 days, grouped into ${model.counts.stories} stories, ${model.counts.confirmed} of them carried by more than one owner.`;
    }

    // A line where the reader left off. It only means something in time order.
    const markers = new Map<string, HTMLElement>();
    if (this.lastVisit !== null && state.sort === 'newest') {
      const cut = stories.findIndex((s) => Date.parse(s.latestAt) <= this.lastVisit!);
      const boundary = stories[cut];
      if (cut > 0 && boundary) {
        const iso = new Date(this.lastVisit).toISOString();
        markers.set(
          boundary.id,
          el('div', { class: 'last-here', role: 'separator', title: exactTime(iso) }, [
            el('span', { text: `You were last here ${timeAgo(iso)}` }),
            el('span', { class: 'num', text: `${cut} since` }),
          ]),
        );
      }
    }
    this.list.update(stories, new Set(this.fresh.keys()), markers);

    this.note.replaceChildren();
    if (stories.length) {
      if (total > stories.length) {
        this.note.replaceChildren(el('p', { class: 'detail', text: `Showing the first ${stories.length} of ${total}. Filter to see the rest.` }));
      }
      return;
    }
    if (model.error) {
      this.note.append(
        el('p', { class: 'empty', text: `The news could not be loaded: ${model.error}.` }),
        button({ class: 'chip' }, ['Try again'], () => void model.load()),
      );
    } else if (!model.counts?.items) {
      this.note.append(el('p', { class: 'empty', text: 'Asking the sources for the first time. Stories appear here within a few seconds.' }));
    } else {
      this.note.append(
        el('p', {
          class: 'empty',
          text: state.watching && !model.stories.length
            ? 'Nothing from the countries you watch in this time range. Star a country in the list to watch it.'
            : 'No story matches these filters.',
        }),
        button({ class: 'chip' }, ['Clear filters'], () => this.store.clearFilters()),
      );
    }
  }

  // -------------------------------------------------------------------------
  // Controls
  // -------------------------------------------------------------------------

  renderControls(): void {
    const state = this.store.get();
    const { store, meta } = this;

    const chip = (label: string, on: boolean, toggle: () => void, extra: Record<string, string> = {}) =>
      button({ class: 'chip', 'aria-pressed': String(on), ...extra }, [label], toggle);

    const focused = document.activeElement instanceof HTMLElement ? document.activeElement.dataset.key : undefined;
    const folded =
      state.regions.length + state.sourceTypes.length + state.outlets.length +
      Number(state.since !== DEFAULT_STATE.since) + Number(state.sort !== DEFAULT_STATE.sort) +
      Number(state.minScore !== null) + Number(state.confirmedOnly);

    this.controls.replaceChildren(
      el('div', { class: 'chips', role: 'group', 'aria-label': 'Category' }, [
        chip('All', !state.categories.length && !state.watching, () => store.set({ categories: [], watching: false }), { 'data-key': 'all' }),
        chip('Watching', state.watching, () => store.set({ watching: !state.watching }), { 'data-key': 'watching' }),
        ...meta.categories.map((c) =>
          chip(c.label, state.categories.includes(c.id), () => store.toggleIn('categories', c.id), {
            'data-key': `cat-${c.id}`,
            'data-cat': c.id,
          }),
        ),
      ]),
    );

    this.filtersButton.textContent = folded ? `Filters (${folded})` : 'Filters';
    this.filtersButton.setAttribute('aria-expanded', String(this.filtersOpen));

    const group = (label: string, chips: HTMLElement[]) =>
      el('div', { class: 'filter-group', role: 'group', 'aria-label': label }, [
        el('span', { class: 'eyebrow', text: label }),
        el('div', { class: 'chips' }, chips),
      ]);
    this.filters.hidden = !this.filtersOpen;
    this.filters.replaceChildren(
      group('Time', meta.timeRanges.map((t) =>
        chip(t.label, state.since === t.id, () => store.set({ since: t.id }), { 'data-key': `since-${t.id}` }))),
      group('Sort', ([['newest', 'Newest'], ['reported', 'Most reported'], ['relevant', 'Most relevant']] as const).map(([id, label]) =>
        chip(label, state.sort === id, () => store.set({ sort: id }), { 'data-key': `sort-${id}` }))),
      group('Accuracy', [
        chip('Confirmed only', state.confirmedOnly, () => store.set({ confirmedOnly: !state.confirmedOnly }), { 'data-key': 'confirmed' }),
        ...[50, 70].map((n) =>
          chip(`Score ${n}+`, state.minScore === n, () => store.set({ minScore: state.minScore === n ? null : n }), { 'data-key': `score-${n}` })),
      ]),
      group('Source', meta.sourceTypes.map((t) =>
        chip(t.label, state.sourceTypes.includes(t.id), () => store.toggleIn('sourceTypes', t.id), { 'data-key': `src-${t.id}` }))),
      group('Region', meta.regions.map((r) =>
        chip(r, state.regions.includes(r), () => store.toggleIn('regions', r), { 'data-key': `region-${r}` }))),
    );

    this.renderApplied(state);
    // Rebuilding the row must not drop a keyboard user back at the top.
    if (focused) this.root.querySelector<HTMLElement>(`[data-key="${CSS.escape(focused)}"]`)?.focus({ preventScroll: true });
  }

  private renderApplied(state: AppState): void {
    const { store, meta } = this;
    const label = (list: Array<{ id: string; label: string }>, id: string) => list.find((x) => x.id === id)?.label ?? id;
    const tags: Array<[string, () => void]> = [
      ...state.categories.map((c): [string, () => void] => [label(meta.categories, c), () => store.toggleIn('categories', c)]),
      ...(state.watching ? [['Watching', () => store.set({ watching: false })] as [string, () => void]] : []),
      ...state.regions.map((r): [string, () => void] => [r, () => store.toggleIn('regions', r)]),
      ...state.sourceTypes.map((t): [string, () => void] => [label(meta.sourceTypes, t), () => store.toggleIn('sourceTypes', t)]),
      ...state.outlets.map((o): [string, () => void] => [o, () => store.toggleIn('outlets', o)]),
    ];
    if (state.since !== DEFAULT_STATE.since) {
      tags.push([`Last ${meta.timeRanges.find((t) => t.id === state.since)?.label ?? `${state.since} hours`}`, () => store.set({ since: DEFAULT_STATE.since })]);
    }
    if (state.sort !== DEFAULT_STATE.sort) {
      tags.push([state.sort === 'reported' ? 'Most reported first' : 'Most relevant first', () => store.set({ sort: DEFAULT_STATE.sort })]);
    }
    if (state.confirmedOnly) tags.push(['Confirmed only', () => store.set({ confirmedOnly: false })]);
    if (state.minScore !== null) tags.push([`Score ${state.minScore}+`, () => store.set({ minScore: null })]);
    if (state.search) tags.push([`“${state.search}”`, () => store.set({ search: '' })]);

    this.applied.hidden = !hasActiveFilters(state) || !tags.length;
    this.applied.replaceChildren(
      ...tags.map(([text, remove]) =>
        button({ class: 'applied-tag', 'aria-label': `Remove filter: ${text}` }, [
          el('span', { text }),
          el('span', { 'aria-hidden': 'true', text: '×' }),
        ], remove),
      ),
      ...(tags.length > 1 ? [button({ class: 'link' }, ['Clear all'], () => store.clearFilters())] : []),
    );
  }
}
