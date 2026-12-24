import type { StoryView } from '../shared/live';
import type { Env } from './env';
import type { HubStore } from './store';
import { COUNTRIES } from './lib/countries.generated';
import { hash } from './lib/dedupe';
import { newSigningKeys, readSubscription, send, sign, SIGNED_FOR_MS, type SigningKeys, type Subscription } from './lib/push';
import { LABELS_VERSION } from './sources/fetchers';

/**
 * Alerts: notifications to phones and computers that have asked for them.
 *
 * What is kept about a reader is what sending needs and nothing else: the
 * address their browser was given for this, and the countries they watch. There
 * is no account and no name, and turning alerts off deletes both.
 */

/**
 * Outlets that must be reporting a story before anybody is disturbed for it.
 * The same for every topic: with a lower bar for war and disaster, two thirds
 * of all alerts were about those, and good news hardly ever got through.
 */
const OUTLETS = 2;
/** Sent so that a sleeping phone shows it at once. Whether it is sent is not up to this. */
const URGENT = ['war', 'disasters'];

/** A story that takes longer than this to spread is not breaking news. */
const FRESH_MS = 12 * 3_600_000;
/** How long a story is remembered as told. Past `FRESH_MS` it cannot come up again. */
const TOLD_MS = 48 * 3_600_000;

/** Alerts one device gets in a day at most, whatever it watches. */
const A_DAY = 20;

/** Devices kept. The address book is open to anyone, so it has an end. */
const MAX_DEVICES = 2000;
/** New devices a minute. Each costs a request to a push service. */
const NEW_A_MINUTE = 30;

/** Messages sent in one go: an invocation may make 50 requests. */
const AT_ONCE = 40;
const LANES = 6;
const TRIES = 3;
const RETRY_MS = 60_000;
/** Refusals in a row, other than "gone", after which a device is given up on. */
const MAX_REFUSALS = 5;

interface Device extends Subscription {
  countries: string[];
  addedAt: string;
  /** The UTC day `sent` is for. */
  day: string;
  sent: number;
  refusals: number;
}

/** What a phone is told. web/public/sw.js shows it. */
interface Note {
  title: string;
  body: string;
  url: string;
  tag: string;
  at: string;
}

interface Waiting {
  note: Note;
  urgent: boolean;
  /** Device ids. */
  to: string[];
  tries: number;
  /** Epoch ms before which it is not sent. */
  after: number;
}

interface State {
  keys: SigningKeys | null;
  /** Where the app is served from. Push services are told whom to look up. */
  site: string;
  tokens: Record<string, { token: string; until: number }>;
  waiting: Waiting[];
}

interface Told {
  /** The labelling rules the stories were told under. */
  rules: number;
  /** When, by the hash of each report's address. */
  reports: Record<string, number>;
}

export type Answer = { ok: true; known: boolean } | { ok: false; status: number; error: string };

const today = (now: number): string => new Date(now).toISOString().slice(0, 10);
const isUrgent = (s: StoryView): boolean => s.categories.some((c) => URGENT.includes(c));
export const isLarge = (s: StoryView): boolean => s.outletCount >= OUTLETS;

function list(names: string[]): string {
  if (names.length <= 3) return names.join(', ').replace(/, ([^,]*)$/, ' and $1');
  return `${names.slice(0, 2).join(', ')} and ${names.length - 2} more`;
}

function noteOf(s: StoryView, iso2: string): Note {
  const others = s.outletCount - 1;
  const title = s.title.length > 220 ? `${s.title.slice(0, 218).trimEnd()}…` : s.title;
  return {
    title: COUNTRIES[iso2]?.name ?? 'World Pulse',
    body: `${title}\n${s.outlet.name} and ${others} more ${others === 1 ? 'outlet' : 'outlets'}${s.original ? '. Translated' : ''}`,
    url: `/?c=${iso2}`,
    tag: s.id,
    at: s.latestAt,
  };
}

export class Alerts {
  private readonly state: State;
  private readonly told: Told;
  private readonly devices: Map<string, Device>;
  private asked: number[] = [];

  constructor(
    private readonly store: HubStore,
    private readonly env: Pick<Env, 'FETCH_BRIDGE'>,
    /** One in production. Tests wait less. */
    private readonly scale = 1,
  ) {
    this.state = store.read('alerts') ?? { keys: null, site: '', tokens: {}, waiting: [] };
    this.told = store.read('told') ?? { rules: 0, reports: {} };
    this.devices = store.readAll<Device>('device:');
  }

