import type { ConflictParty, ConflictRecord, ConflictStatus, Provenance } from '../types';
import { COUNTRY_LIST, findCountry } from './match';

/**
 * What UCDP's lists of deadly events say of each country.
 *
 * The lists come month by month, and an older one is taken down when one for
 * several months replaces it. So the months are kept as they are read, twelve
 * at the most, and everything said of a country is worked out from those.
 */

/** Everybody who was killed in one month, in one country, by one pair of sides. */
export interface Toll {
  iso2: string;
  /** UCDP's own number for the country, which its pages go by. */
  page: string;
  /** 1 a government is in it, 2 armed groups only, 3 attacks on civilians. */
  type: number;
  name: string;
  a: string;
  b: string;
  deaths: number;
  first: string;
  last: string;
}

/** By month, "2026-11". */
export type Ledger = Record<string, Toll[]>;

/** One of UCDP's files, and the months that it is the record of. */
export interface ConflictFile {
  url: string;
  from: string;
  to: string;
}

const MONTHS_KEPT = 12;
/** A conflict with nobody killed in the last of them is not going on. */
const MONTHS_RECENT = 3;
/** UCDP's own floors, in deaths in a year: for an active conflict, and a war. */
const CONFLICT_DEATHS = 25;
const WAR_DEATHS = 1000;
const CONFLICTS_LISTED = 8;

const TYPES: Record<number, string> = {
  1: 'State-based conflict',
  2: 'Non-state conflict',
  3: 'One-sided violence',
};

