import type { NewsItem, Story } from '../types';
import { COUNTRY_LIST } from './countries.generated';

/**
 * Collapses many outlets' coverage of one event into a single Story.
 *
 * This matters twice over: it stops the feed repeating itself, and it is what
 * makes "covered by N outlets" meaningful. Without it, wire copy republished
 * by thirty sites would read as thirty separate events.
 */

/** Words that say nothing about which story a headline belongs to. */
const STOPWORDS = new Set(
  `the a an and or but of in on at to for with from by as is are was were be been being has have had do does did will
  would can could may might must should this that these those it its he she they them his her their our your you we who whom whose
  what when where why how which not no nor all any some most more less than then also just only even still yet again after
  before over under into onto about across against amid among around between during through toward towards until upon via within
  without up down out off near since while if because so too very much many few several other another own same such both each every
  says said say saying tell tells told new old live video watch latest update updates breaking news report reports reported reportedly
  analysis opinion exclusive explainer photos pictures podcast editorial view guardian quote know need make makes made take takes took get gets got go goes going
  come comes came want wants set sets put puts first last next year years day days week weeks month months time times today
  yesterday tomorrow monday tuesday wednesday thursday friday saturday sunday january february march april june july august
  september october november december one two three four five six seven eight nine ten hundred hundreds thousand thousands
  people man men woman women amp quot`.split(/\s+/),
);

/** Different words headlines use for one thing, under the first of them. */
const SAME = new Map(
  [
    'dead die dies died dying death deaths kill kills killed killing killings fatal fatally deadly',
    'strike strikes struck striking attack attacks attacked attacking airstrike airstrikes bombard bombards bombarded bombardment bombing bombings',
    'ceasefire ceasefires truce truces',
    'injured injure injures injuring wounded wounds injuries',
    'hospital hospitals hospitalised hospitalized hospitalise hospitalisation hospitalization',
    'quake quakes earthquake earthquakes tremor',
    'elect elects elected electing election elections electoral polls',
    'jailed jail jails imprisoned prison sentenced sentence',
    'arrested arrest arrests arresting detained detains detain detention',
    'resign resigns resigned resigning resignation quits quit',
    'protest protests protesters protested protesting demonstrators demonstration demonstrations rally rallies',
    'fine fines fined penalty penalties',
    'ban bans banned banning prohibits prohibit prohibited',
    'ship ships vessel vessels boat boats',
    'plane planes aircraft jet jets airliner',
    'chief head leader boss',
    'talks talk meets meet met meeting meetings summit',
    'sotto sottos',
    'pm premier minister ministers',
    'president presidents presidential',
    'children child kids kid',
    'crash crashes crashed crashing collision collides collided',
    'blaze blazes fire fires wildfire wildfires',
    'flood floods flooding flooded floodwaters',
  ].flatMap((group) => {
    const words = group.split(' ');
    return words.map((w): [string, string] => [w, words[0]!]);
  }),
);

/** Single-word country names and nationalities, under the country's code. */
const NATIONS = new Map<string, string>();
for (const c of COUNTRY_LIST) {
  for (const word of [...c.match.names, ...c.match.demonyms]) {
    const w = plain(word);
    if (/^[a-z]{4,}$/.test(w) && !NATIONS.has(w)) NATIONS.set(w, `@${c.iso2}`);
  }
}
for (const w of ['america', 'american', 'americans', 'washington']) NATIONS.set(w, '@US');
for (const w of ['british', 'briton', 'britons', 'britain']) NATIONS.set(w, '@GB');

