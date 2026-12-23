import type { PriceQuote, SourceHealth } from '../types';
import type { Fetched } from './fetchers';
import { errorMessage, fetchText, type FetchOptions } from '../lib/http';

/**
 * Oil and gas prices: the U.S. Energy Information Administration's daily spot
 * series, read from DataHub's open copies of them.
 *
 * EIA is the source because it is an official statistical agency, and its
 * figures are in the public domain. Its own API is not used because it turns
 * away requests from Cloudflare before reading the key. DataHub refreshes its
 * copies from EIA's workbooks every day and needs no key.
 *
 * These are published spot prices, not live futures. EIA releases them in
 * weekly batches, so the newest is usually a few days old and can be over a
 * week. The UI shows the date each is for, rather than passing it off as live.
 */

interface SeriesDef {
  key: PriceQuote['key'];
  label: string;
  /** What EIA calls the series. */
  series: string;
  unit: string;
  file: string;
  /** Where a reader can check it. */
  page: string;
}

const SERIES: SeriesDef[] = [
  {
    key: 'brent',
    label: 'Brent crude',
    series: 'Europe Brent Spot Price FOB',
    unit: '$ per barrel',
    file: 'https://datahub.io/core/oil-prices/_r/-/data/brent-daily.csv',
    page: 'https://datahub.io/core/oil-prices',
  },
  {
    key: 'wti',
    label: 'WTI crude',
    series: 'Cushing, OK WTI Spot Price FOB',
    unit: '$ per barrel',
    file: 'https://datahub.io/core/oil-prices/_r/-/data/wti-daily.csv',
    page: 'https://datahub.io/core/oil-prices',
  },
  {
    key: 'natgas',
    label: 'Natural gas (Henry Hub)',
    series: 'Henry Hub Natural Gas Spot Price',
    unit: '$ per million Btu',
    file: 'https://datahub.io/core/natural-gas/_r/-/data/daily.csv',
    page: 'https://datahub.io/core/natural-gas',
  },
];

/**
 * The files go back to the 1980s, oldest first, and only the last two rows are
 * needed. A server that ignores this sends the whole file, which also works.
 */
const LAST_ROWS = { range: 'bytes=-400' };

/** One whole row. The first line of a partial file is usually cut short. */
const ROW = /^(\d{4}-\d{2}-\d{2}),(-?\d+(?:\.\d+)?)$/;

async function fetchSeries(def: SeriesDef, opts: FetchOptions): Promise<PriceQuote> {
  const text = await fetchText(def.file, { ...opts, headers: LAST_ROWS });
  const rows = text
    .split('\n')
    .map((line) => ROW.exec(line.trim()))
    .filter((m): m is RegExpExecArray => m !== null)
    .map((m) => ({ period: m[1]!, value: Number(m[2]) }));
  const latest = rows.at(-1);
  if (!latest) throw new Error('no prices in the file');

  // Two rows, so the change comes from the source rather than an estimate.
  const before = rows.at(-2);
  return {
    key: def.key,
    label: def.label,
    value: latest.value,
    unit: def.unit,
    currency: 'USD',
    changePct: before?.value
      ? Number((((latest.value - before.value) / Math.abs(before.value)) * 100).toFixed(2))
      : null,
    // Periods are plain dates, treated as UTC midnight on that day.
    asOf: `${latest.period}T00:00:00.000Z`,
    provenance: {
      source: `U.S. Energy Information Administration, via DataHub (${def.series})`,
      url: def.page,
      retrievedAt: new Date().toISOString(),
    },
  };
}

export async function fetchPrices(opts: FetchOptions = {}): Promise<Fetched<PriceQuote[]>> {
  const started = Date.now();
  const settled = await Promise.allSettled(SERIES.map((s) => fetchSeries(s, opts)));
  const quotes = settled.flatMap((s) => (s.status === 'fulfilled' ? [s.value] : []));
  const errors = settled.flatMap((s, i) =>
    s.status === 'rejected' ? [`${SERIES[i]!.label}: ${errorMessage(s.reason)}`] : [],
  );

  const health: SourceHealth = {
    id: 'prices',
    name: 'Oil and gas prices (EIA, via DataHub)',
    url: 'https://datahub.io/core/oil-prices',
    ok: quotes.length > 0,
    count: quotes.length,
    // Partial failure is reported rather than hidden, so a retired series
    // shows up in /api/health instead of silently vanishing from the bar.
    error: errors.length ? errors.join('; ') : null,
    ms: Date.now() - started,
    checkedAt: new Date().toISOString(),
  };
  return { data: quotes, health };
}
