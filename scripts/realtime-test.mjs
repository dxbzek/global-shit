#!/usr/bin/env node
/**
 * End-to-end test of the live path.
 *
 * Runs against `wrangler dev` with FETCH_BRIDGE pointed at
 * scripts/fixture-bridge.mjs, so the only things faked are the upstream and,
 * with PACE_SCALE, the clock's patience: the sweep, storage, clustering,
 * diffing and WebSocket push are the real ones.
 *
 *   npm run test:live
 */

import { request } from 'node:http';
import { env, exit } from 'node:process';
import { inflateSync } from 'node:zlib';

const APP = env.APP_URL ?? 'http://127.0.0.1:8787';
const FIXTURE = env.FIXTURE_URL ?? 'http://127.0.0.1:8899';

const results = [];
const check = (name, ok, detail = '') => {
  results.push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
};

const get = async (path) => (await fetch(`${APP}${path}`)).json();
const post = (path, body) =>
  fetch(`${FIXTURE}${path}`, { method: 'POST', body: JSON.stringify(body) }).then((r) => r.json());

/** Resolves with the first value `probe` returns, or null once time is up. */
async function until(probe, ms, every = 250) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const value = await probe();
    if (value) return value;
    await new Promise((r) => setTimeout(r, every));
  }
  return null;
}

// The search is asked seldom, so what it is to find is there from the start.
const late = `Tuvalu ferry timetable ${Date.now().toString(36)}`;
await post('/inject', { title: `${late} published`, hosts: ['api.gdeltproject.org'] });

// --- first fill -------------------------------------------------------------

const started = Date.now();
const filled = await until(async () => {
  const h = await get('/api/health');
  // Every source asked at least once.
  return h.counts.items > 50 && h.blocks.news.sources.length > 40 && h.blocks.leaders.updatedAt ? h : null;
}, 40_000);
check('the first request starts the loop and fills an empty hub', Boolean(filled), `${Date.now() - started} ms`);
if (!filled) exit(1);
check('every source answered', filled.sourcesDown.length === 0,
  filled.sourcesDown.map((s) => `${s.id}: ${s.error}`).join('; ').slice(0, 160));
const fought = await until(async () => ((await get('/api/health')).blocks.conflicts.updatedAt ? true : null), 30_000);
const [ukraine, russia, palestine, tonga] = await Promise.all(['UA', 'RU', 'PS', 'TO'].map((c) => get(`/api/country/${c}`)));
check('the conflict files are read, and a war has its sides and its dead', Boolean(fought) && ukraine.status.status === 'war' && ukraine.status.basis === 'dataset'
  && ukraine.conflicts[0].deaths === 1800 && russia.lines.some((l) => l.kind === 'adversary' && l.iso2 === 'UA'), JSON.stringify([ukraine.status.reason, ukraine.conflicts]).slice(0, 300));
check('Gaza is under Palestine, and a place without any is at peace', palestine.conflicts[0]?.deaths === 40 && tonga.status.status === 'peace', `${palestine.status.status}, ${tonga.status.status}`);
check('earthquakes are loaded', filled.quakes > 0, `${filled.quakes}`);

const feed = await get('/api/feed?limit=300&since=168');
check('stories carry an arrival time and outlet domains',
  feed.stories.every((s) => s.addedAt && s.citations.every((c) => c.domain)));
const cacheHeader = (await fetch(`${APP}/api/feed`)).headers.get('cache-control');
check('live data is never cached', cacheHeader === 'no-store', cacheHeader);

// --- the weather --------------------------------------------------------------

const RAIN = 'noaa-enterprise-rainrate-pds.s3.amazonaws.com';
const weather = await until(async () => {
  const w = await get('/api/weather');
  return w.rain.length >= 4 && w.clouds.length >= 2 && w.storms.length ? w : null;
}, 60_000, 500);
check('the last hours of weather are fetched without being asked for', Boolean(weather), `${weather?.rain.length} of rain, ${weather?.clouds.length} of cloud`);
const newest = weather?.rain.at(-1);
check('the newest rain is checked against airports, and older rain is not',
  JSON.stringify(newest?.check) === JSON.stringify({ rain: 8, rainSeen: 6, snow: 4, snowSeen: 1, dry: 40, drySeen: 36 }) && weather.rain[0].check === null,
  JSON.stringify(newest?.check));
check('a storm comes with the way it has come, and one only being watched does not come at all',
  weather?.storms.length === 1 && weather.storms[0].name === 'Sample' && weather.storms[0].kind === 'Typhoon' && weather.storms[0].track.length >= 3);
