import { CELL_COLS, CELL_ROWS, levelOf, NORTH, sizeOf, SOUTH, STEP, type CellRow } from '../../shared/weather';
import type { Field } from './grib';
import { breathe, FINER, overGround, tally, type Report } from './sky';

/**
 * Turns the fields of NOAA's weather model into pictures like those made of what
 * satellites saw, so that the globe draws both alike and one follows the other.
 *
 * Like sky.ts it is given bytes and gives back bytes. The model has a value for
 * every quarter of a degree, so there is only a `far` picture of it: a `near` one
 * would look sharper than the forecast is.
 */

/** The model counts rain in kilograms on a square metre each second, which are millimetres. */
const PER_HOUR = 3600;
/** Millimetres an hour from which rain can be told on the map. */
const SEEN = 0.15;

/** Reads a field at a place, between the four points around it. */
function reader({ cols, rows, values }: Field): (lon: number, lat: number) => number {
  const per = cols / 360;
  return (lon, lat) => {
    const y = Math.min(rows - 1.001, Math.max(0, (90 - lat) * per));
    const x = (((lon % 360) + 360) % 360) * per;
    const [row, col] = [Math.floor(y), Math.floor(x)];
    const [down, along] = [y - row, x - col];
    const [a, b] = [col % cols, (col + 1) % cols];
    const line = (r: number): number => values[r * cols + a]! * (1 - along) + values[r * cols + b]! * along;
    return line(row) * (1 - down) + line(row + 1) * down;
  };
}

async function onOurMap<T extends Uint8Array | Int16Array>(field: Field, into: T, as: (value: number) => number): Promise<T> {
  const { cols, rows } = sizeOf('far');
  const read = reader(field);
  for (let y = 0; y < rows; y++) {
    if (y % 100 === 0) await breathe();
    const lat = NORTH - (y + 0.5) * STEP.far;
    for (let x = 0; x < cols; x++) into[y * cols + x] = as(read((x + 0.5) * STEP.far - 180, lat));
  }
  return into;
}

const blank = (): number => sizeOf('far').cols * sizeOf('far').rows;

export const rainAhead = (field: Field): Promise<Uint8Array> =>
  onOurMap(field, new Uint8Array(blank()), (rate) => levelOf(rate * PER_HOUR));

/**
 * The model says how cold a satellite would find each place. What follows is how
 * satellites write that down, from 0 for hot ground to 255 for the highest
 * cloud, and what the mosaic of the real ones was found to have on top of it.
 * Set side by side at four times, the two then agree on how much of the world
 * is under how much cloud.
 */
export function whiteness(kelvin: number): number {
  const count = kelvin >= 242 ? 660 - 2 * kelvin : 418 - kelvin;
  return Math.max(0, Math.min(255, count + 17 * Math.max(0, Math.min(1, (count - 103) / 25))));
}

export async function cloudsAhead(field: Field): Promise<Uint8Array> {
  const { cols, rows } = sizeOf('far');
  const cold = await onOurMap(field, new Int16Array(blank()), (kelvin) => Math.round(whiteness(kelvin) * FINER));
  return overGround(cold, cols, rows, null);
}

/** What airports say of a forecast once its time has come, by square. Only of the squares that have any. */
export function checkRain(field: Field, reports: Report[]): CellRow[] {
  const read = reader(field);
  const cells = Array.from({ length: CELL_COLS * CELL_ROWS }, (_, i): CellRow => [i, 100, 0, 0, 0, 0, 0, 0]);
  for (const report of reports) {
    if (report.lat < NORTH && report.lat > SOUTH) tally(cells, report, read(report.lon, report.lat) * PER_HOUR >= SEEN);
  }
  return cells.filter((c) => c[2] + c[4] + c[6] > 0);
}

/** Several checks as one. */
export function pool(checks: CellRow[][]): CellRow[] {
  const all = new Map<number, CellRow>();
  for (const row of checks.flat()) {
    const sum = all.get(row[0]);
    if (!sum) all.set(row[0], [...row]);
    else for (let i = 2; i < 8; i++) sum[i]! += row[i]!;
  }
  return [...all.values()].sort((a, b) => a[0] - b[0]);
}
