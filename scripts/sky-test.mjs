/**
 * Whether the stars behind the globe are where they are in the sky.
 *
 *   npm run test:sky
 *
 * Held against positions out of the astronomers' own lists, not against the
 * file the stars are drawn from.
 */
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';

const built = await build({ entryPoints: ['web/src/stars.ts'], write: false, format: 'esm', bundle: true, logLevel: 'error' });
const { readStars, siderealAngle, EACH } = await import(`data:text/javascript;base64,${Buffer.from(built.outputFiles[0].text).toString('base64')}`);

let failed = 0;
const check = (ok, what, detail = '') => {
  if (!ok) failed += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}${detail ? `  (${detail})` : ''}`);
};
const DEG = 180 / Math.PI;

const file = await readFile('web/public/data/stars.bin');
const list = readStars(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength));
const stars = Array.from({ length: list.length / EACH }, (_, i) => {
  const [lon, lat, mag, colour] = list.slice(i * EACH, (i + 1) * EACH);
  return { ra: (lon * DEG + 360) % 360, dec: lat * DEG, mag, colour };
});
check(stars.length > 4800 && stars.length < 5600, 'there are as many as the naked eye can see', `${stars.length}`);
check(stars.every((s, i) => !i || s.mag >= stars[i - 1].mag), 'the brightest come first');

const apart = (a, b) =>
  Math.acos(Math.min(1, Math.sin(a.dec / DEG) * Math.sin(b.dec / DEG) + Math.cos(a.dec / DEG) * Math.cos(b.dec / DEG) * Math.cos((a.ra - b.ra) / DEG))) * DEG;
/** Right ascension, declination and magnitude for J2000.0. */
for (const [name, ra, dec, mag] of [
  ['Sirius', 101.287, -16.716, -1.46],
  ['Canopus', 95.988, -52.696, -0.74],
  ['Vega', 279.235, 38.784, 0.03],
  ['Betelgeuse', 88.793, 7.407, 0.5],
  ['Rigel', 78.634, -8.202, 0.13],
  ['Polaris', 37.955, 89.264, 1.98],
  ['Acrux', 186.65, -63.099, 0.77],
  ['Dubhe', 165.932, 61.751, 1.79],
]) {
  const near = stars.filter((s) => s.mag < 3).reduce((best, s) => (apart(s, { ra, dec }) < apart(best, { ra, dec }) ? s : best));
  const off = apart(near, { ra, dec });
  check(off < 0.05 && Math.abs(near.mag - mag) < 0.7, `${name} is in its place`, `${off.toFixed(3)}° off, magnitude ${near.mag}`);
}
const colourOf = (ra, dec) => stars.find((s) => apart(s, { ra, dec }) < 0.05).colour;
check(colourOf(88.793, 7.407) > 1.3 && colourOf(78.634, -8.202) < 0.1, 'Betelgeuse is orange and Rigel is blue');

const hours = (iso) => (siderealAngle(new Date(iso)) * DEG) / 15;
const near = (a, b) => Math.min(Math.abs(a - b), 24 - Math.abs(a - b)) < 0.01;
check(near(hours('2000-01-01T12:00:00Z'), 18.6974), 'the sky is turned as it was at noon on the first of January 2000');
// Worked example 12.a in Meeus, Astronomical Algorithms: 13h 10m 46.37s.
check(near(hours('1987-04-10T00:00:00Z'), 13.17955), 'and as in the textbook, on the tenth of April 1987');
check(near(hours('2026-06-01T00:00:00Z') + 0.0657, hours('2026-06-02T00:00:00Z')), 'a day later the stars are four minutes ahead');

console.log(failed ? `${failed} failed` : 'All passed');
process.exit(failed ? 1 : 0);
