import * as Cesium from 'cesium';
import { type Material, type Scene, TextureMagnificationFilter, TextureMinificationFilter } from 'cesium';
import {
  CLOUD_LEVELS,
  NORTH,
  rateOf,
  scoreWeather,
  sizeOf,
  SOUTH,
  STEP,
  within,
  type Box,
  type Detail,
  type PictureHead,
  type WeatherIndex,
  type WeatherScore,
} from '../../shared/weather';
import { api } from './api';
import { now } from './clock';

/**
 * Rain and cloud on the globe, now and over the last day.
 *
 * The server sends numbers rather than a picture: how hard it rains and how
 * thick the cloud is in each cell. They become colours only in the graphics
 * card, after they have been smoothed, so the edge of a shower is as sharp from
 * near as from far, and between two times it is the rain that changes, not one
 * image fading over another.
 */

/** Two moments are held by the card at once, and `skyMix` says how far it is from one to the other. */
export const SKY_UNIFORMS = (blank: HTMLCanvasElement): Record<string, unknown> => ({
  skyA: blank,
  skyB: blank,
  skySizeA: new Cesium.Cartesian2(1, 1),
  skySizeB: new Cesium.Cartesian2(1, 1),
  skyMix: 0,
  skyShown: 0,
  rainShown: 1,
  cloudShown: 1,
});

export const SKY_GLSL = `
// Rain and cloud at a place, from 0 to 1. Read through a cubic curve over the
// sixteen cells around it, which hides that there are cells.
vec2 skyIn(sampler2D sky, vec2 at, vec2 size) {
  vec2 p = at * size - 0.5;
  vec2 f = fract(p);
  p -= f;
  vec2 g = 1.0 - f;
  vec2 w0 = g * g * g / 6.0;
  vec2 w1 = (4.0 - 6.0 * f * f + 3.0 * f * f * f) / 6.0;
  vec2 w3 = f * f * f / 6.0;
  vec2 w2 = 1.0 - w0 - w1 - w3;
  vec2 near = w0 + w1;
  vec2 past = w2 + w3;
  vec2 a = (p - 0.5 + w1 / near) / size;
  vec2 b = (p + 1.5 + w3 / past) / size;
  return near.y * (near.x * texture(sky, a).ra + past.x * texture(sky, vec2(b.x, a.y)).ra)
       + past.y * (near.x * texture(sky, vec2(a.x, b.y)).ra + past.x * texture(sky, b).ra);
}

// One hue that deepens as rain gets heavier, and another for storms. Red, amber
// and green are left alone: on this map they say how a country is.
vec4 rainColor(float level) {
  vec3 color = mix(vec3(0.47, 0.74, 0.95), vec3(0.15, 0.48, 0.96), smoothstep(4.0, 12.0, level));
  color = mix(color, vec3(0.38, 0.25, 0.92), smoothstep(12.0, 18.0, level));
  color = mix(color, vec3(0.90, 0.28, 0.84), smoothstep(18.0, 22.5, level));
  color = mix(color, vec3(1.0, 0.82, 0.97), smoothstep(23.5, 30.0, level));
  return vec4(color, 0.5 * smoothstep(1.6, 4.5, level) + 0.38 * smoothstep(6.0, 16.0, level));
}

// Lays the weather over a colour. \`sun\` is the sine of the sun's height.
void addSky(inout vec3 color, inout float alpha, vec2 map, float sun, float night, float height) {
  float shown = skyShown * smoothstep(4.0e4, 2.2e5, height);
  float lat = (map.y - 0.5) * 180.0;
  vec2 at = vec2(map.x, (${NORTH.toFixed(1)} - lat) / ${(NORTH - SOUTH).toFixed(1)});
  if (shown == 0.0 || at.y < 0.0 || at.y > 1.0) return;
  vec2 sky = vec2(0.0);
  if (skyMix < 1.0) sky += (1.0 - skyMix) * skyIn(skyA, at, skySizeA);
  if (skyMix > 0.0) sky += skyMix * skyIn(skyB, at, skySizeB);
  // No line where the satellites' part of the world ends.
  shown *= smoothstep(0.0, 0.03, at.y) * smoothstep(0.0, 0.03, 1.0 - at.y);

  float cloud = sky.y * ${(255 / CLOUD_LEVELS).toFixed(4)};
  float cover = smoothstep(0.03, 0.8, cloud) * 0.86 * shown * cloudShown;
  float day = mix(1.0, smoothstep(-0.16, 0.22, sun), night);
  vec3 white = mix(vec3(0.43, 0.47, 0.57), vec3(0.93, 0.95, 0.97), day) * mix(0.86, 1.0, smoothstep(0.2, 0.9, cloud));
  color = white * cover + color * (1.0 - cover);
  alpha = cover + alpha * (1.0 - cover);

  vec4 rain = rainColor(sky.x * 255.0);
  float wet = rain.a * shown * rainShown;
  color = rain.rgb * mix(0.86, 1.0, day) * wet + color * (1.0 - wet);
  alpha = wet + alpha * (1.0 - wet);
}
`;

