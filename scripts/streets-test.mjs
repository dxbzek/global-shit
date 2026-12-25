/**
 * Whether streets are read right, and named where they are.
 *
 *   npm run test:streets
 *
 * Runs what the page runs on tiles made here, without a browser or the network.
 */
import { build } from 'esbuild';
import { streetTile } from './street-tile.mjs';

const built = await build({ entryPoints: ['web/src/street-map.ts'], write: false, format: 'esm', bundle: true, logLevel: 'error' });
const { chooseStreets, degrees, joined, levelFor, mercator, readStreets, tilesIn } = await import(`data:text/javascript;base64,${Buffer.from(built.outputFiles[0].text).toString('base64')}`);

let ok = 0;
let bad = 0;
const check = (name, good, detail = '') => {
  good ? ok++ : bad++;
  if (!good) console.log(`FAIL  ${name}  ${detail}`);
};
const near = (a, b, by = 1e-6) => Math.abs(a - b) <= by;

// --- where things are ---------------------------------------------------------

for (const [name, lon, lat] of [['Dubai', 55.309, 25.27], ['Ushuaia', -68.3, -54.8], ['Suva', 178.44, -18.14], ['Tromsø', 18.96, 69.65]]) {
  const back = degrees(...mercator(lon, lat));
  check(`${name} is where it was`, near(back[0], lon, 1e-9) && near(back[1], lat, 1e-9), String(back));
}
// As OpenStreetMap numbers them.
check("a place's tile", tilesIn({ west: 55.2708, east: 55.2709, south: 25.2047, north: 25.2048 }, 14)[0] === '14/10707/7006', String(tilesIn({ west: 55.2708, east: 55.2709, south: 25.2047, north: 25.2048 }, 14)));
const across = tilesIn({ west: 179.99, east: -179.99, south: -17, north: -16.99 }, 14);
check('a view across the 180th meridian has tiles from both sides', across.some((t) => t.startsWith('14/16383/')) && across.some((t) => t.startsWith('14/0/')) && across.length <= 4, String(across));
const view = tilesIn({ west: 0, east: 0.1, south: 51.45, north: 51.5 }, 14);
const middle = mercator(0.05, 51.475).map((v) => Math.floor(v * 2 ** 14));
check('the tile in the middle is asked for first', view[0] === `14/${middle[0]}/${middle[1]}`, view[0]);
check('from high up there are none', levelFor(40) === null && levelFor(8) === 13 && levelFor(1.2) === 14);

// --- reading ------------------------------------------------------------------

const TILE = '14/10707/7006';
const line = (...points) => [points];
const read = (streets, options) => readStreets(new Uint8Array(streetTile(streets, options)), TILE);
const names = (streets, options) => read(streets, options).map((s) => s.text);
const flat = line([1000, 2000], [3000, 2000]);
{
  const [s] = read([{ class: 'primary', name: 'شارع المستقبل', 'name:latin': 'Al Mustaqbal Street', ref: 'D86', layer: 1, lines: flat }]);
  check('a street has its name in Latin letters where there is one', s.text === 'Al Mustaqbal Street', s.text);
  const [x, y] = [s.points[0], s.points[1]];
  check('and is where the tile has it', near(x * 2 ** 14, 10707 + 1000 / 4096, 1e-9) && near(y * 2 ** 14, 7006 + 2000 / 4096, 1e-9), `${x * 2 ** 14}, ${y * 2 ** 14}`);
}
check("and else the name on its own signs", names([{ class: 'minor', name: '初台入口', lines: flat }])[0] === '初台入口');
check('a great road without a name goes by its number', names([{ class: 'trunk', ref: 'E 44', lines: flat }])[0] === 'E 44');
check('a small one does not', !names([{ class: 'minor', ref: '7', lines: flat }]).length);
check('two names are told apart', names([{ class: 'minor', name: 'Oak Row;Elm Row', lines: flat }])[0] === 'Oak Row / Elm Row');
for (const [what, given] of [
  ['stairs', { class: 'path', subclass: 'steps', name: 'Al Gezira Steps' }],
  ['a passage in a station', { class: 'path', subclass: 'corridor', name: '南通り' }],
  ['a drive to a door', { class: 'service', name: 'Drop Off' }],
  ['a ferry', { class: 'ferry', name: 'RB1' }],
  ['a street not yet built', { class: 'minor_construction', name: 'Urban Avenue' }],
]) check(`${what} is no street`, !names([{ ...given, lines: flat }]).length);
check('a street for walking is one', names([{ class: 'path', subclass: 'pedestrian', name: 'Mousa Qatawy Street', lines: flat }]).length === 1);
check("a motorway's exit is no street", !names([{ class: 'motorway', subclass: 'junction', name: 'Exit 50 North', ref: '50', point: [2000, 2000] }]).length);
check('of the other layers nothing is read', !names([{ class: 'primary', name: 'Not a street', lines: flat }], { layer: 'poi' }).length);
check('and a layer after them is found', names([{ class: 'primary', name: 'High Street', lines: flat }], { before: [streetTile([{ class: 'primary', name: 'A shop', lines: flat }], { layer: 'poi' })] }).join() === 'High Street');
check('a tile with nothing in it is no trouble', readStreets(new Uint8Array(), TILE).length === 0);
{
  const whole = streetTile([{ class: 'primary', name: 'High Street', lines: flat }]);
  let threw = false;
  try {
    readStreets(new Uint8Array(whole.subarray(0, whole.length - 20)), TILE);
  } catch {
    threw = true;
  }
  check('one that is cut short is not taken for a whole one', threw);
}

