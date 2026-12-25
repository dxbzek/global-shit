import type { Discussion } from '../../shared/live';
import type { NewsItem, SourceHealth } from '../types';
import type { Fetched } from './fetchers';
import { clusterStories } from '../lib/dedupe';
import { errorMessage, fetchText, type FetchOptions } from '../lib/http';
import { matchCountries } from '../lib/match';
import { resolveOutlet } from '../lib/outlets';
import { hostOf, parseFeed } from '../lib/xml';

/**
 * What people are discussing: of the newest posts in the World News community
 * of Lemmy.World, an open forum, the ones with the most comments. Its feed is public, and its
 * robots.txt allows reading it, a minute or more apart.
 *
 * This is talk, not reporting. None of it becomes a report: it is held apart
 * from the news, and no story, score or country's status is made from it.
 *
 * Who posted what is not kept. A post its author or a moderator removes leaves
 * the feed, and with the next reading this list too.
 */

export const COMMUNITY = 'https://lemmy.world/c/world';
/**
 * The newest, as many as it gives at once, which is most of two days. Its own
 * order of what is active leaves out posts that people are still commenting on.
 */
const FEED = 'https://lemmy.world/feeds/c/world.xml?sort=New&limit=50';

/** How many are shown. It is a small part of the page. */
const MOST = 4;

/** A post with fewer comments than this is not a discussion yet. */
const COMMENTS_AT_LEAST = 5;

const WITHIN_MS = 48 * 3_600_000;

/** How the feed gives the numbers, and after them what the post links to. */
const NUMBERS = /(-?\d+) points? \| (\d+) comments?(?:\s+(https?:\/\/\S+))?/;

/** Its own pages and nothing else: this is where the reader is sent. */
const POST = /^https:\/\/lemmy\.world\/post\/\d+$/;

interface Post extends NewsItem {
  comments: number;
}

export function parseDiscussions(xml: string, now = Date.now()): Discussion[] {
  const posts = parseFeed(xml).flatMap((entry): Post[] => {
    const [, points, comments, article] = NUMBERS.exec(entry.summary ?? '') ?? [];
    // The community takes news articles only. Without one it is a notice.
    const host = article && hostOf(article);
    const age = now - Date.parse(entry.publishedAt ?? '');
    if (!host || !POST.test(entry.link) || !(age < WITHIN_MS)) return [];
    // Voted down by those who read it.
    if (Number(points) < 1 || Number(comments) < COMMENTS_AT_LEAST) return [];
    const { countries, primary, matchedBy } = matchCountries(entry.title);
    return [{
      id: entry.link,
      title: entry.title,
      url: entry.link,
      publishedAt: entry.publishedAt!,
      outlet: resolveOutlet(host),
      sourceType: 'news',
      countries,
      primaryCountry: primary,
      matchedBy,
      categories: [],
      summary: null,
      comments: Number(comments),
    }];
  });

  // One event is often posted from several papers. The liveliest stands for it.
  return clusterStories(posts)
    .map(({ items }) => (items as Post[]).reduce((a, b) => (b.comments > a.comments ? b : a)))
    .sort((a, b) => b.comments - a.comments || b.publishedAt.localeCompare(a.publishedAt))
    .slice(0, MOST)
    .map(({ title, url, comments, outlet, publishedAt }) => ({ title, url, comments, outlet: outlet.name, postedAt: publishedAt }));
}

export async function fetchDiscussions(opts: FetchOptions = {}): Promise<Fetched<Discussion[]>> {
  const started = Date.now();
  let data: Discussion[] = [];
  let error: string | null = null;
  try {
    const xml = await fetchText(FEED, opts);
    // An error page is not an empty community.
    if (!/<channel[\s>]/i.test(xml)) throw new Error('that is not a feed');
    data = parseDiscussions(xml, started);
  } catch (err) {
    error = errorMessage(err);
  }
  const health: SourceHealth = {
    id: 'discussions',
    name: 'Discussions (World News on Lemmy.World)',
    url: COMMUNITY,
    ok: error === null,
    count: data.length,
    error,
    ms: Date.now() - started,
    checkedAt: new Date().toISOString(),
  };
  return { data, health };
}
