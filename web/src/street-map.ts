/**
 * Streets: reading them out of a map tile, and choosing which to name and where.
 *
 * The tiles are vector tiles in OpenMapTiles' layout, with OpenStreetMap's data.
 * Of all that is in one, only the names of streets are read.
 *
 * Places are in Mercator's square, from 0 to 1 eastwards and southwards, where
 * angles are true. The globe is only ever seen from straight above with north
 * up, so close to the ground that is what is on the screen, but for its size.
 */

import type { Taken } from './label';
import type { Box } from './near';

export interface Street {
  text: string;
  /** Which kind it is, in `KINDS`. The great roads come first. */
  kind: number;
  /** x, y, x, y… */
  points: Float64Array;
  /** How far along it each point is. */
  along: Float64Array;
  box: [west: number, north: number, east: number, south: number];
}

/** Metres to a pixel at which a kind of street begins to be named. */
const KINDS: ReadonlyArray<readonly [name: string, below: number]> = [
  ['motorway', 13],
  ['trunk', 13],
  ['primary', 10],
  ['secondary', 7],
  ['tertiary', 4.8],
  ['minor', 3.4],
  // Of the paths only streets for walking. The rest are stairs, station halls and yards.
  ['pedestrian', 2.6],
];
/** Up to here a road with no name goes by its number. */
const NUMBERED = 2;
/** The first few are drawn a little heavier. */
export const isMain = ({ kind }: Street): boolean => kind <= NUMBERED;

/** Which tiles hold what is named at this scale: small ones have every street. Null from too high for any. */
export function levelFor(metresPerPixel: number): number | null {
  return metresPerPixel <= 4.8 ? 14 : metresPerPixel <= 13 ? 13 : null;
}

export const mercator = (lon: number, lat: number): [number, number] => {
  const s = Math.sin((Math.max(-85, Math.min(85, lat)) * Math.PI) / 180);
  return [lon / 360 + 0.5, 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)];
};
export const degrees = (x: number, y: number): [lon: number, lat: number] => [(x - 0.5) * 360, (Math.atan(Math.sinh((0.5 - y) * 2 * Math.PI)) * 180) / Math.PI];

export type TileName = `${number}/${number}/${number}`;

