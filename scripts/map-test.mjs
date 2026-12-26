#!/usr/bin/env node
/**
 * Checks the map itself: that borders are where they are, that every country is
 * whole, and that places lie in the country they are listed under.
 *
 * What it is held against comes from Wikidata, not from the outlines the map is
 * made of: points where three countries meet, and how long borders are said to be.
 *
 *   npm run test:map
 */
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { exit } from 'node:process';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const data = resolve(dirname(fileURLToPath(import.meta.url)), '../web/public/data');
const load = (file) => JSON.parse(readFileSync(resolve(data, file), 'utf8'));

let failures = 0;
const check = (name, ok, detail = '') => {
  if (!ok) failures++;
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? `: ${detail}` : ''}`);
};

const walk = (steps, precision) => {
  let [x, y] = [0, 0];
  const line = [];
  for (let i = 0; i < steps.length; i += 2) line.push([(x += steps[i]) / precision, (y += steps[i + 1]) / precision]);
  return line;
};
const metres = ([ax, ay], [bx, by]) => Math.hypot((bx - ax) * Math.cos((((ay + by) / 2) * Math.PI) / 180), by - ay) * 111_195;
const lengthOf = (line) => line.reduce((sum, p, i) => (i ? sum + metres(line[i - 1], p) : 0), 0) / 1000;

const world = (file) => {
  const { precision, lines, shapes } = load(file);
  const decoded = lines.map((steps) => walk(steps, precision));
  const countries = new Map(shapes.map(([iso2, polygons]) => [
    iso2,
    polygons.map((rings) => rings.map((refs) => refs.map((r) => (r < 0 ? [...decoded[~r]].reverse() : decoded[r])))),
  ]));
  return { lines: decoded, countries };
};
const inRings = ([x, y], rings) => {
  let is = false;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [[a, b], [c, d]] = [ring[i], ring[j]];
      if (b > y !== d > y && x < ((c - a) * (y - b)) / (d - b) + a) is = !is;
    }
  }
  return is;
};

const wide = world('world.json');
const close = world('world-close.json');
const flat = new Map([...close.countries].map(([iso2, polygons]) => [iso2, polygons.map((rings) => rings.map((ring) => ring.flat()))]));
const whose = (at) => [...flat].filter(([, polygons]) => polygons.some((rings) => inRings(at, rings))).map(([iso2]) => iso2 || 'Kosovo').join('+') || 'nobody';
/** How far a country is from a place, in metres: 0 inside it. */
const away = (at, iso2) => {
  const polygons = flat.get(iso2);
  if (!polygons) return Infinity;
  if (polygons.some((rings) => inRings(at, rings))) return 0;
  return Math.min(...polygons.flatMap((rings) => rings.flatMap((ring) => ring.map((p) => metres(p, at)))));
};

console.log('\nShapes');
for (const [name, { countries }] of [['for the whole world', wide], ['for one country', close]]) {
  const rings = [...countries.values()].flat(2);
  const open = rings.filter((ring) => ring.some((line, i) => String(line.at(-1)) !== String(ring[(i + 1) % ring.length][0])));
  check(`every outline ${name} closes`, open.length === 0, `${rings.length} outlines${open.length ? `, ${open.length} open` : ''}`);
}

console.log('\nWhose is what');
for (const [name, at, owner] of [
  ['Simferopol, Crimea', [34.1, 44.95], 'UA'],
  ['Laayoune, Western Sahara', [-13.2, 27.15], 'EH'],
  ['East Jerusalem', [35.24, 31.79], 'PS'],
  ['West Jerusalem', [35.2, 31.78], 'IL'],
  ['Abyei', [28.43, 9.6], 'SD'],
  ['Madha, inside the Emirates', [56.333, 25.283], 'OM'],
  ['Maseru, inside South Africa', [27.5, -29.32], 'LS'],
  ['Srinagar', [74.8, 34.08], 'IN'],
  ['Pristina', [21.16, 42.66], 'Kosovo'],
  ['Donetsk', [37.8, 48], 'UA'],
  ['Kaliningrad', [20.5, 54.71], 'RU'],
  ['Ceuta', [-5.345, 35.893], 'ES'],
  // Two islands on the date line. The coast this is made from has a hole for the first.
  ['Vanua Levu', [179.2, -16.6], 'FJ'],
  ['Wrangel Island', [-179.2, 71.2], 'RU'],
  ['the Ilemi Triangle', [35.2, 4.9], 'nobody'],
]) check(name, whose(at) === owner, whose(at));

const { outputFiles } = await build({ entryPoints: [resolve(data, '../../../worker/lib/countries.generated.ts')], bundle: true, format: 'esm', write: false });
const { COUNTRY_LIST: registry } = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`);
const astray = registry.filter((c) => away(c.centroid, c.iso2) > 1500);
check('every country has its marker on its own ground', astray.length === 0, astray.map((c) => `${c.name} (${whose(c.centroid)})`).join(', ') || `${registry.length} countries`);

