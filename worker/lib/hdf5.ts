/**
 * Reads grids out of an HDF5 file, which is what a netCDF-4 file is.
 *
 * Only what NOAA's rain and cloud files use: variables at the top of the file,
 * cut into chunks that are each compressed on their own. A chunk is unpacked
 * when it is asked for, so a grid of a hundred million numbers never has to be
 * in memory at once. Anything the format allows beyond that is refused by name
 * rather than guessed at.
 *
 * The layout is HDF5 File Format Specification 3.0:
 * https://support.hdfgroup.org/documentation/hdf5/latest/_f_m_t3.html
 */

export interface Chunk {
  /** Where in the grid it starts, one number for each dimension. */
  at: number[];
  offset: number;
  size: number;
}

export interface Grid {
  dims: number[];
  chunk: number[];
  /** As numpy would write it: i1, i2, f4 and so on, always little-endian. */
  type: string;
  chunks: Chunk[];
  /** The values of one chunk, row by row, as they lie in memory. */
  read(chunk: Chunk): Promise<ArrayBuffer>;
}

const DATASPACE = 0x01;
const LINK_INFO = 0x02;
const DATATYPE = 0x03;
const LINK = 0x06;
const LAYOUT = 0x08;
const FILTERS = 0x0b;
const CONTINUES = 0x10;
const SYMBOLS = 0x11;

const DEFLATE = 1;
const SHUFFLE = 2;
const FLETCHER32 = 3;

interface Message {
  type: number;
  at: number;
}

export class Hdf5 {
  private readonly view: DataView;
  private readonly root: number;

