import type { ConflictRecord, NewsItem, Provenance, Story } from './types';
import { MATCHED_AT_HOME, placeKey, type Counts, type CountryLive, type PulseSlice, type StoryView } from '../shared/live';
import { clusterStories } from './lib/dedupe';
import { deriveStatuses, deriveTension, STATUS_LABELS, type StatusResult } from './lib/status';
import { BAND_LABELS, scoreStory } from './lib/score';
import { CATEGORY_ORDER } from './lib/categorize';
import { COUNTRY_LIST } from './lib/match';
import { wasSearched } from './lib/outlets';

/**
 * Turns raw items into everything the app serves.
 *
 * Pure: the same items and the same clock give the same answer. The hub runs
 * it after each batch of arrivals and compares the result with the previous
 * one, and that comparison is what gets pushed to readers.
 */

export interface ConflictBlock {
  byCountry: ConflictRecord[];
  coversWorld: boolean;
  provenance: Provenance | null;
}

export interface Rollup {
  /** Every story, newest first. */
  stories: StoryView[];
  countries: Map<string, CountryLive>;
  /** Full status detail, including the rule and evidence that produced it. */
  statusDetail: Map<string, StatusResult>;
  counts: Counts;
  pulse: PulseSlice[];
}

const HOUR = 3_600_000;

/** Width of one bar in the activity strip, and how far back it reaches. */
const SLICE_MS = HOUR / 2;
const SLICES = 48;

/**
 * When coverage of a country counts as rising: at least this many stories in
 * the last hour, and this many times its own hourly rate over the day before.
 * Measured against the country itself, so a quiet country with a sudden four
 * stories registers and a permanently busy one does not.
 */
const RISING_MIN = 3;
const RISING_FACTOR = 2.5;

/** How many of these stories are about each topic, in the order topics are listed. */
export function countTopics(stories: ReadonlyArray<{ categories: string[] }>): Record<string, number> {
  const counts = CATEGORY_ORDER.map((id) => [id, stories.filter((s) => s.categories.includes(id)).length] as const);
  return Object.fromEntries(counts.filter(([, n]) => n > 0));
}

export function buildRollup(items: NewsItem[], conflicts: ConflictBlock | null, now = Date.now()): Rollup {
  const stories = clusterStories(items);

  const dataset = new Map((conflicts?.byCountry ?? []).map((r) => [r.countryIso2, r]));
  const statusDetail = deriveStatuses({
    datasetByCountry: dataset,
    stories,
    datasetCoversWorld: conflicts?.coversWorld ?? false,
    now,
    ...(conflicts?.provenance ? { datasetProvenance: conflicts.provenance } : {}),
  });
  deriveTension(stories, statusDetail, now);

  const day = new Map<string, number>();
  const localDay = new Map<string, number>();
  const hour = new Map<string, number>();
  const bump = (map: Map<string, number>, iso: string) => map.set(iso, (map.get(iso) ?? 0) + 1);
  const week = new Map<string, Story[]>();
  for (const s of stories) {
    const age = now - Date.parse(s.latestAt);
    if (age > 7 * 24 * HOUR) continue;
    for (const iso of s.countries) {
      const known = week.get(iso);
      if (known) known.push(s);
      else week.set(iso, [s]);
    }
    if (age > 24 * HOUR) continue;
    if (isLocal(s) && s.primary.local) {
      // San Marino has two busy papers. That does not put it among the twenty
      // countries with the most news, and a busy morning there is no surge.
      for (const iso of s.countries) bump(localDay, iso);
      continue;
    }
    const published = s.items.find((i) => !wasSearched(i.via))?.publishedAt;
    const justNow = published !== undefined && now - Date.parse(published) <= HOUR;
    for (const iso of s.countries) {
      bump(day, iso);
      if (justNow) bump(hour, iso);
    }
  }

  const countries = new Map<string, CountryLive>();
  for (const c of COUNTRY_LIST) {
    const detail = statusDetail.get(c.iso2);
    const status = detail?.status ?? 'unknown';
    const last24 = day.get(c.iso2) ?? 0;
    const lastHour = hour.get(c.iso2) ?? 0;
    const usual = Math.max(0.5, (last24 - lastHour) / 23);
    countries.set(c.iso2, {
      iso2: c.iso2,
      status,
      statusLabel: STATUS_LABELS[status],
      basis: detail?.basis ?? 'none',
      reason: detail?.reason ?? null,
      newsCount24h: last24,
      localCount24h: localDay.get(c.iso2) ?? 0,
      newsCount1h: lastHour,
      rising: lastHour >= RISING_MIN && lastHour >= usual * RISING_FACTOR,
      topics: countTopics(week.get(c.iso2) ?? []),
    });
  }

  const views = stories.map((s) => toView(s, dataset));
  views.sort((a, b) => Date.parse(b.latestAt) - Date.parse(a.latestAt));

  return {
    stories: views,
    countries,
    statusDetail,
    counts: {
      items: items.length,
      stories: views.length,
      confirmed: views.filter((s) => s.confidence === 'confirmed').length,
      newest: newestOf(views),
    },
    pulse: pulseOf(items, now),
  };
}