const capitals = load('near/cities.json').filter((row) => row[5]);
const abroad = capitals.filter(([, lon, lat, , iso2]) => away([lon, lat], iso2 === 'XK' ? '' : iso2) > 3000);
check('every capital is in its country', capitals.length > 180 && abroad.length === 0, abroad.map((c) => `${c[0]} (${c[4]}), ${Math.round(away([c[1], c[2]], c[4]))} m away`).join(', ') || `${capitals.length} capitals`);

console.log('\nBorders close up');
const near = readdirSync(resolve(data, 'near')).filter((f) => /^-?\d+_-?\d+\.json$/.test(f));
const lines = [];
let outside = 0;
for (const file of near) {
  const [west, south] = file.replace('.json', '').split('_').map(Number);
  const square = load(`near/${file}`);
  for (const [owners, disputed, steps] of square.lines) {
    const line = walk(steps, square.precision ?? 1e5);
    // A stretch belongs to the square its middle is in, so the ends may reach out by half of one.
    outside = Math.max(outside, ...line.map(([x, y]) => Math.max(west - x, x - west - 10, south - y, y - south - 10)));
    lines.push({ owners: owners.join('-'), disputed, line });
  }
}
check('lines are in the square they are read with', outside < 0.15, `${near.length} squares, ${lines.length} lines, ${outside.toFixed(3)}° outside at most`);

const ends = new Map();
for (const { owners, line } of lines) {
  for (const p of [line[0], line.at(-1)]) {
    const key = p.map((v) => v.toFixed(5)).join();
    const end = ends.get(key) ?? ends.set(key, { at: p, count: 0, owners: new Set() }).get(key);
    end.count++;
    owners.split('-').filter(Boolean).forEach((o) => end.owners.add(o));
  }
}
const loose = [...ends.values()].filter((e) => e.count === 1).length;
// Where borders reach the sea, and no more: it was 9,250 when stretches were missing.
check('borders join up', loose < 800, `${loose} ends that meet no other`);

/** Points where three countries meet, by Wikidata. */
const CORNERS = [
  ['AT CZ SK', 16.9403, 48.6167], ['BE DE LU', 6.1378, 50.1298], ['PL SK UA', 22.5654, 49.0887], ['EE LV RU', 27.3516, 57.5182],
  ['FI NO SE', 20.5486, 69.06], ['IQ IR TR', 44.7843, 37.1439], ['CN KG KZ', 80.1744, 42.2108], ['CN LA MM', 101.1475, 21.562],
  ['OM SA YE', 52, 19], ['AE OM SA', 55.2114, 22.7055], ['EG LY SD', 25, 22], ['DZ LY NE', 11.9973, 23.5172], ['DZ ML NE', 4.2667, 19.1441],
  ['AT HU SI', 16.1137, 46.869], ['BI RW TZ', 30.5436, -2.413], ['BW ZM ZW', 25.263, -17.7914], ['BZ GT MX', -89.152, 17.8151],
  ['AR BR PY', -54.5931, -25.5925],
];
const junctions = [...ends.values()].filter((e) => e.owners.size > 2);
const offs = CORNERS.map(([names, lon, lat]) => {
  const own = junctions.filter((e) => names.split(' ').every((n) => e.owners.has(n)));
  return [names, Math.round(Math.min(...own.map((e) => metres(e.at, [lon, lat]))))];
});
check('three countries meet where they do', offs.every(([, off]) => off < 150), offs.map(([names, off]) => `${names} ${off} m`).join(', '));

/** Kilometres, by Wikidata. Ones that follow no river, whose every bend would count. */
const LENGTHS = {
  'NO-SE': 1619, 'CH-FR': 573, 'AE-SA': 457, 'EH-MR': 1561, 'NA-ZA': 967, 'EG-LY': 1115, 'LY-SD': 383, 'DZ-LY': 982, 'MN-RU': 3485,
  'CN-MN': 4677, 'IQ-SA': 811, 'BF-NE': 628, 'DE-LU': 138, 'KE-TZ': 769, 'KE-SO': 682, 'IT-SM': 39, 'MX-US': 3141, 'AR-BR': 1261,
  'PL-UA': 526, 'LT-LV': 588, 'IN-PK': 2912, 'FI-NO': 736, 'DZ-ML': 1376, 'ET-SO': 1600,
};
const lengths = {};
for (const { owners, line } of lines) lengths[owners] = (lengths[owners] ?? 0) + lengthOf(line);
const wrong = Object.entries(LENGTHS).filter(([pair, km]) => Math.abs((lengths[pair] ?? 0) / km - 1) > 0.07);
check('borders are as long as they are said to be', wrong.length === 0, wrong.map(([pair, km]) => `${pair} ${Math.round(lengths[pair] ?? 0)} for ${km} km`).join(', ') || `${Object.keys(LENGTHS).length} borders, within 7%`);
for (const pair of ['IN-PK', 'EH-MA', 'IL-PS', 'KE-SS']) check(`${pair} is dashed`, lines.some((l) => l.owners === pair && l.disputed));

console.log(failures ? `\n${failures} failed` : '\nAll passed');
exit(failures ? 1 : 0);
