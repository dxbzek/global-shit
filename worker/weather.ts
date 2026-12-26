import { DurableObject } from 'cloudflare:workers';
import {
  AHEAD_LEADS,
  leadOf,
  within,
  type Ahead,
  type CellRow,
  type Check,
  type Detail,
  type PictureHead,
  type RainFrame,
  type Storm,
  type StormPlace,
  type WeatherIndex,
} from '../shared/weather';
import type { Fire, HazardIndex } from '../shared/hazards';
import type { Env } from './env';
import { json, notFound } from './api';
import { deflate } from './lib/hdf5';
import { GONE } from './lib/fires';
import { checkRain, cloudsAhead, pool, rainAhead } from './lib/forecast';
import { readGrib } from './lib/grib';
import { errorMessage, type Validators } from './lib/http';
import { readClouds, readRain, type Pictures } from './lib/sky';
import { fetchFires } from './sources/fires';
import { fetchAhead, fetchTracks, isOut, type AheadKind } from './sources/forecast';
import { cycleOf, fetchPicture, fetchReports, fetchStorms, listClouds, listRain, stormKind, type StormReport } from './sources/sky';

/**
 * Keeps the last day of the world's weather, and the next three.
 *
 * It is an object of its own, apart from the news: reading one of NOAA's grids
 * takes a few seconds of work, and no headline should wait for that. Each file
 * is fetched once, made into two small pictures, checked against what airports
 * reported at the time, and then served to everybody from here.
 *
 * The storms and the large fires are kept here as well, as they come from the same
 * sort of place at the same sort of pace, and are to be had without the weather.
 *
 * The days to come are NOAA's own forecast, which is made anew every six hours.
 * One is kept until all of the next is here. Every three hours the forecasts made
 * for that hour, up to three days before, are held against what airports report,
 * so that it can be said how often such forecasts come true.
 *
 * One file is read per alarm, so that no single one takes long. On its first
 * day, and after a gap, the alarms follow each other until the day is full.
 */

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
/** Rain is kept for every half hour, and the newest whatever its time. */
const EVERY = 30 * MIN;
/** With somebody watching, how often NOAA is asked for a newer picture. */
const WATCHED = 5 * MIN;
/** Between one picture of the past and the next. */
const BETWEEN = 1500;
/** Since weather was last asked for, for somebody to count as watching. */
const LEFT = 15 * MIN;
/** Rain is published some 20 minutes after its time, so just after that is when to look. */
const PUBLISHED = 25 * MIN;
/** Airports report every half hour or hour. Further off than this is other weather. */
const SAME_TIME_MIN = 20;
/** A picture lacking more of the world than this is not one of the world. */
const MOST_MISSING = 0.1;
/** Times a picture missing from the past is looked for before it is given up. */
const TRIES = 2;

/** From the start of a run of the forecast until all of it that is used is out. */
const RUN_OUT = 4 * HOUR + 5 * MIN;
/** Hours of a run that are kept: rain for each of the first, then for every third as clouds are all along. */
const HOURLY = 24;
const LAST = 84;
/** Between one check of past forecasts and the next, and how many are kept. */
const CHECK_EVERY = 3 * HOUR;
const CHECKS = 8;
/** Airports report about 25 minutes before their reports are all here, and up to this far from the hour. */
const REPORTED = 25 * MIN;
const NEAR_HOUR_MIN = 30;

type Kind = 'rain' | 'clouds';
/** Where the pictures of one run are kept, apart from those of what was seen. */
type Shelf = `${number}/${AheadKind}`;
const shelf = (run: number, kind: AheadKind): Shelf => `${run}/${kind}`;
type What = WeatherIndex['late'][number]['what'] | 'fires';

interface Run {
  /** When it began. */
  at: number;
  rain: number[];
  clouds: number[];
  /** When the last of it came. Null while it is still coming, and then it is not shown. */
  done: number | null;
}

/** How the forecasts for one hour did, by how long before they were made. In the order of AHEAD_LEADS. */
interface PastCheck {
  at: number;
  leads: CellRow[][];
}

