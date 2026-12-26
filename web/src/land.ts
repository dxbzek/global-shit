import type { Color, PrimitiveCollection } from 'cesium';
import { PrimitiveCollection as Collection } from 'cesium';

import { DASH, Fills, type Ink, Lines, type Pen } from './ink';
import type { Square } from './near';
import { type Drawn, finder, type Level, lineShape, onGlobe, outlineOf, type Point, type Rings, simplify, walk } from './shapes';

/**
 * Countries as they lie on the globe: a colour over each, and the lines between.
 *
 * Both come in several degrees of detail. From far off, a coast drawn to the
 * last cove is finer than the screen can show and turns into a bright tangle;
 * from close by, a coast drawn for the whole globe is a row of straight edges.
 * A line belongs to every country it borders and is drawn once.
 *
 * Near the ground the colours and coasts give way to the photograph, which
 * shows a coast better than any line, and borders come from squares of the
 * finest map there is (near.ts).
 */

/** How one country looks. The highest rank decides a line two of them share. */
export interface Look {
  rank: number;
  fill: Color;
  border: Color;
  coast: Color;
  /** A border close to, over the photograph. */
  near: Color;
}

/** Once a pixel covers less than this many degrees, the next level of detail is used. */
const MIDDLE_BELOW = 0.055;
const CLOSE_BELOW = 0.021;
/**
 * How closely the open country's outline keeps to its coast, in degrees. A line
 * that follows every inlet of a ragged coast is a white scribble, so it is never
 * drawn finer than about two pixels.
 */
const OUTLINES = [0.085, 0.05, 0.028, 0.016, 0.009] as const;
/** Metres up. The colours thin out between these, and the near lines take over between those. */
const FILL_FADES = [2.4e5, 1.5e6] as const;
const NEAR_FADES = [3e5, 6.5e5] as const;
/** From above this, a dashed line that follows every bend is a row of specks, so it is drawn straighter. */
const RAGGED_ABOVE = 9e4;
const RAGGED_TOLERANCE = 0.008;
/** The near level is fetched a little before it shows. */
export const NEAR_BELOW = 8.5e5;

/** From 0 at `low` to 1 at `high`, by ratio, which is how height is felt. */
export function smooth(low: number, high: number, height: number): number {
  const t = Math.min(1, Math.max(0, Math.log(height / low) / Math.log(high / low)));
  return t * t * (3 - 2 * t);
}

/** Something drawn in one piece, and which of a country's colours it takes. */
interface Layer {
  ink: Ink;
  colour: (look: Look, owners: string[]) => Color;
}

/** One square of the near level. Each layer is for between two heights. */
type NearLayer = Layer & { from: number; to: number };

/** A plain line, one CSS pixel wide. */
const BORDER_PEN: Pen = { width: 1, thins: true };
/** A fine line with the soft dark edge that keeps it legible over desert and snow, dashed where two countries disagree. */
const nearPen = (disputed: boolean): Pen => ({
  width: 5,
  source: `
  float line = (1.0 - smoothstep(0.55, 1.15, off)) * colour.a;
  float edge = (1.0 - smoothstep(0.7, 2.6, off)) * 0.42 * colour.a;
  ${disputed ? `${DASH}\n  line *= dash;\n  edge *= mix(0.35, 1.0, dash);` : ''}
  float alpha = line + edge * (1.0 - line);
  if (alpha < 0.002) discard;
  colour = vec4(colour.rgb * line / alpha, alpha);`,
});

const border: Layer['colour'] = (look, owners) => (owners.length > 1 ? look.border : look.coast);
const fill: Layer['colour'] = (look) => look.fill;
const near: Layer['colour'] = (look) => look.near;

