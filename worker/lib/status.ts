import type { ConflictRecord, ConflictStatus, NewsItem, Provenance, Story } from '../types';
import { COUNTRY_LIST } from './countries.generated';
import { activeHostilityTerms } from './categorize';
import { knownFirst, ownerCounted } from './outlets';
import { whereFighting } from './where';

/**
 * Derives each country's conflict status.
 *
 * The rule, which the UI states next to every coloured country:
 *
 *   dataset     a named conflict dataset (UCDP) records enough deaths there,
 *               or by its government. See lib/conflicts.ts.
 *   two-outlet  two or more independently owned news outlets reported fighting
 *               there in the last 7 days. One incident is tension; a second,
 *               or a very large one, conflict.
 *
 * Where both say something, the graver one holds: a dataset is a month or two
 * behind, so it cannot know of a war that began since, and the press passes
 * over wars that the dataset goes on counting.
 *
 *   none        neither. The country is shown as "no data", never as at peace
 *               by assumption.
 *
 * Nothing here draws on prior knowledge of who is at war. A country with no
 * supporting evidence gets no status, which is the honest answer.
 */

/** Stories mentioning conflict terms count towards the two-outlet rule. */
const CONFLICT_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Bands over the evidence, not claims of their own.
 *
 * These measure how widely and how heavily independent outlets are reporting
 * active hostilities, which is evidence strength - not a measurement of a
 * war's intensity, which this app cannot observe. The UI always shows the
 * underlying outlet count and the stories behind a band.
 *
 * Two independently owned outlets is the floor for any status at all. In live
 * data that floor is what separates genuine
 * conflict reporting from metaphor: "fighting for its economic life" and
 * 'coup' in scare quotes each appeared in exactly one outlet.
 */
const WAR_OWNER_FLOOR = 6;
/**
 * Counted in reports, one per owner per story, so that recognising eight
 * reports as one event does not make a war look smaller.
 */
const WAR_REPORT_FLOOR = 8;
/**
 * How many owners' headlines have to call it a war. Breadth alone said how
 * much of the world's press was watching: with a hundred and fifty outlets
 * read, two air strikes on one country passed any count that Sudan's war
 * could reach.
 */
const WAR_NAMED_FLOOR = 3;
/*
 * Two independently owned outlets reporting active hostilities is the bar for
 * any status at all. When everything they report is one incident, it is tension
 * until there is a second, unless so many report it that it can only be large:
 * a missile intercepted over Kuwait, or a drone that hits a ship off Romania,
 * does not put a country in a conflict. Nor does any number of them at sea, or
 * told only in words that fit a crime as well as a war, such as "gunmen".
 */
const CONFLICT_STORY_FLOOR = 2;
const MAYBE_CRIME = new Set(['gunmen', 'massacre', 'clashes', 'siege', 'besieged', 'atrocities']);
/** Ships are hit off countries that nobody is fighting in. */
const AT_SEA = /\b(?:tankers?|vessels?|ships?|boats?|freighters?|trawlers?)\b|\b(?:gulf|strait) of [A-Z]/i;
const MIN_INDEPENDENT_OWNERS = 2;

/*
 * Every report is read by its own headline. A story takes its newest one, which
 * may say nothing of the fighting the others describe.
 *
 * Status is attributed to the country the headline places the fighting in, or
 * failing that to its PRIMARY country: the leading one it names. Using the whole match list, even trimmed to the
 * first two, attributed hostilities to the wrong place - "Evacuated Ukrainians
 * from Russian-occupied Oleshky arrive in Belarus" made Belarus a conflict
 * zone, and a story about people killed in Ethiopia did the same to France,
 * which was only named in the summary.
 */

export interface StatusInput {
  /** Conflict dataset rows, keyed by ISO alpha-2. Empty when none was read. */
  datasetByCountry: Map<string, ConflictRecord>;
  /** Every story in the cache, used for the two-outlet fallback. */
  stories: Story[];
  /**
   * Set when a conflict dataset was fetched successfully and is global in
   * coverage. Only then can a country's absence from it be read as "no active
   * conflict", which is the only way this app will show "at peace".
   *
   * Without a dataset, a quiet country is 'unknown' / "No confirmed conflict" rather than
   * at peace: an absence of reporting is not evidence of peace.
   */
  datasetCoversWorld: boolean;
  /** Countries it says too much of to call them at peace, and too little for a status. */
  unsettled?: Set<string>;
  /** Dataset identity, used in the provenance line on peaceful countries. */
  datasetProvenance?: Provenance;
  /** Epoch ms the reporting window is measured back from. */
  now?: number;
}

