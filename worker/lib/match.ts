import { COUNTRY_LIST, COUNTRIES, type CountryRef } from './countries.generated';
import { AT_HOME, EXCEPT, NOT_A_PLACE, PLACES } from './places';

/**
 * Attaches countries to a piece of text.
 *
 * Country tagging is done here rather than taken from an upstream field,
 * because the upstream fields available mean different things: GDELT's
 * sourcecountry is where the *publisher* sits, not what the story is about,
 * and RSS feeds carry no country at all. Matching the text gives one
 * consistent, explainable rule across every source.
 */

interface Matcher {
  iso2: string;
  /** As written in the registry. */
  needle: string;
  lower: string;
  /**
   * Confidence weight. Full country names and capitals are strong signals;
   * demonyms are slightly weaker because they also appear in compounds.
   */
  weight: number;
  kind: 'name' | 'capital' | 'demonym' | 'place';
  /** When true, this needle only counts alongside another country signal. */
  requireContext: boolean;
  /** Can make its country the story's leading one. */
  leads: boolean;
}

/**
 * Names that mean something else even with a capital letter: a surname, a US
 * state, a dish on a menu, another city. They never stand on their own.
 *
 * Words that are only ambiguous in lower case, such as china and chile, need
 * no entry. Every needle has to be capitalised to match.
 */
const AMBIGUOUS = new Set([
  'chad', 'georgia', 'jordan', 'niger', 'turkey', 'guinea', 'jersey', 'union',
  'victoria', 'santiago', 'san jose', 'san juan', 'kingston',
  'hamilton', 'georgetown', 'stanley', 'douglas', 'plymouth', 'jamestown',
  'male', 'moroni', 'saint-denis', 'the valley', 'st. george\'s',
  'saint-martin', 'saint-pierre', 'st martin', 'st. martin',
]);

/**
 * The Pope speaks about every war there is, and none is in the Vatican. Its
 * stories are tagged, but it is never the one a headline is evidence about.
 */
const NEVER_LEADS = new Set(['VA']);

/**
 * Short forms, matched only in capitals, so "tell us" is not a country.
 *
 * They tag a story but never make a country its leading one, which is what
 * conflict status is read from. These two act and comment everywhere: "Serbian
 * war criminal to be extradited from UK" is not evidence of fighting in Britain.
 */
const INITIALS: Array<[iso2: string, needle: string]> = [
  ['US', 'US'],
  ['GB', 'UK'],
];

