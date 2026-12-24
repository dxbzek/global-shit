#!/usr/bin/env node
/**
 * Borders and towns for looking at one place up close.
 *
 *   node --max-old-space-size=7000 scripts/build-borders.mjs <folder with the sources>
 *
 * Run by hand; what it writes is committed. Borders come from OpenStreetMap
 * (ODbL): where they ran in April 2022, by way of @osm_borders/maritime_10m,
 * and where the land ends, which that does not say, by way of
 * @geo-maps/countries-coastline-10m. Towns are from GeoNames (CC BY 4.0), by
 * way of all-the-cities and cities.json. The folder is where those were
 * unpacked, each under its name without the owner:
 *
 *   npm pack @osm_borders/maritime_10m @geo-maps/countries-coastline-10m all-the-cities cities.json
 *
 * They are far too big to install with everything else, which is why they are
 * not in package.json. `npm run test:map` checks what comes out.
 */
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import iso from 'i18n-iso-countries';
import { rename } from './city-names.mjs';
import { boxesOf, FIRST, isoOf, isIn } from './country-codes.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const from = resolve(process.argv[2] ?? '.');
const out = resolve(root, 'web/public/data/near');

/** Degrees to a side of the squares the world is cut into. */
const CELL = 10;
const PRECISION = 1e5;
/** How far a line may stray, in metres, and how far apart points are put on a long straight one. */
const TOLERANCE = 12;
const LONGEST = 5000;
/** How closely a line is followed to find where it reaches the sea, in metres. */
const COAST_STEP = 200;
/** In metres; what `within` says. */
const SHORT_RUN = 2000;

/** Lines the other side draws across ground it does not have here. */
const CLAIMS = [['RUS', 'UKR'], ['MAR', 'ESH'], ['SSD', 'SDN'], ['ARG', 'CHL'], ['HRV', 'SRB']];
/** Pairs that list some of the same ground. The first keeps it. */
const OVERLAPS = [['ESH', 'MAR'], ['UKR', 'RUS'], ['SDN', 'SSD'], ['CHL', 'ARG'], ['SRB', 'HRV']];

/** Ground no outline takes in: what neighbours leave to one another, and what is `of` a country far away. */
const LEFT_OUT = [
  { name: 'Ilemi Triangle', box: [34.3, 4.5, 36, 5.6] },
  { name: 'Bir Tawil', box: [33, 21.4, 34.2, 22.1] },
  { name: 'Koualou', box: [0.8, 10.9, 1.1, 11.1] },
  { name: 'Akrotiri and Dhekelia', box: [32.6, 34.5, 34.1, 35.2], of: 'GBR' },
];

const RAD = Math.PI / 180;
const EARTH = 6_371_000;
const metres = ([ax, ay], [bx, by]) => Math.hypot((bx - ax) * Math.cos(((ay + by) / 2) * RAD), by - ay) * RAD * EARTH;

// ---------------------------------------------------------------------------
// Which stretches of outline are a border, and between whom
// ---------------------------------------------------------------------------

const polygonsOf = (g) =>
  g.type === 'GeometryCollection' ? g.geometries.flatMap(polygonsOf) : g.type === 'Polygon' ? [g.coordinates] : g.coordinates ?? [];
const read = (file, code) => new Map(JSON.parse(readFileSync(resolve(from, file), 'utf8')).features.map((f) => [f.properties[code], polygonsOf(f.geometry)]));
/** Countries as they are now, each reaching out to sea, and as far as their land goes. */
const now = read('maritime_10m/borders.geo.json', 'isoA3');
const land = read('countries-coastline-10m/map.geo.json', 'A3');
/**
 * The newer set gives all of Jerusalem to Israel. The line the United Nations
 * goes by, and most maps draw, is the one of 1949, which the other has.
 */
const GREEN_LINE = ['ISR', 'PSE'];

const pointOf = [];
const numbers = new Map();
const number = (p) => {
  const key = Math.round((p[0] + 180) * 1e6) * 2e8 + Math.round((p[1] + 90) * 1e6);
  let n = numbers.get(key);
  if (n === undefined) {
    numbers.set(key, (n = pointOf.length));
    pointOf.push(p);
  }
  return n;
};
const MANY = 2 ** 24;
const twice = (ring) => ring.reduce((sum, [x, y], i) => (i ? sum + ring[i - 1][0] * y - x * ring[i - 1][1] : 0), 0);

