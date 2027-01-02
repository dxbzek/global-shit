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
               export { cityAt, cityOf } from './worker/lib/city';
               export { categorize, activeHostilityTerms } from './worker/lib/categorize';
               export { whereFighting } from './worker/lib/where';
               export { clusterStories } from './worker/lib/dedupe';
               export { deriveStatuses } from './worker/lib/status';
               export { buildRollup } from './worker/rollup';
               export { figuresKept, readAnswer } from './worker/lib/translate';
               export { parseFeed } from './worker/lib/xml';
               export { notNews, offSubject, relabel, LIVE_SOURCES } from './worker/sources/fetchers';
               export { parseDiscussions } from './worker/sources/discussions';
               export { matchesFilter, placeKey } from './shared/live';`,
    resolveDir: process.cwd(),
    loader: 'ts',
  },
  bundle: true,
  format: 'esm',
  write: false,
});
const { matchCountries, cityAt, cityOf, categorize, activeHostilityTerms, whereFighting, clusterStories, deriveStatuses, buildRollup, figuresKept, readAnswer, parseFeed, notNews, offSubject, relabel, LIVE_SOURCES, parseDiscussions, matchesFilter, placeKey } = await import(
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
  { title: 'Wall Street closes higher supported by recovery in technology stocks', is: ['economy'], not: ['good'] },
  { title: 'Spain complains about Moroccan olive oil', not: ['energy'] },
  { title: 'Olive oil producers in Tunisia fear crude oil prices', is: ['energy'] },
  { title: 'Cost of living squeeze hitting foodbank donations', not: ['good'] },
  { title: 'Thailand finds 240 migrants on uninhabited islands after discovery of traffickers\' camp', not: ['good'] },
  { title: 'Christmas joy for Poundland workers after jobs are saved', is: ['good'] },
  { title: 'SpaceX achieves historic milestone in bid for fully reusable rockets', is: ['good'] },
  { title: 'SpaceX completes first full recovery of Starship rocket', is: ['good'] },
  { title: 'Kenya declares itself free of Ebola after 42 days with no new cases', summary: 'The outbreak caused 31 deaths.', is: ['good'] },
  { title: 'Algeria says six Chinese nationals freed after Mali kidnapping', summary: 'They were taken in an attack in July.', is: ['good'] },
  { title: 'Crime fell to its lowest in twenty years, police figures show', is: ['good'] },
  { title: 'Jamaica nears a milestone as homicides on pace to fall below 500 for 1st time since 1989', is: ['good'] },
  { title: '\'Extraordinary response\' as charity raises £13m to save historic estate', is: ['good'] },
  { title: 'Remarkable mosaic uncovered at site of school where Aristotle taught Alexander the Great', is: ['good'] },
  { title: 'Santa Claus brings Christmas joy to remote riverside children in Brazil', is: ['good'] },
  { title: 'Two-day Ukraine-Russia ceasefire begins - as both sides warn they will \'respond\' to violations', not: ['good'] },
  { title: 'Zelensky Says Ukraine Ready To Extend Ceasefire Past Holidays', not: ['good'] },
  { title: 'Violence means Congo\'s Ebola outbreak could last at least until vaccine is ready, WHO chief says', not: ['good'] },
  { title: 'Former MPS chiefs Viola, Profumo, Tononi acquitted in bad loans case', not: ['good'] },
  { title: 'Equatorial Guinea president’s son freed after repaying money for plane sale', not: ['good'] },
  { title: 'Ekitike, Bradley recovery \'slower than expected\' - Iraola', not: ['good'] },
  { title: 'Airbnb, Sportsbet donated to Victorian Labor ahead of disastrous election', not: ['good'] },
  { title: 'Dh30m UAE Lottery: Lucky Day draw brings festive cheer with cash prizes – check winning numbers', not: ['good'] },
  { title: 'Egypt\'s poverty rate rises to 36.6%, driven by high inflation: survey', not: ['good'] },

  // Records, firsts and prizes
  { title: 'Kateřina Siniaková becomes world number one for sixth time, breaking Martina Navratilova’s record', is: ['good'] },
  { title: 'Chinese scientists combine more than 10,000 laser beams in world first', is: ['good'] },
  { title: 'World\'s first: Chimpanzee receives heart pacemaker in US', is: ['good'] },
  { title: 'New flying frog species discovered at a lake high in Sulawesi’s rainforest mountains', is: ['good'] },
  { title: 'China launches its youngest-ever astronauts into space', is: ['good'] },
  { title: 'Patrik Vebr clocks third-fastest Czech time in history at Valencia Marathon', is: ['good'] },
  { title: 'FDA approves first treatment for rare muscular dystrophy', is: ['good'] },
  { title: 'Gabriel Medina wins his fourth world surfing title', is: ['good'] },
  { title: 'Speed skater Metoděj Jílek named Czech Sportsperson of the Year after record-breaking season', is: ['good'] },
  { title: 'Fraser-McGurk smashes 32-ball century, the fastest in BBL history', is: ['good'] },
  { title: 'NASA’s Curiosity Mars Rover Becomes Longest-Operating Surface Mission', is: ['good'] },
  { title: 'Iraq successfully tests anti-drone system', not: ['good'] },
  { title: 'Kuwait Amir receives Jordan’s King Abdullah II and Crown Prince Hussein', not: ['good'] },
  { title: 'Housing Ministry processed record 11,146 land titles', not: ['good'] },
  { title: 'Czech officials take steps toward hosting F1 Grand Prix', not: ['good'] },
  { title: 'Maoming marks 100-day countdown', not: ['good'] },
  { title: 'Israeli restrictions crush Gaza students’ scholarship dreams', not: ['good'] },
  { title: 'Today in History: Peace Agreement Signed', not: ['good'] },
  { title: 'Somaliland president returns home after working visit', not: ['good'] },
  { title: 'New York launches criminal probe into Queens hospital’s treatment of pregnant patients', not: ['good'] },
  { title: 'Early flu surge sees record number of patients in hospital for this time of year', not: ['good'] },
  { title: 'France faces drug \'crisis\' amid record cocaine seizures, anti-narcotics agency warns', not: ['good'] },
  { title: 'Exceptionally mild weather could break Christmas temperature records', not: ['good'] },
  { title: 'The Leningrad Region Of The Russian Federation Was Attacked By A Missile For The First Time Since The Start Of The War', not: ['good'] },
  { title: 'NagaWorld Ex-Workers Mark 1,825 Days of Dispute – Longest Labor Strike in Cambodia', not: ['good'] },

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
  { title: 'Iran blames US for deadly drone strike in Iraq', fighting: true, where: 'IQ' },
  { title: 'Pope welcomes Christmas initiatives of Cuba prisoner release and ceasefire in Ukraine', where: 'UA' },
  { title: 'Top Democrat says a US invasion of Cuba would be an \'invitation to disaster\'', fighting: false },
  { title: 'Cuba’s limited military still likely to resist in the event of a U.S. invasion', fighting: false },
  { title: 'Should Trump Invade, Cuba’s Limited Military Could Still Resist', fighting: false },
  { title: 'Former Guyana president urges Caricom to speak out against possible US invasion of Cuba', fighting: false },
  { title: 'Hunt Lamberts Liberty and Justice for Few Examines Americas Digital Civil War and the Future of Liberty', fighting: false },
  { title: '‘Love is stronger than politics’: French families brace for Christmas clashes as election looms', fighting: false },
  { title: 'Former shark hunters turn frontline guardians in eastern Indonesia: Interview with Rafid Shidqi', fighting: false },
  { title: 'Families flee clashes in Sudan as army advances on El Fasher', fighting: true },
  { title: 'Alleged Serbian war criminal to be extradited from UK', fighting: false },
  { title: 'Britain may veto Argentina joining trade deal over ‘economic warfare’ against Falklands', fighting: false },
  { title: 'Can US and China maintain their brittle truce in 2027?', fighting: false },
  { title: 'US Congress passes bill to ban prediction market bets on war and death', fighting: false },
  { title: 'Iranian teen becomes symbol of defiance after pitch invasion', fighting: false },
  { title: 'Germany wants to avoid China trade war', fighting: false },
  { title: 'Israeli strikes kill two Palestinians in Khan Younis, Rafah', summary: 'Two Palestinians were killed in the latest Israeli strikes on Gaza.', fighting: true },
  { title: 'Houthis and Yemen government trade blame after strike kills 17', fighting: true, leads: 'YE' },
  { title: 'Deadly Russian strike on Kyiv damages residential buildings and a school', fighting: true, leads: 'UA' },
  { title: 'Israel launches strikes on Lebanon amid Hezbollah protests', fighting: true, where: 'LB' },
  { title: 'Chinese firm agrees to build rail tunnels in Qatar amid Iran war', where: 'IR' },
  { title: 'Canada says Russian drone strike damaged diplomatic accommodation in Kyiv', fighting: true, where: 'UA' },
  { title: 'Iran\'s Guards claim missile strike on US military base in Kuwait', fighting: true, where: 'KW' },
  { title: 'Three Quds Force commanders killed in reported US strike in Iraq, officials say', fighting: true, where: 'IQ' },
  { title: 'Bodies of Nepali UN peacekeepers killed in Israeli strike return home', where: '' },
  { title: 'Iraq condemns U.S. strike that killed 3 Iranians and senior militia commander', where: '' },
  { title: 'Security forces kill 20 India-backed terrorists in Balochistan IBOs: ISPR', fighting: true, where: 'PK' },
  { title: 'Pakistan Airstrikes Kill 12 Civilians in Afghanistan’s Paktika', fighting: true, where: 'AF' },
  { title: 'ICRC \'Strongly Condemns\' Drone Strike on Kyiv HQ', fighting: true, where: 'UA' },
  { title: 'Pakistan making all-out efforts for ceasefire in Hormuz, Bab el-Mandeb, says PM in Oman', where: 'PK' },
  { title: 'War and Drought Escalate India’s Farmer Suicide Crisis', where: '' },
  { title: 'Cricket: The New Theater of the India-Pakistan Proxy War', fighting: false },
  { title: 'Romania pressed by Russian hybrid warfare in Black Sea, CNN analysis says', fighting: false },
  { title: 'Syria Sentences Ex-officer to Death for Prison Atrocities', fighting: false },
  { title: 'How a tip-off saved Israeli general from arrest in UK over alleged war crimes', fighting: false },
  { title: 'Trump administration orders Sudanese to leave U.S., ruling that their war-ravaged country is safe', fighting: false },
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
  { title: 'Japan faces growing fire ant threat as invasions hit record high', fighting: false },
  { title: 'Japanese invasion history behind village\'s pick as armed forces\' Kampung Angkat Madani', fighting: false },
  { title: 'Two jailed for violent home invasion in Toronto', fighting: false },
  { title: '2,700-Year-Old Corinthian Helmets Show Ancient Greek Armor Spread Through Diplomacy, Not Just War', fighting: false },
  { title: 'More than three decades after Rwanda’s genocide, Israeli initiative gives survivor a new home', fighting: false },
  { title: 'Pro-Reunification Parties Agree to Form Government in Turkish-Occupied Cyprus', fighting: false },
  { title: 'No threat to Cyprus after Akrotiri air raid alert, government says', fighting: false },
  { title: 'Is a Cuba Invasion Imminent? New Warship Sighting Hints Something Big Is Going Down.', fighting: false },
  { title: 'Deported from Florida to Cuba, a mother now wonders if U.S. will invade', fighting: false },
  { title: 'Cuba braces for possible US military strike with air-raid drills, school exercises', fighting: false },
  { title: 'Israeli raid kills three in occupied West Bank, Palestinians say', fighting: true },
  { title: 'Drone attack kills 12-year-old in occupied Kherson, Ukraine', fighting: true, where: 'UA' },
  { title: 'Air raid sirens sound in Kuwait as missile attack hits base', fighting: true, where: 'KW' },
  { title: 'Four years after the invasion, Russian shelling kills six in Ukraine', fighting: true },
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
/**
 * Reports whose headlines alone do not settle it, so the summaries are given
 * too. Each is the headline and the first words of its summary.
 */
const SAME_WITH_SUMMARIES = [
  [
    ['Inside Trump\'s $25m deal to buy American Red Cross building', 'The Trump administration has agreed to sell the historic American Red Cross headquarters in Washington to the Trump presidential library foundation.'],
    ['What we know about Trump\'s Red Cross headquarters deal', 'Trump says his administration has agreed to sell the American Red Cross headquarters, across the street from the White House, to his presidential library foundation for US$25-million.'],
    ['Democrats outraged by Trump administration\'s plan to sell Red Cross building in D.C. for presidential library', 'Trump announced that his administration had agreed to sell the historic Washington headquarters of the American Red Cross for $25 million to the foundation he has set up to build a presidential library.'],
  ],
  [
    ['Argentina: Heavy sentences handed down in Diego Maradona death trial', 'Six healthcare professionals were sentenced to prison for their role in Diego Maradona\'s death.'],
    ['Diego Maradona\'s doctors and caregivers receive prison sentences for soccer icon\'s death', 'An Argentine court has sentenced six healthcare professionals to prison for their roles in Diego Maradona\'s 2020 death.'],
  ],
];
const DIFFERENT_EVENTS = [
  ['Anti-Government Protests in Israel Turn Violent', 'Hezbollah supporters block roads in escalated anti-government protests in Beirut'],
  ['Quote of the day by Michelle Obama: "Marriage is never 50/50… You kind of wonder how…"', 'Quote of the day by Clint Eastwood: "They say all marriages are made in ..."'],
  ['The Guardian view on the climate crisis: vulnerable communities need our help | Editorial', 'The Guardian view on AI’s hidden thoughts: machines know more about us than we know about them | Editorial'],
  ['Drone strikes kill dozens in Sudan displacement camp, UN says', 'Drone strike in Iraq kills at least four as Iran hits Kuwait base'],
  ['Germany arrests 2 Latvians over alleged arson plot against drone parts firm', 'Germany calls for safe sea routes amid Ukraine, Iran wars'],
  ['Death toll from landslide in southern Peru climbs to 34', 'Death toll from Serbia\'s explosives factory blasts climbs to 20'],
  ['Protesters take to streets of Tel Aviv against new Israeli government – video', 'Paris seeks to revive bilateral relations with Tel Aviv'],
  ['Russian forces attack Kyiv with ballistic missiles, hit infrastructure and homes', 'Ukraine claims first successful use of its own ballistic missile'],
  ['Iraq orders team to Iran, implying blame for tanker attacks', 'Drone Strike in Iraq Kills Several Iranians'],
  ['Hunger and child malnutrition worsening in Haiti, aid worker warns', 'UN Warns of Worsening Hunger Crisis in Afghanistan'],
];
/** Two well reported events in one war, on one day. */
const TWO_BATTLES = [
  [
    'Russian forces attack Kyiv with ballistic missiles, hit infrastructure and homes', 'Russia Pounds Kyiv With Ballistic, Cruise Missiles Ahead of Christmas Truce',
    'Russia launches heavy missile attack on Ukraine hours before Christmas ceasefire', 'Russian Missiles Hit Kyiv Ahead of Truce', 'Russian missiles kill civilians in Ukraine hours before holiday ceasefire',
  ],
  [
    'Ukraine claims first successful use of its own ballistic missile', 'Ukraine scores first successful strike on Russian target using homemade ballistic missile, Zelensky says',
    'Zelenskyy Claims First Successful Strike on Russian Target Using Ukrainian-Made Ballistic Missile', 'Zelensky says Ukraine’s FP-7 ballistic missile hit a target successfully for the first time',
    'Ukraine successfully uses domestically produced ballistic missile against Russian military target for 1st time, Zelensky says',
  ],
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
  if (c.where !== undefined && whereFighting(c.title, match.primary, terms).join() !== c.where) wrong.push(`fighting placed in ${whereFighting(c.title, match.primary, terms).join() || 'no country'}`);
  if (c.fighting !== undefined && c.fighting !== terms.length > 0) wrong.push(terms.length ? `read as fighting: ${terms.join(', ')}` : 'not read as fighting');
  if (!wrong.length) continue;
  failed += 1;
  console.log(`FAIL  ${c.title}\n      ${wrong.join('; ')}`);
}
console.log(`${CASES.length - failed} of ${CASES.length} headlines labelled correctly`);

/**
 * Which city a story is put on. The second is null where it belongs on the
 * country: a city that is named, and is not where it happened.
 */
const CITIES = [
  // Placed by the headline
  ['Police say firebomb hurled at cops in pro-Netanyahu riot in Jerusalem', 'Jerusalem'],
  ['Minister defends anti-smuggling efforts after balloon hits plane at Kaunas Airport', 'Kaunas', null, 'LT'],
  ['Hezbollah supporters protest in Beirut amid stand-off with Lebanese government', 'Beirut'],
  ['Technical services in Raqqa implement six box culverts on the Balikh River to mitigate flood effects', 'Raqqa'],
  ['Peru mobilizes 3 helicopters and 115 rescuers for the emergency of the mudslide in Puno', 'Puno'],
  ['Hong Kong to tighten grip on claw machines with licences for devices and premises', 'Hong Kong'],
  ['Yerevan Council Rejects Proposed Resin-Material Plant Over Residential Proximity', 'Yerevan'],
  // Placed by the summary
  ['Russia launches heavy missile attack on Ukraine hours before Christmas ceasefire', 'Zaporizhzhia', 'In the city of Zaporizhzhia, nine people were killed in overnight and morning attacks.'],
  ['Syrian court sentences ex-military police chief to death for torture', 'Damascus', 'A criminal court in Damascus on Wednesday sentenced the former head of the military police.'],
  // Two towns, one name
  ['Fire kills three in Springfield, Illinois', 'Springfield', null, 'US', (p) => p.lon < -89 && p.lon > -90],
  ['Fire kills three in Springfield', null, null, 'US'],
  ['Fire in London, Ontario kills two', 'London', null, 'CA', (p) => p.iso2 === 'CA'],
  // Named, and somewhere else
  ['Moscow says it will respond to new EU sanctions', null],
  ["US drone seized near Tehran's Qeshm Island, claims IRGC", null],
  ['Seoul weighs response after North Korea fires missile', null],
  ['Fifteen killed in strikes across Zaporizhzhia region, Ukraine says', null],
  ['Israeli strikes kill nine in Gaza, medics say', null],
  ['Paris Agreement at ten: what has France done?', null, null, 'FR'],
  ['Manchester United beat Chelsea to go third in the Premier League', null, null, 'GB'],
  ['Multiple casualties in tanker attack off Oman as UAE condemns Iran', null, 'Drones intercepted over Riyadh and other regions: Saudi-led coalition.'],
  ['Trucks cross the bridge at Sinuiju in North Korea again', 'Sinuiju'],
  ['Factory fire in Cheongju, South Korea, kills two', 'Cheongju'],
  ['Two held over blast in Syria', 'Damascus', 'The explosion hit a market in Damascus on Tuesday.'],
  ['Britain sends more aid to Ukraine', null, 'The minister, who was born in London, said the aid would be sent at once.'],
  ['Francesca receives French award', null, 'She was given it in Paris on 7 December 2019.', 'FR'],
];
for (const [title, name, summary = null, only, where] of CITIES) {
  const { countries } = matchCountries(title, summary);
  const place = cityOf(title, summary, only ? [...new Set([only, ...countries])] : countries, null, new Date().toISOString());
  const ok = (place?.name ?? null) === name && (!where || where(place));
  if (!ok) failed += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name ?? 'no city'}: ${title}${ok ? '' : `\n      put on ${place ? `${place.name}, ${place.iso2} (${placeKey(place)})` : 'the country'}`}`);
}

