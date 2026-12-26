import * as Cesium from 'cesium';
import {
  type Billboard,
  type BillboardCollection,
  type Camera,
  Cartesian3,
  Cartesian4,
  Color,
  Material,
  type Scene,
  TextureMagnificationFilter,
  TextureMinificationFilter,
} from 'cesium';
import { SKY_GLSL, SKY_UNIFORMS } from './sky';

/**
 * How the Earth is lit.
 *
 * Drawn over the satellite imagery by the graphics card, from where the sun
 * really is: night falls across the ground, cities come on in the dark, and
 * the edge of the day side catches the light through the air. The lights are
 * NASA's Black Marble composite, not decoration: one picture of the whole world,
 * and, close to, the full half-kilometre survey of the part in view.
 */

const RAD = Math.PI / 180;

/** Latitude and longitude the sun is directly over, in degrees. */
export function subsolarPoint(date: Date): { lat: number; lon: number } {
  // The standard low-precision formulae, good to well under a degree, which is
  // far finer than the soft edge drawn here.
  const days = date.getTime() / 86_400_000 - 10957.5; // since J2000.0
  const anomaly = (357.529 + 0.98560028 * days) * RAD;
  const meanLon = 280.459 + 0.98564736 * days;
  const lambda = (meanLon + 1.915 * Math.sin(anomaly) + 0.02 * Math.sin(2 * anomaly)) * RAD;
  const tilt = (23.439 - 0.00000036 * days) * RAD;
  const ascension = Math.atan2(Math.cos(tilt) * Math.sin(lambda), Math.cos(lambda)) / RAD;
  const sidereal = 280.46061837 + 360.98564736629 * days;
  return {
    lat: Math.asin(Math.sin(tilt) * Math.sin(lambda)) / RAD,
    lon: ((((ascension - sidereal) % 360) + 540) % 360) - 180,
  };
}

/** Unit vector from the middle of the Earth towards the sun. */
export function sunDirection(date: Date): Cartesian3 {
  const { lat, lon } = subsolarPoint(date);
  return new Cartesian3(
    Math.cos(lat * RAD) * Math.cos(lon * RAD),
    Math.cos(lat * RAD) * Math.sin(lon * RAD),
    Math.sin(lat * RAD),
  );
}

