import { CELL, CELL_COLS, CELL_ROWS, CLOUD_LEVELS, levelOf, NORTH, sizeOf, STEP, type CellRow, type Detail } from '../../shared/weather';
import { Hdf5 } from './hdf5';

/**
 * Turns NOAA's grids of rain and cloud into the small pictures the globe draws.
 *
 * Nothing in here fetches or stores: given the bytes of a file it gives back
 * bytes, so scripts/labels-test.mjs can run it on a sample.
 */

export type Pictures = Record<Detail, Uint8Array>;

/** An airport's report: where it is, and what was falling. */
export interface Report {
  lon: number;
  lat: number;
  falls: 'rain' | 'snow' | null;
}

export interface Rain {
  pictures: Pictures;
  cells: CellRow[];
  /** How much of the grid no satellite reported. */
  missing: number;
}

/** Lets whoever is waiting be served. Reading a grid takes seconds, and answers must not. */
export const breathe = (): Promise<void> => new Promise((done) => setTimeout(done, 0));

/** Of NOAA's rain grid: 50 to a degree, from 70 north and 180 west. */
const FINE = 50;
/** How far off the map may have the rain an airport sees, in kilometres. */
const NEARBY_KM = 10;
/** Millimetres an hour, in the file's tenths, that count as rain on the map. */
const WET = 5;

export async function readRain(bytes: Uint8Array, reports: Report[]): Promise<Rain> {
  const file = new Hdf5(bytes);
  const rate = file.grid('RRQPE');
  const flags = file.grid('DQF');
  const [rows, cols] = rate.dims as [number, number];
  if (rows !== 6501 || cols !== 18000 || rate.type !== 'i2' || flags.type !== 'i1') throw new Error(`a rain grid of an unknown shape, ${rows} by ${cols}`);

  const { cols: wide, rows: high } = sizeOf('near');
  const sums = new Float32Array(wide * high);
  const block = FINE / 10;
  const { squares, blind } = await seenWell(flags);
  const [tall, across] = rate.chunk as [number, number];

  // Each airport is looked for only in the pieces its surroundings lie in.
  const airports = reports
    .filter((r) => r.lat < NORTH && r.lat > NORTH - high / 10)
    .map((r) => {
      const reach = Math.round((NEARBY_KM / 111) * FINE);
      return {
        ...r,
        row: Math.round((NORTH - r.lat) * FINE),
        col: Math.round((r.lon + 180) * FINE) % cols,
        up: reach,
        side: Math.min(30, Math.round(reach / Math.cos((r.lat * Math.PI) / 180))),
        most: 0,
      };
    });

  let missing = 0;
  for (const chunk of rate.chunks) {
    const [top, left] = chunk.at as [number, number];
    await breathe();
    const values = new Int16Array(await rate.read(chunk));
    const bottom = Math.min(tall, high * block - top);
    const right = Math.min(across, cols - left);
    for (let y = 0; y < bottom; y++) {
      const to = Math.floor((top + y) / block) * wide;
      const from = y * across;
      for (let x = 0; x < right; x++) {
        const v = values[from + x]!;
        if (v > 0) {
          const cell = to + (((left + x) / block) | 0);
          if (!blind[cell]) sums[cell]! += v;
        } else if (v < 0) missing++;
      }
    }
    for (const a of airports) {
      if (a.row + a.up < top || a.row - a.up >= top + tall || a.col + a.side < left || a.col - a.side >= left + across) continue;
      for (let y = Math.max(0, a.row - a.up - top); y <= Math.min(bottom - 1, a.row + a.up - top); y++) {
        for (let x = Math.max(0, a.col - a.side - left); x <= Math.min(right - 1, a.col + a.side - left); x++) {
          const v = values[y * across + x]!;
          if (v > a.most && !blind[Math.floor((top + y) / block) * wide + (((left + x) / block) | 0)]) a.most = v;
        }
      }
    }
  }

  await breathe();
  const near = new Uint8Array(wide * high);
  // The file counts in tenths, over a block of 25.
  const scale = 0.1 / (block * block);
  for (let i = 0; i < sums.length; i++) if (sums[i]! > 0) near[i] = levelOf(sums[i]! * scale);
  const small = sizeOf('far');
  const far = new Uint8Array(small.cols * small.rows);
  for (let y = 0; y < small.rows; y++) {
    for (let x = 0; x < small.cols; x++) {
      const i = y * 2 * wide + x * 2;
      const sum = sums[i]! + sums[i + 1]! + sums[i + wide]! + sums[i + wide + 1]!;
      if (sum > 0) far[y * small.cols + x] = levelOf((sum * scale) / 4);
    }
  }

  const cells = squares.map((seen, i): CellRow => [i, seen, 0, 0, 0, 0, 0, 0]);
  for (const a of airports) tally(cells, a, a.most >= WET);
  return { pictures: { near, far }, cells, missing: missing / (rows * cols) };
}