const check = (ok, name, detail = '') => {
  if (!ok) failed += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n      ${detail}`}`);
};

/**
 * The headline does not say where, and the summary names a city. The first is
 * the city, or null where the summary only mentions it. All of them ran in the
 * week before Christmas 2026, and what is long ago depends on that.
 */
const RAN = '2026-12-25T12:00:00Z';
const MENTIONED = [
  // The headline is about another country
  [null, 'Vanuatu gets $US20 million for loss and damage; NZ$6 million for drought', "The funding was approved last week at the 10th meeting of the fund's board in Manila"],
  [null, "2026, the year Canada's prime minister earned international stardom", 'Catapulted onto the international stage by his speech in Davos, Switzerland, in January, Mark Carney cast himself as a symbol of resistance to Donald Trump.'],
  [null, "Is Iran's influence in the Middle East waning?", 'Drone strike near Baghdad kills commander of an Iran-aligned Iraqi armed group.'],
  // and it happened there all the same
  ['Athens', 'Saudi Arabia steps up European defence diplomacy amid escalating Houthi attacks', 'Saudi Defence Minister Prince Khalid bin Salman meets Greek Prime Minister Kyriakos Mitsotakis in Athens on December 22.'],
  ['Dubai', "Britain's Cameron beats Mayer to retain world titles", 'Britain\'s Chantelle Cameron beat Mikaela Mayer by unanimous decision in their rematch to retain her WBO and WBA super-welterweight world titles in Dubai on Thursday.'],
  ['Ankara', 'Turkey, Uzbekistan sign 83-point action plan targeting $10 billion in trade', 'Turkey and Uzbekistan on Thursday signed an 83-point action plan in Ankara to increase annual trade between the two countries to $10 billion.'],
  ['Tbilisi', 'Armenian FM in Georgia: We discussed developments in Armenia-Turkey, Armenia-Azerbaijan processes', 'Ararat Mirzoyan stated this during the press conference following his meeting with Georgian Foreign Minister Maka Botchorishvili, in Tbilisi.'],
  ['Pokhara', 'Home Minister Sudan Gurung visits Pokhara for Tamu Lhosar', 'Kathmandu, December 25 Home Minister Sudan Gurung has arrived in Pokhara, his secretariat said on Friday. During his stay in Nepal'],
  // The government, and not the city it sits in
  [null, 'Trump questions suspected Russian sabotage behind Serbia blasts', "President Donald Trump on Thursday questioned whether Russia was responsible for deadly blasts this month at an explosives plant in Serbia, continuing his pattern of deference toward Moscow and the country's leader."],
  [null, 'Western Equatoria set to graduate former rebel fighters, police recruits ahead of polls', 'Rimbasa said the South Sudan government has discussed the graduation during meetings with national leaders in Juba.'],
  [null, 'As Christmas ceasefire holds, a look at where the Ukraine war stands', 'Officials in Kyiv and Moscow say a two-day Christmas ceasefire is holding.'],
  ['Riyadh', 'Saudi air defences shoot down Houthi drone', 'Saudi forces destroyed a drone launched by the Houthi militia towards Riyadh.'],
  [null, "Finland says downed object 'highly likely' Russian missile", 'It carried explosives, President Alexander Stubb said on Friday, sparking widespread anger at Moscow.'],
  [null, 'US Senate confirms Keith Noreika as ambassador to Lithuania', "The Senate has confirmed attorney Keith Noreika as the country's next ambassador to Lithuania, the US Embassy in Vilnius said Monday."],
  // Where somebody works, or will live
  [null, 'Xiang Biao on why China needs a rethink to give young people purpose', 'Xiang Biao is a social anthropologist who serves as a director of the Max Planck Institute for Social Anthropology in Halle, Germany.'],
  [null, 'China must build up home-grown AI for ethnic minority languages: expert', 'The call by Liang Xiaobo, a professor at the National University of Defence Technology in Changsha, comes as generative AI reshapes information security in China.'],
  ['Changsha', 'Chinese scientists combine more than 10,000 laser beams in world first', 'Researchers at the National University of Defence Technology in Changsha in Hunan province have combined 10,621 laser beams in mid-air.'],
  [null, 'Ancient Greeks Turned Warships Into Floating Stables to Transport Horses', 'A study published in The Annual of the British School at Athens, examines how ships were changed for the task in Greece.'],
  [null, "Viktor Biyagov becomes Armenia's new ambassador to UK", "Biyagov's respective diplomatic residence will be in London."],
  [null, 'High freight rates keep bulk carriers away from ship-breaking yards', 'It makes no sense for owners to send vessels for demolition, said Zhong Zhechao, an independent shipping analyst in Shenzhen.'],
  ['Dubai', 'Paul knocked out before farcical KSI confrontation', 'Jake Paul was knocked out before squaring up to fellow YouTuber KSI on a farcical night in Dubai.'],
  // Long before the news
  [null, 'Jack Draper to miss Australian Open as he continues recovery from arm injury', 'The American crowd saw him last. Draper has not competed since August, when he lost his opening match in Cincinnati.'],
  [null, 'Berisha: 2026, year of renewed hope for Albanians', 'Berisha likened the birth of Christ to the birth of hope, while praising recent protests in Tirana, which he led.'],
  [null, 'Nagenthran slams government over deteriorating law and order in Tamil Nadu', 'Referring to the recent murder of a woman in Coimbatore, the Tamil Nadu BJP chief raised questions about safety in India.'],
  ['Austin', 'Venezuelan man shot by ICE in Texas released from federal custody', 'Federal authorities have released a Venezuelan man who was shot by an ICE agent during a September traffic stop in north Austin, Texas.'],
  ['Taiz', 'Houthi attacks damage 121 houses since October', "Houthi attacks have damaged 121 houses in the Yemeni city of Taiz since October."],
  ['Ho Chi Minh City', 'Vinafis Expo 2027 to attract over 250 exhibitors', 'The event is scheduled to take place in Ho Chi Minh City, Vietnam, from March 31 to April 2, 2027.'],
  [null, 'US, China extend trade truce for 6 months', 'The truce will run on, Donald Trump said on Wednesday, days after he met with Chinese leader Xi Jinping in Miami.'],
  ['Ankara', 'Türkiye, Iraq sign financing deal for joint water projects', 'Türkiye and Iraq signed a deal on Dec. 24 to finance joint water projects following talks in Ankara.'],
  // A good way off
  [null, "Ningbo joins trillion-yuan export club as China's trade machine defies pushback", 'In a historic first for the city south of Shanghai, exports crossed 1.02 trillion yuan.'],
  [null, 'Gabon: Oligui Nguema inaugurates the Kinguélé Aval dam and its 35 MW', 'Built on the Mbei River, some 90 kilometers east of Libreville, the plant will serve the capital.'],
  ['Belgrade', 'Blasts at Serbian arms plant kill 20', 'The explosions about 20 km south of Belgrade injured dozens more.'],
  // Many things at once, or one person's own story
  [null, 'We can be heroes: the inspiring people we met around the world in 2026', 'As a young man, he left his Kenyan countryside home. But in Nairobi he found a new calling.'],
  [null, 'Recap: Iran steps up diplomatic and military messaging over Hormuz', 'Meanwhile, tensions have continued across the region, including a reported Houthi drone launched towards Riyadh, Saudi Arabia.'],
  [null, 'Today in Austria: A roundup of the latest news on Thursday', 'Heavy rain brings a risk of flooding over Christmas, more than 30,000 people in Vienna are off sick.'],
  [null, 'Oil settles flat for the week even as Iran escalates ship attacks', 'Ships in the Strait of Hormuz near Bandar Abbas in Iran.'],
  [null, "Sound and light: that's what I'm looking forward to in 2027", 'There is a store just streets away from my apartment in Paris, France, that I go into regularly.'],
  ['Sarajevo', 'Barbarez: I Turned Down Offers from Other National Teams', "Bosnia and Herzegovina head coach Sergej Barbarez spoke at the Football Association's New Year press conference in Sarajevo."],
  // Two countries at once, a country called after its city, and what two capitals have between them
  [null, "Matan Kahana is trying to bridge Israel's divides - and repair ties with US Democrats", 'The new Knesset speaker wants a hearing for the Israeli Right in Washington and for Diaspora Jews in Jerusalem.'],
  [null, 'Gareth Guadalupe prepares creation of new party to recover confidence of Santomeans', 'He prepares to launch a new political party in São Tomé and Príncipe.'],
  [null, 'Brazil finally says sorry to 9 Chinese citizens jailed and tortured in 1964 coup', 'The apology closes a painful chapter in Beijing–Brasilia relations after more than six decades.'],
  // Said by the headline itself
  [null, 'New York governor extends moratorium on datacenters until end of 2027'],
  ['Nablus', 'Settlers burn vehicles south of Nablus, and condemnation of the harassment of an elderly Jerusalem woman'],
  [null, 'All elected presidents of Artsakh should be under arrest, whether in Baku or Yerevan'],
];
for (const [name, title, summary = null] of MENTIONED) {
  const place = cityOf(title, summary, matchCountries(title, summary).countries, null, RAN);
  check((place?.name ?? null) === name, `${name ?? 'no city'}: ${title}`, `put on ${place ? `${place.name}, ${place.iso2}` : 'the country'}`);
}
check(matchCountries('Another Devastating Fire Destroys Several Structures in Wellington', null, 'SL').countries.join() === 'SL', 'to a paper in Freetown, Wellington is not in New Zealand');
check(matchCountries('Home Minister Sudan Gurung visits Pokhara', null, 'NP').countries.join() === 'NP', 'a minister called Sudan is not the country');