const SURFACE = `${SKY_GLSL}
// The lamps in one of NASA's pictures: they are warm or white, where moonlit
// land, ice and sea are blue. scripts/build-lights.py does the same.
float lampsIn(vec3 picture) {
  return clamp((picture.r - 0.62 * picture.b - 0.02) / 0.36, 0.0, 1.0);
}

// How bright the lamps are here. The picture is read at the detail this pixel
// can show, so nothing flickers from afar and nothing smears at a slant.
float lampsAt(vec2 map) {
#if __VERSION__ == 300
  vec2 dx = dFdx(map);
  vec2 dy = dFdy(map);
  // The map's two ends meet in the Pacific, where neighbours are a world apart.
  dx.x -= floor(dx.x + 0.5);
  dy.x -= floor(dy.x + 0.5);
  float lamps = textureGrad(lights, map, dx, dy).r;
  if (closeUpShown == 0.0) return lamps;
  vec2 at = (map - closeUpPlace.xy) * closeUpPlace.zw;
  vec2 edge = smoothstep(vec2(0.0), vec2(0.06), at) * smoothstep(vec2(0.0), vec2(0.06), 1.0 - at);
  vec3 picture = textureGrad(closeUp, at, dx * closeUpPlace.zw, dy * closeUpPlace.zw).rgb;
  // Lamps run from amber to white as they get brighter, so blue tells a suburb
  // from the middle of town. From far off that is finer than can be seen.
  float near = lampsIn(picture) * mix(0.34, 1.0, smoothstep(0.35, 1.0, picture.b));
  return mix(lamps, near, edge.x * edge.y * closeUpShown);
#else
  return texture(lights, map).r;
#endif
}

czm_material czm_getMaterial(czm_materialInput here) {
  czm_material material = czm_getDefaultMaterial(here);
  vec3 ground = (czm_inverseView * vec4(-here.positionToEyeEC, 1.0)).xyz;
  // Straight up from the ellipsoid, which is also what latitude is measured by.
  vec3 up = normalize(ground * vec3(1.0, 1.0, 1.0067395));
  vec3 eye = normalize(czm_viewerPositionWC - ground);

  // Near the ground the reader came to see the place, so night is lifted.
  float height = length(czm_viewerPositionWC) - 6.371e6;
  float night = nightShown * smoothstep(1.4e5, 1.2e6, height);

  // The sine of the sun's height: 0 at sunrise, about -0.2 once truly dark.
  float sun = dot(up, sunWC);
  float dark = (1.0 - smoothstep(-0.2, 0.05, sun)) * night;
  float evening = (1.0 - smoothstep(-0.12, 0.02, sun)) * night;

  vec2 map = vec2(atan(up.y, up.x) / czm_twoPi + 0.5, asin(clamp(up.z, -1.0, 1.0)) / czm_pi + 0.5);
  // From far off a city is smaller than a pixel and averages away to very
  // little, so faint light is lifted there.
  float back = smoothstep(2.5e6, 1.1e7, height);
  float lamps = lampsAt(map);
  float city = mix(lamps, min(1.0, pow(lamps, 0.55) * 1.2), back) * evening;
  // From close by they fill the view, and what lies under them has to show.
  float strength = mix(0.8, 1.15, smoothstep(4.0e5, 5.0e6, height));

  // Air is seen edge-on towards the limb, and only shines where the sun is up.
  float graze = 1.0 - clamp(dot(up, eye), 0.0, 1.0);
  float day = mix(1.0, smoothstep(-0.12, 0.35, sun), night);
  float air = pow(graze, 3.2) * 0.62 * day + pow(graze, 1.4) * 0.05 * day;
  // The band of dusk, where light has come the long way round.
  float dusk = exp(-pow((sun - 0.015) / 0.055, 2.0)) * 0.13 * night;

  // Laid one over the next, each hiding a share of what is beneath.
  vec3 color = vec3(0.86, 0.50, 0.30) * dusk;
  float alpha = dusk;
  // As under a full moon: blue, and every coast can still be made out.
  float shade = dark * 0.4;
  color = vec3(0.095, 0.160, 0.275) * shade + color * (1.0 - shade);
  alpha = shade + alpha * (1.0 - shade);
  float glow = clamp(city * strength, 0.0, 1.0);
  vec3 lamp = mix(vec3(0.98, 0.62, 0.30), vec3(1.0, 0.92, 0.78), city);
  color = lamp * glow + color * (1.0 - glow);
  alpha = glow + alpha * (1.0 - glow);
  addSky(color, alpha, map, sun, night, height);
  color = vec3(0.50, 0.70, 0.98) * air + color * (1.0 - air);
  alpha = air + alpha * (1.0 - air);

  material.diffuse = color / max(alpha, 0.0001);
  material.alpha = alpha;
  return material;
}`;

/** Cesium exports these but leaves them out of its published types. */
const { ContextLimits, PixelFormat, Sampler, Texture } = Cesium as unknown as {
  ContextLimits: { maximumTextureSize: number; maximumTextureFilterAnisotropy: number };
  PixelFormat: { LUMINANCE: number; RGB: number };
  Sampler: new (options: object) => object;
  Texture: new (options: object) => { generateMipmap(): void };
};

/** Between these heights the survey of the part in view is fetched. Below, night is lifted. */
const SURVEY_BELOW = 3e6;
const SURVEY_ABOVE = 2.5e5;
/** Pixels in a degree of the survey, which is where asking for more stops helping. */
const SURVEY_DETAIL = 240;
const SURVEY = 'https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi';

type Box = readonly [west: number, south: number, east: number, north: number];

interface Survey {
  box: Box;
  detail: number;
}

export interface EarthOptions {
  /** Device pixels to a CSS pixel. Decides how large a picture is worth having. */
  density: number;
  small: boolean;
  /** Where a file that ships with the app is. */
  at: (file: string) => string;
  render: () => void;
}

/** The ground as it is lit: night, dusk, cities and air. */
export class Earth {
  readonly material: Material;
  private readonly most: number;
  private survey: Survey | null = null;
  /** One on its way. */
  private coming: Survey | null = null;
  private asked: AbortController | null = null;
  private night = true;
  private sun: Cartesian3;

