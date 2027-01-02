import { DurableObject } from 'cloudflare:workers';
import type { Cached, Leader, NewsItem, PriceQuote, Relation, SourceHealth } from './types';
import type { DeltaMessage, Discussion, EarlierReport, Language, LiveMessage, Quake, SourceSummary } from '../shared/live';
import type { Env } from './env';
import { Alerts } from './alerts';
import { Governments } from './government';
import { APART_MS, oneOfEach, paceFor, restFor } from './pace';
import { HubStore, hourOf } from './store';
import { buildRollup, diffRollups, type ConflictBlock, type Rollup } from './rollup';
import { json, respond, TTL, type Snapshot } from './api';
import { errorMessage, fetchIfChanged, type FetchOptions, type Validators } from './lib/http';
import { wasSearched } from './lib/outlets';
import { BATCH, DAILY_NEURONS, translate, type Text } from './lib/translate';
import { LABELS_VERSION, LIVE_SOURCES, relabel, type Fetched, type LiveSource, type Parsed } from './sources/fetchers';
import { fetchLeaders, fetchRelations } from './sources/wikidata';
import { fetchPrices } from './sources/markets';
import { fetchDiscussions } from './sources/discussions';
import { fetchConflicts } from './sources/conflicts';

/**
 * The hub: one Durable Object that is the whole live side of World Pulse.
 *
 * It asks the sources, keeps the news, and holds every reader's socket. Those
 * three belong in one place because they are one loop: something arrives, the
 * stories are re-clustered, and exactly what changed is pushed to everyone
 * looking, in the same few hundred milliseconds. Nothing is polled by readers
 * and nothing is refetched after a push.
 *
 * The loop runs on the object's own alarm rather than a cron trigger. An alarm
 * can fire every few seconds instead of once a minute, can speed up the moment
 * somebody opens the page and slow down when nobody is there, and does not
 * use one of the account's five free cron slots.
 *
 * A single object is a deliberate choice, not a shortcut. There is one global
 * feed, every reader sees the same one, and readers who are only watching
 * cost nothing: their sockets hibernate between pushes.
 */

/** Items older than this are dropped, bounding storage and memory. */
const RETAIN_MS = 7 * 24 * 3_600_000;

/** Hard ceiling on stored items, so a flood of articles cannot exhaust memory. */
const MAX_ITEMS = 10_000;

/**
 * How much longer than the rest reports of war and disaster are kept once the
 * ceiling is reached. A country's status looks back a full week, so its
 * evidence must not be pushed out by a busy few days of everything else. Good
 * news is as rare, and a page that kept only the other two would mislead.
 */
const KEEP_LONGER_MS = 5 * 24 * 3_600_000;

/**
 * How much sooner a report from Arabic makes way than others. There are
 * hundreds a day, and they must not push out the only report from Fiji.
 */
const ARABIC_SOONER_MS = 2 * 24 * 3_600_000;

/** The same for the small news of small places, of which a few days are enough. */
const LOCAL_SOONER_MS = 3 * 24 * 3_600_000;

/**
 * A place that fewer reports than `EARLIER_BELOW` name in a week keeps its last
 * few older ones, so that its page has something to show. They are listed apart,
 * with their dates, and count towards nothing.
 */
const EARLIER_BELOW = 5;
const EARLIER_MOST = 6;
const EARLIER_MS = 365 * 24 * 3_600_000;

/** Reports older than this are not worth translating any more, unless their source says otherwise. */
const TRANSLATE_WITHIN_MS = 24 * 3_600_000;

/**
 * How long a few reports in one language wait for more. A question costs almost
 * as much for one as for six, and the papers this is for are asked twice an hour.
 */
const GATHER_MS = 20 * 60_000;

/** Questions asked of the translator at once. Each takes 10 to 20 seconds. */
const TRANSLATE_AT_ONCE = 3;

/** Reports held for translation. More than this and the oldest are let go. */
const MAX_WAITING = 900;

/** Items dated further ahead than this come from a broken clock. */
const FUTURE_MS = 2 * 3_600_000;

/** Upstream requests in flight at once. Workers allow six connections. */
const CONCURRENCY = 6;

/** How long a sweep waits for slow sources before publishing what it has. */
const FLUSH_MS = 2500;

/** How long a source marked slow has to answer. */
const SLOW_TIMEOUT_MS = 30_000;

/** Re-derive at least this often, so counts and windows age correctly. */
const REDERIVE_MS = 5 * 60_000;

/** A change touching more stories than this is cheaper to reload than to send. */
const MAX_DELTA = 150;

/** Sockets accepted at once. Past this a page falls back to reloading. */
const MAX_SOCKETS = 5000;

/**
 * Slow-moving datasets, refreshed beside the news loop, never inside it.
 *
 * `from` names where one is read. Changing it asks the new source straight
 * away, rather than after whatever wait the old one had earned by failing.
 */
const REFERENCE = {
  prices: { every: 3600, from: 'datahub' },
  discussions: { every: 15 * 60, from: 'lemmy.world' },
  conflicts: { every: 12 * 3600, from: 'ucdp, the files' },
  leaders: { every: 12 * 3600, from: 'wikidata, those in office' },
  relations: { every: 12 * 3600, from: 'wikidata' },
} as const;
type ReferenceId = keyof typeof REFERENCE;

