import { hostilityOwnerPhrases, SUPRANATIONAL } from './categorize';
import { findCountry, matchCountries } from './match';

/**
 * Which countries a headline puts the fighting in.
 *
 * A headline about a war names more countries than are in it. "Chinese firm
 * agrees to build rail tunnels in Qatar amid Iran war" made Qatar a conflict
 * zone, and "Canada says Russian drone strike damaged diplomatic accommodation
 * in Kyiv" did the same to Canada. So the country a headline leads with is
 * believed only when the headline says nothing better.
 */

const FIRED = 'strikes?|attacks?|raids?|airstrikes?|shelling|bombings?|bombardments?|drones?|missiles?|barrages?';
/** What was fired, or what it did. Where comes after: "drone strike damages embassy in Kyiv". */
const ARMED = new RegExp(`\\b(?:${FIRED}|clashes|fighting|gunmen|ceasefire|truce|siege|kill(?:s|ed|ing)?|dead)\\b`, 'i');
const PLACED = /\b(?:in|near|over|inside|across|outside)\s+(?=((?:[\w'\u2019.-]+ ?){1,6}))/gi;
const FIRES = new RegExp(`^(?:(?:air|drone|missile|rocket)[ -]?)?(?:${FIRED})\\b`, 'i');

/** Somebody's reaction to it. Whoever is speaking is not where it happened. */
const REACTION = /^.{2,90}?\b(?:condemn(?:s|ed)?|denounce[sd]?|deplore[sd]?|summon(?:s|ed)?|mourn(?:s|ed)?|urge[sd]?|call(?:s|ed)? (?:for|on)|criticis?z?e[sd]?|welcome[sd]?|offers?|pledge[sd]?)\b/i;

/** "War" alone may be any war, or the idea of one: "ban on bets on war". */
const AT_WAR = /\bat war\b|\bwar (?:rages?|drags|escalates|grinds|widens|spreads|intensifies|enters)\b/i;

const named = (phrase: string): string[] => {
  const exact = findCountry(phrase.replace(/['\u2019]s$/, '').trim());
  if (exact) return [exact.iso2];
  // In "US-Iran war" the fighting is in the second. America and Britain take
  // part in much that happens nowhere near them.
  const both = matchCountries(phrase).countries.slice(0, 2);
  const nearer = both.filter((c) => c !== 'US' && c !== 'GB');
  return nearer.length ? nearer : both;
};

/**
 * The place a headline gives after what happened there, or null.
 *
 * "In" also introduces who did it: "killed in Israeli strike in Syria" is Syria,
 * and "killed in Israeli strike" is nowhere that can be told from it.
 */
function placeOf(text: string): string | 'unsaid' | null {
  const from = ARMED.exec(text);
  if (!from) return null;
  let unsaid = false;
  for (const [, words] of text.slice(from.index).matchAll(PLACED)) {
    const run = words!.trim().split(' ');
    const first = run.findIndex((w) => /^[A-Z]/.test(w));
    if (first < 0) continue;
    let known = false;
    // The nearest name: "northern Iraq Kills Several Iranians" is Iraq.
    for (let to = first + 1; to <= run.length; to++) {
      // With a small letter, so that "US" is not taken for shouting.
      const [found] = matchCountries(`in ${run.slice(first, to).join(' ')}`).countries;
      if (!found) continue;
      if (!FIRES.test(run.slice(to).join(' '))) return found;
      unsaid = known = true;
      break;
    }
    // A place nobody here has heard of is still the place. Do not read on to
    // where the minister was speaking.
    if (!known) return null;
  }
  return unsaid ? 'unsaid' : null;
}

export function whereFighting(title: string, leading: string | null, terms: readonly string[]): string[] {
  const reaction = REACTION.exec(title);
  const text = reaction ? title.slice(reaction[0].length) : title;

  const place = placeOf(text);
  if (place && place !== 'unsaid') return [place];

  const phrases = hostilityOwnerPhrases(text);
  const theirs = [...new Set(phrases.flatMap(named))];
  if (theirs.length) return theirs;
  // A war belonging to a whole region is evidence about no one country.
  if (phrases.some((phrase) => SUPRANATIONAL.test(phrase))) return [];

  if (reaction || place === 'unsaid') return [];
  if (!phrases.length && terms.every((t) => t === 'war') && !AT_WAR.test(title)) return [];
  // Otherwise the place is one nothing here knows, usually inside the country
  // the headline is about: "Ethiopia acquires jets amid war in Tigray".
  return leading ? [leading] : [];
}
