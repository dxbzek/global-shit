#!/usr/bin/env node
/**
 * Whether what the globe draws of the countries is right, and stays small.
 *
 *   npm run test:shapes
 *
 * The colours have to cover each country once and nothing else, the lines have
 * to run where the map has them, and all of it has to fit in the little room a
 * phone gives a page: the first way of drawing it took 600 MB, and phones closed
 * the page. Also what the page asks of a phone that did.
 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { exit } from 'node:process';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const load = async (file) => {
  const { outputFiles } = await build({ entryPoints: [resolve(root, file)], write: false, format: 'esm', bundle: true, logLevel: 'error' });
  return import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString('base64')}`);
};
const { makeLevel, finder, outlineOf, onGlobe, lineShape } = await load('web/src/shapes.ts');
const { takeStock } = await load('web/src/steady.ts');

let failures = 0;
const check = (name, ok, detail = '') => {
  if (!ok) failures++;
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? `: ${detail}` : ''}`);
};

/** As the page asks for them (land.ts). */
const LEVELS = [
  ['world.json', [{ afar: true, dash: 0.385 }, { dash: 0.22 }], 7],
  ['world-close.json', [{ dash: 0.0735 }], 26],
];
const EARTH = 6_371_000;
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const minus = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
/** Metres from a place to the nearest line drawn. */
const nearest = ({ points }, at) => {
  let best = Infinity;
  for (let i = 4; i < points.length; i += 4) {
    if (points[i - 1] < 0 || points[i + 3] < 0) continue;
    const a = [points[i - 4], points[i - 3], points[i - 2]];
    const along = minus([points[i], points[i + 1], points[i + 2]], a);
    const off = minus(at, a);
    const t = Math.max(0, Math.min(1, dot(off, along) / dot(along, along)));
    best = Math.min(best, Math.hypot(...minus(off, along.map((v) => v * t))));
  }
  return best;
};