/** Counts an airport in its square: what fell there, and whether the map has it. */
export function tally(cells: CellRow[], { lon, lat, falls }: Report, shown: boolean): void {
  const cell = cells[Math.min(CELL_ROWS - 1, Math.floor((NORTH - lat) / CELL)) * CELL_COLS + (Math.floor((lon + 180) / CELL) % CELL_COLS)]!;
  const slot = falls === 'rain' ? 2 : falls === 'snow' ? 4 : 6;
  cell[slot]!++;
  if (shown === (falls !== null)) cell[slot + 1]!++;
}

/**
 * Where satellites see too little to tell.
 *
 * NOAA marks what is bad or was seen at too low an angle, which is most of the
 * world beyond 60 degrees. It gives a figure there all the same, and airports
 * say it is worth nothing: of the places with rain or snow it finds one in six,
 * and it wets a tenth of the dry ones. That rain is left out.
 *
 * `squares` is the share of each that was seen well, out of 100.
 */
async function seenWell(flags: ReturnType<Hdf5['grid']>): Promise<{ squares: number[]; blind: Uint8Array }> {
  const [, cols] = flags.dims as [number, number];
  const [tall, across] = flags.chunk as [number, number];
  const { cols: wide, rows: high } = sizeOf('near');
  const good = new Float64Array(CELL_COLS * CELL_ROWS);
  const all = new Float64Array(CELL_COLS * CELL_ROWS);
  const blind = new Uint8Array(wide * high).fill(1);
  // The middle one of the 25 that make a cell of the picture speaks for it.
  const every = FINE / 10;
  const first = (from: number): number => (((2 - from) % every) + every) % every;
  for (const chunk of flags.chunks) {
    const [top, left] = chunk.at as [number, number];
    await breathe();
    const values = new Int8Array(await flags.read(chunk));
    for (let y = first(top); y < tall; y += every) {
      const row = Math.floor((top + y) / every);
      if (row >= high) break;
      const square = Math.floor(row / (CELL * 10)) * CELL_COLS;
      for (let x = first(left); x < across && left + x < cols; x += every) {
        const col = ((left + x) / every) | 0;
        const at = square + ((col / (CELL * 10)) | 0);
        all[at]!++;
        if (values[y * across + x] !== 0) continue;
        good[at]!++;
        blind[row * wide + col] = 0;
      }
    }
  }
  return { squares: Array.from(good, (n, i) => (all[i] ? Math.round((n / all[i]!) * 100) : 0)), blind };
}

// ---------------------------------------------------------------------------

/*
 * NOAA's cloud mosaic is on a Mercator map 4999 pixels round. Where its pixels
 * lie is in the file as two more grids of sixty megabytes each, which these two
 * lines come to within a tenth of a pixel of.
 */
const cloudLat = (row: number): number => (Math.atan(Math.exp(1.883933708 - 0.001256793 * row)) * 360) / Math.PI - 90;
const CLOUD_WEST = -180.000386;
const CLOUD_STEP = 0.07200896;
/** Pixels this white are the edge of the disc, not cloud. */
const EDGE = 250;
/** How far a picture takes to fade in from where there is none, in cells. */
const FADE = 45;

