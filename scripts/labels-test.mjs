#!/usr/bin/env node
/**
 * Checks how headlines are read: which countries, which categories, whether
 * they count as evidence of fighting, which are the same event, and what status
 * a country gets from them.
 *
 * Every case is a headline that ran, most of them because it was once labelled
 * wrongly on the live site. When you see another, add it here first.
 *
 *   npm run test:labels
 */

import { exit } from 'node:process';
import { build } from 'esbuild';

const { outputFiles } = await build({
  stdin: {
    contents: `export { matchCountries } from './worker/lib/match';
               export { categorize, activeHostilityTerms, hostilityOwnerPhrases } from './worker/lib/categorize';
               export { clusterStories } from './worker/lib/dedupe';
               export { deriveStatuses } from './worker/lib/status';`,
    resolveDir: process.cwd(),
    loader: 'ts',
  },
  bundle: true,
  format: 'esm',
  write: false,
});
const { matchCountries, categorize, activeHostilityTerms, hostilityOwnerPhrases, clusterStories, deriveStatuses } = await import(
  `data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`
);

/** `not` lists labels that must be absent; `fighting` is conflict evidence, and `where` whose it is. */
const CASES = [
  // Countries
  { title: 'Severe weather threatens busy US holiday travel', countries: ['US'], is: ['disasters'] },
  { title: 'Final supermoon of 2026 to brighten UK skies tonight', countries: ['GB'] },
  { title: 'Why are tensions high between the US and Cuba right now?', countries: ['CU', 'US'] },
  { title: 'China exam proctors slammed for cutting candidates’ eyelashes before arts entrance exam', countries: ['CN'] },
  { title: 'Dozens killed in second deadly mudslide in Peru in a week', countries: ['PE'] },
  { title: 'Somalia\'s national airline is back, but for how long can it stay airborne?', countries: ['SO'] },
  { title: 'Britain’s top chefs reveal their tips for cooking the perfect Christmas turkey', countries: ['GB'] },
  { title: 'Chinese hotpot chain gives US$15 million in gold rewards to long-term employees', countries: ['CN'] },
  { title: 'Let us know what you think of the new fine china', countries: [] },
  { title: 'Georgia governor signs bill on school funding', countries: [] },

  // Places that stand for a country
  { title: 'Millions in California brace for ‘king tides’ and flooding amid cold snap', countries: ['US'] },
  { title: 'Stormont must raise extra £175m as part of budget deal', countries: ['GB'] },
  { title: 'Five children among 19 dead after flash flood engulfs Ecuadorean coastal town', countries: ['EC'] },
  { title: 'Knesset to probe claims of Iran strike', countries: ['IR', 'IL'], leads: 'IR' },
  { title: 'Joey Barton remains in prison as bail refused', countries: [] },
  { title: 'Sweden Democrats set terms for new coalition', countries: ['SE'] },
  { title: 'Guterres urges continued UN reform as he presents final UN80 progress report', countries: [] },
  { title: 'Russian strikes kill at least 14 in Ukraine on eve of Christmas ceasefire', summary: 'Those killed include a mother and two daughters in Zaporizhzhia, with attacks on Kharkiv, Odesa and Sumy.', countries: ['RU', 'UA'], leads: 'UA' },

  // A longer name is not the shorter one inside it
  { title: 'Famine projected in three areas of South Sudan by March', countries: ['SS'] },
  { title: 'Equatorial Guinea could send man deported by US back to Eritrea, UN warns', countries: ['GQ', 'US', 'ER'] },
  { title: 'Bushfires in New South Wales force hundreds from their homes', countries: ['AU'] },
  { title: 'New Mexico wildfire doubles in size', countries: ['US'] },
  { title: '‘Like a bad film’: Latin Americans rage at plight', countries: [] },

  // Good news
  { title: 'Israeli forces intensify occupied West Bank raids, arrest dozens', summary: 'Palestinian Prisoners Club says the arrest campaign targeted released prisoners and other citizens.', not: ['good'], is: ['war'] },
  { title: 'Cost of living squeeze hitting foodbank donations', not: ['good'] },
  { title: 'Thailand finds 240 migrants on uninhabited islands after discovery of traffickers\' camp', not: ['good'] },
  { title: 'Christmas joy for Poundland workers after jobs are saved', is: ['good'] },
  { title: 'SpaceX achieves historic milestone in bid for fully reusable rockets', is: ['good'] },

  // About war, not mentioning it
  { title: 'Clint Eastwood – a monumental figure in movie-making', summary: 'The director of Letters from Iwo Jima made war films and westerns.', not: ['war'] },
  { title: 'Twelve killed after lorry hits bus on highway in UAE\'s Sharjah', summary: 'Police said there were further casualties.', not: ['war'] },
  { title: 'Benin footballers duck for cover as bees swarm pitch', not: ['war'] },
  { title: 'Eisenkot Strikes a New Tone to Reset Israel’s Relationship With the U.S.', not: ['war'] },
  { title: 'DR Congo: Fighting threatens efforts to contain Ebola outbreak', summary: 'The WHO chief called for a truce.', is: ['war'], fighting: true },
  { title: 'Ukrainians in \'tormented city\' see life upended by Russian strikes', is: ['war'] },
  { title: 'UN rights chief warns of humanitarian catastrophe in besieged Taiz', summary: 'The siege, in the war in Yemen, has cut off food.', is: ['war'] },

  // Evidence of fighting
  { title: 'Russian strikes kill at least 10 in Ukraine on eve of Christmas ceasefire', fighting: true, leads: 'UA' },
  { title: 'Drone strikes kill dozens in Sudan displacement camp, UN says', fighting: true, leads: 'SD' },
  { title: 'Iran blames US for deadly drone strike in Iraq', fighting: true, where: 'Iraq' },
  { title: 'Pope welcomes Christmas initiatives of Cuba prisoner release and ceasefire in Ukraine', where: 'Ukraine' },
  { title: 'Top Democrat says a US invasion of Cuba would be an \'invitation to disaster\'', fighting: false },
  { title: 'Alleged Serbian war criminal to be extradited from UK', fighting: false },
  { title: 'Britain may veto Argentina joining trade deal over ‘economic warfare’ against Falklands', fighting: false },
  { title: 'Can US and China maintain their brittle truce in 2027?', fighting: false },
  { title: 'US Congress passes bill to ban prediction market bets on war and death', fighting: false },
  { title: 'Iranian teen becomes symbol of defiance after pitch invasion', fighting: false },
  { title: 'Germany wants to avoid China trade war', fighting: false },
  { title: 'Israeli strikes kill two Palestinians in Khan Younis, Rafah', summary: 'Two Palestinians were killed in the latest Israeli strikes on Gaza.', fighting: true },
  { title: 'Houthis and Yemen government trade blame after strike kills 17', fighting: true, leads: 'YE' },
  { title: 'Deadly Russian strike on Kyiv damages residential buildings and a school', fighting: true, leads: 'UA' },
  { title: 'Israel launches strikes on Lebanon amid Hezbollah protests', fighting: true, where: 'Lebanon' },
  { title: 'Haitians flee by boat as fighting with gangs grips Port-au-Prince area', fighting: true, leads: 'HT' },
  { title: 'Dozens killed in second deadly mudslide in Peru in a week', fighting: false },
  { title: 'Death toll from landslide in southern Peru climbs to 34', fighting: false },
  { title: 'At least 18 killed in 2 separate bus crashes in South Africa', fighting: false },
  { title: 'Nine killed in suspected mass shooting near Johannesburg', fighting: false },
  { title: 'Two polar bears killed in Iceland after rare sighting in country', fighting: false },
  { title: 'Death toll from Serbia\'s explosives factory blasts climbs to 20', fighting: false },
  { title: 'Footballers hit the ground as bees invade pitch in Benin', fighting: false },
  { title: 'U.S. deportees sent to war-torn African country they\'re not from', fighting: false },
  { title: 'Brazil finally says sorry to 9 Chinese citizens jailed and tortured in 1964 coup', fighting: false },
  { title: 'Trump rules out immediate joint Iran offensive after meeting Israeli PM Eisenkot', fighting: false },
  { title: 'China’s modernising army makes running repairs on damaged drone with 3D printers', fighting: false },
  { title: 'Security forces kill 12 as protests spread', fighting: false },
  { title: 'Nurses and doctors launch strikes over pay', fighting: false },
];