/** The stories come newest first, so the first of each kind is its newest. */
function newestOf(views: StoryView[]): Counts['newest'] {
  const newest: Counts['newest'] = {};
  for (const s of views) if (!s.local) for (const type of s.sourceTypes) newest[type] ??= s.latestAt;
  return newest;
}

/** Told by one paper, of its own place, and of no interest to anybody else. */
const isLocal = (s: Story): boolean =>
  s.outletCount === 1 && (s.primary.matchedBy === MATCHED_AT_HOME || (s.primary.local === true && !s.categories.length));

/** Reports per half hour over the last day, oldest first, empty slices kept. */
function pulseOf(items: NewsItem[], now: number): PulseSlice[] {
  // Slices are aligned to the clock, so a bar covers "14:00 to 14:30" rather
  // than an interval that slides every time the page is refreshed.
  const end = (Math.floor(now / SLICE_MS) + 1) * SLICE_MS;
  const start = end - SLICES * SLICE_MS;
  const reports = new Array<number>(SLICES).fill(0);
  for (const item of items) {
    if (wasSearched(item.via)) continue;
    const at = Math.floor((Date.parse(item.publishedAt) - start) / SLICE_MS);
    if (at >= 0 && at < SLICES) reports[at]! += 1;
  }
  return reports.map((n, i) => ({ at: new Date(start + i * SLICE_MS).toISOString(), reports: n }));
}

/** The leading report's own picture, or failing that another outlet's. */
function pictureOf(s: Story): StoryView['image'] {
  const from = s.primary.image ? s.primary : s.items.find((i) => i.image);
  return from?.image ? { url: from.image, credit: from.outlet.name } : null;
}

/** The story as readers get it: scored, with every outlet that carried it. */
function toView(s: Story, dataset: Map<string, ConflictRecord>): StoryView {
  const conflict = s.countries.map((c) => dataset.get(c)).find(Boolean) ?? null;
  const accuracy = scoreStory(s, conflict);
  return {
    id: s.id,
    title: s.title,
    url: s.primary.url,
    outlet: s.primary.outlet,
    publishedAt: s.primary.publishedAt,
    latestAt: s.latestAt,
    firstSeenAt: s.firstSeenAt,
    addedAt: s.addedAt,
    countries: s.countries,
    place: s.place,
    categories: s.categories,
    outletCount: s.outletCount,
    confidence: s.confidence,
    relevance: s.relevance,
    summary: s.primary.summary,
    original: s.primary.original ?? null,
    image: pictureOf(s),
    sourceTypes: [...new Set(s.items.map((i) => i.sourceType))],
    accuracy: {
      total: accuracy.total,
      band: accuracy.band,
      bandLabel: BAND_LABELS[accuracy.band],
      summary: accuracy.summary,
      components: accuracy.components,
    },
    citations: accuracy.citations,
    matchedBy: s.primary.matchedBy,
    local: isLocal(s),
  };
}

// ---------------------------------------------------------------------------
// What changed
// ---------------------------------------------------------------------------

/**
 * The parts of a story a reader would notice changing.
 *
 * The score's freshness component falls every few minutes by design. Leaving
 * it out here is what stops the whole feed being re-sent on every sweep.
 */
const signature = (s: StoryView): string =>
  [s.title, s.url, s.latestAt, s.citations.length, s.outletCount, s.countries.join(), s.place && placeKey(s.place), s.categories.join(), s.image?.url].join('\u0000');

const countryKey = (c: CountryLive): string =>
  [c.status, c.basis, c.newsCount24h, c.localCount24h, c.newsCount1h, c.rising, c.reason, Object.entries(c.topics).join()].join('\u0000');

export interface RollupDiff {
  /** New and changed stories. */
  stories: StoryView[];
  added: string[];
  removed: string[];
  countries: CountryLive[];
}

export function diffRollups(before: Rollup, after: Rollup): RollupDiff {
  const old = new Map(before.stories.map((s) => [s.id, signature(s)]));
  const stories: StoryView[] = [];
  const added: string[] = [];
  for (const s of after.stories) {
    const was = old.get(s.id);
    old.delete(s.id);
    if (was === undefined) added.push(s.id);
    else if (was === signature(s)) continue;
    stories.push(s);
  }
  const countries = [...after.countries.values()].filter((c) => {
    const was = before.countries.get(c.iso2);
    return !was || countryKey(was) !== countryKey(c);
  });
  return { stories, added, removed: [...old.keys()], countries };
}
