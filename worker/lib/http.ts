/**
 * Single outbound HTTP path for every source.
 *
 * Centralised so timeouts, the user agent, edge caching and error shaping are
 * identical everywhere, and so the dev bridge below has one place to hook.
 */

export const USER_AGENT = 'WorldPulse/1.0 (news reader)';

export interface FetchOptions {
  headers?: Record<string, string>;
  timeoutMs?: number;
  /**
   * Seconds Cloudflare's edge may serve this response from cache. Zero, the
   * default, always asks the origin: the live feeds send validators instead
   * (see Validators), so freshness costs a 304 rather than a stale copy.
   */
  cacheTtl?: number;
  /**
   * Set only in local development. `workerd` resolves DNS itself and ignores
   * any HTTP proxy, so in a sandboxed container every upstream fetch fails.
   * When FETCH_BRIDGE is set, requests are routed through a small local
   * proxy-aware relay (scripts/dev-fetch-bridge.mjs) instead.
   *
   * It is never set in production: `wrangler secret` is not involved, and
   * wrangler.toml does not define it.
   */
  bridge?: string | undefined;
  /**
   * Transient-failure retries. Off by default: a feed that is simply down
   * should fail fast and be reported, not hammered.
   */
  retries?: number;
  /**
   * Which statuses count as transient for this source. Deliberately NOT
   * defaulted to include 429: a rate limit is a service asking to be left
   * alone, and retrying through it is how you get banned.
   */
  retryStatuses?: readonly number[];
  /**
   * For a host that marks its files but sends them whole whatever it is asked.
   * One marked as it was before is then taken for unchanged, and not read.
   */
  tagsHold?: boolean;
}

/** What an upstream gave us last time, sent back so it can answer 304. */
export interface Validators {
  etag?: string;
  lastModified?: string;
}

export type Conditional<T = string> =
  | { changed: false }
  | { changed: true; body: T; validators: Validators };

/** Network errors and timeouts arrive as status 0 and are always transient. */
const DEFAULT_RETRY_STATUSES: readonly number[] = [0, 500, 502, 503, 504];

export class HttpError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = 'HttpError';
  }
}

/**
 * Fetches a URL, returning the body as text. Throws HttpError on failure.
 *
 * With `retries`, transient failures are retried with exponential backoff.
 * The delays stay short because a sweep waits for its slowest source.
 */
export async function fetchText(url: string, options: FetchOptions = {}): Promise<string> {
  const result = await fetchIfChanged(url, options, {});
  // Without validators in the request a 304 cannot be a valid answer.
  if (!result.changed) throw new HttpError('HTTP 304 to an unconditional request', 304);
  return result.body;
}

/**
 * Fetches a URL, letting the upstream say "nothing new" with a 304.
 *
 * The live loop polls the same few dozen feeds around the clock, and most
 * polls find nothing. A 304 has no body, so those polls cost the publisher
 * almost nothing and skip parsing here entirely.
 */
export async function fetchIfChanged(
  url: string,
  options: FetchOptions,
  validators: Validators,
): Promise<Conditional> {
  return persist(options, () => fetchOnce(url, options, validators, asText));
}

/** Tries again after a failure that may pass, as often as the source allows. */
async function persist<T>({ retries = 0, retryStatuses = DEFAULT_RETRY_STATUSES }: FetchOptions, once: () => Promise<T>): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    if (attempt > 0) await new Promise((r) => setTimeout(r, 300 * 3 ** (attempt - 1)));
    try {
      return await once();
    } catch (err) {
      lastErr = err;
      const status = err instanceof HttpError ? err.status : 0;
      if (!retryStatuses.includes(status)) break;
    }
  }
  throw lastErr;
}

/** Fetches a file as it is, for pictures and grids. */
export async function fetchBytes(url: string, options: FetchOptions = {}): Promise<Uint8Array> {
  const result = await persist(options, () => fetchOnce(url, options, {}, async (res) => new Uint8Array(await res.arrayBuffer())));
  if (!result.changed) throw new HttpError('HTTP 304 to an unconditional request', 304);
  return result.body;
}

