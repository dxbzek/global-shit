import type { LeaderView } from '../shared/government';
import type { Cached, ConflictRecord, Leader, PriceQuote, Relation, SourceHealth } from './types';
import {
  compareStories,
  matchesFilter,
  matchesInCity,
  placeKey,
  type CitiesResponse,
  type Discussion,
  type EarlierReport,
  type Place,
  type Quake,
  type SortKey,
  type SourceSummary,
  type StoryFilter,
  type StoryView,
} from '../shared/live';
import { countTopics, type ConflictBlock, type Rollup } from './rollup';
import type { Env } from './env';
import { cityAt } from './lib/city';
import { COUNTRIES, COUNTRY_LIST, findCountry } from './lib/match';
import { CATEGORY_LABELS, CATEGORY_ORDER } from './lib/categorize';
import { STATUS_LABELS, STATUS_RANK } from './lib/status';
import { BAND_LABELS, BAND_RULES, scoreCountry } from './lib/score';

/**
 * The read API.
 *
 * Every response that carries data also carries `meta`: when it was written,
 * whether that is past its freshness window, and the health of each source
 * behind it. The UI uses that to show a last-updated time on every panel and
 * to name a source that is down, rather than presenting stale or partial data
 * as current.
 */

export const json = (body: unknown, status = 200, extraHeaders: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      // The socket tells a page the instant something changes, and the page
      // then reads this. Any cached copy at that moment is the old one.
      'cache-control': 'no-store',
      ...extraHeaders,
    },
  });

export const notFound = () => json({ error: 'not found' }, 404);

/** Freshness windows for the reference datasets, in seconds. */
export const TTL = {
  leaders: 24 * 3600,
  relations: 24 * 3600,
  conflicts: 36 * 3600,
  /** Checked hourly, though EIA publishes far less often. */
  prices: 36 * 3600,
  discussions: 3600,
} as const;

/** The hub's state, as the read API sees it. */
export interface Snapshot {
  revision: number;
  /** Reports waiting for the translator, and what it has used of its day. */
  translation: { waiting: number; neuronsToday: number; dailyLimit: number };
  /** How many devices asked for alerts, and how many alerts are on their way. */
  alerts: { devices: number; waiting: number };
  rollup: Rollup;
  quakes: Quake[];
  /** Older reports about the places that hardly any name now. */
  earlier: Record<string, EarlierReport[]>;
  /** When the last sweep finished, or null before the first. */
  checkedAt: string | null;
  /** Seconds after which the news counts as stale at the current pace. */
  newsTtl: number;
  health: SourceHealth[];
  summary: SourceSummary;
  watching: number;
  nextCheckAt: string | null;
  leaders: Cached<Leader[]> | null;
  /** The same for one country, put right by the CIA's directory where that is newer. */
  leadersOf: (iso2: string) => LeaderView[];
  relations: Cached<Relation[]> | null;
  conflicts: Cached<ConflictBlock> | null;
  prices: Cached<PriceQuote[]> | null;
  discussions: Cached<Discussion[]> | null;
}

interface Meta {
  updatedAt: string | null;
  ageSeconds: number | null;
  stale: boolean;
  ttlSeconds: number;
  sources: SourceHealth[];
}

function metaOf(cached: Pick<Cached<unknown>, 'updatedAt' | 'ttlSeconds' | 'sources'> | null, ttl: number): Meta {
  if (!cached) return { updatedAt: null, ageSeconds: null, stale: true, ttlSeconds: ttl, sources: [] };
  const age = Math.max(0, Math.round((Date.now() - Date.parse(cached.updatedAt)) / 1000));
  return {
    updatedAt: cached.updatedAt,
    ageSeconds: age,
    stale: age > cached.ttlSeconds,
    ttlSeconds: cached.ttlSeconds,
    sources: cached.sources,
  };
}

const newsMeta = (s: Snapshot): Meta =>
  metaOf(
    s.checkedAt ? { updatedAt: s.checkedAt, ttlSeconds: s.newsTtl, sources: s.health.filter((h) => h.id !== 'usgs-quakes') } : null,
    s.newsTtl,
  );

// ---------------------------------------------------------------------------
// Queries
// ---------------------------------------------------------------------------

const continentOf = (iso2: string) => COUNTRIES[iso2]?.continent;

interface Query {
  filter: StoryFilter;
  sort: SortKey;
  limit: number;
  offset: number;
}

const parseList = (raw: string | null): string[] =>
  raw ? raw.split(',').map((s) => s.trim()).filter(Boolean) : [];