/**
 * How long discussions are shown once they can no longer be read. What people
 * have since taken down should not stay up here.
 */
const DISCUSSIONS_LAST_MS = 2 * 3_600_000;

/** What the loop remembers about one source between sweeps. */
interface SourceState {
  /** Epoch ms it was last asked. */
  askedAt: number;
  /** Set while it is failing: leave it alone until then. */
  restUntil: number;
  /** Fixed offset, so sources asked together do not all come due together. */
  spread: number;
  polls: number;
  failures: number;
  validators: Validators;
  health: SourceHealth | null;
}

interface HubMeta {
  revision: number;
  /** ISO time the last sweep finished. */
  checkedAt: string | null;
  /** Epoch ms somebody last asked for anything. */
  visitedAt: number;
  /** Epoch ms the stories were last derived from the items. */
  derivedAt: number;
  /** Which version of the labelling rules the stored items carry. */
  labels?: number;
}

/** A report that is waiting to be translated. */
interface Waiting {
  item: NewsItem;
  source: string;
  /** When it was put aside, epoch ms. */
  since?: number;
  /** Set once it was answered in a way that could not be trusted. */
  again?: true;
}

interface Translation {
  waiting: Waiting[];
  /** Reports dealt with, kept or not, by id, so that none is paid for twice. */
  done: Record<string, number>;
  /** The UTC day `spent` is for. */
  day: string;
  neurons: number;
  failures: number;
  restUntil: number;
  health: SourceHealth | null;
}

/** The one it came from, or none if that has since been taken off the list. */
const SOURCES = new Map(LIVE_SOURCES.map((s) => [s.id, s]));
const sourceOf = (w: Pick<Waiting, 'source'>): LiveSource | undefined => SOURCES.get(w.source);

/** How old a report from a source may be and still be translated. */
const within = (source: LiveSource | undefined): number => source?.translateWithin ?? TRANSLATE_WITHIN_MS;

const newestFirst = (a: { item: NewsItem }, b: { item: NewsItem }): number =>
  Date.parse(b.item.publishedAt) - Date.parse(a.item.publishedAt);

interface Arrival {
  source: LiveSource;
  parsed: Parsed;
}

const freshSource = (): SourceState => ({
  askedAt: 0,
  restUntil: 0,
  spread: 0.9 + Math.random() * 0.2,
  polls: 0,
  failures: 0,
  validators: {},
  health: null,
});

export class PulseHub extends DurableObject<Env> {
  private readonly store: HubStore;
  private readonly sources: Record<string, SourceState>;
  private readonly reference: Record<string, { from?: string; dueAt: number; failures: number }>;
  private readonly meta: HubMeta;
  private quakes: Quake[];
  /** Older reports, newest first, about the places that hardly any name now. */
  private earlier: Record<string, EarlierReport[]>;
  private leaders: Cached<Leader[]> | null;
  private relations: Cached<Relation[]> | null;
  private conflicts: Cached<ConflictBlock> | null;
  private prices: Cached<PriceQuote[]> | null;
  private discussions: Cached<Discussion[]> | null;
  private readonly translation: Translation;
  private readonly alerts: Alerts;
  private readonly governments: Governments;
  private translating = false;
  /** Something is held that is not stored yet. The end of the sweep stores it. */
  private heldMore = false;
  private loadedItems: Map<string, NewsItem> | null = null;
  private derived: Rollup | null = null;
  private sweeping = false;
  /** Slow sources being asked right now. */
  private readonly apart = new Set<string>();
  private referencing = false;
  private nextSweepAt: number | null = null;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.store = new HubStore(ctx.storage);
    this.sources = this.store.read('sources') ?? {};
    this.reference = this.store.read('reference') ?? {};
    this.meta = this.store.read('meta') ?? { revision: 0, checkedAt: null, visitedAt: 0, derivedAt: 0 };
    this.quakes = this.store.read('quakes') ?? [];
    this.earlier = this.store.read('earlier') ?? {};
    this.leaders = this.store.read('leaders');
    this.relations = this.store.read('relations');
    this.conflicts = this.store.read('conflicts');
    // Kept from before there was any data to keep.
    if (!this.conflicts?.data?.ledger) this.conflicts = null;
    this.prices = this.store.read('prices');
    this.discussions = this.store.read('discussions');
    this.translation = this.store.read('translation') ?? {
      waiting: [], done: {}, day: '', neurons: 0, failures: 0, restUntil: 0, health: null,
    };
    this.alerts = new Alerts(this.store, env, this.scale());
    this.governments = new Governments(this.store, { bridge: env.FETCH_BRIDGE }, this.scale());

    // A feed removed from the registry must not keep reporting its last
    // failure forever, which reads as a broken app rather than a shorter list.
    const live = new Set(LIVE_SOURCES.map((s) => s.id));
    for (const id of Object.keys(this.sources)) if (!live.has(id)) delete this.sources[id];

    // Answered by the runtime itself, so a page can prove its connection is
    // alive without waking this object.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  /*
   * Loaded on first use, not on waking. Between sweeps this object hibernates,
   * so it is rebuilt many times an hour, and most of those wakes find every
   * source unchanged and never look at the news at all.
   */
  private get items(): Map<string, NewsItem> {
    return (this.loadedItems ??= this.loadItems());
  }