/** Headlines about one event, and pairs that only sound like it. All ran in the same day or two. */
const SAME_EVENT = [
  ['Kenya declared Ebola-free after 42 days with no new infections', 'Kenya declares end of Ebola outbreak after 42 days without new case', 'Kenya declares itself free of Ebola after 42 days with no new cases'],
  ['Clint Eastwood dies at 96', 'Hollywood titan Clint Eastwood dead at 96, leaving a towering film legacy', 'Clint Eastwood, colossus of American cinema over eight decades, dies aged 96'],
  ['Russia strikes Ukraine ahead of truce', 'Deadly Russian strikes hit Ukraine ahead of Christmas ceasefire', 'Russia Attacks Ukraine Ahead of Christmas Truce'],
  ['Spain to boycott Eurovision for second year in a row', 'Spain boycotts 2027 Eurovision song contest over Israel’s participation', 'Spain announces boycott of Eurovision for 2027'],
  ['Commuter train derails during Tokyo\'s morning rush hour and injures at least 5', 'Train derails in Tokyo, injuring five'],
  ['Finnish fighter jet shoots down unidentified object that crossed from Russia', 'Finnish fighter jets shoot down suspected drone flying over Finland\'s airspace'],
  ['Greenland\'s PM says he feared Maduro-style US military capture', 'Greenland government feared U.S. would capture its prime minister like Venezuela\'s Maduro'],
];
const DIFFERENT_EVENTS = [
  ['Anti-Government Protests in Israel Turn Violent', 'Hezbollah supporters block roads in escalated anti-government protests in Beirut'],
  ['Quote of the day by Michelle Obama: "Marriage is never 50/50… You kind of wonder how…"', 'Quote of the day by Clint Eastwood: "They say all marriages are made in ..."'],
  ['The Guardian view on the climate crisis: vulnerable communities need our help | Editorial', 'The Guardian view on AI’s hidden thoughts: machines know more about us than we know about them | Editorial'],
  ['Drone strikes kill dozens in Sudan displacement camp, UN says', 'Drone strike in Iraq kills at least four as Iran hits Kuwait base'],
  ['Germany arrests 2 Latvians over alleged arson plot against drone parts firm', 'Germany calls for safe sea routes amid Ukraine, Iran wars'],
  ['Death toll from landslide in southern Peru climbs to 34', 'Death toll from Serbia\'s explosives factory blasts climbs to 20'],
];

