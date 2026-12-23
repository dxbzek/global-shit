/**
 * The shadow on the night side of the Earth, as an equirectangular image.
 *
 * Solar position uses the standard low-precision formulae, good to well under
 * a degree, which is far finer than the soft edge drawn here.
 */

const RAD = Math.PI / 180;

/** Latitude and longitude the sun is directly over, in degrees. */
export function subsolarPoint(date: Date): { lat: number; lon: number } {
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

const WIDTH = 512;
const HEIGHT = 256;
/** How dark full night gets. Borders and statuses still have to read. */
const DARKEST = 0.6;

export function nightCanvas(date: Date): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const ctx = canvas.getContext('2d')!;
  const image = ctx.createImageData(WIDTH, HEIGHT);
  const sun = subsolarPoint(date);

  for (let y = 0; y < HEIGHT; y++) {
    const lat = (90 - ((y + 0.5) / HEIGHT) * 180) * RAD;
    for (let x = 0; x < WIDTH; x++) {
      const hour = (((x + 0.5) / WIDTH) * 360 - 180 - sun.lon) * RAD;
      const altitude =
        Math.asin(
          Math.sin(lat) * Math.sin(sun.lat * RAD) + Math.cos(lat) * Math.cos(sun.lat * RAD) * Math.cos(hour),
        ) / RAD;
      // From sunset to the end of nautical twilight, 12 degrees below.
      const t = Math.min(1, Math.max(0, (2 - altitude) / 14));
      const depth = t * t * (3 - 2 * t);
      image.data[(y * WIDTH + x) * 4 + 3] = Math.round(255 * DARKEST * depth);
    }
  }
  ctx.putImageData(image, 0, 0);
  return canvas;
}
