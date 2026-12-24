import { shortName } from '../names';
import { LANGUAGES, type Language, placeKey } from '../../../shared/live';
import type { Band, Place, StoryView } from '../api';
import { button, el, timeEl, exactTime } from './dom';

/**
 * Stories and lists of stories.
 *
 * Every row shows its outlet, how many independently owned outlets carried it
 * and how well evidenced that makes it, so a reader never has to open anything
 * to judge a headline. The full score and every citation expand in place.
 */

const SOURCE_TYPE_LABEL: Record<string, string> = {
  news: 'News',
  reddit: 'Reddit discussion',
  tv: 'TV',
  press: 'Press conference',
};

const CATEGORY_LABEL: Record<string, string> = {
  war: 'Conflict',
  politics: 'Politics',
  economy: 'Economy',
  energy: 'Energy',
  disasters: 'Disasters',
  good: 'Good news',
  press: 'Press conference',
};

const BAND_LEVEL: Record<Band, number> = { verified: 4, corroborated: 3, reported: 2, unconfirmed: 1 };

/** How a report that was not in English is labelled, wherever it is shown. */
export const translatedFrom = (language: Language): string => `Translated from ${LANGUAGES[language]} by machine.`;

export interface StoryContext {
  countryName: (iso2: string) => string;
  onOpenCountry: (iso2: string) => void;
  onOpenPlace: (place: Place) => void;
  /** Left out of the row, because the reader is already on its page. */
  omitCountry?: string;
  /** The same for a city, by its `placeKey`. */
  omitPlace?: string | null;
  /** The reader is considering a story, or has moved on. */
  onConsider?: (story: StoryView | null) => void;
}

/**
 * How big to set a headline: by how many separately owned outlets ran it.
 * The page's hierarchy is then something the reporting decided.
 */
const weightOf = (s: StoryView): number => (s.outletCount >= 6 ? 3 : s.outletCount >= 3 ? 2 : 1);

/** The city to name on a row. Not one that is called what its country is. */
const cityOn = ({ place }: StoryView, context: StoryContext): Place | null =>
  place && placeKey(place) !== context.omitPlace && place.name !== context.countryName(place.iso2) ? place : null;

/** Everything a row displays. If this is unchanged, so is the row. */
const signature = (s: StoryView, weight: number, context: StoryContext): string =>
  [weight, cityOn(s, context)?.name, s.image?.url, s.title, s.url, s.latestAt, s.outlet.name, s.outletCount, s.citations.length, s.accuracy.band, s.countries.join(), s.categories.join()].join('\u0000');

/**
 * The outlet's own picture. Its space is held before it loads, so nothing on
 * the page moves, and it goes away if the outlet will not serve it.
 */
function photo(story: StoryView, large: boolean): HTMLElement | null {
  if (!story.image) return null;
  const { url, credit } = story.image;
  const img = el('img', {
    src: url,
    // The headline beside it says what it shows; repeating that helps nobody.
    alt: '',
    loading: 'lazy',
    decoding: 'async',
    referrerpolicy: 'no-referrer',
  });
  const figure = el('a', {
    class: 'photo',
    href: story.url,
    target: '_blank',
    rel: 'noopener noreferrer',
    tabindex: '-1',
    'aria-hidden': 'true',
    title: `Photo: ${credit}`,
  }, [img, large && credit !== story.outlet.name ? el('span', { class: 'photo-credit', text: `Photo: ${credit}` }) : null]);
  img.addEventListener('load', () => {
    // Placeholders and tracking dots are not pictures.
    if (img.naturalWidth < 60) figure.remove();
    else img.classList.add('is-loaded');
  });
  img.addEventListener('error', () => figure.remove());
  return figure;
}