const picture = await fetch(`${APP}/api/weather/rain/${newest?.at}/far`);
const packed = Buffer.from(await picture.arrayBuffer());
const cells = picture.ok ? inflateSync(packed.subarray(4 + packed.readUInt32LE(0))) : [];
check('a picture has the rain where the sample has it', cells.length === 1800 * 650 && cells[117 * 1800 + 912] > 15 && cells[150 * 1800 + 912] === 0,
  `${cells[117 * 1800 + 912]}, ${packed.length} bytes`);
check('and may be kept, as the past does not change', picture.headers.get('cache-control')?.includes('immutable'), picture.headers.get('cache-control'));
check('a time there is no picture of is not found', (await fetch(`${APP}/api/weather/rain/${newest?.at + 1}/far`)).status === 404);
// Between the half hours only the newest is kept, but not taken from under a page that was just told of it.
let last = newest?.at;
let replaced;
for (let sooner = 1; sooner <= 2 && !replaced; sooner += 1) {
  await post('/rain', { sooner });
  const w = await until(async () => {
    const now = await get('/api/weather');
    return now.rain.at(-1).at > last ? now : null;
  }, 45_000, 500);
  if (!w) break;
  if (last % 1_800_000) replaced = { at: last, listed: w.rain.some((f) => f.at === last) };
  last = w.rain.at(-1).at;
}
const still = replaced && (await fetch(`${APP}/api/weather/rain/${replaced.at}/near`)).status;
check('a picture a newer one took the place of can still be had for a while', replaced?.listed === false && still === 200, `${JSON.stringify(replaced)} ${still}`);
// The days to come, once the day behind is there.
const SIX_HOURS = 21_600_000;
const foreseen = await until(async () => {
  const w = await get('/api/weather');
  return w.ahead ? w : null;
}, 100_000, 500);
const { ahead } = foreseen ?? {};
const gaps = new Set(ahead?.rain.slice(1).map((t, i) => (t - ahead.rain[i]) / 3_600_000));
check('a forecast follows, by the hour at first and then every three, from where the satellites leave off',
  ahead?.run % SIX_HOURS === 0 && ahead.rain[0] > foreseen.rain.at(-1).at && ahead.rain.at(-1) === ahead.run + 84 * 3_600_000 && [...gaps].join() === '1,3' && ahead.clouds.at(-1) === ahead.rain.at(-1),
  `${ahead?.rain.length} of rain, ${ahead?.clouds.length} of cloud, ${[...gaps]}`);
check('it is shown once all of it is there', ahead?.rain.length > 24 && ahead?.clouds.length > 20);
const unpacked = async (path) => {
  const res = await fetch(`${APP}/api/weather/${path}`);
  const file = Buffer.from(await res.arrayBuffer());
  const length = res.ok ? file.readUInt32LE(0) : 0;
  return { res, head: res.ok ? JSON.parse(file.subarray(4, 4 + length)) : null, cells: res.ok ? inflateSync(file.subarray(4 + length)) : [] };
};
const tomorrow = ahead?.rain.find((t) => t - ahead.run > 86_400_000);
const [wet, cover] = await Promise.all([unpacked(`ahead/${ahead?.run}/rain/${tomorrow}`), unpacked(`ahead/${ahead?.run}/clouds/${tomorrow}`)]);
check('its pictures have the rain and the cloud where the model has them',
  wet.cells.length === 1800 * 650 && wet.cells[112 * 1800 + 912] > 15 && wet.cells[150 * 1800 + 912] === 0 && cover.cells[265 * 1800 + 1545] > 20 && cover.cells[350 * 1800 + 700] === 0,
  `${wet.cells[112 * 1800 + 912]}, ${cover.cells[265 * 1800 + 1545]}`);
