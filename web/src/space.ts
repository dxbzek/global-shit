import * as Cesium from 'cesium';
import { BoundingSphere, Cartesian3, ComponentDatatype, PrimitiveType, TextureMagnificationFilter, TextureMinificationFilter } from 'cesium';
import type { Camera, Scene } from 'cesium';
import { EACH, readStars, siderealAngle } from './stars';

/**
 * What is behind the globe: air glowing past its edge where the sun lights it,
 * the sun when it is in view, the Milky Way, and every star that can be seen
 * with the naked eye.
 *
 * All of it is where it really is. The sky turns once in a sidereal day, so
 * which stars stand behind a country depends on the time, as the night does.
 * Files from scripts/build-sky.py.
 */

/** Cesium exports these but leaves them out of its published types. */
const { Buffer, BufferUsage, DrawCommand, Pass, PixelFormat, RenderState, Sampler, ShaderProgram, Texture, TextureWrap, VertexArray } = Cesium as unknown as {
  Buffer: { createVertexBuffer(options: object): object };
  BufferUsage: { STATIC_DRAW: number };
  DrawCommand: new (options: object) => object;
  Pass: { OPAQUE: number };
  PixelFormat: { LUMINANCE: number };
  RenderState: { fromCache(options: object): object };
  Sampler: new (options: object) => object;
  ShaderProgram: { fromCache(options: object): Destroyable };
  Texture: new (options: object) => Destroyable;
  TextureWrap: { REPEAT: number; CLAMP_TO_EDGE: number };
  VertexArray: new (options: object) => Destroyable;
};
const { BlendingState } = Cesium;

interface Destroyable {
  isDestroyed(): boolean;
  destroy(): void;
}
interface FrameState {
  context: object;
  commandList: object[];
  passes: { render: boolean };
  camera: Camera;
}

const RADIUS = 6_378_137;
/**
 * How far past the edge of the Earth a line of sight goes by, in Earth radii,
 * and the ground it passes over. Below nothing it hits the ground.
 */
const PAST = `
vec4 past(vec3 dir) {
  // Squeezed so that the Earth is a perfect ball.
  vec3 squeeze = vec3(1.0, 1.0, 1.0033641) / ${RADIUS.toFixed(1)};
  vec3 from = czm_viewerPositionWC * squeeze;
  vec3 along = dir * squeeze;
  vec3 near = from - along * (dot(from, along) / dot(along, along));
  float away = length(near);
  return vec4(near / away, away - 1.0);
}`;

const BACKDROP_VS = `
in vec2 corner;
uniform float away;
out vec3 v_dir;
void main() {
  // A sheet through the middle of the Earth, so that the globe stands before it.
  vec3 at = vec3(corner / vec2(czm_projection[0][0], czm_projection[1][1]), -1.0);
  v_dir = czm_inverseViewRotation * at;
  gl_Position = czm_projection * vec4(at * away, 1.0);
}`;