/** A report as it comes out of ingest. */
const now = Date.now();
const report = (title, owner, n = 0, summary = null) => {
  const { countries, primary } = matchCountries(title, null);
  return {
    id: `${owner}-${n}`, title, url: 'https://example.com/', publishedAt: new Date(now - (n + 1) * 60_000).toISOString(),
    outlet: { domain: `${owner}.example`, name: owner, owner, country: null }, sourceType: 'news',
    countries, primaryCountry: primary, categories: [], summary, matchedBy: 'test',
  };
};

// A story is where most of its reports that name a city put it.
{
  const kyiv = cityOf('Missiles hit Kyiv', null, ['UA']);
  const odesa = cityOf('Missiles hit Odesa', null, ['UA']);
  const paris = cityOf('Leaders meet in Paris', null, ['FR']);
  const title = 'Russian missiles kill twelve in Ukraine overnight, emergency service says';
  const placed = (...places) => clusterStories(places.map((place, n) => ({ ...report(title, `paper-${n}`, n), ...(place && { place }) })))[0];
  check(placed(odesa, kyiv, kyiv).place?.name === 'Kyiv', 'a story is in the city most of its reports name');
  check(placed(null, null, kyiv).place?.name === 'Kyiv', 'one report in three that names the city is enough');
  check(placed(null, null, null).place === null, 'a story that names no city stays on its country');
  check(placed(paris, paris, null).place === null, 'nor is it put in a country it is not about');
  {
    // The ship was struck at a port in Yemen, and a few of the reports told of a drone sent towards Riyadh.
    const riyadh = cityOf('Missiles hit Riyadh', null, ['SA']);
    const ship = "Vessel struck at Yemen's Ras Isa port, military sources say";
    const told = (...places) => clusterStories(places.map((place, n) => ({ ...report(ship, `ship-${n}`, n), countries: n ? ['YE', 'SA'] : ['YE'], ...(place && { place }) })))[0];
    check(told(null, riyadh, null, null).place === null, 'one report in four does not move a story to a country its headline does not name');
    check(told(null, riyadh, riyadh, null).place?.name === 'Riyadh', 'half of them do');
    const taiz = cityOf('Missiles hit Taiz', null, ['YE']);
    check(told(null, taiz, null, null, null).place === null, 'nor to another city from the port its headline names');
    const reopens = (title) => clusterStories([null, taiz, null, null].map((place, n) => ({ ...report(title, `taiz-${n}`, n), countries: ['YE'], ...(place && { place }) })))[0];
    check(reopens('Taiz airport in Yemen reopens after twelve years').place?.name === 'Taiz', 'the airport of a city is in that city');
    check(reopens('Houthis seize a key peak above a besieged city in Yemen').place?.name === 'Taiz', 'and one report in four is enough where the headline names no place');
  }
  check(cityAt('UA', placeKey(kyiv))?.name === 'Kyiv' && cityAt('FR', placeKey(kyiv)) === null, 'a city is found again by where it stands, and only in its country');
  const inKyiv = { categories: [], countries: [], regions: [], sourceTypes: [], outlets: [], since: null, minScore: null, confirmedOnly: false, search: null, place: placeKey(kyiv) };
  const [here, there] = [placed(kyiv), placed(odesa)];
  check(matchesFilter(here, inKyiv, () => 'Europe') && !matchesFilter(there, inKyiv, () => 'Europe'), 'the news of one city is only that');
}