for (const [file, drawn, most] of LEVELS) {
  console.log(file);
  const level = makeLevel(JSON.parse(readFileSync(resolve(root, 'web/public/data', file), 'utf8')), drawn);
  const { fill, lines, rings } = level;
  const lists = [fill.points, fill.corners, rings.points, ...lines.map((l) => l.points)];
  const mb = lists.reduce((sum, l) => sum + l.byteLength, 0) / 1e6;
  check(`takes no more than ${most} MB`, mb <= most, `${mb.toFixed(1)} MB`);
  check('every number is one', lists.every((l) => l.every(Number.isFinite)));

  // A piece that is inside out on the globe lies over its neighbours, and the colour is laid on twice in a thin line.
  let folded = 0;
  let widest = 0;
  for (let t = 0; t < fill.corners.length; t += 3) {
    const [p, q, r] = [0, 1, 2].map((k) => [0, 1, 2].map((n) => fill.points[fill.corners[t + k] * 4 + n]));
    const normal = cross(minus(q, p), minus(r, p));
    // As seen from above, and from the back.
    const width = -dot(normal, p) / Math.hypot(...p) / Math.max(...[minus(q, p), minus(r, q), minus(p, r)].map((v) => Math.hypot(...v)));
    if (width > 10) folded++;
    widest = Math.max(widest, width);
  }
  check('no piece of a colour lies over another', !folded, `${folded} do, by ${Math.round(widest)} m at most`);

  // What is out of view is left out part by part, so a part must say truly how far it reaches.
  const parted = (parts, count, placeAt) => {
    let next = 0;
    for (const { from, to, ball: [x, y, z, reach] } of parts) {
      if (from !== next || to <= from) return false;
      next = to;
      for (let i = from; i < to; i++) {
        const at = placeAt(i);
        if (at && Math.hypot(at[0] - x, at[1] - y, at[2] - z) > reach + 5) return false;
      }
    }
    return next === count;
  };
  check('no part of the colours is left out where it can be seen', fill.parts.length > 20 && parted(fill.parts, fill.corners.length, (i) => [0, 1, 2].map((k) => fill.points[fill.corners[i] * 4 + k])));
  check(
    'nor any part of the lines',
    lines.every((l) => l.parts.length > 20 && parted(l.parts, l.points.length / 4, (i) => (l.points[i * 4 + 3] < 0 ? null : [0, 1, 2].map((k) => l.points[i * 4 + k] + l.middle[k])))),
  );

  // Which countries' colours lie over a place, found the hard way: every triangle the line from the middle of the Earth goes through.
  const boxes = new Float32Array(fill.corners.length * 2);
  const corner = (n) => { const i = fill.corners[n] * 4; return [fill.points[i], fill.points[i + 1], fill.points[i + 2]]; };
  for (let t = 0; t < fill.corners.length; t += 3) {
    const three = [corner(t), corner(t + 1), corner(t + 2)];
    for (let k = 0; k < 3; k++) {
      boxes[t * 2 + k] = Math.min(...three.map((p) => p[k])) / EARTH - 0.004;
      boxes[t * 2 + 3 + k] = Math.max(...three.map((p) => p[k])) / EARTH + 0.004;
    }
  }
  const over = (at) => {
    const way = at.map((v) => v / Math.hypot(...at));
    const found = [];
    for (let t = 0; t < fill.corners.length; t += 3) {
      const b = t * 2;
      if (way[0] < boxes[b] || way[0] > boxes[b + 3] || way[1] < boxes[b + 1] || way[1] > boxes[b + 4] || way[2] < boxes[b + 2] || way[2] > boxes[b + 5]) continue;
      const [p, q, r] = [corner(t), corner(t + 1), corner(t + 2)];
      const sides = [dot(cross(p, q), way), dot(cross(q, r), way), dot(cross(r, p), way)];
      if (dot(p, way) > 0 && (sides.every((s) => s > 0) || sides.every((s) => s < 0))) found.push(fill.owners[fill.points[fill.corners[t] * 4 + 3]][0]);
    }
    return found;
  };
  const whose = finder(rings);
  const wrong = [];
  let land = 0;
  let places = 0;
  // Spread evenly, and the same every time.
  const COUNT = 2600;
  for (let n = 0; n < COUNT; n++) {
    const lat = Math.asin(1 - (2 * n + 1) / COUNT) / (Math.PI / 180);
    const lon = ((n * 137.50776) % 360) - 180;
    // Right at a border the two may differ by the thickness of the pen.
    const around = [[0, 0], [0.15, 0], [-0.15, 0], [0, 0.15], [0, -0.15]].map(([x, y]) => whose(Math.max(-180, Math.min(180, lon + x / Math.cos((lat * Math.PI) / 180))), lat + y));
    if (new Set(around).size > 1) continue;
    places++;
    const expected = around[0];
    if (expected) land++;
    const found = over(onGlobe(lon, lat));
    if (found.join() !== (expected ?? '')) wrong.push(`${lat.toFixed(1)},${lon.toFixed(1)} is ${expected ?? 'sea'}, drawn ${found.join('+') || 'nothing'}`);
  }
  check('every country is coloured once, all over, and nothing else is', !wrong.length && land > 600, `${wrong.length} of ${places} wrong ${wrong.slice(0, 4).join('; ')}`);
  check('the south pole is in Antarctica', whose(20, -89) === 'AQ' && over(onGlobe(20, -89)).join() === 'AQ', String(over(onGlobe(20, -89))));

  for (const [n, line] of lines.entries()) {
    const which = lines.length > 1 && n === 0 ? 'from far off' : 'from nearer';
    const off = nearest(line, onGlobe(-109, 49));
    check(`the border along the 49th parallel is on it ${which}`, off < 1500, `${Math.round(off)} m away`);
    let runs = 0;
    let broken = 0;
    for (let i = 3, inside = 0; i < line.points.length; i += 4) {
      const whoseIs = line.points[i];
      if (whoseIs < 0) {
        // A run ends as it began, with a point that is nobody's.
        if (inside === 1) broken++;
        if (inside > 1) runs++;
        inside = 0;
      } else {
        inside++;
        if (!line.owners[whoseIs]) broken++;
      }
    }
    check(`every line has two ends and an owner ${which}`, !broken && runs > 1000, `${runs} lines`);
  }
  for (const [iso2, least] of [['CA', 40], ['VA', 1], ['TV', 1], ['MV', 10]]) {
    const outline = outlineOf(rings, iso2, lines.length > 1 ? 0.085 : 0.018);
    check(`${iso2} has an outline`, outline.length >= least && outline.every((ring) => ring.length > 1) && outline.filter((ring) => ring.length > 3).length >= least, `${outline.length} rings`);
    const rough = outlineOf(rings, iso2, 0).reduce((n, ring) => n + ring.length, 0);
    check(`and ${iso2}'s has no more points than its coast`, outline.reduce((n, ring) => n + ring.length, 0) <= rough);
  }
}