/**
 * Fetches part of a file, up to the end where `to` is not given. The files are
 * half a gigabyte, so an answer with the whole of one is not read.
 */
export async function fetchPart(url: string, from: number, to: number | null, options: FetchOptions = {}): Promise<Uint8Array> {
  const result = await persist(options, () =>
    fetchOnce(url, { ...options, headers: { ...options.headers, range: `bytes=${from}-${to ?? ''}` } }, {}, async (res) => {
      if (res.status !== 206) {
        await res.body?.cancel();
        throw new HttpError('the whole file came for a part of it', 0);
      }
      return new Uint8Array(await res.arrayBuffer());
    }));
  if (!result.changed) throw new HttpError('HTTP 304 to an unconditional request', 304);
  return result.body;
}

/** Fetches a text file too large to hold, and hands on each piece as it comes. */
export async function fetchLines(url: string, piece: (text: string) => void, options: FetchOptions = {}): Promise<void> {
  await fetchOnce(url, options, {}, async (res) => {
    const decoder = new TextDecoder();
    for await (const bytes of res.body as unknown as AsyncIterable<Uint8Array>) piece(decoder.decode(bytes, { stream: true }));
    piece(decoder.decode());
  });
}

const asText = (res: Response): Promise<string> => res.text();

async function fetchOnce<T>(
  url: string,
  options: FetchOptions,
  validators: Validators,
  read: (res: Response) => Promise<T>,
): Promise<Conditional<T>> {
  const { timeoutMs = 12_000, cacheTtl = 0, headers = {}, bridge, tagsHold } = options;

  const target = bridge ? `${bridge}?url=${encodeURIComponent(url)}` : url;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(target, {
      signal: controller.signal,
      headers: {
        'user-agent': USER_AGENT,
        ...headers,
        ...(validators.etag ? { 'if-none-match': validators.etag } : {}),
        ...(validators.lastModified ? { 'if-modified-since': validators.lastModified } : {}),
      },
      // The bridge is local; caching its responses would hide live changes.
      ...(!bridge && cacheTtl > 0 ? { cf: { cacheTtl, cacheEverything: true } } : {}),
    } as RequestInit);

    const etag = res.headers.get('etag');
    if (res.status === 304 || (tagsHold && res.ok && etag && etag === validators.etag)) {
      await res.body?.cancel();
      return { changed: false };
    }
    if (!res.ok) {
      throw new HttpError(`HTTP ${res.status}: ${excerpt(await res.text())}`, res.status);
    }
    const body = await read(res);
    const lastModified = res.headers.get('last-modified');
    return {
      changed: true,
      body,
      validators: { ...(etag ? { etag } : {}), ...(lastModified ? { lastModified } : {}) },
    };
  } catch (err) {
    if (err instanceof HttpError) throw err;
    if (err instanceof Error && err.name === 'AbortError') {
      throw new HttpError(`timed out after ${timeoutMs}ms`, 0);
    }
    throw new HttpError(err instanceof Error ? err.message : String(err), 0);
  } finally {
    clearTimeout(timer);
  }
}

/** Fetches and parses JSON, with a clear error when the body is not JSON. */
export async function fetchJson<T>(url: string, options: FetchOptions = {}): Promise<T> {
  const text = await fetchText(url, options);
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new HttpError(`expected JSON, got: ${excerpt(text)}`, 0);
  }
}

/**
 * What an upstream said went wrong, fit for the public health page. An error
 * page in HTML or XML is reduced to its title: the rest is markup, and some
 * repeat the full request address, which for a keyed API includes the key.
 */
function excerpt(body: string): string {
  const text = body.trim();
  if (!text) return 'empty response';
  if (!text.startsWith('<')) return text.slice(0, 160).trim();
  return /<title[^>]*>([^<]{1,100})/i.exec(text)?.[1]?.trim() || 'an error page';
}

/** Normalises any thrown value into a short message fit for SourceHealth. */
export const errorMessage = (err: unknown): string =>
  err instanceof Error ? err.message : String(err);
