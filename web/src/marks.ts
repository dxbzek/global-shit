import { type Billboard, BillboardCollection, type Cartesian3, Color, PrimitiveCollection, type Scene } from 'cesium';
import { draw, type Label } from './label';

/** A name on the ground, on its way in or out or standing there. */
export interface Mark {
  label: Label;
  position: Cartesian3;
  billboard: Billboard | null;
  alpha: number;
  wanted: boolean;
}

/** How a name is hung on its place: which side of it, at what slant, what it leads to. */
export type Hung = Partial<Billboard.ConstructorOptions>;

/** Seconds a name takes to come or go. */
const FADE = 0.22;
/** New pictures made in one frame. The rest wait for the next, so that no frame is late. */
const AT_ONCE = 14;

/**
 * Names that come and go as the view changes: towns, and streets.
 *
 * Which there are to be is for each kind to say, by setting `wanted` on those in
 * `up`. How a name is hung on its place is in `hang`.
 */
export abstract class Marks<M extends Mark> {
  private readonly holder = new PrimitiveCollection();
  private marks: BillboardCollection;
  protected readonly up = new Map<string, M>();
  private readonly pictures = new Set<string>();
  private density = 1;

  constructor(
    protected readonly scene: Scene,
    into: PrimitiveCollection,
    /** Pictures of names kept on the graphics card before it is cleared out. */
    private readonly mostPictures: number,
  ) {
    into.add(this.holder);
    this.marks = this.holder.add(new BillboardCollection({ scene }));
  }

  protected abstract hang(mark: M): Hung;
  /** How many times finer than the screen to draw. Left out, as `draw` does. */
  protected finer?(density: number): number;

  /** Drawn again from nothing, as when the screen's sharpness changes. */
  clear(): void {
    this.up.clear();
    this.empty();
  }

  private empty(): void {
    this.pictures.clear();
    this.holder.removeAll();
    this.marks = this.holder.add(new BillboardCollection({ scene: this.scene }));
  }

  /** Lets go of the pictures of names long gone, once there are many. Those up stay up. */
  protected tidy(): void {
    if (this.pictures.size <= this.mostPictures) return;
    this.empty();
    for (const mark of this.up.values()) if (mark.billboard) this.put(mark);
  }

  /** Brings names in and out gently. Returns whether any is still on its way. */
  fade(dt: number, density: number): boolean {
    this.density = density;
    let moved = false;
    let made = 0;
    for (const [key, mark] of this.up) {
      const to = mark.wanted ? 1 : 0;
      if (mark.alpha === to && mark.billboard) continue;
      moved = true;
      if (to && !mark.billboard && made++ >= AT_ONCE) continue;
      mark.alpha = to ? Math.min(1, mark.alpha + dt / FADE) : Math.max(0, mark.alpha - dt / FADE);
      if (!mark.alpha) {
        if (mark.billboard) this.marks.remove(mark.billboard);
        this.up.delete(key);
      } else if (mark.billboard) mark.billboard.color = Color.WHITE.withAlpha(mark.alpha);
      else this.put(mark);
    }
    return moved;
  }

  private put(mark: M): void {
    const { label } = mark;
    const { image, width, height } = draw(label, this.density, this.finer?.(this.density));
    const billboard = this.marks.add({ ...this.hang(mark), position: mark.position, width, height, color: Color.WHITE.withAlpha(mark.alpha) });
    const name = `${label.mark ?? 'plain'}-${label.font}-${label.text}-${this.density}`;
    billboard.setImage(name, image);
    this.pictures.add(name);
    mark.billboard = billboard;
  }

  /** What is named now, for the checks. */
  get named(): string[] {
    return [...this.up.values()].filter((m) => m.wanted).map((m) => m.label.text);
  }

  set show(on: boolean) {
    this.holder.show = on;
  }
  get show(): boolean {
    return this.holder.show;
  }
}