  constructor(private readonly bytes: Uint8Array) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (bytes.length < 96 || this.view.getUint32(0) !== 0x89484446) throw new Error('not an HDF5 file');
    const version = bytes[8]!;
    const [offsets, lengths] = version < 2 ? [bytes[13], bytes[14]] : [bytes[9], bytes[10]];
    if (offsets !== 8 || lengths !== 8) throw new Error('HDF5 with short addresses');
    // Version 0 and 1 give the way in as an entry in a table; its second field is the address.
    this.root = version < 2 ? this.address(24 + (version === 1 ? 4 : 0) + 32 + 8) : this.address(12 + 24);
  }

  /** Eight bytes, which in a file of a few megabytes always fit a number. */
  private address(at: number): number {
    return this.view.getUint32(at, true) + this.view.getUint32(at + 4, true) * 2 ** 32;
  }

  private is(at: number, signature: string): boolean {
    for (let i = 0; i < 4; i++) if (this.bytes[at + i] !== signature.charCodeAt(i)) return false;
    return true;
  }

  private text(at: number, length: number): string {
    return new TextDecoder().decode(this.bytes.subarray(at, at + length));
  }

  /** Every note an object carries about itself. */
  private messages(at: number): Message[] {
    const found: Message[] = [];
    const modern = this.is(at, 'OHDR');
    const flags = modern ? this.bytes[at + 5]! : 0;
    const read = (from: number, to: number): void => {
      let p = from;
      const head = modern ? (flags & 4 ? 6 : 4) : 8;
      while (p + head <= to) {
        const type = modern ? this.bytes[p]! : this.view.getUint16(p, true);
        const size = this.view.getUint16(p + (modern ? 1 : 2), true);
        const body = p + head;
        if (type === CONTINUES) {
          const next = this.address(body);
          const length = this.address(body + 8);
          // A modern continuation is signed at its start and has a checksum at its end.
          if (modern) read(next + 4, next + length - 4);
          else read(next, next + length);
        } else {
          found.push({ type, at: body });
        }
        p = body + size;
      }
    };
    if (modern) {
      let p = at + 6 + (flags & 0x20 ? 16 : 0) + (flags & 0x10 ? 4 : 0);
      const width = 1 << (flags & 3);
      const size = width === 1 ? this.bytes[p]! : width === 2 ? this.view.getUint16(p, true) : this.view.getUint32(p, true);
      p += width;
      read(p, p + size);
    } else {
      read(at + 16, at + 16 + this.view.getUint32(at + 8, true));
    }
    return found;
  }

  /** Where a variable of this name is described. */
  private find(name: string): number {
    const messages = this.messages(this.root);
    for (const { type, at } of messages) {
      if (type === LINK) {
        const flags = this.bytes[at + 1]!;
        let p = at + 2 + (flags & 8 ? 1 : 0) + (flags & 4 ? 8 : 0) + (flags & 16 ? 1 : 0);
        const width = 1 << (flags & 3);
        const length = width === 1 ? this.bytes[p]! : this.view.getUint16(p, true);
        p += width;
        if (this.text(p, length) === name) return this.address(p + length);
      } else if (type === SYMBOLS) {
        const heap = this.address(this.address(at + 8) + 24);
        const found = this.inTable(this.address(at), heap, name);
        if (found) return found;
      } else if (type === LINK_INFO && this.view.getInt32(at + 2 + (this.bytes[at + 1]! & 1 ? 8 : 0), true) !== -1) {
        throw new Error('HDF5 file lists its variables in a way this cannot read');
      }
    }
    throw new Error(`no ${name} in the file`);
  }

  private inTable(at: number, heap: number, name: string): number | null {
    if (this.is(at, 'TREE')) {
      const entries = this.view.getUint16(at + 6, true);
      for (let i = 0; i < entries; i++) {
        const found = this.inTable(this.address(at + 24 + 8 + i * 16), heap, name);
        if (found) return found;
      }
      return null;
    }
    const entries = this.view.getUint16(at + 6, true);
    for (let i = 0; i < entries; i++) {
      const entry = at + 8 + i * 40;
      const text = heap + this.address(entry);
      const end = this.bytes.indexOf(0, text);
      if (this.text(text, end - text) === name) return this.address(entry + 8);
    }
    return null;
  }

  grid(name: string): Grid {
    const messages = this.messages(this.find(name));
    const at = (type: number): number => {
      const message = messages.find((m) => m.type === type);
      if (!message) throw new Error(`${name} is not a grid`);
      return message.at;
    };

    const space = at(DATASPACE);
    const rank = this.bytes[space + 1]!;
    const first = space + (this.bytes[space] === 1 ? 8 : 4);
    const dims = Array.from({ length: rank }, (_, i) => this.address(first + i * 8));

    const kind = at(DATATYPE);
    const family = this.bytes[kind]! & 15;
    const bits = this.bytes[kind + 1]!;
    const width = this.view.getUint32(kind + 4, true);
    if (family > 1 || (width > 1 && bits & 1)) throw new Error(`${name} is stored in a way this cannot read`);
    const type = family === 1 ? `f${width}` : `${bits & 8 ? 'i' : 'u'}${width}`;

    const layout = at(LAYOUT);
    if (this.bytes[layout] !== 3 || this.bytes[layout + 1] !== 2) throw new Error(`${name} is not in chunks this can read`);
    const chunk = Array.from({ length: rank }, (_, i) => this.view.getUint32(layout + 11 + i * 4, true));
    const chunks: Chunk[] = [];
    this.leaves(this.address(layout + 3), rank, chunks);

    const filters = messages.some((m) => m.type === FILTERS) ? this.filters(at(FILTERS)) : [];
    const length = chunk.reduce((n, d) => n * d, width);
    return {
      dims,
      chunk,
      type,
      chunks,
      read: async ({ offset, size }) => {
        let data = this.bytes.subarray(offset, offset + size);
        // Undone in the opposite order to the one they were applied in.
        for (const filter of [...filters].reverse()) {
          if (filter === DEFLATE) data = await inflate(data);
          else if (filter === SHUFFLE) data = unshuffle(data, width);
          else if (filter === FLETCHER32) data = data.subarray(0, data.length - 4);
          else throw new Error(`${name} is packed with filter ${filter}`);
        }
        if (data.length !== length) throw new Error(`a piece of ${name} is ${data.length} bytes long, not ${length}`);
        return data.byteOffset === 0 && data.byteLength === data.buffer.byteLength
          ? (data.buffer as ArrayBuffer)
          : (data.slice().buffer as ArrayBuffer);
      },
    };
  }

  /** The tree of chunks. Those never written are not in it. */
  private leaves(at: number, rank: number, into: Chunk[]): void {
    if (at < 0 || at >= this.bytes.length) return;
    if (!this.is(at, 'TREE')) throw new Error('HDF5 chunk index of a kind this cannot read');
    const level = this.bytes[at + 5]!;
    const entries = this.view.getUint16(at + 6, true);
    const key = 8 + (rank + 1) * 8;
    for (let i = 0; i < entries; i++) {
      const p = at + 24 + i * (key + 8);
      const child = this.address(p + key);
      if (level > 0) this.leaves(child, rank, into);
      else {
        if (this.view.getUint32(p + 4, true)) throw new Error('HDF5 chunk that skips a filter');
        into.push({
          at: Array.from({ length: rank }, (_, d) => this.address(p + 8 + d * 8)),
          offset: child,
          size: this.view.getUint32(p, true),
        });
      }
    }
  }

  private filters(at: number): number[] {
    const [version, count] = [this.bytes[at], this.bytes[at + 1]!];
    let p = at + (version === 1 ? 8 : 2);
    return Array.from({ length: count }, () => {
      const id = this.view.getUint16(p, true);
      const named = version === 1 || id >= 256;
      const name = named ? this.view.getUint16(p + 2, true) : 0;
      p += named ? 4 : 2;
      const values = this.view.getUint16(p + 2, true);
      p += 4 + (version === 1 ? Math.ceil(name / 8) * 8 : name) + values * 4 + (version === 1 && values % 2 ? 4 : 0);
      return id;
    });
  }
}

/** Through the runtime's own zlib, which is many times faster than any written in JavaScript. */
const through = async (data: Uint8Array, stream: { readable: ReadableStream; writable: WritableStream }): Promise<Uint8Array> => {
  const writer = stream.writable.getWriter();
  // Failures come out of the reading side as well, where they are caught.
  void writer.write(data).then(() => writer.close()).catch(() => undefined);
  return new Uint8Array(await new Response(stream.readable).arrayBuffer());
};

export const inflate = (data: Uint8Array): Promise<Uint8Array> => through(data, new DecompressionStream('deflate'));
export const deflate = (data: Uint8Array): Promise<Uint8Array> => through(data, new CompressionStream('deflate'));

/** Puts back together numbers whose first bytes were stored first, then their second bytes. */
function unshuffle(data: Uint8Array, width: number): Uint8Array {
  if (width === 1) return data;
  const count = Math.floor(data.length / width);
  const out = new Uint8Array(data.length);
  for (let b = 0; b < width; b++) {
    const plane = b * count;
    for (let i = 0, to = b; i < count; i++, to += width) out[to] = data[plane + i]!;
  }
  return out;
}