  get counts(): { devices: number; waiting: number } {
    return { devices: this.devices.size, waiting: this.state.waiting.reduce((n, w) => n + w.to.length, 0) };
  }

  private save(): void {
    this.store.write('alerts', this.state);
  }

  /** What a browser needs to subscribe. */
  async publicKey(): Promise<string> {
    if (!this.state.keys) {
      const keys = await newSigningKeys();
      // Asked for twice at once: whoever was first decides.
      this.state.keys ??= keys;
      this.save();
    }
    return this.state.keys.publicKey;
  }

  // -------------------------------------------------------------------------
  // Devices
  // -------------------------------------------------------------------------

  /**
   * Adds a device, or changes what a known one watches.
   *
   * A new one is sent a first notification, and is kept only if its push
   * service takes it. That shows the reader that alerts work, and keeps out
   * addresses somebody made up.
   */
  async join(body: unknown, site: string): Promise<Answer> {
    const { subscription, countries, replaces } = (body ?? {}) as { subscription?: unknown; countries?: unknown; replaces?: unknown };
    const to = readSubscription(subscription);
    if (!to) return { ok: false, status: 400, error: 'that is not an address alerts can be sent to' };
    const id = hash(to.endpoint);
    const before = this.find(replaces);
    const was = this.devices.get(this.find(to.endpoint) ?? before ?? '');
    const watching = Array.isArray(countries)
      ? [...new Set(countries.filter((c): c is string => typeof c === 'string' && c in COUNTRIES))].sort()
      : (was?.countries ?? []);

    if (was) {
      const next: Device = { ...was, ...to, countries: watching };
      if (JSON.stringify(next) !== JSON.stringify(was)) this.keep(id, next);
      if (before && before !== id) this.forget(before);
      return { ok: true, known: true };
    }

    const now = Date.now();
    this.asked = this.asked.filter((at) => at > now - 60_000);
    if (this.devices.size >= MAX_DEVICES || this.asked.length >= NEW_A_MINUTE) {
      return { ok: false, status: 503, error: 'too many devices are asking for alerts' };
    }
    this.asked.push(now);
    if (this.state.site !== site) {
      this.state.site = site;
      this.state.tokens = {};
    }

    const names = watching.map((c) => COUNTRIES[c]!.name);
    const hello: Note = {
      title: 'Alerts are on',
      body: names.length
        ? `You will hear when two or more outlets report the same story from ${list(names)}.`
        : 'Watch a country to hear when two or more outlets report the same story from it.',
      url: '/',
      tag: 'alerts-on',
      at: new Date(now).toISOString(),
    };
    const status = await this.deliverOne(to, hello, true);
    if (status < 200 || status > 299) {
      return { ok: false, status: 502, error: status ? `the push service answered ${status}` : 'the push service could not be reached' };
    }
    this.keep(id, { ...to, countries: watching, addedAt: hello.at, day: '', sent: 0, refusals: 0 });
    return { ok: true, known: false };
  }

  /** Forgets a device. Knowing its address is what proves it is yours. */
  leave(body: unknown): void {
    const id = this.find((body as { endpoint?: unknown } | null)?.endpoint);
    if (id) this.forget(id);
  }

  /** The id of the device with exactly this address. */
  private find(endpoint: unknown): string | null {
    if (typeof endpoint !== 'string') return null;
    const id = hash(endpoint);
    return this.devices.get(id)?.endpoint === endpoint ? id : null;
  }

  private keep(id: string, device: Device): void {
    this.devices.set(id, device);
    this.store.write(`device:${id}`, device);
  }

  private forget(id: string): void {
    if (this.devices.delete(id)) this.store.remove(`device:${id}`);
  }

  // -------------------------------------------------------------------------
  // What is worth an alert
  // -------------------------------------------------------------------------

