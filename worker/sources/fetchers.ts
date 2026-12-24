import type { Language, NewsItem, SourceHealth, SourceType } from '../types';
import { MATCHED_AT_HOME, type Quake } from '../../shared/live';
import { NEWS_FEEDS, SEARCH_SOURCE, TV_FEEDS, resolveOutlet, type FeedDef } from '../lib/outlets';
import { cleanText, hostOf, parseFeed, parseFeedDate, type FeedEntry } from '../lib/xml';
import { categorize } from '../lib/categorize';
import { matchCountries, type MatchResult } from '../lib/match';
import { hash } from '../lib/dedupe';
import { HttpError } from '../lib/http';

/** A reference dataset fetch: the data, and how the fetch went. */
export interface Fetched<T> {
  data: T;
  health: SourceHealth;
}

/** What one poll of a live source produced. */
export interface Parsed {
  items?: NewsItem[];
  quakes?: Quake[];
}

/**
 * One live upstream, described as data.
 *
 * The hub owns the loop: when each source is next due, how to back off, and
 * what to do with a 304. A source only says where it lives, how often it may
 * be asked, and how to read the answer, so adding one is one entry here.
 */
export interface LiveSource {
  id: string;
  name: string;
  /** Upstream URL for the nth poll. Only GDELT varies it. */
  url: (poll: number) => string;
  headers?: Record<string, string>;
  /** Seconds between polls while someone is watching. */
  every: number;
  /** False where the URL rotates, so last time's validators mean nothing. */
  conditional: boolean;
  /** Slow to answer: asked beside the sweep, and given longer to reply. */
  slow?: boolean;
  retries?: number | undefined;
  retryStatuses?: readonly number[] | undefined;
  parse: (body: string) => Parsed;
  /** Set where its items have to be translated before anything can be made of them. */
  language?: Language;
  /** Whether a translated item is worth carrying. Asked of others in `parse`. */
  keeps?: (item: NewsItem) => boolean;
}

/**
 * Version of the labelling rules in lib/match.ts and lib/categorize.ts. Labels
 * are stored with each item, so raise this when the rules change and the hub
 * relabels what it already holds. Otherwise a mistake outlives its fix by a week.
 */
export const LABELS_VERSION = 9;

/**
 * A report that names no country, from a paper that covers its own. It counts
 * as news from there and never as evidence of a conflict: `primary` stays null.
 */
const atHome = (match: MatchResult, country: string | null | undefined): MatchResult =>
  match.countries.length || !country ? match : { countries: [country], primary: null, matchedBy: MATCHED_AT_HOME };

/** Applies the current rules to a stored item. */
export function relabel(item: NewsItem): NewsItem {
  const { countries, primary, matchedBy } = atHome(
    matchCountries(item.title, item.summary),
    item.matchedBy === MATCHED_AT_HOME ? item.countries[0] : null,
  );
  const { categories } = categorize(item.title, item.summary);
  // A feed's own section also sets categories, and is not kept on the item, so
  // earlier ones stay. Good news is the exception: it is only ever earned.
  const earlier = item.categories.filter((c) => c !== 'good');
  return {
    ...item,
    countries,
    primaryCountry: primary,
    matchedBy,
    categories: [...new Set([...categories, ...earlier])].slice(0, 3),
  };
}

/** Turns one feed entry into a NewsItem, or null if it is unusable. */
function toNewsItem(
  entry: FeedEntry,
  feed: FeedDef,
): NewsItem | null {
  // An item with no readable date cannot be placed on a timeline, sorted, or
  // judged for staleness, so it is dropped rather than stamped with "now".
  if (!entry.publishedAt) return null;

  // WordPress signs the end of every summary with the headline over again.
  const summary = entry.summary ? cleanText(entry.summary).replace(/\s*The post .+ appeared first on .+$/, '').slice(0, 400) || null : null;
  const { categories } = categorize(entry.title, summary, [
    ...entry.categories,
    feed.forceCategory ?? '',
  ]);
  const { countries, primary, matchedBy } = atHome(matchCountries(entry.title, summary), feed.home ? feed.outlet.country : null);

  const sourceType: SourceType = feed.sourceType === 'tv'
    // A broadcaster video whose title reads as a briefing is filed as a press
    // conference; everything else from a channel feed stays 'tv'.
    ? (categories.includes('press') ? 'press' : 'tv')
    : 'news';

  const finalCategories = feed.forceCategory && !categories.includes(feed.forceCategory as never)
    ? ([feed.forceCategory, ...categories] as NewsItem['categories'])
    : categories;

  return {
    id: hash(entry.link),
    title: entry.title,
    url: entry.link,
    publishedAt: entry.publishedAt,
    outlet: feed.outlet,
    sourceType,
    countries,
    primaryCountry: primary,
    categories: finalCategories,
    summary,
    ...(entry.image ? { image: entry.image } : {}),
    matchedBy,
  };
}

