/**
 * Whether typing in the search box finds what was meant, at once.
 *
 *   npm run test:search
 *
 * Runs what the page runs, first without and then with the file it fetches, and
 * without a browser.
 */
import { readFileSync } from 'node:fs';
import { build } from 'esbuild';
import { namesModule, searchIndex } from './build-search.mjs';

const built = await build({ entryPoints: ['web/src/find.ts'], write: false, format: 'esm', bundle: true, logLevel: 'error' });
const { Finder } = await import(`data:text/javascript;base64,${Buffer.from(built.outputFiles[0].text).toString('base64')}`);

let ok = 0;
let bad = 0;
const check = (name, good, detail = '') => {
  good ? ok++ : bad++;
  if (!good) console.log(`FAIL  ${name}  ${detail}`);
};

const text = readFileSync('web/public/data/towns.json', 'utf8');
const index = await searchIndex();
check('the files are what scripts/build-search.mjs writes',
  text === JSON.stringify(index.towns) && readFileSync('web/src/countries.generated.ts', 'utf8') === namesModule(index.countries), 'run node scripts/build-search.mjs');
check('it stays small enough to fetch for one box', text.length < 450_000, `${text.length} bytes`);

const finder = new Finder(() => 0);
const say = (found) => (found ? `${found.name}${found.place ? `, ${found.iso2}` : ''}` : 'nothing');

// Before anything has been fetched, every country is there already.
const lost = index.countries.filter(([iso2, name, capital, ...others]) => [name, ...others].some((n) => !finder.find(n).some((f) => f.iso2 === iso2)));
check('every country is found by every name it has, with nothing fetched', index.countries.length === 236 && !lost.length, lost.map((c) => c[1]).join(', '));
for (const [typed, first] of [['zimbabwe', 'Zimbabwe'], ['Zim', 'Zimbabwe'], ['zimbawe', 'Zimbabwe'], ['harare', 'Zimbabwe'], ['uae', 'United Arab Emirates']]) {
  check(`"${typed}", with nothing fetched`, say(finder.find(typed)[0]) === first, say(finder.find(typed)[0]));
}
finder.setTowns(JSON.parse(text));

// What is typed, and what has to come first. A town has its country after it.
const FIRST = [
  // Names in full, in part, and as people write them.
  ['ukraine', 'Ukraine'],
  ['ukra', 'Ukraine'],
  ['united sta', 'United States'],
  ['fran', 'France'],
  ['UAE', 'United Arab Emirates'],
  ['usa', 'United States'],
  ['uk', 'United Kingdom'],
  ['england', 'United Kingdom'],
  // Towns, which used not to be found at all.
  ['dubai', 'Dubai, AE'],
  ['dub', 'Dubai, AE'],
  ['tokyo', 'Tokyo, JP'],
  ['new york', 'New York City, US'],
  ['al ain', 'Al Ain, AE'],
  ['sao paulo', 'São Paulo, BR'],
  ['  Paris ', 'Paris, FR'],
  ['new  york', 'New York City, US'],
  ['bombay', 'Mumbai, IN'],
  ['kiev', 'Kyiv, UA'],
  // A country before a town of the same name somewhere else.
  ['mexico', 'Mexico'],
  ['georgia', 'Georgia'],
  // A finger that slipped.
  ['uktraine', 'Ukraine'],
  ['phillipines', 'Philippines'],
  ['abu dabi', 'Abu Dhabi, AE'],
];
for (const [typed, first] of FIRST) {
  const got = say(finder.find(typed)[0]);
  check(`"${typed}"`, got === first, `gave ${got}, wanted ${first}`);
}

const mexico = finder.find('mexico').map(say);
check('the capital comes before a namesake abroad', !mexico.includes('Mexico, PH') || mexico.indexOf('Mexico City, MX') < mexico.indexOf('Mexico, PH'), mexico.join(' | '));
check('nothing is found for nonsense', finder.find('zzzzqq').length === 0);
check('nothing is found for nothing', finder.find('   ').length === 0);
check('a list is never longer than it can show', ['a', 'san', 'new', 'united'].every((q) => finder.find(q).length <= 7));
const dubai = finder.find('dubai')[0];
check('a town knows where it is', dubai?.place && Math.abs(dubai.place.lat - 25.2) < 0.3 && Math.abs(dubai.place.lon - 55.3) < 0.3, JSON.stringify(dubai?.place));

{
  // Every letter of a few names, as they would be typed. The odd slow one is the machine.
  const times = [];
  for (const [typed] of FIRST) {
    for (let n = 1; n <= typed.length; n++) {
      const from = performance.now();
      finder.find(typed.slice(0, n));
      times.push(performance.now() - from);
    }
  }
  const typical = times.sort((a, b) => a - b)[times.length >> 1];
  check('a letter is answered well within a frame', typical < 12, `${typical.toFixed(1)} ms`);
}

console.log(`${ok} passed, ${bad} failed`);
process.exit(bad ? 1 : 0);