console.log('a link to a country');
{
  const { COUNTRY_LIST } = await load('worker/lib/countries.generated.ts');
  const sizes = [...COUNTRY_LIST.map((c) => c.iso2), 'world'].map((id) => {
    const file = resolve(root, `web/public/share/${id}.jpg`);
    return [id, existsSync(file) ? statSync(file).size : 0];
  });
  const none = sizes.filter(([, size]) => !size).map(([id]) => id);
  check('every country has its picture', !none.length, none.join(' ') || `${sizes.length}`);
  // WhatsApp leaves out a picture that is much larger.
  const large = sizes.filter(([, size]) => size > 250_000).map(([id]) => id);
  check('and none is too large to be shown', !large.length, large.join(' ') || `${Math.round(Math.max(...sizes.map(([, size]) => size)) / 1024)} KB at most`);
  const frames = Object.fromEntries(COUNTRY_LIST.map((c) => [c.iso2, c.bbox]));
  const holds = (id, lon, lat) => {
    const [west, south, east, north] = frames[id];
    return lat >= south && lat <= north && (lon - west + 360) % 360 <= (east - west + 360) % 360;
  };
  const cities = [['JP', 141.35, 43.06], ['JP', 130.55, 31.6], ['NZ', 174.76, -36.85], ['NZ', 168.66, -45.03], ['MY', 101.69, 3.14], ['MY', 116.07, 5.98],
    ['ID', 106.85, -6.21], ['ID', 140.7, -2.53], ['PH', 125.6, 7.07], ['DK', 12.57, 55.68], ['GR', 25.14, 35.34], ['FJ', 178.44, -18.14], ['RU', 177.5, 64.73]];
  const out = cities.filter((c) => !holds(...c)).map(([id, lon, lat]) => `${id} ${lon},${lat}`);
  check('a country is looked at whole, not only its largest island', !out.length, out.join('; '));
  check('but without what lies an ocean away', !holds('FR', -52.33, 4.92) && !holds('US', -157.86, 21.31));
}

console.log('one line');
const ring = lineShape([{ line: [[0, 0], [1, 0], [1, 1], [0, 0]], owners: ['FR'] }]).points;
check('a ring goes on where it began', Math.abs(ring[0] - ring[3 * 4]) < 1 && Math.abs(ring[1] - ring[3 * 4 + 1]) < 1 && Math.abs(ring[5 * 4 + 1] - ring[2 * 4 + 1]) < 1);
check('points on top of each other are one', lineShape([{ line: [[0, 0], [0, 0], [1, 0], [1, 0]], owners: [] }]).points.length === 16);
check('a line that goes nowhere is none', lineShape([{ line: [[5, 5], [5, 5]], owners: [] }]).points.length === 0);

console.log('after a phone closed the page');
const DAY = 24 * 60 * 60_000;
const T = 1e12;
check('a first visit gets everything', takeStock(null, false, T).less === 0);
const once = takeStock(null, true, T);
check('closed once, the globe is lighter', once.less === 1);
check('and stays so on the next visit', takeStock(once, false, T + 60_000).less === 1);
const twice = takeStock(once, true, T + 60_000);
check('closed again, there is none', twice.less === 2 && takeStock(twice, false, T + 120_000).less === 2);
check('it never goes past that', takeStock(twice, true, T + 180_000).less === 2);
const later = takeStock(twice, false, T + 2 * DAY);
check('a day later it is tried again, lighter', later.less === 1);
check('and a day after that, whole', takeStock(later, false, T + 4 * DAY).less === 0);

console.log(failures ? `\n${failures} failed` : '\nall passed');
exit(failures ? 1 : 0);