function storyItem(story: StoryView, context: StoryContext, isNew: boolean, open: boolean, weight: number): HTMLElement {
  const detail = el('div', { class: 'story-detail', hidden: 'hidden' });
  const outlets = story.outletCount || story.citations.length;

  const evidence = button(
    {
      class: 'evidence-toggle',
      'aria-expanded': 'false',
      title: `Accuracy ${story.accuracy.total} of 100. ${story.accuracy.summary}`,
    },
    [
      el('span', { class: 'level', 'data-level': String(BAND_LEVEL[story.accuracy.band]), 'aria-hidden': 'true' }, [
        el('i'), el('i'), el('i'), el('i'),
      ]),
      el('span', { text: `${outlets} source${outlets === 1 ? '' : 's'}` }),
      // One outlet is the usual case, and the ticks already say it.
      outlets > 1 ? el('span', { class: 'band-label', text: story.accuracy.bandLabel }) : null,
      // Here, because pressing it shows what the outlet wrote.
      story.original
        ? el('span', {
            class: 'story-translated',
            text: 'Translated',
            title: `${translatedFrom(story.original.language)} ${story.outlet.name} wrote:\n${story.original.title}`,
          })
        : null,
    ],
    () => setOpen(detail.hidden),
  );
  const setOpen = (on: boolean) => {
    // Built on demand: a feed of 300 stories should not hold 300 breakdowns.
    if (on && !detail.childElementCount) detail.append(scoreBreakdown(story));
    detail.hidden = !on;
    evidence.setAttribute('aria-expanded', String(on));
  };

  const places = story.countries.filter((c) => c !== context.omitCountry);
  const city = cityOn(story, context);
  // There is room for one. Good news goes by the headline, the others by any report of it.
  const about = story.categories.includes('good') ? 'good' : story.categories.find((c) => CATEGORY_LABEL[c]);

  const node = el('article', { class: 'story', 'data-id': story.id, 'data-weight': String(weight), 'data-new': isNew ? '' : null }, [
    photo(story, weight > 1),
    el('div', { class: 'story-top' }, [
      isNew ? el('span', { class: 'tag-new', text: 'New' }) : null,
      el('span', { class: 'story-outlet', text: story.outlet.name }),
      timeEl(story.latestAt),
      about ? el('span', { class: 'story-category', 'data-cat': about, text: CATEGORY_LABEL[about]! }) : null,
    ]),
    el('h3', {}, [
      el('a', {
        class: 'story-title',
        href: story.url,
        target: '_blank',
        rel: 'noopener noreferrer',
        text: story.title,
      }),
    ]),
    weight === 3 && story.summary ? el('p', { class: 'story-summary', text: story.summary }) : null,
    el('div', { class: 'story-foot' }, [
      evidence,
      places.length || city
        ? el('span', { class: 'story-places' }, [
            city ? button({ class: 'place place-city', title: `Go to ${city.name}, ${context.countryName(city.iso2)}` }, [city.name], () => context.onOpenPlace(city)) : null,
            ...places.slice(0, city ? 3 : 4).map((iso2) =>
              button({ class: 'place', title: `Open ${context.countryName(iso2)}` }, [shortName(iso2, context.countryName(iso2))], () =>
                context.onOpenCountry(iso2),
              ),
            ),
          ])
        : null,
    ]),
    detail,
  ]);
  if (open) setOpen(true);
  if (context.onConsider) {
    node.addEventListener('pointerenter', (e) => e.pointerType === 'mouse' && context.onConsider!(story));
    node.addEventListener('pointerleave', (e) => e.pointerType === 'mouse' && context.onConsider!(null));
  }
  return node;
}

interface Entry {
  node: HTMLElement;
  signature: string;
  isNew: boolean;
}

/**
 * A list of stories that updates in place.
 *
 * Rows are matched by story id and only the ones that changed are rebuilt, so
 * an update never moves what somebody is reading, closes a breakdown they
 * opened or takes the keyboard focus out from under them.
 */
export class StoryList {
  readonly root: HTMLElement;
  private entries = new Map<string, Entry>();

  constructor(
    private readonly context: StoryContext,
    label: string,
  ) {
    this.root = el('div', { class: 'story-list', role: 'feed', 'aria-label': label });
  }

