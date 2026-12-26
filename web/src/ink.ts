import * as Cesium from 'cesium';
import { BlendingState, BoundingSphere, Cartesian3, Color, ComponentDatatype, IndexDatatype, Matrix4, PrimitiveType, TextureMagnificationFilter, TextureMinificationFilter } from 'cesium';
import type { FillShape, LineShape, Part } from './shapes';

/**
 * Colours and lines on the globe, drawn by the graphics card from the lists in
 * shapes.ts and nothing else.
 *
 * The engine keeps every line as an object with a corner of its own for each
 * side of each point. Here a point is there once, sixteen bytes of it, and the
 * card makes the corners as it draws. What colour a country has is a dot in a
 * tiny picture, so a change of status is a few bytes too.
 */

interface FrameState {
  context: object;
  commandList: object[];
  passes: { render: boolean };
  camera: { viewMatrix: Matrix4 };
}
interface Destroyable {
  isDestroyed(): boolean;
  destroy(): void;
}
/** Cesium exports these but leaves them out of its published types. */
const { Buffer, BufferUsage, DrawCommand, Pass, PixelFormat, RenderState, Sampler, ShaderProgram, Texture, VertexArray, _shadersPolylineCommon } = Cesium as unknown as {
  Buffer: { createVertexBuffer(options: object): object; createIndexBuffer(options: object): object };
  BufferUsage: { STATIC_DRAW: number };
  DrawCommand: new (options: object) => object;
  Pass: { OPAQUE: number };
  PixelFormat: { RGBA: number };
  RenderState: { fromCache(options: object): object };
  Sampler: new (options: object) => object;
  ShaderProgram: { fromCache(options: object): Destroyable };
  Texture: new (options: object) => Destroyable & { copyFrom(options: object): void };
  VertexArray: new (options: object) => Destroyable;
  _shadersPolylineCommon: string;
};

/**
 * At a sharp corner the engine stretches a line to four times its width to
 * bring it to a point. A ragged coast is all sharp corners, and grew spikes.
 */
const LINES_GLSL = _shadersPolylineCommon.replace('0.0, width * 2.0)', '0.0, width * 0.7)');

/** What the two have in common. */
export abstract class Ink {
  show = true;
  /** How strongly it is drawn, from 0 to 1. */
  shown = 1;
  private colours: Uint8Array;
  private stale = true;
  private palette: InstanceType<typeof Texture> | null = null;
  private commands: object[] = [];
  private vertices: Destroyable[] = [];
  private program: Destroyable | null = null;
  private readonly middle: Cartesian3;
  private readonly middleSeen = new Cartesian3();
  private destroyed = false;

  constructor(
    readonly owners: string[][],
    middle: readonly [number, number, number],
  ) {
    this.middle = new Cartesian3(...middle);
    this.colours = new Uint8Array(Math.max(1, owners.length) * 4);
  }

  /** The colour of everything that is of one set of owners. */
  paint(of: number, colour: Color): void {
    const bytes = colour.toBytes();
    if (bytes.every((v, i) => this.colours[of * 4 + i] === v)) return;
    this.colours.set(bytes, of * 4);
    this.stale = true;
  }

  /** Puts everything on the card. Each part is drawn by itself, or not at all where it is out of view. */
  protected abstract make(context: object): { program: Destroyable; parts: Array<{ vertices: Destroyable; draw: object; ball: Part['ball'] }> };