  constructor(
    private readonly scene: Scene,
    private readonly options: EarthOptions,
  ) {
    // Dark until the lights have loaded; the engine's own stand-in is white.
    const blank = document.createElement('canvas');
    blank.width = blank.height = 1;
    blank.getContext('2d')!.fillRect(0, 0, 1, 1);
    this.sun = sunDirection(new Date());
    this.most = options.small ? 1024 : 2048;
    this.material = new Material({
      fabric: {
        type: 'WorldPulseEarth',
        uniforms: { sunWC: this.sun, nightShown: 1, lights: blank, closeUp: blank, closeUpPlace: new Cartesian4(9, 9, 1, 1), closeUpShown: 0, ...SKY_UNIFORMS(blank) },
        source: SURFACE,
      },
      translucent: false,
    });
    void this.lightCities();
  }

  private set(uniforms: Record<string, unknown>): void {
    Object.assign(this.material.uniforms as object, uniforms);
    this.options.render();
  }

  setSun(sun: Cartesian3): void {
    this.sun = sun;
    this.set({ sunWC: sun });
  }

  setNight(on: boolean): void {
    this.night = on;
    this.set({ nightShown: on ? 1 : 0 });
  }

  private texture(source: HTMLImageElement, pixelFormat: number): object {
    const texture = new Texture({
      context: (this.scene as unknown as { context: object }).context,
      source,
      pixelFormat,
      sampler: new Sampler({
        minificationFilter: TextureMinificationFilter.LINEAR_MIPMAP_LINEAR,
        magnificationFilter: TextureMagnificationFilter.LINEAR,
        maximumAnisotropy: Math.min(4, ContextLimits.maximumTextureFilterAnisotropy),
      }),
    });
    texture.generateMipmap();
    return texture;
  }

  /** Loads the lights in the background: night looks fine without them. */
  private async lightCities(): Promise<void> {
    const { small, density, at } = this.options;
    // One byte a pixel on the card, so the large one costs about 45 MB.
    const large = !small && density > 1.4 && ContextLimits.maximumTextureSize >= 8192;
    try {
      const image = new Image();
      image.src = at(large ? 'city-lights-8k.webp' : 'city-lights.webp');
      await image.decode();
      this.set({ lights: this.texture(image, PixelFormat.LUMINANCE) });
    } catch {
      // Night is then simply dark.
    }
  }

  /**
   * Fetches the survey of what is in view, once the globe holds still near
   * enough for it to show and somewhere it is night.
   */
  lookCloser(camera: Camera): void {
    const height = camera.positionCartographic.height;
    const view = this.night && height < SURVEY_BELOW && height > SURVEY_ABOVE ? camera.computeViewRectangle() : undefined;
    if (!view || view.east <= view.west) return;
    const [west, south, east, north] = [view.west, view.south, view.east, view.north].map((r) => r / RAD) as [number, number, number, number];
    const middle = Cartesian3.fromDegrees((west + east) / 2, (south + north) / 2);
    if (Cartesian3.dot(Cartesian3.normalize(middle, middle), this.sun) > 0.12) return;

    const wanted = (this.scene.canvas.clientHeight * this.options.density) / (north - south);
    const serves = (s: Survey | null) =>
      s !== null &&
      s.box[0] <= west && s.box[1] <= south && s.box[2] >= east && s.box[3] >= north &&
      s.detail >= Math.min(SURVEY_DETAIL, wanted) * 0.6;
    // One already asked for will do too. The view goes on settling by less than
    // a pixel, and starting over each time kept the picture from ever arriving.
    if (serves(this.survey) || serves(this.coming)) return;

    // A little more than is in view, so a nudge does not need another.
    const spare = 0.18;
    const box: Box = [
      Math.max(-180, west - (east - west) * spare),
      Math.max(-85, south - (north - south) * spare),
      Math.min(180, east + (east - west) * spare),
      Math.min(85, north + (north - south) * spare),
    ];
    const wide = box[2] - box[0];
    const high = box[3] - box[1];
    const detail = Math.min(SURVEY_DETAIL, this.most / Math.max(wide, high));
    void this.fetchSurvey(box, detail, Math.round(wide * detail), Math.round(high * detail));
  }