// All together, as the hub sees them, so each group is also tested against the rest.
const everything = [...SAME_EVENT, ...DIFFERENT_EVENTS.flat().map((t) => [t])];
const titles = [...new Set(everything.flat())];
const stories = clusterStories(titles.map((t, n) => report(t, `outlet-${n}`, n)));
const storyOf = (title) => stories.find((s) => s.items.some((i) => i.title === title))?.id;
for (const group of SAME_EVENT) {
  check(new Set(group.map(storyOf)).size === 1, `one story: ${group[0]}`, `split into ${new Set(group.map(storyOf)).size}`);
}
for (const [a, b] of DIFFERENT_EVENTS) check(storyOf(a) !== storyOf(b), `kept apart: ${a.slice(0, 40)} / ${b.slice(0, 40)}`);

for (const group of SAME_WITH_SUMMARIES) {
  // With everything else that ran, so that words are as rare as they would be.
  const all = clusterStories([...titles.map((t, n) => report(t, `outlet-${n}`, n)), ...group.map(([t, sum], n) => report(t, `extra-${n}`, n, sum))]);
  const ids = new Set(group.map(([t]) => all.find((s) => s.items.some((i) => i.title === t))?.id));
  check(ids.size === 1, `one story by its summaries: ${group[0][0].slice(0, 60)}`, `split into ${ids.size}`);
}
{
  const all = clusterStories(TWO_BATTLES.flat().map((t, n) => report(t, `outlet-${n}`, n)));
  const [a, b] = TWO_BATTLES.map((group) => new Set(group.map((t) => all.find((s) => s.items.some((i) => i.title === t))?.id)));
  check(![...a].some((id) => b.has(id)), 'two battles stay two stories');
}