  /** Called by the engine for every frame. */
  update(frame: FrameState): void {
    if (!this.show || this.shown <= 0 || !frame.passes.render) return;
    if (!this.program) {
      const { program, parts } = this.make(frame.context);
      this.program = program;
      this.vertices = parts.map((part) => part.vertices);
      const same = {
        owner: this,
        shaderProgram: program,
        /*
         * See-through, but drawn in the opaque pass, which keeps things in the
         * order they were added: under every name, pin and arc. No depth is
         * written, or it would cut the pins in half.
         */
        pass: Pass.OPAQUE,
        renderState: RenderState.fromCache({ depthTest: { enabled: true }, depthMask: false, blending: BlendingState.ALPHA_BLEND }),
        uniformMap: {
          palette: () => this.palette,
          owned: () => this.owners.length,
          shown: () => this.shown,
          middleSeen: () => this.middleSeen,
          middle: () => this.middle,
        },
      };
      this.commands = parts.map(
        ({ vertices, draw, ball: [x, y, z, reach] }) =>
          new DrawCommand({ ...same, ...draw, vertexArray: vertices, boundingVolume: new BoundingSphere(new Cartesian3(x, y, z), reach) }),
      );
    }
    if (this.stale) {
      this.stale = false;
      const source = { width: this.colours.length / 4, height: 1, arrayBufferView: this.colours };
      if (this.palette) this.palette.copyFrom({ source });
      else {
        this.palette = new Texture({
          context: frame.context,
          source,
          flipY: false,
          pixelFormat: PixelFormat.RGBA,
          sampler: new Sampler({ minificationFilter: TextureMinificationFilter.NEAREST, magnificationFilter: TextureMagnificationFilter.NEAREST }),
        });
      }
    }
    // Worked out here, where numbers are twice as exact as on the card.
    Matrix4.multiplyByPoint(frame.camera.viewMatrix, this.middle, this.middleSeen);
    frame.commandList.push(...this.commands);
  }

  isDestroyed(): boolean {
    return this.destroyed;
  }

  destroy(): void {
    for (const vertices of this.vertices) if (!vertices.isDestroyed()) vertices.destroy();
    this.program?.destroy();
    this.palette?.destroy();
    this.commands = this.vertices = [];
    this.program = this.palette = null;
    this.destroyed = true;
  }
}

/** Common to both: the colour of a point's owner, and the point as the camera sees it. */
const HEAD = `
uniform highp sampler2D palette;
uniform float owned;
uniform float shown;
uniform vec3 middleSeen;
uniform vec3 middle;
vec4 colourOf(float whose) { return texture(palette, vec2((whose + 0.5) / owned, 0.5)); }
vec4 seen(vec3 at) { return vec4(middleSeen + czm_viewRotation * at, 1.0); }
`;

/** Colours over countries. */
export class Fills extends Ink {
  constructor(private shape: FillShape | null) {
    super(shape!.owners, [0, 0, 0]);
  }

  protected make(context: object) {
    const { points, corners, parts } = this.shape!;
    // It is on the card from here on.
    this.shape = null;
    const buffer = Buffer.createVertexBuffer({ context, typedArray: points, usage: BufferUsage.STATIC_DRAW });
    const vertices = new VertexArray({
      context,
      attributes: [{ index: 0, vertexBuffer: buffer, componentsPerAttribute: 4, componentDatatype: ComponentDatatype.FLOAT }],
      indexBuffer: Buffer.createIndexBuffer({ context, typedArray: corners, usage: BufferUsage.STATIC_DRAW, indexDatatype: IndexDatatype.UNSIGNED_INT }),
    });
    return {
      program: ShaderProgram.fromCache({
        context,
        attributeLocations: { point: 0 },
        vertexShaderSource: `${HEAD}
in vec4 point;
out vec4 v_colour;
void main() {
  gl_Position = czm_projection * seen(point.xyz);
  v_colour = colourOf(point.w);
  v_colour.a *= shown;
}`,
        fragmentShaderSource: `
in vec4 v_colour;
void main() { out_FragColor = v_colour; }`,
      }),
      parts: parts.map(({ from, to, ball }) => ({ vertices, ball, draw: { primitiveType: PrimitiveType.TRIANGLES, offset: from, count: to - from } })),
    };
  }
}

/** The look of a line. */
export interface Pen {
  /** CSS pixels, with whatever is soft about it. */
  width: number;
  /** Fainter towards the edge of the globe, where lines are seen side-on and crowd into a bright rim. */
  thins?: boolean;
  /**
   * What becomes of `colour` at `off`, which is how far this is from the middle
   * of the line in CSS pixels. Without it the line is plain.
   */
  source?: string;
}

