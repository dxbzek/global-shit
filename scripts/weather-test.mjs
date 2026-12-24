#!/usr/bin/env node
/**
 * Checks how the weather is read, from NOAA's files to the score.
 *
 * It reads a small made-up sky in NOAA's own format, so it needs no network.
 *
 *   npm run test:weather
 */

import { readFileSync } from 'node:fs';
import { exit } from 'node:process';
import { gunzipSync } from 'node:zlib';
import { build } from 'esbuild';

const { outputFiles } = await build({
  stdin: {
    contents: `export { readRain, readClouds } from './worker/lib/sky';
               export { Hdf5 } from './worker/lib/hdf5';
               export { readReports, readStorms, stormKind } from './worker/sources/sky';
               export { stormAt } from './web/src/storm-track';
               export * from './shared/weather';`,
    resolveDir: process.cwd(),
    loader: 'ts',
  },
  bundle: true,
  format: 'esm',
  write: false,
});
const w = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`);

let failed = 0;
const check = (ok, name, got = '') => {
  if (!ok) failed += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  ${typeof got === 'string' ? got : JSON.stringify(got)}`}`);
};
const sample = (name) => new Uint8Array(gunzipSync(readFileSync(new URL(`./fixtures/weather/${name}.nc.gz`, import.meta.url))));
/** The value of a picture at a place. */
const at = (picture, detail, lon, lat) => {
  const { cols } = w.sizeOf(detail);
  const step = w.STEP[detail];
  return picture[Math.floor((w.NORTH - lat) / step + 1e-6) * cols + Math.floor((lon + 180) / step + 1e-6)];
};

// --- files ------------------------------------------------------------------

const file = sample('rain-0');
const grid = new w.Hdf5(file).grid('RRQPE');
check(grid.dims.join() === '6501,18000' && grid.type === 'i2', 'a grid says what shape it is', [grid.dims, grid.type]);
const refused = (bytes) => {
  try {
    new w.Hdf5(bytes).grid('RRQPE');
    return '';
  } catch (err) {
    return err.message;
  }
};
check(refused(new Uint8Array(200)).includes('not an HDF5 file'), 'a page of something else is refused', refused(new Uint8Array(200)));

// --- rain -------------------------------------------------------------------

/** In the middle of the sample's rain over France, and well away from it. */
const WET = { lon: 2.5, lat: 46.5 };
const DRY = { lon: 2.5, lat: 40 };
const reports = [
  { ...WET, falls: 'rain' },
  { ...DRY, falls: 'rain' },
  { ...DRY, falls: null },
  { lon: 3, lat: 46.6, falls: null },
  { lon: 100, lat: 50, falls: 'snow' },
];
const rain = await w.readRain(file, reports);
const falls = w.rateOf(at(rain.pictures.near, 'near', WET.lon, WET.lat));
check(falls > 6 && falls < 10, 'rain is where the file has it, as hard as the file says', `${falls} mm/h for 8`);
check(at(rain.pictures.near, 'near', DRY.lon, DRY.lat) === 0, 'and it is dry where the file is dry');
check(Math.abs(at(rain.pictures.far, 'far', WET.lon, WET.lat) - at(rain.pictures.near, 'near', WET.lon, WET.lat)) <= 2, 'the rough picture agrees with the sharp one');
const { check: all, seen } = w.within(rain.cells, null);
check(JSON.stringify(all) === JSON.stringify({ rain: 2, rainSeen: 1, snow: 1, snowSeen: 0, dry: 2, drySeen: 1 }), 'airports are counted by what fell and what the map shows', all);
check(seen > 0.93 && seen < 0.99, 'what is seen at too low an angle counts against it', seen);
const france = w.within(rain.cells, { west: -5, south: 42, east: 9, north: 51 });
check(france.check.rain === 1 && france.check.snow === 0, 'a part of the world is judged by its own airports', france.check);

const north = w.within(rain.cells, { west: 0, south: 61, east: 9, north: 69 }).seen;
check(north < 0.3, 'the far north is marked as hardly seen', north);
const hidden = await w.readRain(sample('unseen'), [{ ...WET, falls: 'rain' }]);
check(at(hidden.pictures.near, 'near', WET.lon, WET.lat) === 0 && w.within(hidden.cells, null).check.rainSeen === 0,
  'rain that satellites cannot tell from the angle is not drawn, nor counted as found');

// --- cloud ------------------------------------------------------------------

const clouds = await w.readClouds(sample('clouds-0'));
const thick = at(clouds.near, 'near', 131, 16) / w.CLOUD_LEVELS;
check(thick > 0.8, 'the cloud over a cyclone is thick', thick);
check(at(clouds.near, 'near', -40, 0) === 0, 'and a clear sky is clear');
check(at(clouds.near, 'near', 131, 27) === 0, 'cloud ends where it ends, so its map is laid right');

// --- rates and words ----------------------------------------------------------

for (const rate of [0.1, 0.5, 2, 10, 50]) {
  const back = w.rateOf(w.levelOf(rate));
  check(Math.abs(back / rate - 1) < 0.13, `${rate} mm/h survives being packed into a step`, back);
}
check(w.levelOf(0) === 0 && w.levelOf(0.04) === 0, 'next to nothing is nothing');

// --- the score ----------------------------------------------------------------

const judge = (more) => w.scoreWeather({ check: null, world: null, seen: 1, minutesOff: 20, ...more });
const perfect = { rain: 100, rainSeen: 100, snow: 0, snowSeen: 0, dry: 900, drySeen: 900 };
const blank = { rain: 100, rainSeen: 0, snow: 0, snowSeen: 0, dry: 900, drySeen: 900 };
const flood = { rain: 100, rainSeen: 100, snow: 0, snowSeen: 0, dry: 900, drySeen: 0 };
const part = (score, id) => score.parts.find((p) => p.id === id).points;
check(part(judge({ check: perfect, world: perfect }), 'airports') === 50, 'a map that is always right gets all the points for it');
check(part(judge({ check: blank, world: blank }), 'airports') === 0, 'a map with no rain on it gets none, though most airports are dry');
check(part(judge({ check: flood, world: flood }), 'airports') === 0, 'nor does one with rain everywhere');
check(judge({ check: perfect, world: perfect }).total < 100, 'an estimate is never given full marks');
check(part(judge({ world: perfect }), 'airports') === 25, 'where nobody checked it, how it does elsewhere counts for half');
check(judge({}).band === 'low', 'with no airports at all it is low', judge({}));
check(part(judge({ check: perfect, world: perfect, minutesOff: 130 }), 'age') === 10 && part(judge({ minutesOff: 300 }), 'age') === 0, 'an old picture loses points until it has none');
const sums = [perfect, blank, flood, null].map((c) => judge({ check: c, world: perfect, seen: 0.7 }));
check(sums.every((s) => s.total === s.parts.reduce((n, p) => n + p.points, 0) && s.parts.reduce((n, p) => n + p.max, 0) === 100), 'the parts add up to the score, out of 100');
check(judge({ check: { ...perfect, rain: 1, rainSeen: 1, dry: 3, drySeen: 3 }, world: blank }).parts[0].points < 10, 'four airports are not taken for proof');

// --- airports -----------------------------------------------------------------

const NOW = Date.parse('2026-12-24T16:00:00Z');
const head = 'raw_text,station_id,observation_time,latitude,longitude,present_weather_sensor_off,wx_string';
const metar = (weather, { raw = 'x', time = '2026-12-24T15:55:00.000Z', off = '' } = {}) =>
  w.readReports(`No errors\n1 results\n${head}\n"${raw}",AAAA,${time},51.5,-0.1,${off},${weather}\n`, NOW, 20);
const says = (...args) => metar(...args).map((r) => r.falls);
check(says('-RA BR')[0] === 'rain' && says('+TSRA')[0] === 'rain' && says('DZ')[0] === 'rain', 'rain, storms and drizzle are rain');
check(says('-SN')[0] === 'snow' && says('RASN')[0] === 'snow', 'snow is snow, mixed with rain or not');
check(says('')[0] === null && says('BR')[0] === null && says('BR').length === 1, 'nothing and mist are dry');
check(!says('VCSH').length, 'a shower nearby is neither');
check(!says('', { raw: 'EGLL AUTO 9999 // OVC010' }).length && !says('', { off: 'TRUE' }).length, 'a station that cannot tell is not taken for a dry one');
check(!says('RA', { time: '2026-12-24T15:00:00.000Z' }).length, 'a report from an hour before is left out');
check(metar('RA', { raw: 'one, ""two"", three' })[0]?.lat === 51.5, 'commas and quotes in a report do not shift its columns');

// --- storms -------------------------------------------------------------------

const bulletin = `JTWC 08P ZITA      20261224 1200 146S 1491W 185 016 0995 1006 0204 23 027 0037 0055 0046 0046 M
JTWC 91W INVEST    20261224 1200 100N 1400E 270 030 1004 1010 0204 10 030 -999 -999 -999 -999 S
not a storm`;
const [zita, ...others] = w.readStorms(bulletin);
check(!others.length, 'an area being watched is not a storm yet', others);
check(zita.name === 'Zita' && zita.point.lat === -14.6 && zita.point.lon === -149.1 && zita.point.at === Date.parse('2026-12-24T12:00:00Z'), 'a storm is read with its place and time', zita);
check(zita.point.wind === 83 && zita.point.pressure === 995 && zita.point.speed === 6, 'and its wind, pressure and speed', zita.point);
check(w.stormKind('08P', 130) === 'Tropical cyclone' && w.stormKind('27W', 162) === 'Typhoon' && w.stormKind('03L', 120) === 'Hurricane' && w.stormKind('03L', 90) === 'Tropical storm' && w.stormKind('03L', 40) === 'Tropical depression',
  'it is called what it is called where it is');

const HOUR = 3_600_000;
const point = (hours, lon, lat, more) => ({ at: NOW + hours * HOUR, lon, lat, wind: 100, pressure: null, heading: 270, speed: 20, ...more });
const storm = { id: '01P', name: 'Test', kind: '', track: [point(-6, 179, -10), point(0, -179, -12)] };
const middle = w.stormAt(storm, NOW - 3 * HOUR);
check(Math.abs(Math.abs(middle.lon) - 180) < 1e-6 && middle.lat === -11, 'between two reports it is between them, over the date line too', middle);
const later = w.stormAt(storm, NOW + 5 * HOUR);
check(Math.abs(later.lon + 179.92) < 0.01 && Math.abs(later.lat + 12) < 0.01, 'after the last it goes on the way it was going', later);
check(w.stormAt(storm, NOW + 20 * HOUR) === null && w.stormAt({ ...storm, over: true }, NOW + 5 * HOUR) === null, 'but not for ever, and not once it is over');

console.log(failed ? `\n${failed} failed` : '\nall passed');
exit(failed ? 1 : 0);