function parseQuery(url: URL): Query {
  const p = url.searchParams;
  const n = (key: string, fallback: number) => {
    const raw = p.get(key);
    const v = Number(raw);
    return raw !== null && raw !== '' && Number.isFinite(v) ? v : fallback;
  };
  const sort = p.get('sort');
  return {
    filter: {
      categories: parseList(p.get('category')),
      countries: parseList(p.get('country')).map((c) => c.toUpperCase()),
      regions: parseList(p.get('region')),
      sourceTypes: parseList(p.get('sourceType')),
      outlets: parseList(p.get('outlet')),
      since: p.has('since') ? n('since', 24) : null,
      minScore: p.has('minScore') ? n('minScore', 0) : null,
      confirmedOnly: p.get('confirmed') === '1',
      search: p.get('q')?.trim() || null,
      place: p.get('place')?.trim() || null,
    },
    sort: sort === 'reported' || sort === 'relevant' ? sort : 'newest',
    limit: Math.min(300, Math.max(1, n('limit', 60))),
    offset: Math.max(0, n('offset', 0)),
  };
}

const run = (stories: StoryView[], q: Query): StoryView[] =>
  stories.filter((s) => matchesFilter(s, q.filter, continentOf)).sort(compareStories(q.sort));

// ---------------------------------------------------------------------------
// Endpoints served from the hub's memory
// ---------------------------------------------------------------------------

export function respond(path: string, url: URL, s: Snapshot, env: Env): Response {
  if (path === '/api/preview') return preview(url, s);
  if (path === '/api/feed') return feed(url, s);
  if (path === '/api/countries') return countries(url, s);
  if (path === '/api/cities') return cities(url, s);
  if (path === '/api/prices') return prices(s);
  if (path === '/api/quakes') return quakes(s);
  if (path === '/api/outlets') return outlets(s);
  if (path === '/api/health') return health(s, env);

  const country = /^\/api\/country\/([A-Za-z]{2,3})$/.exec(path);
  if (country) {
    const resolved = findCountry(country[1]!);
    return resolved ? countryDetail(url, s, resolved.iso2) : notFound();
  }
  return notFound();
}

function feed(url: URL, s: Snapshot): Response {
  const q = parseQuery(url);
  const matched = run(s.rollup.stories, q);
  return json({
    revision: s.revision,
    stories: matched.slice(q.offset, q.offset + q.limit),
    total: matched.length,
    counts: s.rollup.counts,
    // See DeltaMessage.
    pulse: [],
    discussions: s.discussions?.data ?? [],
    meta: newsMeta(s),
  });
}

/** What a link shows of the news it opens on. See share.ts. */
export interface Preview {
  /** The city the link is to, if it is known here. */
  city: string | null;
  headline: string | null;
}

const PREVIEW_HOURS = 24;

/**
 * The story of the day from there: the one most outlets carry, or the newest if
 * there has been none. A preview stays in a chat for good, so it says who
 * reported it and on which day.
 */
