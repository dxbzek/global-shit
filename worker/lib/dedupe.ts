import { fold } from '../../shared/fold';
import { placeKey } from '../../shared/live';
import type { NewsItem, Place, Story } from '../types';
import { COUNTRY_LIST } from './countries.generated';
import { ownerCounted, wasSearched } from './outlets';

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

/**
 * Names of more than one word, as one. Otherwise "Tel Aviv" is two shared
 * words, which is enough to call any two headlines about the city one story.
 */
const NAMES = new Map<string, string>();
for (const c of COUNTRY_LIST) {
  for (const name of [...c.match.names, ...c.match.demonyms]) {
    const w = plain(name).replace(/[^a-z]+/g, ' ').trim();
    if (w.includes(' ') && !NAMES.has(w)) NAMES.set(w, `@${c.iso2}`);
  }
}
for (const name of [
  'tel aviv', 'new york', 'los angeles', 'black sea', 'red sea', 'west bank', 'middle east',
  'wall street', 'prime minister', 'rio de janeiro',
  'buenos aires', 'cape town', 'el nino', 'foreign minister', 'defence minister', 'defense minister',
]) {
  if (!NAMES.has(name)) NAMES.set(name, name === 'prime minister' ? 'pm' : name.replace(/^defense/, 'defence').replace(/ /g, '_'));
}
const NAMED = new RegExp(`\\b(?:${[...NAMES.keys()].sort((a, b) => b.length - a.length).join('|')})\\b`, 'g');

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

/** Every text is read again on each refresh, so its words are kept. */
const read = new Map<string, string[]>();
const READ_MOST = 20_000;

function tokens(text: string): string[] {
  let words = read.get(text);
  if (!words) {
    if (read.size >= READ_MOST) read.clear();
    read.set(text, (words = significant(text)));
  }
  return words;
}

/** Enough of a summary to say who, what and where. The rest is background. */
const SUMMARY_READ = 320;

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
  const joined = text.replace(/[^a-z0-9]+/g, ' ').replace(NAMED, (name) => {
    const one = NAMES.get(name)!;
    if (one[0] !== '@' && !one.includes('_')) return one;
    out.add(one);
    return ' ';
  });
  for (const w of joined.split(' ')) {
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
/**
 * What the summaries say, as evidence for or against. Headlines about one
 * event often share few words ("Inside Trump's $25m deal", "Trump sells Red
 * Cross headquarters") and headlines about two can share many, so a pair
 * whose summaries are more alike than usual may join on less, and one whose
 * summaries have nothing in common needs more.
 */
const SUMMARY_WEIGHT = 0.6;
const SUMMARY_USUAL = 0.2;
const SUMMARY_MOST = 0.15;
/** However alike the summaries, the headlines have to be at least this close. */
const HEADLINES_AT_LEAST = 0.27;
const MERGE_ABROAD_AT = 0.62;
const MERGE_SAME_OWNER_AT = 0.5;
/** Between two whole groups, where one wrong step carries everything with it. */
const MERGE_GROUPS_AT = 0.46;
/** And more so when both have several reports: two such stories from one war are rarely the same one. */
const MERGE_LARGE_AT = 0.55;
const LARGE = 3;
/** The markets report an outlet runs each day says much the same every time. */
const MERGE_DAILY_AT = 0.9;
const DAILY = /\b(?:shares|stocks|dollar|won|yen|rupee|index)\b.*\b(?:opens?|close[sd]?|ends?|higher|lower|up|down)\b/i;

/** Below this, a headline is taken out of a group it was put in. */
const STAYS_AT = 0.36;

/** With this many reports, what a story is about is settled, and one more claims nothing new. */
const ESTABLISHED = 6;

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
  /** Each headline on its own, so one that does not belong can be taken out. */
  parts: Cluster[];
  /** Every member's words added up, so what they all say counts for most. */
  vector: Map<string, number>;
  /** The square of its length. */
  square: number;
  /** The same for headline and summary together. Empty where nobody gave one. */
  body: Map<string, number>;
  bodySquare: number;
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
  const bodies = sorted.map((item, n) =>
    item.summary ? [...new Set([...words[n]!, ...tokens(item.summary.slice(0, SUMMARY_READ))])] : [],
  );
  const inBodies = new Map<string, number>();
  for (const list of bodies) for (const w of list) inBodies.set(w, (inBodies.get(w) ?? 0) + 1);

  const singles = sorted.map((item, n): Cluster => single(item, n));
  function single(item: NewsItem, n: number): Cluster {
    const vector = new Map(words[n]!.map((w) => [w, rarity(seen.get(w)!)]));
    const body = new Map(bodies[n]!.map((w) => [w, rarity(inBodies.get(w)!)]));
    const named = words[n]!.filter((w) => w.startsWith('@')).map((w) => w.slice(1));
    return {
      members: [item],
      parts: [],
      vector,
      square: Math.max(shortest, squared(vector)),
      body,
      bodySquare: Math.max(shortest * 2, squared(body)),
      newestMs: Date.parse(item.publishedAt),
      countries: new Set([...item.countries, ...named]),
      owners: new Set([item.outlet.owner]),
    };
  }
  // Twice, because two clusters can start on either side of an event before the
  // headline that joins them arrives.
  // The copies come first, and once more for any that were taken out on the way.
  return reunite(adopt(sift(settle(merge(sift(merge(reunite(singles))), MERGE_GROUPS_AT))))).map(toStory);
}