const BACKDROP_FS = `
in vec3 v_dir;
uniform vec3 sun;
uniform float turned;
uniform sampler2D milkyWay;
uniform float milkyShown;
${PAST}
void main() {
  vec3 dir = normalize(v_dir);
  vec4 edge = past(dir);
  // Behind the globe, which the card would only find out after all of this.
  if (edge.w < -0.02) discard;
  float up = max(edge.w, 0.0);

  // Brightest close to the ground, and only where there is sunlight to scatter.
  float day = smoothstep(-0.32, 0.5, dot(edge.xyz, sun));
  float low = exp(-up * 70.0);
  vec3 colour = mix(vec3(0.20, 0.42, 0.95), vec3(0.55, 0.77, 1.0), low)
    * (0.40 * low + 0.17 * exp(-up * 17.0) + 0.06 * exp(-up * 5.0)) * mix(0.16, 1.0, day);

  // Through the air nothing faint is seen.
  float clear = smoothstep(0.0, 0.22, up);
  vec2 sky = vec2(0.5 - (atan(dir.y, dir.x) + turned) / czm_twoPi, asin(clamp(dir.z, -1.0, 1.0)) / czm_pi + 0.5);
  float band = max(0.0, textureLod(milkyWay, sky, 0.0).r - 0.085);
  colour += mix(vec3(0.62, 0.72, 1.0), vec3(1.0, 0.90, 0.78), smoothstep(0.12, 0.6, band)) * pow(band, 1.2) * 0.46 * clear * milkyShown;

  float off = acos(clamp(dot(dir, sun), -1.0, 1.0));
  colour += vec3(1.0, 0.95, 0.86) * (1.0 - smoothstep(0.0046, 0.0066, off)) + vec3(1.0, 0.86, 0.66) * (0.42 * exp(-off * 42.0) + 0.10 * exp(-off * 9.0));

  // A grain finer than one step of the screen, or so dark a slope shows in bands.
  float grain = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
  colour = clamp(colour + grain / 255.0, 0.0, 1.0);
  out_FragColor = vec4(colour, max(colour.r, max(colour.g, colour.b)));
}`;

const STARS_VS = `
in vec4 star;
uniform float away;
uniform float turned;
out vec4 v_colour;
${PAST}
void main() {
  float lon = star.x - turned;
  vec3 dir = vec3(cos(star.y) * vec2(cos(lon), sin(lon)), sin(star.y));
  vec3 seen = czm_viewRotation * dir;
  float light = clamp(pow(10.0, -0.125 * (star.z - 2.2)), 0.0, 1.0) * smoothstep(0.004, 0.12, past(dir).w);
  if (seen.z > -0.05 || light < 0.02) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 1.0;
    v_colour = vec4(0.0);
    return;
  }
  gl_Position = czm_projection * vec4(seen * (away / -seen.z), 1.0);
  gl_PointSize = (2.0 + 2.6 * pow(clamp((5.0 - star.z) / 6.0, 0.0, 1.0), 1.2)) * czm_pixelRatio;
  // From the blue of Rigel to the orange of Betelgeuse, no stronger than the eye has it.
  vec3 tint = star.w < 0.4 ? mix(vec3(0.72, 0.82, 1.0), vec3(1.0), clamp((star.w + 0.3) / 0.7, 0.0, 1.0))
                           : mix(vec3(1.0), vec3(1.0, 0.80, 0.60), clamp((star.w - 0.4) / 1.3, 0.0, 1.0));
  v_colour = vec4(tint, 1.0) * light;
}`;

const STARS_FS = `
in vec4 v_colour;
void main() {
  float off = length(gl_PointCoord - 0.5) * 2.0;
  out_FragColor = v_colour * (1.0 - smoothstep(0.4, 1.0, off));
}`;

export class Space {
  private sun = new Cartesian3(1, 0, 0);
  private turned = 0;
  private away = RADIUS * 4;
  private stars: Float32Array | null = null;
  private milkyWay: Destroyable | null = null;
  private backdrop: object | null = null;
  private field: object | null = null;
  private readonly made: Destroyable[] = [];
  private destroyed = false;

  constructor(
    private readonly scene: Scene,
    private readonly options: { at: (file: string) => string; render: () => void },
  ) {
    void this.load();
  }

  /** Puts the sun and the stars where they are at a time. */
  setTime(date: Date, sun: Cartesian3): void {
    this.sun = sun;
    this.turned = siderealAngle(date);
  }

  /** Both come in when they are there: until then it is only dark. */
  private async load(): Promise<void> {
    const { at, render } = this.options;
    const stars = fetch(at('stars.bin')).then(async (res) => {
      if (!res.ok || this.destroyed) return;
      this.stars = readStars(await res.arrayBuffer());
      render();
    });
    const band = (async () => {
      const image = new Image();
      image.src = at('milky-way.webp');
      await image.decode();
      if (this.destroyed) return;
      this.milkyWay = this.picture({ source: image });
      render();
    })();
    await Promise.allSettled([stars, band]);
  }

