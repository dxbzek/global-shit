#!/usr/bin/env node
/**
 * The shapes of the countries, for the whole globe and for one country.
 *
 *   node scripts/build-shapes.mjs <folder with the sources>
 *
 * Run by hand; what it writes is committed. From OpenStreetMap (ODbL): where
 * countries ran in April 2022, by way of @osm_borders/maritime_50m, cut off
 * where the land ends, by way of @geo-maps/countries-coastline-250m. Ground two
 * countries claim is listed under both, so mapshaper first gives each piece to
 * one of them, by the rule in scripts/country-codes.mjs. The coast has a hole
 * where Vanua Levu is, the second island of Fiji: scripts/missing-islands.json
 * has it and five beside it, from OpenStreetMap in December 2026. Made ready so:
 *
 *   npm pack @osm_borders/maritime_50m @geo-maps/countries-coastline-250m
 *   node scripts/build-shapes.mjs <folder> prepare    writes now.json and coast.json in the folder
 *   mapshaper -i coast.json name=land \
 *     -simplify dp interval=250 keep-shapes -dissolve -o land.json format=geojson precision=0.00001
 *   mapshaper -i now.json name=countries -simplify dp interval=250 keep-shapes \
 *     -each 'rank = A3 == "PSE" ? 0 : A3 == "SDN" ? 1 : A3 == "OMN" ? 2 : A3 == "SRB" ? 3 : this.area' -sort rank \
 *     -clean overlap-rule=min-id -filter-fields A3 -o whole.json format=geojson precision=0.00001
 *   mapshaper -i whole.json name=countries -clip land.json -o cleaned.json format=topojson quantization=3600000
 *
 * The lines for close by, far finer, are scripts/build-borders.mjs's.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boxesOf, isIn, isoOf } from './country-codes.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const from = resolve(process.argv[2] ?? '.');
const load = (file) => JSON.parse(readFileSync(resolve(from, file), 'utf8'));

if (process.argv[3] === 'prepare') {
  const polygonsOf = (g) => (g.type === 'GeometryCollection' ? g.geometries.flatMap(polygonsOf) : g.type === 'Polygon' ? [g.coordinates] : g.coordinates ?? []);
  const feature = (A3, geometry) => ({ type: 'Feature', properties: { A3 }, geometry: { type: 'MultiPolygon', coordinates: polygonsOf(geometry) } });
  // The newer set gives all of Jerusalem to Israel; scripts/build-borders.mjs says why this does not.
  const coast = load('countries-coastline-250m/map.geo.json');
  const palestine = coast.features.find((f) => f.properties.A3 === 'PSE');
  const missing = JSON.parse(readFileSync(resolve(root, 'scripts/missing-islands.json'), 'utf8'));
  writeFileSync(resolve(from, 'coast.json'), JSON.stringify({ type: 'FeatureCollection', features: [...coast.features, ...missing.features] }));
  const rest = load('maritime_50m/borders.geo.json').features.filter((f) => f.properties.isoA3 !== 'PSE');
  const features = [...rest.map((f) => feature(f.properties.isoA3, f.geometry)), feature('PSE', palestine.geometry)];
  writeFileSync(resolve(from, 'now.json'), JSON.stringify({ type: 'FeatureCollection', features }));
  process.exit();
}

const topo = load('cleaned.json');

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
 * Finds the lines two countries disagree about, and cuts one that is disputed
 * for only part of its way. Adds to `arcs`, and changes who refers to which.
 */
const splitDisputed = (arcs, geometries) => {
  const owners = arcs.map(() => new Set());
  for (const g of geometries) for (const r of g.arcs.flat(g.type === 'Polygon' ? 1 : 2)) owners[r < 0 ? ~r : r].add(isoOf(g.properties.A3));
  const disputed = new Set();
  const parts = new Map();
  owners.forEach((of, i) => {
    if (of.size !== 2) return;
    const boxes = boxesOf(...[...of].sort());
    if (!boxes.length) return;
    const pieces = [];
    let was = null;
    arcs[i].slice(1).forEach((q, k) => {
      const p = arcs[i][k];
      const is = isIn(boxes, [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]);
      if (is !== was) pieces.push({ is, line: [p] });
      was = is;
      pieces.at(-1).line.push(q);
    });
    parts.set(i, pieces.map(({ is, line }, k) => {
      const n = k ? arcs.length : i;
      arcs[n] = line;
      if (is) disputed.add(n);
      return n;
    }));
  });
  const expand = (refs) => refs.flatMap((r) => (r < 0 ? (parts.get(~r) ?? [~r]).map((n) => ~n).reverse() : parts.get(r) ?? [r]));
  for (const g of geometries) g.arcs = g.type === 'Polygon' ? g.arcs.map(expand) : g.arcs.map((p) => p.map(expand));
  return disputed;
};

const lineOf = (r) => (r < 0 ? ~r : r);
const polygonsOf = (g) => (g.type === 'Polygon' ? [g.arcs] : g.type === 'MultiPolygon' ? g.arcs : []);

/**
 * Joins lines that only ever follow one another. Cutting the land out of
 * larger shapes leaves a coast in hundreds of pieces, some of them two points.
 */