// A report left out while its story was still small, and taken in at the end.
{
  const RUSSIAN_BARRAGE = [
    ['Ukraine: Christmas holiday ceasefire goes into effect', 'A much-awaited Christmas ceasefire has gone into effect in Ukraine. The hours leading up to the break were anything but peaceful, however, with Russia pummeling the capital Kyiv.', '21:24'],
    ['Russian Missile and Drone Barrage Kills 17 Across Ukraine Ahead of Ceasefire', 'Russian missile and drone strikes killed 17 people and injured dozens across Ukraine just hours before a planned Christmas ceasefire. Zelensky said Moscow launched 76 missiles and more than 240 drones', '21:00'],
    ['Deadly Russian Strikes Hit Kyiv Hours Before Planned Christmas Cease-Fire', 'Ukrainian emergency crews raced to put out fires in Kyiv after Russian missile and drone strikes on December 23 that left at least seven people dead.', '18:23'],
    ['France hits out at Russian strikes on Ukraine ahead of Christmas ceasefire', 'France on Wednesday condemned a wave of Russian strikes on Ukraine that killed at least 18 people and caused widespread power cuts in the capital Kyiv, hours before a Christmas ceasefire was due to', '15:55'],
    ['Russia launches heavy missile attack on Ukraine hours before Christmas ceasefire', 'In the city of Zaporizhzhia, nine people were killed in overnight and morning attacks.', '09:11'],
    ['Russian missile strike kills two in Kyiv a day before Christmas ceasefire, leaving parts of the city without power, heating, and water', 'A Russian missile attack on Kyiv killed two people and injured another 18 overnight on December 23, the State Emergency Service of Ukraine said.', '08:15'],
    ['At Least 19 Killed Across Ukraine As Russia Launches Attacks Ahead Of Christmas Cease-Fire', "Russia's ballistic missile and drone attacks on Ukraine killed at least nine people and injured more than 20 others, just hours before a Christmas cease-fire is set to take hold.", '07:44'],
  ];
  const all = clusterStories(RUSSIAN_BARRAGE.map(([t, summary, at], n) => ({ ...report(t, `outlet-${n}`, n), summary, publishedAt: `2026-12-23T${at}:00.000Z` })));
  check(all.length === 1, 'a report left out early joins its story once the story is known');

  // One of its reports is good news by itself. The story is not.
  const truce = 'Christmas ceasefire takes effect in Ukraine';
  const labelled = [...RUSSIAN_BARRAGE, [truce, RUSSIAN_BARRAGE[0][1], '22:05']]
    .map(([t, summary, at], n) => ({ ...report(t, `outlet-${n}`, n), summary, categories: categorize(t, summary).categories, publishedAt: `2026-12-23T${at}:00.000Z` }));
  const story = clusterStories(labelled).find((s) => s.items.some((i) => i.title === truce));
  check(labelled.at(-1).categories.includes('good') && story.items.length > 5 && !story.categories.includes('good') && story.categories.includes('war'),
    'a story is good news only by the headline it is shown under', `${story.items.length} reports, "${story.title}": ${story.categories.join(', ')}`);
}

// One agency's text in several papers.
{
  // Words that are in the news all week say little about which story it is, each for itself.
  const week = Array.from({ length: 240 }, (_, n) => report(`${['Israeli strikes hit', 'Palestinian officials visit', 'Officials discuss Gaza after', 'Strikes kill'][n % 4]} place${n} with thing${n * 7}`, `week-${n}`, n));
  const title = 'Israeli strikes in Gaza kill eight people, Palestinian officials say';
  const reprints = [report(title, 'ary', 5), report(title, 'almonitor', 40), report(`${title} `.replace(',', ' –'), 'straits', 60)];
  const [story, ...others] = clusterStories([...week, ...reprints]).filter((s) => s.items.some((i) => reprints.includes(i)));
  check(!others.length && story.items.length === 3, 'the very same headline in three papers is one story', `split into ${others.length + 1}`);
  check(story.outletCount === 1 && story.confidence === 'single-source', 'and they do not confirm each other', `${story.outletCount}`);
  const own = report('Eight dead as Israeli strikes hit Gaza, Palestinian officials say', 'bbc', 30);
  const told = clusterStories([...reprints, own]).find((s) => s.items.includes(own));
  check(told.items.length === 4 && told.outletCount === 2, 'one in its own words does', `${told.items.length} reports, ${told.outletCount} voices`);
  const late = { ...report(title, 'ary', 0), id: 'again', publishedAt: new Date(now - 20 * 3_600_000).toISOString() };
  check(clusterStories([...week, reprints[0], late]).filter((s) => s.items.some((i) => i === late || i === reprints[0])).length === 2, 'what one paper prints again a day later is something new');
  check(clusterStories(week).length > 200, 'none of the rest is joined by it', `${clusterStories(week).length}`);
}

// Who counts as a separate voice, and when something happened.
{
  const unknown = (title, domain, n) => { const r = report(title, 'x', n); return { ...r, id: domain, outlet: { ...r.outlet, domain, name: domain, owner: `domain:${domain}` } }; };
  const title = 'Trump warns proposed US chip export curbs to China could trigger trade war';
  const [copies] = clusterStories([unknown(title, 'batonrougepost.com', 0), unknown(title, 'iraqsun.com', 1), unknown(title, 'irishsun.com', 2)]);
  check(copies.outletCount === 1 && copies.confidence === 'single-source', 'sites whose owner is not known do not confirm each other');
  const [backed] = clusterStories([unknown(title, 'batonrougepost.com', 0), unknown(title, 'iraqsun.com', 1), report('US chip export curbs to China could trigger trade war, Trump warns', 'bbc', 2)]);
  check(backed.outletCount === 2, 'together they count as one beside an outlet that is known', `${backed.outletCount}`);

  const small = ['Harbour reopens in Peru', 'Teachers march in Lima, Peru', 'Peru signs lithium contract', 'Peru museum recovers stolen mask'];
  const rising = (via) => buildRollup(small.map((t, n) => ({ ...report(t, `o${n}`, n), via })), null).countries.get('PE').rising;
  check(rising('bbc-world'), 'four stories within the hour are a rise');
  check(!rising('gdelt-doc'), 'four that a search found within the hour are not');
}

// What a national paper says without naming its own country, and what is kept of sport.
{
  const at = new Date(Date.now() - 60_000).toUTCString();
  const read = (id, ...titles) =>
    LIVE_SOURCES.find((s) => s.id === id).parse(
      `<rss><channel>${titles.map((t, n) => `<item><title>${t}</title><link>https://paper.example/${id}/${n}</link><pubDate>${at}</pubDate></item>`).join('')}</channel></rss>`,
    ).items;

  const [home] = read('nyasatimes', 'Parliament passes budget after long debate');
  check(home?.countries.join() === 'MW' && home.primaryCountry === null, 'a paper that names no country is read as speaking of its own', JSON.stringify(home?.countries));
  const again = relabel(home);
  check(again.countries.join() === 'MW' && again.primaryCountry === null && again.matchedBy === home.matchedBy, 'and still is when the rules change');
  const [abroad] = read('nyasatimes', 'Kenya parliament passes budget after long debate');
  check(abroad.countries.join() === 'KE', 'one that names another country is about that one', abroad.countries.join());
  check(read('hindustantimes', 'Parliament passes budget after long debate').length === 0, 'elsewhere, one that names none is left out');
  const { countries, stories } = buildRollup([{ ...home, seenAt: home.publishedAt }], null);
  check(countries.get('MW').topics.politics === 1, "it counts among its country's stories", JSON.stringify(countries.get('MW').topics));
  const all = { categories: [], countries: [], regions: [], sourceTypes: [], outlets: [], since: null, minScore: null, confirmedOnly: false, search: null, place: null };
  const shown = (narrowed) => matchesFilter(stories[0], { ...all, ...narrowed }, () => 'Africa');
  const video = { ...home, id: 'video', url: 'https://video.example/1', title: 'Volcano erupts in Iceland', sourceType: 'tv', countries: ['IS'], primaryCountry: 'IS', matchedBy: 'name', seenAt: home.publishedAt };
  const { newest } = buildRollup([{ ...home, seenAt: home.publishedAt }, video], null).counts;
  check(Object.keys(newest).join() === 'tv' && newest.tv === new Date(video.publishedAt).toISOString(), 'a source is on offer for what is on that list, and not for what is only on a country\'s', JSON.stringify(newest));
  check(!shown({}) && shown({ countries: ['MW'] }) && shown({ regions: ['Africa'] }), "and is in its country's news and not in everybody's");

  const gunmen = read('nyasatimes', 'Gunmen kill twelve soldiers in ambush').map((i) => ({ ...i, seenAt: i.publishedAt }));
  const same = gunmen.map((i) => ({ ...i, id: 'other', url: 'https://other.example/1', outlet: { domain: 'other.example', name: 'Other', owner: 'Other', country: 'MW' } }));
  check(buildRollup([...gunmen, ...same], null).countries.get('MW').status === 'unknown', 'it never says that there is fighting there');

  const sport = read('bbc-sport', 'Arsenal beat Chelsea in cup tie', 'Kipchoge breaks marathon world record in Berlin');
  check(sport.length === 1 && /Kipchoge/.test(sport[0].title), 'of sport, only what was achieved is kept', sport.map((i) => i.title).join(' | '));
}

