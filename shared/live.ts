/**
 * The contract between the worker and the browser.
 *
 * Both sides import this file, so the shape of a story, the filter rules and
 * the live messages cannot drift apart. That matters most for the filters: a
 * story pushed over the live socket is filtered in the browser, and it has to
 * pass or fail exactly as it would have on the server.
 */

export type Band = 'verified' | 'corroborated' | 'reported' | 'unconfirmed';
export type StatusId = 'war' | 'conflict' | 'tension' | 'peace' | 'unknown';

export interface ScoreComponent {
  id: string;
  label: string;
  points: number;
  max: number;
  detail: string;
}

/** Languages that are read in translation, by the code a page declares them with. */
export const LANGUAGES = {
  ar: 'Arabic',
  ca: 'Catalan',
  de: 'German',
  es: 'Spanish',
  fr: 'French',
  it: 'Italian',
  nl: 'Dutch',
  pt: 'Portuguese',
  sl: 'Slovene',
  sv: 'Swedish',
} as const;

export type Language = keyof typeof LANGUAGES;

export interface Citation {
  outlet: string;
  /** Registrable domain, which is what the outlet filter compares. */
  domain: string;
  owner: string;
  url: string;
  publishedAt: string;
  type: string;
  /** Set where the report is not in English. */
  language?: Language;
}

/** A city, standing where its mark is on the map. */
export interface Place {
  name: string;
  iso2: string;
  lon: number;
  lat: number;
  /** Thousands of people. */
  people: number;
  capital?: true;
}

/** Where a place is says which it is: a country can have several towns of one name. */
export const placeKey = ({ lon, lat }: Pick<Place, 'lon' | 'lat'>): string => `${lat},${lon}`;

export interface StoryView {
  id: string;
  title: string;
  url: string;
  outlet: { domain: string; name: string; owner: string; country: string | null };
  publishedAt: string;
  /** Newest publication time across the outlets carrying it. */
  latestAt: string;
  /** Oldest publication time across the outlets carrying it. */
  firstSeenAt: string;
  /** When World Pulse first picked the story up. */
  addedAt: string;
  countries: string[];
  /** The city it happened in, where the reports say. Always in one of `countries`. */
  place: Place | null;
  categories: string[];
  outletCount: number;
  confidence: 'confirmed' | 'single-source';
  relevance: number;
  summary: string | null;
  /** The outlet's own headline, where `title` and `summary` are translated from it. */
  original: { language: Language; title: string } | null;
  /** A picture from one of the outlets carrying it, and whose it is. */
  image: { url: string; credit: string } | null;
  sourceTypes: string[];
  accuracy: {
    total: number;
    band: Band;
    bandLabel: string;
    summary: string;
    components: ScoreComponent[];
  };
  citations: Citation[];
  matchedBy: string;
  /** News for the people who live there, which nobody else has reported. */
  local: boolean;
}

/** An older report about a place that is seldom in the news. */
export interface EarlierReport {
  title: string;
  url: string;
  outlet: string;
  publishedAt: string;
  language: Language | null;
}

/** One earthquake from the USGS catalogue. */
export interface Quake {
  id: string;
  magnitude: number;
  place: string;
  /** ISO 8601 origin time. */
  at: string;
  lon: number;
  lat: number;
  depthKm: number | null;
  tsunami: boolean;
  /** PAGER alert level when USGS has issued one. */
  alert: string | null;
  url: string;
}

/** A post people are commenting on in a public forum. Never evidence for anything. */
export interface Discussion {
  title: string;
  /** The discussion itself. The article is linked from there. */
  url: string;
  comments: number;
  /** Whose article it is about. */
  outlet: string;
  postedAt: string;
}

/** Reports published in one slice of the last 24 hours. */
export interface PulseSlice {
  /** ISO 8601 start of the slice. */
  at: string;
  reports: number;
}

export interface CountryLive {
  iso2: string;
  status: StatusId;
  statusLabel: string;
  basis: 'dataset' | 'two-outlet' | 'none';
  reason: string | null;
  newsCount24h: number;
  /** Beside those, what only the paper of this small place tells, for its own readers. */
  localCount24h: number;
  newsCount1h: number;
  /** Coverage in the last hour is well above this country's own daily rate. */
  rising: boolean;
  /** Stories of the last 7 days by topic. Topics without any are left out. */
  topics: Record<string, number>;
}

export interface Counts {
  items: number;
  stories: number;
  confirmed: number;
  /** When each kind of source was last in a story on everybody's list. */
  newest: Record<string, string>;
}

export interface SourceSummary {
  total: number;
  up: number;
  down: Array<{ id: string; name: string; error: string | null }>;
}

/** Sent once when a socket opens. */
export interface HelloMessage {
  type: 'hello';
  revision: number;
  serverTime: string;
  checkedAt: string | null;
  sources: SourceSummary;
}

