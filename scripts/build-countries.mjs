// Generates country geometry + a country registry from packaged reference datasets.
// Sources: world-atlas (Natural Earth polygons), i18n-iso-countries (ISO 3166),
// countries-list (capital + continent). Nothing here is hand-authored except
// scripts/aliases.json, which holds name variants used for article matching.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as topojson from 'topojson-client';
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

// Makes a ring continuous across the antimeridian. Russia's mainland runs from
// 27 east to 170 west; read as raw numbers it jumps from 180 to -180, which
// put its centre in the Bering Sea and its bounding box around the world.
const unwrap = (ring) => {
  let shift = 0;
  return ring.map(([lon, lat], i) => {
    const prev = i ? ring[i - 1][0] : lon;
    if (lon - prev > 180) shift -= 360;
    else if (prev - lon > 180) shift += 360;
    return [lon + shift, lat];
  });
};

const wrapLon = (lon) => ((((lon + 180) % 360) + 360) % 360) - 180;

// Outer rings of a geometry, flattened across MultiPolygon parts.
const outerRings = (geom) =>
  geom.type === 'Polygon' ? [geom.coordinates[0]]
  : geom.type === 'MultiPolygon' ? geom.coordinates.map((p) => p[0])
  : [];

/**
 * Shapes are written as the lines countries share, once each, and as which
 * lines go round which country. A border is then drawn once instead of by both
 * sides, and every detail level of it still meets its neighbours exactly.
 */
const degreesApart = (lat) => Math.max(0.02, Math.cos((lat * Math.PI) / 180));

// Douglas-Peucker: keeps the points a line would visibly miss without.
const simplify = (pts, tolerance) => {
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const spans = [[0, pts.length - 1]];
  while (spans.length) {
    const [a, b] = spans.pop();
    const [ax, ay] = pts[a];
    const k = degreesApart(ay);
    const dx = (pts[b][0] - ax) * k, dy = pts[b][1] - ay, length = dx * dx + dy * dy;
    let far = tolerance, at = -1;
    for (let i = a + 1; i < b; i++) {
      const px = (pts[i][0] - ax) * k, py = pts[i][1] - ay;
      const t = length ? Math.max(0, Math.min(1, (px * dx + py * dy) / length)) : 0;
      const off = Math.hypot(px - t * dx, py - t * dy);
      if (off > far) { far = off; at = i; }
    }
    if (at > 0) { keep[at] = 1; spans.push([a, at], [at, b]); }
  }
  return pts.filter((_, i) => keep[i]);
};

const across = (ring) => {
  const lons = ring.map((p) => p[0]), lats = ring.map((p) => p[1]);
  const wide = (Math.max(...lons) - Math.min(...lons)) * degreesApart(lats[0]);
  return Math.hypot(wide, Math.max(...lats) - Math.min(...lats));
};

/**
 * `tolerance`: how far a line may stray, in degrees. `smallest`: islands less
 * than this across are left out, unless they are all of a country.
 */
