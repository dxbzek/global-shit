import {
  Appearance,
  ArcType,
  BlendingState,
  Cartesian3,
  type Color,
  ColorGeometryInstanceAttribute,
  GeometryInstance,
  PerInstanceColorAppearance,
  PolygonGeometry,
  PolygonHierarchy,
  PolylineColorAppearance,
  PolylineGeometry,
  Primitive,
  PrimitiveCollection,
} from 'cesium';

/**
 * Countries as they lie on the globe: a colour over each, and the lines between.
 *
 * Both come in several degrees of detail. From far off, a coast drawn to the
 * last cove is finer than the screen can show and turns into a bright tangle;
 * from close by, a coast drawn for the whole globe is a row of straight edges.
 * A line belongs to every country it borders and is drawn once.
 */

type Point = readonly [number, number];

/** As written by scripts/build-countries.mjs. */
interface World {
  precision: number;
  /** Each a run of steps, the first from nought. */
  lines: number[][];
  /** Which lines go round a country, by number; ~n is line n backwards. */
  shapes: Array<[string, number[][][]]>;
}

interface Shapes {
  lines: Point[][];
  /** Who each line belongs to. One name is a coast. */
  owners: string[][];
  /** Polygons of each country, each an outer ring and its holes. */
  polygons: Map<string, Point[][][]>;
}

/** How one country looks. The highest rank decides a line two of them share. */
export interface Look {
  /** Says the same for two looks only if they are the same. */
  key: string;
  rank: number;
  fill: Color;
  border: Color;
  coast: Color;
}

/** Something drawn in one piece whose parts change colour on their own. */
interface Layer {
  primitive: Primitive;
  parts: Array<{ owners: string[]; ids: string[]; attributes?: Array<{ color: Uint8Array }>; painted?: string }>;
  colour: (look: Look, owners: string[]) => Color;
}

/** Once a pixel covers less than this many degrees, the next level of detail is used. */
const MIDDLE_BELOW = 0.055;
const CLOSE_BELOW = 0.021;

/** How far a line may stray when seen from far off, in degrees. */
const FAR_TOLERANCE = 0.085;
/** Islands smaller across than this get no line from far off: they are all line. */
const FAR_SMALLEST = 0.5;

/** CSS pixels. */
const LINE_WIDTH = 1;

const RAD = Math.PI / 180;

/**
 * Fills and borders are see-through but drawn in the opaque pass, which keeps
 * them in the order they were added and under every name, pin and arc. Among
 * translucent things Cesium sorts by distance, and coastlines won. It writes
 * depth for anything opaque, which would cut the pins in half, hence the
 * override.
 */
function underlay<T extends Appearance>(appearance: T): T {
  appearance.getRenderState = () => ({
    depthTest: { enabled: true },
    depthMask: false,
    blending: BlendingState.ALPHA_BLEND,
  });
  return appearance;
}

/**
 * At a sharp corner Cesium stretches a line to four times its width to bring
 * it to a point. A ragged coast is all sharp corners, and grew spikes.
 */
export const withoutSpikes = (shader: string): string => shader.replace('0.0, width * 2.0)', '0.0, width * 0.7)');

/**
 * Borders thin out towards the edge of the globe, where they are seen side-on
 * and crowd into a bright rim. Everything else is Cesium's own shader.
 */
function borderAppearance(): PolylineColorAppearance {
  const { vertexShaderSource } = new PolylineColorAppearance({ translucent: false });
  return new PolylineColorAppearance({
    translucent: false,
    vertexShaderSource: withoutSpikes(vertexShaderSource).replace(
      'v_color = color;',
      `v_color = color;
    vec3 at = position3DHigh + position3DLow;
    v_color.a *= smoothstep(0.0, 0.42, dot(normalize(czm_viewerPositionWC - at), normalize(at)));`,
    ),
  });
}

const onGlobe = (line: readonly Point[]): Cartesian3[] => line.map(([lon, lat]) => Cartesian3.fromDegrees(lon, lat));

/** Gives the page a turn, so a long job never holds up a frame. */
const breathe = () => new Promise<void>((next) => setTimeout(next));

