import { fold } from '../../shared/fold';
import type { Place } from '../../shared/live';

/**
 * Finds countries and towns by name while somebody types.
 *
 * It all happens in the page, so a letter is answered before the next one is
 * struck. The countries are known from the start; the towns, and what else a
 * country is called, are in a file fetched when the box is first used.
 */

/** As written by scripts/build-search.mjs. */
export interface SearchFile {
  countries: Array<[iso2: string, name: string, capital: string, ...others: string[]]>;
  /** By country, split by `;`: names split by `/`, longitude and latitude times ten thousand, thousands of people, state. */
  towns: Record<string, string>;
}

export type Found =
  | { key: string; iso2: string; name: string; note: string; place: null }
  | { key: string; iso2: string; name: string; note: string; place: Place };

interface Entry {
  found: Found;
  /** Folded, the usual one first. */
  names: string[];
  /** Folded. Typing a capital finds its country too. */
  capital: string;
  people: number;
}

/** Shown at once. More would have to be scrolled for, and another letter is quicker. */
const MOST = 7;
/** So that "mar" is not only the Marshall Islands and their like. */
const MOST_COUNTRIES = 4;
/** Thousands of people. A slip of the finger is only forgiven for places many look for. */
const KNOWN = 150;

/** The better, the lower. Within one, the busier country or the larger town goes first. */
const enum Fit {
  Country,
  Town,
  CountryStart,
  TownStart,
  CountryWord,
  Capital,
  TownWord,
  Inside,
  Slip,
  None,
}

export class Finder {
  private countries: Entry[] = [];
  private towns: Entry[] = [];
  private others = new Map<string, string[]>();

  /** `busy` is how much news a country has. */
  constructor(private readonly busy: (iso2: string) => number = () => 0) {}

  setCountries(rows: Iterable<{ iso2: string; name: string; capital: string | null }>): void {
    this.countries = [...rows].map(({ iso2, name, capital }) => ({
      found: { key: iso2, iso2, name, note: capital ?? '', place: null },
      names: [name, ...(this.others.get(iso2) ?? [])].map(fold),
      capital: fold(capital ?? ''),
      people: 0,
    }));
  }

  setFile({ countries, towns }: SearchFile): void {
    this.others = new Map(countries.map(([iso2, , , ...others]) => [iso2, others]));
    this.setCountries(countries.map(([iso2, name, capital]) => ({ iso2, name, capital })));
    const nameOf = new Map(countries.map(([iso2, name]) => [iso2, name]));
    this.towns = Object.entries(towns).flatMap(([iso2, rows]) =>
      rows.split(';').map((row): Entry => {
        const [called, lon, lat, people, state] = row.split(',') as [string, string, string, string, string?];
        const capital = called.startsWith('*');
        const names = (capital ? called.slice(1) : called).split('/');
        const place: Place = { name: names[0]!, iso2, lon: +lon / 1e4, lat: +lat / 1e4, people: +people, ...(capital && { capital: true }) };
        const country = nameOf.get(iso2) ?? iso2;
        return {
          found: { key: `${iso2}/${lat},${lon}`, iso2, name: names[0]!, note: state ? `${state}, ${country}` : country, place },
          names: names.map(fold),
          capital: '',
          people: +people,
        };
      }),
    );
    this.towns.sort((a, b) => b.people - a.people);
  }

  find(typed: string): Found[] {
    const q = fold(typed);
    if (!q) return [];
    const hits: Array<{ entry: Entry; fit: Fit; weight: number }> = [];
    for (const entry of this.countries) {
      const fit = countryFit(entry, q);
      if (fit !== Fit.None) hits.push({ entry, fit, weight: this.busy(entry.found.iso2) });
    }
    // One letter is the start of a thousand towns.
    if (q.length > 1) {
      for (const entry of this.towns) {
        const fit = townFit(entry, q);
        if (fit !== Fit.None) hits.push({ entry, fit, weight: entry.people });
      }
    }
    // Mexico is a town in the Philippines too, and nobody who types it means that.
    const whole = hits.find((h) => h.fit === Fit.Country)?.entry.found.iso2;
    if (whole) for (const h of hits) if (h.fit === Fit.Town && h.entry.found.iso2 !== whole) h.fit = Fit.TownStart;
    if (!hits.some((h) => h.fit < Fit.Inside) && q.length > 3) {
      const most = q.length > 7 ? 2 : 1;
      for (const entry of this.countries) if (entry.names.some((n) => within(n, q, most))) hits.push({ entry, fit: Fit.Slip, weight: 1e6 });
      for (const entry of this.towns) {
        if (entry.people < KNOWN) break;
        if (entry.names.some((n) => within(n, q, most))) hits.push({ entry, fit: Fit.Slip, weight: entry.people });
      }
    }
    hits.sort((a, b) => a.fit - b.fit || b.weight - a.weight || a.entry.found.name.length - b.entry.found.name.length);

    const found: Found[] = [];
    let countries = 0;
    const left: Found[] = [];
    for (const { entry } of hits) {
      if (found.some((f) => f.key === entry.found.key)) continue;
      if (!entry.found.place && countries === MOST_COUNTRIES) left.push(entry.found);
      else {
        found.push(entry.found);
        if (!entry.found.place) countries += 1;
      }
      if (found.length === MOST) break;
    }
    return [...found, ...left].slice(0, MOST);
  }
}

function countryFit({ names, capital }: Entry, q: string): Fit {
  if (names.includes(q)) return Fit.Country;
  if (names.some((n) => n.startsWith(q))) return Fit.CountryStart;
  if (q.length < 2) return Fit.None;
  if (names.some((n) => n.includes(` ${q}`))) return Fit.CountryWord;
  if (` ${capital}`.includes(` ${q}`)) return Fit.Capital;
  return q.length > 2 && names.some((n) => n.includes(q)) ? Fit.Inside : Fit.None;
}

function townFit({ names }: Entry, q: string): Fit {
  let best = Fit.None;
  for (const name of names) {
    const at = name.indexOf(q);
    if (at < 0) continue;
    if (at === 0) best = Math.min(best, name.length === q.length ? Fit.Town : Fit.TownStart);
    else if (name[at - 1] === ' ' || name.includes(` ${q}`)) best = Math.min(best, Fit.TownWord);
    else if (q.length > 3) best = Math.min(best, Fit.Inside);
  }
  return best;
}

/** Whether two words are at most so many slips apart: a letter missing, extra, wrong, or two the wrong way round. */
function within(a: string, b: string, most: number): boolean {
  if (Math.abs(a.length - b.length) > most) return false;
  let before: number[] = [];
  let last = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      let cost = Math.min(last[j]! + 1, row[j - 1]! + 1, last[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) cost = Math.min(cost, before[j - 2]! + 1);
      row[j] = cost;
    }
    if (Math.min(...row) > most) return false;
    before = last;
    last = row;
  }
  return last[b.length]! <= most;
}