/** Has a map file made ready to draw, by a helper that takes all it needed with it when it ends. */
function prepare(url: string, drawn: Drawn[]): Promise<Level> {
  return new Promise((done, fail) => {
    const helper = new Worker(new URL('./shapes.worker.ts', import.meta.url), { type: 'module' });
    const end = () => helper.terminate();
    helper.onmessage = ({ data }: MessageEvent<{ level: Level } | { error: string }>) => {
      end();
      if ('level' in data) done(data.level);
      else fail(new Error(data.error));
    };
    helper.onerror = (e) => {
      end();
      fail(new Error(e.message || 'country borders: the helper did not start'));
    };
    helper.postMessage({ url, drawn });
  });
}

export class Land {
  private readonly under = new Collection();
  private readonly over = new Collection();
  private readonly ground = new Collection();
  private world: Rings | null = null;
  private close: Rings | null = null;
  private closeAsked = false;
  private find: ReturnType<typeof finder> | null = null;
  /** From the least detailed to the most. */
  private fills: Layer[] = [];
  private lines: Layer[] = [];
  /** By square. */
  private readonly near = new Map<string, NearLayer[]>();
  private height = Infinity;
  /** Whether everything near in view has arrived, so the coarser lines can go. */
  private nearReady = false;
  private looks: Map<string, Look> = new Map();
  /** How somewhere nothing is known about looks. */
  private plain: Look | undefined;
  /** Degrees to a pixel. */
  private grain = Infinity;
  private density = 1;
  /** How closely `outline` last kept to a coast, and whether from the finer map. */
  private kept: { tolerance: number; close: boolean } = { tolerance: OUTLINES[0], close: false };

  /** `into` is drawn in order, so what is added to it later lies over the land. */
  constructor(
    into: PrimitiveCollection,
    /** Where the shapes are read from. */
    private readonly at: (file: string) => string,
    private readonly render: () => void,
    /** `outline` now gives a different amount of detail. */
    private readonly onDetail: () => void,
    /** Whether there is room for the finer of the two maps of the whole world. */
    private readonly fine: boolean,
  ) {
    into.add(this.under);
    into.add(this.over);
    into.add(this.ground);
  }

  /** Borders of one square, as the finest map has them. */
  addNear({ name, precision, lines }: Square): void {
    if (this.near.has(name)) return;
    const layers: NearLayer[] = [];
    const [lon, lat] = name.split('_').map(Number) as [number, number];
    const make = (disputed: 0 | 1, from: number, to: number, shape: (line: Point[]) => Point[] = (line) => line) => {
      const runs = lines.filter(([, d]) => d === disputed).map(([owners, , steps]) => ({ line: shape(walk(steps, precision)), owners: owners.filter(Boolean) }));
      if (runs.length) layers.push({ ink: new Lines(lineShape(runs, onGlobe(lon + 5, lat + 5)), nearPen(disputed === 1)), colour: near, from, to });
    };
    make(0, 0, Infinity);
    make(1, 0, RAGGED_ABOVE);
    make(1, RAGGED_ABOVE, Infinity, (line) => simplify(line, RAGGED_TOLERANCE));
    for (const { ink } of layers) this.ground.add(ink);
    this.near.set(name, layers);
    this.fade();
    this.show();
    this.render();
  }

  dropNear(name: string): void {
    for (const { ink } of this.near.get(name) ?? []) this.ground.remove(ink);
    this.near.delete(name);
  }

  /** How far up the reader is, and whether the near level has arrived for what is in view. */
  setHeight(height: number, nearReady: boolean): void {
    this.height = height;
    this.nearReady = nearReady;
    this.fade();
  }

  /** How much of the close-up look there is: 0 from far off, 1 near the ground. */
  private fade(): void {
    const near = 1 - smooth(NEAR_FADES[0], NEAR_FADES[1], this.height);
    const drawn = this.nearReady ? near : 0;
    const colours = smooth(FILL_FADES[0], FILL_FADES[1], this.height);
    for (const { ink } of this.fills) ink.shown = colours;
    for (const { ink } of this.lines) ink.shown = 1 - drawn;
    for (const { ink, from, to } of this.nearLayers()) ink.shown = this.height >= from && this.height < to ? near : 0;
    this.ground.show = near > 0;
    this.closeUp = drawn;
  }
  /** How far the near lines have taken over, so the open country's outline can stand back. */
  closeUp = 0;