  private async fetchSurvey(box: Box, detail: number, width: number, height: number): Promise<void> {
    this.asked?.abort();
    const asked = (this.asked = new AbortController());
    const coming = (this.coming = { box, detail });
    const query = new URLSearchParams({
      SERVICE: 'WMS',
      REQUEST: 'GetMap',
      VERSION: '1.1.1',
      LAYERS: 'VIIRS_Black_Marble',
      SRS: 'EPSG:4326',
      BBOX: box.map((v) => v.toFixed(4)).join(),
      WIDTH: String(width),
      HEIGHT: String(height),
      FORMAT: 'image/jpeg',
      STYLES: '',
    });
    try {
      let res: Response;
      // When busy it answers with a note in XML, and with the picture a moment later.
      for (let left = 2; ; left--) {
        res = await fetch(`${SURVEY}?${query}`, { signal: asked.signal });
        if (res.ok && res.headers.get('content-type')?.startsWith('image/')) break;
        if (!left) return;
        await new Promise((resolve) => setTimeout(resolve, 1500));
      }
      const url = URL.createObjectURL(await res.blob());
      const image = new Image();
      image.src = url;
      await image.decode().finally(() => URL.revokeObjectURL(url));
      if (asked.signal.aborted) return;
      const [west, south, east, north] = box;
      this.survey = { box, detail };
      this.set({
        closeUp: this.texture(image, PixelFormat.RGB),
        // Where it lies on the map of the world, and how many of it would fit.
        closeUpPlace: new Cartesian4((west + 180) / 360, (south + 90) / 180, 360 / (east - west), 180 / (north - south)),
      });
      this.fadeIn();
    } catch {
      // Moved on, or NASA cannot be reached. The world picture still shows.
    } finally {
      if (this.coming === coming) this.coming = null;
    }
  }

  private fadeIn(): void {
    const from = performance.now();
    const step = () => {
      const shown = Math.min(1, (performance.now() - from) / 350);
      this.set({ closeUpShown: shown });
      if (shown < 1) requestAnimationFrame(step);
    };
    step();
  }
}

const HALO_SIZE = 512;
/** How far the halo reaches, in Earth radii from the middle. */
const HALO_REACH = 1.34;

function haloImage(lit: 'all' | 'side'): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = HALO_SIZE;
  const ctx = canvas.getContext('2d')!;
  const middle = HALO_SIZE / 2;
  const glow = ctx.createRadialGradient(middle, middle, middle / HALO_REACH, middle, middle, middle);
  for (let i = 0; i <= 12; i++) glow.addColorStop(i / 12, `rgba(120, 172, 255, ${0.5 * (1 - i / 12) ** 3.4})`);
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, HALO_SIZE, HALO_SIZE);
  if (lit === 'side') {
    const fade = ctx.createLinearGradient(0, 0, HALO_SIZE, 0);
    fade.addColorStop(0.3, 'rgba(0, 0, 0, 0)');
    fade.addColorStop(0.92, 'rgba(0, 0, 0, 1)');
    ctx.globalCompositeOperation = 'destination-in';
    ctx.fillStyle = fade;
    ctx.fillRect(0, 0, HALO_SIZE, HALO_SIZE);
  }
  return canvas;
}

/**
 * Light scattered past the edge of the globe. It stands behind the Earth facing
 * the camera, all round when the sun is behind the reader and on one side when
 * it is not.
 */
export class Halo {
  private readonly all: Billboard;
  private readonly side: Billboard;

  constructor(into: BillboardCollection) {
    const size = 2 * 6_378_137 * HALO_REACH * 1.012;
    const add = (lit: 'all' | 'side') => {
      const billboard = into.add({ position: Cartesian3.ZERO, width: size, height: size, sizeInMeters: true });
      billboard.setImage(`halo-${lit}`, haloImage(lit));
      return billboard;
    };
    this.all = add('all');
    this.side = add('side');
  }

  /** Turns the light to where the sun is as seen from the camera. */
  update(camera: Camera, sun: Cartesian3): void {
    const right = Cartesian3.dot(sun, camera.rightWC);
    const up = Cartesian3.dot(sun, camera.upWC);
    const behind = -Cartesian3.dot(sun, camera.directionWC);
    this.all.color = Color.WHITE.withAlpha(Math.max(0, behind) ** 1.5);
    this.side.color = Color.WHITE.withAlpha(Math.min(1, Math.hypot(right, up)));
    this.side.rotation = Math.atan2(up, right);
  }
}
