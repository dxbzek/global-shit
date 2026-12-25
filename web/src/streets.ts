import { Cartesian3, HorizontalOrigin, type PrimitiveCollection, type Scene } from 'cesium';
import { type Label, MAIN_STREET_FONT, STREET_FONT, type Taken, widthOf } from './label';
import { type Hung, type Mark, Marks } from './marks';
import type { Box } from './near';
import { chooseStreets, degrees, isMain, levelFor, mercator, readStreets, type Street, type TileName, tilesIn } from './street-map';

/**
 * The names of streets, close to the ground, each along its street.
 *
 * They come from OpenFreeMap, which gives OpenStreetMap's map of the whole world
 * away in squares, to anybody and without a key. The squares are asked for only
 * where the reader stops to look, and the browser keeps them.
 */

/** Where the squares of the newest map are. The address changes every week. */
const MAP = 'https://tiles.openfreemap.org/planet';
/** Squares kept, so that turning back the way you came needs nothing. */
const KEPT = 28;
/** Before a square that failed is asked for again. */
const AGAIN_MS = 8000;
/** While the view moves, names are chosen again this often. */
const PACE_MS = 160;

interface StreetMark extends Mark {
  turn: number;
}

export class Streets extends Marks<StreetMark> {
  private readonly tiles = new Map<TileName, Street[]>();
  private readonly asked = new Map<TileName, { at: number; stop: AbortController }>();
  private address: Promise<string> | null = null;
  private chosenAt = -Infinity;
  private readonly widths = new Map<string, number>();

  constructor(
    scene: Scene,
    into: PrimitiveCollection,
    private readonly o: {
      /** At most this many names at once. */
      most: number;
      mostPictures: number;
      onStreets: () => void;
    },
  ) {
    super(scene, into, o.mostPictures);
  }

  /** Asks for the streets of a view the reader has stopped at, or with null for none. */
  look(view: Box | null, metresPerPixel: number): void {
    const level = view && this.show ? levelFor(metresPerPixel) : null;
    const wanted = level === null ? [] : tilesIn(view!, level);
    // What is on its way for a view that is gone.
    for (const [tile, { stop }] of this.asked) {
      if (wanted.includes(tile)) continue;
      stop.abort();
      this.asked.delete(tile);
    }
    for (const tile of wanted) {
      const have = this.tiles.get(tile);
      if (have) {
        // Last in the map is last to be dropped.
        this.tiles.delete(tile);
        this.tiles.set(tile, have);
      } else this.ask(tile);
    }
    for (const tile of this.tiles.keys()) {
      if (this.tiles.size <= KEPT) break;
      if (!wanted.includes(tile)) this.tiles.delete(tile);
    }
  }

  private ask(tile: TileName): void {
    const last = this.asked.get(tile);
    if (last && performance.now() - last.at < AGAIN_MS) return;
    const stop = new AbortController();
    this.asked.set(tile, { at: performance.now(), stop });
    this.fetch(tile, stop.signal).then(
      (streets) => {
        if (stop.signal.aborted) return;
        this.asked.delete(tile);
        this.tiles.set(tile, streets);
        this.o.onStreets();
      },
      // The map is as it was without them. Asked again when next looked at.
      () => undefined,
    );
  }

  private async fetch(tile: TileName, signal: AbortSignal): Promise<Street[]> {
    // Asked again if it fails, or if the week's map has been replaced on a page left open.
    const forget = () => (this.address = null);
    this.address ??= addressOf(MAP);
    const address = await this.address.catch((err: unknown) => {
      forget();
      throw err;
    });
    const [z, x, y] = tile.split('/') as [string, string, string];
    const res = await fetch(address.replace('{z}', z).replace('{x}', x).replace('{y}', y), { signal });
    if (!res.ok) {
      forget();
      throw new Error(`HTTP ${res.status}`);
    }
    return readStreets(new Uint8Array(await res.arrayBuffer()), tile);
  }

  private readonly wide = (street: Street): number => {
    const font = isMain(street) ? MAIN_STREET_FONT : STREET_FONT;
    const key = `${font}|${street.text}`;
    const known = this.widths.get(key);
    if (known !== undefined) return known;
    const width = widthOf(street.text, font);
    this.widths.set(key, width);
    return width;
  };

  /**
   * Chooses which to name, after everything else has its place. `still` says that
   * the view has come to rest: until then they are chosen a few times a second.
   */
  place(middle: { lon: number; lat: number } | null, metresPerPixel: number, size: { width: number; height: number }, taken: Taken, still: boolean): void {
    const now = performance.now();
    if (!still && now - this.chosenAt < PACE_MS) return;
    this.chosenAt = now;
    for (const mark of this.up.values()) mark.wanted = false;
    if (!middle || !this.tiles.size || levelFor(metresPerPixel) === null) return;
    this.tidy();

    const [x, y] = mercator(middle.lon, middle.lat);
    const pixel = metresPerPixel / (AROUND * Math.cos((middle.lat * Math.PI) / 180));
    const spots = chooseStreets(this.near(levelFor(metresPerPixel)!), { x, y, pixel, metresPerPixel, ...size }, taken, new Set(this.up.keys()), this.o.most, this.wide);
    for (const { key, street, x: east, y: south, turn } of spots) {
      let mark = this.up.get(key);
      if (!mark) {
        const label: Label = { text: street.text, font: isMain(street) ? MAIN_STREET_FONT : STREET_FONT, width: this.wide(street), firm: true };
        const [lon, lat] = degrees(east, south);
        mark = { label, position: Cartesian3.fromDegrees(lon, lat), billboard: null, alpha: 0, wanted: true, turn };
        this.up.set(key, mark);
      } else if (Math.abs(mark.turn - turn) > 0.01) {
        // More of the street is under the name than there was, or less.
        mark.turn = turn;
        if (mark.billboard) mark.billboard.rotation = turn;
      }
      mark.wanted = true;
    }
  }

  /** The streets for this scale, and until all of those have come the ones there are. */
  private *near(level: number): Iterable<Street> {
    const waiting = this.asked.size > 0;
    for (const [tile, streets] of this.tiles) if (waiting || tile.startsWith(`${level}/`)) yield* streets;
  }

  protected hang({ turn }: StreetMark): Hung {
    return { horizontalOrigin: HorizontalOrigin.CENTER, rotation: turn };
  }

  /** At a slant they need it finer than the screen, but a phone's is fine enough already. */
  protected override finer(density: number): number {
    return Math.max(1.3, Math.min(2, 4 / density));
  }
}

/** Round the equator, in metres. */
const AROUND = 40_075_017;

async function addressOf(map: string): Promise<string> {
  const res = await fetch(map);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const { tiles } = (await res.json()) as { tiles?: string[] };
  if (!tiles?.[0]) throw new Error('the map says nowhere where its squares are');
  return tiles[0];
}