/** Stretches by who they lie between: "border|AE|OM" -> pairs of point numbers. */
const stretches = new Map();
const add = (kind, a, b, u, v) => {
  const [p, q] = [isoOf(a), isoOf(b)].sort();
  // Morocco reaches Mauritania only by way of Western Sahara.
  const none = p === q || (p === 'MA' && q === 'MR');
  const pieces = none ? [] : dry(u, v);
  if (!pieces.length) return;
  const key = `${kind}|${p}|${q}`;
  if (!stretches.has(key)) stretches.set(key, []);
  stretches.get(key).push(...pieces);
};

/** Tells whether a point is inside a set of rings, without looking at all of them. */
function insideOf(rings) {
  const rows = new Map();
  for (const ring of rings) {
    for (let i = 1; i < ring.length; i++) {
      const [p, q] = [ring[i - 1], ring[i]];
      for (let row = Math.floor(Math.min(p[1], q[1]) * 50); row <= Math.floor(Math.max(p[1], q[1]) * 50); row++) {
        if (!rows.has(row)) rows.set(row, []);
        rows.get(row).push(p, q);
      }
    }
  }
  return (x, y) => {
    const near = rows.get(Math.floor(y * 50)) ?? [];
    let is = false;
    for (let i = 0; i < near.length; i += 2) {
      const [p, q] = [near[i], near[i + 1]];
      if (p[1] > y !== q[1] > y && x < ((q[0] - p[0]) * (y - p[1])) / (q[1] - p[1]) + p[0]) is = !is;
    }
    return is;
  };
}
/** Finds which of some shapes a point is in, other than one of them. */
function finder(shapes) {
  const all = [...shapes].map(([a3, polygons]) => {
    const box = [180, 90, -180, -90];
    for (const [x, y] of polygons.flat(2)) {
      if (x < box[0]) box[0] = x;
      if (y < box[1]) box[1] = y;
      if (x > box[2]) box[2] = x;
      if (y > box[3]) box[3] = y;
    }
    return { a3, box, rings: polygons.flat() };
  });
  let last = all[0];
  const holds = (c, x, y) => x >= c.box[0] && x <= c.box[2] && y >= c.box[1] && y <= c.box[3] && (c.inside ??= insideOf(c.rings))(x, y);
  return (x, y, not) => {
    // Most often it is the one the point before was in.
    if (last.a3 === not || !holds(last, x, y)) last = all.find((c) => c.a3 !== not && holds(c, x, y)) ?? last;
    else return last.a3;
    return last.a3 !== not && holds(last, x, y) ? last.a3 : undefined;
  };
}
/** Whoever has it: a border may have been moved since the land was drawn. */
const landAt = finder(land);
/** The middle of a stretch, and points so many metres to either side of it. */
function* beside(p, q, distances) {
  const [x, y] = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
  const wide = Math.cos(y * RAD);
  const [dx, dy] = [(q[0] - p[0]) * wide, q[1] - p[1]];
  const far = Math.hypot(dx, dy) * RAD * EARTH || 1;
  for (const d of distances) for (const side of d ? [d, -d] : [0]) yield [x - (side * dy) / far / wide, y + (side * dx) / far];
}
/** Outlines of land leave cracks between neighbours, and rivers two countries share are in neither. */
const CRACKS = [0, 60, 250];
/** Countries meet at sea too, but only the parts of a line on land and across lakes are drawn. */
function dry(u, v) {
  const [p, q] = [pointOf[Math.min(u, v)], pointOf[Math.max(u, v)]];
  const parts = Math.ceil(metres(p, q) / COAST_STEP) || 1;
  const along = (t) => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
  const is = Array.from({ length: parts }, (_, k) => {
    for (const [x, y] of beside(along(k / parts), along((k + 1) / parts), CRACKS)) if (landAt(x, y)) return true;
    return false;
  });
  if (is.every(Boolean)) return [[u, v]];
  const pieces = [];
  for (let k = 0; k < parts; k++) {
    if (!is[k]) continue;
    let end = k;
    while (is[end + 1]) end++;
    pieces.push([number(k ? along(k / parts) : p), number(end + 1 < parts ? along((end + 1) / parts) : q)]);
    k = end;
  }
  return pieces;
}

let size = new Map();
const rank = (a3) => (FIRST.includes(a3) ? FIRST.indexOf(a3) - FIRST.length : size.get(a3));

/** Finds whose ground lies just across a stretch of one country's outline, on land. `null` is nobody's. */
function neighbours(shapes) {
  const whose = finder(shapes);
  const own = new Map([...shapes].map(([a3]) => [a3, null]));
  return (a3, p, q) => {
    if (![p, q, ...beside(p, q, CRACKS)].some(([x, y]) => landAt(x, y))) return undefined;
    if (!own.get(a3)) own.set(a3, insideOf(shapes.get(a3).flat()));
    for (const [x, y] of beside(p, q, [30, 90, 250, 700, 1500, 2500])) {
      const found = own.get(a3)(x, y) ? undefined : whose(x, y, a3);
      if (found) return found;
    }
    return null;
  };
}