// Where a line doubles back over itself, a coarse map leaves a little loop or a
// needle. Filled, a loop is painted twice and shows as a dark sliver.
function crossing([ax, ay]: Point, [bx, by]: Point, [cx, cy]: Point, [dx, dy]: Point): Point | null {
  const d = (bx - ax) * (dy - cy) - (by - ay) * (dx - cx);
  if (!d) return null;
  const t = ((cx - ax) * (dy - cy) - (cy - ay) * (dx - cx)) / d;
  const u = ((cx - ax) * (by - ay) - (cy - ay) * (bx - ax)) / d;
  return t > 0 && t < 1 && u > 0 && u < 1 ? [ax + t * (bx - ax), ay + t * (by - ay)] : null;
}
const LONGEST_LOOP = 5;
function untangle(ring: Point[]): Point[] {
  let points = ring;
  for (let i = 0; i < points.length && points.length > 6; i++) {
    const at = (k: number) => points[(i + k) % points.length]!;
    for (let k = 2; k <= LONGEST_LOOP; k++) {
      const met = crossing(at(0), at(1), at(k), at(k + 1));
      if (!met) continue;
      const first = (i + 1) % points.length;
      const drop = new Set(Array.from({ length: k }, (_, n) => (i + 1 + n) % points.length));
      points = points.flatMap((p, n) => (n === first ? [met] : drop.has(n) ? [] : [p]));
      break;
    }
  }
  return points;
}

function read({ precision, lines, shapes }: World): Shapes {
  const decoded = lines.map((steps) => {
    const line: Point[] = [];
    let x = 0;
    let y = 0;
    for (let i = 0; i < steps.length; i += 2) line.push([(x += steps[i]!) / precision, (y += steps[i + 1]!) / precision]);
    return line;
  });
  const owners = decoded.map((): string[] => []);
  const polygons = new Map<string, Point[][][]>();
  for (const [iso2, parts] of shapes) {
    for (const refs of parts.flat()) {
      for (const r of refs) {
        const of = owners[r < 0 ? ~r : r]!;
        if (!of.includes(iso2)) of.push(iso2);
      }
    }
    if (!iso2) continue;
    const rings = parts.map((part) =>
      part.map((refs) => {
        // Each line starts on the point the one before it ended on.
        const ring = refs.flatMap((r) => (r < 0 ? decoded[~r]!.slice(1).reverse() : decoded[r]!.slice(0, -1)));
        return untangle(ring);
      }),
    );
    polygons.set(iso2, rings.filter(([outer]) => outer && outer.length > 2));
  }
  return { lines: decoded, owners, polygons };
}

/** The map is cut along the 180th meridian and at the pole. Neither cut is a border. */
function withoutSeams(line: Point[]): Point[][] {
  const seam = (a: Point, b: Point) =>
    (Math.abs(a[0]) > 179.98 && Math.abs(b[0]) > 179.98) || (a[1] < -89.5 && b[1] < -89.5);
  const pieces: Point[][] = [[]];
  line.forEach((point, i) => {
    if (i && seam(line[i - 1]!, point)) pieces.push([]);
    pieces[pieces.length - 1]!.push(point);
  });
  return pieces.filter((piece) => piece.length > 1);
}

/** Douglas-Peucker: keeps the points a line would visibly miss without. */
function simplify(line: Point[], tolerance: number): Point[] {
  const keep = new Set([0, line.length - 1]);
  const spans = [[0, line.length - 1]];
  while (spans.length) {
    const [a, b] = spans.pop() as [number, number];
    const [ax, ay] = line[a]!;
    const k = Math.max(0.02, Math.cos(ay * RAD));
    const dx = (line[b]![0] - ax) * k;
    const dy = line[b]![1] - ay;
    const length = dx * dx + dy * dy;
    let far = tolerance;
    let at = -1;
    for (let i = a + 1; i < b; i++) {
      const px = (line[i]![0] - ax) * k;
      const py = line[i]![1] - ay;
      const t = length ? Math.max(0, Math.min(1, (px * dx + py * dy) / length)) : 0;
      const off = Math.hypot(px - t * dx, py - t * dy);
      if (off > far) {
        far = off;
        at = i;
      }
    }
    if (at > 0) {
      keep.add(at);
      spans.push([a, at], [at, b]);
    }
  }
  return line.filter((_, i) => keep.has(i));
}

const isRing = (line: Point[]) => line[0]![0] === line.at(-1)![0] && line[0]![1] === line.at(-1)![1];