/** A headline of fewer telling words than this can be the same by chance, or every day. */
const COPY_WORDS = 4;
/** An outlet that prints its own headline again this much later has something new under it. */
const REPRINT_MS = MERGE_WINDOW_MS / 3;

/** A headline as it can be compared letter by letter, or null where being the same says nothing. */
function wording(title: string): string | null {
  if (tokens(title).length < COPY_WORDS || DAILY.test(title)) return null;
  return plain(title).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

/**
 * Puts reports under the very same headline together. They are one agency's
 * text in several papers, and where its words are in the news all week
 * ("Israeli strikes in Gaza kill eight people"), rarity alone keeps them apart.
 */
function reunite(clusters: Cluster[]): Cluster[] {
  const holding = new Map<string, Cluster[]>();
  const out: Cluster[] = [];
  const near = (a: NewsItem, b: NewsItem) =>
    Math.abs(Date.parse(a.publishedAt) - Date.parse(b.publishedAt)) <= (a.outlet.owner === b.outlet.owner ? REPRINT_MS : MERGE_WINDOW_MS);
  for (const cluster of [...clusters].sort((a, b) => b.members.length - a.members.length || b.newestMs - a.newestMs)) {
    const worded = new Set(cluster.members.map((m) => wording(m.title)));
    const [key] = worded;
    const twin = worded.size === 1 && key
      ? holding.get(key)?.find((other) => other.members.some((m) => wording(m.title) === key && near(m, cluster.members[0]!)))
      : undefined;
    if (twin) {
      join(twin, cluster).newestMs = Math.max(twin.newestMs, cluster.newestMs);
      continue;
    }
    const kept = cluster.parts.length ? cluster : alone(cluster);
    out.push(kept);
    for (const words of worded) {
      if (!words) continue;
      const others = holding.get(words);
      if (others) others.push(kept);
      else holding.set(words, [kept]);
    }
  }
  return out;
}

/**
 * Compares the groups with each other until none join. One attack can start as
 * four groups, and each joins only the one it is most like.
 */
function settle(clusters: Cluster[]): Cluster[] {
  const single = clusters.filter((c) => c.members.length < 2);
  let groups = clusters.filter((c) => c.members.length > 1);
  for (let before = Infinity; groups.length < before; ) {
    before = groups.length;
    groups = merge(groups, MERGE_GROUPS_AT);
  }
  return [...groups, ...single];
}

/**
 * Takes out headlines that have less to do with the rest of their group than
 * they seemed to when it was small. "Russian forces attack Kyiv with ballistic
 * missiles" is a fair match for "Ukraine's own ballistic missile hits a target"
 * until five more reports of the second arrive.
 */
function sift(clusters: Cluster[]): Cluster[] {
  const out: Cluster[] = [];
  for (const cluster of clusters) {
    const strays = cluster.parts.length < 3 ? [] : cluster.parts.filter((part) => belongs(part, cluster) < STAYS_AT);
    if (!strays.length || strays.length > cluster.parts.length / 2) {
      out.push(cluster);
      continue;
    }
    const [first, ...rest] = cluster.parts.filter((part) => !strays.includes(part));
    out.push(rest.reduce(join, alone(first!)), ...strays.map(alone));
  }
  return out;
}

/**
 * Gives each report still on its own a last look at the large groups. While
 * those were forming, the few headlines they had may not have been its like:
 * "Russian missiles slam Ukraine before Christmas ceasefire" was compared with
 * four about the ceasefire, before the forty about the missiles joined them.
 */
function adopt(clusters: Cluster[]): Cluster[] {
  const known = clusters.filter((c) => c.members.length >= ESTABLISHED);
  const taken = new Map<Cluster, Cluster>();
  for (const one of clusters) {
    if (one.members.length > 1 || DAILY.test(one.members[0]!.title)) continue;
    let best = MERGE_AT;
    for (const group of known) {
      if (Math.abs(group.newestMs - one.newestMs) > MERGE_WINDOW_MS) continue;
      if (one.countries.size && group.countries.size && ![...one.countries].some((x) => group.countries.has(x))) continue;
      let product = 0;
      let shared = 0;
      for (const [word, weight] of one.vector) {
        const theirs = group.vector.get(word);
        if (theirs === undefined) continue;
        product += weight * theirs;
        shared += 1;
      }
      const headlines = product / Math.sqrt(one.square * group.square);
      if (shared < 2 || headlines < HEADLINES_AT_LEAST) continue;
      const score = headlines + summaries(one, group);
      if (score < best) continue;
      best = score;
      taken.set(one, group);
    }
  }
  for (const [one, group] of taken) join(group, one);
  return clusters.filter((c) => !taken.has(c));
}

/** How alike one report is to the others in its group. */
const belongs = (part: Cluster, cluster: Cluster) => typical(part, cluster) + summaries(part, cluster);

/** The same for its headline alone. */
function typical(part: Cluster, cluster: Cluster): number {
  let product = 0;
  let square = cluster.square;
  for (const [word, weight] of part.vector) {
    const others = cluster.vector.get(word)! - weight;
    product += weight * others;
    square += others ** 2 - (others + weight) ** 2;
  }
  return product / Math.sqrt(part.square * Math.max(square, part.square));
}

/** A copy that can be added to without changing the headline it was made from. */
const alone = (part: Cluster): Cluster => ({
  ...part,
  members: [...part.members],
  parts: [part],
  vector: new Map(part.vector),
  body: new Map(part.body),
  countries: new Set(part.countries),
  owners: new Set(part.owners),
});

/** Adds one cluster to another, and returns it. */
function join(into: Cluster, next: Cluster): Cluster {
  into.members.push(...next.members);
  into.parts.push(...(next.parts.length ? next.parts : [next]));
  for (const x of next.owners) into.owners.add(x);
  for (const x of next.countries) into.countries.add(x);
  for (const [word, weight] of next.vector) into.vector.set(word, (into.vector.get(word) ?? 0) + weight);
  into.square = squared(into.vector);
  for (const [word, weight] of next.body) into.body.set(word, (into.body.get(word) ?? 0) + weight);
  if (next.body.size) into.bodySquare = squared(into.body);
  return into;
}

/** Folds each cluster into a newer one it is most like, if any is close enough. */
function merge(unsorted: Cluster[], at = MERGE_AT): Cluster[] {
  // Newest first, so a cluster too new for the one in hand is too new for all
  // that follow, and is never looked at again. Most of a week is.
  const from = [...unsorted].sort((a, b) => b.newestMs - a.newestMs);
  const clusters: Cluster[] = [];
  /*
   * From each word to the clusters containing it, so a cluster is compared
   * only with those it shares a word with, and the products add up on the way.
   */
  const index = new Map<string, { list: number[]; from: number }>();
  const file = (word: string, cluster: number) => {
    const entry = index.get(word);
    if (entry) entry.list.push(cluster);
    else index.set(word, { list: [cluster], from: 0 });
  };
  const tooNew = (c: number, next: Cluster) => clusters[c]!.newestMs - next.newestMs > MERGE_WINDOW_MS;
  /** Per earlier cluster, for the one in hand. Zeroed after use. */
  const product = new Float64Array(from.length);
  const shared = new Uint16Array(from.length);

  for (const next of from) {
    const candidates: number[] = [];
    for (const [word, weight] of next.vector) {
      const entry = index.get(word);
      if (!entry) continue;
      const { list } = entry;
      while (entry.from < list.length && tooNew(list[entry.from]!, next)) entry.from += 1;
      for (let i = entry.from; i < list.length; i++) {
        const c = list[i]!;
        if (!shared[c]) candidates.push(c);
        shared[c]! += 1;
        product[c]! += weight * clusters[c]!.vector.get(word)!;
      }
    }

    let best = -1;
    let bestScore = 0;
    for (const c of candidates) {
      const cluster = clusters[c]!;
      const headlines = product[c]! / Math.sqrt(next.square * cluster.square);
      const words = shared[c]!;
      product[c] = shared[c] = 0;
      if (words < 2 || headlines < HEADLINES_AT_LEAST) continue;
      const score = headlines + summaries(next, cluster);
      if (score <= bestScore || tooNew(c, next)) continue;
      const abroad = next.countries.size > 0 && cluster.countries.size > 0 && ![...next.countries].some((x) => cluster.countries.has(x));
      const sameOwner = cluster.owners.size === 1 && next.owners.size === 1 && [...next.owners].every((o) => cluster.owners.has(o));
      const daily = sameOwner && DAILY.test(next.members[0]!.title);
      const large = Math.min(next.members.length, cluster.members.length) >= LARGE;
      const needs = daily ? MERGE_DAILY_AT : abroad ? MERGE_ABROAD_AT : sameOwner ? MERGE_SAME_OWNER_AT : large ? MERGE_LARGE_AT : at;
      if (score < needs) continue;
      best = c;
      bestScore = score;
    }

    if (best < 0) {
      const id = clusters.push(next.parts.length ? next : alone(next)) - 1;
      for (const word of next.vector.keys()) file(word, id);
      continue;
    }
    const into = clusters[best]!;
    for (const word of next.vector.keys()) if (!into.vector.has(word)) file(word, best);
    join(into, next);
  }

  return clusters;
}

/** What the summaries add to how alike two clusters' headlines are, or take away. */
function summaries(a: Cluster, b: Cluster): number {
  if (!a.body.size || !b.body.size) return 0;
  const [small, large] = a.body.size < b.body.size ? [a, b] : [b, a];
  let product = 0;
  for (const [word, weight] of small.body) product += weight * (large.body.get(word) ?? 0);
  const alike = product / Math.sqrt(a.bodySquare * b.bodySquare);
  return Math.max(-SUMMARY_MOST, Math.min(SUMMARY_MOST, SUMMARY_WEIGHT * (alike - SUMMARY_USUAL)));
}

const squared = (vector: Map<string, number>): number => {
  let sum = 0;
  for (const v of vector.values()) sum += v * v;
  return sum;
};

/** How far back from the newest report the headline may be taken, so it stays current. */
const LEAD_WINDOW_MS = 12 * 60 * 60 * 1000;
/** Headlines that ask or explain, rather than say what happened. */
const EXPLAINS = /^(?:\W*)(?:what|why|how|who|inside|opinion|watch|analysis|live)\b|\?\W*$|\bwhat to know\b|\blive updates?\b|\blatest:|\bkey takeaways\b|\bas it happened\b/i;

/**
 * The report whose headline says best what the group is about. Taking the
 * newest gave a story told by fifteen outlets the headline of whichever came
 * last, often a reaction or a side of it.
 */
function lead(cluster: Cluster): NewsItem | undefined {
  const reports = cluster.parts.filter((p) => p.members[0]!.sourceType === 'news');
  // An outlet's own words before this app's translation of another's.
  const untranslated = reports.filter((p) => !p.members[0]!.original);
  const news = untranslated.length ? untranslated : reports;
  if (news.length < 3) return news[0]?.members[0];
  const newest = Math.max(...news.map((p) => p.newestMs));
  let best = news[0]!;
  let most = -Infinity;
  for (const part of news) {
    if (newest - part.newestMs > LEAD_WINDOW_MS) continue;
    const fits = typical(part, cluster) - (EXPLAINS.test(part.members[0]!.title) ? 0.3 : 0);
    if (fits > most) [best, most] = [part, fits];
  }
  return best.members[0];
}

/** The share of a story's reports that must name a country for it to be about that one. */
const NAMED_BY = 0.2;

function toStory(cluster: Cluster): Story {
  const members = cluster.members;
  const byTime = [...members].sort(
    (a, b) => Date.parse(a.publishedAt) - Date.parse(b.publishedAt),
  );
  const earliest = byTime[0]!;
  // When a search found a report is not when anything happened.
  const latest = byTime.filter((m) => !wasSearched(m.via)).at(-1) ?? byTime.at(-1)!;

  // Prefer a text-news member as the canonical item, so a story's main link
  // is an article rather than a video.
  const primary = lead(cluster) ?? earliest;

  /*
   * Independence rule. Only text news counts towards confirmation, and only
   * one vote per ownership group: outlets under a single owner, and wire copy
   * reprinted across a group or under the same headline, are not corroboration.
   * TV entries are broadcast records, which never raise confidence.
   */
  const newsOwners = voices(members).owners;
  const confidence: Story['confidence'] = newsOwners.size >= 2 ? 'confirmed' : 'single-source';

  // What the report it is shown under names, then what a good part of the others
  // do. One report in forty of the missiles on Kyiv said what Ottawa thought of
  // them, and they led the news from Canada.
  const naming = new Map<string, number>();
  for (const c of members.flatMap((m) => m.countries)) naming.set(c, (naming.get(c) ?? 0) + 1);
  const often = [...naming].filter(([, n]) => n >= members.length * NAMED_BY).sort((a, b) => b[1] - a[1]);
  const countries = [...new Set([...primary.countries, ...often.map(([c]) => c)])];
  const primaryCountries = [
    ...new Set(members.map((m) => m.primaryCountry).filter((c): c is string => c !== null)),
  ];
  const place = placeOf(members, primary, countries);

  // A story is about whatever its reports are about, but it is good news only by
  // the headline it is shown under: one report in forty said the truce had begun,
  // and "missile attacks kill at least 20" was filed as good news for it.
  const categories = [...new Set(members.flatMap((m) => m.categories.filter((c) => c !== 'good' || m === primary)))];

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
    place,
    categories,
    outletCount: newsOwners.size,
    latestAt: latest.publishedAt,
    firstSeenAt: earliest.publishedAt,
    addedAt: seen(first),
    confidence,
    relevance,
  };
}

