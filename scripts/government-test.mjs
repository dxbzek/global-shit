#!/usr/bin/env node
/**
 * Checks how a country's leaders and its government are put together from two
 * sources, each of which is behind the other now and then.
 *
 * On made-up pages in the sources' own layout, so it needs no network.
 *
 *   npm run test:government
 */

import { exit } from 'node:process';
import { build } from 'esbuild';

const { outputFiles } = await build({
  stdin: {
    contents: `export * from './worker/lib/government';
               export { pageOf, readListed } from './worker/sources/government';
               export { inOffice } from './worker/sources/wikidata';`,
    resolveDir: process.cwd(),
    loader: 'ts',
  },
  bundle: true,
  format: 'esm',
  write: false,
});
const g = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`);

let failed = 0;
const check = (ok, name, got = '') => {
  if (!ok) failed += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  ${typeof got === 'string' ? got : JSON.stringify(got)}`}`);
};
const NOW = Date.parse('2026-12-26T00:00:00Z');

// --- the directory's page ---------------------------------------------------------

const page = `<b>Last Updated</b>: <span>9/7/2026</span>
  <h4 class="x">Pres.</h4><p>SAMPLE Anna</p>
  <h4>Dep. Prime Min.</h4><p>Bo SAMPLE<i class="honorific">, <!-- -->Dr.</i></p>
  <h4>Min. of Agriculture, Forestry, &amp; Fisheries</h4><p>Cara McSAMPLE (Acting)</p>
  <h4>Min. of Sport</h4><p></p>
  <h4>Sec. Gen. of the Govt.</h4><p>Vacant</p>
  <h4>Governor, Central Bank</h4><p>Dan SAMPLE, Jr.</p>`;
const read = g.readListed(page, 'https://example.com/');
check(read.on === '2026-09-07', 'the day a list is from is read', read.on);
check(read.members.map((m) => `${m.role}: ${m.name}`).join('; ') ===
  'President: Sample Anna; Deputy Prime Minister: Bo Sample; Minister of Agriculture, Forestry, and Fisheries: Cara McSample (acting); Governor, Central Bank: Dan Sample, Jr.',
  'its roles are in whole words, its names not in capitals, and posts nobody has are left out', read.members);
let refused = '';
try { g.readListed('<h1>Something else</h1>', ''); } catch (err) { refused = err.message; }
check(refused.includes('laid out'), 'a page of something else is refused', refused);
for (const [as, name] of [['CHARLES III', 'Charles III'], ['MARCOS, Jr.', 'Marcos, Jr.'], ['AL-SAMPLE Omar', 'Al-Sample Omar'], ["O'SAMPLE", "O'Sample"], ['MÜLLER', 'Müller'], ['VI SAMPLE', 'Vi Sample']]) {
  check(g.nameInFull(as) === name, `${as} is ${name}`, g.nameInFull(as));
}
check(g.pageOf('CI')?.endsWith('/cote-divoire/') && g.pageOf('FR')?.endsWith('/france/') && g.pageOf('US') === null, "a country's page goes by its name", [g.pageOf('CI'), g.pageOf('US')]);

// --- who is who ---------------------------------------------------------------------

for (const [a, b, same] of [
  ['Shigeru Ishiba', 'Ishiba Shigeru', true],
  ['Masoud Pezeshkian', 'Masud Pezeshkian', true],
  ['Mohammad Hasan Akhund', 'Mohammad Hassan Akhund (acting)', true],
  ['Francisco Tiu Laurel Jr.', 'Francisco Tiu Laurel, Jr.', true],
  ['Isaac Herzog', 'Yitzhak Herzog', false],
  ['John Mahama', 'John Mbadi', false],
  ['Daniel Risch', 'Brigitte Haas', false],
]) check(g.samePerson(a, b) === same, `${a} and ${b} are ${same ? '' : 'not taken for '}one person`);
for (const [a, b, same] of [
  ['Isaac Herzog', 'Yitzhak Herzog', true],
  ['Abdel Fattah el-Sisi', 'Abdelfattah Elsisi', true],
  ['Nizar Amidi', 'Nizar Muhammad Said Amedi', true],
  ["Muhammad Shia' al-Sudani", 'Ali Falih Kadhim al-Zaydi', false],
  ['Mohamed Bazoum', 'Muhammad Sample', false],
  ['Sabah Al-Khalid Al-Sabah', 'Ahmad Abdullah Al-Ahmad al-Sabah', false],
]) check(g.sameLeader(a, b) === same, `of two leaders, ${a} and ${b} are ${same ? '' : 'not '}the same`);
check(g.likeRole('Minister of Defence', 'Minister of Defense') === 1 && g.likeRole('Deputy Minister of Defense', 'Minister of Defense') === 0
  && g.likeRole('Minister of Finance', 'Minister of Health') === 0, "posts are told apart, and a minister's from a deputy's");

// --- leaders ------------------------------------------------------------------------

const v = (value) => ({ value });
const row = (iso, name, { start, rank = 'Normal', died } = {}) => ({
  iso: v(iso), person: v(`http://www.wikidata.org/entity/Q${name.length}${name.charCodeAt(0)}`), personLabel: v(name), rank: v(`http://wikiba.se/ontology#${rank}Rank`),
  ...(start ? { start: v(start) } : {}), ...(died ? { died: v(died) } : {}),
});
const names = (rows) => g.inOffice(rows).map((r) => r.personLabel.value).join();
check(names([row('LU', 'Long Gone', { died: '1960-01-01' }), row('LU', 'Undated Before'), row('LU', 'Now There', { start: '2023-11-17' })]) === 'Now There',
  'of all those without a last day, the dead are left out, and so are those before the newest');
