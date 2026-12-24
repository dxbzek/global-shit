import type { Language, NewsItem, SourceHealth, SourceType } from '../types';
import { MATCHED_AT_HOME, type Quake } from '../../shared/live';
import { NEWS_FEEDS, PLACE_SEARCH, SEARCH_SOURCE, TV_FEEDS, homeOf, resolveOutlet, type FeedDef } from '../lib/outlets';
import { cleanText, hostOf, parseFeed, parseFeedDate, type FeedEntry } from '../lib/xml';
import { categorize } from '../lib/categorize';
import { cityOf } from '../lib/city';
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
  /** How old a report may be, in milliseconds, and still be worth translating. */
  translateWithin?: number;
  /** Whether a translated item is worth carrying. Asked of others in `parse`. */
  keeps?: (item: NewsItem) => boolean;
}

/**
 * Version of the labelling rules in lib/match.ts, lib/city.ts and lib/categorize.ts. Labels
 * are stored with each item, so raise this when the rules change and the hub
 * relabels what it already holds. Otherwise a mistake outlives its fix by a week.
 */
export const LABELS_VERSION = 11;

/**
 * A report that names no country, from a paper that covers its own. It counts
 * as news from there and never as evidence of a conflict: `primary` stays null.
 */
const atHome = (match: MatchResult, country: string | null | undefined): MatchResult =>
  match.countries.length || !country ? match : { countries: [country], primary: null, matchedBy: MATCHED_AT_HOME };

/** Which feeds are the paper of a place, and of which. */
const HOMES = new Map(NEWS_FEEDS.map((f) => [f.id, homeOf(f)]));

/** Applies the current rules to a stored item. */
export function relabel(item: NewsItem): NewsItem {
  const home = HOMES.get(item.via ?? '') ?? (item.matchedBy === MATCHED_AT_HOME ? item.countries[0] : null);
  const { countries, primary, matchedBy } = atHome(matchCountries(item.title, item.summary, home), home);
  const { categories } = categorize(item.title, item.summary);
  // A feed's own section also sets categories, and is not kept on the item, so
  // earlier ones stay. Good news is the exception: it is only ever earned.
  const earlier = item.categories.filter((c) => c !== 'good');
  const { place: _, ...rest } = item;
  const place = cityOf(item.title, item.summary, countries, home, item.publishedAt);
  return {
    ...rest,
    countries,
    ...(place && { place }),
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

  const title = entry.title.replace(AGENCY_LABEL, '');
  const home = homeOf(feed);
  const told = entry.summary ? unsigned(cleanText(entry.summary)) : '';
  // Where a paper covers little but its own country, the town and date it was
  // filed from say nothing. From others they may be all that says where.
  const text = clipped(home ? told.replace(DATELINE, '') : told);
  const summary = text && text !== title ? text : null;
  // The words of another language are not read as English ones: the German for
  // "was" is "war". Its topics come from the translation, and until then from
  // the section it was filed in.
  const { categories } = feed.language && feed.language !== 'ar'
    ? categorize('', null, [...sectionsOf(entry), ...entry.categories].map(inEnglish))
    : categorize(title, summary, [...entry.categories, feed.forceCategory ?? '']);
  const { countries, primary, matchedBy } = atHome(matchCountries(title, summary, home), home);
  const place = cityOf(title, summary, countries, home, entry.publishedAt);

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
    title,
    url: entry.link,
    publishedAt: entry.publishedAt,
    outlet: feed.outlet,
    sourceType,
    countries,
    ...(place && { place }),
    primaryCountry: primary,
    categories: finalCategories,
    summary,
    ...(entry.image ? { image: entry.image } : {}),
    ...(feed.only === 'any' ? { local: true as const } : {}),
    matchedBy,
  };
}

/**
 * WordPress signs the end of every summary with the headline over again, in
 * whatever language the site is in, and some themes begin it with a reading time.
 */