const MATCHERS: Matcher[] = (() => {
  const out: Matcher[] = [];
  const seen = new Set<string>();

  const push = (iso2: string, raw: string | null, kind: Matcher['kind'], weight: number) => {
    if (!raw) return;
    const needle = raw.trim();
    const lower = needle.toLowerCase();
    const key = `${iso2}|${lower}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({
      iso2,
      needle,
      lower,
      weight,
      kind,
      requireContext: AMBIGUOUS.has(lower),
      leads: kind !== 'place' && !NEVER_LEADS.has(iso2) && needle.replaceAll('.', '').length > 2,
    });
  };

  for (const [iso2, needle] of INITIALS) push(iso2, needle, 'name', 3);
  for (const c of COUNTRY_LIST) {
    // One- and two-character needles match far too much to be useful.
    for (const n of c.match.names) if (n.trim().length > 2) push(c.iso2, n, 'name', 3);
    push(c.iso2, c.capital, 'capital', 2);
    for (const d of c.match.demonyms) push(c.iso2, d, 'demonym', 2);
  }
  for (const [iso2, list] of Object.entries(PLACES)) {
    for (const place of list.split(',')) push(iso2, place.replace(/\s+/g, ' '), 'place', 2);
  }

  // Longest first, and what one matches is taken out of the text, so "South
  // Sudan" is not also Sudan and "New South Wales" is not Wales.
  return out.sort((a, b) => b.needle.length - a.needle.length);
})();

const homes = new Map<string, Matcher[]>();

/** The same names, as the paper of one place means them. */
function matchersOf(home: string | null | undefined): Matcher[] {
  if (!home) return MATCHERS;
  const known = homes.get(home);
  if (known) return known;
  const own = (AT_HOME[home] ?? '')
    .split(',')
    .map((n) => n.trim())
    .filter(Boolean)
    .map((needle): Matcher => ({ iso2: home, needle, lower: needle.toLowerCase(), weight: 3, kind: 'name', requireContext: false, leads: true }));
  // Its own names come first among those as long, so it is the one that has them.
  const all = [...own, ...MATCHERS.map((m) => (m.iso2 === home && m.requireContext ? { ...m, requireContext: false } : m))].sort(
    (a, b) => b.needle.length - a.needle.length,
  );
  homes.set(home, all);
  return all;
}

interface Text {
  original: string;
  /** What is still to be matched: anything already claimed is blanked out. */
  lower: string;
  /** Everything, for looking at the words around a match. */
  whole: string;
  /** All capitals, where a capital letter says nothing. */
  shouting: boolean;
}

function readText(raw: string): Text {
  const original = ` ${raw.replaceAll('’', "'")} `;
  // Lowercasing can change the length of a string in a few scripts, and the
  // two are compared by position.
  const lower = original.toLowerCase();
  const text = {
    original: lower.length === original.length ? original : lower,
    lower,
    whole: lower,
    shouting: !/[a-z]/.test(raw),
  };
  for (const phrase of NOT_A_PLACE) claim(text, phrase.toLowerCase());
  return text;
}

/** Takes every appearance of some words out of what is still to be matched. */
function claim(text: Text, lower: string): void {
  if (text.lower.includes(lower)) text.lower = text.lower.replaceAll(lower, '\u0000'.repeat(lower.length));
}

/**
 * Where a needle appears as a whole word written as a proper noun, or -1.
 */
function findWord(text: Text, m: Matcher): number {
  const { original, lower, shouting } = text;
  const initials = m.needle.length <= 2;
  if (initials && shouting) return -1;
  if (EXCEPT[m.lower]?.test(text.whole)) return -1;
  // Abbreviations have to be written as such: FBI, AfD, NHS.
  const exact = initials || (m.kind === 'place' && /^[A-Z]+[A-Z0-9]+$/.test(m.needle));
  let from = 0;
  for (;;) {
    const at = lower.indexOf(m.lower, from);
    if (at < 0) return -1;
    from = at + 1;
    const before = lower[at - 1] ?? ' ';
    const after = lower[at + m.lower.length] ?? ' ';
    // Allow possessives and plurals: "Ukraine's", "Israelis".
    if (/[a-z0-9]/.test(before) || (/[a-z0-9]/.test(after) && after !== 's')) continue;
    const written = original.slice(at, at + m.needle.length);
    if (exact && !initials) {
      if (written === m.needle && !shouting) return at;
      continue;
    }
    // "US$15 million" is a currency.
    if (initials ? written === m.needle && after !== '$' && after !== 's' : written[0] !== written[0]!.toLowerCase()) return at;
  }
}

export interface MatchResult {
  countries: string[];
  /**
   * The leading country matched in the TITLE, or null when every match came
   * from the summary. This is the only country a story can be evidence
   * *about*: a country named in the summary is context, and one named second
   * in the headline is usually a destination, a commentator or a bystander.
   */
  primary: string | null;
  /** Every country the TITLE names in any way, the weakest too. */
  inTitle: string[];
  /**
   * Those it has as a noun: "Serbia" and "Belgrade", and not "Serbian", which
   * is as often who did it as where. `US` and `UK` are read as either, so they
   * are left out.
   */
  nouns: string[];
  /** Short description of why, shown in the UI so a tag can be judged. */
  matchedBy: string;
}

const isNoun = (m: Matcher): boolean => (m.kind === 'name' || m.kind === 'capital') && m.needle.length > 2;

/**
 * Finds the countries a headline is about.
 *
 * The title is weighted above the summary: a country named in the headline is
 * usually the subject, while one named deep in a summary is often incidental.
 *
 * `home` is the place a paper is the paper of, which settles what it means by
 * "Jersey", "Kingston" or "the Congolese".
 */
export function matchCountries(title: string, summary?: string | null, home?: string | null): MatchResult {
  const t = readText(title);
  const s = summary ? readText(summary.slice(0, 600)) : null;

  const scores = new Map<string, number>();
  const reasons = new Map<string, string>();
  const titleHits = new Map<string, number>();
  /** Where in the headline each country is first named. */
  const firstAt = new Map<string, number>();
  const named = new Set<string>();
  const nouns = new Set<string>();
  const contextual: Array<{ m: Matcher; inTitle: boolean }> = [];
  /** Countries only a place points to, and how strongly. */
  const placed = new Map<string, { gain: number; reason: string }>();

  for (const m of matchersOf(home)) {
    const at = findWord(t, m);
    const inTitle = at >= 0;
    const inSummary = s !== null && findWord(s, m) >= 0;
    if (!inTitle && !inSummary) continue;
    if (inTitle) claim(t, m.lower);
    if (inTitle) named.add(m.iso2);
    if (inTitle && !m.requireContext && isNoun(m)) nouns.add(m.iso2);
    if (inSummary) claim(s, m.lower);

    if (m.requireContext) {
      contextual.push({ m, inTitle });
      continue;
    }
    const gain = m.weight * (inTitle ? 2 : 1);
    if (m.kind === 'place') {
      if (gain > (placed.get(m.iso2)?.gain ?? 0)) {
        placed.set(m.iso2, { gain, reason: `${m.kind} "${m.needle}" in ${inTitle ? 'title' : 'summary'}` });
      }
      continue;
    }
    scores.set(m.iso2, (scores.get(m.iso2) ?? 0) + gain);
    if (inTitle && m.leads) {
      titleHits.set(m.iso2, (titleHits.get(m.iso2) ?? 0) + m.weight);
      firstAt.set(m.iso2, Math.min(firstAt.get(m.iso2) ?? Infinity, at));
    }
    if (!reasons.has(m.iso2)) {
      reasons.set(m.iso2, `${m.kind} "${m.needle}" in ${inTitle ? 'title' : 'summary'}`);
    }
  }

  // Ambiguous needles count only once something unambiguous has already
  // matched, or when the needle appears in the headline with another
  // ambiguous one (two weak signals together are worth one real signal).
  const unambiguousHits = scores.size + placed.size;
  for (const { m, inTitle } of contextual) {
    const supported = unambiguousHits > 0 || contextual.length > 1;
    if (!supported) continue;
    // Beside anything American, Georgia is the state.
    if (m.lower === 'georgia' && (scores.has('US') || placed.has('US')) && !/tbilisi|georgian|russia/.test(t.whole + (s?.whole ?? ''))) continue;
    if (inTitle && isNoun(m)) nouns.add(m.iso2);
    const gain = (m.weight - 1) * (inTitle ? 2 : 1);
    scores.set(m.iso2, (scores.get(m.iso2) ?? 0) + gain);
    if (!reasons.has(m.iso2)) {
      reasons.set(m.iso2, `${m.kind} "${m.needle}" in ${inTitle ? 'title' : 'summary'} (with other country signals)`);
    }
  }

  // Places add countries that nothing else named. They never add to one that
  // was: five American cities must not outweigh the one mention of Russia.
  const best = Math.max(0, ...scores.values()) || Math.max(0, ...[...placed.values()].map((p) => p.gain));
  for (const [iso2, { gain, reason }] of placed) {
    if (scores.has(iso2)) continue;
    scores.set(iso2, gain);
    reasons.set(iso2, reason);
  }

  if (!scores.size) return { countries: [], primary: null, inTitle: [], nouns: [], matchedBy: 'no country matched' };

  // Keep the strong matches. A story mentioning eight countries in passing is
  // not "about" all eight, so only those within range of the best score stay.
  const ranked = [...scores.entries()].sort((a, b) => b[1] - a[1]);
  const kept = ranked.filter(([, v]) => v >= Math.max(2, best * 0.4)).slice(0, 6);

  // The leading title match, by title score alone. Ties break on overall
  // score, then on which the headline names first.
  const primary =
    [...titleHits.entries()].sort(
      (a, b) =>
        b[1] - a[1] ||
        (scores.get(b[0]) ?? 0) - (scores.get(a[0]) ?? 0) ||
        firstAt.get(a[0])! - firstAt.get(b[0])!,
    )[0]?.[0] ?? null;

  return {
    countries: kept.map(([iso]) => iso),
    primary: primary && kept.some(([iso]) => iso === primary) ? primary : null,
    inTitle: [...named],
    nouns: [...nouns],
    matchedBy: kept.map(([iso]) => `${iso}: ${reasons.get(iso)}`).join('; '),
  };
}

/** Case-insensitive lookup of a country by name, ISO alpha-2 or alpha-3. */
export function findCountry(query: string): CountryRef | null {
  const q = query.trim().toLowerCase();
  if (!q) return null;
  const upper = q.toUpperCase();
  if (COUNTRIES[upper]) return COUNTRIES[upper]!;
  for (const c of COUNTRY_LIST) {
    if (c.iso3.toLowerCase() === q) return c;
    if (c.match.names.some((n) => n.toLowerCase() === q)) return c;
  }
  return null;
}

export { COUNTRIES, COUNTRY_LIST };
export type { CountryRef };
