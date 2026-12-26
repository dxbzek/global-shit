declare module 'earcut' {
  /** Cuts a polygon, given as x and y in turn, into triangles of its points. */
  export default function earcut(points: ArrayLike<number>, holes?: ArrayLike<number> | null, dimensions?: number): number[];
}