/**
 * The fastest-moving of the verified feeds. They are asked every minute; the
 * rest every three, unless their entry says otherwise.
 */
const HOT_FEED_IDS = new Set(['bbc-top', 'bbc-world', 'aljazeera-all', 'guardian-intl', 'guardian-world', 'france24']);

const feedSource = (feed: FeedDef): LiveSource => ({
  id: feed.id,
  name: feed.outlet.name,
  url: () => feed.url,
  headers: { accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml, */*' },
  every: feed.every ?? (feed.sourceType === 'tv' ? 300 : HOT_FEED_IDS.has(feed.id) ? 60 : 180),
  conditional: true,
  retries: feed.retries,
  retryStatuses: feed.retryStatuses,
  ...(feed.language ? { language: feed.language, keeps: (item: NewsItem) => travels(item, feed.only) } : {}),
  parse: (xml) => ({
    items: parseFeed(xml)
      .filter((entry) => !feed.language || feed.forceCategory !== undefined || !offSubject(entry))
      .map((entry) => toNewsItem(entry, feed))
      .filter((item): item is NewsItem => item !== null && (feed.language !== undefined || travels(item, feed.only))),
  }),
});

/** Sections with nothing for a news map: sport, celebrities, recipes, opinion. */
const OFF_SUBJECT = new Set(
  (
    'sport sports variety varieties misc arts art culture lifestyle entertainment ' +
    'رياضة الرياضة رياضي رياضية كرة الدوري دوري البطولة مونديال ' +
    'فن الفن فنون وفنون ثقافة الثقافة منوعات مشاهير المشاهير نجوم ترفيه مذاقات سياحة السياحة حياتنا كاريكاتير الكاريكاتير الرأي'
  ).split(' '),
);

/**
 * Whether the outlet itself filed a report under one of those. Asked before a
 * report is translated, because what is left out does not have to be paid for.
 */
export function offSubject(entry: Pick<FeedEntry, 'link' | 'categories'>): boolean {
  let path = '';
  try {
    path = decodeURIComponent(new URL(entry.link).pathname);
  } catch {
    // An address that cannot be read says nothing about the section.
  }
  // The last part is the headline, and a headline may well mention a sport.
  const sections = path.split('/').filter(Boolean).slice(0, -1);
  // Where Okaz keeps its columnists.
  if (sections[0] === 'articles') return true;
  return [...sections, ...entry.categories].some((s) => s.toLowerCase().split(/[\s\-_،,]+/).some((w) => OFF_SUBJECT.has(w)));
}

/** Whether a report from an outlet that covers much besides means something elsewhere. */
const travels = (item: NewsItem, only: FeedDef['only']): boolean =>
  !only ||
  (only === 'good' ? item.categories.includes('good') : item.categories.length > 0 && (only === 'subject' || item.countries.length > 0));

/**
 * Reddit, read through the Atom feed rather than the JSON API: the .json
 * endpoints return 403 to datacenter IPs, which is where this worker runs.
 *
 * Reddit is never treated as confirmation of anything. Items are tagged
 * sourceType 'reddit' and excluded from the independence count.
 */
const SUBREDDITS = ['worldnews', 'geopolitics', 'UpliftingNews'] as const;

const subredditSource = (sub: string): LiveSource => ({
  id: `reddit-${sub.toLowerCase()}`,
  name: `r/${sub}`,
  url: () => `https://www.reddit.com/r/${sub}/new/.rss?limit=50`,
  // Unauthenticated clients are limited hard, so this stays well clear of it.
  every: 300,
  conditional: true,
  parse: (xml) => {
    const items: NewsItem[] = [];
    for (const e of parseFeed(xml)) {
      if (!e.publishedAt) continue;
      const summary = e.summary ? cleanText(e.summary).slice(0, 300) : null;
      const { categories } = categorize(e.title, summary);
      const { countries, primary, matchedBy } = matchCountries(e.title, summary);
      items.push({
        id: hash(e.link),
        title: e.title,
        url: e.link,
        publishedAt: e.publishedAt,
        outlet: { domain: `reddit.com/r/${sub}`, name: `r/${sub}`, owner: 'reddit', country: null },
        sourceType: 'reddit',
        countries,
        primaryCountry: primary,
        categories,
        summary,
        matchedBy,
      });
    }
    return { items };
  },
});

/** Rotated one per poll, so GDELT sees one request a minute at most. */
const GDELT_QUERIES = [
  '(war OR conflict OR offensive OR airstrike OR ceasefire)',
  '(election OR parliament OR sanctions OR summit OR protest)',
  '(oil OR "natural gas" OR OPEC OR pipeline OR "energy crisis")',
  '(earthquake OR flood OR hurricane OR wildfire OR "state of emergency")',
  '("press conference" OR "news conference" OR "addresses the nation")',
];

/**
 * GDELT DOC 2.0. Broadens outlet coverage well beyond the hand-picked feeds,
 * which is what makes the two-independent-outlet rule reachable for countries
 * the big English outlets ignore.
 *
 * GDELT rate-limits hard and returns plain-text errors with HTTP 200, so this
 * is strictly best-effort: a failure degrades coverage and is reported in
 * /api/health, but never breaks a sweep.
 */
const gdeltSource: LiveSource = {
  id: SEARCH_SOURCE,
  name: 'GDELT DOC 2.0',
  url: (poll) =>
    'https://api.gdeltproject.org/api/v2/doc/doc?' +
    new URLSearchParams({
      query: `${GDELT_QUERIES[poll % GDELT_QUERIES.length]} sourcelang:eng`,
      mode: 'artlist',
      maxrecords: '75',
      format: 'json',
      sort: 'datedesc',
      timespan: '24h',
    }),
  every: 60,
  conditional: false,
  // A search over a day of the world's press, commonly 10 to 20 seconds.
  slow: true,
  parse: (text) => {
    // GDELT answers malformed or throttled queries with a bare message.
    if (!text.trimStart().startsWith('{')) throw new HttpError(text.slice(0, 120).trim() || 'empty response', 0);
    const json = JSON.parse(text) as {
      articles?: Array<{ url?: string; title?: string; seendate?: string; domain?: string; sourcecountry?: string }>;
    };
    const items: NewsItem[] = [];
    for (const a of json.articles ?? []) {
      if (!a.url || !a.title || !a.seendate) continue;
      const publishedAt = parseFeedDate(a.seendate);
      if (!publishedAt) continue;
      const domain = a.domain ?? hostOf(a.url);
      if (!domain) continue;
      const title = cleanText(a.title);
      if (!title) continue;
      const { categories } = categorize(title, null);
      const { countries, primary, matchedBy } = matchCountries(title, null);
      items.push({
        id: hash(a.url),
        title,
        url: a.url,
        publishedAt,
        // sourcecountry is where the publisher sits, so it is recorded on the
        // outlet, not used to decide what the story is about.
        outlet: resolveOutlet(domain, a.sourcecountry ?? null),
        sourceType: 'news',
        countries,
        primaryCountry: primary,
        categories,
        summary: null,
        matchedBy,
      });
    }
    return { items };
  },
};

/**
 * USGS earthquakes, magnitude 4.5 and above, last 24 hours.
 *
 * The catalogue is regenerated every minute and is the one source here that
 * reports an event rather than reporting about one: a quake appears within
 * minutes, usually before the first headline.
 */
const quakeSource: LiveSource = {
  id: 'usgs-quakes',
  name: 'USGS Earthquake Hazards Program',
  url: () => 'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/4.5_day.geojson',
  every: 60,
  conditional: true,
  parse: (text) => {
    const json = JSON.parse(text) as {
      features?: Array<{
        id?: string;
        properties?: {
          mag?: number | null;
          place?: string | null;
          time?: number;
          url?: string;
          tsunami?: number;
          alert?: string | null;
          type?: string;
        };
        geometry?: { coordinates?: number[] } | null;
      }>;
    };
    if (!Array.isArray(json.features)) throw new HttpError('no features in response', 0);
    const quakes: Quake[] = [];
    for (const f of json.features) {
      const p = f.properties;
      const [lon, lat, depth] = f.geometry?.coordinates ?? [];
      // The catalogue also lists quarry blasts and explosions.
      if (!f.id || !p || p.type !== 'earthquake') continue;
      if (p.mag == null || !p.time || !p.url || lon == null || lat == null) continue;
      quakes.push({
        id: f.id,
        magnitude: p.mag,
        place: p.place ?? 'Location not named',
        at: new Date(p.time).toISOString(),
        lon,
        lat,
        depthKm: depth ?? null,
        tsunami: p.tsunami === 1,
        alert: p.alert ?? null,
        url: p.url,
      });
    }
    return { quakes: quakes.sort((a, b) => Date.parse(b.at) - Date.parse(a.at)) };
  },
};

/** Every live source, in the order a first fill asks them. */
export const LIVE_SOURCES: readonly LiveSource[] = [
  ...NEWS_FEEDS.filter((f) => HOT_FEED_IDS.has(f.id)).map(feedSource),
  quakeSource,
  gdeltSource,
  ...NEWS_FEEDS.filter((f) => !HOT_FEED_IDS.has(f.id)).map(feedSource),
  ...SUBREDDITS.map(subredditSource),
  ...TV_FEEDS.map(feedSource),
];
