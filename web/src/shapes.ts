import earcut from 'earcut';

/**
 * Makes what lies on the globe out of the map files: lists of numbers the
 * graphics card can draw as they are (ink.ts).
 *
 * It is a lot of work and takes a lot of room while it lasts, so it is done
 * apart from the page (shapes.worker.ts) and everything but the lists is thrown
 * away. Built by the engine, one object to a line, the same shapes took 600 MB,
 * and phones closed the page.
 */

export type Point = readonly [number, number];

/** As written by scripts/build-shapes.mjs. */
export interface World {
  precision: number;
  /** Each a run of steps, the first from nought. */
  lines: number[][];
  /** Which of them two countries disagree about. */
  disputed: number[];
  /** Which lines go round a country, by number; ~n is line n backwards. */
  shapes: Array<[string, number[][][]]>;
}

/** A stretch of one of the lists that lies in one part of the world, so that what is out of view need not be drawn. */
export interface Part {
  from: number;
  to: number;
  /** All of it is in this ball: its middle, in metres from that of the Earth, and how far it reaches. */
  ball: [x: number, y: number, z: number, reach: number];
}

/** Colours over the countries, as triangles. */
export interface FillShape {
  /** Whose colour each number in `points` stands for. */
  owners: string[][];
  /** Four to a point: where it is, in metres from the middle of the Earth, and whose. */
  points: Float32Array;
  /** Three points to a triangle. */
  corners: Uint32Array;
  /** Of `corners`. */
  parts: Part[];
}

/** Lines, as runs of points. */
export interface LineShape {
  owners: string[][];
  /**
   * Four to a point: where it is, in metres from `middle`, and whose. A run has
   * one more point at each end that is nobody's (-1), which says where the line
   * comes from and goes to.
   */
  points: Float32Array;
  /** Metres from the middle of the Earth. Near something, small numbers are exact. */
  middle: [number, number, number];
  /** Of `points`, counted in points. */
  parts: Part[];
}

/** Outlines of the countries, to be drawn or to look a place up in. */
export interface Rings {
  /** Longitude and latitude in turn. The last point of a ring is not its first. */
  points: Float32Array;
  /** Of each country, its polygons: where in `points` each ring of one starts and ends. */
  of: Array<[iso2: string, polygons: number[][]]>;
}

export interface Level {
  fill: FillShape;
  /** One for each way of drawing them that was asked for. */
  lines: LineShape[];
  rings: Rings;
}

/** How the lines of a level are to be drawn: as seen from far off or not, and the length of a dash. */
export interface Drawn {
  afar?: boolean;
  dash: number;
}

const RAD = Math.PI / 180;
/** How far a line may stray when seen from far off, in degrees. */
const FAR_TOLERANCE = 0.085;
/** Islands smaller across than this get no line from far off: they are all line. */
const FAR_SMALLEST = 0.5;
/** Degrees across the pieces a colour is made of. They are flat and the globe is not, but being all one colour they do not show. */
const FILL_PIECES = 5;

const A2 = 6378137 ** 2;
const B2 = 6356752.314245179 ** 2;
/** Where a place is, in metres from the middle of the Earth. */
export function onGlobe(lon: number, lat: number): [number, number, number] {
  const [x, y, z] = [Math.cos(lat * RAD) * Math.cos(lon * RAD), Math.cos(lat * RAD) * Math.sin(lon * RAD), Math.sin(lat * RAD)];
  const down = Math.sqrt(A2 * (x * x + y * y) + B2 * z * z);
  return [(A2 * x) / down, (A2 * y) / down, (B2 * z) / down];
}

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

/** Steps from nought, as points. */
export function walk(steps: number[], precision: number): Point[] {
  const line: Point[] = [];
  let x = 0;
  let y = 0;
  for (let i = 0; i < steps.length; i += 2) line.push([(x += steps[i]!) / precision, (y += steps[i + 1]!) / precision]);
  return line;
}

/** The map ends a little short of the pole. Antarctica does not. */
const SOUTHEND = -85.04;
const decode = (steps: number[], precision: number): Point[] => walk(steps, precision).map((p) => (p[1] < SOUTHEND ? [p[0], -90] : p));