  /**
   * Looks for stories that have just become large, and lines up an alert for
   * everyone watching the country each is about. Returns whether there is
   * anything to send.
   *
   * A story is told once. It is recognised by its reports, not by its id: two
   * stories that turn out to be one would otherwise be told again.
   */
  consider(stories: readonly StoryView[], now = Date.now()): boolean {
    const { reports } = this.told;
    // On a first run, and after a change to how stories are read, what is
    // large already is not news.
    const quiet = this.told.rules !== LABELS_VERSION;
    const waiting: Waiting[] = [];
    let changed = quiet;

    for (const s of stories) {
      if (!isLarge(s) || now - Date.parse(s.firstSeenAt) > FRESH_MS) continue;
      const ids = s.citations.map((c) => hash(c.url));
      const known = ids.some((id) => reports[id] !== undefined);
      // Later reports of it count as told too, should it ever split.
      for (const id of ids) reports[id] ??= now;
      if (known) continue;
      changed = true;
      const iso2 = s.countries[0];
      if (quiet || !iso2) continue;
      const to = [...this.devices].filter(([, d]) => d.countries.includes(iso2) && (d.day !== today(now) || d.sent < A_DAY));
      if (!to.length) continue;
      for (const [id, d] of to) this.keep(id, { ...d, day: today(now), sent: d.day === today(now) ? d.sent + 1 : 1 });
      waiting.push({ note: noteOf(s, iso2), urgent: isUrgent(s), to: to.map(([id]) => id), tries: 0, after: 0 });
    }

    if (changed) {
      this.told.rules = LABELS_VERSION;
      for (const [id, at] of Object.entries(reports)) if (now - at > TOLD_MS) delete reports[id];
      this.store.write('told', this.told);
    }
    if (waiting.length) {
      this.state.waiting.push(...waiting);
      this.save();
    }
    return waiting.length > 0;
  }

  // -------------------------------------------------------------------------
  // Sending
  // -------------------------------------------------------------------------

  /** Whether something could be sent right now. */
  ready(now = Date.now()): boolean {
    return this.state.waiting.some((w) => w.after <= now);
  }

  /** Sends what is due, as much as one invocation may. */
  async deliver(now = Date.now()): Promise<void> {
    const batch: Array<{ from: Waiting; id: string }> = [];
    for (const w of this.state.waiting) {
      if (w.after > now) continue;
      for (const id of w.to.splice(0, AT_ONCE - batch.length)) batch.push({ from: w, id });
      if (batch.length >= AT_ONCE) break;
    }
    // Taken off before they are sent. Should this be cut short, an alert that
    // never comes is better than one that comes twice.
    this.state.waiting = this.state.waiting.filter((w) => w.to.length);
    this.save();

    const again = new Map<Waiting, string[]>();
    const lane = async () => {
      for (let next = batch.shift(); next; next = batch.shift()) {
        const { from, id } = next;
        const device = this.devices.get(id);
        if (!device) continue;
        const status = await this.deliverOne(device, from.note, from.urgent);
        if (status >= 200 && status < 300) {
          if (device.refusals) this.amend(id, { refusals: 0 });
        } else if (status === 404 || status === 410) {
          // Alerts were turned off in the browser, or the app was removed.
          this.forget(id);
        } else if (status === 0 || status === 429 || status >= 500) {
          again.set(from, [...(again.get(from) ?? []), id]);
        } else {
          console.error(`a push service refused an alert: ${new URL(device.endpoint).hostname} answered ${status}`);
          if (device.refusals + 1 >= MAX_REFUSALS) this.forget(id);
          else this.amend(id, { refusals: device.refusals + 1 });
        }
      }
    };
    await Promise.all(Array.from({ length: LANES }, lane));

    for (const [w, to] of again) {
      if (w.tries + 1 >= TRIES) continue;
      this.state.waiting.push({ ...w, to, tries: w.tries + 1, after: Date.now() + RETRY_MS * this.scale * 4 ** w.tries });
    }
    if (again.size) this.save();
  }

  /** Changes a device as it is now, which may not be as it was before sending. */
  private amend(id: string, change: Partial<Device>): void {
    const device = this.devices.get(id);
    if (device) this.keep(id, { ...device, ...change });
  }

  private async deliverOne(to: Subscription, note: Note, urgent: boolean): Promise<number> {
    const publicKey = await this.publicKey();
    const token = await this.tokenFor(new URL(to.endpoint).origin);
    return send({ to, message: JSON.stringify(note), urgent, token, publicKey, bridge: this.env.FETCH_BRIDGE });
  }

  /** One signature serves a whole push service until it is close to running out. */
  private async tokenFor(service: string): Promise<string> {
    const now = Date.now();
    const held = this.state.tokens[service];
    if (held && held.until > now) return held.token;
    const token = await sign(this.state.keys!, service, this.state.site, now);
    for (const [name, t] of Object.entries(this.state.tokens)) if (t.until <= now) delete this.state.tokens[name];
    this.state.tokens[service] = { token, until: now + SIGNED_FOR_MS - 3_600_000 };
    this.save();
    return token;
  }
}