const sum = (i) => wet.head?.cells?.reduce((n, c) => n + c[i], 0);
check('each says how forecasts made as long before did against the airports', [2, 3, 4, 5, 6, 7].map(sum).join() === '8,6,4,1,40,36', [2, 3, 4, 5, 6, 7].map(sum).join());
check('and may be kept too, as a newer forecast has another address', wet.res.headers.get('cache-control')?.includes('immutable') && (await fetch(`${APP}/api/weather/ahead/${ahead?.run - SIX_HOURS}/rain/${tomorrow}`)).status === 404);
const typhoon = foreseen?.storms[0];
check('the storm goes on along its forecast', typhoon?.ahead?.length >= 5 && typhoon.ahead[0].at > typhoon.track.at(-1).at && typhoon.ahead.at(-1).lon < typhoon.ahead[0].lon, JSON.stringify(typhoon?.ahead?.slice(0, 2)));
const hazards = await until(async () => {
  const h = await get('/api/hazards');
  return h.fires.length ? h : null;
}, 20_000, 500);
check('of what satellites saw glow, the large fires that last are kept, with where they are',
  JSON.stringify(hazards?.fires.map((f) => [f.name ?? null, f.place, f.mw])) === JSON.stringify([[null, 'At Albany, Australia', 1200], ['Sample Ridge', 'At Redding, United States', 420]]),
  JSON.stringify(hazards?.fires));
check('the storms there are now come without the weather', hazards?.storms.length === 1 && hazards.storms[0].name === 'Sample' && !hazards.storms[0].over);
// Seen again at the end.
await post('/fail', { host: RAIN, status: 503 });

// --- the socket -------------------------------------------------------------

const messages = [];
const ws = new WebSocket(`${APP.replace(/^http/, 'ws')}/api/live`);
await new Promise((resolve, reject) => {
  ws.onopen = resolve;
  ws.onerror = () => reject(new Error('socket did not open'));
});
let pongs = 0;
ws.onmessage = (event) => {
  if (event.data === 'pong') pongs += 1;
  else messages.push({ ...JSON.parse(event.data), receivedAt: Date.now() });
};
const waitFor = (match, ms) => until(() => messages.find(match), ms, 50);

const hello = await waitFor((m) => m.type === 'hello', 5000);
check('a new socket is greeted with the current revision', hello?.revision >= 1, `revision ${hello?.revision}`);
ws.send('ping');
check('the runtime answers keep-alives', Boolean(await until(() => pongs, 3000)));

// --- what people are discussing -------------------------------------------------

check('discussions come beside the news: the most commented on first, one event once',
  JSON.stringify(feed.discussions?.map((d) => d.comments)) === '[64,12,5]' && feed.discussions.every((d) => /^https:\/\/lemmy\.world\/post\/\d+$/.test(d.url)),
  JSON.stringify(feed.discussions?.map((d) => [d.comments, d.title])));
check('and none of them is a report', !feed.stories.some((s) => s.citations.some((c) => c.domain.includes('lemmy')) || s.title.includes('Readers weigh up')));
// The forum is not asked again for a while. Awaited near the end.
await post('/discuss', [{ title: 'Peru finds an older city under the city', comments: 21 }]);
const talked = waitFor((m) => m.type === 'delta' && m.discussions?.some((d) => d.title.includes('older city')), 150_000);

// --- a story breaks ---------------------------------------------------------

const token = `Zanzibar lighthouse reopens ${Date.now().toString(36)}`;
let at = Date.now();
await post('/inject', { title: `Tanzania ${token} after restoration`, hosts: ['www.aljazeera.com'] });
const arrived = await waitFor(
  (m) => m.type === 'delta' && m.stories.some((s) => s.title.includes(token)),
  20_000,
);
const story = arrived?.stories.find((s) => s.title.includes(token));
check('a new story is pushed, not polled for', Boolean(story), `${arrived ? arrived.receivedAt - at : '-'} ms after publication`);
check('it is marked as new', Boolean(story && arrived.added.includes(story.id)));
check('it is matched to its country', Boolean(story?.countries.includes('TZ')), story?.countries.join());
check('the country count moves with it', Boolean(arrived?.countries.some((c) => c.iso2 === 'TZ' && c.newsCount24h >= 1)));
const stored = await get('/api/feed?limit=300&since=1');
check('the API agrees with what was pushed',
  stored.revision >= (arrived?.revision ?? 0) && stored.stories.some((s) => s.id === story?.id));

// --- a second outlet confirms it --------------------------------------------

at = Date.now();
await post('/inject', { title: `Tanzania ${token} after long restoration`, hosts: ['www.france24.com'] });
const joined = await waitFor(
  (m) => m.type === 'delta' && m.receivedAt > at && m.stories.some((s) => s.id === story?.id && s.outletCount === 2),
  20_000,
);
const update = joined?.stories.find((s) => s.id === story?.id);
check('a second outlet updates the same story in place', Boolean(update), `${joined ? joined.receivedAt - at : '-'} ms`);
check('and confirms it', update?.confidence === 'confirmed', update?.accuracy.bandLabel);
check('without announcing it as new again', Boolean(joined && !joined.added.includes(story?.id)));

