import * as Cesium from 'cesium';
import type { Scene } from 'cesium';

/**
 * The air at the edge of the globe, for less.
 *
 * The engine works out the scattering of light at 65,000 points all round the
 * planet, and that was most of the work of a frame. This camera always looks
 * straight down, so the air is only ever seen as a ring round the edge. Here
 * the points are where that ring is, closer together across it than the
 * engine has them, and an eighth as many.
 */

/** Degrees from the point facing the camera. The edge lies nearer to it the closer the camera is. */
const FROM = 36;
const TO = 100;
const RINGS = 72;
const ROUND = 112;

/** Cesium has these but leaves them out of its published types. */
const { BufferUsage, VertexArray } = Cesium as unknown as {
  BufferUsage: { STATIC_DRAW: number };
  VertexArray: { fromGeometry(options: object): Mesh };
};

interface Mesh {
  destroy(): void;
}

/** A band of a ball of radius one. The engine turns its second axis towards the camera. */
function band(): { positions: Float32Array; indices: Uint16Array } {
  const positions = new Float32Array((RINGS + 1) * ROUND * 3);
  const indices = new Uint16Array(RINGS * ROUND * 6);
  let p = 0;
  let n = 0;
  for (let ring = 0; ring <= RINGS; ring++) {
    const down = ((FROM + ((TO - FROM) * ring) / RINGS) * Math.PI) / 180;
    for (let i = 0; i < ROUND; i++) {
      const round = (i / ROUND) * 2 * Math.PI;
      positions.set([Math.sin(down) * Math.cos(round), Math.cos(down), Math.sin(down) * Math.sin(round)], p);
      p += 3;
      if (ring === RINGS) continue;
      const a = ring * ROUND + i;
      const b = ring * ROUND + ((i + 1) % ROUND);
      // Anticlockwise from outside: the engine draws the far side, from within.
      indices.set([a, b, a + ROUND, b, b + ROUND, a + ROUND], n);
      n += 6;
    }
  }
  return { positions, indices };
}

/** Swaps the engine's mesh for the ring, once it has made its own. If a later engine has none, all stays as it was. */
export function lightenAir(scene: Scene): void {
  const command = (scene.skyAtmosphere as unknown as { _command?: { vertexArray?: Mesh } } | undefined)?._command;
  if (!command) return;
  const stop = scene.postRender.addEventListener(() => {
    if (!command.vertexArray) return;
    stop();
    const { positions, indices } = band();
    const geometry = new Cesium.Geometry({
      attributes: {
        position: new Cesium.GeometryAttribute({ componentDatatype: Cesium.ComponentDatatype.FLOAT, componentsPerAttribute: 3, values: positions }),
      } as unknown as Cesium.GeometryAttributes,
      indices,
      primitiveType: Cesium.PrimitiveType.TRIANGLES,
    });
    const mesh = VertexArray.fromGeometry({
      context: (scene as unknown as { context: object }).context,
      geometry,
      attributeLocations: { position: 0 },
      bufferUsage: BufferUsage.STATIC_DRAW,
    });
    command.vertexArray.destroy();
    command.vertexArray = mesh;
    scene.requestRender();
  });
}