// Reports in Arabic, before and after they are put into English.
{
  const FIGURES = [
    ['مقتل 40 شخصا', '40 people killed', true],
    ['مقتل 40 شخصا', 'Forty people killed', true],
    ['مقتل 40 شخصا', '14 people killed', false],
    ['بيع 40 ألف قنبلة', 'Sale of 40,000 bombs', true],
    ['مقتل ٤٠ شخصا', '40 people killed', true],
    ['مقتل ٤٠ شخصا', '14 people killed', false],
    ['نزوح 1,250 عائلة', '1,250 families displaced', true],
    ['صفقة بقيمة 2.8 مليار دولار', 'A deal worth $2.8 billion', true],
    ['صفقة بقيمة 2.8 مليار دولار', 'A deal worth $28 billion', false],
    ['مقتل 3 جنود', 'Three soldiers killed', true],
  ];
  for (const [arabic, english, want] of FIGURES) check(figuresKept(arabic, english) === want, `figures ${want ? 'kept' : 'changed'}: ${english}`);

  const asked = [
    { title: 'العراق يستبعد انطلاق الهجمات من أراضيه', summary: 'قالت لجنة التحقيق إن الهجمات لم تنطلق من داخل البلاد.' },
    { title: 'مقتل 40 شخصا في انهيار جسر', summary: null },
    { title: 'اليمن يدعو مجلس الأمن إلى تحرك عاجل', summary: 'طالبت الحكومة بإنهاء حصار 12 قرية.' },
    { title: 'الذهب يتراجع قبيل قرار الفائدة', summary: null },
    { title: 'آلاف اليمنيين لجأوا إلى جيبوتي بسبب الحرب.. وتحذيرات من أزمة', summary: null },
  ];
  const read = readAnswer(
    ['1H: Iraq rules out attacks launching from its territory.', '1S: The committee said the attacks did not come from inside the country.',
      '2H: 14 killed in bridge collapse', '3H: Yemen calls on Security Council.. urgent action needed', '3S: The government demanded an end to the siege of 21 villages.',
      '4H: الذهب يتراجع before the decision', '5H: Thousands of Yemenis fled to Djibouti due to war.. and warnings of a crisis'].join('\n'),
    asked,
  );
  check(read[0]?.title === 'Iraq rules out attacks launching from its territory' && read[0].summary?.startsWith('The committee'), 'an answer is read back in order');
  check(read[1] === null, 'a translation with another death toll is not used');
  check(read[2]?.title === 'Yemen calls on Security Council: urgent action needed' && read[2].summary === null, 'a wrong summary goes, its headline stays');
  check(read[3] === null, 'one left half in Arabic is not used');
  check(read[4]?.title === 'Thousands of Yemenis fled to Djibouti due to war, and warnings of a crisis', 'the pauses of an Arabic headline become English ones', read[4]?.title);
  check(readAnswer('I cannot help with that.', asked).every((t) => t === null), 'an answer that is not a translation is not used');

  const hijri = new Intl.DateTimeFormat('en-u-ca-islamic-umalqura', { day: 'numeric', year: 'numeric', timeZone: 'UTC' }).formatToParts(new Date(now - 86_400_000));
  const part = (type) => hijri.find((p) => p.type === type).value;
  const feedOf = (date) => parseFeed(`<rss><channel><item><title>خبر</title><link>https://24.ae/article/1/</link><pubDate>${date}</pubDate></item></channel></rss>`)[0]?.publishedAt ?? null;
  const yesterday = new Date(now - 86_400_000).toISOString().slice(0, 10);
  const got = feedOf(`الخميس, ${part('day')} رجب ${part('year')} 09:50:23 +0400`);
  check(got === `${yesterday}T05:50:23.000Z`, 'a date in the Islamic calendar is read', `got ${got}`);
  check(feedOf('الخميس, 15 رجب 1390 09:50:23 +0400') === null, 'one from another year is not guessed at');

  const SECTIONS = [
    ['https://x.example/a/b', ['رياضة'], true], ['https://x.example/a/b', ['رياضة سعودية', 'الدوري'], true], ['https://www.okaz.com.sa/sport/123', [], true],
    ['https://x.example/a/b', ['سياسة'], false], ['https://x.example/news/sport-boycott-of-israel', [], false], ['not an address', ['العالم'], false],
  ];
  for (const [link, categories, want] of SECTIONS) check(offSubject({ link, categories }) === want, `${want ? 'left out' : 'read'}: ${categories.join(', ') || link}`);

  const arabic = { ...report('Sudan army says it retook Bara in North Kordofan', 'arabic-paper', 0), original: { language: 'ar', title: 'الجيش السوداني' } };
  const [story] = clusterStories([arabic, report('Sudan army says it has retaken Bara in North Kordofan', 'english-paper', 5)]);
  check(story.items.length === 2 && !story.primary.original, "a story goes by an outlet's own words before a translation");
}

// The papers of small places: what they mean by a name, what of theirs is news, and their languages.
{
  const NAMES = [
    ['Congolese president opens hospital in Dolisie', 'CG', 'CG'], ['Congolese army retakes town from rebels', null, 'CD'],
    ['Jersey hospital work begins in spring', 'JE', 'JE'], ['New Jersey hospital work begins in spring', null, 'US'],
    ['St. Thomas man held without bail', 'VI', 'VI'], ['Ascension residents vote for council', 'SH', 'SH'],
    ['Chagossians win right to return', null, 'IO'], ['Ivorian cocoa farmers paid more', null, 'CI'], ['Angolan bank cuts rates', null, 'AO'],
    ['Pope Leo calls for peace in Lebanon', null, 'LB,VA'], ['Saharawi refugees receive aid', null, 'EH'],
  ];
  for (const [title, home, want] of NAMES) {
    const got = matchCountries(title, null, home).countries.sort().join();
    check(got === want, `${home ? `in a paper of ${home}: ` : ''}${title}`, `got ${got}`);
  }
  check(matchCountries('Pope Leo calls for peace in Lebanon').primary !== 'VA', 'what a pope says about a country is not led by the Vatican');

  const NOTICES = [
    ['https://x.example/sport/cup-final', [], 'Cup final', true], ['https://x.example/2026/a', ['Opinie'], 'Het land', true],
    ['https://x.example/a', ['Nécrologie'], 'Le 24 décembre', true], ['https://x.example/a', ['Notices'], 'Notice of Lost Land Certificate', true],
    ['https://x.example/a', ['Kuba', 'Buitenland'], 'Havana', true], ['https://x.example/a', ['Politique', 'Nominations', 'Hauts emplois de l’État'], 'Conseil des ministres', false],
    ['https://x.example/a', ['Weather'], 'Cyclone warning for the island', false], ['https://x.example/a', ['santé', 'maladie', 'sport'], 'Le cœur', true],
  ];
  for (const [link, categories, title, want] of NOTICES) check(notNews({ link, categories, title }) === want, `${want ? 'no news' : 'news'}: ${title}`);

  const at = new Date(Date.now() - 60_000).toUTCString();
  const read = (id, title, description = '', section = '') =>
    LIVE_SOURCES.find((s) => s.id === id).parse(
      `<rss><channel><item><title>${title}</title><link>https://paper.example/${id}/1</link><pubDate>${at}</pubDate><description>${description}</description><category>${section}</category></item></channel></rss>`,
    ).items[0];
  const chess = read('iomtoday', 'More than 60 youngsters take part in chess tournament');
  check(chess?.local && chess.countries.join() === 'IM' && !chess.categories.length, 'a small island keeps its small news');
  const all = { categories: [], countries: [], regions: [], sourceTypes: [], outlets: [], since: null, minScore: null, confirmedOnly: false, search: null, place: null };
  const [shown] = buildRollup([{ ...chess, via: 'iomtoday', seenAt: chess.publishedAt }], null).stories;
  check(!matchesFilter(shown, all, () => 'Europe') && matchesFilter(shown, { ...all, countries: ['IM'] }, () => 'Europe'), 'on its own page and nowhere else');
  const { countries: counted } = buildRollup([{ ...chess, via: 'iomtoday', seenAt: chess.publishedAt }], null);
  check(counted.get('IM').newsCount24h === 0 && counted.get('IM').localCount24h === 1, 'and counted apart from the news of the world');
  check(!read('liezeit', 'Der Rektor war beliebt').categories.length, 'German words are not read as English ones', read('liezeit', 'Der Rektor war beliebt').categories.join());
  check(read('liezeit', 'Die Regierung tagt', '', 'Politik').categories.join() === 'politics', 'its sections are');
  const ends = (summary) => read('iomtoday', 'Ramsey harbour bridge reopens', summary)?.summary;
  check(ends('The bridge is open again after […] The post Ramsey harbour bridge reopens appeared first on Paper.') === 'The bridge is open again after…', 'a summary loses its signature', ends('The bridge is open again after […] The post Ramsey harbour bridge reopens appeared first on Paper.'));
  check(ends('The bridge is open again. [...]') === 'The bridge is open again.', 'and dots after a whole sentence');
  const LEFTOVERS = [
    ['aip', 'Côte d’Ivoire-AIP/ Divo honore ses agents', 'Divo, 24 déc 2026 (AIP) – Une soirée a eu lieu à Divo.', 'Divo honore ses agents', 'Une soirée a eu lieu à Divo.'],
    ['infosgabon', 'Un barrage de 35 MW', 'Libreville, Jeudi 24 Décembre 2026 (Infos Gabon) – La centrale est inaugurée.', 'Un barrage de 35 MW', 'La centrale est inaugurée.'],
    ['gabonmediatime', 'Un audit complet', 'Administration Gabon I Un audit est lancé.', 'Un audit complet', 'Un audit est lancé.'],
    ['gabonmediatime', 'Un audit complet', 'Justice au Gabon : un audit est lancé.', 'Un audit complet', 'Justice au Gabon : un audit est lancé.'],
    ['nyan', 'Tomteloppet', 'Se bilderna här! TEXT: Namn Namnsson namn@paper.example Hittat ett fel i texten? Hör av dig här.', 'Tomteloppet', 'Se bilderna här!'],
    ['diariandorra', 'Avís groc per vent', 'S’espera fins a les 21 h wf_cms.rss.read_more', 'Avís groc per vent', 'S’espera fins a les 21 h'],
    ['diariandorra', 'Haurem de seure a parlar', 'Haurem de seure a parlar wf_cms.rss.read_more', 'Haurem de seure a parlar', null],
  ];
  for (const [id, title, summary, wantTitle, wantSummary] of LEFTOVERS) {
    const got = read(id, title, summary);
    check(got?.title === wantTitle && got.summary === wantSummary, `${id}: only the news of "${wantTitle}" is kept`, JSON.stringify([got?.title, got?.summary]));
  }

  const FIGURES = [
    ['it', 'Banche: aumenti fino al 3,2%', 'Banks: increases up to 3.2%', true], ['it', 'Banche: aumenti fino al 3,2%', 'Banks: increases up to 32%', false],
    ['de', 'Sechs Prozent der 45‘400 Versicherten', 'Six percent of the 45,400 insured', true], ['nl', 'Schade van 10.000 euro', 'Damage of 10,000 euros', true],
    ['nl', 'Schade van 10.000 euro', 'Damage of 10 euros', false], ['fr', 'La FMCT lève 12,2 milliards de FCFA', 'FMCT raises 12.2 billion FCFA', true],
    ['fr', 'La FMCT lève 12,2 milliards de FCFA', 'FMCT raises 122 billion FCFA', false], ['es', 'Una inversión de 2.500 millones', 'An investment of 2.5 billion', true],
  ];
  for (const [language, original, english, want] of FIGURES) check(figuresKept(original, english, language) === want, `figures ${want ? 'kept' : 'changed'}: ${english}`);

  const asked = [
    { title: 'BNA alerta para 32 aplicações de crédito ilegal', summary: 'Regulador identificou aplicações digitais sem autorização.' },
    { title: 'Governo dá tolerância de ponto nos dias 24 e 31 de dezembro', summary: null },
  ];
  const answered = readAnswer(
    ['1S: BNA warns of 32 illegal credit apps', '1S: The regulator identified digital apps without authorization.', '2H: Governo dá tolerância de ponto nos dias 24 e 31 de dezembro'].join('\n'),
    asked, 'pt',
  );
  check(answered[0]?.title === 'BNA warns of 32 illegal credit apps' && answered[0].summary?.startsWith('The regulator'), 'a headline labelled as a summary is still read');
  check(answered[1] === null, 'one handed back untranslated is not used');
}