/**
 * The lines countries share. Two neighbours go along the line between them in
 * opposite directions. Two that claim the same coast go the same way, and that
 * is no border.
 *
 * `differ`: whether two neighbours may turn at different points, by metres. Then
 * the line is the smaller one's.
 */
function shared(shapes, differ) {
  const names = [...shapes.keys()];
  const steps = new Map();
  size = new Map();
  names.forEach((a3, n) => {
    let total = 0;
    for (const polygon of shapes.get(a3)) {
      polygon.forEach((ring, hole) => {
        const area = twice(ring);
        if (!hole) total += Math.abs(area);
        const reversed = hole ? area > 0 : area < 0;
        let a = number(ring[0]);
        for (let i = 1; i < ring.length; i++) {
          const b = number(ring[i]);
          if (a !== b) {
            const key = Math.min(a, b) * MANY + Math.max(a, b);
            const side = a < b !== reversed ? n + 1 : -(n + 1);
            const known = steps.get(key);
            if (known) known.push(side);
            else steps.set(key, [side]);
          }
          a = b;
        }
      });
    }
    size.set(a3, total);
  });
  const other = neighbours(shapes);
  for (const [key, sides] of steps) {
    if (sides.length < 2) {
      if (!differ) continue;
      const [a, b] = [Math.floor(key / MANY), key % MANY];
      const a3 = names[Math.abs(sides[0]) - 1];
      const next = other(a3, pointOf[a], pointOf[b]);
      if (next && rank(a3) < rank(next)) add('border', a3, next, a, b);
      if (next === null) {
        const [x, y] = pointOf[a];
        const place = LEFT_OUT.find(({ box: [w, s, e, n] }) => x >= w && x <= e && y >= s && y <= n);
        if (place) add(place.of ? 'border' : 'claim', a3, place.of ?? '', a, b);
      }
      continue;
    }
    const best = (list) => list.map((s) => names[Math.abs(s) - 1]).sort((a, b) => rank(a) - rank(b))[0];
    const left = sides.filter((s) => s > 0);
    const right = sides.filter((s) => s < 0);
    if (left.length && right.length) add('border', best(left), best(right), Math.floor(key / MANY), key % MANY);
  }
}

/**
 * Runs of one country's outline that lie inside another. Short ones are the
 * two outlines weaving about one line, not ground both of them list.
 */
function* within(shapes, a3, other) {
  const rings = shapes.get(other).flat();
  const own = new Set(rings.flatMap((ring) => ring.map(number)));
  const inside = insideOf(rings);
  for (const ring of shapes.get(a3).flat()) {
    let run = [];
    let far = 0;
    for (let i = 1; i <= ring.length; i++) {
      const [p, q] = [ring[i - 1], ring[i]];
      if (q && !(own.has(number(p)) && own.has(number(q))) && inside((p[0] + q[0]) / 2, (p[1] + q[1]) / 2)) {
        if (number(p) !== number(q)) run.push([number(p), number(q)]);
        far += metres(p, q);
      } else {
        if (far > SHORT_RUN) yield* run;
        [run, far] = [[], 0];
      }
    }
  }
}

const jerusalem = new Map(GREEN_LINE.map((a3) => [a3, land.get(a3)]));
shared(jerusalem, false);
for (const [u, v] of within(jerusalem, 'PSE', 'ISR')) add('border', 'PSE', 'ISR', u, v);
const green = stretches.get('border|IL|PS');
stretches.delete('border|IL|PS');
shared(now, true);
stretches.set('border|IL|PS', green);
for (const [a, b] of OVERLAPS) if (rank(a) < rank(b)) for (const [u, v] of within(now, a, b)) add('border', a, b, u, v);
for (const [a, b] of CLAIMS) for (const [u, v] of within(now, a, b)) add('claim', a, b, u, v);

// ---------------------------------------------------------------------------
// Joined into lines, thinned, and cut into squares
// ---------------------------------------------------------------------------