export async function readClouds(bytes: Uint8Array): Promise<Pictures> {
  const { cold, wide, high } = await onOurGrid(await pixelsOf(new Hdf5(bytes)));
  await breathe();
  const near = await overGround(cold, wide, high, distanceToGap(cold, wide, high));
  const small = sizeOf('far');
  const far = new Uint8Array(small.cols * small.rows);
  for (let y = 0; y < small.rows; y++) {
    for (let x = 0; x < small.cols; x++) {
      const i = y * 2 * wide + x * 2;
      far[y * small.cols + x] = Math.round((near[i]! + near[i + 1]! + near[i + wide]! + near[i + wide + 1]!) / 4);
    }
  }
  return { near, far };
}

const NO_PIXEL = 255;
const [CLOUD_ROWS, CLOUD_COLS] = [3000, 4999];

/** The mosaic a byte a pixel, which is all the brightness it has. A server here has 128 MB, and fifteen million floats are half of that. */
async function pixelsOf(file: Hdf5): Promise<Uint8Array> {
  const data = file.grid('data');
  const flags = file.grid('dqf');
  const [, rows, cols] = data.dims as [number, number, number];
  if (rows !== CLOUD_ROWS || cols !== CLOUD_COLS || data.type !== 'f4' || flags.type !== 'i1') throw new Error(`a cloud mosaic of an unknown shape, ${rows} by ${cols}`);
  const pixels = new Uint8Array(rows * cols).fill(NO_PIXEL);
  for (const grid of [data, flags]) {
    const [, tall, across] = grid.chunk as [number, number, number];
    for (const chunk of grid.chunks) {
      const [, top, left] = chunk.at as [number, number, number];
      await breathe();
      const read = await grid.read(chunk);
      const values = grid === data ? new Float32Array(read) : new Int8Array(read);
      for (let y = 0; y < tall && top + y < rows; y++) {
        for (let x = 0; x < across && left + x < cols; x++) {
          const v = values[y * across + x]!;
          const at = (top + y) * cols + left + x;
          if (grid === flags) {
            if (v > 0) pixels[at] = NO_PIXEL;
          } else if (v >= 0 && v < EDGE) pixels[at] = Math.round(v);
        }
      }
    }
  }
  return pixels;
}

/** Fractions of the file's unit that `cold` counts in. */
export const FINER = 32;

/** The same on this app's grid, in units of 1/32. Under nought is where there is no picture. */
async function onOurGrid(pixels: Uint8Array): Promise<{ cold: Int16Array; wide: number; high: number }> {
  const { cols: wide, rows: high } = sizeOf('near');
  // For every cell, the pixels that lie over it and how much of each does.
  const over = (count: number, cells: number, from: (i: number) => number, to: (i: number) => number): Array<Array<[number, number]>> => {
    const parts = Array.from({ length: cells }, (): Array<[number, number]> => []);
    for (let i = 0; i < count; i++) {
      const [a, b] = [from(i), to(i)];
      for (let c = Math.max(0, Math.floor(a)); c < Math.min(cells, b); c++) parts[c]!.push([i, Math.min(b, c + 1) - Math.max(a, c)]);
    }
    return parts;
  };
  const perCell = 1 / STEP.near;
  const west = (c: number): number => (CLOUD_WEST + 180 + CLOUD_STEP * (c - 0.5)) * perCell;
  const down = over(CLOUD_ROWS, high, (r) => (NORTH - cloudLat(r - 0.5)) * perCell, (r) => (NORTH - cloudLat(r + 0.5)) * perCell);
  const along = over(CLOUD_COLS, wide, west, (c) => west(c + 1));

  const cold = new Int16Array(wide * high);
  for (let y = 0; y < high; y++) {
    if (y % 200 === 0) await breathe();
    const ys = down[y]!;
    for (let x = 0; x < wide; x++) {
      const xs = along[x]!;
      let sum = 0;
      let weight = 0;
      for (let j = 0; j < ys.length; j++) {
        const [row, tall] = ys[j]!;
        for (let i = 0; i < xs.length; i++) {
          const v = pixels[row * CLOUD_COLS + xs[i]![0]]!;
          if (v === NO_PIXEL) continue;
          const part = tall * xs[i]![1];
          sum += v * part;
          weight += part;
        }
      }
      cold[y * wide + x] = weight > 0.2 ? Math.round((sum / weight) * FINER) : -1;
    }
  }
  return { cold, wide, high };
}