/** Sent after every sweep of the sources, whether or not anything changed. */
export interface BeatMessage {
  type: 'beat';
  revision: number;
  checkedAt: string;
  /** How many sources this sweep asked. */
  checked: number;
  sources: SourceSummary;
}

/** Everything that changed, ready to apply without a refetch. */
export interface DeltaMessage {
  type: 'delta';
  revision: number;
  at: string;
  /** New and changed stories, in full. */
  stories: StoryView[];
  /** Ids within `stories` that did not exist before. */
  added: string[];
  removed: string[];
  /** Only the countries whose status or counts moved. */
  countries: CountryLive[];
  counts: Counts;
  pulse: PulseSlice[];
  /** The full current list, present only when it changed. */
  quakes?: Quake[];
  /** The full current list, present only when it changed. */
  discussions?: Discussion[];
  /** Set when prices were republished, so the client refetches that one block. */
  prices?: boolean;
}

/** Too much changed to describe as a delta; the client should reload its data. */
export interface ResyncMessage {
  type: 'resync';
  revision: number;
}

export type LiveMessage = HelloMessage | BeatMessage | DeltaMessage | ResyncMessage;

// ---------------------------------------------------------------------------
// Filtering and sorting
// ---------------------------------------------------------------------------

export type SortKey = 'newest' | 'reported' | 'relevant';

export interface StoryFilter {
  categories: string[];
  countries: string[];
  regions: string[];
  sourceTypes: string[];
  outlets: string[];
  /** Hours, or null for no limit. */
  since: number | null;
  minScore: number | null;
  confirmedOnly: boolean;
  search: string | null;
  /** Only what happened in this city, by its `placeKey`. */
  place: string | null;
}

/** A place's own news goes back this many hours, whatever the range of the feed. */
export const PLACE_HOURS = 168;

/** Said of a report that names no country, from a paper that covers its own. */
export const MATCHED_AT_HOME = 'the home of its outlet, because it names no country itself';

/**
 * A story that is `local`, such as a suspended parking zone, is on its
 * country's page and in a search, and not in everybody's list.
 *
 * `continentOf` is passed in because each side holds its own country table.
 */
export function matchesFilter(
  s: StoryView,
  f: StoryFilter,
  continentOf: (iso2: string) => string | null | undefined,
  now = Date.now(),
): boolean {
  if (!f.countries.length && !f.regions.length && !f.outlets.length && !f.search && s.local) return false;
  if (f.since != null && Date.parse(s.latestAt) < now - f.since * 3_600_000) return false;
  if (f.confirmedOnly && s.confidence !== 'confirmed') return false;
  if (f.minScore != null && s.accuracy.total < f.minScore) return false;
  if (f.categories.length && !f.categories.some((c) => s.categories.includes(c))) return false;
  if (f.countries.length && !f.countries.some((c) => s.countries.includes(c))) return false;
  if (f.place && !(s.place && placeKey(s.place) === f.place)) return false;
  if (f.regions.length) {
    const wanted = f.regions.map((r) => r.toLowerCase());
    const inRegion = s.countries.some((c) => {
      const continent = continentOf(c);
      return continent != null && wanted.includes(continent.toLowerCase());
    });
    if (!inRegion) return false;
  }
  if (f.sourceTypes.length && !f.sourceTypes.some((t) => s.sourceTypes.includes(t))) return false;
  if (f.outlets.length) {
    const wanted = f.outlets.map((o) => o.toLowerCase());
    if (!s.citations.some((c) => wanted.includes(c.domain.toLowerCase()))) return false;
  }
  if (f.search) {
    const needle = f.search.toLowerCase();
    if (!`${s.title} ${s.summary ?? ''}`.toLowerCase().includes(needle)) return false;
  }
  return true;
}

/**
 * Whether a story counts towards the dot on its city. As on a country's page,
 * that is a week of news and takes in what only matters there.
 */
export const matchesInCity = (s: StoryView, f: StoryFilter, continentOf: (iso2: string) => string | null | undefined, now = Date.now()): boolean =>
  s.place !== null && matchesFilter(s, { ...f, since: PLACE_HOURS, countries: f.countries.length ? f.countries : [s.place.iso2] }, continentOf, now);

/** Every city with news. Each story is its id, the place it is in, when it was last reported and its headline. */
export interface CitiesResponse {
  revision: number;
  places: Place[];
  stories: Array<[id: string, place: number, latestAt: string, title: string]>;
}

export function compareStories(sort: SortKey): (a: StoryView, b: StoryView) => number {
  const newest = (a: StoryView, b: StoryView) =>
    Date.parse(b.latestAt) - Date.parse(a.latestAt) || (a.id < b.id ? -1 : 1);
  if (sort === 'reported') return (a, b) => b.outletCount - a.outletCount || newest(a, b);
  if (sort === 'relevant') return (a, b) => b.relevance - a.relevance || newest(a, b);
  return newest;
}