function across(line: Point[]): number {
  let [west, south] = line[0]!;
  let [east, north] = line[0]!;
  for (const [lon, lat] of line) {
    west = Math.min(west, lon);
    east = Math.max(east, lon);
    south = Math.min(south, lat);
    north = Math.max(north, lat);
  }
  return Math.hypot((east - west) * Math.cos(south * RAD), north - south);
}

/** A line as seen from far off, or null if it is not worth drawing from there. */
const fromAfar = (line: Point[]): Point[] | null =>
  isRing(line) && across(line) < FAR_SMALLEST ? null : simplify(line, FAR_TOLERANCE);

async function fillLayer({ polygons }: Shapes, colour: Layer['colour'], start: Color): Promise<Layer> {
  const instances: GeometryInstance[] = [];
  const parts: Layer['parts'] = [];
  let since = performance.now();
  for (const [iso2, pieces] of polygons) {
    const ids = pieces.map((_, i) => `${iso2}:${i}`);
    parts.push({ owners: [iso2], ids });
    pieces.forEach((rings, i) => {
      const [outer, ...holes] = rings.map(onGlobe);
      instances.push(
        new GeometryInstance({
          id: ids[i],
          geometry: new PolygonGeometry({
            polygonHierarchy: new PolygonHierarchy(outer, holes.map((h) => new PolygonHierarchy(h))),
            vertexFormat: PerInstanceColorAppearance.FLAT_VERTEX_FORMAT,
          }),
          attributes: { color: ColorGeometryInstanceAttribute.fromColor(start) },
        }),
      );
    });
    if (performance.now() - since > 6) {
      await breathe();
      since = performance.now();
    }
  }
  return {
    parts,
    colour,
    primitive: new Primitive({
      geometryInstances: instances,
      appearance: underlay(new PerInstanceColorAppearance({ flat: true, translucent: false })),
    }),
  };
}

async function lineLayer(
  { lines, owners }: Shapes,
  colour: Layer['colour'],
  start: Color,
  shape: (line: Point[]) => Point[] | null = (line) => line,
): Promise<Layer> {
  const instances: GeometryInstance[] = [];
  const parts: Layer['parts'] = [];
  let since = performance.now();
  for (const [n, line] of lines.entries()) {
    const shaped = shape(line);
    const pieces = shaped ? withoutSeams(shaped) : [];
    if (!pieces.length) continue;
    const ids = pieces.map((_, i) => `${n}:${i}`);
    parts.push({ owners: owners[n]!, ids });
    pieces.forEach((piece, i) => {
      instances.push(
        new GeometryInstance({
          id: ids[i],
          geometry: new PolylineGeometry({
            positions: onGlobe(piece),
            width: LINE_WIDTH,
            arcType: ArcType.NONE,
            vertexFormat: PolylineColorAppearance.VERTEX_FORMAT,
          }),
          attributes: { color: ColorGeometryInstanceAttribute.fromColor(start) },
        }),
      );
    });
    if (performance.now() - since > 6) {
      await breathe();
      since = performance.now();
    }
  }
  return {
    parts,
    colour,
    primitive: new Primitive({
      geometryInstances: instances,
      appearance: underlay(borderAppearance()),
      allowPicking: false,
    }),
  };
}

export class Land {
  private readonly under = new PrimitiveCollection();
  private readonly over = new PrimitiveCollection();
  private world: Shapes | null = null;
  private close: Shapes | null = null;
  private closeAsked = false;
  /** From the least detailed to the most. */
  private fills: Layer[] = [];
  private lines: Layer[] = [];
  private looks: Map<string, Look> = new Map();
  /** Degrees to a pixel. */
  private grain = Infinity;
  /** The level `rings` last gave. */
  private level = 0;
  private settling = 0;

  /** `into` is drawn in order, so what is added to it later lies over the land. */
  constructor(
    into: PrimitiveCollection,
    /** Where the shapes are read from. */
    private readonly at: (file: string) => string,
    private readonly render: () => void,
    /** `rings` now gives a different amount of detail. */
    private readonly onDetail: () => void,
  ) {
    into.add(this.under);
    into.add(this.over);
  }

  has(iso2: string): boolean {
    return this.world?.polygons.has(iso2) ?? false;
  }