export interface StatusResult {
  iso2: string;
  status: ConflictStatus;
  basis: ConflictRecord['basis'];
  /** The rows or stories that justify the status. */
  evidence: Provenance[];
  /** Plain-language statement of the rule that produced this status. */
  reason: string;
  /** Confirmed conflict stories in the window. */
  conflictStories: number;
}

/** What is reported about one country. */
interface Coverage {
  owners: Set<string>;
  stories: Set<string>;
  /** The newest report per owner per story. */
  reports: Map<string, NewsItem>;
  terms: Set<string>;
  /** Owners whose headlines call it a war. */
  callItWar: Set<string>;
  /** Stories of armed force used in the country itself. */
  armed: Set<string>;
  /** Whether any of it happened on land. */
  ashore: boolean;
}

/** Every news report in the window. TV is never evidence. */
function* reports(stories: Story[], cutoff: number): Generator<[Story, NewsItem]> {
  for (const story of stories) {
    for (const item of story.items) {
      if (item.sourceType === 'news' && Date.parse(item.publishedAt) >= cutoff) yield [story, item];
    }
  }
}

function record(into: Map<string, Coverage>, iso2: string, story: Story, item: NewsItem, terms: string[] = []): void {
  let c = into.get(iso2);
  if (!c) into.set(iso2, (c = { owners: new Set(), stories: new Set(), reports: new Map(), terms: new Set(), callItWar: new Set(), armed: new Set(), ashore: false }));
  const owner = ownerCounted(item.outlet);
  c.owners.add(owner);
  c.stories.add(story.id);
  const key = `${story.id} ${owner}`;
  // Items come newest first, so the first is the one to keep.
  if (!c.reports.has(key)) c.reports.set(key, item);
  for (const term of terms) c.terms.add(term);
  if (terms.includes('war')) c.callItWar.add(owner);
  if (AT_SEA.test(item.title)) return;
  c.ashore = true;
  if (terms.some((t) => !MAYBE_CRIME.has(t))) c.armed.add(story.id);
}

/** The reports behind a status, newest first. */
const cite = (c: Coverage, most: number): Provenance[] =>
  [...c.reports.values()]
    .sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt))
    .slice(0, most)
    .map((item) => ({ source: `${item.outlet.name}: ${item.title}`, url: item.url, retrievedAt: item.publishedAt }));

