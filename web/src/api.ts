/** Typed client for the worker API, plus the live connection. */

import type { SearchFile } from './find';
import type {
  Band,
  CitiesResponse,
  CountryLive,
  Counts,
  DeltaMessage,
  Discussion,
  EarlierReport,
  LiveMessage,
  Place,
  Quake,
  SourceSummary,
  StoryView,
} from '../../shared/live';
import type { Government } from '../../shared/government';
import type { HazardIndex } from '../../shared/hazards';
import type { WeatherIndex } from '../../shared/weather';

export type { Band, Citation, CountryLive, Counts, DeltaMessage, Discussion, Place, Quake, SourceSummary, StoryView } from '../../shared/live';

export interface Meta {
  updatedAt: string | null;
  ageSeconds: number | null;
  stale: boolean;
  ttlSeconds: number;
  sources: Array<{ id: string; name: string; ok: boolean; count: number; error: string | null; checkedAt: string }>;
}

export interface CountryRow extends CountryLive {
  iso3: string;
  name: string;
  capital: string | null;
  continent: string | null;
  centroid: [number, number];
  /** West is greater than east when the country crosses the antimeridian. */
  bbox: [number, number, number, number];
}

export interface PriceView {
  key: string;
  label: string;
  value: number;
  unit: string;
  currency: string;
  changePct: number | null;
  asOf: string;
  provenance: Source;
}

export interface Source {
  source: string;
  url: string | null;
  retrievedAt: string;
}

export interface Organization {
  name: string;
  wikidataId: string;
  abbreviation: string | null;
}

export interface RelationLine {
  iso2: string;
  name: string;
  centroid: [number, number];
  basis: string;
  kind: 'pact' | 'adversary';
}

export interface CountryDetail {
  revision: number;
  country: Pick<CountryRow, 'iso2' | 'iso3' | 'name' | 'capital' | 'continent' | 'centroid' | 'bbox'>;
  leaders: Array<{ role: string; name: string; since: string | null; source: Source }>;
  status: {
    status: CountryRow['status'];
    label: string;
    basis: CountryRow['basis'];
    reason: string;
    evidence: Source[];
    conflictStories: number;
  };
  conflicts: Array<{
    name: string;
    sideA: Array<{ name: string; iso2: string | null }>;
    sideB: Array<{ name: string; iso2: string | null }>;
    deaths: number | null;
    typeOfViolence: string | null;
    startDate: string | null;
    latestEventDate: string | null;
    source: Source;
  }>;
  relations: {
    organizations: Organization[];
    /** Countries sharing this country's most specific multilateral body. */
    sharedWith: RelationLine[];
    /** The body those shared memberships were computed from. */
    anchorOrganization: Organization | null;
    source: Source;
  } | null;
  lines: RelationLine[];
  stories: StoryView[];
  newsTotal: number;
  /** The city it was narrowed to. */
  place: Place | null;
  /** The same stories by topic, whichever topic was asked for. */
  topics: Record<string, number>;
  everyTopicTotal: number;
  /** The last reports about a place that has had almost none this week. */
  earlier: EarlierReport[];
  benchmarkPrices: PriceView[];
  localPrices: { available: boolean; note: string };
  confidence: {
    total: number;
    band: Band;
    parts: Array<{ label: string; ok: boolean; detail: string }>;
  };
  meta: { news: Meta; leaders: Meta; relations: Meta; conflicts: Meta; prices: Meta };
}

export interface AppMeta {
  categories: Array<{ id: string; label: string }>;
  statuses: Array<{ id: string; label: string }>;
  accuracyBands: Array<{ id: string; label: string; rule: string }>;
  regions: string[];
  sourceTypes: Array<{ id: string; label: string }>;
  timeRanges: Array<{ id: number; label: string }>;
  imagery: { active: string; google3dAvailable: boolean; ionAvailable: boolean };
}

export interface FeedResponse {
  revision: number;
  stories: StoryView[];
  total: number;
  counts: Counts;
  discussions: Discussion[];
  meta: Meta;
}

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

async function get<T>(path: string, request: RequestInit = {}): Promise<T> {
  const res = await fetch(path, { headers: { accept: 'application/json' }, ...request });
  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      const body = (await res.json()) as { error?: string; message?: string; detail?: string };
      detail = body.message ?? body.detail ?? body.error ?? detail;
    } catch {
      // Keep the status-only message.
    }
    throw new ApiError(detail, res.status);
  }
  return (await res.json()) as T;
}

/** Milliseconds an answer may take, and how long when it is asked for once more. */
const PATIENCE = [8_000, 25_000] as const;

/** Asks a second time when no answer comes, so that nobody is left before an empty page. */
async function surely<T>(path: string): Promise<T> {
  const ask = async (ms: number): Promise<T> => {
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), ms);
    try {
      return await get<T>(path, { signal: stop.signal });
    } catch (err) {
      if (err instanceof ApiError) throw err;
      throw new ApiError(stop.signal.aborted ? 'the server took too long to answer' : 'the server could not be reached', 0);
    } finally {
      clearTimeout(timer);
    }
  };
  try {
    return await ask(PATIENCE[0]);
  } catch (err) {
    const { status } = err as ApiError;
    if (status >= 400 && status < 500) throw err;
    await new Promise((done) => setTimeout(done, 700));
    return ask(PATIENCE[1]);
  }
}

const send = <T>(method: 'POST' | 'DELETE', path: string, body: unknown): Promise<T> =>
  get<T>(path, { method, headers: { accept: 'application/json', 'content-type': 'application/json' }, body: JSON.stringify(body) });

