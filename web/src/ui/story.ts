import type { Band, StoryView } from '../api';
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

export interface StoryContext {
  countryName: (iso2: string) => string;
  onOpenCountry: (iso2: string) => void;
  /** Left out of the row, because the reader is already on its page. */
  omitCountry?: string;
}

/**
 * How big to set a headline: by how many separately owned outlets ran it.
 * The page's hierarchy is then something the reporting decided.
 */
const weightOf = (s: StoryView): number => (s.outletCount >= 6 ? 3 : s.outletCount >= 3 ? 2 : 1);

/** Everything a row displays. If this is unchanged, so is the row. */
const signature = (s: StoryView): string =>
  [s.title, s.url, s.latestAt, s.outlet.name, s.outletCount, s.citations.length, s.accuracy.band, s.countries.join(), s.categories.join()].join('\u0000');

function storyItem(story: StoryView, context: StoryContext, isNew: boolean, open: boolean): HTMLElement {
  const detail = el('div', { class: 'story-detail', hidden: 'hidden' });
  const outlets = story.outletCount || story.citations.length;
  const weight = weightOf(story);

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
      el('span', { class: 'band-label', text: story.accuracy.bandLabel }),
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
  const category = story.categories.map((c) => CATEGORY_LABEL[c]).find(Boolean);

  const node = el('article', { class: 'story', 'data-weight': String(weight), 'data-new': isNew ? '' : null }, [
    el('div', { class: 'story-top' }, [
      isNew ? el('span', { class: 'tag-new', text: 'New' }) : null,
      el('span', { class: 'story-outlet', text: story.outlet.name }),
      timeEl(story.latestAt),
      category ? el('span', { class: 'story-category', 'data-cat': story.categories[0], text: category }) : null,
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
      places.length
        ? el('span', { class: 'story-places' }, places.slice(0, 4).map((iso2) =>
            button({ class: 'place', title: `Open ${context.countryName(iso2)}` }, [context.countryName(iso2)], () =>
              context.onOpenCountry(iso2),
            ),
          ))
        : null,
    ]),
    detail,
  ]);
  if (open) setOpen(true);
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
   * of the story they come before.
   */
  update(stories: StoryView[], fresh: ReadonlySet<string> = new Set(), markers: ReadonlyMap<string, HTMLElement> = new Map()): void {
    const next = new Map<string, Entry>();
    const order: HTMLElement[] = [];

    for (const story of stories) {
      const sig = signature(story);
      const isNew = fresh.has(story.id);
      let entry = this.entries.get(story.id);
      if (!entry || entry.signature !== sig || entry.isNew !== isNew) {
        const was = entry?.node;
        const open = was?.querySelector<HTMLElement>('.story-detail')?.hidden === false;
        const node = storyItem(story, this.context, isNew, open);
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
          el('span', { class: 'citation-type', text: SOURCE_TYPE_LABEL[c.type] ?? c.type }),
        ]),
      ),
    ]),
    el('p', { class: 'detail', text: `Matched to its countries by ${story.matchedBy || 'nothing in the headline'}.` }),
  );
  return f;
}