export function deriveStatuses(input: StatusInput): Map<string, StatusResult> {
  const { datasetByCountry, stories, datasetCoversWorld, unsettled, datasetProvenance, now = Date.now() } = input;
  const out = new Map<string, StatusResult>();

  /*
   * --- Pass 1: the two-independent-outlet rule --------------------------
   *
   * The rule as specified is that at least two independent outlets support
   * the status. An earlier version required two independent outlets on the
   * *same* clustered story, and then two such stories; that is a far higher
   * bar than asked for, and with the working feed list it produced a status
   * for no country at all - every country on the globe read as unknown.
   *
   * What counts here is distinct independently owned outlets reporting
   * active hostilities involving the country, across the window. A story
   * qualifies only when its HEADLINE carries an active-hostility term and the
   * country is a leading match, so arms sales, defence policy, war history
   * and political metaphor do not colour a country as a war zone.
   */
  const cutoff = now - CONFLICT_WINDOW_MS;

  const perCountry = new Map<string, Coverage>();

  for (const [story, item] of reports(stories, cutoff)) {
    const terms = activeHostilityTerms(item.title);
    if (!terms.length) continue;

    const where = whereFighting(item.title, item.primaryCountry, terms);
    for (const iso2 of where) record(perCountry, iso2, story, item, terms);
  }

  for (const [iso2, ev] of perCountry) {
    if (ev.owners.size < MIN_INDEPENDENT_OWNERS) continue;

    const war = ev.owners.size >= WAR_OWNER_FLOOR && ev.reports.size >= WAR_REPORT_FLOOR && ev.callItWar.size >= WAR_NAMED_FLOOR;
    const several = ev.armed.size >= CONFLICT_STORY_FLOOR || (ev.armed.size > 0 && ev.owners.size >= WAR_OWNER_FLOOR);
    const status: ConflictStatus = war ? 'war' : several ? 'conflict' : 'tension';

    const outletList = knownFirst(ev.owners).slice(0, 4).join(', ');
    const termList = [...ev.terms].slice(0, 4).join(', ');

    out.set(iso2, {
      iso2,
      status,
      basis: 'two-outlet',
      evidence: cite(ev, 8),
      reason:
        `${ev.owners.size} separately owned outlets (${outletList}${ev.owners.size > 4 ? ' and others' : ''}) ` +
        `reported fighting involving this country in ${ev.stories.size} ` +
        `${ev.stories.size === 1 ? 'story' : 'stories'} over the last 7 days. Their headlines mention: ` +
        `${termList}. ` +
        (war ? `${ev.callItWar.size} of them call it a war. ` : status !== 'tension' ? '' : ev.ashore ? 'That is too little to call it a conflict yet. ' : 'It was ships that were hit, which does not put the country itself in a conflict. ') +
        `That is how widely it is reported, not how severe it is, and it rests on reporting alone, not on a conflict dataset.`,
      conflictStories: ev.stories.size,
    });
  }

  // --- Pass 2: the dataset, where it says something graver or the same -----
  for (const [iso2, record] of datasetByCountry) {
    const told = out.get(iso2);
    if (told && STATUS_RANK[told.status] < STATUS_RANK[record.status]) {
      told.reason += ` ${record.reason}`;
      told.evidence.push(...record.evidence);
      continue;
    }
    out.set(iso2, {
      iso2,
      status: record.status,
      basis: 'dataset',
      evidence: [...record.evidence, ...(told?.evidence ?? [])],
      reason: told ? `${record.reason} ${told.reason}` : record.reason,
      conflictStories: told?.conflictStories ?? 0,
    });
  }

  // --- Pass 3: peace, but only on a dataset's negative evidence ------------
  // A country is marked at peace only when a global conflict dataset was
  // loaded, does not list it, and no outlet at all reports fighting there
  // since. Reporting silence is never enough, so
  // without a dataset every quiet country stays 'unknown'.
  if (datasetCoversWorld) {
    for (const country of COUNTRY_LIST) {
      if (out.has(country.iso2) || unsettled?.has(country.iso2) || perCountry.has(country.iso2)) continue;
      out.set(country.iso2, {
        iso2: country.iso2,
        status: 'peace',
        basis: 'dataset',
        evidence: datasetProvenance ? [datasetProvenance] : [],
        reason:
          `UCDP counts deaths in armed conflict all over the world, and has no active conflict here ` +
          `(${datasetProvenance?.source.replace('UCDP, ', '') ?? 'latest year'}). No outlet has reported fighting here in the last 7 days.`,
        conflictStories: 0,
      });
    }
  }

  return out;
}