// --- found by the search, then listed by the paper itself --------------------

const report = async () =>
  (await get('/api/feed?limit=300&since=24')).stories.find((s) => s.title.includes(late));
const found = await until(report, 110_000);
await post('/inject', { title: `${late} published`, hosts: ['www.france24.com'], ago: 180 });
const own = await until(async () => {
  const s = await report();
  return s && Date.now() - Date.parse(s.latestAt) > 170 * 60_000 ? s : null;
}, 15_000);
check("a paper's own feed corrects the time and brings the picture the search lacked",
  Boolean(found && !found.image && own?.image) && own.id === found.id && own.citations.length === 1,
  `${found ? 'found' : 'never found'}, ${own ? 'corrected' : 'not corrected'}`);

// --- a report in Arabic ------------------------------------------------------

const feedNow = async () => (await get('/api/feed?limit=300&since=24')).stories;
const asharq = ['asharq.com'];
const arabicTitle = 'إعادة فتح ميناء بيرا في موزمبيق بعد الإعصار';
at = Date.now();
await post('/inject', { title: 'فوز كبير لنادي بيرا في موزمبيق', hosts: asharq, summary: 'مباراة.', section: 'رياضة' });
await post('/inject', { title: 'مقتل 40 شخصا في انهيار جسر في كينيا', hosts: asharq, summary: 'انهيار جسر.' });
await post('/inject', { title: arabicTitle, hosts: asharq, summary: 'عادت السفن إلى الميناء.' });
const beira = await waitFor((m) => m.type === 'delta' && m.stories.some((s) => s.title.startsWith('Beira port reopens')), 25_000);
const inEnglish = beira?.stories.find((s) => s.title.startsWith('Beira port reopens'));
check('a report in Arabic is pushed in English', Boolean(inEnglish), `${beira ? beira.receivedAt - at : '-'} ms after publication`);
check('with the headline the outlet wrote, and marked as Arabic',
  inEnglish?.original?.title.startsWith(arabicTitle) && inEnglish.original.language === 'ar' && inEnglish.citations[0].language === 'ar',
  inEnglish?.original?.title);
