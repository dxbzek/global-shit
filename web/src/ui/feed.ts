import type { AppMeta, Counts, StoryView } from '../api';
import type { Model } from '../model';
import { DEFAULT_STATE, hasActiveFilters, toSearch, type AppState, type Store } from '../state';
import { shareButton, type Shared } from './share';
import { now } from '../clock';
import { button, el, exactTime, skeleton, timeAgo } from './dom';
import { StoryList, type StoryContext } from './story';
import { DiscussionList } from './discussions';

/** How long a story that just arrived keeps its "New" tag. */
const NEW_MS = 3 * 60_000;

/** Stories set at the top of an unfiltered feed, however old within the day. */
const TOP = 4;

/** Below this much scroll the reader is at the top and sees arrivals land. */
const AT_TOP = 40;

/** Stands in for stories that are on their way. */
const waiting = (): HTMLElement[] => Array.from({ length: 6 }, () => el('div', { class: 'story' }, [skeleton(10, '38%'), skeleton(38)]));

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
  /** Until when the feed is on its way to the top, and must not be stopped. */
  private rising = 0;
  /** At the end of the list, for whoever gets there. */
  private readonly more = el('p', { class: 'detail feed-more', hidden: 'hidden' });
  private readonly scroller: HTMLElement;
  private readonly list: StoryList;
  private readonly top: StoryList;
  private readonly topSection: HTMLElement;
  private readonly discussions = new DiscussionList();
  private readonly restHeading: HTMLElement;
  private readonly filtersId = 'feed-filters';
  private filtersOpen = false;
  /** When each kind of source last had a story, once that is known. */
  private newest: Counts['newest'] | undefined;
  /** The kinds of source on offer when the filters were last drawn. */
  private offered = '';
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
    this.top = new StoryList(context, 'Top stories');
    this.topSection = el('section', { class: 'top-stories', hidden: 'hidden' }, [
      el('h3', { class: 'eyebrow feed-heading', text: 'Top stories', title: 'Carried by the most separately owned outlets, newer ones first, and the good news most of them carry' }),
      this.top.root,
    ]);
    this.restHeading = el('h3', { class: 'eyebrow feed-heading', hidden: 'hidden', text: 'Newest' });
    this.filtersButton = button({ class: 'filters-toggle', 'aria-controls': this.filtersId }, ['Filters'], () => {
      this.filtersOpen = !this.filtersOpen;
      this.renderControls();
      if (this.filtersOpen) this.scroller.scrollTop = 0;
    });
    this.pill = button({ class: 'new-pill', hidden: 'hidden' }, [], () => {
      this.rising = performance.now() + 1500;
      this.scroller.scrollTo({ top: 0, behavior: 'smooth' });
      this.clearUnseen();
    });
    this.scroller = el('div', { class: 'pane-scroll' }, [this.filters, this.applied, this.topSection, this.discussions.root, this.restHeading, this.note, this.list.root, this.more]);

    root.replaceChildren(
      el('header', { class: 'pane-head' }, [
        el('div', { class: 'pane-title' }, [el('h2', { text: 'Latest' }), this.summary, el('span', { class: 'pane-links' }, [this.filtersButton, shareButton('Share this page', () => this.shared)])]),
        this.controls,
      ]),
      el('div', { class: 'pill-anchor' }, [this.pill]),
      this.scroller,
    );
    this.scroller.addEventListener('scroll', () => {
      if (this.scroller.scrollTop < AT_TOP) this.clearUnseen();
    }, { passive: true });
    this.note.append(...waiting());
  }

  /** The feed as it is filtered now. Not by whom this reader watches, which is not known elsewhere. */
  get shared(): Shared {
    return { title: 'World Pulse', search: toSearch({ ...this.store.get(), country: null, place: null, watching: false, countrySort: DEFAULT_STATE.countrySort }) };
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
    // On the way up counts as there: what arrives meanwhile will be in view.
    const away = this.scroller.scrollTop >= AT_TOP && performance.now() >= this.rising;
    for (const s of stories) {
      this.fresh.set(s.id, at);
      if (away && this.store.get().sort === 'newest') this.unseen.add(s.id);
    }
    const n = this.unseen.size;
    this.pill.hidden = n === 0;
    this.pill.textContent = `${n} new ${n === 1 ? 'story' : 'stories'}`;
  }

  /**
   * Notes the story being read, and returns what puts it back where it was.
   * Browsers do this themselves, but hold on to whatever is topmost, which can
   * be a heading that new stories arrive under, and not all of them do it.
   */
  private holdPlace(): () => void {
    const { scroller } = this;
    if (scroller.scrollTop < AT_TOP || performance.now() < this.rising) return () => {};
    const view = scroller.getBoundingClientRect();
    const line = view.top + view.height * 0.4;
    const reading = [...scroller.querySelectorAll('.story')].find((n) => n.getBoundingClientRect().bottom > line);
    const id = reading instanceof HTMLElement ? reading.dataset.id : undefined;
    if (!reading || !id) return () => {};
    const was = reading.getBoundingClientRect().top;
    return () => {
      // Redrawn in place, it is a new element with the same story in it.
      const still = reading.isConnected ? reading : scroller.querySelector(`.story[data-id="${CSS.escape(id)}"]`);
      const moved = still ? still.getBoundingClientRect().top - was : 0;
      if (Math.abs(moved) >= 1) scroller.scrollTop += moved;
    };
  }

  renderList(model: Model): void {
    if (model.pending) return;
    const state = this.store.get();
    for (const [id, at] of this.fresh) if (now() - at > NEW_MS) this.fresh.delete(id);
    this.newest = model.counts?.newest;
    if (this.offered !== this.sources().join()) this.renderControls();

    const { stories, total } = model;
    this.summary.textContent = model.asking ? 'Searching' : model.error && !stories.length ? '' : `${total} ${total === 1 ? 'story' : 'stories'}`;
    this.root.toggleAttribute('data-asking', model.asking);
    if (model.counts) {
      this.summary.title = `${model.counts.items} reports from the last 7 days, grouped into ${model.counts.stories} stories, ${model.counts.confirmed} of them carried by more than one owner.`;
    }

    const keepPlace = this.holdPlace();
    // The front page: what the most outlets are carrying, before the newest.
    const front = state.sort === 'newest' && !hasActiveFilters(state) && !state.watching
      ? [...stories].filter((s) => s.outletCount > 1).sort((a, b) => b.relevance - a.relevance)
      : [];
    // What most outlets carry is mostly grim, so good news has a place of its own.
    const good = front.slice(0, TOP).some((s) => s.categories.includes('good')) ? undefined : front.find((s) => s.categories.includes('good'));
    front.splice(TOP, Infinity, ...(good ? [good] : []));
    const onFront = new Set(front.length < 2 ? [] : front.map((s) => s.id));
    const lead = front.find((s) => s.image) ?? front[0];
    this.topSection.hidden = this.restHeading.hidden = onFront.size === 0;
    this.top.update(onFront.size ? [lead!, ...front.filter((s) => s !== lead)] : [], new Set(this.fresh.keys()), new Map(), lead?.id ?? null);
    const rest = stories.filter((s) => !onFront.has(s.id));
    // On the front page only: no filter says anything about these.
    this.discussions.update(onFront.size ? model.discussions : []);

    // A line where the reader left off. It only means something in time order.
    const markers = new Map<string, HTMLElement>();
    if (this.lastVisit !== null && state.sort === 'newest') {
      const cut = stories.findIndex((s) => Date.parse(s.latestAt) <= this.lastVisit!);
      const boundary = cut > 0 ? stories.slice(cut).find((s) => !onFront.has(s.id)) : undefined;
      if (boundary && boundary !== rest[0]) {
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
    this.list.update(rest, new Set(this.fresh.keys()), markers);
    keepPlace();

    this.note.replaceChildren();
    if (model.asking) {
      this.more.hidden = true;
      if (!stories.length) this.note.append(...waiting());
      return;
    }
    if (stories.length) {
      this.more.hidden = total <= stories.length;
      if (total > stories.length) {
        this.more.textContent = `These are the newest ${stories.length} of ${total}. Filter to see the rest.`;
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

  /** The kinds of source with a story in the time range, and any already chosen. */
  private sources(): string[] {
    const { since, sourceTypes } = this.store.get();
    const from = now() - since * 3_600_000;
    return this.meta.sourceTypes
      .map((t) => t.id)
      .filter((id) => !this.newest || sourceTypes.includes(id) || Date.parse(this.newest[id] ?? '') >= from);
  }

  renderControls(): void {
    const state = this.store.get();
    const { store, meta } = this;

    const chip = (label: string, on: boolean, toggle: () => void, extra: Record<string, string> = {}) =>
      button({ class: 'chip', 'aria-pressed': String(on), ...extra }, [label], toggle);

    const active = document.activeElement;
    const focused = active instanceof HTMLElement && this.root.contains(active) ? active.dataset.key : undefined;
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
    const sources = this.sources();
    this.offered = sources.join();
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
      ...(sources.length
        ? [group('Source', meta.sourceTypes.filter((t) => sources.includes(t.id)).map((t) =>
            chip(t.label, state.sourceTypes.includes(t.id), () => store.toggleIn('sourceTypes', t.id), { 'data-key': `src-${t.id}` })))]
        : []),
      group('Region', meta.regions.map((r) =>
        chip(r, state.regions.includes(r), () => store.toggleIn('regions', r), { 'data-key': `region-${r}` }))),
    );

    this.renderApplied(state);
    // Rebuilding the row must not drop a keyboard user back at the top.
    if (focused) (this.root.querySelector<HTMLElement>(`[data-key="${CSS.escape(focused)}"]`) ?? this.filtersButton).focus({ preventScroll: true });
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