// --- putting together ---------------------------------------------------------

const ends = (lines) => lines.map((l) => `${l.slice(0, 2)}-${l.slice(-2)}`).sort().join(' ');
check('pieces that go on from each other are one street, whichever way each was drawn',
  joined([[0, 0, 10, 0], [20, 0, 10, 0], [20, 0, 30, 1]]).length === 1, ends(joined([[0, 0, 10, 0], [20, 0, 10, 0], [20, 0, 30, 1]])));
check('nothing is lost or doubled on the way', joined([[0, 0, 10, 0], [20, 0, 10, 0], [20, 0, 30, 1]])[0].length === 8);
check('where three meet the straightest goes on', ends(joined([[0, 0, 10, 0], [10, 0, 20, 1], [10, 0, 12, 10]])).includes('0,0-20,1'), ends(joined([[0, 0, 10, 0], [10, 0, 20, 1], [10, 0, 12, 10]])));
check('a sharp corner is not gone round', joined([[0, 0, 10, 0], [10, 0, 10, 10]]).length === 2);
check('a ring ends', joined([[0, 0, 10, 0, 14, 6], [14, 6, 10, 12, 0, 12], [0, 12, -4, 6, 0, 0]]).length === 1);
check('a street comes in one piece from the tile', read([
  { class: 'primary', name: 'Long Road', layer: 1, lines: line([0, 100], [900, 110]) },
  { class: 'secondary', name: 'Long Road', lines: line([900, 110], [2000, 100]) },
]).length === 1);

// --- choosing -----------------------------------------------------------------

/** Metres to a step of this tile. */
const STEP = (40_075_017 * Math.cos((25.2 * Math.PI) / 180)) / 2 ** 14 / 4096;
/** A screen of 1000 by 700 with a place of the tile in its middle. */
const seen = (x, y, metresPerPixel, more) => ({ x: (10707 + x / 4096) / 2 ** 14, y: (7006 + y / 4096) / 2 ** 14, pixel: metresPerPixel / STEP / 4096 / 2 ** 14, metresPerPixel, width: 1000, height: 700, ...more });
const width = (s) => s.text.length * 6;
const choose = (streets, view, { taken = [], up = [], most = 100 } = {}) => chooseStreets(read(streets), view, taken, new Set(up), most, width);
const turned = (s) => Math.round((s.turn * 180) / Math.PI);