  private picture(source: object): Destroyable {
    const texture = new Texture({
      context: (this.scene as unknown as { context: object }).context,
      pixelFormat: PixelFormat.LUMINANCE,
      sampler: new Sampler({
        wrapS: TextureWrap.REPEAT,
        wrapT: TextureWrap.CLAMP_TO_EDGE,
        minificationFilter: TextureMinificationFilter.LINEAR,
        magnificationFilter: TextureMagnificationFilter.LINEAR,
      }),
      ...source,
    });
    this.made.push(texture);
    return texture;
  }

  private command(context: object, name: string, numbers: Float32Array, each: number, vertex: string, fragment: string, primitiveType: number, uniforms: Record<string, () => unknown>): object {
    const program = ShaderProgram.fromCache({ context, attributeLocations: { [name]: 0 }, vertexShaderSource: vertex, fragmentShaderSource: fragment });
    const vertices = new VertexArray({
      context,
      attributes: [{
        index: 0,
        vertexBuffer: Buffer.createVertexBuffer({ context, typedArray: numbers, usage: BufferUsage.STATIC_DRAW }),
        componentsPerAttribute: each,
        componentDatatype: ComponentDatatype.FLOAT,
      }],
    });
    this.made.push(program, vertices);
    return new DrawCommand({
      owner: this,
      shaderProgram: program,
      vertexArray: vertices,
      primitiveType,
      count: numbers.length / each,
      // With the globe, or it could be drawn over it.
      boundingVolume: new BoundingSphere(Cartesian3.ZERO, RADIUS),
      cull: false,
      pass: Pass.OPAQUE,
      renderState: RenderState.fromCache({ depthTest: { enabled: true }, depthMask: false, blending: BlendingState.PRE_MULTIPLIED_ALPHA_BLEND }),
      uniformMap: { away: () => this.away, turned: () => this.turned, ...uniforms },
    });
  }

  /** Whether any of it shows past the edge of the globe. */
  private inView(camera: Camera): boolean {
    const { fovy = Math.PI / 3, aspectRatio = 1 } = camera.frustum as { fovy?: number; aspectRatio?: number };
    const corner = Math.atan(Math.tan(fovy / 2) * Math.hypot(1, aspectRatio));
    const lean = Math.PI - Cartesian3.angleBetween(camera.directionWC, camera.positionWC);
    return corner + lean > Math.asin(Math.min(1, (RADIUS * 0.9966) / this.away));
  }

  /** Called by the engine for every frame. */
  update(frame: FrameState): void {
    if (!frame.passes.render) return;
    this.away = Cartesian3.magnitude(frame.camera.positionWC);
    if (!this.inView(frame.camera)) return;
    if (!this.backdrop) {
      const dark = this.picture({ source: { width: 1, height: 1, arrayBufferView: new Uint8Array([0]) } });
      this.backdrop = this.command(frame.context, 'corner', new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), 2, BACKDROP_VS, BACKDROP_FS, PrimitiveType.TRIANGLE_STRIP, {
        sun: () => this.sun,
        milkyWay: () => this.milkyWay ?? dark,
        milkyShown: () => (this.milkyWay ? 1 : 0),
      });
    }
    frame.commandList.push(this.backdrop);
    if (this.stars && !this.field) {
      this.field = this.command(frame.context, 'star', this.stars, EACH, STARS_VS, STARS_FS, PrimitiveType.POINTS, {});
      this.stars = null;
    }
    if (this.field) frame.commandList.push(this.field);
  }

  isDestroyed(): boolean {
    return this.destroyed;
  }

  destroy(): void {
    for (const thing of this.made) if (!thing.isDestroyed()) thing.destroy();
    this.made.length = 0;
    this.backdrop = this.field = this.milkyWay = null;
    this.destroyed = true;
  }
}