  /** Every ring of a country, in as much detail as can be seen. */
  rings(iso2: string): Cartesian3[][] {
    const pieces = (this.level === 2 && this.close?.polygons.get(iso2)) || this.world?.polygons.get(iso2) || [];
    const closed = pieces.flat().map((ring) => [...ring, ring[0]!]);
    const seen = this.level ? closed : closed.map(fromAfar).filter((ring) => ring !== null);
    // All that a small country has may be too small to draw from here.
    return (seen.length ? seen : closed).flatMap(withoutSeams).map(onGlobe);
  }

  async load(looks: Map<string, Look>): Promise<void> {
    this.looks = looks;
    this.world = await this.fetch('world.json');
    const start = this.start();
    const [fill, middle, far] = await Promise.all([
      fillLayer(this.world, (look) => look.fill, start.fill),
      lineLayer(this.world, border, start.border),
      lineLayer(this.world, border, start.border, fromAfar),
    ]);
    this.fills = [fill];
    this.lines = [far, middle];
    this.under.add(fill.primitive);
    this.over.add(far.primitive);
    this.over.add(middle.primitive);
    this.settle();
    this.setGrain(this.grain);
  }

  private async fetch(file: string): Promise<Shapes> {
    const res = await fetch(this.at(file));
    if (!res.ok) throw new Error(`country borders: HTTP ${res.status}`);
    return read((await res.json()) as World);
  }

  /** The colours of somewhere nothing is known about, until the real ones are written. */
  private start(): Look {
    const [first] = [...this.looks.values()].sort((a, b) => a.rank - b.rank);
    return first!;
  }

  private async loadClose(): Promise<void> {
    this.closeAsked = true;
    try {
      const close = await this.fetch('world-close.json');
      const start = this.start();
      const fill = await fillLayer(close, (look) => look.fill, start.fill);
      const lines = await lineLayer(close, border, start.border);
      this.close = close;
      this.fills.push(fill);
      this.lines.push(lines);
      this.under.add(fill.primitive);
      this.over.add(lines.primitive);
      this.settle();
      this.setGrain(this.grain);
    } catch {
      // The coarser shapes are still there. Asked again when next this close.
      this.closeAsked = false;
    }
  }

  /** How many degrees a pixel covers, which decides how much detail is drawn. */
  setGrain(grain: number): void {
    this.grain = grain;
    if (grain < CLOSE_BELOW && this.world && !this.closeAsked) void this.loadClose();
    this.show();
    const level = grain < CLOSE_BELOW && this.close ? 2 : grain < MIDDLE_BELOW ? 1 : 0;
    if (level !== this.level) {
      this.level = level;
      this.onDetail();
    }
  }

  paint(looks: Map<string, Look>): void {
    this.looks = looks;
    this.show();
    this.render();
  }

  /** Shapes are built in workers; frames are asked for until they are all in. */
  private settle(): void {
    window.clearInterval(this.settling);
    this.settling = window.setInterval(() => {
      if ([...this.fills, ...this.lines].every((l) => l.primitive.ready)) window.clearInterval(this.settling);
      this.show();
      this.render();
    }, 60);
  }

  private show(): void {
    const close = this.grain < CLOSE_BELOW;
    this.pick(this.fills, close ? 1 : 0);
    this.pick(this.lines, close ? 2 : this.grain < MIDDLE_BELOW ? 1 : 0);
  }

  /** Shows the wanted level, or the nearest to it that is ready. */
  private pick(layers: Layer[], wanted: number): void {
    const ready = layers.filter((l) => l.primitive.ready);
    const chosen = ready.sort((a, b) => Math.abs(layers.indexOf(a) - wanted) - Math.abs(layers.indexOf(b) - wanted))[0];
    if (chosen) this.colour(chosen);
    // One still being built has to be left showing, or it never would be.
    for (const layer of layers) layer.primitive.show = layer === chosen || !layer.primitive.ready;
  }

  private colour(layer: Layer): void {
    for (const part of layer.parts) {
      let look: Look | undefined;
      for (const iso2 of part.owners) {
        const own = this.looks.get(iso2);
        if (own && (!look || own.rank > look.rank)) look = own;
      }
      if (!look || part.painted === look.key) continue;
      part.painted = look.key;
      part.attributes ??= part.ids.map((id) => layer.primitive.getGeometryInstanceAttributes(id) as { color: Uint8Array });
      const value = ColorGeometryInstanceAttribute.toValue(layer.colour(look, part.owners));
      for (const attributes of part.attributes) attributes.color = value;
    }
  }
}

const border = (look: Look, owners: string[]): Color => (owners.length > 1 ? look.border : look.coast);
