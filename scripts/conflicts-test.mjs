#!/usr/bin/env node
/**
 * Checks what is made of UCDP's files: which are read, how their events are
 * added up, and what status comes of that beside the news.
 *
 * On made-up events in UCDP's own layout, so it needs no network.
 *
 *   npm run test:conflicts
 */

import { exit } from 'node:process';
import { build } from 'esbuild';

const { outputFiles } = await build({
  stdin: {
    contents: `export * from './worker/lib/conflicts'; export { deriveStatuses, deriveTension } from './worker/lib/status';`,
    resolveDir: process.cwd(),
    loader: 'ts',
  },
  bundle: true,
  format: 'esm',
  write: false,
});
const g = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`);

let failed = 0;
let passed = 0;
const check = (name, ok, got = '') => {
  if (ok) passed += 1;
  else failed += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  (got ${got})`}`);
};

const link = (n) => `<a href="https://ucdp.uu.se/downloads/candidateged/${n}">CSV</a>`;
const files = g.filesOn(['GEDEvent_v26_0_11.csv', 'GEDEvent_v26_01_26_09.csv', 'GEDEvent_v26_0_10.csv', 'GEDEvent_v26_0_10.xlsx', 'GEDEvent_v26_0_13.csv'].map(link).join('')
  + '<a href="https://elsewhere.example/downloads/candidateged/GEDEvent_v26_0_12.csv">');
check('the files and their months', files.map((f) => `${f.from}..${f.to}`).join(' ') === '2026-01..2026-09 2026-10..2026-10 2026-11..2026-11', JSON.stringify(files));

// Cut anywhere, a file reads the same.
const text = 'a,b,c\r\n1,"x, ""y""\nz",3\r\n,,\n4,5,"6"';
const want = JSON.stringify([['a', 'b', 'c'], ['1', 'x, "y"\nz', '3'], ['', '', ''], ['4', '5', '6']]);
const wrong = [1, 2, 3, 5, 100].filter((size) => {
  const rows = [];
  const csv = g.csvReader((r) => rows.push(r));
  for (let i = 0; i < text.length; i += size) csv.push(text.slice(i, i + size));
  csv.end();
  return JSON.stringify(rows) !== want;
});
check('quotes, commas and lines within a field, in pieces of any size', !wrong.length, wrong);

const HEAD = ['id', 'type_of_violence', 'conflict_name', 'side_a', 'side_b', 'adm_1', 'country', 'country_id', 'date_start', 'date_end', 'best'];
let id = 0;
const event = (type, name, a, b, country, day, deaths, adm = '', own = ++id) => [own, type, name, a, b, adm, country, 1, `${day} 00:00:00.000`, `${day} 00:00:00.000`, deaths].map(String);
const gov = (n) => `Government of ${n}`;
const read = (events, known, from = files) => {
  const tally = new g.Tally(from);
  const row = tally.reader();
  [HEAD, ...events].forEach((r) => row(r));
  return { tally, ledger: tally.ledger(known) };
};
const twice = event(1, 'Russia - Ukraine', gov('Russia (Soviet Union)'), gov('Ukraine'), 'Ukraine', '2026-11-20', 500);
const events = [
  event(1, 'Russia - Ukraine', gov('Russia (Soviet Union)'), gov('Ukraine'), 'Ukraine', '2026-03-02', 900),
  twice, twice,
  event(1, 'Iran - Israel, United States of America', `${gov('Israel')}, ${gov('United States of America')}`, gov('Iran'), 'Iran', '2026-10-02', 1200),
  event(1, 'Iran - Israel, United States of America', gov('Iran'), `${gov('Israel')}, ${gov('United States of America')}`, 'Kuwait', '2026-10-02', 7),
  event(1, 'Israel: Palestine', gov('Israel'), 'Hamas', 'Israel', '2026-11-02', 300, 'Gaza Strip'),
  event(1, 'Yemen (North Yemen): Government', gov('Yemen (North Yemen)'), 'Ansarallah', 'Yemen (North Yemen)', '2026-02-02', 4000),
  event(1, 'Yemen (North Yemen): Government', gov('Yemen (North Yemen)'), 'Ansarallah', 'Yemen (North Yemen)', '2026-11-02', 3),
  event(1, 'Venezuela: Government', gov('Venezuela'), gov('United States of America'), 'Venezuela', '2026-01-03', 81),
  event(2, 'XXX1 - XXX1', 'XXX1', 'XXX1', 'Ecuador', '2026-11-02', 400),
  event(2, 'XXX2 - XXX2', 'XXX2', 'XXX2', 'Mexico', '2026-11-02', 1400),
  event(3, 'Foxtrot - Civilians', 'Foxtrot', 'Civilians', 'Sweden', '2026-11-02', 2),
  event(1, 'XXX5', 'XXX5', 'XXX5', 'Nowhere at all', '2026-11-02', 2),
  // Filed a little late, in the file for the last month.
  event(1, 'Somalia: Government', gov('Somalia'), 'Al-Shabaab', 'Somalia', '2026-12-04', 30),
];
const { tally, ledger } = read(events);
const reading = g.readLedger(ledger, '2026-12-22T00:00:00.000Z');
const of = (iso2) => reading.byCountry.find((c) => c.countryIso2 === iso2);
const is = (name, iso2, status) => check(name, (of(iso2)?.status ?? null) === status, of(iso2)?.status);

check('an event in two files counts once', of('UA').conflicts[0].deaths === 1400, of('UA').conflicts[0].deaths);
is('a war where it is fought', 'UA', 'war');
is('a war for the state that wages it elsewhere', 'RU', 'war');
is('a war for each of two allies', 'US', 'war');
check('which says that it is not fought there', /None of them were in this country/.test(of('US').reason) && /fought elsewhere/.test(of('US').conflicts[0].typeOfViolence), of('US').reason);
is('a few killed next door to a war', 'KW', null);
is('Gaza is not filed under Israel', 'PS', 'conflict');
is('a war that has died down', 'YE', 'conflict');
is('one that was over in January', 'VE', null);
is('gangs that kill hundreds', 'EC', 'tension');
is('gangs that kill more than a war', 'MX', 'conflict');
is('two murders', 'SE', null);
is('an event from just after the last month', 'SO', 'conflict');
check('the names are as they are now', of('YE').conflicts[0].name === 'Yemen: Government' && of('YE').conflicts[0].sideA[0].iso2 === 'YE', JSON.stringify(of('YE').conflicts[0]));
check('no placeholder is shown', !/XXX/.test(JSON.stringify(reading.byCountry)));
check('a place it does not know is left out, and told of', [...tally.unplaced].join() === 'Nowhere at all');
check('too much to be called at peace', reading.unsettled.sort().join() === 'KW,VE', reading.unsettled);
check('it ends with its last month', g.endOf(ledger).startsWith('2026-11-30'), g.endOf(ledger));
check('a file without a heading it needs is refused', (() => { try { new g.Tally(files).reader()(['id', 'country']); return false; } catch (err) { return /no type_of_violence/.test(err.message); } })());

// A new year, and the files of the old one are gone.
const next = g.filesOn(link('GEDEvent_v27_01_27_03.csv'));
const later = read([event(1, 'Russia - Ukraine', gov('Russia (Soviet Union)'), gov('Ukraine'), 'Ukraine', '2027-03-02', 200)], ledger, next).ledger;
const months = Object.keys(later).sort();
check('the months before it are kept, twelve in all', months[0] === '2026-04' && months.at(-1) === '2027-03', months);
const then = g.readLedger(later, '2027-04-20T00:00:00.000Z').byCountry.find((c) => c.countryIso2 === 'UA').conflicts[0].deaths;
check('and the one that is over a year old is not counted', then === 700, then);

// Beside the news.
const report = (title, owner, iso2) => ({
  id: owner + title, title, url: `https://${owner}.example/`, sourceType: 'news', publishedAt: new Date().toISOString(), primaryCountry: iso2, countries: [iso2],
  outlet: { name: owner, domain: `${owner}.example`, owner, ownerKnown: true },
});
const stories = (...items) => items.map((item) => ({ id: item.id, items: [item] }));
const statuses = (news) => {
  const all = g.deriveStatuses({
    datasetByCountry: new Map(reading.byCountry.map((c) => [c.countryIso2, c])), datasetCoversWorld: true, datasetProvenance: reading.provenance,
    unsettled: new Set(reading.unsettled), stories: news,
  });
  g.deriveTension(news, all);
  return (iso2) => all.get(iso2);
};
const quiet = statuses([]);
check('a country without any is at peace', quiet('SE')?.status === 'peace' && quiet('JP')?.status === 'peace', quiet('SE')?.status);
check('one with too much for that is not', !quiet('KW') && !quiet('VE'));
const news = statuses(stories(
  report('Air strike kills 12 in Peru', 'a', 'PE'), report('Peru hit by second air strike near capital', 'b', 'PE'),
  report('Air strike kills three in Chile', 'a', 'CL'), report('Air strike kills 40 in Ukraine', 'a', 'UA'), report('Ukraine air strike leaves 40 dead', 'b', 'UA'),
  report('Japan expels ambassador as tensions rise', 'a', 'JP'), report('Japan recalled its ambassador after row', 'b', 'JP'),
));
check('the news knows of a war that the files do not', news('PE')?.status === 'conflict' && news('PE').basis === 'two-outlet', news('PE')?.status);
check('one report is not enough for that, but is for doubting peace', !news('CL'), news('CL')?.status);
check('and it does not make a war smaller', news('UA')?.status === 'war' && news('UA').basis === 'dataset' && news('UA').evidence.length > 1, JSON.stringify(news('UA')));
check('a country at peace can have a quarrel', news('JP')?.status === 'tension', news('JP')?.status);

console.log(`\n${passed} passed, ${failed} failed`);
exit(failed ? 1 : 0);