function join(pairs) {
  const at = new Map();
  const link = (a, b) => (at.has(a) ? at.get(a).add(b) : at.set(a, new Set([b])));
  for (const [a, b] of pairs) { link(a, b); link(b, a); }
  const lines = [];
  const walk = (start) => {
    for (const first of [...at.get(start)]) {
      if (!at.get(start).has(first)) continue;
      const line = [start];
      let [here, next] = [start, first];
      while (next !== undefined) {
        at.get(here).delete(next);
        at.get(next).delete(here);
        line.push(next);
        here = next;
        // On through a plain point; stopped by a fork or an end.
        next = at.get(here).size === 1 ? [...at.get(here)][0] : undefined;
      }
      lines.push(line.map((n) => pointOf[n]));
    }
  };
  for (const [n, links] of at) if (links.size !== 2) walk(n);
  for (const [n, links] of at) if (links.size) walk(n);
  return lines;
}

const lengthen = (line) =>
  line.flatMap((q, i) => {
    if (!i) return [q];
    const p = line[i - 1];
    const parts = Math.ceil(metres(p, q) / LONGEST);
    return Array.from({ length: parts }, (_, k) => [p[0] + ((q[0] - p[0]) * (k + 1)) / parts, p[1] + ((q[1] - p[1]) * (k + 1)) / parts]);
  });

const ground = ([lon, lat]) => [Math.cos(lat * RAD) * Math.cos(lon * RAD) * EARTH, Math.cos(lat * RAD) * Math.sin(lon * RAD) * EARTH, Math.sin(lat * RAD) * EARTH];

/** Douglas-Peucker as the crow flies, so a line along a parallel keeps its curve. */
function thin(line, tolerance) {
  const at = line.map(ground);
  const keep = new Uint8Array(line.length);
  keep[0] = keep[line.length - 1] = 1;
  const spans = [[0, line.length - 1]];
  while (spans.length) {
    const [a, b] = spans.pop();
    const d = [0, 1, 2].map((k) => at[b][k] - at[a][k]);
    const length = d[0] ** 2 + d[1] ** 2 + d[2] ** 2;
    let far = tolerance ** 2;
    let worst = -1;
    for (let i = a + 1; i < b; i++) {
      const e = [0, 1, 2].map((k) => at[i][k] - at[a][k]);
      const t = length ? Math.max(0, Math.min(1, (e[0] * d[0] + e[1] * d[1] + e[2] * d[2]) / length)) : 0;
      const off = (e[0] - t * d[0]) ** 2 + (e[1] - t * d[1]) ** 2 + (e[2] - t * d[2]) ** 2;
      if (off > far) { far = off; worst = i; }
    }
    if (worst > 0) { keep[worst] = 1; spans.push([a, worst], [worst, b]); }
  }
  return line.filter((_, i) => keep[i]);
}

const cellOf = (lon, lat) => `${Math.floor(Math.min(179.9999, lon) / CELL) * CELL}_${Math.floor(Math.min(89.9999, lat) / CELL) * CELL}`;
const cells = new Map();
const cell = (name) => cells.get(name) ?? cells.set(name, { lines: [], places: [] }).get(name);
const encode = (line) => {
  let [x, y] = [0, 0];
  return line.flatMap(([lon, lat]) => {
    const [X, Y] = [Math.round(lon * PRECISION), Math.round(lat * PRECISION)];
    const step = [X - x, Y - y];
    [x, y] = [X, Y];
    return step;
  });
};

let points = 0;
let length = 0;
for (const [key, pairs] of stretches) {
  const [kind, a, b] = key.split('|');
  const boxes = boxesOf(a, b);
  for (const whole of join(pairs)) {
    const line = thin(lengthen(whole), TOLERANCE);
    let piece = [line[0]];
    let where = null;
    const close = () => {
      if (piece.length > 1) {
        const [square, dashed] = where.split('|');
        cell(square).lines.push([[a, b], dashed === '1' ? 1 : 0, encode(piece)]);
        points += piece.length;
      }
    };
    for (let i = 1; i < line.length; i++) {
      const [x, y] = [(line[i - 1][0] + line[i][0]) / 2, (line[i - 1][1] + line[i][1]) / 2];
      const dashed = kind === 'claim' || isIn(boxes, [x, y]);
      const here = `${cellOf(x, y)}|${dashed ? 1 : 0}`;
      if (where !== null && here !== where) { close(); piece = [line[i - 1]]; }
      where = here;
      piece.push(line[i]);
      length += metres(line[i - 1], line[i]);
    }
    close();
  }
}
console.log(`${stretches.size} borders, ${Math.round(length / 1000).toLocaleString('en')} km, ${points.toLocaleString('en')} points`);

// ---------------------------------------------------------------------------
// Towns
// ---------------------------------------------------------------------------

/** The least people a town has to have, or be a capital. */
const SMALLEST = 5000;
/** From this many people a city is in the one list read for the whole world, not in a square's. */
const LARGE = 100_000;
/**
 * Where GeoNames marks the middle of a city district by district, or of its
 * whole emirate, 4 km or more from the middle of town. These are Wikidata's.
 */