let failed = 0;
for (const c of CASES) {
  const match = matchCountries(c.title, c.summary ?? null);
  const { categories } = categorize(c.title, c.summary ?? null);
  const terms = activeHostilityTerms(c.title);
  const wrong = [];
  if (c.countries && [...match.countries].sort().join() !== [...c.countries].sort().join()) wrong.push(`countries: ${match.countries.join(', ') || 'none'}`);
  if (c.leads && match.primary !== c.leads) wrong.push(`leads with ${match.primary}`);
  for (const label of c.is ?? []) if (!categories.includes(label)) wrong.push(`not labelled ${label}`);
  for (const label of c.not ?? []) if (categories.includes(label)) wrong.push(`labelled ${label}`);
  if (c.where && !hostilityOwnerPhrases(c.title).includes(c.where)) wrong.push(`fighting not placed in ${c.where}`);
  if (c.fighting !== undefined && c.fighting !== terms.length > 0) wrong.push(terms.length ? `read as fighting: ${terms.join(', ')}` : 'not read as fighting');
  if (!wrong.length) continue;
  failed += 1;
  console.log(`FAIL  ${c.title}\n      ${wrong.join('; ')}`);
}
console.log(`${CASES.length - failed} of ${CASES.length} headlines labelled correctly`);

/** A report as it comes out of ingest. */
const now = Date.now();
const report = (title, owner, n = 0) => {
  const { countries, primary } = matchCountries(title, null);
  return {
    id: `${owner}-${n}`, title, url: 'https://example.com/', publishedAt: new Date(now - (n + 1) * 60_000).toISOString(),
    outlet: { domain: `${owner}.example`, name: owner, owner, country: null }, sourceType: 'news',
    countries, primaryCountry: primary, categories: [], summary: null, matchedBy: 'test',
  };
};
const check = (ok, name, detail = '') => {
  if (!ok) failed += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n      ${detail}`}`);
};