check(names([row('AU', 'Once Marked', { start: '2024-01-01' }), row('AU', 'The King', { start: '2022-09-08', rank: 'Preferred' })]) === 'The King', 'whoever Wikidata marks goes before the newest');
check(names([row('AD', 'First Prince', { start: '2017-05-01', rank: 'Preferred' }), row('AD', 'Second Prince', { start: '2025-01-01', rank: 'Preferred' })]) === 'Second Prince,First Prince', 'two may hold one office');
check(names([row('XX', 'Q123', { start: '2025-01-01' })]) === '', 'and nobody is shown as a number');

const list = (on, ...members) => ({ on, url: 'https://example.com/', members: members.map((m) => ({ role: m.split(': ')[0], name: m.split(': ')[1] })) });
const state = (name, since) => ({ role: 'Head of state', name, since });
const government = (name, since) => ({ role: 'Head of government', name, since });
const led = (heads, listed) => g.headsBy(heads, listed, NOW).map((h) => `${h.role === 'Head of state' ? 'S' : 'G'} ${h.name}`).join();
const cabinet = ['Minister of Defense: Cara Sample', 'Minister of Finance: Dan Sample'];
check(led([state('Ann Alpha', '2020-01-01'), government('Ben Before', '2019-01-01')], list('2026-05-01', 'President: Ann Alpha', 'Prime Minister: Newly Named', ...cabinet)) === 'S Ann Alpha,G Newly Named',
  'a leader Wikidata has yet to hear of is taken from the directory');
check(led([state('Ann Alpha', '2020-01-01'), government('Newer Still', '2026-07-01')], list('2026-05-01', 'President: Ann Alpha', 'Prime Minister: Ben Before', ...cabinet)) === 'S Ann Alpha,G Newer Still',
  'one who came after its list is from Wikidata');
check(led([state('Ann Alpha', '2025-01-01'), government('Ben Before', '2017-01-01')], list('2026-05-01', 'President: Ann Alpha', ...cabinet)) === 'S Ann Alpha,G Ann Alpha', 'a president with no prime minister leads the government too');
check(led([state('Newer Still', '2026-07-01'), government('Ben Before', '2017-01-01')], list('2026-05-01', 'President: Ben Before', ...cabinet)) === 'S Newer Still,G Newer Still', 'and so does the next one');
check(led([state('Ann Alpha', '2025-01-01'), government('Stan Din', '2026-11-07')], list('2026-05-01', 'President: Ann Alpha', 'Vice President: Stan Din', ...cabinet)) === 'S Ann Alpha,G Ann Alpha', 'nobody who stands in for a president for a week is the head of government');
check(led([state('The King', '2022-09-08'), government('Ann Alpha', '2022-05-01')], list('2026-05-01', 'Governor General: Sam Sample', 'Prime Minister: Ann Alpha', ...cabinet)) === 'S The King,G Ann Alpha', 'a governor general is not put in the place of the king');
check(led([state('Rama X', '2016-10-13'), government('Ann Alpha', '2022-05-01')], list('2026-05-01', 'King: Vajiralongkorn', 'Prime Minister: Ann Alpha', ...cabinet)) === 'S Rama X,G Ann Alpha', 'nor anybody else, as a king may go by another name');
check(led([state('Newer Still', '2026-07-01'), government('Ann Alpha', '2024-05-01')], list('2026-05-01', 'Supreme Leader: Old Leader', 'President: Ann Alpha', ...cabinet)) === 'S Newer Still,G Ann Alpha', 'a new head of state is not the head of government where those are two');
check(led([state('The Council', null), government('The Council', null)], list('2026-05-01', 'President, Sample Confederation: Ann Alpha', 'Federal Chancellor: Val Clerk', ...cabinet)) === 'S The Council,G The Council', 'and a council that leads a country is not its clerk');
check(led([state('Mishal Al-Ahmad Al-Sabah', '2023-12-16'), government('Ben Before', null)], list('2024-07-10', 'Amir: Mishal al-Ahmad al-Sabah', 'Prime Minister: Ahmad Abdullah al-Sabah', ...cabinet)).endsWith('G Ahmad Abdullah al-Sabah'), 'and two of one house are two people');
check(led([government('Ben Before', null)], list('2022-07-05', 'Premier: Older Yet', ...cabinet)) === 'G Ben Before', 'an old list does not settle who came first where no day is known');

