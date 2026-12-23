import {
  type Billboard,
  type BillboardCollection,
  type Camera,
  Cartesian3,
  Color,
  Material,
} from 'cesium';

/**
 * How the Earth is lit.
 *
 * Drawn over the satellite imagery by the graphics card, from where the sun
 * really is: night falls across the ground, cities come on in the dark, and
 * the edge of the day side catches the light through the air. The lights are
 * NASA's own night-time composite, not decoration.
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

const SURFACE = `
czm_material czm_getMaterial(czm_materialInput here) {
  czm_material material = czm_getDefaultMaterial(here);
  vec3 ground = (czm_inverseView * vec4(-here.positionToEyeEC, 1.0)).xyz;
  // Straight up from the ellipsoid, which is also what latitude is measured by.
  vec3 up = normalize(ground * vec3(1.0, 1.0, 1.0067395));
  vec3 eye = normalize(czm_viewerPositionWC - ground);

  // The sine of the sun's height: 0 at sunrise, about -0.2 once truly dark.
  float sun = dot(up, sunWC);
  float dark = (1.0 - smoothstep(-0.2, 0.05, sun)) * night;
  float evening = (1.0 - smoothstep(-0.12, 0.02, sun)) * night;

  vec2 map = vec2(atan(up.y, up.x) / czm_twoPi + 0.5, asin(clamp(up.z, -1.0, 1.0)) / czm_pi + 0.5);
  // From far off a city is smaller than a pixel: it would flicker as the globe
  // turns, or average away to nothing. A smaller, softer copy takes over there,
  // with faint light lifted.
  float back = smoothstep(2.5e6, 1.1e7, length(czm_viewerPositionWC) - 6.371e6);
  float close = texture(lights, map).r;
  float distant = pow(texture(lightsFar, map).r, 0.62) * 1.25;
  float city = mix(close, distant, back) * evening;

  // Air is seen edge-on towards the limb, and only shines where the sun is up.
  float graze = 1.0 - clamp(dot(up, eye), 0.0, 1.0);
  float day = mix(1.0, smoothstep(-0.12, 0.35, sun), night);
  float air = pow(graze, 3.2) * 0.62 * day + pow(graze, 1.4) * 0.05 * day;
  // The band of dusk, where light has come the long way round.
  float dusk = exp(-pow((sun - 0.015) / 0.055, 2.0)) * 0.13 * night;

  // Laid one over the next, each hiding a share of what is beneath.
  vec3 color = vec3(0.86, 0.50, 0.30) * dusk;
  float alpha = dusk;
  float shade = dark * 0.80;
  color = vec3(0.010, 0.016, 0.034) * shade + color * (1.0 - shade);
  alpha = shade + alpha * (1.0 - shade);
  float glow = clamp(city * 1.15, 0.0, 1.0);
  vec3 lamp = mix(vec3(0.98, 0.62, 0.30), vec3(1.0, 0.92, 0.78), city);
  color = lamp * glow + color * (1.0 - glow);
  alpha = glow + alpha * (1.0 - glow);
  color = vec3(0.50, 0.70, 0.98) * air + color * (1.0 - air);
  alpha = air + alpha * (1.0 - air);

  material.diffuse = color / max(alpha, 0.0001);
  material.alpha = alpha;
  return material;
}`;

export function earthMaterial(date: Date): Material {
  // Dark until the lights have loaded; the engine's own stand-in is white.
  const blank = document.createElement('canvas');
  blank.width = blank.height = 1;
  blank.getContext('2d')!.fillRect(0, 0, 1, 1);
  return new Material({
    fabric: {
      type: 'WorldPulseEarth',
      uniforms: { sunWC: sunDirection(date), night: 1, lights: blank, lightsFar: blank },
      source: SURFACE,
    },
    translucent: false,
  });
}

/** Loads the lights in the background: night looks fine without them. */
export async function lightCities(material: Material, url: string): Promise<void> {
  const image = new Image();
  image.src = url;
  await image.decode();
  const far = document.createElement('canvas');
  far.width = 1280;
  far.height = 640;
  const ctx = far.getContext('2d')!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image, 0, 0, far.width, far.height);
  Object.assign(material.uniforms as object, { lights: image, lightsFar: far });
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