const FRICTION =
  /\b(?:possible|potential|threat\w*|any) (?:[\w'’-]+ ){0,3}military (?:operation|action|intervention|strike)|\btension|\bstandoff|\bstand-off|\bultimatum|\bexpel\w* (?:[\w'’-]+ ){0,4}(?:ambassador|diplomat|envoy|attach)|recall(ed)? (its )?ambassador|\bairspace (violation|incursion)|\bincursion|\bmobili[sz]\w* (?:[\w'’-]+ ){0,3}(?:troops|army|reserv|forces|soldiers|military|tanks)|war of words|cut ties|sever(ed)? (diplomatic )?(ties|relations)|border (clash|dispute|closure)/i;

/**
 * Friction only between two countries. A dispute inside one is as often about
 * a parking space, and a company's, and a sanctions list is a list.
 */
const BETWEEN_TWO =
  /\bdispute|\b(?:impos|slap|threaten|announc|expand|tighten|widen)\w* (?:[\w'’-]+ ){0,4}sanctions|\b(?:new|fresh|further) sanctions|\bsanctions (?:two|three|four|five|six|several|more|\d+|\w+(?:ian|ese|i|ish)) /i;

/**
 * The same words when it is over or getting better: "easing months of tension",
 * "UK lifts sanctions", a truce that is extended. And a day on the stock market
 * is about the market, whichever tensions it is said to be moved by.
 */
const EASING =
  /\b(?:eas(?:e|es|ed|ing)|lift(?:s|ed|ing)?|end(?:s|ed|ing)?|resolv\w*|settle[sd]?|settlement|defus\w*|de-?escalat\w*|thaw\w*|calm(?:s|ed|ing)?|extend(?:s|ed|ing)? (?:[\w'’-]+ ){0,3}truce|truce['’"”]? (?:is |was )?(?:extended|renewed|prolonged)|after (?:[\w'’-]+ ){0,2}dispute|(?:remov|scrap|waiv|drop)\w* (?:[\w'’-]+ ){0,3}sanctions)\b/i;
/** Tension within a government or a family is nobody else's. */
const WITHIN = /\b(?:succession|party|family|coalition|cabinet|india bloc|racial|communal|workplace) tensions?\b/i;
const MARKET_DAY = /\b(?:stocks|shares|index|markets|won|yen|rupee|dollar|gold)\b/i;

/** Whether a headline is about friction that is going on. */
const friction = (item: NewsItem): boolean =>
  (FRICTION.test(item.title) || (item.countries.length > 1 && BETWEEN_TWO.test(item.title))) &&
  !EASING.test(item.title) &&
  !WITHIN.test(item.title) &&
  !MARKET_DAY.test(item.title);

/**
 * Countries with reporting that falls short of the conflict bar but shows
 * sustained political friction are marked 'tension'. Kept separate from
 * deriveStatuses so the conflict rule stays easy to audit on its own.
 */
export function deriveTension(stories: Story[], already: Map<string, StatusResult>, now = Date.now()): void {
  const cutoff = now - CONFLICT_WINDOW_MS;

  /*
   * Friction named in a headline, not routine politics. The same two-outlet
   * rule applies, and for the same reason: a single outlet's framing of a
   * disagreement as a "standoff" is not evidence that one exists.
   *
   * This counts distinct owners across the country's friction stories rather
   * than requiring two owners on one story - the stricter reading produced a
   * tension status for no country at all.
   */
  const counts = new Map<string, Coverage>();
  /** Peace is the absence of fighting, and can have friction in it. */
  const settled = (iso2: string) => (already.get(iso2)?.status ?? 'peace') !== 'peace';

  for (const [story, item] of reports(stories, cutoff)) {
    if (!friction(item)) continue;
    // A country that already has a conflict status keeps it; tension is only
    // for countries with friction and no fighting.
    if (item.primaryCountry && !settled(item.primaryCountry)) record(counts, item.primaryCountry, story, item);
  }

  for (const [iso2, f] of counts) {
    if (f.owners.size < MIN_INDEPENDENT_OWNERS || settled(iso2)) continue;
    already.set(iso2, {
      iso2,
      status: 'tension',
      basis: 'two-outlet',
      evidence: cite(f, 6),
      reason:
        `No reporting of active hostilities. ${f.owners.size} independently owned outlets ` +
        `(${knownFirst(f.owners).slice(0, 3).join(', ')}) reported diplomatic or border friction ` +
        `in ${f.stories.size} ${f.stories.size === 1 ? 'story' : 'stories'} over the last 7 days.`,
      conflictStories: 0,
    });
  }
}

export const STATUS_LABELS: Record<ConflictStatus, string> = {
  war: 'At war',
  conflict: 'Active conflict',
  tension: 'Tension',
  peace: 'At peace',
  // Not "At peace": nothing was found, which is all that can be said.
  unknown: 'No confirmed conflict',
};

/**
 * Status order for sorting, most severe first. 'unknown' sorts after 'peace'
 * so countries with evidence always surface above those without.
 */
export const STATUS_RANK: Record<ConflictStatus, number> = {
  war: 0,
  conflict: 1,
  tension: 2,
  peace: 3,
  unknown: 4,
};