check('and is placed by what it says in English', inEnglish?.countries.join() === 'MZ', inEnglish?.countries.join());
check('on the very city it happened in', inEnglish?.place?.name === 'Beira' && inEnglish.place.iso2 === 'MZ', JSON.stringify(inEnglish?.place));
{
  const { places, stories } = await get('/api/cities');
  check('which is then among the cities in the news', stories.some(([id, n]) => id === inEnglish?.id && places[n].name === 'Beira'));
  const { lat, lon } = inEnglish?.place ?? {};
  const only = await get(`/api/country/MZ?since=168&place=${lat},${lon}`);
  check("and whose page has that city's news alone", only.place?.name === 'Beira' && only.stories.length > 0 && only.stories.every((s) => s.place?.name === 'Beira'), `${only.newsTotal}`);

  // What an app that shows links reads: the tags, and nothing that has to be run.
  const plain = (s) => s?.replace(/&quot;/g, '"').replace(/&amp;/g, '&');
  const shared = async (path, headers) => {
    // Not with fetch(), which says for itself what kind of request it is.
    const { status, html } = await new Promise((resolve, reject) => {
      request(`${APP}${path}`, { headers: headers ?? {} }, async (res) => {
        let all = '';
        for await (const piece of res.setEncoding('utf8')) all += piece;
        resolve({ status: res.statusCode, html: all });
      }).on('error', reject).end();
    });
    const tag = (name) => plain(html.match(new RegExp(`<meta property="og:${name}" content="([^"]*)"`))?.[1]);
    return { status, html, title: tag('title'), text: tag('description'), image: tag('image'), url: tag('url'), tab: html.match(/<title>([^<]*)</)?.[1] };
  };
  const country = await shared('/?c=mz&cat=economy');
  check('a link to a country says which, and what is reported from there, by whom and when',
    country.title === 'Mozambique — World Pulse' && country.tab === country.title && /^Beira port reopens.* \(.+, translated, \d+ \w+\)$/.test(country.text), country.text);
  check('with its picture, at an address that is whole', country.image === `${APP}/share/MZ.jpg` && country.url === `${APP}/?c=MZ`, country.image);
  const photo = await fetch(country.image);
  check('which is there', photo.headers.get('content-type') === 'image/jpeg' && (await photo.arrayBuffer()).byteLength > 5000);
  const city = await shared(`/?c=MZ&at=${lat},${lon}`);
  check('a link to a city says so', city.title === 'Beira, Mozambique — World Pulse' && city.text === country.text, city.title);
  const front = await shared('/');
  check('a link to the page has the story of the hour', front.title.startsWith('World Pulse') && /\(.+\)$/.test(front.text) && front.image === `${APP}/share/world.jpg`, front.text);
  const odd = await shared('/?c=%22%3E%3Cscript%3Ealert(1)%3C/script%3E&at=x');
  check('an address that means nothing is the page as it is', odd.title === front.title && !odd.html.includes('alert(1)') && odd.url === `${APP}/`);
  const reading = await shared('/?c=MZ', { 'sec-fetch-mode': 'navigate', 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) Safari/604.1' });
  check('a reader is not kept waiting for a headline only others see', reading.tab === 'Mozambique — World Pulse' && !reading.text.startsWith('Beira'), reading.text);
  const showing = await shared('/?c=MZ', { 'sec-fetch-mode': 'navigate', 'user-agent': 'Mozilla/5.0 (Macintosh) facebookexternalhit/1.1 Facebot Twitterbot/1.0' });
  check('an app that shows links with a whole browser gets one', showing.text === country.text);
  check('and all of them get the app', [country, front, odd, reading, showing].every((x) => x.status === 200 && x.html.includes('<div id="app"')));
  check('what the page asks the hub is not on offer to others', (await fetch(`${APP}/api/preview?c=MZ`)).status === 404);
}

await post('/inject', { title: 'Beira port in Mozambique reopens after cyclone damage', hosts: ['www.france24.com'] });
const both = await until(async () => (await feedNow()).find((s) => s.id === inEnglish?.id && s.outletCount === 2), 20_000);
check("a story goes by an outlet's own English words before a translation",
  Boolean(both && !both.original && both.title.includes('cyclone damage')), both?.title);

const wantedTwice = async () => {
  const asked = await (await fetch(`${FIXTURE}/asked`)).json();
  return asked.filter((line) => line.includes('مقتل 40')).length === 2 ? asked : null;
};
const asked = await until(wantedTwice, 20_000);
check('a translation that changes a number is asked for again, then left out',
  Boolean(asked) && !(await feedNow()).some((s) => s.title.includes('bridge collapse')));
check('sport is not translated at all', Boolean(asked) && !asked.some((line) => line.includes('فوز كبير')));

await post('/fail', { host: 'translate', status: 500 });
await post('/inject', { title: 'سلطنة عمان تفتتح محطة نفط جديدة في صلالة', hosts: asharq, summary: 'محطة جديدة.' });
const downNow = await until(async () => (await get('/api/health')).sourcesDown.find((s) => s.id === 'translation'), 20_000);
await post('/fail', { host: 'translate', status: 0 });
const terminal = await until(async () => (await feedNow()).find((s) => s.title.startsWith('Oman opens new oil terminal')), 40_000);
check('when translation stops the report waits, and is not lost', Boolean(downNow && terminal), downNow?.error);

// --- the places that seldom make the news ------------------------------------

const island = await until(async () => {
  const page = await get('/api/country/MF');
  return page.stories.some((s) => s.title.startsWith('Grand-Case school')) ? page : null;
}, 20_000);
const school = island?.stories.find((s) => s.title.startsWith('Grand-Case school'));
check("a small island's own paper is read, translated from French", school?.original?.language === 'fr' && school.countries.join() === 'MF',
  school?.original?.title);
check('and what matters to nobody else stays on its own page', Boolean(school?.local) && !(await feedNow()).some((s) => s.id === school.id));

await post('/inject', { title: 'Nauru opens its new port after years of work', hosts: ['www.aljazeera.com'], ago: 20 * 1440 });
const nauru = await until(async () => {
  const page = await get('/api/country/NR');
  return page.earlier.length ? page : null;
}, 20_000);
check('an older report is kept for a page that would be empty, and not counted as news',
  Boolean(nauru?.earlier[0].title.startsWith('Nauru opens')) && nauru.newsTotal === 0 && !(await feedNow()).some((s) => s.countries.includes('NR')),
  nauru?.earlier.map((e) => `${e.publishedAt.slice(0, 10)} ${e.title}`).join());
check('nor kept for one that has plenty', (await get('/api/country/UA')).earlier.length === 0);

// --- who is in the government ---------------------------------------------------

const governing = (iso2) => until(async () => {
  const g = await get(`/api/government/${iso2}`);
  return g.pending ? null : g;
}, 30_000);
const rada = await governing('UA');
const defends = rada?.members.find((m) => m.role === 'Minister of Defense');
check("a government is the CIA's list, in whole words, without the posts nobody has", rada?.basis === 'listed' && rada.members.length === 11
  && rada.members[0].role === 'Deputy Prime Minister' && rada.members[0].name === 'Sample Deputy', JSON.stringify(rada?.members[0]));
check('with whoever took over since by Wikidata', defends?.name === 'Sample Successor' && defends.url?.endsWith('Q700002') && rada.changed === 1, JSON.stringify(defends));
const diet = await governing('JP');
check('a list from before the present leader is not shown as the government', diet?.basis === 'recent' && Boolean(diet.listedOn)
  && diet.members.map((m) => `${m.role}: ${m.name}`).join() === 'Minister for Foreign Affairs: Sample Diplomat,Minister of Finance: Sample Treasurer', JSON.stringify(diet?.members));
const abroad = await governing('US');
check('a country the directory has not is by Wikidata alone', abroad?.basis === 'recent' && abroad.directory === null && abroad.members.length === 1);
const elected = await governing('KE');
check('a leader the directory has later than Wikidata is the one shown, here and on the country',
  elected?.leaders.map((l) => l.name).join() === 'Newly Elected,Newly Elected' && (await get('/api/country/KE')).leaders.every((l) => l.name === 'Newly Elected' && l.source.source.includes('CIA')),
  JSON.stringify(elected?.leaders));
await post('/fail', { host: 'www.cia.gov', status: 503 });
// One that is neither in the news nor early in the alphabet has not been asked for yet.
const unread = await governing('KZ');
check('and where the directory could not be read, that is said', unread?.failed === true && !unread.members.length, JSON.stringify(unread));
await post('/fail', { host: 'www.cia.gov', status: 0 });
check('no such country is not found', (await fetch(`${APP}/api/government/XX`)).status === 404);

// --- an earthquake ----------------------------------------------------------

at = Date.now();
await post('/quake', { mag: 6.6, place: 'sample location, Tonga', lon: -175.2, lat: -21.1 });
const shook = await waitFor((m) => m.type === 'delta' && m.quakes?.some((q) => q.place.includes('Tonga')), 20_000);
check('an earthquake is pushed', Boolean(shook), `${shook ? shook.receivedAt - at : '-'} ms`);

// --- weather that stops coming ------------------------------------------------

const lost = await until(async () => {
  const w = await get('/api/weather');
  return w.late.some((l) => l.what === 'rain') ? w : null;
}, 45_000, 500);
check('rain that stops arriving is said to be missing, and what there was stays', Boolean(lost && lost.rain.length >= 4), lost?.late[0]?.why);
await post('/fail', { host: RAIN, status: 0 });
const again = await until(async () => ((await get('/api/weather')).late.length ? null : true), 45_000, 500);
check('and it is no longer said once it is back', Boolean(again));

// --- the forum again ----------------------------------------------------------

const talk = await talked;
check('a new discussion is pushed, and what is gone from the forum is gone here', talk?.discussions.length === 1, JSON.stringify(talk?.discussions));
check('nothing in the news changed for it', talk?.stories.every((s) => !s.title.includes('older city')) && (await get('/api/feed')).discussions.length === 1);

// --- good manners upstream ---------------------------------------------------

const hits = await (await fetch(`${FIXTURE}/hits`)).json();
const total = Object.values(hits).reduce((n, h) => n + h.notModified, 0);
check('unchanged feeds are answered with a 304', total > 0, `${total} so far`);

// Every wait is a tenth of the real one here: a quarter of an hour, and five minutes between its two searches.
const searches = Object.values(hits).flatMap((h) => h.at ?? []).sort((a, b) => a - b);
const between = searches.slice(1).map((t, n) => Math.round((t - searches[n]) / 1000));
check('the search is asked seldom, and never twice together', searches.length >= 2 && between.every((s) => s >= 29), `${between.join(', ')} s apart`);

const bad = await fetch(`${APP}/api/refresh`, { method: 'DELETE' });
check('writes other than a refresh are refused', bad.status === 405, String(bad.status));

ws.close();
const passed = results.filter(Boolean).length;
console.log(`\n${passed}/${results.length} passed`);
exit(passed === results.length ? 0 : 1);