/**
 * Tells cloud from cold ground.
 *
 * The satellites see how cold a thing is, and in January Siberia is as cold as
 * a cloud over Spain. Cloud is therefore what is colder than the clear parts
 * round about: the ground is taken from the warmest fifth of each square and
 * its neighbours, and only what stands out from that is drawn.
 *
 * `clear` is how far each cell is from where there is no picture, if there is
 * such a place.
 */
export async function overGround(cold: Int16Array, wide: number, high: number, clear: Uint8Array | null): Promise<Uint8Array> {
  const size = wide / CELL_COLS;
  const ground = new Float32Array(CELL_COLS * CELL_ROWS);
  const counts = new Uint32Array(256);
  for (let cell = 0; cell < ground.length; cell++) {
    counts.fill(0);
    let seen = 0;
    const [row, col] = [Math.floor(cell / CELL_COLS), cell % CELL_COLS];
    for (let y = row * size; y < (row + 1) * size; y += 2) {
      for (let x = col * size; x < (col + 1) * size; x += 2) {
        const v = cold[y * wide + x]!;
        if (v >= 0) {
          counts[(v / FINER) | 0]!++;
          seen++;
        }
      }
    }
    let [level, sum] = [0, 0];
    while (level < 255 && sum + counts[level]! < seen * 0.2) sum += counts[level++]!;
    ground[cell] = seen ? Math.min(172, Math.max(108, level)) : 140;
  }
  // The warmest of its neighbours helps where a storm fills a whole square.
  const smooth = ground.map((own, cell) => {
    const [row, col] = [Math.floor(cell / CELL_COLS), cell % CELL_COLS];
    let sum = own * 2;
    let weight = 2;
    let least = own;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (row + dy < 0 || row + dy >= CELL_ROWS) continue;
        const v = ground[(row + dy) * CELL_COLS + ((col + dx + CELL_COLS) % CELL_COLS)]!;
        sum += v;
        weight++;
        least = Math.min(least, v);
      }
    }
    return (sum / weight + least) / 2;
  });

  await breathe();
  const cloud = new Uint8Array(wide * high);
  for (let y = 0; y < high; y++) {
    if (y % 200 === 0) await breathe();
    const gy = Math.min(CELL_ROWS - 1, Math.max(0, (y + 0.5) / size - 0.5));
    const y0 = Math.floor(gy);
    const y1 = Math.min(CELL_ROWS - 1, y0 + 1);
    for (let x = 0; x < wide; x++) {
      const i = y * wide + x;
      if (cold[i]! < 0) continue;
      const v = cold[i]! / FINER;
      const gx = (x + 0.5) / size - 0.5;
      const x0 = Math.floor(gx);
      const [a, b] = [(x0 + CELL_COLS) % CELL_COLS, (x0 + 1) % CELL_COLS];
      const [fx, fy] = [gx - x0, gy - y0];
      const base =
        (smooth[y0 * CELL_COLS + a]! * (1 - fx) + smooth[y0 * CELL_COLS + b]! * fx) * (1 - fy) +
        (smooth[y1 * CELL_COLS + a]! * (1 - fx) + smooth[y1 * CELL_COLS + b]! * fx) * fy;
      const above = (v - base - 10) / (228 - base - 10);
      if (above > 0) cloud[i] = Math.round(Math.min(1, above) * (clear ? Math.min(1, clear[i]! / FADE) : 1) * CLOUD_LEVELS);
    }
  }
  return cloud;
}

/** Cells to the nearest part no satellite sees, up to FADE, counted along rows and columns. */
function distanceToGap(cold: Int16Array, wide: number, high: number): Uint8Array {
  const far = new Uint8Array(wide * high).fill(FADE);
  for (let i = 0; i < far.length; i++) if (cold[i]! < 0) far[i] = 0;
  const step = (i: number, from: number): void => {
    if (far[from]! + 1 < far[i]!) far[i] = far[from]! + 1;
  };
  for (let y = 0; y < high; y++) {
    const row = y * wide;
    for (let x = 1; x < wide; x++) step(row + x, row + x - 1);
    for (let x = wide - 2; x >= 0; x--) step(row + x, row + x + 1);
  }
  for (let i = wide; i < far.length; i++) step(i, i - wide);
  for (let i = far.length - wide - 1; i >= 0; i--) step(i, i + wide);
  return far;
}