const emitShapes = (resolution, outFile, { tolerance, smallest, precision }) => {
  const topo = read(resolution);
  const { scale, translate } = topo.transform;
  const arcs = topo.arcs.map((arc) => {
    let x = 0, y = 0;
    return arc.map(([dx, dy]) => [(x += dx) * scale[0] + translate[0], (y += dy) * scale[1] + translate[1]]);
  });
  const ringOf = (refs) => refs.flatMap((r) => (r < 0 ? [...arcs[~r]].reverse() : arcs[r]));

  const allowed = arcs.map(() => tolerance);
  const countries = [];
  for (const g of topo.objects.countries.geometries) {
    // Places with no code of their own (Kosovo, Northern Cyprus) are kept under
    // an empty one, so a line shared with them is not taken for a coast.
    const iso2 = iso.numericToAlpha2(String(g.id).padStart(3, '0')) ?? '';
    let polygons = g.type === 'Polygon' ? [g.arcs] : g.type === 'MultiPolygon' ? g.arcs : [];
    const sizes = polygons.map(([outer]) => across(ringOf(outer)));
    const largest = Math.max(...sizes);
    polygons = polygons.filter((_, i) => sizes[i] >= smallest || sizes[i] === largest);
    for (const polygon of polygons) {
      for (const refs of polygon) {
        // An island drawn from three points is not the shape of anything.
        const own = across(ringOf(refs)) / 40;
        for (const r of refs) { const i = r < 0 ? ~r : r; allowed[i] = Math.min(allowed[i], own); }
      }
    }
    const known = countries.find((c) => c[0] === iso2);
    if (known) known[1].push(...polygons);
    else countries.push([iso2, polygons]);
  }

  // Only lines something still uses, renumbered from nought.
  const number = new Map();
  const renumber = (r) => {
    const i = r < 0 ? ~r : r;
    if (!number.has(i)) number.set(i, number.size);
    return r < 0 ? ~number.get(i) : number.get(i);
  };
  const shapes = countries.map(([iso2, polygons]) => [iso2, polygons.map((p) => p.map((refs) => refs.map(renumber)))]);
  const lines = [...number.keys()].map((i) => {
    let x = 0, y = 0;
    return simplify(arcs[i], allowed[i]).flatMap(([lon, lat]) => {
      const X = Math.round(lon * precision), Y = Math.round(lat * precision);
      const step = [X - x, Y - y];
      x = X; y = Y;
      return step;
    });
  });
  mkdirSync(dirname(outFile), { recursive: true });
  writeFileSync(outFile, JSON.stringify({ precision, lines, shapes }));
  const points = lines.reduce((n, l) => n + l.length / 2, 0);
  console.log(`  ${outFile.replace(root + '/', '')}: ${shapes.length} countries, ${lines.length} lines, ${points} points, ${(readFileSync(outFile).length / 1024).toFixed(0)} KB`);
};

const read = (resolution) => JSON.parse(readFileSync(resolve(root, `node_modules/world-atlas/countries-${resolution}.json`), 'utf8'));


const registry = {};
const describe = (resolution) => {
  const topo = read(resolution);
  for (const f of topojson.feature(topo, topo.objects.countries).features) {
    const isoNum = String(f.id).padStart(3, '0');
    const a2 = iso.numericToAlpha2(isoNum);
    if (!a2) { console.warn(`  skip (no ISO alpha-2 for numeric ${isoNum}): ${f.properties?.name}`); continue; }
    const a3 = iso.alpha2ToAlpha3(a2);
    const meta = cl[a2] || {};
    const formalName = iso.getName(a2, 'en') || f.properties?.name || a2;
    // Shown to readers: "Russia", not "Russian Federation". Both are matched.
    const name = meta.name || formalName;
    const rings = outerRings(f.geometry).map(unwrap);
    if (!rings.length) continue;

    // Camera target: centroid of the largest landmass, not of all territories,
    // so countries with distant islands still frame their mainland.
    const biggest = rings.reduce((p, c) => (ringArea(c) > ringArea(p) ? c : p), rings[0]);
    const [clon, clat] = ringCentroid(biggest);
    let minLon = Infinity, minLat = 90, maxLon = -Infinity, maxLat = -90;
    for (const [lon, lat] of biggest) {
      if (lon < minLon) minLon = lon; if (lon > maxLon) maxLon = lon;
      if (lat < minLat) minLat = lat; if (lat > maxLat) maxLat = lat;
    }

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
        areaRank: Number(rings.reduce((s, r) => s + ringArea(r), 0).toFixed(4)),
        match: {
          names,
          demonyms: al.demonym || [],
        },
      };
    }
  }
};

console.log('Building country geometry...');
describe('50m');
// The whole world, and the same again for looking at one country up close.
emitShapes('50m', resolve(root, 'web/public/data/world.json'), { tolerance: 0.02, smallest: 0.06, precision: 1e3 });
emitShapes('10m', resolve(root, 'web/public/data/world-close.json'), { tolerance: 0.007, smallest: 0.012, precision: 1e4 });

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