export const api = {
  meta: () => get<AppMeta>('/api/meta'),
  feed: (query: string) => get<FeedResponse>(`/api/feed?${query}`),
  cities: (query: string) => get<CitiesResponse>(`/api/cities${query ? `?${query}` : ''}`),
  countries: () => get<{ revision: number; countries: CountryRow[]; meta: Meta }>('/api/countries'),
  country: (iso2: string, query = '') => surely<CountryDetail>(`/api/country/${iso2}?${query}`),
  government: (iso2: string) => get<Government>(`/api/government/${iso2}`),
  prices: () => get<{ prices: PriceView[]; meta: Meta; note: string }>('/api/prices'),
  quakes: () => get<{ quakes: Quake[]; meta: Meta; note: string }>('/api/quakes'),
  hazards: () => get<HazardIndex>('/api/hazards'),
  weather: () => get<WeatherIndex>('/api/weather'),
  /** `rain/<time>/near` or the like. Kept by the browser: the past does not change. */
  weatherPicture: async (which: string): Promise<ArrayBuffer> => {
    const res = await fetch(`/api/weather/${which}`);
    if (!res.ok) throw new ApiError(`HTTP ${res.status}`, res.status);
    return res.arrayBuffer();
  },
  /** Every town of any size, and what else countries are called. Part of the page, not of the news. */
  searchFile: () => get<SearchFile>(new URL('data/search.json', document.baseURI).href),
  alertsKey: () => get<{ key: string }>('/api/alerts'),
  joinAlerts: (subscription: PushSubscription, countries: string[]) => send<{ ok: true }>('POST', '/api/alerts', { subscription, countries }),
  leaveAlerts: (endpoint: string) => send<{ ok: true }>('DELETE', '/api/alerts', { endpoint }),
};

/** `polling` means the socket is unavailable but the API still answers. */
export type LiveState = 'connecting' | 'live' | 'polling';

export interface LiveHandlers {
  onState: (state: LiveState) => void;
  /** The server's clock, so relative times are right on a wrong local one. */
  onClock: (serverTime: string) => void;
  /** Sources were just checked, whether or not anything was new. */
  onChecked: (checkedAt: string | null, sources: SourceSummary) => void;
  onDelta: (delta: DeltaMessage) => void;
  /** Reload if this page is behind the given revision; null means regardless. */
  onBehind: (revision: number | null) => void;
}

/** Longest silence before the connection is assumed dead. Sweeps are 20 s apart. */
const SILENCE_MS = 50_000;
const POLL_MS = 60_000;

/**
 * Holds a socket to the hub open for as long as the page is.
 *
 * Reconnects with backoff. If the socket cannot be opened at all, because a
 * network blocks them or the hub is full, the caller is asked to reload once a
 * minute instead, and attempts to connect continue in the background.
 */
export function subscribeLive(handlers: LiveHandlers): () => void {
  let socket: WebSocket | null = null;
  let failures = 0;
  let heardAt = 0;
  let retry: number | undefined;
  let polledAt = 0;
  let closed = false;

  const connect = () => {
    window.clearTimeout(retry);
    if (closed) return;
    const url = new URL('/api/live', window.location.href);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(url);
    socket = ws;
    heardAt = Date.now();

    ws.addEventListener('message', (event: MessageEvent<string>) => {
      heardAt = Date.now();
      if (event.data === 'pong') return;
      let message: LiveMessage;
      try {
        message = JSON.parse(event.data) as LiveMessage;
      } catch {
        return;
      }
      switch (message.type) {
        case 'hello':
          failures = 0;
          handlers.onClock(message.serverTime);
          handlers.onState('live');
          handlers.onChecked(message.checkedAt, message.sources);
          handlers.onBehind(message.revision);
          break;
        case 'beat':
          handlers.onChecked(message.checkedAt, message.sources);
          handlers.onBehind(message.revision);
          break;
        case 'delta':
          handlers.onDelta(message);
          break;
        case 'resync':
          handlers.onBehind(null);
          break;
      }
    });

    ws.addEventListener('close', () => {
      if (socket !== ws) return;
      socket = null;
      if (closed) return;
      failures += 1;
      handlers.onState(failures > 2 ? 'polling' : 'connecting');
      // Spread out, so a redeploy does not bring every reader back at once.
      const delay = Math.min(60_000, 1000 * 2 ** (failures - 1)) * (0.7 + Math.random() * 0.6);
      retry = window.setTimeout(connect, delay);
    });
  };

  const drop = () => {
    const ws = socket;
    socket = null;
    ws?.close();
  };

  const watchdog = window.setInterval(() => {
    const now = Date.now();
    if (socket?.readyState === WebSocket.OPEN) {
      if (now - heardAt > SILENCE_MS + 15_000) {
        // Asleep laptops and changed networks leave sockets that never close.
        drop();
        connect();
      } else if (now - heardAt > SILENCE_MS) {
        socket.send('ping');
      }
    } else if (failures > 2 && now - polledAt > POLL_MS) {
      polledAt = now;
      handlers.onBehind(null);
    }
  }, 5000);

  const wake = () => {
    if (document.visibilityState === 'visible' && !socket) connect();
  };
  document.addEventListener('visibilitychange', wake);
  window.addEventListener('online', wake);

  connect();

  return () => {
    closed = true;
    window.clearTimeout(retry);
    window.clearInterval(watchdog);
    document.removeEventListener('visibilitychange', wake);
    window.removeEventListener('online', wake);
    drop();
  };
}
