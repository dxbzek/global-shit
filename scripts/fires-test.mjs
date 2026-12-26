#!/usr/bin/env node
/**
 * Checks what is taken for a large fire, and how it is described.
 *
 * On made-up sightings in NASA's own format, so it needs no network.
 *
 *   npm run test:fires
 */

import { exit } from 'node:process';
import { build } from 'esbuild';

const { outputFiles } = await build({
  stdin: {
    contents: `export * from './worker/lib/fires';
               export { describe, fetchFires, readNames } from './worker/sources/fires';
               export { nearestTowns } from './worker/lib/city';`,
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

const NOW = Date.parse('2026-12-26T08:30:00Z');
const HEAD = 'latitude,longitude,bright_ti4,scan,track,acq_date,acq_time,satellite,confidence,version,bright_ti5,frp,daynight';
/** One spot as NASA writes it. */
const line = ({ lat = -30, lon = 120, hours = 3, mw = 100, satellite = 'N20', confidence = 'nominal' } = {}) => {
  const [day, time] = new Date(NOW - hours * 3_600_000).toISOString().split('T');
  return `${lat},${lon},340.1,0.4,0.4,${day},${Number(time.slice(0, 5).replace(':', ''))},${satellite},${confidence},2.0NRT,295.2,${mw},D`;
};
const read = (...spots) => w.readSightings(`${HEAD}\n${spots.map(line).join('\n')}\n`);
const fires = (...spots) => w.findFires(read(...spots), NOW);
/** The same spots on this pass and on one twelve hours before. */
const twice = (spots) => spots.flatMap((s) => [s, { ...s, hours: 14.9 }]);

// --- reading ------------------------------------------------------------------

const [one] = read({ lat: -30.5, lon: 120.25, hours: 8, mw: 12.5 });
check(one.lat === -30.5 && one.lon === 120.25 && one.mw === 12.5 && one.satellite === 'N20' && one.at === NOW - 8 * 3_600_000,
  'a sighting is read, with a time that has lost its leading noughts', one);
check(read({ confidence: 'low' }).length === 0 && read({ confidence: 'high' }).length === 1, 'what NASA itself doubts is not read');
check(w.readSightings(`${HEAD}\n${line()}\n-30.1,120`).length === 1, 'nor half a line');
let refused = '';
try { w.readSightings('<html>\nbusy'); } catch (err) { refused = err.message; }
check(refused.includes('unknown columns'), 'and a page of something else is refused', refused);

// --- what is a large fire -------------------------------------------------------

check(fires(...twice([{ mw: 350 }])).length === 1, 'strong, and seen again half a day later, it is one');
check(fires({ mw: 350 }).length === 0, 'seen once it is not: it may be grass, out by night');
check(fires({ mw: 1200 }).length === 1, 'unless it is very strong');
check(fires(...twice([{ mw: 250 }])).length === 0, 'a weak one is not, however long it burns');
check(fires({ mw: 1200, hours: 16 }).length === 0, 'nor one that the last two passes did not see');
const patch = [{ mw: 150 }, { mw: 150, lon: 120.02 }, { mw: 150, lat: -30.02 }];
const [grown] = fires(...twice(patch));
check(grown?.mw === 450, 'spots that touch are one fire, as strong as all of them together', grown);
check(fires(...twice([{ mw: 150 }, { mw: 150, lon: 120.2 }, { mw: 150, lat: -30.2 }])).length === 0, 'spots that lie apart are not');
const both = fires(...twice([{ mw: 350 }, { mw: 350, satellite: 'N21', hours: 2.2 }]));
check(both.length === 1 && both[0].mw === 350, 'two satellites that see one fire do not make it twice as strong', both);
check(fires({ mw: 200 }, { mw: 200, hours: 14 }).length === 0, 'nor do two passes');
check(fires(...twice([{ lat: 27.54, lon: 52.59, mw: 900 }])).length === 0, 'the flares of a gas field are no fire');
check(fires(...twice([{ lat: 19.41, lon: -155.28, mw: 900 }])).length === 0, 'nor is a volcano');
check(fires(...twice([{ lat: -33.94, lon: 118.38, mw: 900 }])).length === 1, 'bush is');
const [wide] = fires(...twice([{ lat: -17, lon: 179.995, mw: 900 }, { lat: -17, lon: -179.995, mw: 900 }]));
check(wide?.km === 1 && Math.abs(Math.abs(wide.lon) - 180) < 0.01, 'one across the date line is one, and small', wide);
const order = fires(...twice([{ mw: 400 }, { lat: -20, mw: 800 }]));
check(order.length === 2 && order[0].mw === 800, 'the strongest comes first', order);

// --- where it is ----------------------------------------------------------------

const [near, off, far] = w.nearestTowns([{ lat: -35.02, lon: 117.88 }, { lat: -34.64, lon: 117.35 }, { lat: -23.33, lon: 132.03 }]);
check(near === 'At Albany, Australia', 'in a town it is at that town', near);
check(/^6\d km north-west of Albany, Australia$/.test(off), 'near one it says how far and which way', off);
check(/^\d+[05] km west of Alice Springs, Australia$/.test(far), 'and far from any, about how far', far);
check(w.nearestTowns([{ lat: 1.35, lon: 103.8 }])[0].endsWith('Singapore') && !w.nearestTowns([{ lat: 1.35, lon: 103.8 }])[0].includes('Singapore, Singapore'),
  'a city that is a country is named once', w.nearestTowns([{ lat: 1.35, lon: 103.8 }]));

// --- what it is called ------------------------------------------------------------

const event = (title, date, coordinates = [-122.4, 40.6]) => ({ title, geometry: [{ date, type: 'Point', coordinates }] });
const names = w.readNames({ events: [event('Wildfire Big Rock, Shasta, California', '2026-12-20T00:00:00Z'), event('Prescribed Fire Unit 5 RX, Baker, Florida', '2026-12-25T00:00:00Z', [-82, 30]), event('Volcano', '2026-12-25T00:00:00Z')] });
check(names.length === 2 && names[0].name === 'Big Rock' && !names[0].planned && names[1].planned, 'an American fire has a name, or was planned', names);
const blaze = { lat: 40.62, lon: -122.39, km: 6, mw: 900, last: NOW };
check(w.describe([blaze], names)[0].name === 'Big Rock', 'one where a named fire is, is that fire');
check(w.describe([{ ...blaze, lat: 41 }], names)[0].name === undefined, 'one forty kilometres off is not');
check(w.describe([{ ...blaze, lat: 30, lon: -82.02 }], names).length === 0, 'one lit on purpose is left out');
check(w.describe([{ ...blaze, lat: 30, lon: -82.02, last: NOW + 9 * 86_400_000 }], names).length === 1, 'but not one that burns there a week later');
check(w.describe(Array.from({ length: 400 }, (_, i) => ({ ...blaze, lat: -30 + i / 20 })), []).length === 150, 'there are never more than a globe can show');

// --- asking ---------------------------------------------------------------------

/** NASA, as it answers: whole whatever it is asked, with a tag. */
const asked = [];
let lists = { J1: [line({ mw: 1500 })], J2: [] };
globalThis.fetch = async (url) => {
  asked.push(String(url));
  if (String(url).includes('eonet')) return new Response('busy', { status: 503 });
  const rows = lists[String(url).includes('/J1_') ? 'J1' : 'J2'];
  return new Response(`${HEAD}\n${rows.join('\n')}\n`, { headers: { etag: `"${rows.join()}"` } });
};
const seen = {};
const first = await w.fetchFires(seen, NOW, {});
check(first?.length === 1 && first[0].place.length > 10, 'the fires are there even when their names are not to be had', first);
asked.length = 0;
check((await w.fetchFires(seen, NOW, {})) === null && asked.length === 2, 'lists that have not changed are not gone through again', asked);
lists = { ...lists, J2: [line({ lat: -20, mw: 1600, satellite: 'N21' })] };
check((await w.fetchFires(seen, NOW, {}))?.length === 2, 'when one of the two has, both count');

console.log(failed ? `\n${failed} failed` : '\nall passed');
exit(failed ? 1 : 0);