// Which countries a story told by many is about.
{
  const told = 'abcdefghi'.split('').map((o, n) => report('Russian missile attacks on Ukraine kill at least 20 people before Christmas ceasefire', o, n));
  const aside = report('Canada condemns Russian missile attacks on Ukraine that kill at least 20 before Christmas ceasefire', 'j', 9);
  const [story] = clusterStories([...told, aside]);
  check(story.items.length === 10 && !story.countries.includes('CA') && ['RU', 'UA'].every((c) => story.countries.includes(c)),
    'one report in ten does not make it news from Canada', `${story.items.length} reports, ${story.countries}`);
  const both = clusterStories([told[0], aside])[0];
  check(both.items.length === 2 && both.countries.includes('CA'), 'one in two does', String(both.countries));
}

// Statuses, from the reports to the colour on the globe.
const statusOf = (iso2, ...reports) =>
  deriveStatuses({
    datasetByCountry: new Map(), stories: clusterStories(reports.map(([t, o], n) => report(t, o, n))), datasetCoversWorld: false,
  }).get(iso2)?.status ?? 'unknown';
const STATUSES = [
  ['one strike, two owners', 'YE', 'tension', ['Houthis and Yemen government trade blame after strike kills 17', 'a'], ['Strike kills 17 as Yemen government and Houthis trade blame', 'b']],
  ['two strikes, two owners', 'YE', 'conflict', ['Houthis and Yemen government trade blame after strike kills 17', 'a'], ['Drones hit fuel depot near Aden as fighting between Yemen forces and Houthis spreads', 'b']],
  ['the same strike, one owner twice', 'YE', 'unknown', ['Houthis and Yemen government trade blame after strike kills 17', 'a'], ['Yemen’s Houthis say Saudi strike kills at least 19 at civilian camp', 'a']],
  ['two landslides, two owners', 'PE', 'unknown', ['Dozens killed in second deadly mudslide in Peru in a week', 'a'], ['Death toll from landslide in southern Peru climbs to 34', 'b']],
  ['one shooting by gunmen', 'AU', 'tension', ['Gunmen open fire at Sydney shopping centre in Australia', 'a'], ['Gunmen open fire in Sydney shopping centre, Australia police say', 'b']],
  ['street clashes, twice', 'BD', 'tension', ['Clashes in Bangladesh leave dozens hurt before former leader returns', 'a'], ['Fresh clashes reported in Bangladesh capital overnight', 'b']],
  ['another country\'s war', 'QA', 'unknown', ['Chinese firm to build rail tunnels in Qatar amid Iran war', 'a'], ['Qatar signs rail tunnel deal amid Iran war', 'b']],
  [
    'one great battle, eight owners', 'UA', 'conflict',
    ...'abcdefgh'.split('').map((o) => ['Russian strikes kill at least 14 in Ukraine ahead of Christmas ceasefire', o]),
  ],
  [
    'a war that three of eight call a war', 'UA', 'war',
    ...'abcde'.split('').map((o) => ['Russian strikes kill at least 14 in Ukraine ahead of Christmas ceasefire', o]),
    ...'fgh'.split('').map((o) => ['Fifth Christmas of war in Ukraine begins with a ceasefire', o]),
  ],
  ['a trade truce and an old war', 'CN', 'unknown', ['Christmas Eve: U.S.-China Trade Truce & Ukraine Ceasefire', 'a'], ['Forget Christmas Eve? Chinese state media pushes Korean war victory date', 'b']],
  ['ships hit off its coast', 'RO', 'tension', ['Canada, EU condemn Russia for drone strikes on 3 ships in Romanian waters', 'a'], ['Captain missing, fire aboard ship in Romanian waters after suspected drone strike', 'b']],
  ['ships hit in a gulf named after it', 'OM', 'tension', ['Two Indian crew missing, three injured after projectile strikes oil tanker off Oman', 'a'], ['US launches missile strike on Panama-flagged vessel in Gulf of Oman', 'b']],
  ['a massacre that is only proposed', 'FR', 'unknown', ['Israeli rabbi proposes ‘horrific massacre’ of French people to drive Islam out of France', 'a'], ['Post-UNIFIL: Paris moves and withdrawal clashes with weapons', 'b']],
  ['a pipeline that reopens', 'LY', 'unknown', ['Libya restarts key oil pipeline shuttered by militia', 'a'], ['Libya: reopening an oil pipeline closed by gunmen 53 days ago', 'b']],
  ['attacks on two days', 'KW', 'conflict', ['Kuwaiti air defences thwart drone attacks', 'a'], ['Iran claims missile strike on US Patriot system in Kuwait after failed American attack', 'b']],
  ['attacks from across the border', 'SA', 'conflict', ['Coalition: Interception of 4 drones launched by Houthi militia towards Riyadh region', 'a'], ['Coalition: Houthi Drone Attack Targets Gas Company in Jeddah', 'b']],
  ['somebody else\'s embassy', 'CA', 'unknown', ['Canada says Russian drone strike damaged diplomatic accommodation in Kyiv', 'a'], ['Canada, EU condemn Russia for drone strikes on 3 ships in Romanian waters', 'b']],
];
const FRICTION = [
  ['one that lifts sanctions', 'GB', 'unknown', ['Britain lifts sanctions on "Syriatel" company', 'a'], ['Second Iranian-owned bank in London seeks administration after UK sanctions', 'b']],
  ['stocks that rise on another\'s eased tensions', 'KR', 'unknown', ['Seoul stocks up late Thurs. morning amid eased U.S.-China trade tensions', 'a'], ['Seoul stocks open higher on eased US-China trade tensions', 'b']],
  ['a crisis that is over', 'BR', 'unknown', ['Brazil and US end ambassador crisis after months of tension', 'a'], ['Brazil approves US ambassador, easing months of tension', 'b']],
  ['disputes over whisky and a car', 'IN', 'unknown', ['India releases whisky batch after dispute over trade deal', 'a'], ['Indian carmaker escalates trademark dispute', 'b']],
  ['a dispute between two countries', 'ET', 'tension', ['Ethiopia seeks new leverage in its water dispute with Egypt', 'a'], ['Ethiopia rejects Egypt demands as Nile dam dispute deepens', 'b']],
  ['new sanctions', 'CN', 'tension', ['China imposes sanctions on US arms makers over Taiwan', 'a'], ['Chinese ministry threatens fresh sanctions on US firms', 'b']],
  ['a succession and a call to invest', 'UG', 'unknown', ['Arrest of Uganda\'s former army chief exposes succession tensions', 'a'], ['Diaspora Leaders Urge Uganda to Protect Local Industries, Mobilise Investment', 'b']],
  ['troops on the move', 'ET', 'tension', ['Ethiopia mobilises more troops near Eritrea', 'a'], ['Ethiopia and Eritrea in border standoff', 'b']],
  ['threats, and no fighting', 'CU', 'tension', ['Cuba responds to Trump: Ready to face any military operation', 'a'], ['Trump says he\'ll decide within weeks on possible Cuba military operations', 'b']],
  ['one that speaks up for another', 'CN', 'unknown', ['Trump Should "Cease Threats Of Force": China Backs Cuba Against US', 'a'], ['China backs Cuba and says US should cease threats of force', 'b']],
  ['a truce extended despite tensions', 'CN', 'unknown', ['US, China agree to extend trade truce for six months despite chip tensions', 'a'], ['US and China extend trade truce until July 2027 despite tensions over chip restrictions', 'b']],
  ['one standoff, and a truce that is extended', 'CN', 'unknown', ['US-China trade ‘truce’ extended amid chip law tension', 'a'], ['US Congress opens new chapter in standoff with China over chips used in AI', 'b']],
  ['a truce that frays', 'AM', 'tension', ['Tensions rise on Armenia border as truce frays', 'a'], ['Armenia and Azerbaijan in standoff as truce frays', 'b']],
  ['parties that fall out', 'IN', 'unknown', ["Rahul Gandhi's refusal to soften his stance causes opposition INDIA bloc tensions", 'a'], ['INDIA bloc tensions grow as allies in India quarrel over seats', 'b']],
  ['an invasion that is only feared', 'CU', 'tension', ['Cuba braces for possible US military strike with air-raid drills, school exercises', 'a'], ['Cuba-US tensions high as marines hold drills', 'b']],
  ['ants, and a war long over', 'JP', 'unknown', ['Japan faces growing fire ant threat as invasions hit record high', 'a'], ['Japanese invasion history behind village\'s pick as armed forces\' Kampung Angkat Madani', 'b']],
  ["a war that is only studied", 'CN', 'unknown', ["US Pentagon: China is enhancing its capabilities to invade Taiwan", 'a'], ["China to focus on domestic priorities in 2027, Taiwan invasion improbable", 'b'], ["Secret Air Force study finds US vulnerable to a China war and unprepared for Trump’s Iran foray: report", 'c'], ["US ‘needs 10 years to arm for war with China’", 'd'], ["Report : Secret study says Air Force wasnt ready for Iran war , risks China conflict", 'e'], ["In Africa, Chinese investors on the offensive in the poultry sector", 'f'], ["One million chips stronger than one million soldiers: Secrets of the new US-China war", 'g']],
  ["an invasion that is only talked of", 'TW', 'unknown', ["Taiwan rejects reported Trump remarks on 'inevitable' Chinese invasion", 'a'], ["Taiwan rejects reported Trump remarks on ‘inevitable’ Chinese invasion", 'b'], ["Taiwan rejects reported remarks from Trump on an 'inevitable' Chinese invasion", 'c'], ["Taiwan expands arsenal of less-lethal weapons to counter Beijing’s maritime militia", 'd'], ["Pentagon monitors development in Chinese military capabilities to invade Taiwan", 'e']],
  ["one that is under way", 'UA', 'conflict', ["Russian troops invade Sumy region as Ukraine evacuates villages", 'a'], ["Ukraine says Russian invasion force pushed back near Sumy", 'b'], ["Air strike on Kharkiv kills 12, Ukraine says", 'c']],
  ['rising tensions', 'CU', 'tension', ['Cuba-US tensions high as marines hold drills', 'a'], ['Cuba warns of standoff with Washington', 'b']],
];
for (const [name, iso2, want, ...reports] of FRICTION) {
  const got = buildRollup(reports.map(([t, o], n) => report(t, o, n)), null).countries.get(iso2)?.status ?? 'unknown';
  check(got === want, `${name}: ${iso2} is ${want}`, `got ${got}`);
}
for (const [name, iso2, want, ...reports] of STATUSES) {
  const got = statusOf(iso2, ...reports);
  check(got === want, `${name}: ${iso2} is ${want}`, `got ${got}`);
}