/** Cesium exports these but leaves them out of its published types. */
const { PixelFormat, Sampler, Texture, TextureWrap } = Cesium as unknown as {
  PixelFormat: { LUMINANCE_ALPHA: number };
  Sampler: new (options: object) => object;
  Texture: new (options: object) => { copyFrom(options: object): void };
  TextureWrap: { REPEAT: number; CLAMP_TO_EDGE: number };
};

/** The two moments on the graphics card. */
export class SkyLayer {
  private readonly held: Array<{ texture: { copyFrom(options: object): void }; detail: Detail } | null> = [null, null];
  /** Which of the two is on show when neither is on its way. */
  private front: 0 | 1 = 0;

  constructor(
    private readonly scene: Scene,
    private readonly material: Material,
    private readonly render: () => void,
  ) {}

  set(uniforms: Record<string, unknown>): void {
    Object.assign(this.material.uniforms as object, uniforms);
    this.render();
  }

  /** Puts a moment behind the one on show. `blend` then brings it forward. */
  load(cells: Uint8Array, detail: Detail): void {
    const slot = this.front ? 0 : 1;
    const { cols: width, rows: height } = sizeOf(detail);
    const source = { width, height, arrayBufferView: cells };
    const held = this.held[slot];
    // A texture given to a material is the material's to destroy, so each stays
    // in its own place and is written over.
    if (held?.detail === detail) held.texture.copyFrom({ source });
    else {
      const texture = new Texture({
        context: (this.scene as unknown as { context: object }).context,
        source,
        flipY: false,
        pixelFormat: PixelFormat.LUMINANCE_ALPHA,
        sampler: new Sampler({
          wrapS: TextureWrap.REPEAT,
          wrapT: TextureWrap.CLAMP_TO_EDGE,
          minificationFilter: TextureMinificationFilter.LINEAR,
          magnificationFilter: TextureMagnificationFilter.LINEAR,
        }),
      });
      this.held[slot] = { texture, detail };
      this.set(slot ? { skyB: texture, skySizeB: new Cesium.Cartesian2(width, height) } : { skyA: texture, skySizeA: new Cesium.Cartesian2(width, height) });
    }
  }

  /** 0 is what was on show, 1 what was loaded last. */
  blend(share: number): void {
    this.set({ skyMix: this.front ? 1 - share : share });
    if (share >= 1) this.front = this.front ? 0 : 1;
  }
}

// ---------------------------------------------------------------------------

interface Picture {
  head: PictureHead;
  packed: Uint8Array;
}

async function unpack(file: ArrayBuffer): Promise<Picture> {
  const length = new DataView(file).getUint32(0, true);
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(file, 4, length))) as PictureHead;
  return { head, packed: new Uint8Array(file, 4 + length) };
}