const monthAfter = (month: string, by: number): string => {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m - 1 + by, 1)).toISOString().slice(0, 7);
};
const monthName = (month: string, year = true): string =>
  new Date(`${month}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', ...(year ? { year: 'numeric' } : {}), timeZone: 'UTC' });
const number = (n: number): string => n.toLocaleString('en');

/**
 * The newest files on UCDP's download page: "v26_01_26_09" is January to
 * September 2026, and "v26_0_11" is November by itself.
 */
export function filesOn(page: string): ConflictFile[] {
  const files = new Map<string, ConflictFile>();
  for (const [, url, year, rest] of page.matchAll(/href="(https:\/\/ucdp\.uu\.se\/downloads\/candidateged\/GEDEvent_v(\d\d)_([\d_]+)\.csv)"/gi) as Iterable<RegExpMatchArray & [string, string, string, string]>) {
    const span = /^(\d\d)_(\d\d)_(\d\d)$/.exec(rest);
    const one = /^0_(\d{1,2})$/.exec(rest);
    const from = span ? `20${year}-${span[1]}` : one ? `20${year}-${one[1]!.padStart(2, '0')}` : '';
    const to = span ? `20${span[2]}-${span[3]}` : from;
    if ([from, to].every((m) => /^20\d\d-(0[1-9]|1[0-2])$/.test(m)) && from <= to) files.set(url, { url, from, to });
  }
  return [...files.values()].sort((x, y) => (x.from < y.from ? -1 : x.from > y.from ? 1 : x.url < y.url ? -1 : 1));
}

/** Hands on one row of a CSV file after another. Fields can hold commas, quotes and lines. */
export function csvReader(row: (fields: string[]) => void): { push: (text: string) => void; end: () => void } {
  let fields: string[] = [];
  let field = '';
  let quoted = false;
  /** A quote inside quotes: the end of them, or the first of two that stand for one. */
  let pending = false;
  const close = () => {
    fields.push(field);
    field = '';
  };
  const finish = () => {
    close();
    if (fields.length > 1 || fields[0]) row(fields);
    fields = [];
  };
  return {
    push(text) {
      let i = 0;
      while (i < text.length) {
        if (pending) {
          pending = false;
          if (text[i] === '"') {
            field += '"';
            i++;
            continue;
          }
          quoted = false;
        }
        if (quoted) {
          const at = text.indexOf('"', i);
          field += text.slice(i, at < 0 ? undefined : at);
          if (at < 0) return;
          pending = true;
          i = at + 1;
          continue;
        }
        let end = i;
        while (end < text.length && text[end] !== ',' && text[end] !== '\n' && text[end] !== '"' && text[end] !== '\r') end++;
        field += text.slice(i, end);
        if (end === text.length) return;
        if (text[end] === ',') close();
        else if (text[end] === '\n') finish();
        else if (text[end] === '"') quoted = true;
        i = end + 1;
      }
    },
    end() {
      if (field || fields.length) finish();
    },
  };
}

const isoOf = (() => {
  const index = new Map<string, string>();
  for (const c of COUNTRY_LIST) for (const n of c.match.names) index.set(n.toLowerCase(), c.iso2);
  const known = new Map<string, string | null>();
  return (name: string): string | null => {
    let iso2 = known.get(name);
    if (iso2 === undefined) {
      const now = plain(name).toLowerCase();
      known.set(name, (iso2 = index.get(now) ?? findCountry(now)?.iso2 ?? null));
    }
    return iso2;
  };
})();

/**
 * UCDP adds what a country was once called: "Yemen (North Yemen)". A side that
 * nobody has named yet has a number, "XXX475".
 */
function plain(name: string): string {
  return name
    .replace(/ \((?:North Yemen|Zaire|Soviet Union|Burma|Yugoslavia|Kampuchea|Rhodesia|Malagasy|Swaziland)\)/g, '')
    .replace(/^XXX\d+ - XXX\d+$/, 'Armed groups not identified')
    .replace(/^XXX\d+$/, 'Armed group not identified')
    .replace(/XXX\d+/g, 'Armed group not identified')
    .trim();
}
const UNNAMED = /not identified/;

const COLUMNS = ['id', 'type_of_violence', 'conflict_name', 'side_a', 'side_b', 'adm_1', 'country', 'country_id', 'date_start', 'date_end', 'best'] as const;

/** Adds up the events of some files. An event can be in two of them, and counts once. */
export class Tally {
  private readonly seen = new Set<string>();
  private readonly tolls = new Map<string, Map<string, Toll>>();
  readonly unplaced = new Set<string>();
  events = 0;

  constructor(private readonly files: ConflictFile[]) {}

  /** What to hand the rows of one file to, its headings first. */
  reader(): (fields: string[]) => void {
    let at: Record<(typeof COLUMNS)[number], number> | null = null;
    return (fields) => {
      if (at) return this.add(fields, at);
      const names = fields.map((f) => f.replace(/^\uFEFF/, '').trim());
      const missing = COLUMNS.filter((c) => !names.includes(c));
      if (missing.length) throw new Error(`the file has no ${missing.join(', ')}`);
      at = Object.fromEntries(COLUMNS.map((c) => [c, names.indexOf(c)])) as Record<(typeof COLUMNS)[number], number>;
    };
  }

  private add(fields: string[], at: Record<(typeof COLUMNS)[number], number>): void {
    const get = (c: (typeof COLUMNS)[number]) => fields[at[c]] ?? '';
    const last = get('date_end').slice(0, 10);
    const deaths = Number(get('best'));
    if (!/^\d{4}-\d\d-\d\d$/.test(last) || !Number.isFinite(deaths) || this.seen.has(get('id'))) return;
    this.seen.add(get('id'));
    this.events++;
    // Gaza and the West Bank are filed under Israel.
    const iso2 = /^(?:Gaza|West Bank)/i.test(get('adm_1')) ? 'PS' : isoOf(get('country'));
    if (!iso2) {
      this.unplaced.add(get('country'));
      return;
    }
    // A file holds a few events from just before or after its own months.
    const first = this.files[0]!.from;
    const end = this.files.reduce((m, f) => (f.to > m ? f.to : m), first);
    const own = last.slice(0, 7);
    const month = own < first ? first : own > end ? end : own;
    const type = Number(get('type_of_violence'));
    const [name, a, b] = [plain(get('conflict_name')), plain(get('side_a')), plain(get('side_b'))];
    const key = [iso2, type, name, a, b].join('|');
    let tolls = this.tolls.get(month);
    if (!tolls) this.tolls.set(month, (tolls = new Map()));
    const toll = tolls.get(key);
    const started = get('date_start').slice(0, 10);
    if (!toll) {
      tolls.set(key, { iso2, page: get('country_id'), type, name, a, b, deaths, first: started, last });
      return;
    }
    toll.deaths += deaths;
    if (started < toll.first) toll.first = started;
    if (last > toll.last) toll.last = last;
  }

  /** The months of these files, and from before them those already known. */
  ledger(known: Ledger = {}): Ledger {
    const all: Ledger = { ...known };
    for (const { from, to } of this.files) {
      for (let m = from; m <= to; m = monthAfter(m, 1)) all[m] = [...(this.tolls.get(m)?.values() ?? [])];
    }
    const months = Object.keys(all).sort();
    const oldest = monthAfter(months.at(-1)!, 1 - MONTHS_KEPT);
    return Object.fromEntries(months.filter((m) => m >= oldest).map((m) => [m, all[m]!]));
  }
}

/** The countries whose governments are on one side: "Government of Israel, Government of United States of America". */
const governments = (side: string): string[] =>
  [...side.matchAll(/Government of ([^,]+)/g)].flatMap(([, name]) => isoOf(name!) ?? []);

const parties = (side: string): ConflictParty[] =>
  side.split(/, (?=Government of )/).map((name) => ({ name, iso2: governments(name)[0] ?? null }));

const addParties = (to: ConflictParty[], side: string): void => {
  for (const p of parties(side)) if (!to.some((t) => t.name === p.name)) to.push(p);
};

export interface Reading {
  byCountry: ConflictRecord[];
  /** Countries with too little for a status, and too much to be called at peace. */
  unsettled: string[];
  provenance: Provenance;
}

/**
 * A conflict is a country's own where it is fought there, or where its
 * government is fighting, wherever that is. Killing that no government has a
 * hand in counts only where it happens, and is called a conflict only from as
 * many deaths as make a war: gangs kill many in countries that are not in one.
 */
export function readLedger(ledger: Ledger, retrievedAt: string): Reading {
  const months = Object.keys(ledger).sort();
  const [start, end] = [months[0]!, months.at(-1)!];
  const recent = monthAfter(end, 1 - MONTHS_RECENT);
  const span = start === end ? monthName(end) : `${monthName(start, start.slice(0, 4) !== end.slice(0, 4))} to ${monthName(end)}`;
  const source = `UCDP, ${span}`;

  interface Sum {
    type: number; name: string; sideA: ConflictParty[]; sideB: ConflictParty[]; deaths: number; lately: number; first: string; last: string; here: boolean;
  }
  const sums = new Map<string, Map<string, Sum>>();
  const pages = new Map<string, string>();
  for (const month of months) {
    for (const t of ledger[month]!) {
      if (t.iso2 !== 'PS') pages.set(t.iso2, t.page);
      const own = new Set([t.iso2, ...(t.type === 1 ? [...governments(t.a), ...governments(t.b)] : [])]);
      for (const iso2 of own) {
        let of = sums.get(iso2);
        if (!of) sums.set(iso2, (of = new Map()));
        const key = `${t.type}|${t.name}`;
        let sum = of.get(key);
        if (!sum) of.set(key, (sum = { type: t.type, name: t.name, sideA: [], sideB: [], deaths: 0, lately: 0, first: t.first, last: t.last, here: false }));
        addParties(sum.sideA, t.a);
        addParties(sum.sideB, t.b);
        sum.deaths += t.deaths;
        if (month >= recent) sum.lately += t.deaths;
        if (t.first < sum.first) sum.first = t.first;
        if (t.last > sum.last) sum.last = t.last;
        if (t.iso2 === iso2) sum.here = true;
      }
    }
  }

  const byCountry: ConflictRecord[] = [];
  const unsettled: string[] = [];
  for (const [iso2, of] of sums) {
    const all = [...of.values()].sort((x, y) => y.deaths - x.deaths);
    const active = all.filter((s) => s.deaths >= CONFLICT_DEATHS && s.lately > 0);
    const state = active.filter((s) => s.type === 1);
    const war = state.find((s) => s.deaths >= WAR_DEATHS && s.lately >= CONFLICT_DEATHS && !UNNAMED.test(s.name));
    const others = active.filter((s) => s.type !== 1);
    const massive = others.find((s) => s.deaths >= WAR_DEATHS);
    const status: ConflictStatus | null = war ? 'war' : state.length || massive ? 'conflict' : others.length ? 'tension' : null;
    if (!status) {
      if (all.some((s) => s.deaths >= CONFLICT_DEATHS || (s.type === 1 && s.lately > 0))) unsettled.push(iso2);
      continue;
    }

    // The lists are in order, so the first of each is its largest.
    const main = war ?? active.find((s) => s.type === 1 || s === massive) ?? others[0]!;
    const page = pages.get(iso2);
    const provenance: Provenance = { source, url: page ? `https://ucdp.uu.se/country/${page}` : 'https://ucdp.uu.se/', retrievedAt };
    const told = `UCDP, which counts deaths in armed conflict, records ${number(main.deaths)} in ${UNNAMED.test(main.name) ? 'violence by armed groups it could not identify' : `“${main.name}”`} from ${span}`;
    const abroad = main.here ? '' : ' None of them were in this country, but its government is one of the sides.';
    const reason =
      status === 'war'
        ? `${told}. It calls a conflict a war from ${number(WAR_DEATHS)} deaths in a year.${abroad}`
        : main.type === 1
          ? `${told}. That is enough to count as an active conflict, from ${CONFLICT_DEATHS} deaths in a year, and ${main.deaths >= WAR_DEATHS ? 'there were too few lately to call it a war now' : 'too few to call it a war'}.${abroad}`
          : `${told}. ${main.type === 2 ? 'That is armed groups fighting each other' : 'Those were attacks on civilians'}, not a war with a government on one side.`;
    const listed = active.slice(0, CONFLICTS_LISTED);
    if (!listed.includes(main)) listed[listed.length - 1] = main;
    byCountry.push({
      countryIso2: iso2,
      status,
      reason,
      conflicts: listed.map((s) => ({
        name: s.name,
        sideA: s.sideA,
        sideB: s.sideB,
        deaths: s.deaths,
        typeOfViolence: `${TYPES[s.type] ?? 'Violence'}${s.here ? '' : ', fought elsewhere'}`,
        startDate: s.first,
        latestEventDate: s.last,
      })),
      basis: 'dataset',
      evidence: [provenance],
      provenance,
    });
  }
  return { byCountry, unsettled, provenance: { source, url: 'https://ucdp.uu.se/downloads/', retrievedAt } };
}

/** The last day that a ledger tells of. */
export const endOf = (ledger: Ledger): string =>
  new Date(Date.parse(`${monthAfter(Object.keys(ledger).sort().at(-1)!, 1)}-01T00:00:00Z`) - 1).toISOString();
