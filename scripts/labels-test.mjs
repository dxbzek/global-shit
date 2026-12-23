#!/usr/bin/env node
/**
 * Checks how headlines are labelled: which countries, which categories, and
 * whether they count as evidence of fighting.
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
               export { categorize, activeHostilityTerms, hostilityOwnerPhrases } from './worker/lib/categorize';`,
    resolveDir: process.cwd(),
    loader: 'ts',
  },
  bundle: true,
  format: 'esm',
  write: false,
});
const { matchCountries, categorize, activeHostilityTerms, hostilityOwnerPhrases } = await import(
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
exit(failed ? 1 : 0);