/**
 * The city most of the reports that name one put it in. The report the story is
 * shown under has the last word between two, and one in a country the story is
 * not filed under is some other matter that a report brought up. Half of them
 * have to say so where that report names no such country, or a spot of its own:
 * a drone sent towards Riyadh and gains in Taiz were each in a few of the
 * reports of the ship struck at Yemen's Ras Isa port.
 */
const OWN_SPOT =
  /(?:\p{Lu}[\p{L}'’-]+\s+){1,3}(?:(?:[Ii]nternational\s+)?[Aa]irport|[Aa]irbase|[Pp]ort|[Rr]efinery|[Oo]il\s*(?:field|terminal|port)|[Oo]ilfield|[Tt]erminal|[Ii]sland|[Dd]am|[Cc]rossing)(?!\p{L})/u;

function placeOf(members: readonly NewsItem[], primary: NewsItem, countries: readonly string[]): Place | null {
  const votes = new Map<string, { place: Place; votes: number }>();
  for (const { place, id } of members) {
    if (!place || !countries.includes(place.iso2)) continue;
    const known = votes.get(placeKey(place)) ?? { place, votes: 0 };
    known.votes += id === primary.id ? 1.5 : 1;
    votes.set(placeKey(place), known);
  }
  let best: { place: Place; votes: number } | null = null;
  for (const v of votes.values()) if (!best || v.votes > best.votes) best = v;
  const theirs = best && primary.countries.includes(best.place.iso2);
  const ownSpot = best && OWN_SPOT.test(primary.title) && !fold(primary.title).includes(fold(best.place.name));
  const enough = theirs && !ownSpot ? NAMED_BY : 0.5;
  return best && best.votes >= members.length * enough ? best.place : null;
}

/**
 * Who among these said it for themselves. One that only has a headline another
 * had before, word for word, passes on the same agency's text.
 */
function voices(items: readonly NewsItem[]): { owners: Set<string>; copies: number } {
  let copies = 0;
  const owners = new Set<string>();
  const said = new Map<string, string>();
  for (const item of [...items].sort((a, b) => Date.parse(a.publishedAt) - Date.parse(b.publishedAt))) {
    if (item.sourceType !== 'news') continue;
    const owner = ownerCounted(item.outlet);
    const words = wording(item.title);
    if (words && (said.get(words) ?? owner) !== owner) {
      copies += 1;
      continue;
    }
    if (words) said.set(words, owner);
    owners.add(owner);
  }
  return { owners, copies };
}

/** Distinct ownership groups among a story's text-news members, without those that only reprint. */
export function independentOwners(story: Story): { owners: string[]; copies: number } {
  const { owners, copies } = voices(story.items);
  return { owners: [...owners], copies };
}