function preview(url: URL, s: Snapshot): Response {
  const iso2 = url.searchParams.get('c');
  const at = url.searchParams.get('at');
  const near = s.rollup.stories.filter((x) => (!iso2 || x.countries.includes(iso2)) && (!at || (x.place !== null && placeKey(x.place) === at)));
  const since = new Date(Date.now() - PREVIEW_HOURS * 3_600_000).toISOString();
  // What is told of a country first, before what only names it among others.
  const own = (x: StoryView) => (iso2 && x.countries[0] === iso2 ? 1 : 0);
  const today = near.filter((x) => x.latestAt >= since);
  const [story] = today.length
    ? today.sort((a, b) => own(b) - own(a) || b.outletCount - a.outletCount || b.latestAt.localeCompare(a.latestAt))
    : near.sort((a, b) => b.latestAt.localeCompare(a.latestAt));
  const day = story && new Date(story.latestAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' });
  return json({
    city: (at && near[0]?.place?.name) || null,
    headline: story ? `${story.title} (${story.outlet.name}${story.original ? ', translated' : ''}, ${day})` : null,
  } satisfies Preview);
}

/** What the dots on the cities are drawn from. The page keeps it up to date with what it is pushed. */
function cities(url: URL, s: Snapshot): Response {
  const { filter } = parseQuery(url);
  const now = Date.now();
  const places = new Map<string, { at: number; place: Place }>();
  const stories: CitiesResponse['stories'] = [];
  for (const story of s.rollup.stories) {
    if (!story.place || !matchesInCity(story, filter, continentOf, now)) continue;
    const key = placeKey(story.place);
    let known = places.get(key);
    if (!known) places.set(key, (known = { at: places.size, place: story.place }));
    stories.push([story.id, known.at, story.latestAt, story.title]);
  }
  return json({ revision: s.revision, places: [...places.values()].map((p) => p.place), stories } satisfies CitiesResponse);
}

function countries(url: URL, s: Snapshot): Response {
  const wantStatus = parseList(url.searchParams.get('status'));
  const sort = url.searchParams.get('sort') ?? 'name';

  const rows = COUNTRY_LIST.flatMap((c) => {
    const live = s.rollup.countries.get(c.iso2);
    if (!live || (wantStatus.length && !wantStatus.includes(live.status))) return [];
    return [{
      iso3: c.iso3,
      name: c.name,
      capital: c.capital,
      continent: c.continent,
      centroid: c.centroid,
      bbox: c.bbox,
      ...live,
    }];
  });

  rows.sort((a, b) => {
    if (sort === 'status') return STATUS_RANK[a.status] - STATUS_RANK[b.status] || a.name.localeCompare(b.name);
    if (sort === 'news') return b.newsCount24h - a.newsCount24h || b.localCount24h - a.localCount24h || a.name.localeCompare(b.name);
    return a.name.localeCompare(b.name);
  });

  return json({ revision: s.revision, countries: rows, total: rows.length, meta: newsMeta(s) });
}

const prices = (s: Snapshot): Response =>
  json({
    prices: s.prices?.data ?? [],
    meta: metaOf(s.prices, TTL.prices),
    note: 'Published spot prices, not live futures. Each carries its own source, unit and period.',
  });

const quakes = (s: Snapshot): Response => {
  const source = s.health.filter((h) => h.id === 'usgs-quakes');
  return json({
    quakes: s.quakes,
    meta: metaOf(
      source[0] && s.checkedAt ? { updatedAt: source[0].checkedAt, ttlSeconds: s.newsTtl, sources: source } : null,
      s.newsTtl,
    ),
    note: 'Magnitude 4.5 and above, last 24 hours, from the USGS catalogue. Early magnitudes are revised by USGS.',
  });
};

/** Outlets present in the current stories, for the outlet filter. */
function outlets(s: Snapshot): Response {
  const rows = new Map<string, { domain: string; name: string; owner: string; count: number }>();
  for (const story of s.rollup.stories) {
    for (const c of story.citations) {
      const row = rows.get(c.domain) ?? { domain: c.domain, name: c.outlet, owner: c.owner, count: 0 };
      row.count += 1;
      rows.set(c.domain, row);
    }
  }
  return json({
    outlets: [...rows.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
    meta: newsMeta(s),
  });
}

function health(s: Snapshot, env: Env): Response {
  const blocks = {
    news: newsMeta(s),
    leaders: metaOf(s.leaders, TTL.leaders),
    relations: metaOf(s.relations, TTL.relations),
    conflicts: metaOf(s.conflicts, TTL.conflicts),
    prices: metaOf(s.prices, TTL.prices),
    discussions: metaOf(s.discussions, TTL.discussions),
  };
  const sources = [...Object.values(blocks).flatMap((b) => b.sources), ...s.health.filter((h) => h.id === 'usgs-quakes')];
  const down = sources.filter((h) => !h.ok);

  return json({
    ok: down.length === 0,
    revision: s.revision,
    counts: s.rollup.counts,
    quakes: s.quakes.length,
    live: { watching: s.watching, checkedAt: s.checkedAt, nextCheckAt: s.nextCheckAt },
    translation: s.translation,
    alerts: s.alerts,
    blocks,
    sourcesDown: down,
    keysConfigured: {
      // Reported so a deployment can be diagnosed without exposing values.
      ACLED_API_KEY: Boolean(env.ACLED_API_KEY),
      GOOGLE_MAPS_API_KEY: Boolean(env.GOOGLE_MAPS_API_KEY),
      CESIUM_ION_TOKEN: Boolean(env.CESIUM_ION_TOKEN),
    },
  });
}

/** Most stories one country response carries. The total is reported beside it. */
const COUNTRY_STORIES = 60;

function countryDetail(url: URL, s: Snapshot, iso2: string): Response {
  const country = COUNTRIES[iso2];
  if (!country) return notFound();

  const q = parseQuery(url);
  const leaders = s.leadersOf(iso2);
  const relation = (s.relations?.data ?? []).find((r) => r.countryIso2 === iso2) ?? null;
  const conflict: ConflictRecord | null = s.conflicts?.data.byCountry.find((r) => r.countryIso2 === iso2) ?? null;
  const status = s.rollup.statusDetail.get(iso2) ?? null;

  const mine = s.rollup.stories.filter((x) => x.countries.includes(iso2));
  const every = run(mine, { ...q, filter: { ...q.filter, countries: [iso2], categories: [] } });
  const matched = run(every, { ...q, filter: { ...q.filter, countries: [iso2] } });

  const confidence = scoreCountry({
    hasLeader: leaders.length > 0,
    leaderSource: leaders[0]?.source.source ?? null,
    statusBasis: status?.basis ?? 'none',
    statusReason: status?.reason ?? 'No conflict dataset row and no confirmed conflict reporting.',
    storyCount: mine.length,
    confirmedCount: mine.filter((x) => x.confidence === 'confirmed').length,
    hasRelations: Boolean(relation?.organizations.length),
  });

  /*
   * Shared-membership partners.
   *
   * The app does not assert that two countries are allies; nothing in the
   * sources supports that claim. What it can show, and cite, is that they
   * belong to the same body. The most specific shared body is used, because
   * sharing a 20-member organisation is informative where sharing the UN is
   * not, and the body is named in the UI next to every line it produces.
   */
  // organizations arrive sorted smallest-membership first.
  const anchorOrg = relation?.organizations[0] ?? null;
  const sharedPartners = anchorOrg
    ? (s.relations?.data ?? [])
        .filter(
          (r) =>
            r.countryIso2 !== iso2 &&
            COUNTRIES[r.countryIso2] &&
            r.organizations.some((o) => o.wikidataId === anchorOrg.wikidataId),
        )
        .slice(0, 28)
        .map((r) => ({
          iso2: r.countryIso2,
          name: COUNTRIES[r.countryIso2]!.name,
          centroid: COUNTRIES[r.countryIso2]!.centroid,
          basis: `Both members of ${anchorOrg.abbreviation ?? anchorOrg.name} (Wikidata)`,
          kind: 'pact' as const,
        }))
    : [];

  /*
   * Opposing parties come only from a conflict dataset naming both sides.
   * They are never inferred from reporting, so a country with no dataset row
   * shows none rather than a guess.
   */
  const adversaries = (conflict?.conflicts ?? [])
    // Only where this country is on one side: others fight on its soil too.
    .flatMap((c) => (c.sideA.some((p) => p.iso2 === iso2) ? c.sideB : c.sideB.some((p) => p.iso2 === iso2) ? c.sideA : []))
    .filter((p, i, all) => p.iso2 && p.iso2 !== iso2 && COUNTRIES[p.iso2] && all.findIndex((q) => q.iso2 === p.iso2) === i)
    .map((p) => ({
      iso2: p.iso2!,
      name: COUNTRIES[p.iso2!]!.name,
      centroid: COUNTRIES[p.iso2!]!.centroid,
      basis: `Named as an opposing party by ${conflict!.provenance.source}`,
      kind: 'adversary' as const,
    }));

  // De-duplicate: a country named as an opponent must not also draw a
  // shared-membership line, or the globe contradicts itself.
  const adversaryIsos = new Set(adversaries.map((a) => a.iso2));
  const lineTargets = sharedPartners.filter((p) => !adversaryIsos.has(p.iso2));

  return json({
    revision: s.revision,
    country: {
      iso2: country.iso2,
      iso3: country.iso3,
      name: country.name,
      capital: country.capital,
      continent: country.continent,
      centroid: country.centroid,
      bbox: country.bbox,
    },
    leaders,
    status: status
      ? {
          status: status.status,
          label: STATUS_LABELS[status.status],
          basis: status.basis,
          reason: status.reason,
          evidence: status.evidence,
          conflictStories: status.conflictStories,
        }
      : {
          status: 'unknown',
          label: STATUS_LABELS.unknown,
          basis: 'none',
          reason: 'No conflict on record here that is large enough to count as active, and no fighting reported by two separate outlets in the last 7 days.',
          evidence: [],
          conflictStories: 0,
        },
    conflicts:
      conflict?.conflicts.map((c) => ({
        name: c.name,
        sideA: c.sideA,
        sideB: c.sideB,
        deaths: c.deaths,
        typeOfViolence: c.typeOfViolence,
        startDate: c.startDate,
        latestEventDate: c.latestEventDate,
        source: conflict.provenance,
      })) ?? [],
    relations: relation
      ? {
          organizations: relation.organizations,
          // Named "shared memberships", not "allies": this is what the source
          // supports, and the anchor body is stated so the list can be checked.
          sharedWith: lineTargets,
          anchorOrganization: anchorOrg,
          source: relation.provenance,
        }
      : null,
    lines: [...lineTargets, ...adversaries],
    stories: matched.slice(0, COUNTRY_STORIES),
    newsTotal: matched.length,
    // The city it was narrowed to.
    place: q.filter.place && cityAt(iso2, q.filter.place),
    // Whatever topic was asked for, so that the page can offer the others.
    topics: countTopics(every),
    everyTopicTotal: every.length,
    // Only for a page that would be all but empty, and never counted as news.
    earlier: mine.length < 3 && !q.filter.place ? (s.earlier[iso2] ?? []).filter((e) => !mine.some((x) => x.citations.some((c) => c.url === e.url))) : [],
    benchmarkPrices: s.prices?.data ?? [],
    localPrices: {
      // The app has no verified per-country retail fuel source, so it says so
      // rather than presenting a global benchmark as a local price.
      available: false,
      note:
        'No free source for verified country-level retail fuel prices was found, so none is shown. ' +
        'The figures above are international benchmark spot prices published by the EIA, not local pump prices.',
    },
    confidence,
    meta: {
      news: newsMeta(s),
      leaders: metaOf(s.leaders, TTL.leaders),
      relations: metaOf(s.relations, TTL.relations),
      conflicts: metaOf(s.conflicts, TTL.conflicts),
      prices: metaOf(s.prices, TTL.prices),
    },
  });
}

// ---------------------------------------------------------------------------
// Endpoints that need no live data, answered without waking the hub
// ---------------------------------------------------------------------------

/** Static reference the UI needs: categories, statuses, score bands, regions. */
export const appMeta = (env: Env): Response =>
  json(
    {
      categories: CATEGORY_ORDER.map((id) => ({ id, label: CATEGORY_LABELS[id] })),
      statuses: Object.entries(STATUS_LABELS).map(([id, label]) => ({ id, label })),
      accuracyBands: Object.entries(BAND_LABELS).map(([id, label]) => ({
        id,
        label,
        rule: BAND_RULES[id as keyof typeof BAND_RULES],
      })),
      regions: [...new Set(COUNTRY_LIST.map((c) => c.continent).filter(Boolean))].sort(),
      sourceTypes: [
        { id: 'news', label: 'News' },
        { id: 'tv', label: 'TV' },
        { id: 'press', label: 'Press conferences' },
      ],
      // Seven days is as far back as items are kept, so nothing longer is offered.
      timeRanges: [
        { id: 1, label: '1 hour' },
        { id: 24, label: '24 hours' },
        { id: 168, label: '7 days' },
      ],
      imagery: {
        // Default needs no key. The others activate when their key is set.
        active: env.CESIUM_ION_TOKEN ? 'ion' : 'esri',
        google3dAvailable: Boolean(env.GOOGLE_MAPS_API_KEY),
        ionAvailable: Boolean(env.CESIUM_ION_TOKEN),
      },
    },
    200,
    { 'cache-control': 'public, max-age=300' },
  );

/** Country name search, for pages opened before they searched by themselves (web/src/find.ts). */
export function searchCountries(url: URL): Response {
  const q = url.searchParams.get('q')?.trim().toLowerCase() ?? '';
  if (!q) return json({ results: [] });
  const results = COUNTRY_LIST.map((c) => {
    let best = -1;
    for (const name of [c.name, ...c.match.names, c.capital ?? '']) {
      const low = name.toLowerCase();
      if (!low) continue;
      if (low === q) best = Math.max(best, 100);
      else if (low.startsWith(q)) best = Math.max(best, 70 - low.length);
      else if (low.includes(q)) best = Math.max(best, 40 - low.length);
    }
    return { c, best };
  })
    .filter((r) => r.best > 0)
    .sort((a, b) => b.best - a.best)
    .slice(0, 12)
    .map(({ c }) => ({
      iso2: c.iso2,
      name: c.name,
      capital: c.capital,
      continent: c.continent,
      centroid: c.centroid,
      bbox: c.bbox,
    }));
  return json({ results }, 200, { 'cache-control': 'public, max-age=3600' });
}