{
  const [s] = choose([{ class: 'primary', name: 'High Street', lines: flat }], seen(2000, 2000, 2));
  check('a name is in the middle of its street', s && near(s.x * 2 ** 14, 10707 + 2000 / 4096, 1e-6), JSON.stringify(s?.x));
}
for (const [name, to, want] of [
  ['level', [3000, 2000], 0],
  ['uphill to the right', [3000, 1000], 45],
  ['downhill to the right', [3000, 3000], -45],
  ['straight up', [2000, 500], 90],
]) {
  const from = [4000 - to[0], 4000 - to[1]];
  for (const [way, points] of [['', [from, to]], [', drawn the other way', [to, from]]]) {
    const [s] = choose([{ class: 'primary', name: 'High Street', lines: line(...points) }], seen(2000, 2000, 2));
    check(`a street that goes ${name}${way} has its name along it, never upside down`, s && turned(s) === want, String(s && turned(s)));
  }
}
check('a street shorter than its name goes without', !choose([{ class: 'primary', name: 'A very long name for such a street', lines: line([2000, 2000], [2200, 2000]) }], seen(2100, 2000, 2)).length);
{
  const corner = [{ class: 'primary', name: 'Corner Street', lines: line([1900, 2000], [2000, 2000], [2000, 1900]) }];
  check('a name does not go round a corner', !choose(corner, seen(2000, 2000, 1.2)).length);
  const bend = [{ class: 'primary', name: 'Bend Street', lines: line([1000, 2000], [1980, 2000], [2000, 1980], [2000, 1000]) }];
  const spots = choose(bend, seen(2000, 2000, 1.2));
  check('but stands where the street is straight again', spots.length >= 1 && spots.every((s) => [0, 90].includes(turned(s))), JSON.stringify(spots.map(turned)));
}
{
  const grid = Array.from({ length: 30 }, (_, i) => ({ class: i % 5 ? 'minor' : 'primary', name: `Street number ${i}`, lines: line([500, 1400 + i * 40], [3500, 1400 + i * 40]) }));
  const spots = choose(grid, seen(2000, 2000, 2));
  const at = spots.map((s) => [((s.x * 2 ** 14 - 10707) * 4096 - 2000) * STEP / 2, ((s.y * 2 ** 14 - 7006) * 4096 - 2000) * STEP / 2, width(s.street)]);
  const touching = at.flatMap(([x, y, w], i) => at.slice(i + 1).filter(([u, v, z]) => Math.abs(x - u) < (w + z) / 2 && Math.abs(y - v) < 12));
  check('no two names touch', spots.length > 5 && !touching.length, `${spots.length} names, ${touching.length} touching`);
  const one = (n) => spots.filter((s) => s.street.text === `Street number ${n}`).length;
  check('where there is not room for all, the great roads have it', [10, 15, 20].every((n) => one(n)), spots.map((s) => s.street.text).join());
  check('no more than asked for', choose(grid, seen(2000, 2000, 2), { most: 4 }).length === 4);
  const first = choose(grid, seen(2000, 2000, 2));
  const again = choose(grid, seen(2012, 1995, 2), { up: first.map((s) => s.key) });
  const stayed = first.filter((s) => again.some((t) => t.key === s.key)).length;
  check('a small move leaves the names where they are', stayed >= first.length - 2, `${stayed} of ${first.length}`);
  const closer = choose(grid, seen(2000, 2000, 1.5), { up: first.map((s) => s.key) });
  const kept = first.filter((s) => closer.some((t) => t.key === s.key)).length;
  check('and coming closer keeps most', kept >= first.length * 0.6, `${kept} of ${first.length}`);
}
{
  const road = [{ class: 'motorway', name: 'Sheikh Zayed Road', lines: line([0, 2000], [4096, 2000]) }];
  const spots = choose(road, seen(2000, 2000, 1.2));
  check('a long road is named again further on, not at every step', spots.length >= 2 && spots.length <= 4, String(spots.length));
  const under = choose(road, seen(2000, 2000, 1.2), { taken: [[500, 350, 200, 10]] });
  check("no name is put on a city's, or under a button", under.every((s) => Math.abs((((s.x * 2 ** 14 - 10707) * 4096 - 2000) * STEP) / 1.2) > 200 + 50), JSON.stringify(under.map((s) => s.x)));
  check('what is off the screen is not named', !choose(road, seen(2000, 4000, 1.2)).length);
}
{
  const both = [{ class: 'motorway', name: 'Ring Road', lines: line([0, 1500], [4096, 1500]) }, { class: 'minor', name: 'Rose Lane', lines: line([1000, 2500], [3000, 2500]) }];
  const at = (metres) => new Set(choose(both, seen(2000, 2000, metres)).map((s) => s.street.text));
  check('from higher up only the great roads have names', at(6).has('Ring Road') && !at(6).has('Rose Lane'));
  check('and close to all of them', at(2).has('Ring Road') && at(2).has('Rose Lane'), [...at(2)].join());
}
{
  // Taveuni, in Fiji, has streets on both sides of it.
  const fiji = readStreets(new Uint8Array(streetTile([{ class: 'primary', name: 'Meridian Road', lines: line([0, 2000], [4096, 2000]) }])), '14/0/8960');
  const spots = chooseStreets(fiji, { x: 0.99999, y: (8960 + 2000 / 4096) / 2 ** 14, pixel: 1.2 / 40_075_017, metresPerPixel: 1.2, width: 1000, height: 700 }, [], new Set(), 9, width);
  check('across the 180th meridian too', spots.length === 1, String(spots.length));
}
{
  // As many as the fullest squares have, over a whole screen.
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const city = Array.from({ length: 700 }, (_, i) => {
    const [x, y, a, l] = [random() * 4096, random() * 4096, random() * 6.3, 60 + random() * 900];
    return { class: i % 9 ? 'minor' : 'primary', name: `Street ${i}`, lines: line([Math.round(x), Math.round(y)], [Math.round(x + Math.cos(a) * l), Math.round(y + Math.sin(a) * l)]) };
  });
  const bytes = new Uint8Array(streetTile(city));
  const time = (run) => {
    const all = Array.from({ length: 9 }, () => {
      const from = performance.now();
      run();
      return performance.now() - from;
    });
    return all.sort((a, b) => a - b)[4];
  };
  const streets = readStreets(bytes, TILE);
  const [reading, choosing] = [time(() => readStreets(bytes, TILE)), time(() => chooseStreets(streets, seen(2000, 2000, 2), [], new Set(), 110, width))];
  check('a crowded square is read, and named, well within a frame', reading < 12 && choosing < 10, `${reading.toFixed(1)} and ${choosing.toFixed(1)} ms`);
}

console.log(`${ok} passed, ${bad} failed`);
process.exit(bad ? 1 : 0);
