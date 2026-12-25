import type { Discussion } from '../api';
import { el, timeEl } from './dom';

const COMMUNITY = 'https://lemmy.world/c/world';

/**
 * What people are discussing, on a forum anybody can read and join.
 *
 * Set smaller than the news and without the marks that say how well evidenced
 * a story is, because it is no evidence. Each line leads to the discussion.
 * Nothing is shown while there is none.
 */
export class DiscussionList {
  readonly root: HTMLElement;
  private readonly list = el('ul', { 'aria-label': 'What people are discussing' });
  private shown = '';

  constructor() {
    this.root = el('section', { class: 'discussions', hidden: 'hidden' }, [
      el('h3', { class: 'eyebrow', text: 'What people are discussing' }),
      el('p', { class: 'detail' }, [
        'The newest posts with the most comments in ',
        el('a', { href: COMMUNITY, target: '_blank', rel: 'noopener noreferrer', text: 'World News on Lemmy' }),
        '. Not checked here, and no evidence for any story.',
      ]),
      this.list,
    ]);
  }

  update(discussions: readonly Discussion[]): void {
    this.root.hidden = !discussions.length;
    // Left alone unless it changed, so that a link in use keeps the focus.
    const next = JSON.stringify(discussions);
    if (next === this.shown) return;
    this.shown = next;
    this.list.replaceChildren(
      ...discussions.map((d) =>
        el('li', {}, [
          el('a', { class: 'discussion-title', href: d.url, target: '_blank', rel: 'noopener noreferrer', text: d.title }),
          el('div', { class: 'discussion-foot' }, [
            el('span', { class: 'num', text: `${d.comments} comments` }),
            el('span', { text: d.outlet }),
            timeEl(d.postedAt),
          ]),
        ]),
      ),
    );
  }
}