  /**
   * `markers` are extra nodes, such as the "last here" line, keyed by the id
   * of the story they come before. `lead` is set as large as a story gets.
   */
  update(
    stories: StoryView[],
    fresh: ReadonlySet<string> = new Set(),
    markers: ReadonlyMap<string, HTMLElement> = new Map(),
    lead: string | null = null,
  ): void {
    const next = new Map<string, Entry>();
    const order: HTMLElement[] = [];

    for (const story of stories) {
      const weight = story.id === lead ? 3 : lead ? 1 : weightOf(story);
      const sig = signature(story, weight, this.context);
      const isNew = fresh.has(story.id);
      let entry = this.entries.get(story.id);
      if (!entry || entry.signature !== sig || entry.isNew !== isNew) {
        const was = entry?.node;
        const open = was?.querySelector<HTMLElement>('.story-detail')?.hidden === false;
        const node = storyItem(story, this.context, isNew, open, weight);
        // Only a row that was not here before gets to animate in.
        if (!was && isNew) node.classList.add('is-arriving');
        const focused = was?.contains(document.activeElement) ? document.activeElement : null;
        was?.replaceWith(node);
        if (focused) node.querySelector<HTMLElement>(`.${focused.classList[0]}`)?.focus({ preventScroll: true });
        entry = { node, signature: sig, isNew };
      }
      next.set(story.id, entry);
      const marker = markers.get(story.id);
      if (marker) order.push(marker);
      order.push(entry.node);
    }

    this.entries = next;
    const keep = new Set<Node>(order);
    for (const child of [...this.root.childNodes]) if (!keep.has(child)) child.remove();
    // Walk the wanted order, touching only what is out of place.
    let at = this.root.firstChild;
    for (const node of order) {
      if (node === at) at = at.nextSibling;
      else this.root.insertBefore(node, at);
    }
  }
}

/** The auditable part: every component of the score, then every citation. */
function scoreBreakdown(story: StoryView): DocumentFragment {
  const f = document.createDocumentFragment();
  if (story.original) {
    f.append(
      el('div', { class: 'original' }, [
        el('p', { class: 'detail', text: `${translatedFrom(story.original.language)} ${story.outlet.name} wrote:` }),
        el('p', { class: 'original-title', lang: story.original.language, dir: story.original.language === 'ar' ? 'rtl' : 'ltr', text: story.original.title }),
      ]),
    );
  }
  f.append(
    el('div', { class: 'score-head' }, [
      el('span', { class: 'score num', text: String(story.accuracy.total) }),
      el('span', { class: 'band', text: story.accuracy.bandLabel }),
      el('span', { class: 'score-note', text: story.accuracy.summary }),
    ]),
    el(
      'div',
      { class: 'score-parts' },
      story.accuracy.components.map((c) =>
        el('div', { class: 'score-part' }, [
          el('div', { class: 'score-part-top' }, [
            el('span', { text: c.label }),
            el('span', { class: 'pts num', text: `${c.points} of ${c.max}` }),
          ]),
          el('div', { class: 'meter' }, [
            el('span', { style: `width:${c.max ? Math.round((c.points / c.max) * 100) : 0}%` }),
          ]),
          el('div', { class: 'detail', text: c.detail }),
        ]),
      ),
    ),
    el('div', { class: 'citation-list' }, [
      el('h4', { class: 'eyebrow', text: `Carried by ${story.citations.length}` }),
      ...story.citations.map((c) =>
        el('div', { class: 'citation' }, [
          el('a', { href: c.url, target: '_blank', rel: 'noopener noreferrer', class: 'citation-outlet' }, [c.outlet]),
          el('time', { datetime: c.publishedAt, class: 'citation-time', text: exactTime(c.publishedAt) }),
          el('span', { class: 'citation-owner', text: c.owner, title: 'Ownership group used for the independence check' }),
          el('span', { class: 'citation-type', text: `${SOURCE_TYPE_LABEL[c.type] ?? c.type}${c.language ? `, in ${LANGUAGES[c.language]}` : ''}` }),
        ]),
      ),
    ]),
    el('p', { class: 'detail', text: `Matched to its countries by ${story.matchedBy || 'nothing in the headline'}.` }),
  );
  return f;
}
