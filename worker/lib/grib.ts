/**
 * Reads one field out of a weather model's GRIB file.
 *
 * GRIB is what every weather service publishes its forecasts in, and has dozens
 * of ways to pack a grid. This knows the one NOAA uses for its global model:
 * groups of values, each with a least value and a number of bits of its own,
 * holding not the field but how it changes from one point to the next.
 *
 * https://www.nco.ncep.noaa.gov/pmb/docs/grib2/grib2_doc/
 */

/** Lets whoever is waiting be served. */
const breathe = (): Promise<void> => new Promise((done) => setTimeout(done, 0));

/** Numbers of any width, one after another. */
class Bits {
  private bit = 0;

  constructor(
    private readonly bytes: Uint8Array,
    private at: number,
  ) {}

  read(width: number): number {
    let value = 0;
    let left = width;
    while (left > 0) {
      const here = 8 - this.bit;
      const take = left < here ? left : here;
      value = value * (1 << take) + (((this.bytes[this.at] ?? 0) >> (here - take)) & ((1 << take) - 1));
      left -= take;
      this.bit += take;
      if (this.bit === 8) {
        this.bit = 0;
        this.at += 1;
      }
    }
    return value;
  }

  /** On to the next whole byte, where every list begins. */
  align(): void {
    if (!this.bit) return;
    this.bit = 0;
    this.at += 1;
  }

  get place(): number {
    return this.at;
  }
}

export interface Field {
  cols: number;
  rows: number;
  /** Row by row from the north pole, each from Greenwich eastwards. */
  values: Float32Array;
}

export async function readGrib(bytes: Uint8Array): Promise<Field> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const word = (at: number): string => String.fromCharCode(...bytes.subarray(at, at + 4));
  if (bytes.length < 200 || word(0) !== 'GRIB' || bytes[7] !== 2) throw new Error('not a GRIB file');
  const sections = new Map<number, number>();
  for (let at = 16; word(at) !== '7777'; at += view.getUint32(at)) {
    // A section is at least its own length and number, and cannot run past the end.
    if (at + 5 > bytes.length || view.getUint32(at) < 5 || at + view.getUint32(at) + 4 > bytes.length) throw new Error('a GRIB file that was cut off');
    sections.set(bytes[at + 4]!, at);
  }
  const [grid, how, mask, data] = [3, 5, 6, 7].map((n) => sections.get(n)) as [number, number, number, number];
  if ([grid, how, mask, data].includes(undefined as never)) throw new Error('a GRIB file without a field in it');
  /** Below nought is marked by the first bit, not by counting back. */
  const signed = (at: number, size: number): number => {
    let value = bytes[at]! & 0x7f;
    for (let i = 1; i < size; i++) value = value * 256 + bytes[at + i]!;
    return bytes[at]! & 0x80 ? -value : value;
  };

  const [cols, rows] = [view.getUint32(grid + 30), view.getUint32(grid + 34)];
  const evenly = view.getUint16(grid + 12) === 0 && signed(grid + 46, 4) === 90e6 && signed(grid + 50, 4) === 0 && bytes[grid + 71] === 0;
  if (!evenly) throw new Error('a forecast on a map of an unknown kind');
  const [kind, lost, order] = [view.getUint16(how + 9), bytes[how + 22], bytes[how + 47]!];
  const count = view.getUint32(how + 5);
  if (kind !== 3 || lost !== 0 || (order !== 1 && order !== 2) || bytes[mask + 5] !== 255 || count !== cols * rows) throw new Error('a forecast packed in an unknown way');

  const least = view.getFloat32(how + 11);
  const scale = 2 ** signed(how + 15, 2);
  const tens = 10 ** -signed(how + 17, 2);
  const groups = view.getUint32(how + 31);
  const [leastWidth, widthBits] = [bytes[how + 35]!, bytes[how + 36]!];
  const [leastLength, lengthStep, lastLength, lengthBits] = [view.getUint32(how + 37), bytes[how + 41]!, view.getUint32(how + 42), bytes[how + 46]!];
  const size = bytes[how + 48]!;

  let at = data + 5;
  const first = Array.from({ length: order }, (_, i) => signed(at + i * size, size));
  const drift = signed(at + order * size, size);
  at += (order + 1) * size;
  const list = (width: number): Float64Array => {
    const bits = new Bits(bytes, at);
    const values = Float64Array.from({ length: groups }, () => bits.read(width));
    bits.align();
    at = bits.place;
    return values;
  };
  const refs = list(bytes[how + 19]!);
  const widths = list(widthBits);
  const lengths = list(lengthBits);

  const values = new Float32Array(count);
  const bits = new Bits(bytes, at);
  let i = 0;
  // The field in steps, and the last two, which each next one is counted from.
  let [before, last] = [0, 0];
  for (let g = 0; g < groups; g++) {
    if (g % 8192 === 8191) await breathe();
    const width = leastWidth + widths[g]!;
    const length = g === groups - 1 ? lastLength : leastLength + lengths[g]! * lengthStep;
    const ref = refs[g]! + drift;
    if (i + length > count) break;
    for (let end = i + length; i < end; i++) {
      const change = ref + (width ? bits.read(width) : 0);
      const value = i < order ? first[i]! : order === 1 ? last + change : 2 * last - before + change;
      before = last;
      last = value;
      values[i] = (least + value * scale) * tens;
    }
  }
  if (i !== count) throw new Error('a forecast with part of the world missing');
  return { cols, rows, values };
}