// --- the government --------------------------------------------------------------------

const held = (person, role, start, end = null, roleId = role) => ({ person, personId: `Q${person.replace(/\W/g, '')}`, role, roleId, start, end });
const heads = [state('Ann Alpha', '2020-01-01'), government('Ben Beta', '2024-01-01')];
const listed = list('2026-05-01', 'President: Ann Alpha', 'Prime Minister: Ben Beta', 'Deputy Prime Minister: Eve Sample', 'Minister of Agriculture: Fay Gamma', 'Minister of Defense: Cara Sample', 'Minister of Education, Culture, and Sports: Gus Delta', 'Minister of Finance: Dan Sample', 'Minister of Justice: Hal Epsilon', 'Ambassador to the US: Ida Zeta', 'Minister of Foreign Affairs: Jo Eta');
const made = (holdings, l = listed, h = heads, iso2 = 'FR') => g.compose(iso2, l, holdings, h);
const said = (out) => out.members.map((m) => `${m.role}: ${m.name}`);
check(said(made([])).join('; ') === 'Deputy Prime Minister: Eve Sample; Minister of Foreign Affairs: Jo Eta; Minister of Defense: Cara Sample; Minister of Finance: Dan Sample; Minister of Justice: Hal Epsilon; Minister of Agriculture: Fay Gamma; Minister of Education, Culture, and Sports: Gus Delta; Ambassador to the US: Ida Zeta',
  'the great offices come first, ambassadors last, and the leaders stand elsewhere', said(made([])));
const swapped = made([held('Cara Sample', 'Minister of Defence of France', '2024-01-01', '2026-08-01'), held('New Theta', 'Minister of Defence of France', '2026-08-01')]);
check(said(swapped).includes('Minister of Defense: New Theta') && swapped.members.length === 8 && swapped.changed === 1, 'a new minister takes the place of the old one', said(swapped));
check(said(made([held('New Theta', 'Minister of Education', '2026-08-01')])).includes('Minister of Education: New Theta'), 'also where the post is called something shorter');
const gone = made([held('Dan Sample', 'Minister of Finance', '2024-01-01', '2026-08-01')]);
check(!said(gone).some((m) => m.includes('Finance')) && gone.changed === 1, 'one who left with nobody known after them is gone');
const renamed = made([held('Dan Sample', 'Minister of Finance', '2024-01-01', '2026-08-01', 'Q1'), held('Dan Sample', 'Minister of Finance and Economy', '2026-08-01', null, 'Q2')]);
check(said(renamed).includes('Minister of Finance: Dan Sample') && renamed.changed === 0, 'one whose ministry was given another name is not');
check(made([held('Reg Regional', 'Deputy Minister of Defence', '2026-08-01'), held('Ola Other', 'Minister of Fisheries', '2026-08-01')]).changed === 0, 'nobody is put in for a post that is not on the list');
check(made([held('Lee Late', 'Minister of Finance', '2025-01-01')]).changed === 0, 'nor by somebody who came before the list was made');

const next = [state('Ann Alpha', '2020-01-01'), government('Newer Still', '2026-07-01')];
const from = g.changesFrom(listed, g.leaderOf(next), NOW);
check(from === '2026-06-26', 'after a new head of government, what counts is from a few days before they came', from);
const recent = made([held('Kim Iota', 'Minister of Finance of Japan', '2026-07-02'), held('Kim Iota', 'Minister of State for Banking', '2026-07-02'), held('Lou Kappa', 'Minister for Foreign Affairs of Japan', '2026-07-01'),
  held('Newer Still', 'Prime Minister of Japan', '2026-07-01'), held('Dan Sample', 'Minister of Trade', '2024-01-01')], listed, next, 'JP');
check(recent.basis === 'recent' && recent.listedOn === '2026-05-01' && said(recent).join('; ') === 'Minister for Foreign Affairs: Lou Kappa; Minister of Finance · Minister of State for Banking: Kim Iota',
  'then the old list is not shown, only who came since, each person once', said(recent));
const promoted = list('2026-05-01', 'President: Ann Alpha', 'Prime Minister: Ben Beta', 'Minister of Finance: Newer Still');
check(g.isBefore(promoted, next[1]) && !g.isBefore(listed, heads[1]), 'also where the new one was in the old government');
check(g.changesFrom(null, { role: 'Head of state', name: 'Long There', since: '2010-01-01' }, NOW) === '2023-12-27', 'without a list, those from more than three years ago are not vouched for');
check(made([], null).basis === null, 'and with nothing known, nothing is said');

console.log(failed ? `\n${failed} failed` : '\nall passed');
exit(failed ? 1 : 0);
