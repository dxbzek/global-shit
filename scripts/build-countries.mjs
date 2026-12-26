// Generates the country registry: names, capitals, and where each country lies.
// Sources: the shapes scripts/build-shapes.mjs made from OpenStreetMap,
// i18n-iso-countries (ISO 3166), countries-list (capital + continent). Nothing here is hand-authored except
// scripts/aliases.json, which holds name variants used for article matching.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import iso from 'i18n-iso-countries';
import { countries as cl, continents } from 'countries-list';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const aliases = JSON.parse(readFileSync(resolve(root, 'scripts/aliases.json'), 'utf8'));

const ringArea = (ring) => {
  let a = 0;
  for (let i = 0, n = ring.length; i < n; i++) {
    const [x1, y1] = ring[i];
    const [x2, y2] = ring[(i + 1) % n];
    a += x1 * y2 - x2 * y1;
  }
  return Math.abs(a / 2);
};

const ringCentroid = (ring) => {
  let cx = 0, cy = 0, a = 0;
  for (let i = 0, n = ring.length; i < n; i++) {
    const [x1, y1] = ring[i];
    const [x2, y2] = ring[(i + 1) % n];
    const f = x1 * y2 - x2 * y1;
    a += f; cx += (x1 + x2) * f; cy += (y1 + y2) * f;
  }
  a *= 0.5;
  if (!a) {
    const s = ring.reduce((p, c) => [p[0] + c[0], p[1] + c[1]], [0, 0]);
    return [s[0] / ring.length, s[1] / ring.length];
  }
  return [cx / (6 * a), cy / (6 * a)];
};

/**
 * The shapes are cut at the 180th meridian. These are the pieces of a country
 * that go on from this one on the other side, moved next to it: without them
 * Russia ended before Chukotka and Fiji was half an island.
 */
const beyond = (polygon, polygons) => {
  const seam = (rings, sign) => rings[0].filter(([lon]) => lon * sign > 179.98).map(([, lat]) => lat);
  for (const sign of [1, -1]) {
    const here = seam(polygon, sign);
    if (here.length < 2) continue;
    const [south, north] = [Math.min(...here), Math.max(...here)];
    return polygons
      .filter((p) => seam(p, -sign).some((lat) => lat >= south && lat <= north))
      .map((p) => p.map((ring) => ring.map(([lon, lat]) => [lon + sign * 360, lat])));
  }
  return [];
};

/** Alaska and Svalbard: next to the country on the map, and not what anybody opens it to see. */
const FRAMED_WITHOUT = new Set(['US', 'NO']);

/**
 * The frame round a country: its largest piece, and every other of some size
 * that lies near. Japan is not only Honshu, nor Malaysia only Borneo, but France
 * is looked at without Guiana. A chain of islets counts its smaller ones too.
 */
const frameOf = (iso2, biggest, polygons) => {
  const box = (rings) => {
    const [lons, lats] = [0, 1].map((n) => rings.map((p) => p[n]));
    const [west, east] = [lons.reduce((a, b) => Math.min(a, b)), lons.reduce((a, b) => Math.max(a, b))];
    return [west, lats.reduce((a, b) => Math.min(a, b)), east, lats.reduce((a, b) => Math.max(a, b))];
  };
  let frame = box(biggest.flatMap(([outer]) => outer));
  if (FRAMED_WITHOUT.has(iso2)) return frame;
  const areas = polygons.map(([outer]) => ringArea(outer));
  const total = areas.reduce((a, b) => a + b, 0);
  const least = total * (Math.max(...areas) < total / 2 ? 0.01 : 0.03);
  let left = polygons.filter((_, i) => areas[i] >= least).map(([outer]) => box(outer));
  for (let grown = true; grown; ) {
    grown = false;
    left = left.filter(([west, south, east, north]) => {
      const turn = Math.round(((frame[0] + frame[2]) / 2 - (west + east) / 2) / 360) * 360;
      const [w, e] = [west + turn, east + turn];
      const k = Math.cos((((frame[1] + frame[3]) / 2) * Math.PI) / 180);
      const gap = Math.hypot(Math.max(0, w - frame[2], frame[0] - e) * k, Math.max(0, south - frame[3], frame[1] - north));
      if (gap > Math.max(2.5, Math.hypot((frame[2] - frame[0]) * k, frame[3] - frame[1]) * 0.6)) return true;
      frame = [Math.min(frame[0], w), Math.min(frame[1], south), Math.max(frame[2], e), Math.max(frame[3], north)];
      grown = true;
      return false;
    });
  }
  return frame;
};

const wrapLon = (lon) => ((((lon + 180) % 360) + 360) % 360) - 180;

/** Rings run the long way round a hole, so a point in one is outside. */
const inside = ([x, y], rings) => {
  let is = false;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [ax, ay] = ring[i], [bx, by] = ring[j];
      if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) is = !is;
    }
  }
  return is;
};