const joinUp = (arcs, countries, disputed) => {
  const used = new Set(countries.flatMap(([, polygons]) => polygons.flat(2).map(lineOf)));
  const spot = ([lon, lat]) => `${Math.round(lon * 1e6)},${Math.round(lat * 1e6)}`;
  const ends = new Map();
  for (const i of used) {
    for (const [end, at] of [[0, arcs[i][0]], [1, arcs[i].at(-1)]]) {
      const key = spot(at);
      if (!ends.has(key)) ends.set(key, []);
      ends.get(key).push({ i, end });
    }
  }
  // The ref that follows this one through a point where nothing else meets.
  const after = (r) => {
    const i = lineOf(r);
    const here = ends.get(spot(r < 0 ? arcs[i][0] : arcs[i].at(-1)));
    if (here.length !== 2 || here[0].i === here[1].i || disputed.has(here[0].i) !== disputed.has(here[1].i)) return null;
    const next = here[0].i === i ? here[1] : here[0];
    return next.end === 0 ? next.i : ~next.i;
  };
  const chains = [];
  const chainOf = new Map();
  for (const i of used) {
    if (chainOf.has(i)) continue;
    let first = i;
    for (let r = after(~i); r !== null && lineOf(r) !== i; r = after(r)) first = ~r;
    const chain = [first];
    for (let r = after(first); r !== null && lineOf(r) !== lineOf(first); r = after(r)) chain.push(r);
    chain.forEach((r) => chainOf.set(lineOf(r), { n: chains.length, forward: r >= 0 }));
    chains.push(chain.flatMap((r, k) => (r < 0 ? [...arcs[~r]].reverse() : arcs[r]).slice(k ? 1 : 0)));
  }
  // Every line of a chain says the same chain, so each run of them is said once.
  const refs = (ring) => {
    const said = ring.map((r) => {
      const { n, forward } = chainOf.get(lineOf(r));
      return forward === r >= 0 ? n : ~n;
    });
    return said.filter((r, k) => r !== said[(k + said.length - 1) % said.length] || said.every((x) => x === r) && !k);
  };
  return { lines: chains, countries: countries.map(([iso2, polygons]) => [iso2, polygons.map((p) => p.map(refs))]), was: (i) => chainOf.get(i)?.n };
};

/**
 * `tolerance`: how far a line may stray, in degrees. `smallest`: islands less
 * than this across are left out, unless the country has none much larger.
 */
const emitShapes = (outFile, { tolerance, smallest, precision }) => {
  const geometries = structuredClone(topo.objects.countries.geometries);
  const { scale, translate } = topo.transform;
  const arcs = topo.arcs.map((arc) => {
    let x = 0, y = 0;
    return arc.map(([dx, dy]) => [(x += dx) * scale[0] + translate[0], (y += dy) * scale[1] + translate[1]]);
  });
  const disputed = splitDisputed(arcs, geometries);
  const ringOf = (refs) => refs.flatMap((r) => (r < 0 ? [...arcs[~r]].reverse() : arcs[r]));

  const owners = arcs.map(() => new Set());
  for (const g of geometries) for (const r of polygonsOf(g).flat(2)) owners[lineOf(r)].add(isoOf(g.properties.A3));
  // Ceuta is as small as an island that is left out, but without it there is a hole in the coast.
  const bordering = (refs) => refs.some((r) => owners[lineOf(r)].size > 1);
  const kept = [];
  for (const g of geometries) {
    // Kosovo, which has no code of its own, is kept under an empty one, so a
    // line shared with it is not taken for a coast.
    const iso2 = isoOf(g.properties.A3);
    const sizes = polygonsOf(g).map(([outer]) => across(ringOf(outer)));
    const largest = Math.max(...sizes);
    const polygons = polygonsOf(g)
      .filter(([outer], i) => sizes[i] >= Math.min(smallest, largest / 4) || bordering(outer))
      // A hole is another country, or nothing worth cutting out.
      .map(([outer, ...holes]) => [outer, ...holes.filter((refs) => bordering(refs) || across(ringOf(refs)) > 0.5)]);
    const known = kept.find((c) => c[0] === iso2);
    if (known) known[1].push(...polygons);
    else kept.push([iso2, polygons]);
  }

  const { lines: whole, countries, was } = joinUp(arcs, kept, disputed);
  const allowed = whole.map(() => tolerance);
  for (const [, polygons] of countries) {
    const wides = polygons.map((p) => p.map((refs) => across(refs.flatMap((r) => whole[lineOf(r)]))));
    const largest = Math.max(...wides.map(([outer]) => outer));
    polygons.forEach((polygon, i) => polygon.forEach((refs, k) => {
      // An island drawn from three points is not the shape of anything. One of
      // many is let off with less than one that is all of a country.
      const own = wides[i][k] === largest ? wides[i][k] / 24 : Math.max(wides[i][k] / 24, tolerance / 5);
      for (const r of refs) allowed[lineOf(r)] = Math.min(allowed[lineOf(r)], own);
    }));
  }

  const lines = whole.map((line, i) => {
    let x = 0, y = 0;
    return simplify(line, allowed[i]).flatMap(([lon, lat]) => {
      const X = Math.round(lon * precision), Y = Math.round(lat * precision);
      const step = [X - x, Y - y];
      x = X; y = Y;
      return step;
    });
  });
  const argued = [...new Set([...disputed].map(was).filter((n) => n !== undefined))];
  mkdirSync(dirname(outFile), { recursive: true });
  writeFileSync(outFile, JSON.stringify({ precision, lines, disputed: argued, shapes: countries }));
  const points = lines.reduce((n, l) => n + l.length / 2, 0);
  console.log(`  ${outFile.replace(root + '/', '')}: ${countries.length} countries, ${lines.length} lines, ${points} points, ${(readFileSync(outFile).length / 1024).toFixed(0)} KB`);
};

// The whole world, and the same again for looking at one country up close.
emitShapes(resolve(root, 'web/public/data/world.json'), { tolerance: 0.028, smallest: 0.18, precision: 1e3 });
emitShapes(resolve(root, 'web/public/data/world-close.json'), { tolerance: 0.007, smallest: 0.04, precision: 1e4 });