/** Degrees between the points of a line, at most. */
const SPACED = 1;

/**
 * A long straight stretch, as along the 49th parallel, with points put along it.
 * The shortest way between its two ends is not along the parallel but up to
 * ninety kilometres north of it, and that is the way the card would draw it.
 */
export function spaced(line: readonly Point[]): Point[] {
  return line.flatMap((to, i) => {
    const from = line[i - 1];
    const steps = from ? Math.ceil(Math.max(Math.abs(to[0] - from[0]), Math.abs(to[1] - from[1])) / SPACED) : 1;
    if (!from || steps < 2) return [to];
    return Array.from({ length: steps }, (_, n): Point => (n === steps - 1 ? to : [from[0] + ((to[0] - from[0]) * (n + 1)) / steps, from[1] + ((to[1] - from[1]) * (n + 1)) / steps]));
  });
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
export function simplify(line: Point[], tolerance: number): Point[] {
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

/**
 * Visvalingam-Whyatt: drops whatever covers less than this much, in square
 * degrees. A fjord is long, so the way above keeps it, but too narrow to be
 * more than two lines on top of each other; this closes it.
 */
export function unfrayed(line: Point[], least: number): Point[] {
  const last = line.length - 1;
  if (last < 4) return line;
  const before = Int32Array.from(line, (_, i) => i - 1);
  const after = Int32Array.from(line, (_, i) => i + 1);
  const covers = new Float64Array(line.length).fill(Infinity);
  const measure = (i: number): number => {
    const [x, y] = line[i]!;
    // Where the map is cut, the cut has to stay.
    if (i === 0 || i === last || Math.abs(x) === 180) return Infinity;
    const [ax, ay] = line[before[i]!]!;
    const [bx, by] = line[after[i]!]!;
    return (Math.abs((ax - x) * (by - y) - (bx - x) * (ay - y)) / 2) * Math.max(0.02, Math.cos(y * RAD));
  };
  // A heap with the smallest first. What was measured again since is skipped.
  const heap: Array<[number, number]> = [];
  const push = (i: number, floor = 0): void => {
    const size = Math.max(measure(i), floor);
    covers[i] = size;
    if (size >= least) return;
    let at = heap.push([size, i]) - 1;
    while (at) {
      const up = (at - 1) >> 1;
      if (heap[up]![0] <= heap[at]![0]) break;
      [heap[up], heap[at]] = [heap[at]!, heap[up]!];
      at = up;
    }
  };
  const pop = (): [number, number] => {
    const top = heap[0]!;
    const end = heap.pop()!;
    if (heap.length) {
      heap[0] = end;
      for (let at = 0; ; ) {
        let to = at;
        for (const down of [at * 2 + 1, at * 2 + 2]) if (down < heap.length && heap[down]![0] < heap[to]![0]) to = down;
        if (to === at) break;
        [heap[to], heap[at]] = [heap[at]!, heap[to]!];
        at = to;
      }
    }
    return top;
  };
  for (let i = 1; i < last; i++) push(i);
  let left = line.length;
  while (heap.length && left > 5) {
    const [size, i] = pop();
    if (covers[i] !== size) continue;
    covers[i] = -1;
    left--;
    const [a, b] = [before[i]!, after[i]!];
    after[a] = b;
    before[b] = a;
    if (a > 0) push(a, size);
    if (b < last) push(b, size);
  }
  return line.filter((_, i) => covers[i] !== -1);
}

/** Cut into dashes this many degrees long, with gaps two thirds of that. */
function dashed(line: Point[], dash: number): Point[][] {
  const pieces: Point[][] = [[line[0]!]];
  let [left, on] = [dash, true];
  for (let i = 1; i < line.length; i++) {
    let from = line[i - 1]!;
    const to = line[i]!;
    for (;;) {
      const far = Math.hypot((to[0] - from[0]) * Math.cos(to[1] * RAD), to[1] - from[1]);
      const t = far > left ? left / far : 1;
      from = t === 1 ? to : [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t];
      if (on) pieces.at(-1)!.push(from);
      if (t === 1) {
        left -= far;
        break;
      }
      on = !on;
      left = on ? dash : (dash * 2) / 3;
      if (on) pieces.push([from]);
    }
  }
  return pieces.filter((piece) => piece.length > 1);
}

const isRing = (line: readonly Point[]) => line[0]![0] === line.at(-1)![0] && line[0]![1] === line.at(-1)![1];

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


/** Numbers each set of owners once. */
class Owners {
  readonly list: string[][] = [];
  private readonly known = new Map<string, number>();

  number(owners: string[]): number {
    const key = owners.join();
    let n = this.known.get(key);
    if (n === undefined) {
      this.known.set(key, (n = this.list.length));
      this.list.push(owners);
    }
    return n;
  }
}

/**
 * A list for the card, longer whenever there is more to put in it. The points
 * of a map are many: kept as they were read until the last is done, they took
 * eight times the room of the list.
 */
class Growing<T extends Float32Array | Uint32Array> {
  length = 0;
  constructor(private list: T) {}

  put(...values: number[]): void {
    if (this.length + values.length > this.list.length) {
      const longer = new (this.list.constructor as new (length: number) => T)(this.list.length * 2);
      longer.set(this.list);
      this.list = longer;
    }
    for (const v of values) this.list[this.length++] = v;
  }

  done(): T {
    return this.list.slice(0, this.length) as T;
  }
}

/** Two points nearer than this, in metres, are one. The card cannot tell which way a line between them goes. */
const SAME = 1;

type Place = readonly [number, number, number];

/** Degrees to a side of the parts the world is drawn in. */
const PART = 30;
const partOf = (lon: number, lat: number): number => Math.min(11, Math.floor((lon + 180) / PART)) * 6 + Math.min(5, Math.floor((lat + 90) / PART));
/** Points of a line that stay together. A coast can go on for a continent. */
const TOGETHER = 200;

/** The smallest box round some places, as the ball round that. */
class Around {
  private readonly low = [Infinity, Infinity, Infinity];
  private readonly high = [-Infinity, -Infinity, -Infinity];

  add(place: ArrayLike<number>, at = 0): void {
    for (let k = 0; k < 3; k++) {
      this.low[k] = Math.min(this.low[k]!, place[at + k]!);
      this.high[k] = Math.max(this.high[k]!, place[at + k]!);
    }
  }

  ball(): Part['ball'] {
    const [x, y, z] = this.low.map((v, k) => (v + this.high[k]!) / 2) as [number, number, number];
    return [x, y, z, Math.hypot(...this.high.map((v, k) => (v - this.low[k]!) / 2))];
  }
}

/** Runs of points in the one list the card draws them from. */
export function lineShape(runs: Iterable<{ line: readonly Point[]; owners: string[] }>, middle: [number, number, number] = [0, 0, 0]): LineShape {
  const owners = new Owners();
  const parts = new Map<number, { points: Growing<Float32Array>; around: Around }>();
  for (const { line, owners: of } of runs) {
    const run: Place[] = [];
    const at: Point[] = [];
    for (const point of line) {
      const next = onGlobe(point[0], point[1]);
      const last = run.at(-1);
      if (last && Math.hypot(next[0] - last[0], next[1] - last[1], next[2] - last[2]) <= SAME) continue;
      run.push(next);
      at.push(point);
    }
    if (run.length < 2) continue;
    const whose = owners.number(of);
    // A ring has no ends: it goes on where it began. Anything else goes straight on.
    const round = run.length > 3 && isRing(line);
    const on = (a: Place, b: Place): Place => [2 * a[0] - b[0], 2 * a[1] - b[1], 2 * a[2] - b[2]];
    const before = round ? run.at(-2)! : on(run[0]!, run[1]!);
    const after = round ? run[1]! : on(run.at(-1)!, run.at(-2)!);
    for (let from = 0; from < run.length - 1; from += TOGETHER) {
      const to = Math.min(run.length - 1, from + TOGETHER);
      const key = partOf(...at[from]!);
      let part = parts.get(key);
      if (!part) parts.set(key, (part = { points: new Growing(new Float32Array(1024)), around: new Around() }));
      const put = ([x, y, z]: Place, of: number) => part.points.put(x - middle[0], y - middle[1], z - middle[2], of);
      put(run[from - 1] ?? before, -1);
      for (let i = from; i <= to; i++) {
        put(run[i]!, whose);
        part.around.add(run[i]!);
      }
      put(run[to + 1] ?? after, -1);
    }
  }
  const points = new Float32Array([...parts.values()].reduce((n, part) => n + part.points.length, 0));
  let from = 0;
  return {
    owners: owners.list,
    points,
    middle,
    parts: [...parts.values()].map((part) => {
      points.set(part.points.done(), from * 4);
      const to = from + part.points.length / 4;
      const made = { from, to, ball: part.around.ball() };
      from = to;
      return made;
    }),
  };
}

/** Who each line belongs to. One name is a coast. */
function ownersOf({ lines, shapes }: World): string[][] {
  const owners = lines.map((): string[] => []);
  for (const [iso2, parts] of shapes) {
    for (const r of parts.flat(2)) {
      const of = owners[r < 0 ? ~r : r]!;
      if (!of.includes(iso2)) of.push(iso2);
    }
  }
  return owners;
}

function* linesOf({ precision, lines, disputed }: World, owners: string[][], { afar, dash }: Drawn): Iterable<{ line: Point[]; owners: string[] }> {
  const dashedOnes = new Set(disputed);
  for (const [n, steps] of lines.entries()) {
    const line = decode(steps, precision);
    const shaped = afar ? fromAfar(line) : line;
    for (const whole of shaped ? withoutSeams(shaped) : []) {
      for (const piece of dashedOnes.has(n) ? dashed(whole, dash) : [whole]) yield { line: spaced(piece), owners: owners[n]! };
    }
  }
}

/** How far it is along the map from one point to another, in degrees on the ground. */
const apart = (ax: number, ay: number, bx: number, by: number) => Math.hypot((bx - ax) * Math.cos(Math.min(Math.abs(ay), Math.abs(by)) * RAD), by - ay);

/**
 * A polygon as triangles, none larger than the globe is round. An edge is cut
 * in half or not by its own length alone, so the two triangles on either side
 * of it agree, and there are no cracks.
 */
export function triangles(rings: ReadonlyArray<readonly Point[]>): { points: number[]; corners: number[] } {
  const points = rings.flatMap((ring) => ring.flatMap(([lon, lat]) => [lon, lat]));
  const holes: number[] = [];
  let before = 0;
  for (const ring of rings.slice(0, -1)) holes.push((before += ring.length));
  const waiting = earcut(points, holes);
  const corners: number[] = [];
  const halves = new Map<string, number>();
  const half = (a: number, b: number) => {
    const key = a < b ? `${a},${b}` : `${b},${a}`;
    let at = halves.get(key);
    if (at === undefined) {
      halves.set(key, (at = points.length / 2));
      points.push((points[a * 2]! + points[b * 2]!) / 2, (points[a * 2 + 1]! + points[b * 2 + 1]!) / 2);
    }
    return at;
  };
  const long = (a: number, b: number) => apart(points[a * 2]!, points[a * 2 + 1]!, points[b * 2]!, points[b * 2 + 1]!);
  while (waiting.length) {
    const [c, b, a] = [waiting.pop()!, waiting.pop()!, waiting.pop()!];
    const [ab, bc, ca] = [long(a, b), long(b, c), long(c, a)];
    const longest = Math.max(ab, bc, ca);
    if (longest <= FILL_PIECES) corners.push(a, b, c);
    else if (longest === ab) waiting.push(a, half(a, b), c, half(a, b), b, c);
    else if (longest === bc) waiting.push(a, b, half(b, c), a, half(b, c), c);
    else waiting.push(a, b, half(c, a), half(c, a), b, c);
  }
  return { points, corners: unfolded(points, corners) };
}

/** Metres a piece may be folded over by, which is less than can be seen. */
const FOLD = 5;

/**
 * A line that is straight on the map is bent on the globe, so a flat narrow
 * piece can come out inside out there, lying over its neighbours, and the
 * colour is laid on twice in a thin line. Such a piece and the one across its
 * longest side are together cut the other way. Where several lie on each other,
 * that begins with the one next to a piece that is right.
 */
function unfolded(points: readonly number[], corners: number[]): number[] {
  const at = (n: number): Place => onGlobe(points[n * 2]!, points[n * 2 + 1]!);
  const side = (a: number, b: number) => (a < b ? `${a},${b}` : `${b},${a}`);
  /** The corners of a piece that is inside out, those of its longest side first. */
  const folded = (t: number): [a: number, b: number, c: number] | null => {
    const three = [corners[t]!, corners[t + 1]!, corners[t + 2]!] as const;
    const [p, q, r] = [at(three[0]), at(three[1]), at(three[2])];
    const [ux, uy, uz, vx, vy, vz] = [q[0] - p[0], q[1] - p[1], q[2] - p[2], r[0] - p[0], r[1] - p[1], r[2] - p[2]];
    const [nx, ny, nz] = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    // Twice its area as seen from above, and less than nothing if that is the back of it.
    const area = (nx * p[0] + ny * p[1] + nz * p[2]) / Math.hypot(...p);
    if (area >= 0) return null;
    const sides = [Math.hypot(ux, uy, uz), Math.hypot(r[0] - q[0], r[1] - q[1], r[2] - q[2]), Math.hypot(vx, vy, vz)];
    const longest = Math.max(...sides);
    if (-area / longest < FOLD) return null;
    const k = sides.indexOf(longest);
    return [three[k]!, three[(k + 1) % 3]!, three[(k + 2) % 3]!];
  };
  let doubtful: number[] = [];
  for (let t = 0; t < corners.length; t += 3) doubtful.push(t);
  for (let round = 0; round < 40; round++) {
    const wrong = new Map<string, { t: number; piece: [number, number, number] }>();
    for (const t of doubtful) {
      const piece = folded(t);
      if (piece) wrong.set(side(piece[0], piece[1]), { t, piece });
    }
    if (!wrong.size) break;
    const inside = new Set([...wrong.values()].map(({ t }) => t));
    const turned = new Set<number>();
    for (let u = 0; u < corners.length; u += 3) {
      if (inside.has(u)) continue;
      for (let k = 0; k < 3; k++) {
        const key = side(corners[u + k]!, corners[u + ((k + 1) % 3)]!);
        const it = wrong.get(key);
        if (!it || turned.has(it.t)) continue;
        const [a, b, c] = it.piece;
        const d = corners[u + ((k + 2) % 3)]!;
        [corners[it.t], corners[it.t + 1], corners[it.t + 2]] = [a, d, c];
        [corners[u], corners[u + 1], corners[u + 2]] = [d, b, c];
        turned.add(u).add(it.t);
        wrong.delete(key);
        break;
      }
    }
    doubtful = [...turned, ...[...wrong.values()].map(({ t }) => t)];
    // What is left has nothing across its longest side, and lies outside the country.
    if (!turned.size) {
      const outside = new Set(doubtful);
      return corners.filter((_, i) => !outside.has(i - (i % 3)));
    }
  }
  return corners;
}

/** The colours and the outlines, which are of the same polygons: each an outer ring and its holes. */
function polygonsOf({ precision, lines, shapes }: World): Pick<Level, 'fill' | 'rings'> {
  const owners = new Owners();
  const [points, outline] = [new Growing(new Float32Array(65536)), new Growing(new Float32Array(65536))];
  const cells = new Map<number, { corners: Growing<Uint32Array>; around: Around }>();
  const of: Rings['of'] = [];
  for (const [iso2, parts] of shapes) {
    if (!iso2) continue;
    const whose = owners.number([iso2]);
    const polygons: number[][] = [];
    for (const part of parts) {
      const rings = part.map((refs) =>
        // Each line starts on the point the one before it ended on.
        untangle(refs.flatMap((r) => (r < 0 ? decode(lines[~r]!, precision).slice(1).reverse() : decode(lines[r]!, precision).slice(0, -1)))),
      );
      if (!(rings[0]!.length > 2)) continue;
      const before = points.length / 4;
      const made = triangles(rings.map((ring) => spaced([...ring, ring[0]!]).slice(0, -1)));
      const places: Place[] = [];
      for (let i = 0; i < made.points.length; i += 2) {
        const place = onGlobe(made.points[i]!, made.points[i + 1]!);
        places.push(place);
        points.put(...place, whose);
      }
      for (let i = 0; i < made.corners.length; i += 3) {
        const three = [made.corners[i]!, made.corners[i + 1]!, made.corners[i + 2]!];
        const key = partOf(made.points[three[0]! * 2]!, made.points[three[0]! * 2 + 1]!);
        let cell = cells.get(key);
        if (!cell) cells.set(key, (cell = { corners: new Growing(new Uint32Array(1024)), around: new Around() }));
        for (const c of three) {
          cell.corners.put(before + c);
          cell.around.add(places[c]!);
        }
      }
      polygons.push(
        rings.flatMap((ring) => {
          const from = outline.length;
          for (const [lon, lat] of ring) outline.put(lon, lat);
          return [from, outline.length];
        }),
      );
    }
    of.push([iso2, polygons]);
  }
  const corners = new Uint32Array([...cells.values()].reduce((n, cell) => n + cell.corners.length, 0));
  let from = 0;
  const parts = [...cells.values()].map((cell) => {
    corners.set(cell.corners.done(), from);
    const made = { from, to: from + cell.corners.length, ball: cell.around.ball() };
    from = made.to;
    return made;
  });
  return { fill: { owners: owners.list, points: points.done(), corners, parts }, rings: { points: outline.done(), of } };
}

/** Everything there is to draw of one map file. */
export function makeLevel(world: World, drawn: Drawn[]): Level {
  const owners = ownersOf(world);
  return { ...polygonsOf(world), lines: drawn.map((how) => lineShape(linesOf(world, owners, how))) };
}

/** The outlines of a country as they are drawn round it, from far off or near. */
export function outlineOf({ points, of }: Rings, iso2: string, tolerance: number): Point[][] {
  const polygons = of.find(([name]) => name === iso2)?.[1] ?? [];
  const closed = polygons.flatMap((ends) => {
    const rings: Point[][] = [];
    for (let i = 0; i < ends.length; i += 2) {
      const ring: Point[] = [];
      for (let k = ends[i]!; k < ends[i + 1]!; k += 2) ring.push([points[k]!, points[k + 1]!]);
      ring.push(ring[0]!);
      rings.push(ring);
    }
    return rings;
  });
  // Rocks and islets are only specks round a coast, unless there is nothing much larger.
  const sizes = closed.map(across);
  const least = Math.min(tolerance * 7, Math.max(...sizes) * 0.12);
  return closed
    .flatMap((ring, i) => {
      if (sizes[i]! < least) return [];
      const fine = Math.min(tolerance, sizes[i]! * 0.05);
      return [unfrayed(simplify(ring, fine * 0.7), fine * fine * 7)];
    })
    .flatMap(withoutSeams)
    .map(spaced);
}

/** Tells whose ground a place is on. */
export function finder({ points, of }: Rings): (lon: number, lat: number) => string | null {
  const boxed = of.flatMap(([iso2, polygons]) =>
    polygons.map((ends) => {
      let [west, south, east, north] = [Infinity, Infinity, -Infinity, -Infinity];
      for (let i = ends[0]!; i < ends[1]!; i += 2) {
        west = Math.min(west, points[i]!);
        east = Math.max(east, points[i]!);
        south = Math.min(south, points[i + 1]!);
        north = Math.max(north, points[i + 1]!);
      }
      return { iso2, ends, west, south, east, north };
    }),
  );
  return (lon, lat) => {
    for (const { iso2, ends, west, south, east, north } of boxed) {
      if (lon < west || lon > east || lat < south || lat > north) continue;
      let inside = false;
      for (let r = 0; r < ends.length; r += 2) {
        const [from, to] = [ends[r]!, ends[r + 1]!];
        for (let i = from, j = to - 2; i < to; j = i, i += 2) {
          const [ax, ay, bx, by] = [points[i]!, points[i + 1]!, points[j]!, points[j + 1]!];
          if (ay > lat !== by > lat && lon < ((bx - ax) * (lat - ay)) / (by - ay) + ax) inside = !inside;
        }
      }
      if (inside) return iso2;
    }
    return null;
  };
}