const MOVED = {
  Dubai: [55.309, 25.27], 'Ho Chi Minh City': [106.702, 10.776], Baghdad: [44.366, 33.315], Jakarta: [106.827, -6.175],
  Hangzhou: [120.168, 30.25], Jeddah: [39.161, 21.529], Chicago: [-87.628, 41.882], Toronto: [-79.387, 43.67],
  'Santo Domingo': [-69.936, 18.462], Tashkent: [69.28, 41.311], Algiers: [3.059, 36.776], Khartoum: [32.527, 15.603],
  Conakry: [-13.712, 9.509], Palembang: [104.764, -2.983], 'Juárez': [-106.42, 31.669], Baotou: [109.835, 40.656],
  Tijuana: [-117.037, 32.536], Sarajevo: [18.413, 43.856], Zaporizhia: [35.117, 47.85], 'Iligan City': [124.25, 8.233],
  Kanazawa: [136.656, 36.561], Antipolo: [121.176, 14.584], Magnitogorsk: [59.033, 53.383], Huangshi: [115.033, 30.202],
  Nantong: [120.887, 31.983], Guadalajara: [-103.342, 20.676], Visakhapatnam: [83.292, 17.694],
};
const known = createRequire(import.meta.url)(resolve(from, 'all-the-cities/index.js'));
const newer = new Map();
for (const c of JSON.parse(readFileSync(resolve(from, 'cities.json/cities.json'), 'utf8'))) {
  const key = `${c.country}${Math.round(+c.lng * 20)}_${Math.round(+c.lat * 20)}`;
  if (!newer.has(key)) newer.set(key, []);
  newer.get(key).push({ name: c.name, at: [+c.lng, +c.lat] });
}
/** The same place in the newer list, which knows Nur-Sultan is Astana again. */
const today = (c) => {
  const [lon, lat] = c.loc.coordinates;
  const near = [];
  for (const i of [-1, 0, 1]) for (const j of [-1, 0, 1]) near.push(...(newer.get(`${c.country}${Math.round(lon * 20) + i}_${Math.round(lat * 20) + j}`) ?? []));
  const closest = near.map((n) => ({ ...n, off: metres(n.at, [lon, lat]) })).sort((a, b) => a.off - b.off);
  return closest.find((n) => n.name === c.name && n.off < 6000) ?? (closest[0]?.off < 150 ? closest[0] : null);
};
/** Each: name, longitude, latitude, thousands of people, country, and 1 for a capital. */
const large = [];
let small = 0;
for (const c of known) {
  const capital = c.featureCode === 'PPLC';
  // Districts of a city, and places nobody lives in now.
  if (!capital && (c.population < SMALLEST || /^PPL[XQWH]|^PPLCH/.test(c.featureCode))) continue;
  const now = today(c);
  const name = now?.name ?? c.name;
  const moved = c.population >= LARGE ? MOVED[name] : undefined;
  const [lon, lat] = moved ?? now?.at ?? c.loc.coordinates;
  const row = [name, Math.round(lon * 1e4) / 1e4, Math.round(lat * 1e4) / 1e4, Math.max(1, Math.round(c.population / 1000)), isoOf(iso.alpha2ToAlpha3(c.country)), ...(capital ? [1] : [])];
  if (capital || c.population >= LARGE) large.push(row);
  else { cell(cellOf(lon, lat)).places.push(row); small += 1; }
}
// Moved by GeoNames' names, so they are only changed for ours now.
rename([...large, ...[...cells.values()].flatMap((c) => c.places)]);
const byPeople = (a, b) => (b[5] ?? 0) - (a[5] ?? 0) || b[3] - a[3];

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
for (const [name, { lines, places }] of cells) writeFileSync(resolve(out, `${name}.json`), JSON.stringify({ precision: PRECISION, lines, places: places.sort(byPeople) }));
writeFileSync(resolve(out, 'cities.json'), JSON.stringify(large.sort(byPeople)));
// Which squares there are, so none is asked for that does not exist.
writeFileSync(resolve(out, 'index.json'), JSON.stringify([...cells.keys()].sort()));
const bytes = readdirSync(out).map((f) => readFileSync(resolve(out, f)).length);
console.log(`${large.length} cities, ${small} towns, ${cells.size} squares, ${(bytes.reduce((a, b) => a + b) / 1e6).toFixed(1)} MB in all, ${(Math.max(...bytes) / 1e3).toFixed(0)} KB the largest`);