/** The tiles a view touches, those in the middle first. */
export function tilesIn({ west, south, east, north }: Box, level: number): TileName[] {
  const side = 2 ** level;
  const [left, top] = mercator(west, north);
  const [right, bottom] = mercator(east < west ? east + 360 : east, south);
  const tiles: Array<[number, TileName]> = [];
  for (let x = Math.floor(left * side); x <= Math.floor(right * side); x++) {
    for (let y = Math.max(0, Math.floor(top * side)); y <= Math.min(side - 1, Math.floor(bottom * side)); y++) {
      const off = Math.hypot(x + 0.5 - ((left + right) / 2) * side, y + 0.5 - ((top + bottom) / 2) * side);
      tiles.push([off, `${level}/${((x % side) + side) % side}/${y}`]);
    }
  }
  return tiles.sort((a, b) => a[0] - b[0]).map(([, name]) => name);
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

/** Protocol Buffers, as far as a map tile needs them. */
class Reader {
  constructor(
    readonly bytes: Uint8Array,
    public at = 0,
    readonly end = bytes.length,
  ) {}

  number(): number {
    let value = 0;
    for (let scale = 1; ; scale *= 128) {
      if (this.at >= this.end) throw new RangeError('the tile is cut short');
      const byte = this.bytes[this.at++]!;
      value += (byte & 127) * scale;
      if (byte < 128) return value;
    }
  }

  /** A part that says how long it is. */
  part(): Reader {
    const length = this.number();
    if (this.at + length > this.end) throw new RangeError('the tile is cut short');
    const part = new Reader(this.bytes, this.at, this.at + length);
    this.at += length;
    return part;
  }

  text(): string {
    return new TextDecoder().decode(this.bytes.subarray(this.at, this.end));
  }

  numbers(): number[] {
    const all: number[] = [];
    while (this.at < this.end) all.push(this.number());
    return all;
  }

  /** Calls `take` with the number of each field that has a length, and what is in it. */
  parts(take: (field: number, part: Reader) => void | false): void {
    while (this.at < this.end) {
      const tag = this.number();
      const kind = tag & 7;
      if (kind === 2) {
        if (take(tag >>> 3, this.part()) === false) return;
      } else if (kind === 0) this.number();
      else if (kind === 5) this.at += 4;
      else if (kind === 1) this.at += 8;
      else throw new RangeError(`field of kind ${kind} in a tile`);
    }
  }
}

const LAYER = 'transportation_name';

/** The streets of a tile that have something to go by, each in as few pieces as it can be. */
export function readStreets(bytes: Uint8Array, tile: TileName): Street[] {
  const [level, column, row] = tile.split('/').map(Number) as [number, number, number];
  const streets: Street[] = [];
  new Reader(bytes).parts((field, layer) => {
    if (field !== 3) return;
    const features: Reader[] = [];
    const keys: string[] = [];
    const values: Reader[] = [];
    let ours = true;
    layer.parts((part, held) => {
      if (part === 1) ours = held.text() === LAYER;
      else if (part === 2) features.push(held);
      else if (part === 3) keys.push(held.text());
      else if (part === 4) values.push(held);
      return ours && undefined;
    });
    if (!ours) return;
    const pieces = new Map<string, { kind: number; lines: number[][] }>();
    for (const feature of features) {
      let tags: number[] = [];
      let shape: Reader | null = null;
      feature.parts((part, held) => {
        if (part === 2) tags = held.numbers();
        else if (part === 4) shape = held;
      });
      const told: Record<string, string> = {};
      for (let i = 0; i + 1 < tags.length; i += 2) {
        const key = keys[tags[i]!];
        const value = values[tags[i + 1]!];
        if (key && value && WANTED.has(key)) told[key] = textOf(value);
      }
      const kind = KINDS.findIndex(([name]) => name === (told['class'] === 'path' ? told['subclass'] : told['class']));
      const text = kind < 0 ? '' : nameOf(told, kind);
      if (!text || !shape) continue;
      const lines = linesOf(shape);
      const known = pieces.get(text);
      if (!known) pieces.set(text, { kind, lines });
      else {
        known.kind = Math.min(known.kind, kind);
        known.lines.push(...lines);
      }
    }
    // Every tile this service gives is 4096 to a side.
    const scale = 1 / (4096 * 2 ** level);
    for (const [text, { kind, lines }] of pieces) {
      for (const line of joined(lines)) streets.push(street(text, kind, line.map((v, i) => (v + 4096 * (i % 2 ? row : column)) * scale)));
    }
  });
  return streets;
}

const WANTED = new Set(['class', 'subclass', 'name', 'name:latin', 'ref']);

/** Only words are of use. A value that is a number or a yes is not. */
function textOf(value: Reader): string {
  let text = '';
  new Reader(value.bytes, value.at, value.end).parts((field, held) => {
    if (field === 1) text = held.text();
  });
  return text;
}

/**
 * What a street is called in Latin letters where OpenStreetMap has that, and
 * else as its own signs have it.
 */
function nameOf(told: Record<string, string>, kind: number): string {
  const name = told['name:latin'] || told['name'] || (kind <= NUMBERED ? told['ref'] : '') || '';
  return name.split(';').map((part) => part.trim()).filter(Boolean).slice(0, 2).join(' / ');
}

/** Lines in the tile's own steps. A point, such as an exit's number, is none. */
function linesOf(shape: Reader): number[][] {
  const lines: number[][] = [];
  let line: number[] = [];
  let [x, y] = [0, 0];
  const step = () => {
    const n = shape.number();
    return n % 2 ? -(n + 1) / 2 : n / 2;
  };
  while (shape.at < shape.end) {
    const command = shape.number();
    const kind = command & 7;
    if (kind === 7) continue;
    for (let n = command >>> 3; n > 0; n--) {
      x += step();
      y += step();
      if (kind === 1) lines.push((line = []));
      line.push(x, y);
    }
  }
  return lines.filter((l) => l.length >= 4);
}

/**
 * A street comes cut up wherever anything about it changes: its number of lanes,
 * a bridge, a crossing. Put together again where one piece goes on from another,
 * the straightest way on if there are several.
 */
export function joined(lines: number[][]): number[][] {
  // Each line has two ends: twice its number, and one more for the far one.
  const meeting = new Map<string, number[]>();
  const direction = (end: number): [number, number] => {
    const line = lines[end >> 1]!;
    const n = line.length;
    const [x, y, u, v] = end & 1 ? [line[n - 2]!, line[n - 1]!, line[n - 4]!, line[n - 3]!] : [line[0]!, line[1]!, line[2]!, line[3]!];
    const length = Math.hypot(u - x, v - y) || 1;
    return [(u - x) / length, (v - y) / length];
  };
  lines.forEach((line, i) => {
    for (const end of [2 * i, 2 * i + 1]) {
      const at = end & 1 ? line.slice(-2).join() : `${line[0]},${line[1]}`;
      const there = meeting.get(at);
      if (there) there.push(end);
      else meeting.set(at, [end]);
    }
  });
  const next = new Map<number, number>();
  for (const ends of meeting.values()) {
    const pairs: Array<[turn: number, a: number, b: number]> = [];
    for (const [i, a] of ends.entries()) {
      for (const b of ends.slice(i + 1)) {
        if (a >> 1 === b >> 1) continue;
        const [[ax, ay], [bx, by]] = [direction(a), direction(b)];
        const turn = ax * bx + ay * by;
        // Less than sixty degrees off straight on.
        if (turn < -0.5) pairs.push([turn, a, b]);
      }
    }
    for (const [, a, b] of pairs.sort((p, q) => p[0] - q[0])) {
      if (next.has(a) || next.has(b)) continue;
      next.set(a, b);
      next.set(b, a);
    }
  }
  const done = new Set<number>();
  const whole: number[][] = [];
  const follow = (start: number) => {
    const line: number[] = [];
    for (let end: number | undefined = start; end !== undefined && !done.has(end >> 1); end = next.get(end ^ 1)) {
      done.add(end >> 1);
      const piece = lines[end >> 1]!;
      for (let i = line.length ? 2 : 0; i < piece.length; i += 2) {
        const at = end & 1 ? piece.length - 2 - i : i;
        line.push(piece[at]!, piece[at + 1]!);
      }
    }
    if (line.length) whole.push(line);
  };
  for (let end = 0; end < lines.length * 2; end++) if (!next.has(end) && !done.has(end >> 1)) follow(end);
  // What is left goes round in a ring.
  for (let i = 0; i < lines.length; i++) if (!done.has(i)) follow(2 * i);
  return whole;
}

export function street(text: string, kind: number, line: number[]): Street {
  const points = Float64Array.from(line);
  const along = new Float64Array(points.length / 2);
  const box: Street['box'] = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i < along.length; i++) {
    const [x, y] = [points[2 * i]!, points[2 * i + 1]!];
    if (i) along[i] = along[i - 1]! + Math.hypot(x - points[2 * i - 2]!, y - points[2 * i - 1]!);
    box[0] = Math.min(box[0], x);
    box[1] = Math.min(box[1], y);
    box[2] = Math.max(box[2], x);
    box[3] = Math.max(box[3], y);
  }
  return { text, kind, points, along, box };
}