/** How far a point is from the nearest edge. */
const clearance = ([x, y], rings) => {
  const k = Math.cos((y * Math.PI) / 180);
  let best = Infinity;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const ax = (ring[i][0] - x) * k, ay = ring[i][1] - y, dx = (ring[j][0] - ring[i][0]) * k, dy = ring[j][1] - ring[i][1];
      const length = dx * dx + dy * dy;
      const t = length ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / length)) : 0;
      best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
    }
  }
  return best;
};

/**
 * Where a country's pin and name stand: its middle, or if that is a neighbour's
 * land or the sea, as with Croatia, the roomiest spot it has near there.
 */
const middle = (rings) => {
  const centre = ringCentroid(rings[0]);
  if (inside(centre, rings)) return centre;
  const lons = rings[0].map((p) => p[0]), lats = rings[0].map((p) => p[1]);
  const [west, east, south, north] = [Math.min(...lons), Math.max(...lons), Math.min(...lats), Math.max(...lats)];
  let best = centre, score = -Infinity;
  for (let i = 0; i <= 60; i++) {
    for (let j = 0; j <= 60; j++) {
      const p = [west + ((east - west) * i) / 60, south + ((north - south) * j) / 60];
      if (!inside(p, rings)) continue;
      const off = Math.hypot((p[0] - centre[0]) * Math.cos((p[1] * Math.PI) / 180), p[1] - centre[1]);
      const s = clearance(p, rings) - off * 0.15;
      if (s > score) { score = s; best = p; }
    }
  }
  return best;
};

/** The committed shapes, as polygons of rings by country. */
const readShapes = () => {
  const { precision, lines, shapes } = JSON.parse(readFileSync(resolve(root, 'web/public/data/world.json'), 'utf8'));
  const decoded = lines.map((steps) => {
    let x = 0, y = 0;
    return Array.from({ length: steps.length / 2 }, (_, i) => [(x += steps[i * 2]) / precision, (y += steps[i * 2 + 1]) / precision]);
  });
  const ring = (refs) => refs.flatMap((r) => (r < 0 ? decoded[~r].slice(1).reverse() : decoded[r].slice(0, -1)));
  return shapes.map(([iso2, polygons]) => [iso2, polygons.map((p) => p.map(ring))]);
};

const registry = {};
const describe = () => {
  for (const [a2, polygons] of readShapes()) {
    if (!a2) continue; // Kosovo, which has no ISO code.
    const isoNum = iso.alpha2ToNumeric(a2);
    const a3 = iso.alpha2ToAlpha3(a2);
    const meta = cl[a2] || {};
    const formalName = iso.getName(a2, 'en') || a2;
    // Shown to readers: "Russia", not "Russian Federation". Both are matched.
    const name = meta.name || formalName;
    const main = polygons.reduce((p, c) => (ringArea(c[0]) > ringArea(p[0]) ? c : p));
    const biggest = [main, ...(a2 === 'AQ' ? [] : beyond(main, polygons))];
    const [clon, clat] = middle(main);
    const [minLon, minLat, maxLon, maxLat] = frameOf(a2, biggest, a2 === 'AQ' ? [] : polygons);

    if (!registry[a2]) {
      const al = aliases[a2] || {};
      const names = [...new Set([formalName, meta.name, ...(al.alias || [])].filter(Boolean))];
      registry[a2] = {
        iso2: a2, iso3: a3, isoNum, name,
        capital: meta.capital || null,
        continent: meta.continent ? continents[meta.continent] : null,
        centroid: [Number(wrapLon(clon).toFixed(4)), Number(clat.toFixed(4))],
        // West is greater than east when the country crosses the antimeridian,
        // as GeoJSON specifies.
        bbox: [minLon < -180 ? wrapLon(minLon) : minLon, minLat, maxLon > 180 ? wrapLon(maxLon) : maxLon, maxLat].map((v) =>
          Number(v.toFixed(4)),
        ),
        areaRank: Number(polygons.reduce((s, [outer]) => s + ringArea(outer), 0).toFixed(4)),
        match: {
          names,
          demonyms: al.demonym || [],
        },
      };
    }
  }
};

console.log('Building the country registry...');
describe();

const out = resolve(root, 'worker/lib/countries.generated.ts');
writeFileSync(out, `// GENERATED by scripts/build-countries.mjs - do not edit.
// Reference geography only (ISO codes, names, capitals, centroids). No event data.
export interface CountryRef {
  iso2: string; iso3: string; isoNum: string; name: string;
  capital: string | null; continent: string | null;
  centroid: [number, number]; bbox: [number, number, number, number];
  areaRank: number;
  match: { names: string[]; demonyms: string[] };
}
export const COUNTRIES: Record<string, CountryRef> = ${JSON.stringify(registry, null, 0)};
export const COUNTRY_LIST: CountryRef[] = Object.values(COUNTRIES);
`);
console.log(`  worker/lib/countries.generated.ts: ${Object.keys(registry).length} entries`);
