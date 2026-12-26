/** Where the stars are. Drawn by space.ts, from the list scripts/build-sky.py makes. */

const RAD = Math.PI / 180;
/** Numbers kept of each star: right ascension, declination, magnitude and colour. */
export const EACH = 4;

/** How far the Earth has turned under the stars, as an angle: the right ascension that is over Greenwich. */
export function siderealAngle(date: Date): number {
  const days = date.getTime() / 86_400_000 - 10957.5; // since J2000.0
  return ((((280.46061837 + 360.98564736629 * days) % 360) + 360) % 360) * RAD;
}

/** From the list as it is kept to what the card is given: angles in radians. */
export function readStars(packed: ArrayBuffer): Float32Array {
  const from = new DataView(packed);
  const stars = new Float32Array(Math.floor(packed.byteLength / 8) * EACH);
  for (let i = 0; i < stars.length; i += EACH) {
    const number = (n: number) => from.getInt16((i + n) * 2, true);
    stars[i] = (number(0) / 32767) * Math.PI;
    stars[i + 1] = ((number(1) / 32767) * Math.PI) / 2;
    stars[i + 2] = number(2) / 1000;
    stars[i + 3] = number(3) / 1000;
  }
  return stars;
}