// ---------------------------------------------------------------------------
// Choosing
// ---------------------------------------------------------------------------

export interface Seen {
  /** What is in the middle. */
  x: number;
  y: number;
  /** How much of Mercator's square is one pixel. */
  pixel: number;
  metresPerPixel: number;
  width: number;
  height: number;
}

/** A name and where it stands. */
export interface Spot {
  key: string;
  street: Street;
  x: number;
  y: number;
  /** Anticlockwise from level, so that it is never upside down. */
  turn: number;
}

/** How far a street may bend away from under its name, in pixels. */
const BEND = 3.5;
/** Pixels between two names of one street. */
const APART = 340;
/** Side of the squares the screen is reckoned in, in pixels. */
const CELL = 6;
/** So far past the edge a name may reach. */
const OVER = 160;
/** A name already up is kept over one of a street this many kinds greater. */
const KEPT = 1.5;

/**
 * Which names to show: where a street is straight for as long as its name, clear
 * of what is there already, the great roads first.
 */
export function chooseStreets(streets: Iterable<Street>, seen: Seen, taken: Taken, up: ReadonlySet<string>, most: number, widthOf: (street: Street) => number): Spot[] {
  const { pixel, metresPerPixel, width, height } = seen;
  const across = Math.ceil((width + 2 * OVER) / CELL);
  const down = Math.ceil((height + 2 * OVER) / CELL);
  const full = new Uint8Array(across * down);
  const cell = (x: number, y: number): number => {
    const [i, j] = [Math.floor((x + OVER) / CELL), Math.floor((y + OVER) / CELL)];
    return i < 0 || j < 0 || i >= across || j >= down ? -1 : j * across + i;
  };
  for (const [x, y, wide, high] of taken) {
    for (let v = y - high; v <= y + high + CELL; v += CELL) {
      for (let u = x - wide - 3; u <= x + wide + 3 + CELL; u += CELL) {
        const at = cell(Math.min(u, x + wide + 3), Math.min(v, y + high));
        if (at >= 0) full[at] = 1;
      }
    }
  }

  const spots: Array<Spot & { sx: number; sy: number; wide: number; weight: number }> = [];
  // Halves as the reader comes closer, so a place that was good stays one.
  const step = 96 * 2 ** Math.round(Math.log2(pixel));
  for (const s of streets) {
    if (metresPerPixel > KINDS[s.kind]![1]) continue;
    // Across the 180th meridian the short way.
    const shift = Math.round(seen.x - (s.box[0] + s.box[2]) / 2);
    const [left, right] = [(s.box[0] + shift - seen.x) / pixel, (s.box[2] + shift - seen.x) / pixel];
    const [top, bottom] = [(s.box[1] - seen.y) / pixel, (s.box[3] - seen.y) / pixel];
    if (left > width / 2 || right < -width / 2 || top > height / 2 || bottom < -height / 2) continue;
    const wide = widthOf(s);
    const half = ((wide + 6) / 2) * pixel;
    const length = s.along[s.along.length - 1]!;
    if (length < 2 * half) continue;
    const middle = length / 2;
    for (let k = 0; k * step <= middle - half; k++) {
      for (const at of k ? [middle + k * step, middle - k * step] : [middle]) {
        const [x, y] = pointAt(s, at);
        const [sx, sy] = [width / 2 + (x + shift - seen.x) / pixel, height / 2 + (y - seen.y) / pixel];
        if (sx < 0 || sy < 0 || sx > width || sy > height) continue;
        const turn = straight(s, at, half, BEND * pixel);
        if (turn === null) continue;
        const key = `${s.text}|${Math.round(x * 4e7)}|${Math.round(y * 4e7)}`;
        spots.push({ key, street: s, x, y, turn, sx, sy, wide, weight: s.kind - (up.has(key) ? KEPT : 0) + Math.min(0.9, k * 0.1) });
      }
    }
  }
  spots.sort((a, b) => a.weight - b.weight || b.street.along[b.street.along.length - 1]! - a.street.along[a.street.along.length - 1]!);

  const chosen: Spot[] = [];
  const named = new Map<string, Array<[number, number]>>();
  for (const spot of spots) {
    if (chosen.length === most) break;
    const { street: s, sx, sy, wide, turn } = spot;
    const others = named.get(s.text);
    if (others?.some(([x, y]) => Math.hypot(x - sx, y - sy) < APART)) continue;
    const [cos, sin] = [Math.cos(turn), -Math.sin(turn)];
    /** Every square under a band along the name. False as soon as `see` says so. */
    const under = (longer: number, higher: number, see: (at: number) => boolean): boolean => {
      for (let u = -wide / 2 - longer; ; u += CELL * 0.8) {
        const a = Math.min(u, wide / 2 + longer);
        for (let v = -higher; v <= higher; v += CELL * 0.8) {
          const at = cell(sx + a * cos - v * sin, sy + a * sin + v * cos);
          if (at >= 0 && !see(at)) return false;
        }
        if (a !== u) return true;
      }
    };
    // One already up needs less room to stay than a new one to come, or they would swap back and forth.
    const stays = up.has(spot.key);
    if (!under(stays ? -3 : 2, stays ? 2 : 6, (at) => !full[at])) continue;
    under(7, 10, (at) => ((full[at] = 1), true));
    if (others) others.push([sx, sy]);
    else named.set(s.text, [[sx, sy]]);
    chosen.push({ key: spot.key, street: s, x: spot.x, y: spot.y, turn });
  }
  return chosen;
}