interface State {
  rain: RainFrame[];
  clouds: number[];
  /** Oldest first: the one shown, the one before it for a while, and the one that is coming. */
  runs: Run[];
  /** Where a run has the storms go. */
  tracks: { run: number; storms: Record<string, StormPlace[]> };
  /** Every storm of each six-hourly bulletin of the day. */
  storms: Array<{ cycle: number; reports: StormReport[] }>;
  stormsAsked: number;
  fires: Fire[];
  firesAsked: number;
  /** What each satellite's list was marked with when it was last read. */
  firesSeen: Record<string, Validators>;
  world: Check | null;
  late: Partial<Record<What, { since: number; why: string }>>;
  /** Past pictures looked for in vain, by kind and time. */
  tried: Record<string, number>;
  asked: number;
}

const FIRST: State = { rain: [], clouds: [], runs: [], tracks: { run: 0, storms: {} }, storms: [], stormsAsked: 0, fires: [], firesAsked: 0, firesSeen: {}, world: null, late: {}, tried: {}, asked: 0 };

export class WeatherHub extends DurableObject<Env> {
  private readonly sql: SqlStorage;
  private state: State;
  private readonly scale: number;
  private working = false;
  /** Kept apart from the state, which is written much more often. */
  private readonly checks: PastCheck[];
  /** After a forecast picture did not come, when to ask for one again. */
  private aheadFrom = 0;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS pictures (kind TEXT NOT NULL, at INTEGER NOT NULL, detail TEXT NOT NULL, data BLOB NOT NULL, PRIMARY KEY (kind, at, detail))');
    this.sql.exec('CREATE TABLE IF NOT EXISTS notes (name TEXT PRIMARY KEY, value TEXT NOT NULL)');
    const [saved] = this.sql.exec<{ value: string }>("SELECT value FROM notes WHERE name = 'state'").toArray();
    this.state = { ...structuredClone(FIRST), ...(saved ? (JSON.parse(saved.value) as Partial<State>) : {}) };
    const [checks] = this.sql.exec<{ value: string }>("SELECT value FROM notes WHERE name = 'checks'").toArray();
    this.checks = checks ? (JSON.parse(checks.value) as PastCheck[]) : [];
    this.scale = env.FETCH_BRIDGE ? Number(env.PACE_SCALE) || 1 : 1;
  }

  private get options() {
    return { bridge: this.env.FETCH_BRIDGE };
  }

  private save(): void {
    this.sql.exec("INSERT OR REPLACE INTO notes (name, value) VALUES ('state', ?)", JSON.stringify(this.state));
  }

  // -------------------------------------------------------------------------
  // Asking
  // -------------------------------------------------------------------------

  override async fetch(request: Request): Promise<Response> {
    const path = new URL(request.url).pathname.replace(/\/+$/, '');
    if (path === '/api/weather') {
      const now = Date.now();
      // Somebody is watching. Written now and then, since every write counts.
      if (now - this.state.asked > LEFT / 3) {
        this.state.asked = now;
        this.save();
      }
      await this.wake();
      return json(this.index(now), 200, { 'cache-control': 'no-store' });
    }
    if (path === '/api/hazards') {
      await this.wake();
      return json(this.hazards(Date.now()), 200, { 'cache-control': 'no-store' });
    }
    const ahead = /^\/api\/weather\/ahead\/(\d{12,14})\/(rain|clouds)\/(\d{12,14})$/.exec(path);
    if (ahead) return this.picture(shelf(Number(ahead[1]), ahead[2] as AheadKind), Number(ahead[3]), 'far');
    const m = /^\/api\/weather\/(rain|clouds)\/(\d{12,14})\/(near|far)$/.exec(path);
    return m ? this.picture(m[1] as Kind, Number(m[2]), m[3] as Detail) : notFound();
  }

  private picture(kind: Kind | Shelf, at: number, detail: Detail): Response {
    const [row] = this.sql.exec<{ data: ArrayBuffer }>('SELECT data FROM pictures WHERE kind = ? AND at = ? AND detail = ?', kind, at, detail).toArray();
    if (!row) return notFound();
    return new Response(row.data, {
      headers: {
        'content-type': 'application/octet-stream',
        // What the sky looked like at a time in the past does not change, nor what a run of the forecast said.
        'cache-control': 'public, max-age=86400, immutable',
      },
    });
  }

  private index(now: number): WeatherIndex {
    const { world, late } = this.state;
    const { rain, clouds } = this.day();
    return {
      now,
      rain,
      clouds,
      ahead: this.ahead(now, rain.at(-1)?.at ?? 0),
      storms: this.storms(),
      world,
      late: (Object.keys(late) as What[]).flatMap((what) => (what === 'fires' ? [] : [{ what, ...late[what]! }])),
    };
  }

  /** The last finished forecast, from where the satellites leave off. */
  private ahead(now: number, seen: number): Ahead | null {
    const run = this.state.runs.filter((r) => r.done !== null).at(-1);
    const from = Math.max(seen, now - 30 * MIN);
    const rain = run?.rain.filter((at) => at > from) ?? [];
    return run && rain.length ? { run: run.at, rain, clouds: run.clouds.filter((at) => at > from - 3 * HOUR) } : null;
  }

  /** What is out there now, for the globe without the weather. */
  private hazards(now: number): HazardIndex {
    return {
      now,
      storms: this.storms().filter((s) => !s.over),
      // Again here, for when there is no newer list.
      fires: this.state.fires.filter((f) => now - f.last <= GONE),
    };
  }

  /** The bulletins turned about: each storm with where it has been. */
  private storms(): Storm[] {
    const newest = this.state.storms.at(-1);
    const storms = new Map<string, Storm>();
    for (const { reports } of this.state.storms) {
      for (const { id, name, point } of reports) {
        const storm = storms.get(id) ?? { id, name, kind: '', track: [] };
        // It may have been named since. The same report can be in two bulletins.
        storm.name = name;
        storm.kind = stormKind(id, point.wind);
        storm.track = [...storm.track.filter((p) => p.at !== point.at), point];
        storms.set(id, storm);
      }
    }
    // One that is not in the last bulletin is over, but was there earlier in the day.
    return [...storms.values()].map((s) => {
      if (!newest?.reports.some((r) => r.id === s.id)) return { ...s, over: true };
      const ahead = this.state.tracks.storms[s.id]?.filter((p) => p.at > s.track.at(-1)!.at);
      return ahead?.length ? { ...s, ahead } : s;
    });
  }

  // -------------------------------------------------------------------------
  // The loop
  // -------------------------------------------------------------------------

  /** Makes sure the next look is on its way, sooner if somebody is watching. */
  async wake(): Promise<void> {
    if (this.working) return;
    const now = Date.now();
    const alarm = await this.ctx.storage.getAlarm();
    const wanted = this.next(now);
    // One well past its time was lost. See PulseHub.wake.
    if (alarm === null || alarm < now - 10_000 || alarm > wanted + 1000) await this.ctx.storage.setAlarm(wanted);
  }

  private lookedAt = 0;
  /** What is still to be asked for in this look round. */
  private errands: Array<[What, () => Promise<boolean>]> = [];
  /** When to look again: at once on a first start, every few minutes for a reader, or when the next half hour is out. */
  private next(now: number): number {
    if ((!this.state.rain.length && !this.lookedAt) || !this.state.firesAsked) return now;
    if (this.errands.length || this.gaps(now).length || this.wanted(now).length) return now + BETWEEN * this.scale;
    if (now - this.state.asked < LEFT || this.state.late.rain || this.state.late.forecast) return Math.max(now, this.lookedAt + WATCHED * this.scale);
    const next = Math.ceil((now + 1 - PUBLISHED) / EVERY) * EVERY + PUBLISHED;
    return now + (next - now) * this.scale;
  }

  override async alarm(): Promise<void> {
    this.working = true;
    try {
      await this.look();
    } catch (err) {
      // Not rethrown: the runtime would then set the pace, and give up in the end.
      console.error('weather failed:', err);
    } finally {
      this.working = false;
      const now = Date.now();
      await this.ctx.storage.setAlarm(this.next(now));
    }
  }

  /** Fetches one new picture, or if there is none one of the past. */
  private async look(): Promise<void> {
    const now = Date.now();
    if (now - this.lookedAt >= WATCHED * this.scale * 0.9) {
      this.lookedAt = now;
      this.errands = [
        ['rain', () => this.newRain(now)],
        ['clouds', () => this.newClouds(now)],
        ['storms', () => this.newStorms(now)],
        ['fires', () => this.newFires(now)],
        // First, as each picture of a new run takes with it how the last ones did.
        ['forecast', () => this.newCheck(now)],
        ['forecast', () => this.newRun(now)],
      ];
    }
    // Until one of them brings a picture. The rest have an alarm of their own.
    let fetched = false;
    while (this.errands.length && !fetched) {
      const [what, run] = this.errands.shift()!;
      fetched = (await this.attempt(what, run)) ?? false;
    }
    // What was comes before what may be.
    if (!fetched) (await this.fillGap(now)) || (await this.fillAhead(now));
    this.prune();
    this.save();
  }

  /** Runs one errand, and notes what went wrong for the page to say. */
  private async attempt<T>(what: What, run: () => Promise<T>): Promise<T | null> {
    try {
      const result = await run();
      delete this.state.late[what];
      return result;
    } catch (err) {
      const why = errorMessage(err);
      console.warn(`weather, ${what}: ${why}`);
      this.state.late[what] = { since: this.state.late[what]?.since ?? Date.now(), why };
      return null;
    }
  }

  private async newRain(now: number): Promise<boolean> {
    const newest = (await listRain([now - HOUR, now], this.options)).at(-1);
    if (!newest || newest.at <= (this.state.rain.at(-1)?.at ?? 0)) return false;
    await this.takeRain(newest.at, newest.url, now);
    return true;
  }

  private async takeRain(at: number, url: string, now: number): Promise<void> {
    // Airports only keep their latest report here, so an old picture has none to go by.
    const checked = now - at < 60 * MIN;
    const [bytes, reports] = await Promise.all([
      fetchPicture(url, this.options),
      checked ? this.attempt('airports', () => fetchReports(at, SAME_TIME_MIN, this.options)) : null,
    ]);
    const { pictures, cells, missing } = await readRain(bytes, reports ?? []);
    if (missing > MOST_MISSING) throw new Error(`${Math.round(missing * 100)}% of the rain picture is missing`);
    await this.keep('rain', { at, cells }, pictures);
    const check = reports?.length ? within(cells, null).check : null;
    if (check && at >= (this.state.rain.at(-1)?.at ?? 0)) this.state.world = check;
    this.state.rain = [...this.state.rain.filter((f) => f.at !== at), { at, check }].sort((a, b) => a.at - b.at);
  }

  private async newClouds(now: number): Promise<boolean> {
    const newest = (await listClouds([now - 2 * HOUR, now - HOUR, now], this.options)).at(-1);
    if (!newest || newest.at <= (this.state.clouds.at(-1) ?? 0)) return false;
    await this.takeClouds(newest.at, newest.url);
    return true;
  }

  private async takeClouds(at: number, url: string): Promise<void> {
    await this.keep('clouds', { at }, await readClouds(await fetchPicture(url, this.options)));
    this.state.clouds = [...new Set([...this.state.clouds, at])].sort((a, b) => a - b);
  }

  /** These come as a few lines of text, so there is no picture to make and nothing to wait for. */
  private async newStorms(now: number): Promise<false> {
    if (now - this.state.stormsAsked < 30 * MIN * this.scale) return false;
    for (let cycle = cycleOf(now) - DAY; cycle <= now; cycle += 6 * HOUR) {
      if (this.state.storms.some((s) => s.cycle === cycle)) continue;
      const reports = await fetchStorms(cycle, this.options);
      if (reports) this.state.storms = [...this.state.storms, { cycle, reports }].sort((a, b) => a.cycle - b.cycle);
    }
    this.state.stormsAsked = now;
    return false;
  }

  /** Two lists of three megabytes, new every hour or so. Putting them together is work enough for one alarm. */
  private async newFires(now: number): Promise<boolean> {
    if (now - this.state.firesAsked < 30 * MIN * this.scale) return false;
    // First, so that a list that cannot be read is not asked for again at once.
    this.state.firesAsked = now;
    const seen = { ...this.state.firesSeen };
    const fires = await fetchFires(seen, now, this.options);
    if (!fires) return false;
    this.state.fires = fires;
    this.state.firesSeen = seen;
    return true;
  }

  // -------------------------------------------------------------------------
  // The past
  // -------------------------------------------------------------------------

  /** Pictures of the last day that are not here and may still be had, newest first. */
  private gaps(now: number): Array<{ kind: Kind; at: number }> {
    const missing = (kind: Kind, every: number, late: number, have: number[]) => {
      const there = new Set(have);
      const gaps: Array<{ kind: Kind; at: number }> = [];
      const newest = Math.min(have.at(-1) ?? 0, now - late);
      for (let at = Math.floor(newest / every) * every; at > now - DAY; at -= every) {
        if (!there.has(at) && (this.state.tried[`${kind}:${at}`] ?? 0) < TRIES) gaps.push({ kind, at });
      }
      return gaps;
    };
    return [
      ...missing('rain', EVERY, PUBLISHED, this.state.rain.map((f) => f.at)),
      ...missing('clouds', HOUR, 45 * MIN, this.state.clouds),
    ].sort((a, b) => b.at - a.at);
  }

  /** Whether there was one to fill, not whether that went well. */
  private async fillGap(now: number): Promise<boolean> {
    const [gap] = this.gaps(now);
    if (!gap) return false;
    const { kind, at } = gap;
    const key = `${kind}:${at}`;
    this.state.tried[key] = (this.state.tried[key] ?? 0) + 1;
    try {
      const listed = (await (kind === 'rain' ? listRain : listClouds)([at], this.options)).find((l) => l.at === at);
      if (!listed) return true;
      if (kind === 'rain') await this.takeRain(at, listed.url, now);
      else await this.takeClouds(at, listed.url);
      delete this.state.tried[key];
    } catch (err) {
      console.warn(`weather, ${kind} of ${new Date(at).toISOString()}: ${errorMessage(err)}`);
    }
    return true;
  }

  // -------------------------------------------------------------------------
  // The days to come
  // -------------------------------------------------------------------------

  /** Starts on a new run once all of it is out. Its pictures then come one by one. */
  private async newRun(now: number): Promise<false> {
    const newest = cycleOf(now - RUN_OUT);
    const last = this.state.runs.at(-1)?.at ?? 0;
    // With nothing yet, the one before is better than waiting for one that is late.
    for (const at of last ? [newest] : [newest, newest - 6 * HOUR]) {
      if (at <= last || !(await isOut(at, LAST, this.options))) continue;
      this.state.runs = [...this.state.runs.filter((r) => r.done !== null), { at, rain: [], clouds: [], done: null }];
      break;
    }
    await this.newTracks();
    return false;
  }

  /** Where the storms go, if there are any. The rest of the forecast does without. */
  private async newTracks(): Promise<void> {
    const run = this.state.runs.at(-1)?.at;
    const key = `tracks:${run}`;
    if (!run || this.state.tracks.run === run || (this.state.tried[key] ?? 0) >= 2 * TRIES) return;
    if (!this.storms().some((s) => !s.over)) return;
    this.state.tried[key] = (this.state.tried[key] ?? 0) + 1;
    try {
      const storms = await fetchTracks(run, this.options);
      if (storms) this.state.tracks = { run, storms };
    } catch (err) {
      console.warn(`weather, storm tracks: ${errorMessage(err)}`);
    }
  }

  /** What is still to come of the run that is being fetched, soonest first. */
  private wanted(now: number): Array<{ run: Run; kind: AheadKind; at: number }> {
    const run = this.state.runs.at(-1);
    if (!run || run.done !== null || now < this.aheadFrom) return [];
    const wanted: Array<{ run: Run; kind: AheadKind; at: number }> = [];
    const want = (kind: AheadKind, hour: number, late: number) => {
      const at = run.at + hour * HOUR;
      if (at < now - late || run[kind].includes(at) || (this.state.tried[`${shelf(run.at, kind)}:${at}`] ?? 0) >= TRIES) return;
      wanted.push({ run, kind, at });
    };
    for (let hour = 1; hour <= LAST; hour++) {
      // The hour before now counts too, for the weather between it and the next.
      if (hour <= HOURLY || hour % 3 === 0) want('rain', hour, HOUR);
      if (hour % 3 === 0) want('clouds', hour, 4 * HOUR);
    }
    return wanted;
  }

  private async fillAhead(now: number): Promise<void> {
    const [next] = this.wanted(now);
    if (!next) {
      // What is still missing has been given up.
      const last = this.state.runs.at(-1);
      if (last?.rain.length && now >= this.aheadFrom) last.done ??= now;
      return;
    }
    const { run, kind, at } = next;
    const key = `${shelf(run.at, kind)}:${at}`;
    this.state.tried[key] = (this.state.tried[key] ?? 0) + 1;
    const came = await this.attempt('forecast', async () => {
      const hours = (at - run.at) / HOUR;
      const field = await readGrib(await fetchAhead(kind, run.at, hours, this.options));
      const cells = kind === 'rain' ? { cells: pool(this.checks.map((c) => c.leads[leadOf(hours)] ?? [])) } : {};
      await this.keep(shelf(run.at, kind), { at, ...cells }, { far: await (kind === 'rain' ? rainAhead(field) : cloudsAhead(field)) });
      run[kind].push(at);
      run[kind].sort((a, b) => a - b);
      delete this.state.tried[key];
      return true;
    });
    // Not one after another while something is wrong there.
    if (!came) this.aheadFrom = now + WATCHED * this.scale;
    else if (!this.wanted(now).length) run.done = now;
  }

  /** Holds the forecasts that were made for an hour now past against what airports report of it. */
  private async newCheck(now: number): Promise<boolean> {
    const at = Math.round((now - REPORTED) / HOUR) * HOUR;
    if (at - (this.checks.at(-1)?.at ?? 0) < CHECK_EVERY) return false;
    const reports = await fetchReports(at, NEAR_HOUR_MIN, this.options);
    if (!reports.length) return false;
    const leads: CellRow[][] = [];
    for (const lead of AHEAD_LEADS) {
      const run = cycleOf(at - lead * HOUR);
      leads.push(checkRain(await readGrib(await fetchAhead('rain', run, (at - run) / HOUR, this.options)), reports));
    }
    this.checks.push({ at, leads });
    this.checks.splice(0, this.checks.length - CHECKS);
    this.sql.exec("INSERT OR REPLACE INTO notes (name, value) VALUES ('checks', ?)", JSON.stringify(this.checks));
    return true;
  }

  // -------------------------------------------------------------------------

  private async keep(kind: Kind | Shelf, head: PictureHead, pictures: Partial<Pictures>): Promise<void> {
    const title = new TextEncoder().encode(JSON.stringify(head));
    for (const [detail, picture] of Object.entries(pictures)) {
      const body = await deflate(picture);
      const file = new Uint8Array(4 + title.length + body.length);
      new DataView(file.buffer).setUint32(0, title.length, true);
      file.set(title, 4);
      file.set(body, 4 + title.length);
      this.sql.exec('INSERT OR REPLACE INTO pictures (kind, at, detail, data) VALUES (?, ?, ?, ?)', kind, head.at, detail, file.buffer);
    }
  }

  /**
   * The day as it is given out: rain every half hour, and the newest whenever
   * that is. An hour more of cloud, so that the first rain picture has some on
   * both sides.
   */
  private day(): { rain: RainFrame[]; clouds: number[] } {
    const newest = this.state.rain.at(-1)?.at ?? 0;
    const from = newest - DAY;
    return {
      rain: this.state.rain.filter((f) => f.at >= from && (f.at % EVERY === 0 || f.at === newest)),
      clouds: this.state.clouds.filter((c) => c >= from - HOUR),
    };
  }

  /** Lets go of what left the day an hour ago. A page goes by the list it last asked for, and may only now want one of those. */
  private prune(): void {
    const newest = this.state.rain.at(-1)?.at ?? 0;
    const from = newest - DAY - HOUR;
    const stays = (f: RainFrame) => f.at >= from && (f.at % EVERY === 0 || f.at >= newest - HOUR);
    for (const { at } of this.state.rain.filter((f) => !stays(f))) this.drop('rain', at);
    this.state.rain = this.state.rain.filter(stays);
    for (const at of this.state.clouds.filter((c) => c < from - HOUR)) this.drop('clouds', at);
    this.state.clouds = this.state.clouds.filter((c) => c >= from - HOUR);
    this.state.storms = this.state.storms.filter((s) => s.cycle >= cycleOf(Date.now()) - DAY);
    this.pruneRuns();
    for (const key of Object.keys(this.state.tried)) if (Number(key.split(':')[1]) < from) delete this.state.tried[key];
  }

  /** Likewise a forecast goes an hour after the next one took its place, and one that a newer overtook at once. */
  private pruneRuns(): void {
    const { runs } = this.state;
    const shown = runs.filter((r) => r.done !== null).at(-1);
    this.state.runs = runs.filter((r) => !shown || r.at >= shown.at || Date.now() - shown.done! < HOUR);
    const kept = new Set<string>(this.state.runs.flatMap((r) => [shelf(r.at, 'rain'), shelf(r.at, 'clouds')]));
    for (const { kind } of this.sql.exec<{ kind: string }>('SELECT DISTINCT kind FROM pictures').toArray()) {
      if (kind.includes('/') && !kept.has(kind)) this.sql.exec('DELETE FROM pictures WHERE kind = ?', kind);
    }
  }

  private drop(kind: Kind, at: number): void {
    this.sql.exec('DELETE FROM pictures WHERE kind = ? AND at = ?', kind, at);
  }
}
