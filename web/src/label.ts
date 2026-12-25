/**
 * Names on the globe, drawn as pictures.
 *
 * Paper white with a soft shadow, so they read over desert and ice, and drawn
 * finer than the screen so they stay crisp between pixels.
 */

/** Times finer than the screen names are drawn. */
const FINER = 2;
/** Room round a name for its shadow, in CSS pixels. */
export const MARGIN = 5;
const HEIGHT = 15;
/** From a town's mark to its name, and how wide the mark is. */
const GAP = 5;
const MARK = 7;
/** The dot of a city in the news is up to this much wider to each side. */
const NEWS = 4;

export const COUNTRY_FONT = '500 12px Archivo, sans-serif';
export const TOWN_FONT = '500 11.5px Archivo, sans-serif';
export const CITY_FONT = '600 12px Archivo, sans-serif';
export const STREET_FONT = '500 11px Archivo, sans-serif';
export const MAIN_STREET_FONT = '600 11.5px Archivo, sans-serif';

/** Room already taken on screen: middle, half as wide, half as high. */
export type Taken = Array<[x: number, y: number, halfWide: number, halfHigh: number]>;

/** A city in the news has its dot there, which is not part of the name. */
export type Mark = 'town' | 'capital' | 'news';

export interface Label {
  text: string;
  font: string;
  /** How wide the words are, in CSS pixels. */
  width: number;
  /** A town has a mark where it stands, and its name to the right. */
  mark?: Mark;
  /** Has to be read over roofs and cars, not over fields and sea: more dark round it. */
  firm?: boolean;
}

/** From the left edge of the mark to that of the name. */
const indent = ({ mark }: Label): number => (mark ? MARK + GAP + (mark === 'news' ? NEWS : 0) : 0);
/** How wide the whole of it is, less the shadow. */
export const reach = (label: Label): number => label.width + indent(label);
/** From the left edge of the picture to the place itself. */
export const TOWN_AT = MARGIN + MARK / 2;

let measuring: CanvasRenderingContext2D | null = null;
export function widthOf(text: string, font: string): number {
  measuring ??= document.createElement('canvas').getContext('2d')!;
  measuring.font = font;
  return measuring.measureText(text).width;
}

/** The picture, and its size in CSS pixels. */
export function draw(label: Label, density: number, finer = FINER): { image: HTMLCanvasElement; width: number; height: number } {
  const image = document.createElement('canvas');
  const scale = density * finer;
  image.width = Math.ceil((reach(label) + MARGIN * 2) * scale);
  image.height = Math.ceil((HEIGHT + MARGIN * 2) * scale);
  const ctx = image.getContext('2d')!;
  ctx.scale(scale, scale);
  ctx.font = label.font;
  ctx.textBaseline = 'alphabetic';
  ctx.lineJoin = 'round';
  const at = [MARGIN + indent(label), MARGIN + 12] as const;
  // Shadows are measured in the canvas's own pixels, whatever its scale.
  const shadow = (on: boolean) => {
    ctx.shadowColor = on ? 'rgba(0, 0, 0, 0.9)' : 'transparent';
    ctx.shadowBlur = 3 * scale;
  };
  const ink = 'rgba(243, 239, 231, 0.96)';
  shadow(true);
  ctx.strokeStyle = label.firm ? 'rgba(0, 0, 0, 0.78)' : 'rgba(0, 0, 0, 0.5)';
  ctx.lineWidth = label.firm ? 3.4 : label.mark ? 2.2 : 1.6;
  ctx.strokeText(label.text, ...at);
  if (label.mark && label.mark !== 'news') {
    const [x, y] = [TOWN_AT, MARGIN + HEIGHT / 2];
    const dot = (radius: number, colour: string) => {
      ctx.fillStyle = colour;
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      ctx.fill();
    };
    dot(label.mark === 'capital' ? 3.5 : 2.6, 'rgba(0, 0, 0, 0.75)');
    shadow(false);
    if (label.mark === 'capital') {
      ctx.strokeStyle = ink;
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.arc(x, y, 2.9, 0, Math.PI * 2);
      ctx.stroke();
      dot(1.3, ink);
    } else dot(1.8, ink);
  }
  shadow(false);
  ctx.fillStyle = ink;
  ctx.fillText(label.text, ...at);
  return { image, width: image.width / scale, height: image.height / scale };
}