// What people are discussing, as the forum's feed gives it. All real headlines.
{
  const now = Date.parse('2026-12-25T12:00:00Z');
  const post = (n, title, comments, { points = 100, hours = 5, article = `https://www.theguardian.com/${n}`, link = `https://lemmy.world/post/${n}` } = {}) =>
    `<item><title>${title}</title><link>${link}</link><description><![CDATA[submitted by <a href="https://lemmy.world/u/a">somebody</a> to <a href="https://lemmy.world/c/world">world</a><br>${points} points | <a href="${link}">${comments} comments</a>${article && `<br><a href="${article}">${article}</a>`}<p>And 5 points | 500 comments</p>]]></description><guid>${link}</guid><pubDate>${new Date(now - hours * 3_600_000).toUTCString()}</pubDate></item>`;
  const read = (...posts) => parseDiscussions(`<rss><channel>${posts.join('')}</channel></rss>`, now);
  const got = read(
    post(1, 'Dutch court bans sale of Meta smart glasses over personal privacy concerns', 10),
    post(2, 'The Netherlands bans sales of Meta&#39;s smart glasses over privacy concerns', 11, { article: 'https://www.engadget.com/x' }),
    post(3, 'Judge bans sale of Meta-camera glasses in the Netherlands', 6, { article: 'https://nos.nl/x' }),
    post(4, 'Javier Milei says Trump will help take UK’s Falkland Islands', 43, { article: 'https://www.newsweek.com/x' }),
    post(5, 'Trump questions suspected Russian sabotage behind Serbia blasts', 8),
    post(6, 'Astronauts face urgent Christmas Eve spacewalk for ISS repairs', 8, { hours: 3 }),
    post(7, 'German teenager trainsurfs from Hamburg to Hanover', 7),
  );
  check(got.map((d) => d.comments).join() === '43,11,8,8', 'the most discussed first, one event once, and no more than four', JSON.stringify(got.map((d) => [d.comments, d.title])));
  check(got[1]?.title === "The Netherlands bans sales of Meta's smart glasses over privacy concerns" && got[1].url === 'https://lemmy.world/post/2', 'the liveliest post stands for the event', JSON.stringify(got[1]));
  check(got[2]?.url.endsWith('/6') && got[0]?.outlet === 'Newsweek', 'of two as lively the newer is first, and the outlet has its name', JSON.stringify(got));
  check(!JSON.stringify(got).includes('/u/'), 'nobody is named');
  for (const [name, given] of [
    ['with hardly a comment', { comments: 4 }],
    ['voted down', { points: 0 }],
    ['from three days ago', { hours: 72 }],
    ['with no article', { article: '' }],
    ['that leads to another site', { link: 'https://lemmy.world.example.com/post/8' }],
    ['that is no post', { link: 'https://lemmy.world/u/8' }],
  ]) {
    const { comments = 50, ...rest } = given;
    check(read(post(8, 'Mexico seeks to make SpaceX pay for rocket debris cleanup in Gulf', comments, rest)).length === 0, `a post ${name} is left out`);
  }
  check(read().length === 0, 'an empty forum is an empty list');
}
exit(failed ? 1 : 0);