async function cellsOf({ packed }: Picture): Promise<Uint8Array> {
  const stream = new Blob([packed as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export const skySupported = (): boolean => typeof DecompressionStream === 'function';

/** Milliseconds to go from one picture to the next: while playing, after a move of the slider, and to a sharper one. */
const PLAY_MS = 260;
const MOVE_MS = 170;
const SHARPEN_MS = 260;
/**
 * The sharp pictures are a megabyte and a half together, and from further than
 * this look the same as the rough ones. Somebody who has asked their browser to
 * save data never gets them.
 */
const SHARP_KM = (navigator as { connection?: { saveData?: boolean } }).connection?.saveData ? 0 : 11;
/** Kept in memory already combined. The rest is combined again when its turn comes. */
const READY = 6;
/** How long the last picture stays before the day begins again. */
const REST_MS = 1600;
/** How often a newer picture is asked for. */
const RENEW_MS = 5 * 60_000;
/** Clouds further off in time than this are another sky. */
const SAME_SKY = 3 * 3_600_000;

export interface SkyOptions {
  layer: SkyLayer;
  reducedMotion: boolean;
  /** The time on show has changed. Null once the weather is off. */
  onTime: (time: number | null) => void;
  /** There are other pictures, or another one is on show, or it started or stopped playing. */
  onChange: () => void;
}

export class Sky {
  index: WeatherIndex | null = null;
  /** The picture the reader is at. It may still be on its way. */
  target = 0;
  playing = false;
  /** Why there is nothing to see, if there is not. */
  problem: string | null = null;
  private on = false;
  private shown: { at: number; detail: Detail } | null = null;
  private cells: { of: string; data: Uint8Array } | null = null;
  private driving = false;
  /** Whether the reader is near enough to tell a sharp picture from a rough one. */
  private close = false;
  private readonly pictures = new Map<string, Promise<Picture>>();
  private readonly ready = new Map<string, Uint8Array>();
  private readonly heads = new Map<number, PictureHead>();
  private renewing: number | undefined;

  constructor(private readonly options: SkyOptions) {
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && this.on && now() - (this.index?.now ?? 0) > RENEW_MS) void this.renew();
    });
  }

  /** Every time there is a picture of, oldest first. */
  get times(): number[] {
    return this.index?.rain.map((f) => f.at) ?? [];
  }

  get newest(): number {
    return this.index?.rain.at(-1)?.at ?? 0;
  }

  /** The time of what can be seen, or null while there is nothing yet. */
  get visible(): number | null {
    return this.shown?.at ?? null;
  }

  async start(): Promise<void> {
    if (this.on) return;
    this.on = true;
    this.renewing = window.setInterval(() => {
      if (!document.hidden) void this.renew();
    }, RENEW_MS);
    await this.renew();
  }

  stop(): void {
    this.on = false;
    this.playing = false;
    window.clearInterval(this.renewing);
    this.options.layer.set({ skyShown: 0 });
    this.shown = null;
    this.cells = null;
    this.target = 0;
    this.options.onTime(null);
    this.options.onChange();
  }

  private async renew(): Promise<void> {
    const following = !this.target || this.target === this.newest;
    try {
      this.index = await api.weather();
      this.problem = this.index.rain.length ? null : 'The first satellite pictures are being fetched. This takes a minute.';
    } catch (err) {
      this.problem = `The weather could not be fetched: ${(err as Error).message}.`;
    }
    if (!this.on) return;
    if (this.index && !this.index.rain.length) window.setTimeout(() => this.on && void this.renew(), 8000);
    const kept = new Set(this.times);
    if (following || !kept.has(this.target)) this.target = this.newest;
    for (const at of this.heads.keys()) if (!kept.has(at)) this.heads.delete(at);
    const clouds = new Set(this.index?.clouds);
    for (const key of this.pictures.keys()) {
      const [kind, at] = key.split('/');
      if (!(kind === 'rain' ? kept : clouds).has(Number(at))) this.pictures.delete(key);
    }
    this.options.onChange();
    void this.drive();
  }

  /** Goes to a picture, by its place among `times`. */
  seek(place: number): void {
    const { times } = this;
    this.playing = false;
    this.target = times[Math.max(0, Math.min(times.length - 1, place))] ?? 0;
    this.options.onChange();
    void this.drive();
  }

  play(on: boolean): void {
    if (this.playing === on || !this.times.length) return;
    this.playing = on;
    // From the end there is nowhere to go but back to the start.
    if (on && this.target === this.newest) this.target = this.times[0]!;
    if (!on && this.shown) this.target = this.shown.at;
    this.options.onChange();
    void this.drive();
  }

  /** The view has changed: how many kilometres one point of the screen now covers. */
  approach(kmPerPoint: number): void {
    const close = kmPerPoint < SHARP_KM;
    if (close === this.close) return;
    this.close = close;
    if (close && this.on) void this.drive();
  }

  // -------------------------------------------------------------------------

  /** Shows what is wanted, one step after another, until nothing more is. */
  private async drive(): Promise<void> {
    if (this.driving) return;
    this.driving = true;
    try {
      while (this.on && this.target) {
        const { shown, target } = this;
        if (shown?.at === target && this.playing) {
          const { times } = this;
          const next = times[times.indexOf(target) + 1];
          if (next === undefined) {
            await pause(REST_MS);
            if (this.playing) this.target = times[0]!;
            continue;
          }
          this.target = next;
          for (const at of times.slice(times.indexOf(next) + 1, times.indexOf(next) + 5)) this.fetchAll(at, 'far');
          continue;
        }
        const detail: Detail = shown?.at === target ? 'near' : 'far';
        if (shown?.at === target && (shown.detail === 'near' || !this.close)) break;
        // Sharpened only where the reader stays.
        if (detail === 'near') {
          await pause(280);
          if (this.target !== target || this.playing) continue;
        }
        const data = await this.combine(target, detail);
        if (!this.on) break;
        // The slider has gone on while this was coming.
        if (this.target !== target) continue;
        this.options.layer.load(data, detail);
        const from = shown?.at ?? null;
        this.shown = { at: target, detail };
        this.cells = { of: detail, data };
        if (detail === 'far') this.options.onChange();
        await this.blend(from, target, from === null ? 420 : detail === 'near' ? SHARPEN_MS : this.playing ? PLAY_MS : MOVE_MS);
      }
    } catch (err) {
      this.playing = false;
      this.problem = `This picture could not be fetched: ${(err as Error).message}.`;
      this.options.onChange();
    } finally {
      this.driving = false;
    }
  }

  private async blend(from: number | null, to: number, ms: number): Promise<void> {
    const { layer, reducedMotion, onTime } = this.options;
    if (reducedMotion) {
      layer.blend(1);
      layer.set({ skyShown: 1 });
      onTime(to);
      if (this.playing) await pause(PLAY_MS * 2);
      return;
    }
    const start = performance.now();
    for (let share = 0; share < 1; ) {
      await frame();
      if (!this.on) return;
      share = Math.min(1, (performance.now() - start) / ms);
      layer.blend(from === null ? 1 : share);
      if (from === null) {
        layer.set({ skyShown: share });
        // Brought forward once. Only its strength still changes.
        while (share < 1) {
          await frame();
          if (!this.on) return;
          share = Math.min(1, (performance.now() - start) / ms);
          layer.set({ skyShown: share });
        }
      }
      onTime(from === null ? to : from + (to - from) * share);
    }
  }

  private fetchAll(at: number, detail: Detail): void {
    for (const [kind, time] of [['rain', at], ...this.cloudsAt(at).map(([t]) => ['clouds', t])] as Array<['rain' | 'clouds', number]>) {
      this.picture(kind, time, detail).catch(() => undefined);
    }
  }

  private picture(kind: 'rain' | 'clouds', at: number, detail: Detail): Promise<Picture> {
    const key = `${kind}/${at}/${detail}`;
    let picture = this.pictures.get(key);
    if (!picture) {
      picture = api.weatherPicture(key).then(unpack);
      this.pictures.set(key, picture);
      picture.catch(() => this.pictures.delete(key));
    }
    return picture;
  }

  /** The cloud pictures either side of a time, and how much of each to take. */
  private cloudsAt(at: number): Array<[at: number, share: number]> {
    const clouds = this.index?.clouds ?? [];
    const before = clouds.filter((c) => c <= at && at - c < SAME_SKY).at(-1);
    const after = clouds.find((c) => c >= at && c - at < SAME_SKY);
    if (before === undefined || after === undefined || before === after) {
      const only = before ?? after;
      return only === undefined ? [] : [[only, 1]];
    }
    const share = (at - before) / (after - before);
    return [[before, 1 - share], [after, share]];
  }

  /** Rain and cloud of one moment, side by side for the graphics card. */
  private async combine(at: number, detail: Detail): Promise<Uint8Array> {
    const key = `${at}/${detail}`;
    const held = this.ready.get(key);
    if (held) return held;
    const around = this.cloudsAt(at);
    const [rain, ...clouds] = await Promise.all([this.picture('rain', at, detail), ...around.map(([time]) => this.picture('clouds', time, detail))]);
    this.heads.set(at, rain!.head);
    const [wet, ...cover] = await Promise.all([cellsOf(rain!), ...clouds.map(cellsOf)]);
    const both = new Uint8Array(wet!.length * 2);
    for (let i = 0; i < wet!.length; i++) both[i * 2] = wet![i]!;
    cover.forEach((cells, n) => {
      const share = around[n]![1];
      for (let i = 0; i < cells.length; i++) both[i * 2 + 1]! += cells[i]! * share;
    });
    this.ready.set(key, both);
    // The sharp ones are big, and only the last is worth having at hand.
    for (const other of this.ready.keys()) {
      if (this.ready.size <= READY && !(detail === 'near' && other !== key && other.endsWith('near'))) break;
      if (other !== key) this.ready.delete(other);
    }
    return both;
  }

  // -------------------------------------------------------------------------
  // What it says
  // -------------------------------------------------------------------------

  /** Rain in millimetres an hour and cloud from 0 to 1 at a place, or null where it is not known. */
  at(lon: number, lat: number): { rain: number; cloud: number } | null {
    if (!this.cells || !this.shown || lat >= NORTH || lat <= SOUTH) return null;
    const { detail } = this.shown;
    const { cols } = sizeOf(detail);
    const i = Math.floor((NORTH - lat) / STEP[detail]) * cols + (Math.floor((lon + 180) / STEP[detail]) % cols);
    return { rain: rateOf(this.cells.data[i * 2] ?? 0), cloud: (this.cells.data[i * 2 + 1] ?? 0) / CLOUD_LEVELS };
  }

  /** How far to trust what is on show, in this part of the world or in all of it. */
  score(box: Box | null): WeatherScore | null {
    const at = this.shown?.at;
    const head = at === undefined ? undefined : this.heads.get(at);
    const frame = this.index?.rain.find((f) => f.at === at);
    if (!head?.cells || !frame) return null;
    const { seen, check } = within(head.cells, box);
    return scoreWeather({
      check: frame.check && check,
      world: frame.check ?? this.index!.world,
      seen,
      minutesOff: at === this.newest ? (now() - at) / 60_000 : 0,
    });
  }
}

const pause = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));
const frame = (): Promise<number> => new Promise((done) => requestAnimationFrame(done));