/** The last point that is not past this far along. */
function before({ along }: Street, at: number): number {
  let [low, high] = [0, along.length - 2];
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (along[middle]! <= at) low = middle;
    else high = middle - 1;
  }
  return low;
}

function pointAt(s: Street, at: number): [number, number] {
  const i = before(s, at);
  const { points: p, along } = s;
  const share = Math.max(0, Math.min(1, (at - along[i]!) / (along[i + 1]! - along[i]! || 1)));
  return [p[2 * i]! + (p[2 * i + 2]! - p[2 * i]!) * share, p[2 * i + 1]! + (p[2 * i + 3]! - p[2 * i + 1]!) * share];
}

/** Which way a street runs for so far to each side of a place, or null if it bends too much for a name. */
function straight(s: Street, at: number, half: number, bend: number): number | null {
  const [ax, ay] = pointAt(s, at - half);
  const [bx, by] = pointAt(s, at + half);
  const [dx, dy] = [bx - ax, by - ay];
  const length = Math.hypot(dx, dy);
  if (length < half * 1.9) return null;
  const last = before(s, at + half);
  for (let i = before(s, at - half) + 1; i <= last; i++) {
    if (Math.abs((s.points[2 * i]! - ax) * dy - (s.points[2 * i + 1]! - ay) * dx) > bend * length) return null;
  }
  // South is down in Mercator's square, and up is positive in a turn.
  const turn = Math.atan2(-dy, dx);
  return turn > Math.PI / 2 ? turn - Math.PI : turn <= -Math.PI / 2 ? turn + Math.PI : turn;
}
