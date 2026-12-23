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

import { env, exit } from 'node:process';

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

// --- first fill -------------------------------------------------------------

const started = Date.now();
const filled = await until(async () => {
  const h = await get('/api/health');
  // Every source asked at least once.
  return h.counts.items > 50 && h.blocks.news.sources.length > 40 && h.blocks.leaders.updatedAt ? h : null;
}, 40_000);
check('the first request starts the loop and fills an empty hub', Boolean(filled), `${Date.now() - started} ms`);
if (!filled) exit(1);
check('every source answered', filled.sourcesDown.filter((s) => s.id !== 'ucdp-ged').length === 0,
  filled.sourcesDown.map((s) => `${s.id}: ${s.error}`).join('; ').slice(0, 160));
check('earthquakes are loaded', filled.quakes > 0, `${filled.quakes}`);

const feed = await get('/api/feed?limit=300&since=168');
check('stories carry an arrival time and outlet domains',
  feed.stories.every((s) => s.addedAt && s.citations.every((c) => c.domain)));
check('the activity strip covers 24 hours', feed.pulse.length === 48 && feed.pulse.some((p) => p.reports > 0));
const cacheHeader = (await fetch(`${APP}/api/feed`)).headers.get('cache-control');
check('live data is never cached', cacheHeader === 'no-store', cacheHeader);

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

const late = `Tuvalu ferry timetable ${Date.now().toString(36)}`;
const report = async () =>
  (await get('/api/feed?limit=300&since=24')).stories.find((s) => s.title.includes(late));
await post('/inject', { title: `${late} published`, hosts: ['api.gdeltproject.org'] });
const found = await until(report, 20_000);
await post('/inject', { title: `${late} published`, hosts: ['www.france24.com'], ago: 180 });
const own = await until(async () => {
  const s = await report();
  return s && Date.now() - Date.parse(s.latestAt) > 170 * 60_000 ? s : null;
}, 15_000);
check("a paper's own feed corrects the time and brings the picture the search lacked",
  Boolean(found && !found.image && own?.image) && own.id === found.id && own.citations.length === 1,
  `${found ? 'found' : 'never found'}, ${own ? 'corrected' : 'not corrected'}`);

// --- an earthquake ----------------------------------------------------------

at = Date.now();
await post('/quake', { mag: 6.6, place: 'sample location, Tonga', lon: -175.2, lat: -21.1 });
const shook = await waitFor((m) => m.type === 'delta' && m.quakes?.some((q) => q.place.includes('Tonga')), 20_000);
check('an earthquake is pushed', Boolean(shook), `${shook ? shook.receivedAt - at : '-'} ms`);

// --- good manners upstream ---------------------------------------------------

const hits = await (await fetch(`${FIXTURE}/hits`)).json();
const total = Object.values(hits).reduce((n, h) => n + h.notModified, 0);
check('unchanged feeds are answered with a 304', total > 0, `${total} so far`);

const bad = await fetch(`${APP}/api/refresh`, { method: 'DELETE' });
check('writes other than a refresh are refused', bad.status === 405, String(bad.status));

ws.close();
const passed = results.filter(Boolean).length;
console.log(`\n${passed}/${results.length} passed`);
exit(passed === results.length ? 0 : 1);