// All together, as the hub sees them, so each group is also tested against the rest.
const everything = [...SAME_EVENT, ...DIFFERENT_EVENTS.flat().map((t) => [t])];
const titles = [...new Set(everything.flat())];
const stories = clusterStories(titles.map((t, n) => report(t, `outlet-${n}`, n)));
const storyOf = (title) => stories.find((s) => s.items.some((i) => i.title === title))?.id;
for (const group of SAME_EVENT) {
  check(new Set(group.map(storyOf)).size === 1, `one story: ${group[0]}`, `split into ${new Set(group.map(storyOf)).size}`);
}
for (const [a, b] of DIFFERENT_EVENTS) check(storyOf(a) !== storyOf(b), `kept apart: ${a.slice(0, 40)} / ${b.slice(0, 40)}`);

// Statuses, from the reports to the colour on the globe.
const statusOf = (iso2, ...reports) =>
  deriveStatuses({
    datasetByCountry: new Map(), stories: clusterStories(reports.map(([t, o], n) => report(t, o, n))), datasetCoversWorld: false,
  }).get(iso2)?.status ?? 'unknown';
const STATUSES = [
  ['one strike, two owners', 'YE', 'conflict', ['Houthis and Yemen government trade blame after strike kills 17', 'a'], ['Yemen’s Houthis say Saudi strike kills at least 19 at civilian camp', 'b']],
  ['the same strike, one owner twice', 'YE', 'unknown', ['Houthis and Yemen government trade blame after strike kills 17', 'a'], ['Yemen’s Houthis say Saudi strike kills at least 19 at civilian camp', 'a']],
  ['two landslides, two owners', 'PE', 'unknown', ['Dozens killed in second deadly mudslide in Peru in a week', 'a'], ['Death toll from landslide in southern Peru climbs to 34', 'b']],
  ['one shooting by gunmen', 'AU', 'tension', ['Gunmen open fire at Sydney shopping centre in Australia', 'a'], ['Gunmen open fire in Sydney shopping centre, Australia police say', 'b']],
  ['another country\'s war', 'QA', 'unknown', ['Chinese firm to build rail tunnels in Qatar amid Iran war', 'a'], ['Qatar signs rail tunnel deal amid Iran war', 'b']],
  [
    'one great battle, eight owners', 'UA', 'war',
    ...'abcdefgh'.split('').map((o) => ['Russian strikes kill at least 14 in Ukraine ahead of Christmas ceasefire', o]),
  ],
];
for (const [name, iso2, want, ...reports] of STATUSES) {
  const got = statusOf(iso2, ...reports);
  check(got === want, `${name}: ${iso2} is ${want}`, `got ${got}`);
}
exit(failed ? 1 : 0);