function plain(text: string): string {
  return text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

/** A word without its ending, so "declares" and "declared" are one. */
function stem(w: string): string {
  let s = w;
  if (s.length > 5 && s.endsWith('ies')) s = `${s.slice(0, -3)}y`;
  else if (s.length > 3 && s.endsWith('s') && !/(ss|us|is)$/.test(s)) s = s.slice(0, -1);
  if (s.length > 6 && s.endsWith('ing')) s = s.slice(0, -3);
  else if (s.length > 5 && s.endsWith('ed')) s = s.slice(0, -2);
  if (s.length > 4 && s.endsWith('e')) s = s.slice(0, -1);
  if (s.length > 4 && /([bdgmnprt])\1$/.test(s)) s = s.slice(0, -1);
  return s;
}

/** Every headline is read again on each refresh, so its words are kept. */
const read = new Map<string, string[]>();
const READ_MOST = 6000;

function tokens(title: string): string[] {
  let words = read.get(title);
  if (!words) {
    if (read.size >= READ_MOST) read.clear();
    read.set(title, (words = significant(title)));
  }
  return words;
}

/** What a headline is about: its significant words, each in one agreed form. */
function significant(title: string): string[] {
  const text = plain(
    title
      .replace(/\bU\.?S\.?(A\.?)?(?![a-z])/g, ' america ')
      .replace(/\bU\.?K\.?(?![a-z])/g, ' britain ')
      .replace(/[\u2018\u2019'](s|S)\b/g, '')
      .replace(/[\u2018\u2019'\u201c\u201d"]/g, ''),
  );
  const out = new Set<string>();
  for (const w of text.replace(/[^a-z0-9]+/g, ' ').split(' ')) {
    if (w.length < 3 && !/^\d\d$/.test(w)) continue;
    if (STOPWORDS.has(w)) continue;
    out.add(NATIONS.get(w) ?? SAME.get(w) ?? stem(w));
  }
  return [...out];
}

/** Small stable hash, used for ids that survive cache rebuilds. */
export function hash(input: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (((h2 >>> 0) * 4294967296 + (h1 >>> 0)) >>> 0).toString(36) + (h2 >>> 0).toString(36);
}

/**
 * How alike two headlines must be, from 0 to 1, to be one event.
 *
 * Set by reading every group it made from a week of the live feed. A wrong
 * merge is worse than a missed one, because it claims a confirmation that does
 * not exist, so the two cases that go wrong most have to be closer still:
 * headlines placed in different countries, and two from one owner, which are
 * more often a series ("The Guardian view on...") than one event told twice.
 */
const MERGE_AT = 0.42;
const MERGE_ABROAD_AT = 0.62;
const MERGE_SAME_OWNER_AT = 0.5;
/** Between two whole groups, where one wrong step carries everything with it. */
const MERGE_GROUPS_AT = 0.46;

/** Items this far apart in time are different events even if worded alike. */
const MERGE_WINDOW_MS = 36 * 60 * 60 * 1000;

/**
 * A headline shorter than this many telling words is compared as though it had
 * them. Otherwise two or three words are enough to match anything that
 * mentions them.
 */
const SHORT = 5;

interface Cluster {
  members: NewsItem[];
  /** Every member's words added up, so what they all say counts for most. */
  vector: Map<string, number>;
  /** The square of its length. */
  square: number;
  newestMs: number;
  countries: Set<string>;
  owners: Set<string>;
}

/**
 * Compares by the cosine between headlines, each word weighted by how rare it
 * is in the week's news: "Ebola" and "Eastwood" identify a story, "minister"
 * does not.
 */
export function clusterStories(items: NewsItem[]): Story[] {
  // Newest first, so each cluster is seeded by its latest headline and that
  // headline is the one the story carries.
  const sorted = [...items].sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt));
  const words = sorted.map((item) => tokens(item.title));
  const seen = new Map<string, number>();
  for (const list of words) for (const w of list) seen.set(w, (seen.get(w) ?? 0) + 1);
  // With only a handful of items every word looks common, hence the minimum.
  const total = Math.max(sorted.length, 1000);
  const rarity = (times: number) => Math.log(1 + total / times);
  const shortest = SHORT * rarity(12) ** 2;

  const singles = sorted.map((item, n): Cluster => {
    const vector = new Map(words[n]!.map((w) => [w, rarity(seen.get(w)!)]));
    const named = words[n]!.filter((w) => w.startsWith('@')).map((w) => w.slice(1));
    return {
      members: [item],
      vector,
      square: Math.max(shortest, squared(vector)),
      newestMs: Date.parse(item.publishedAt),
      countries: new Set([...item.countries, ...named]),
      owners: new Set([item.outlet.owner]),
    };
  });
  // Twice, because two clusters can start on either side of an event before the
  // headline that joins them arrives.
  return merge(merge(singles), MERGE_GROUPS_AT).map(toStory);
}

/** Folds each cluster into the earlier one it is most like, if any is close enough. */
function merge(from: Cluster[], at = MERGE_AT): Cluster[] {
  const clusters: Cluster[] = [];
  /*
   * From each word to the clusters containing it, so a cluster is compared
   * only with those it shares a word with, and the products add up on the way.
   */
  const index = new Map<string, number[]>();
  const file = (word: string, cluster: number) => {
    const list = index.get(word);
    if (list) list.push(cluster);
    else index.set(word, [cluster]);
  };
  /** Per earlier cluster, for the one in hand. Zeroed after use. */
  const product = new Float64Array(from.length);
  const shared = new Uint16Array(from.length);

  for (const next of from) {
    const candidates: number[] = [];
    for (const [word, weight] of next.vector) {
      for (const c of index.get(word) ?? []) {
        if (!shared[c]) candidates.push(c);
        shared[c]! += 1;
        product[c]! += weight * clusters[c]!.vector.get(word)!;
      }
    }

    let best = -1;
    let bestScore = 0;
    for (const c of candidates) {
      const cluster = clusters[c]!;
      const score = product[c]! / Math.sqrt(next.square * cluster.square);
      const words = shared[c]!;
      product[c] = shared[c] = 0;
      if (words < 2 || score <= bestScore || Math.abs(cluster.newestMs - next.newestMs) > MERGE_WINDOW_MS) continue;
      const abroad = next.countries.size > 0 && cluster.countries.size > 0 && ![...next.countries].some((x) => cluster.countries.has(x));
      const sameOwner = cluster.owners.size === 1 && next.owners.size === 1 && [...next.owners].every((o) => cluster.owners.has(o));
      if (score < (abroad ? MERGE_ABROAD_AT : sameOwner ? MERGE_SAME_OWNER_AT : at)) continue;
      best = c;
      bestScore = score;
    }

    if (best < 0) {
      const id = clusters.push(next) - 1;
      for (const word of next.vector.keys()) file(word, id);
      continue;
    }
    const into = clusters[best]!;
    into.members.push(...next.members);
    for (const x of next.owners) into.owners.add(x);
    for (const x of next.countries) into.countries.add(x);
    for (const [word, weight] of next.vector) {
      const was = into.vector.get(word);
      if (was === undefined) file(word, best);
      into.vector.set(word, (was ?? 0) + weight);
    }
    into.square = squared(into.vector);
  }

  return clusters;
}

const squared = (vector: Map<string, number>): number => {
  let sum = 0;
  for (const v of vector.values()) sum += v * v;
  return sum;
};

function toStory(cluster: { members: NewsItem[] }): Story {
  const members = cluster.members;
  const byTime = [...members].sort(
    (a, b) => Date.parse(a.publishedAt) - Date.parse(b.publishedAt),
  );
  const earliest = byTime[0]!;
  const latest = byTime[byTime.length - 1]!;

  // Prefer a text-news member as the canonical item, so a story's main link
  // is an article rather than a Reddit thread or a video.
  const primary = members.find((m) => m.sourceType === 'news') ?? earliest;

  /*
   * Independence rule. Only text news counts towards confirmation, and only
   * one vote per ownership group: outlets under a single owner, and wire copy
   * reprinted across a group, are not corroboration. Reddit is discussion and
   * TV entries are broadcast records; neither ever raises confidence.
   */
  const newsOwners = new Set(
    members.filter((m) => m.sourceType === 'news').map((m) => m.outlet.owner),
  );
  const confidence: Story['confidence'] = newsOwners.size >= 2 ? 'confirmed' : 'single-source';

  const countries = [...new Set(members.flatMap((m) => m.countries))];
  const primaryCountries = [
    ...new Set(members.map((m) => m.primaryCountry).filter((c): c is string => c !== null)),
  ];
  const categories = [...new Set(members.flatMap((m) => m.categories))];

  /*
   * Relevance blends breadth with recency: how many independent owners carried
   * it, decayed by age with a 12-hour half-life. A story everyone ran an hour
   * ago outranks one a single outlet ran yesterday.
   */
  const ageHours = (Date.now() - Date.parse(latest.publishedAt)) / 3_600_000;
  const recency = Math.pow(0.5, Math.max(0, ageHours) / 12);
  const relevance = Number(((newsOwners.size + 1) * recency).toFixed(4));

  // The first member this app saw. Ties (a first fill sees everything at once)
  // break on publication time and then id, so the choice is deterministic.
  const seen = (i: NewsItem) => i.seenAt ?? i.publishedAt;
  const first = members.reduce((a, b) => {
    const [sa, sb] = [seen(a), seen(b)];
    if (sa !== sb) return sa < sb ? a : b;
    if (a.publishedAt !== b.publishedAt) return a.publishedAt < b.publishedAt ? a : b;
    return a.id < b.id ? a : b;
  });

  return {
    id: first.id,
    title: primary.title,
    primary,
    items: [...members].sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt)),
    countries,
    primaryCountries,
    categories,
    outletCount: newsOwners.size,
    latestAt: latest.publishedAt,
    firstSeenAt: earliest.publishedAt,
    addedAt: seen(first),
    confidence,
    relevance,
  };
}

/** Distinct ownership groups among a story's text-news members. */
export function independentOwners(story: Story): string[] {
  return [
    ...new Set(story.items.filter((i) => i.sourceType === 'news').map((i) => i.outlet.owner)),
  ];
}
