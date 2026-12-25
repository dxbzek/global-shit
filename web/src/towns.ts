import { Cartesian2, Cartesian3, HorizontalOrigin, type PrimitiveCollection, type Scene, SceneTransforms } from 'cesium';
import { CITY_FONT, reach, type Taken, TOWN_AT, TOWN_FONT, widthOf } from './label';
import { type Hung, type Mark, Marks } from './marks';
import type { Box, PlaceRow } from './near';
import { placeKey } from '../../shared/live';

/**
 * Cities and towns, each with its mark on the very place it stands.
 *
 * The nearer the reader comes, the smaller a town has to be to be left out.
 * Where two names would touch, a city in the news keeps its place, then the
 * capital, then the larger.
 */

/** Above this height there are none. */
export const TOWNS_BELOW = 4.6e6;
const LARGE = 1000;
/** Pictures of names kept on the graphics card before it is cleared out. */
const MOST_PICTURES = 700;

/** How many thousand people a town needs to be named from this height, in metres. */
export function leastPeople(height: number): number {
  return height > TOWNS_BELOW ? Infinity : 520 * (height / 1e6) ** 1.75;
}

const within = ({ west, south, east, north }: Box, lon: number, lat: number): boolean =>
  lat >= south && lat <= north && (west <= east ? lon >= west && lon <= east : lon >= west || lon <= east);

interface TownMark extends Mark {
  /** What its name leads to: the city's news if it has any, or else its country. */
  id: { place: string } | { iso2: string } | undefined;
}

export class Towns extends Marks<TownMark> {
  constructor(
    scene: Scene,
    into: PrimitiveCollection,
    /** At most this many at once. */
    private readonly most: number,
  ) {
    super(scene, into, MOST_PICTURES);
  }

  /**
   * Chooses which to name. `lists` each have the most important first. A city in
   * `news` is named whatever its size, or its dot would say that something
   * happened without saying where.
   */
  place(view: Box | null, height: number, lists: PlaceRow[][], taken: Taken, news: ReadonlyMap<string, PlaceRow> = new Map()): void {
    for (const mark of this.up.values()) mark.wanted = false;
    if (!view || height > TOWNS_BELOW) return;
    this.tidy();

    const least = leastPeople(height);
    const rows = [...news.values()].filter((row) => within(view, row[1], row[2]));
    for (const list of lists) {
      for (const row of list) {
        // Capitals come first, then everyone in order of size.
        if (!row[5] && row[3] < least) break;
        if (within(view, row[1], row[2]) && !news.has(placeOf(row))) rows.push(row);
      }
    }
    // A name already up is kept over an equal, so it does not flicker.
    const weight = (row: PlaceRow) => (row[5] ? 1e6 : 0) + (news.has(placeOf(row)) ? 2e6 : 0) + row[3] * (this.up.has(keyOf(row, news.has(placeOf(row)))) ? 1.15 : 1);
    rows.sort((a, b) => weight(b) - weight(a));

    let shown = 0;
    for (const row of rows) {
      if (shown === this.most) break;
      const spot = placeOf(row);
      const inNews = news.has(spot);
      // Another picture, so another mark: one goes as the other comes.
      const key = keyOf(row, inNews);
      const mark = this.up.get(key) ?? make(row, inNews);
      const at = SceneTransforms.worldToWindowCoordinates(this.scene, mark.position, scratch);
      if (!at) continue;
      const half = reach(mark.label) / 2;
      const middle = at.x + half - 3;
      if (taken.some(([x, y, wide, high]) => Math.abs(x - middle) < wide + half + 4 && Math.abs(y - at.y) < high + 8)) continue;
      taken.push([middle, at.y, half, 8]);
      mark.wanted = true;
      mark.id = inNews ? { place: spot } : row[4] ? { iso2: row[4] } : undefined;
      if (mark.billboard) mark.billboard.id = mark.id;
      this.up.set(key, mark);
      shown += 1;
    }
  }

  protected hang({ id }: TownMark): Hung {
    // The mark stands on the place, not the picture's edge.
    return { horizontalOrigin: HorizontalOrigin.LEFT, pixelOffset: new Cartesian2(-TOWN_AT, 0), id };
  }
}

const scratch = new Cartesian2();
const keyOf = (row: PlaceRow, inNews: boolean): string => `${row[0]}|${row[1]}|${row[2]}|${inNews}`;
const placeOf = ([, lon, lat]: PlaceRow): string => placeKey({ lon, lat });

function make([text, lon, lat, thousands, , capital]: PlaceRow, inNews: boolean): TownMark {
  const font = capital || thousands >= LARGE ? CITY_FONT : TOWN_FONT;
  return {
    label: { text, font, width: widthOf(text, font), mark: inNews ? 'news' : capital ? 'capital' : 'town' },
    position: Cartesian3.fromDegrees(lon, lat),
    billboard: null,
    alpha: 0,
    wanted: false,
    id: undefined,
  };
}
