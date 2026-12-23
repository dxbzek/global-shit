/**
 * What is only worth having close to the ground: borders to within a dozen
 * metres, and small towns. The world is cut into squares, and those in view are
 * fetched as the reader comes down to them.
 */

/** As written by scripts/build-borders.mjs. */
export type PlaceRow = [name: string, lon: number, lat: number, thousands: number, iso2: string, capital?: 1];

export interface Square {
  name: string;
  precision: number;
  /** Between whom, 1 if they disagree about it, and a run of steps from nought. */
  lines: Array<[owners: [string, string], disputed: 0 | 1, steps: number[]]>;
  /** The most important first. */
  places: PlaceRow[];
}

/** In degrees. West is greater than east across the 180th meridian. */
export interface Box {
  west: number;
  south: number;
  east: number;
  north: number;
}

/** Degrees to a side. */
const SIDE = 10;
/** Squares kept, so that turning back the way you came needs nothing. */
const KEPT = 14;
/** Before a square that failed is asked for again. */
const AGAIN_MS = 8000;

const edge = (v: number): number => Math.floor(v / SIDE) * SIDE;

/** The squares a view touches. */
export function squaresIn({ west, south, east, north }: Box): string[] {
  const names: string[] = [];
  const end = east < west ? east + 360 : east;
  for (let lon = edge(west); lon <= end; lon += SIDE) {
    for (let lat = Math.max(-90, edge(south)); lat <= Math.min(89, north); lat += SIDE) names.push(`${((lon + 540) % 360) - 180}_${lat}`);
  }
  return names;
}

export class Near {
  private index: Set<string> | null = null;
  private readonly squares = new Map<string, Square>();
  private readonly asked = new Map<string, number>();
  private wanted: string[] = [];

  constructor(
    private readonly at: (file: string) => string,
    private readonly o: { onSquare: (square: Square) => void; onDrop: (name: string) => void },
  ) {}

  private async fetch<T>(file: string): Promise<T> {
    const res = await fetch(this.at(`near/${file}.json`));
    if (!res.ok) throw new Error(`near/${file}: HTTP ${res.status}`);
    return (await res.json()) as T;
  }

  /** Every city in the world of any size, the most important first. */
  cities(): Promise<PlaceRow[]> {
    return this.fetch('cities');
  }

  /** Whether everything there is for this view has arrived. */
  get complete(): boolean {
    return this.index !== null && this.wanted.every((name) => this.squares.has(name));
  }

  inView(): Square[] {
    return this.wanted.flatMap((name) => this.squares.get(name) ?? []);
  }

  look(view: Box): void {
    const all = squaresIn(view);
    if (!this.index) {
      this.ask('index', async () => {
        this.index = new Set(await this.fetch<string[]>('index'));
        this.look(view);
      });
      return;
    }
    this.wanted = all.filter((name) => this.index!.has(name));
    for (const name of this.wanted) {
      const have = this.squares.get(name);
      if (have) {
        // Last in the map is last to be dropped.
        this.squares.delete(name);
        this.squares.set(name, have);
      } else {
        this.ask(name, async () => {
          const square = { ...(await this.fetch<Omit<Square, 'name'>>(name)), name };
          this.squares.set(name, square);
          this.o.onSquare(square);
          this.tidy();
        });
      }
    }
  }

  private ask(name: string, get: () => Promise<void>): void {
    const last = this.asked.get(name);
    if (last !== undefined && performance.now() - last < AGAIN_MS) return;
    this.asked.set(name, performance.now());
    get().then(
      () => this.asked.delete(name),
      // The coarser lines are still there. Asked again when next looked at.
      () => undefined,
    );
  }

  private tidy(): void {
    for (const name of this.squares.keys()) {
      if (this.squares.size <= KEPT) return;
      if (this.wanted.includes(name)) continue;
      this.squares.delete(name);
      this.o.onDrop(name);
    }
  }
}
