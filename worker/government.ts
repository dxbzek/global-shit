import type { Government, LeaderView } from '../shared/government';
import { COUNTRIES } from './lib/countries.generated';
import { changesFrom, compose, headsBy, leaderOf, type Head, type Holding, type Listed } from './lib/government';
import { errorMessage, type FetchOptions } from './lib/http';
import { DIRECTORY_GAP_MS, fetchHoldings, fetchListed, pageOf } from './sources/government';
import type { HubStore } from './store';
import type { Leader } from './types';

/**
 * Who is in every government, kept a country at a time. A page that is opened
 * is answered from what is kept. All of them are looked at again in turn, a
 * country now and then, so that hardly anybody has to wait for a source.
 */

const HOUR = 3_600_000;
/** How old what is kept may get before it is asked for again. */
const AGAIN_MS = 36 * HOUR;
/** After neither or only one of the two answered. */
const RETRY_MS = 2 * HOUR;
/** A country the directory does not have is looked for there about once a month. */
const ABSENT_MS = 30 * 24 * HOUR;
/** Between two countries, when nobody asked. */
const TURN_MS = 90_000;
/** How long a page is kept waiting for a country nobody opened before. */
const PATIENCE_MS = 9_000;
/** Countries waiting to be asked for. More than this and the page is told to come back. */
const MOST_WAITING = 6;

interface Kept {
  listed: Listed | null;
  /** When the directory was found to have no page for this country, as against one that could not be read. */
  absent: number | null;
  holdings: Holding[];
  /** The day `holdings` go back to. Empty while Wikidata has not answered. */
  from: string;
  /** When either was last read. */
  at: number | null;
}

/** The leaders by both sources. Wikidata's come with where to see them. */
const settle = (leaders: readonly Leader[], listed: Listed | null) =>
  headsBy(leaders.map((l) => ({ role: l.position, name: l.name, since: l.since, source: l.provenance as LeaderView['source'] })), listed);

const nameOf = (iso2: string) => `government:${iso2}`;

function view(head: Head & { source?: LeaderView['source'] }, kept: Kept | null): LeaderView {
  const { role, name, since } = head;
  const day = kept?.listed && new Date(kept.listed.on).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  return { role, name, since, source: head.source ?? { source: `World Leaders, CIA (as of ${day})`, url: kept!.listed!.url, retrievedAt: new Date(kept!.at ?? 0).toISOString() } };
}

export class Governments {
  private readonly asking = new Map<string, Promise<void>>();
  /** The directory is asked one page at a time, and not one right after another. */
  private line: Promise<void> = Promise.resolve();
  private lastPage = 0;
  private lastTurn = 0;
  /** When each country was last tried, by its code. Kept so that a turn need not read them all. */
  private readonly tried: Record<string, { at: number; ok: boolean }>;

  constructor(
    private readonly store: HubStore,
    private readonly options: FetchOptions,
    private readonly scale: number,
  ) {
    this.tried = store.read('governments') ?? {};
  }

  /** Who leads a country, as far as is known without asking anybody. */
  leadersOf(iso2: string, leaders: readonly Leader[]): LeaderView[] {
    const kept = leaders.length ? this.store.read<Kept>(nameOf(iso2)) : null;
    return settle(leaders, kept?.listed ?? null).map((h) => view(h, kept));
  }