/** The four corners of a stretch of line, as a strip of two triangles: which end, and which side. */
const ENDS = new Float32Array([0, -1, 0, 1, 1, -1, 1, 1]);

/** Lines, all in one go. */
export class Lines extends Ink {
  constructor(
    private shape: LineShape | null,
    private readonly pen: Pen,
  ) {
    super(shape!.owners, shape!.middle);
  }

  protected make(context: object) {
    const { points, parts } = this.shape!;
    this.shape = null;
    const { width, thins, source } = this.pen;
    const vertexBuffer = Buffer.createVertexBuffer({ context, typedArray: points, usage: BufferUsage.STATIC_DRAW });
    const ends = Buffer.createVertexBuffer({ context, typedArray: ENDS, usage: BufferUsage.STATIC_DRAW });
    const wide = (width + 0.5).toFixed(2);
    return {
      program: ShaderProgram.fromCache({
        context,
        attributeLocations: { end: 0, before: 1, first: 2, second: 3, after: 4 },
        vertexShaderSource: `#define POLYLINE_DASH
${LINES_GLSL}${HEAD}
in vec2 end;
in vec4 before;
in vec4 first;
in vec4 second;
in vec4 after;
out vec4 v_colour;
out float v_side;
out float v_angle;
void main() {
  v_colour = vec4(0.0);
  v_side = 0.0;
  v_angle = 0.0;
  // From the end of one line to the beginning of the next there is nothing.
  if (first.w < 0.0 || second.w < 0.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  bool ending = end.x > 0.5;
  vec3 at = ending ? second.xyz : first.xyz;
  vec4 there = getPolylineWindowCoordinatesEC(
    seen(at), seen(ending ? first.xyz : before.xyz), seen(ending ? after.xyz : second.xyz), end.y, ${wide}, ending, v_angle);
  gl_Position = czm_viewportOrthographic * there;
  v_side = czm_writeNonPerspective(end.y, gl_Position.w);
  v_colour = colourOf(first.w);
  ${thins ? 'vec3 out_ = middle + at;\n  v_colour.a *= smoothstep(0.0, 0.42, dot(normalize(czm_viewerPositionWC - out_), normalize(out_)));' : ''}
}`,
        fragmentShaderSource: `
in vec4 v_colour;
in float v_side;
in float v_angle;
uniform float shown;
void main() {
  vec4 colour = v_colour;
  ${source ? `float off = abs(czm_readNonPerspective(v_side, gl_FragCoord.w)) * ${wide} * 0.5;\n${source}` : ''}
  colour.a *= shown;
  if (colour.a < 0.004) discard;
  out_FragColor = colour;
}`,
      }),
      parts: parts.map(({ from, to, ball }) => ({
        ball,
        draw: { primitiveType: PrimitiveType.TRIANGLE_STRIP, count: ENDS.length / 2, instanceCount: to - from - 3 },
        vertices: new VertexArray({
          context,
          attributes: [
            { index: 0, vertexBuffer: ends, componentsPerAttribute: 2, componentDatatype: ComponentDatatype.FLOAT },
            // One list read from four places: the stretch between two points, and the points before and after it.
            ...[0, 1, 2, 3].map((n) => ({
              index: n + 1,
              vertexBuffer,
              componentsPerAttribute: 4,
              componentDatatype: ComponentDatatype.FLOAT,
              offsetInBytes: (from + n) * 16,
              strideInBytes: 16,
              instanceDivisor: 1,
            })),
          ],
        }),
      })),
    };
  }
}

/** Dashes that keep their length on the screen however near the line is, from 0 between them to 1. */
export const DASH = `
  float along = dot(gl_FragCoord.xy, vec2(cos(v_angle), -sin(v_angle))) / czm_pixelRatio;
  float dash = 1.0 - smoothstep(6.0, 7.0, mod(along, 11.0));`;
