import type { SourceHealth } from '../types';
import type { ConflictBlock } from '../rollup';
import type { Fetched } from './fetchers';
import { csvReader, endOf, filesOn, readLedger, Tally } from '../lib/conflicts';
import { errorMessage, fetchLines, fetchText, type FetchOptions } from '../lib/http';

/**
 * The Uppsala Conflict Data Program's list of deadly events, worldwide.
 *
 * Its API wants a token. Its download page does not, and has the same events
 * as files for anybody to use, under CC BY 4.0, a new one every month. The page
 * is looked at twice a day, and the files are read only when there are others.
 */
const PAGE = 'https://ucdp.uu.se/downloads/';

/** Raised when the files have to be read again though they are the same. */
const READING = 1;

export async function fetchConflicts(was: ConflictBlock | null, opts: FetchOptions = {}): Promise<Fetched<ConflictBlock | null>> {
  const started = Date.now();
  const checkedAt = new Date().toISOString();
  const health = (rest: Partial<SourceHealth>): SourceHealth => ({
    id: 'ucdp-ged',
    name: 'UCDP Candidate Events Dataset',
    url: PAGE,
    ok: false,
    count: 0,
    error: null,
    ms: Date.now() - started,
    checkedAt,
    ...rest,
  });

  try {
    const files = filesOn(await fetchText(PAGE, { ...opts, timeoutMs: 20_000 }));
    if (!files.length) throw new Error('the download page lists no files');
    const key = `${READING} ${files.map((f) => f.url).join(' ')}`;
    if (was?.ledger && was.files === key) return { data: was, health: health({ ok: true, count: was.byCountry.length }) };

    const tally = new Tally(files);
    for (const { url } of files) {
      const csv = csvReader(tally.reader());
      await fetchLines(url, (text) => csv.push(text), { ...opts, timeoutMs: 90_000 });
      csv.end();
    }
    // A world with hardly an event in it is a file that could not be read.
    if (!tally.events) throw new Error('the files hold no events');
    if (tally.unplaced.size) console.warn('UCDP names places that are not known:', [...tally.unplaced].join(', '));
    const ledger = tally.ledger(was?.ledger);
    const data: ConflictBlock = { ...readLedger(ledger, checkedAt), until: endOf(ledger), ledger, files: key };
    return { data, health: health({ ok: true, count: data.byCountry.length }) };
  } catch (err) {
    return { data: null, health: health({ error: errorMessage(err) }) };
  }
}