const SIGNATURE = new RegExp(
  '\\s*(?:The post|L.article|Cet article|L.articolo|Het bericht|O post|O conteúdo|La entrada|Der Beitrag)\\s.{1,400}?' +
    '(?:appeared first on|first appeared on|est apparu en premier sur|proviene da|verscheen eerst op|aparece primeiro em|' +
    'apareceu primeiro em|se publicó primero en|aparece primero en|erschien zuerst auf).*$',
);
/** What a news agency puts before each of its headlines: "Côte d’Ivoire-AIP/ ". */
const AGENCY_LABEL = /^Côte d.Ivoire\s*[-–]\s*AIP\s*\/\s*/;
/** "Abidjan, 24 déc 2026 (AIP) – ", "Libreville, Jeudi 24 Décembre 2026 (Infos Gabon) – ". */
const DATELINE = /^\p{Lu}[\p{L}’' -]{1,40},\s+(?:(?:le )?\p{L}+ )?\d{1,2}(?:er)?\s+\p{L}+\.?\s+\d{4}\s*\([^)]{2,30}\)\s*[-–—]\s*/u;
/** "Justice Gabon I ", "Société Gabon | ", "Faits Divers I ": the section, run into the text. */
const SECTION_LABEL =
  /^(?:Administration|Communiqué|Culture|[EÉ]conomie|[EÉ]ducation|Environnement|Faits Divers|Justice|Politique|Santé|Société|Sport) (?:Gabon (?:[I|] )?|[I|] )(?=\p{Lu})/u;
const unsigned = (summary: string): string =>
  summary
    .replace(SIGNATURE, '')
    .replace(/^Reading Time: (?:< )?\d+ minutes?\s*/, '')
    .replace(SECTION_LABEL, '')
    .replace(/\s*(?:TEXT: |Hittat ett fel i texten\?).*$/, '')
    .replace(/\s*wf_cms\.rss\.read_more$/, '')
    .replace(/\s*© \d{4}\b.*$/, '')
    .replace(/\s*(?:Leggi tutto|Read all|Lire la suite|Lees verder|Lees meer|Read more|\sSource|Cliquez ici pour .*)\s*(?:\.\.\.|…|»)?$/, '')
    // How it says there is more, in the one way we do.
    .replace(/\s*(?:\[(?:…|\.{2,})\]|…|\.{3,})+$/, '…')
    .replace(/([.?!])…$/, '$1');

/** The start of a long summary, in whole words. */
const clipped = (summary: string): string =>
  summary.length <= 400 ? summary : `${summary.slice(0, 399).replace(/[\s,;:–-]*\s\S*$/, '')}…`;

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
  ...(feed.language
    ? {
        language: feed.language,
        // A small country's news is worth having days later, and there is little of it.
        translateWithin: (feed.days ?? (feed.home ? 4 : 1)) * 24 * 3_600_000,
        keeps: (item: NewsItem) => travels(item, feed.only) || seldomTold(item, feed.only, homeOf(feed)),
      }
    : {}),
  parse: (xml) => ({
    items: parseFeed(xml).flatMap((entry) => {
      // Where the Guardian keeps its columnists and cartoons.
      if (sectionsOf(entry)[0] === 'commentisfree') return [];
      const small = feed.only === 'any' || (feed.language !== undefined && feed.home !== undefined);
      if (small ? notNews(entry) : feed.language && feed.forceCategory === undefined && offSubject(entry)) return [];
      const item = toNewsItem(entry, feed);
      if (!item) return [];
      // What has to be translated first is judged by what it says in English.
      return feed.language || travels(item, feed.only) || (seldomTold(item, feed.only, homeOf(feed)) && !offSubject(entry) && !notNews(entry)) ? [item] : [];
    }),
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
  const sections = sectionsOf(entry);
  // Where Okaz keeps its columnists.
  return sections[0] === 'articles' || filedUnder(OFF_SUBJECT, [...sections, ...entry.categories]);
}

/** The two sections most papers have, whatever they call them. */
const inEnglish = (section: string): string =>
  /^[\s/]*pol[ií]ti[ckq]/i.test(section) ? 'government' : /^[\s/]*(e[ckq]onom|économi|gospodar|wirtschaft|empresas)/i.test(section) ? 'economy' : '';

/** The sections named in an address. */
function sectionsOf(entry: Pick<FeedEntry, 'link'>): string[] {
  try {
    // The last part is the headline, and a headline may well mention a sport.
    return decodeURIComponent(new URL(entry.link).pathname).split('/').filter(Boolean).slice(0, -1);
  } catch {
    // An address that cannot be read says nothing about the section.
    return [];
  }
}

const filedUnder = (words: ReadonlySet<string>, sections: readonly string[]): boolean =>
  sections.some((s) => wordsOf(s).some((w) => words.has(w)));

const wordsOf = (section: string): string[] => section.toLowerCase().split(/[\s\-_،,:&/.'’]+/).filter(Boolean);

const SPORT = new Set(
  (
    'sport sports sporting esports deportes desporto desportos sportive football soccer futebol fútbol futbol fussball fußball calcio ' +
    'voetbal fotboll basket basketball handball cricket hockey athletics rugby tennis golf motorsport motori wintersport schwimmen šport pingis voile'
  ).split(' '),
);

/**
 * What else a small paper carries that is no news of its place: opinion,
 * notices, and the rest of the world as the agencies tell it. Not the weather:
 * on an island that is where a cyclone is filed.
 */
const NOT_NEWS = new Set(
  (
    'opinion opinions opinió opinio opinião opinie opinione editorial editorials éditorial leserbriefe tribune tribuna colunistas columnists letters insändare ' +
    'obituaries obituary deaths nécrologie necrologia esqueles avis annonces emploi emplois vacatures vacancies jobs tenders concours agenda events evenementen ' +
    'horoscope horoscopes lottery lotto jeux puzzles forecast patrocinado sponsored comunicati ' +
    'entertainment entreteniment lifestyle starbuzz magazin zanimivosti gossip recipes ' +
    'monde mundo mondo buitenland svet ausland utrikes world international'
  ).split(' '),
);

/** The same, where only the headline says so. */
const NOTICE =
  /^(n[ée]crologie|vacature|(opinie|opinion|editorial|commentary)\s*[|:]|avis (de|d'|du|à)|an[úu]ncio judicial|offre d.emploi|météo|lotto|obituar|public notice|notice of|vacanc|tender)|\b(weather (forecast|update|report)|boil water notice|death announcement|now hiring|training level \d)\b/i;

export function notNews(entry: Pick<FeedEntry, 'link' | 'categories' | 'title'>): boolean {
  // Papers list the section first and then whatever a story touches on, down
  // to "sport" for one about the heart. "Hauts emplois de l'État" is no job ad.
  const filed = [...sectionsOf(entry), ...entry.categories.slice(0, 2)].map(wordsOf);
  return (
    NOTICE.test(entry.title) ||
    filed.some((words) => [words[0], words.at(-1)].some((w) => w !== undefined && (SPORT.has(w) || NOT_NEWS.has(w)))) ||
    entry.categories.slice(2).some((c) => SPORT.has(c.toLowerCase()))
  );
}

/** Whether a report from an outlet that covers much besides means something elsewhere. */
const travels = (item: NewsItem, only: FeedDef['only']): boolean =>
  !only ||
  only === 'any' ||
  (only === 'good' ? item.categories.includes('good') : item.categories.length > 0 && (only === 'subject' || item.countries.length > 0));

/**
 * Places the world's press names a few times a week at most. Whatever a paper
 * that covers much besides says about one is kept, whether or not it is about
 * one of the subjects readers can filter by: "Kiribati's answer to salt water".
 */
const SELDOM = new Set(
  (
    'AD AI AO AQ AS AW AX BB BJ BL BN BW CF CG CI CV CW EH FK FM FO GA GG GL GN GQ GS GT GW HM HN IM IO JE KI KM LI MC MF MG MS NC NF NI ' +
    'NR NU PF PM PN PR SC SH SI SM SR ST SV SX SZ TC TD TF TG TM TO TV UY VI WF'
  ).split(' '),
);

const seldomTold = (item: NewsItem, only: FeedDef['only'], home: string | null = null): boolean =>
  (only === 'subject' || only === 'place') && item.countries.some((c) => SELDOM.has(c) && c !== home) && item.countries.length < 4;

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
  url: (poll) => gdeltUrl(GDELT_QUERIES[poll % GDELT_QUERIES.length]!, '24h'),
  every: 60,
  conditional: false,
  // A search over a day of the world's press, commonly 10 to 20 seconds.
  slow: true,
  parse: (text) => ({ items: gdeltItems(text) }),
};

/**
 * The same, for places with no paper to read, by their names. Three months of
 * the first group, because that is how long they can go unmentioned; the hub
 * keeps the last few older reports for a page that would be empty without.
 */
const GDELT_PLACES: ReadonlyArray<[names: string, timespan: string]> = [
  [
    '("Pitcairn Islands" OR "Norfolk Island" OR "Heard Island" OR Kerguelen OR "Saint Barthelemy" OR "St Barts" OR Tuvalu OR Nauru OR Kiribati OR "Chagos Islands")',
    '3months',
  ],
  ['("Western Sahara" OR Comoros OR "Sao Tome" OR "Cape Verde" OR "Guinea-Bissau" OR "Equatorial Guinea" OR Niue OR Greenland OR "Faroe Islands")', '1week'],
];

const gdeltPlaces: LiveSource = {
  ...gdeltSource,
  id: PLACE_SEARCH,
  name: 'GDELT DOC 2.0, by place',
  url: (poll) => gdeltUrl(...GDELT_PLACES[poll % GDELT_PLACES.length]!),
  every: 3600,
  // It searches whole articles, and one that only mentions the place somewhere is not about it.
  parse: (text) => ({ items: gdeltItems(text).filter((i) => seldomTold(i, 'place')) }),
};

const gdeltUrl = (query: string, timespan: string): string =>
  'https://api.gdeltproject.org/api/v2/doc/doc?' +
  new URLSearchParams({
    query: `${query} sourcelang:eng`,
    mode: 'artlist',
    maxrecords: '75',
    format: 'json',
    sort: 'datedesc',
    timespan,
  });

function gdeltItems(text: string): NewsItem[] {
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
  return items;
}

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
  gdeltPlaces,
  ...NEWS_FEEDS.filter((f) => !HOT_FEED_IDS.has(f.id)).map(feedSource),
  ...SUBREDDITS.map(subredditSource),
  ...TV_FEEDS.map(feedSource),
];