  /** What is known now. Where that is nothing yet it is asked for, and waited for a little. */
  async of(iso2: string, leaders: readonly Leader[], later: (work: Promise<unknown>) => void): Promise<Government | null> {
    if (!COUNTRIES[iso2]) return null;
    let kept = this.store.read<Kept>(nameOf(iso2));
    // Whoever leads it now may have come before what is kept begins.
    const short = kept !== null && changesFrom(kept.listed, leaderOf(settle(leaders, kept.listed))) < kept.from;
    if ((this.due(iso2) || short) && (this.asking.has(iso2) || this.asking.size < MOST_WAITING)) {
      const work = this.ask(iso2, leaders);
      later(work);
      if (!kept) {
        await Promise.race([work, new Promise((done) => setTimeout(done, PATIENCE_MS))]);
        kept = this.store.read<Kept>(nameOf(iso2));
      }
    }
    const directory = kept?.listed?.url ?? null;
    if (!kept) return { iso2, leaders: this.leadersOf(iso2, leaders), members: [], basis: null, listedOn: null, changed: 0, compared: false, directory, checkedAt: null, pending: true };
    const heads = settle(leaders, kept.listed);
    // Wikidata alone would do for a country the directory has not, but it cannot stand in for a list that is there.
    const failed = !kept.listed && !(kept.absent !== null && kept.from);
    return {
      iso2,
      leaders: heads.map((h) => view(h, kept)),
      ...compose(iso2, kept.listed, failed ? [] : kept.holdings, heads),
      compared: kept.from !== '',
      directory,
      checkedAt: kept.at ? new Date(kept.at).toISOString() : null,
      ...(failed ? { failed } : {}),
    };
  }

  /** One country more, if it is time: those never asked for first, in the order given, then the one asked longest ago. */
  async next(order: () => string[], leadersOf: (iso2: string) => Leader[]): Promise<void> {
    const now = Date.now();
    if (this.asking.size || now - this.lastTurn < TURN_MS * this.scale) return;
    this.lastTurn = now;
    const codes = Object.keys(COUNTRIES).filter((c) => this.due(c));
    if (!codes.length) return;
    const fresh = codes.filter((c) => !this.tried[c]);
    const first = fresh.length ? (order().find((c) => fresh.includes(c)) ?? fresh[0]!) : codes.sort((a, b) => this.tried[a]!.at - this.tried[b]!.at)[0]!;
    await this.ask(first, leadersOf(first));
  }

  private due(iso2: string): boolean {
    const last = this.tried[iso2];
    return !last || Date.now() - last.at > (last.ok ? AGAIN_MS : RETRY_MS);
  }

  private ask(iso2: string, leaders: readonly Leader[]): Promise<void> {
    const already = this.asking.get(iso2);
    if (already) return already;
    const work = this.read(iso2, leaders).finally(() => this.asking.delete(iso2));
    this.asking.set(iso2, work);
    return work;
  }

  private async read(iso2: string, leaders: readonly Leader[]): Promise<void> {
    const kept = this.store.read<Kept>(nameOf(iso2));
    let [listed, absent, holdings, from] = [kept?.listed ?? null, kept?.absent ?? null, kept?.holdings ?? [], kept?.from ?? ''];
    let read = 0;
    try {
      if (!pageOf(iso2)) absent = Date.now();
      else if (!absent || Date.now() - absent > ABSENT_MS) {
        listed = await this.inLine(() => fetchListed(iso2, this.options));
        absent = listed ? null : Date.now();
      }
      read += 1;
    } catch (err) {
      console.warn(`government of ${iso2}, directory: ${errorMessage(err)}`);
    }
    try {
      const since = changesFrom(listed, leaderOf(settle(leaders, listed)));
      holdings = await fetchHoldings(iso2, since, this.options);
      from = since;
      read += 1;
    } catch (err) {
      console.warn(`government of ${iso2}, Wikidata: ${errorMessage(err)}`);
    }
    const now = Date.now();
    this.tried[iso2] = { at: now, ok: read === 2 };
    const next: Kept = { listed, absent, holdings, from, at: read ? now : (kept?.at ?? null) };
    this.store.atomically(() => {
      this.store.write(nameOf(iso2), next);
      this.store.write('governments', this.tried);
    });
  }

  private inLine<T>(page: () => Promise<T>): Promise<T> {
    const turn = this.line.then(async () => {
      const wait = this.lastPage + DIRECTORY_GAP_MS * this.scale - Date.now();
      if (wait > 0) await new Promise((done) => setTimeout(done, wait));
      try {
        return await page();
      } finally {
        this.lastPage = Date.now();
      }
    });
    this.line = turn.then(() => {}, () => {});
    return turn;
  }
}