  private loadItems(): Map<string, NewsItem> {
    const stored = this.store.readItems();
    if (this.meta.labels === LABELS_VERSION) return new Map(stored.map((i) => [i.id, i]));

    const items = new Map(stored.map((i) => [i.id, relabel(i)]));
    this.meta.labels = LABELS_VERSION;
    // A new revision, so a page that still holds the old labels reloads.
    this.meta.revision += 1;
    this.store.atomically(() => {
      this.store.writeHours(new Set(stored.map((i) => hourOf(i.publishedAt))), items.values());
      this.store.write('meta', this.meta);
    });
    return items;
  }

  /**
   * What readers currently have. Deriving is a pure function of the items and
   * the clock, so after hibernation it is reproduced with the clock it was
   * last run at, and the next comparison is still against what was sent.
   */
  private get rollup(): Rollup {
    return (this.derived ??= this.derive(this.meta.derivedAt || Date.now()));
  }

  private derive(at: number): Rollup {
    return buildRollup([...this.items.values()], this.conflicts?.data ?? null, at);
  }

  // -------------------------------------------------------------------------
  // Requests
  // -------------------------------------------------------------------------

  override async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '');

    if (path === '/api/live') return this.openSocket(request);

    await this.wake();
    if (path === '/api/refresh' && request.method === 'POST') {
      // Only ever brings the next sweep forward. Each source still keeps its
      // own interval, so calling this in a loop cannot hammer an upstream.
      return json({ ok: true, checkedAt: this.meta.checkedAt, counts: this.rollup.counts });
    }
    if (path === '/api/alerts') return this.answerAlerts(request, url.origin);
    if (path.startsWith('/api/government/')) {
      const iso2 = path.slice(-2).toUpperCase();
      const answer = await this.governments.of(iso2, this.leadersOf(iso2), (work) => this.ctx.waitUntil(work));
      return answer ? json(answer) : json({ error: 'not found' }, 404);
    }
    return respond(path, url, this.snapshot(), this.env);
  }

  /** A device asks for alerts, changes what it watches, or wants no more. */
  private async answerAlerts(request: Request, site: string): Promise<Response> {
    if (request.method === 'GET') return json({ key: await this.alerts.publicKey() });
    // Asking for JSON by name makes another site's page ask permission first,
    // and this app gives none.
    if (!request.headers.get('content-type')?.startsWith('application/json')) return json({ error: 'expected JSON' }, 415);
    const text = await readUpTo(request, 8000);
    if (text === null) return json({ error: 'too much' }, 413);
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      return json({ error: 'that is not JSON' }, 400);
    }
    if (request.method === 'DELETE') {
      this.alerts.leave(body);
      return json({ ok: true });
    }
    const answer = await this.alerts.join(body, site);
    return answer.ok ? json(answer) : json({ error: answer.error }, answer.status);
  }

  private async openSocket(request: Request): Promise<Response> {
    if (request.headers.get('upgrade')?.toLowerCase() !== 'websocket') {
      return json({ error: 'expected a websocket' }, 426);
    }
    if (this.ctx.getWebSockets().length >= MAX_SOCKETS) {
      return json({ error: 'too many live readers' }, 503);
    }
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server);
    server.send(
      JSON.stringify({
        type: 'hello',
        revision: this.meta.revision,
        serverTime: new Date().toISOString(),
        checkedAt: this.meta.checkedAt,
        sources: this.summary(),
      } satisfies LiveMessage),
    );
    await this.wake();
    return new Response(null, { status: 101, webSocket: client });
  }

  /** Readers have nothing to say; the socket only carries news outward. */
  override webSocketMessage(): void {}

  override webSocketClose(ws: WebSocket, code: number): void {
    try {
      // 1005 and 1006 describe a close and may not be sent in one.
      ws.close(code === 1005 || code === 1006 ? 1000 : code);
    } catch {
      // Already closed.
    }
  }

  override webSocketError(ws: WebSocket): void {
    this.webSocketClose(ws, 1011);
  }

  // -------------------------------------------------------------------------
  // The loop
  // -------------------------------------------------------------------------

  private pace(now = Date.now()): ReturnType<typeof paceFor> {
    return paceFor({
      pages: this.ctx.getWebSockets().length,
      devices: this.alerts.counts.devices,
      idleMs: now - this.meta.visitedAt,
    }, this.scale());
  }

  /** One in production. Tests against the fixture bridge shorten every wait. */
  private scale(): number {
    const scale = Number(this.env.PACE_SCALE);
    return this.env.FETCH_BRIDGE && scale > 0 ? scale : 1;
  }

  /**
   * When a source may next be asked, at the given pace.
   *
   * Worked out from the current pace every time rather than booked in advance:
   * a source last asked while nobody was here must come due at once when
   * somebody opens the page, not whenever the slow schedule had put it.
   */
  private dueAt(source: LiveSource, stretch: number): number {
    const state = this.sources[source.id];
    const own = state ? Math.max(state.restUntil, state.askedAt + source.every * 1000 * stretch * state.spread) : 0;
    if (!source.limit) return own;
    const others = LIVE_SOURCES.filter((s) => s.limit === source.limit && s.id !== source.id);
    return Math.max(own, ...others.map((s) => (this.sources[s.id]?.askedAt ?? 0) + APART_MS * this.scale()));
  }

  private due(now: number, stretch: number): LiveSource[] {
    const waiting = LIVE_SOURCES.map((source) => ({ source, at: this.dueAt(source, stretch) }))
      .filter((s) => s.at <= now)
      .sort((a, b) => a.at - b.at);
    return oneOfEach(waiting.map((s) => s.source));
  }

  /**
   * Notes that somebody is here and makes sure a sweep is coming, soon if the
   * news has gone stale. This is also what starts the loop on a new deploy:
   * the first request finds no alarm and sets one.
   */
  private async wake(): Promise<void> {
    const now = Date.now();
    if (now - this.meta.visitedAt > 60_000) {
      this.meta.visitedAt = now;
      this.store.write('meta', this.meta);
    }
    if (this.sweeping) return;

    const { sweepMs } = this.pace(now);
    const checked = this.meta.checkedAt ? Date.parse(this.meta.checkedAt) : 0;
    const wanted = Math.max(now, checked + sweepMs);
    const alarm = await this.ctx.storage.getAlarm();
    // An alarm well past its time was lost, as happens when `wrangler dev` is
    // restarted. Trusting it would stop the loop for good.
    const lost = alarm === null || alarm < now - 10_000;
    if (lost || alarm > wanted + 1000) await this.scheduleSweep(wanted);
    else this.nextSweepAt = alarm;
  }

  private async scheduleSweep(at: number): Promise<void> {
    this.nextSweepAt = at;
    await this.ctx.storage.setAlarm(at);
  }

  override async alarm(): Promise<void> {
    // Alerts go out in an alarm of their own, because each is a request and an
    // invocation may only make so many. The news goes first once it is late.
    const late = Date.now() - Date.parse(this.meta.checkedAt ?? '') > this.pace().sweepMs * 2;
    if (this.alerts.ready() && !late) return this.sendAlerts();
    try {
      await this.sweep();
    } catch (err) {
      // Logged, not rethrown: a rethrow would have the runtime retry this
      // sweep on its own schedule and eventually drop the alarm for good.
      console.error('sweep failed:', err);
    } finally {
      this.sweeping = false;
      const now = Date.now();
      const pace = this.pace(now);
      // More was due than one sweep may ask: a first fill, or the first reader
      // after a quiet spell. Go straight on rather than make them wait.
      const backlog = this.due(now, pace.stretch).length >= pace.batch / 2;
      await this.scheduleSweep(now + (backlog || this.alerts.ready() ? 1000 : pace.sweepMs));
    }
    this.ctx.waitUntil(this.refreshReference());
    this.ctx.waitUntil(this.translateWaiting());
    // The countries most in the news first.
    if (this.leaders) this.ctx.waitUntil(this.governments.next(() => this.byNews(), (iso2) => this.leadersOf(iso2)));
  }

  private leadersOf(iso2: string): Leader[] {
    return (this.leaders?.data ?? []).filter((l) => l.countryIso2 === iso2);
  }

  private byNews(): string[] {
    const named = new Map<string, number>();
    for (const story of this.rollup.stories) for (const c of story.countries) named.set(c, (named.get(c) ?? 0) + 1);
    return [...named].sort((a, b) => b[1] - a[1]).map(([c]) => c);
  }

  private async sendAlerts(): Promise<void> {
    this.sweeping = true;
    try {
      await this.alerts.deliver();
    } catch (err) {
      console.error('alerts failed:', err);
    } finally {
      this.sweeping = false;
      const now = Date.now();
      const next = Date.parse(this.meta.checkedAt ?? '') + this.pace(now).sweepMs;
      await this.scheduleSweep(this.alerts.ready() ? now + 1000 : Math.max(now, next || 0));
    }
  }

  /** Asks every source that is due, publishing arrivals as they land. */
  private async sweep(): Promise<void> {
    this.sweeping = true;
    const pace = this.pace();
    const due = this.due(Date.now(), pace.stretch).slice(0, pace.batch);

    let arrivals: Arrival[] = [];
    let timer: ReturnType<typeof setTimeout> | undefined;
    const flush = () => {
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
      const batch = arrivals;
      arrivals = [];
      if (batch.length) this.absorb(batch);
    };

    // Waiting for these would hold back the next sweep, and with it the wires.
    for (const source of due) if (source.slow) this.ctx.waitUntil(this.askApart(source));

    const queue = due.filter((source) => !source.slow);
    const lane = async () => {
      for (let source = queue.shift(); source; source = queue.shift()) {
        const parsed = await this.ask(source);
        if (!parsed) continue;
        if (source.language) {
          this.hold(source, parsed.items ?? []);
          continue;
        }
        arrivals.push({ source, parsed });
        // One slow publisher must not hold up everyone else's news.
        timer ??= setTimeout(flush, FLUSH_MS);
      }
    };
    try {
      await Promise.all(Array.from({ length: CONCURRENCY }, lane));
    } finally {
      flush();
    }

    if (Date.now() - this.meta.derivedAt > REDERIVE_MS) this.publish();

    this.meta.checkedAt = new Date().toISOString();
    this.store.atomically(() => {
      this.store.write('sources', this.sources);
      this.store.write('meta', this.meta);
      // With the validators above: a feed that says "nothing new" next time
      // will not send these again.
      if (this.heldMore) this.store.write('translation', this.translation);
    });
    this.heldMore = false;
    this.broadcast({
      type: 'beat',
      revision: this.meta.revision,
      checkedAt: this.meta.checkedAt,
      checked: due.length,
      sources: this.summary(),
    });
  }

  /** Asks one source. Null means it had nothing new, or failed. */
  private async ask(source: LiveSource): Promise<Parsed | null> {
    const state = (this.sources[source.id] ??= freshSource());
    const url = source.url(state.polls);
    const started = Date.now();
    state.askedAt = started;
    state.polls += 1;

    const health = (ok: boolean, count: number, error: string | null): SourceHealth => ({
      id: source.id,
      name: source.name,
      url,
      ok,
      count,
      error,
      ms: Date.now() - started,
      checkedAt: new Date().toISOString(),
      failures: state.failures,
    });

    const options: FetchOptions = {
      bridge: this.env.FETCH_BRIDGE,
      ...(source.slow ? { timeoutMs: SLOW_TIMEOUT_MS } : {}),
      ...(source.headers ? { headers: source.headers } : {}),
      ...(source.retries === undefined ? {} : { retries: source.retries }),
      ...(source.retryStatuses === undefined ? {} : { retryStatuses: source.retryStatuses }),
    };

    try {
      const answer = await fetchIfChanged(url, options, source.conditional ? state.validators : {});
      const parsed = answer.changed ? source.parse(answer.body) : null;
      state.failures = 0;
      state.restUntil = 0;
      if (answer.changed) state.validators = answer.validators;
      const count = parsed ? (parsed.items ?? parsed.quakes ?? []).length : (state.health?.count ?? 0);
      state.health = health(true, count, null);
      return parsed;
    } catch (err) {
      state.failures += 1;
      state.restUntil = started + restFor(source, state.failures) * this.scale();
      state.health = health(false, 0, errorMessage(err));
      return null;
    }
  }

  /** Asks a slow source on its own and publishes whatever it brings. */
  private async askApart(source: LiveSource): Promise<void> {
    if (this.apart.has(source.id)) return;
    this.apart.add(source.id);
    try {
      const parsed = await this.ask(source);
      if (parsed) this.absorb([{ source, parsed }]);
      this.store.write('sources', this.sources);
    } catch (err) {
      console.error(`${source.id} failed:`, err);
    } finally {
      this.apart.delete(source.id);
    }
  }

  // -------------------------------------------------------------------------
  // Translation
  // -------------------------------------------------------------------------

  /** Puts reports that are not in English aside until they have been translated. */
  private hold(source: LiveSource, items: NewsItem[]): void {
    const { waiting, done } = this.translation;
    const now = Date.now();
    const held = new Map(waiting.map((w) => [w.item.id, w]));
    for (const item of items) {
      const at = Date.parse(item.publishedAt);
      if (!(at > now - within(source)) || at > now + FUTURE_MS) continue;
      const already = held.get(item.id);
      if (already) {
        // Reworded while it waited: translate what it says now.
        if (already.source === source.id && already.item.title !== item.title) {
          already.item = item;
          this.heldMore = true;
        }
        continue;
      }
      // One that is carried is translated again if its headline was changed.
      const was = done[item.id] === undefined ? undefined : this.items.get(item.id);
      if (done[item.id] !== undefined && (!was?.original || was.via !== source.id || was.original.title === item.title)) continue;
      const entry: Waiting = { item, source: source.id, since: now };
      held.set(item.id, entry);
      waiting.push(entry);
      this.heldMore = true;
    }
    waiting.sort(newestFirst);
    waiting.length = Math.min(waiting.length, MAX_WAITING);
  }

  /** What to ask the translator next: a few questions, each about one language, the newest reports first. */
  private questions(now: number): Array<{ language: Language; asked: Array<{ waiting: Waiting; item: NewsItem }> }> {
    const lists = new Map<Language, Waiting[]>();
    for (const w of this.translation.waiting) {
      const language = sourceOf(w)?.language;
      if (!language) continue;
      const list = lists.get(language);
      if (list) list.push(w);
      else lists.set(language, [w]);
    }
    return [...lists]
      .filter(([, list]) => {
        const hurry = (w: Waiting) => sourceOf(w)!.every < 1800 || now - (w.since ?? 0) > GATHER_MS * this.scale();
        return list.length >= BATCH / 2 || list.some(hurry);
      })
      .flatMap(([language, list]) =>
        Array.from({ length: Math.ceil(list.length / BATCH) }, (_, i) => ({
          language,
          asked: list.slice(i * BATCH, (i + 1) * BATCH).map((waiting) => ({ waiting, item: waiting.item })),
        })),
      )
      .sort((a, b) => newestFirst(a.asked[0]!, b.asked[0]!))
      .slice(0, TRANSLATE_AT_ONCE);
  }

  /**
   * Translates the newest of what is waiting, and publishes it as one arrival.
   *
   * Beside the sweep, because an answer takes ten seconds or more and the news
   * in English must not wait for it. Every sweep starts one round at most.
   */
  private async translateWaiting(): Promise<void> {
    const state = this.translation;
    const started = Date.now();
    const today = new Date(started).toISOString().slice(0, 10);
    if (state.day !== today) [state.day, state.neurons] = [today, 0];
    state.waiting = state.waiting.filter((w) => sourceOf(w)?.language && Date.parse(w.item.publishedAt) > started - within(sourceOf(w)));
    if (this.translating || started < state.restUntil || state.neurons >= DAILY_NEURONS) return;
    const questions = this.questions(started);
    if (!questions.length) return;
    this.translating = true;

    try {
      const answers = await Promise.allSettled(
        questions.map(({ language, asked }) =>
          translate(this.env, asked.map(({ item }): Text => ({ title: item.title, summary: item.summary })), language),
        ),
      );

      const bySource = new Map<string, NewsItem[]>();
      const over = new Set<Waiting>();
      const refused = answers.find((a) => a.status === 'rejected');
      // No answer to any of them is an outage, and everything waits. No answer to
      // one of them is something in it, which must not hold up the rest for ever.
      const failed = refused && answers.every((a) => a.status === 'rejected') ? errorMessage(refused.reason) : null;
      let count = 0;
      answers.forEach((answer, i) => {
        if (failed) return;
        if (answer.status === 'fulfilled') state.neurons += answer.value.neurons;
        const { language, asked } = questions[i]!;
        asked.forEach(({ waiting, item }, n) => {
          const text = answer.status === 'fulfilled' ? answer.value.texts[n]! : null;
          // Reworded while the answer was on its way. It waits for the next round.
          if (waiting.item !== item) return;
          if (!text && !waiting.again) {
            waiting.again = true;
            return;
          }
          over.add(waiting);
          if (!text) return;
          count += 1;
          const english = relabel({ ...item, ...text, via: waiting.source, original: { language, title: item.title } });
          const source = sourceOf(waiting);
          if (!source?.keeps?.(english)) return;
          bySource.set(source.id, [...(bySource.get(source.id) ?? []), english]);
        });
      });

      // Filtered, not assigned from `round`: more may have come in meanwhile.
      state.waiting = state.waiting.filter((w) => !over.has(w));
      // Kept for as long as its feed may go on listing it.
      for (const w of over) state.done[w.item.id] = started + within(sourceOf(w)) - TRANSLATE_WITHIN_MS;
      for (const [id, at] of Object.entries(state.done)) if (at < started - 2 * TRANSLATE_WITHIN_MS) delete state.done[id];

      state.failures = failed ? state.failures + 1 : 0;
      state.restUntil = failed ? started + Math.min(30 * 60_000, 30_000 * 2 ** state.failures) * this.scale() : 0;
      state.health = {
        id: 'translation',
        name: 'Translation (Cloudflare Workers AI)',
        url: 'https://developers.cloudflare.com/workers-ai/',
        ok: !failed,
        count,
        error: failed,
        ms: Date.now() - started,
        checkedAt: new Date().toISOString(),
        failures: state.failures,
      };

      const arrivals = [...bySource].flatMap(([id, items]) => {
        const source = SOURCES.get(id);
        return source ? [{ source, parsed: { items } }] : [];
      });
      if (arrivals.length) this.absorb(arrivals);
      this.store.write('translation', state);
      this.heldMore = false;
    } catch (err) {
      console.error('translation failed:', err);
    } finally {
      this.translating = false;
    }
  }

  // -------------------------------------------------------------------------
  // Arrivals
  // -------------------------------------------------------------------------

  /** Merges a batch into storage and memory, then publishes the difference. */
  private absorb(arrivals: Arrival[]): void {
    const now = Date.now();
    const stamp = new Date(now).toISOString();
    const cutoff = now - RETAIN_MS;
    const dirty = new Set<number>();
    const merged = new Map<string, NewsItem>();
    let quakes: Quake[] | null = null;
    const old: NewsItem[] = [];

    for (const { source, parsed } of arrivals) {
      if (parsed.quakes && JSON.stringify(parsed.quakes) !== JSON.stringify(this.quakes)) quakes = parsed.quakes;

      for (const item of parsed.items ?? []) {
        const at = Date.parse(item.publishedAt);
        // A feed with a broken clock would otherwise pin itself to the top.
        if (!Number.isFinite(at) || at > now + FUTURE_MS) continue;
        if (at < cutoff) {
          old.push(item);
          continue;
        }

        const was = merged.get(item.id) ?? this.items.get(item.id);
        if (was) {
          // An outlet's own feed says when it was published, and brings the
          // summary and picture, so it takes over from the search.
          const better = wasSearched(was.via) && !wasSearched(source.id) && item.sourceType === 'news';
          if (was.via !== source.id && !better) continue;
          // Slightly ahead of now: keep the time it was first given here.
          const publishedAt = at > now ? was.publishedAt : item.publishedAt;
          if (
            !better &&
            was.title === item.title &&
            was.summary === item.summary &&
            was.image === item.image &&
            was.publishedAt === publishedAt
          ) {
            continue;
          }
          dirty.add(hourOf(was.publishedAt));
          dirty.add(hourOf(publishedAt));
          merged.set(item.id, { ...item, publishedAt, via: source.id, ...(was.seenAt ? { seenAt: was.seenAt } : {}) });
        } else {
          const publishedAt = at > now ? stamp : item.publishedAt;
          dirty.add(hourOf(publishedAt));
          merged.set(item.id, { ...item, publishedAt, via: source.id, seenAt: stamp });
        }
      }
    }

    const expired = [...this.items.values()].filter((i) => Date.parse(i.publishedAt) < cutoff);
    for (const item of expired) dirty.add(hourOf(item.publishedAt));
    this.remember([...old, ...expired], now);

    if (!dirty.size && !quakes) return;

    const next = new Map(this.items);
    for (const item of expired) next.delete(item.id);
    for (const [id, item] of merged) next.set(id, item);
    if (next.size > MAX_ITEMS) {
      const worth = (i: NewsItem) =>
        Date.parse(i.publishedAt) +
        (i.categories.some((c) => c === 'war' || c === 'disasters' || c === 'good') ? KEEP_LONGER_MS : 0) -
        (i.original?.language === 'ar' ? ARABIC_SOONER_MS : 0) -
        (i.local && !i.categories.length ? LOCAL_SOONER_MS : 0);
      const least = [...next.values()].sort((a, b) => worth(a) - worth(b)).slice(0, next.size - MAX_ITEMS);
      for (const item of least) {
        next.delete(item.id);
        dirty.add(hourOf(item.publishedAt));
      }
    }

    // Storage first. If this throws, memory still matches what is stored and
    // the next sweep finds the same articles again.
    this.store.atomically(() => {
      this.store.writeHours(dirty, next.values());
      if (quakes) this.store.write('quakes', quakes);
    });

    // Derived from the old items while they are still the ones in memory.
    const before = this.rollup;
    this.loadedItems = next;
    if (quakes) this.quakes = quakes;

    this.publish(quakes ? { quakes } : {}, before);
  }

  /** Keeps the last few of these about any place that has next to nothing newer. */
  private remember(old: readonly NewsItem[], now: number): void {
    const found = new Map<string, EarlierReport[]>();
    for (const i of old) {
      const [about] = i.countries;
      if (!about || i.sourceType !== 'news' || Date.parse(i.publishedAt) < now - EARLIER_MS) continue;
      if (this.earlier[about]?.some((e) => e.url === i.url)) continue;
      const report = { title: i.title, url: i.url, outlet: i.outlet.name, publishedAt: i.publishedAt, language: i.original?.language ?? null };
      found.set(about, [...(found.get(about) ?? []), report]);
    }
    if (!found.size) return;

    const newer = new Map<string, number>();
    for (const i of this.items.values()) for (const c of i.countries) newer.set(c, (newer.get(c) ?? 0) + 1);
    let changed = false;
    for (const [about, reports] of found) {
      if ((newer.get(about) ?? 0) >= EARLIER_BELOW) continue;
      const was = this.earlier[about] ?? [];
      const titles = new Set<string>();
      const next = [...was, ...reports]
        .filter((r) => Date.parse(r.publishedAt) > now - EARLIER_MS)
        .sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt))
        // One agency report is found in many papers.
        .filter((r) => !titles.has(r.title.toLowerCase()) && titles.add(r.title.toLowerCase()))
        .slice(0, EARLIER_MOST);
      if (next.map((r) => r.url).join() === was.map((r) => r.url).join()) continue;
      this.earlier[about] = next;
      changed = true;
    }
    if (changed) this.store.write('earlier', this.earlier);
  }

  /** Re-derives everything and pushes what is different to every reader. */
  private publish(extra: Pick<DeltaMessage, 'quakes' | 'prices' | 'discussions'> = {}, before = this.rollup): void {
    const now = Date.now();
    const after = (this.derived = this.derive(now));
    this.meta.derivedAt = now;
    // During a sweep, its end sees to them.
    if (this.alerts.consider(after.stories, now) && !this.sweeping) this.ctx.waitUntil(this.scheduleSweep(now + 1000));
    const diff = diffRollups(before, after);
    const quiet = !diff.stories.length && !diff.removed.length && !diff.countries.length;
    if (quiet && !extra.quakes && !extra.prices && !extra.discussions) return;

    this.meta.revision += 1;
    this.store.write('meta', this.meta);

    if (diff.stories.length + diff.removed.length > MAX_DELTA) {
      this.broadcast({ type: 'resync', revision: this.meta.revision });
      return;
    }
    this.broadcast({
      type: 'delta',
      revision: this.meta.revision,
      at: new Date().toISOString(),
      ...diff,
      counts: after.counts,
      pulse: [],
      ...extra,
    });
  }

  private broadcast(message: LiveMessage): void {
    const sockets = this.ctx.getWebSockets();
    if (!sockets.length) return;
    const text = JSON.stringify(message);
    for (const ws of sockets) {
      try {
        ws.send(text);
      } catch {
        // Closing or gone; the runtime reports it through webSocketClose.
      }
    }
  }

  // -------------------------------------------------------------------------
  // Reference data
  // -------------------------------------------------------------------------

  /**
   * Refreshes whichever slow datasets are due.
   *
   * Outside the sweep because Wikidata can take most of a minute to answer,
   * and news must not wait for it.
   */
  private async refreshReference(): Promise<void> {
    if (this.referencing) return;
    this.referencing = true;
    try {
      for (const id of Object.keys(REFERENCE) as ReferenceId[]) {
        const { from } = REFERENCE[id];
        if (this.reference[id]?.from !== from) this.reference[id] = { from, dueAt: 0, failures: 0 };
        const state = this.reference[id];
        if (state.dueAt > Date.now()) continue;
        let ok = false;
        try {
          ok = await this.refreshOne(id);
        } catch (err) {
          console.error(`${id} refresh failed:`, err);
        }
        state.failures = ok ? 0 : state.failures + 1;
        const wait = REFERENCE[id].every * 1000;
        state.dueAt = Date.now() + (ok ? wait : Math.min(wait, 60_000 * 2 ** state.failures)) * this.scale();
        this.store.write('reference', this.reference);
      }
    } finally {
      this.referencing = false;
    }
  }

  private async refreshOne(id: ReferenceId): Promise<boolean> {
    const options: FetchOptions = { bridge: this.env.FETCH_BRIDGE };
    switch (id) {
      case 'prices': {
        const got = await fetchPrices(options);
        const before = quoteKey(this.prices);
        this.prices = this.keep('prices', this.prices, got, got.data.length > 0);
        if (quoteKey(this.prices) !== before) this.publish({ prices: true });
        return got.health.ok;
      }
      case 'discussions': {
        const got = await fetchDiscussions(options);
        const was = this.discussions;
        const over = !was || Date.parse(was.updatedAt) < Date.now() - DISCUSSIONS_LAST_MS;
        this.discussions = this.keep('discussions', was, got, got.health.ok || over);
        const { data } = this.discussions;
        if (JSON.stringify(data) !== JSON.stringify(was?.data ?? [])) this.publish({ discussions: data });
        return got.health.ok;
      }
      case 'conflicts': {
        const { data, health } = await fetchConflicts(this.conflicts?.data ?? null, options);
        if (!data) {
          if (this.conflicts) this.conflicts = this.keep('conflicts', this.conflicts, { data: this.conflicts.data, health }, false);
          else console.error('conflicts:', health.error);
          return false;
        }
        const before = this.rollup;
        this.conflicts = this.keep('conflicts', this.conflicts, { data, health }, true);
        this.publish({}, before);
        return true;
      }
      case 'leaders': {
        const got = await fetchLeaders(options);
        this.leaders = this.keep('leaders', this.leaders, got, got.data.length > 0);
        return got.health.ok;
      }
      case 'relations': {
        const got = await fetchRelations(options);
        this.relations = this.keep('relations', this.relations, got, got.data.length > 0);
        return got.health.ok;
      }
    }
  }

  /**
   * Stores a refreshed dataset. A failed refresh keeps the previous data and
   * its original date, and records only that the source is failing: old facts
   * labelled as old are more use than an empty panel.
   */
  private keep<T>(id: ReferenceId, was: Cached<T> | null, got: Fetched<T>, usable: boolean): Cached<T> {
    const next: Cached<T> =
      usable || !was
        ? { data: got.data, updatedAt: new Date().toISOString(), ttlSeconds: TTL[id], sources: [got.health] }
        : { ...was, sources: [got.health] };
    this.store.write(id, next);
    return next;
  }

  // -------------------------------------------------------------------------
  // Views of the state
  // -------------------------------------------------------------------------

  private healthLines(): SourceHealth[] {
    return [...LIVE_SOURCES.flatMap((s) => this.sources[s.id]?.health ?? []), ...(this.translation.health ? [this.translation.health] : [])];
  }

  private summary(): SourceSummary {
    const lines = this.healthLines();
    const down = lines.filter((h) => (h.failures ?? 0) >= 2).map(({ id, name, error }) => ({ id, name, error }));
    return { total: lines.length, up: lines.length - down.length, down };
  }

  private snapshot(): Snapshot {
    return {
      revision: this.meta.revision,
      rollup: this.rollup,
      quakes: this.quakes,
      earlier: this.earlier,
      checkedAt: this.meta.checkedAt,
      newsTtl: Math.round((this.pace().sweepMs * 2) / 1000) + 30,
      translation: {
        waiting: this.translation.waiting.length,
        neuronsToday: Math.round(this.translation.neurons),
        dailyLimit: DAILY_NEURONS,
      },
      alerts: this.alerts.counts,
      health: this.healthLines(),
      summary: this.summary(),
      watching: this.ctx.getWebSockets().length,
      nextCheckAt: this.nextSweepAt ? new Date(this.nextSweepAt).toISOString() : null,
      leaders: this.leaders,
      leadersOf: (iso2) => this.governments.leadersOf(iso2, this.leadersOf(iso2)),
      relations: this.relations,
      conflicts: this.conflicts,
      prices: this.prices,
      discussions: this.discussions,
    };
  }
}

/** A request's body, or null if there is more of it than that. The rest is not read. */
async function readUpTo(request: Request, bytes: number): Promise<string | null> {
  const decoder = new TextDecoder();
  let text = '';
  let size = 0;
  for await (const chunk of (request.body ?? []) as AsyncIterable<Uint8Array>) {
    size += chunk.length;
    if (size > bytes) return null;
    text += decoder.decode(chunk, { stream: true });
  }
  return text + decoder.decode();
}

/** What makes prices new: a value or the period it is for, not a refetch. */
const quoteKey = (prices: Cached<PriceQuote[]> | null): string =>
  JSON.stringify((prices?.data ?? []).map((q) => [q.key, q.value, q.asOf]));