  private nearLayers(): NearLayer[] {
    return [...this.near.values()].flat();
  }

  has(iso2: string): boolean {
    return this.world?.of.some(([name]) => name === iso2) ?? false;
  }

  /** Whose ground a place is on, as finely as is drawn. */
  whose(lon: number, lat: number): string | null {
    return this.find?.(lon, lat) ?? null;
  }

  /** Every ring of a country, in as much detail as looks well. */
  outline(iso2: string): Point[][] {
    const rings = (this.kept.close && this.close) || this.world;
    return rings ? outlineOf(rings, iso2, this.kept.tolerance) : [];
  }

  async load(looks: Map<string, Look>): Promise<void> {
    this.setLooks(looks);
    const level = await prepare(this.at('world.json'), [{ afar: true, dash: MIDDLE_BELOW * 7 }, { dash: MIDDLE_BELOW * 4 }]);
    this.world = level.rings;
    this.find = finder(level.rings);
    this.add(level);
  }

  private async loadClose(): Promise<void> {
    this.closeAsked = true;
    try {
      const level = await prepare(this.at('world-close.json'), [{ dash: CLOSE_BELOW * 3.5 }]);
      this.close = level.rings;
      this.find = finder(level.rings);
      this.add(level);
    } catch {
      // The coarser shapes are still there. Asked again when next this close.
      this.closeAsked = false;
    }
  }

  private add(level: Level): void {
    const colours = new Fills(level.fill);
    this.fills.push({ ink: this.under.add(colours), colour: fill });
    for (const shape of level.lines) this.lines.push({ ink: this.over.add(new Lines(shape, BORDER_PEN)), colour: border });
    this.fade();
    this.setGrain(this.grain);
    this.render();
  }

  /** How many degrees a pixel covers, which decides how much detail is drawn. `density` is how many of them make one of the page's. */
  setGrain(grain: number, density = this.density): void {
    this.grain = grain;
    this.density = density;
    if (this.fine && grain < CLOSE_BELOW && this.world && !this.closeAsked) void this.loadClose();
    this.show();
    const tolerance = OUTLINES.find((t) => t <= grain * density * 2) ?? OUTLINES.at(-1)!;
    const close = grain < CLOSE_BELOW && this.close !== null;
    if (tolerance !== this.kept.tolerance || close !== this.kept.close) {
      this.kept = { tolerance, close };
      this.onDetail();
    }
  }

  private setLooks(looks: Map<string, Look>): void {
    this.looks = looks;
    this.plain = [...looks.values()].sort((a, b) => a.rank - b.rank)[0];
  }

  paint(looks: Map<string, Look>): void {
    this.setLooks(looks);
    this.show();
    this.render();
  }

  private show(): void {
    const close = this.grain < CLOSE_BELOW;
    this.pick(this.fills, close ? 1 : 0);
    this.pick(this.lines, close ? 2 : this.grain < MIDDLE_BELOW ? 1 : 0);
    for (const layer of this.nearLayers()) this.colour(layer);
  }

  /** Shows the wanted level, or the most detailed there is so far. */
  private pick(layers: Layer[], wanted: number): void {
    const chosen = layers[Math.min(wanted, layers.length - 1)];
    if (chosen) this.colour(chosen);
    for (const layer of layers) layer.ink.show = layer === chosen;
  }

  private colour({ ink, colour }: Layer): void {
    ink.owners.forEach((owners, n) => {
      let look = this.plain;
      for (const iso2 of owners) {
        const own = this.looks.get(iso2);
        if (own && (!look || own.rank > look.rank)) look = own;
      }
      if (look) ink.paint(n, colour(look, owners));
    });
  }
}
