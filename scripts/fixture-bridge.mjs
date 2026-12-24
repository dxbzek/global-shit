#!/usr/bin/env node
/**
 * Offline stand-in for every upstream World Pulse reads.
 *
 * It speaks the same protocol as scripts/dev-fetch-bridge.mjs (the worker
 * calls `${FETCH_BRIDGE}?url=<upstream>`), but instead of relaying the request
 * it answers with generated data in the upstream's own format. That lets the
 * whole pipeline run, unmodified, with no network: parsing, matching,
 * clustering, scoring, storage and the live push.
 *
 * EVERY HEADLINE HERE IS INVENTED and ends in "(sample)", so a screenshot of a
 * test run can never be mistaken for reporting.
 *
 *   node scripts/fixture-bridge.mjs [port]
 *
 * Control endpoints, used by the realtime test:
 *   POST /inject   {"title": "...", "hosts": ["feeds.bbci.co.uk"], "summary": "...", "ago": 0}
 *                  ago is in minutes. Given to api.gdeltproject.org, the search
 *                  finds it now, at the address France 24 will list it under.
 *   POST /quake    {"mag": 6.4, "place": "...", "lon": 0, "lat": 0}
 *   POST /fail     {"host": "feeds.npr.org", "status": 503}   status 0 clears it
 *   GET  /hits     request counts per upstream URL, with 304s counted apart
 */

import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { argv } from 'node:process';

const PORT = Number(argv[2] ?? 8899);
const START = Date.now();
const MIN = 60_000;

const json = (res, body, status = 200) =>
  res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));

const readBody = (req) =>
  new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch (err) {
        reject(err);
      }
    });
  });

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// ---------------------------------------------------------------------------
// Sample events. Each has several wordings, so different "outlets" carry the
// same event in different words and the clustering has something to do.
// ---------------------------------------------------------------------------

/** [minutes ago, wordings, summary] */
const EVENTS = [
  [4, ['Shelling reported near Kharkiv as Ukraine front line shifts', 'Ukraine front line shifts near Kharkiv after heavy shelling', 'Heavy shelling near Kharkiv, Ukraine as front line shifts'], 'Officials described an exchange of artillery fire overnight.'],
  [9, ['Kenya parliament passes revised budget after long debate', 'Revised budget passes Kenya parliament after debate'], 'Lawmakers in Nairobi voted late in the evening.'],
  [14, ['Japan central bank holds interest rate steady', 'Central bank in Japan holds interest rate, cites inflation'], 'The Bank of Japan said it would watch prices.'],
  [21, ['Flooding forces evacuation of river towns in Bangladesh', 'Bangladesh river towns evacuated as flooding spreads', 'River towns evacuated in Bangladesh flooding'], 'Rescuers moved families to higher ground.'],
  [27, ['Sudan militia clashes with army near Khartoum', 'Army and militia clashes near Khartoum, Sudan', 'Sudan army reports clashes with militia outside Khartoum'], 'Residents reported gunfire through the night.'],
  [33, ['Brazil opens new solar power plant in the northeast', 'New solar power plant opens in northeast Brazil'], 'The plant will supply the national grid.'],
  [41, ['France election debate turns on pension policy', 'Pension policy dominates France election debate', 'France presidential debate focuses on pension policy'], 'Candidates met on national television.'],
  [48, ['Rescued sea turtles returned to the ocean in Costa Rica', 'Costa Rica returns rescued sea turtles to ocean'], 'Volunteers released the animals at dawn; it is a conservation success.'],
  [56, ['India and Pakistan exchange fire along border, officials say', 'Border fire exchanged between India and Pakistan', 'India, Pakistan report border clashes'], 'Both governments accused the other.'],
  [63, ['Norway sovereign fund reports record investment return', 'Record investment return for Norway sovereign fund'], 'Shares in technology drove the gain.'],
  [71, ['Philippines typhoon makes landfall, thousands evacuated', 'Typhoon makes landfall in Philippines as thousands evacuated'], 'Forecasters warned of storm surge along the coast.'],
  [84, ['Germany coalition agrees energy crisis package', 'Energy crisis package agreed by Germany coalition', 'Germany agrees energy package to limit electricity prices'], 'The plan caps electricity prices for households.'],
  [92, ['Myanmar airstrike hits village, rebels say', 'Rebels say airstrike hits Myanmar village'], 'The military did not comment.'],
  [103, ['Argentina inflation slows for third month', 'Inflation slows again in Argentina'], 'The statistics agency published new figures.'],
  [118, ['South Africa power grid operator warns of blackout risk', 'Blackout risk flagged by South Africa power grid operator'], 'Several units are down for repair.'],
  [131, ['Israel and Lebanon border sees rocket attack overnight', 'Rocket attack overnight on Israel Lebanon border', 'Overnight rocket attack at Israel and Lebanon border'], 'Sirens sounded in several towns.'],
  [149, ['Canada wildfire season starts early in the west', 'Early start to wildfire season in western Canada'], 'Crews were sent to two provinces.'],
  [163, ['Vaccine approved in Ghana in malaria breakthrough', 'Ghana approves malaria vaccine in breakthrough'], 'Health workers called it a milestone.'],
  [182, ['Mexico and Guatemala leaders hold trade deal talks', 'Trade deal talks between Mexico and Guatemala leaders'], 'A joint statement is expected.'],
  [205, ['Turkey earthquake damages homes in the east', 'Homes damaged by earthquake in eastern Turkey', 'Eastern Turkey earthquake damages homes'], 'No tsunami warning was issued.'],
  [236, ['Australia signs LNG pipeline agreement', 'LNG pipeline agreement signed by Australia'], 'The project will take six years.'],
  [262, ['Somalia militants attack convoy, death toll rises', 'Death toll rises after militants attack Somalia convoy', 'Convoy attack by militants in Somalia raises death toll'], 'The convoy was carrying supplies.'],
  [291, ['Poland president addresses the nation on security policy', 'President of Poland addresses the nation on security'], 'The speech was broadcast live.'],
  [328, ['Nigeria oil refinery begins production', 'Oil refinery in Nigeria begins production'], 'Petrol supply is expected to improve.'],
  [366, ['Chile election commission sets referendum date', 'Referendum date set by Chile election commission'], 'Voters will decide in the spring.'],
  [402, ['Yemen ceasefire talks resume in Oman', 'Ceasefire talks on Yemen resume in Oman', 'Oman hosts new Yemen ceasefire talks'], 'Mediators arrived on Tuesday.'],
  [455, ['Spain tourism investment reaches new high', 'Tourism investment in Spain at new high'], 'Hotels reported full bookings.'],
  [512, ['Ethiopia drought leaves farmers seeking aid', 'Farmers seek aid as drought grips Ethiopia'], 'The government opened grain stores.'],
  [577, ['South Korea and Japan summit agrees shipping policy', 'Shipping policy agreed at South Korea and Japan summit'], 'Ministers called the summit productive.'],
  [640, ['Italy court ruling reshapes coalition government', 'Coalition government reshaped by Italy court ruling'], 'The supreme court ruled on Monday.'],
  [715, ['Congo rebels seize mining town', 'Mining town in Congo seized by rebels', 'Rebels take mining town in DR Congo'], 'Residents fled towards the river.'],
  [790, ['Egypt currency steadies after central bank move', 'Central bank move steadies Egypt currency'], 'The exchange rate held through the day.'],
  [868, ['Peru volcano eruption prompts evacuation', 'Evacuation in Peru after volcano eruption'], 'Ash fell on nearby farms.'],
  [951, ['Sweden parliament votes on defence budget', 'Defence budget vote in Sweden parliament'], 'The bill passed with a wide majority.'],
  [1040, ['Taiwan chip exports climb in third quarter', 'Chip exports from Taiwan climb'], 'Demand came from data centres.'],
  [1122, ['Haiti gunmen block port road', 'Port road blocked by gunmen in Haiti'], 'Fuel deliveries stopped.'],
  [1215, ['New Zealand species recovery programme reaches milestone', 'Species recovery milestone in New Zealand'], 'The bird population rebounds after years of work.'],
  [1310, ['Vietnam and United States sign tariff agreement', 'Tariff agreement signed by Vietnam and United States'], 'The deal covers textiles.'],
  [1395, ['Iraq oil pipeline repaired after attack', 'Repair completed on Iraq oil pipeline after attack'], 'Flows resumed in the afternoon.'],
  [1800, ['Cuba blackout enters second day', 'Second day of blackout in Cuba'], 'Crews were working on the power grid.'],
  [2300, ['Finland border closure extended', 'Border closure extended by Finland'], 'The interior ministry gave no end date.'],
  [2900, ['Mali junta delays election again', 'Election delayed again by Mali junta'], 'Opposition groups protested.'],
  [3700, ['Venezuela oil exports recover', 'Recovery in Venezuela oil exports'], 'Tankers left for Asia.'],
  [5200, ['Greece wildfire contained near Athens', 'Wildfire near Athens, Greece contained'], 'Three villages were evacuated.'],
];

const ARABIC_SCRIPT = /[\u0600-\u06ff]/;
// Arabic letters by their numbers, so that two headlines have two addresses.
const slug = (s) => s.toLowerCase().replace(new RegExp(ARABIC_SCRIPT, 'g'), (c) => c.charCodeAt(0).toString(36)).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

const events = EVENTS.map(([ago, titles, summary]) => ({
  at: START - ago * MIN,
  titles: titles.map((t) => `${t} (sample)`),
  summary,
  hosts: null,
}));

/** Upstream hosts in a fixed order, so each picks a stable subset of events. */
const HOSTS = [
  'feeds.bbci.co.uk',
  'www.aljazeera.com',
  'www.theguardian.com',
  'rss.dw.com',
  'www.france24.com',
  'feeds.npr.org',
  'www.scmp.com',
  'news.un.org',
];

/** Outlets with one feed each. Every one carries a single event of its own. */
const SINGLES = [
  'abcnews.go.com',
  'en.mercopress.com',
  'en.yna.co.kr',
  'feeds.skynews.com',
  'globalnews.ca',
  'kyivindependent.com',
  'rss.nytimes.com',
  'timesofindia.indiatimes.com',
  'www.abc.net.au',
  'www.cbsnews.com',
  'www.channelnewsasia.com',
  'www.dailymaverick.co.za',
  'www.euronews.com',
  'www.independent.co.uk',
  'www.japantimes.co.jp',
  'www.lemonde.fr',
  'www.middleeasteye.net',
  'www.pbs.org',
  'www.premiumtimesng.com',
  'www.thehindu.com',
];

const OUTLETS = readFileSync(new URL('../worker/lib/outlets.ts', import.meta.url), 'utf8');

/** Feeds that are in Arabic. Some share a host with the English edition. */
const ARABIC_FEEDS = new Set(
  [...OUTLETS.matchAll(/arabic\('[^']+', '([^']+)'/g)].map((m) => m[1]),
);

/** Everybody else the worker reads. Each answers, with nothing worth keeping. */
const OTHERS = new Set(
  [...OUTLETS.matchAll(/https?:\/\/([^/'`\s]+)\/[^'`\s]*['`]/g)]
    .map((m) => m[1])
    .filter((host) => !HOSTS.includes(host) && !SINGLES.includes(host) && host !== 'www.youtube.com'),
);

/**
 * The translator's stand-in. It knows the headlines below and puts anything
 * else into the same filler. One of them it gets wrong every time, the way the
 * real one must not be believed: forty dead become fourteen.
 */
const ARABIC = new Map([
  ['إعادة فتح ميناء بيرا في موزمبيق بعد الإعصار', 'Beira port reopens in Mozambique after cyclone'],
  ['مقتل 40 شخصا في انهيار جسر في كينيا', '14 people killed in bridge collapse in Kenya'],
  ['سلطنة عمان تفتتح محطة نفط جديدة في صلالة', 'Oman opens new oil terminal in Salalah'],
]);
/**
 * The paper of a small island, in French. It lists enough to fill a question
 * to the translator, which otherwise waits for more to come.
 */
const FRENCH = 'www.faxinfo.fr';
const FRENCH_TITLE = 'Une école de Grand-Case fête ses 50 ans';
const KNOWN = new Map([...ARABIC, [FRENCH_TITLE, 'Grand-Case school celebrates 50th anniversary']]);
const frenchEntries = [
  { titles: [], at: START - 90 * MIN, title: `${FRENCH_TITLE} (sample)`, summary: 'Les anciens élèves étaient nombreux.' },
  ...'abcdefghijk'.split('').map((c, i) => ({ titles: [], at: START - (100 + i) * MIN, title: `Une brève tranquille, lettre ${c} (sample)`, summary: '' })),
];
const asked = [];

function translation(input) {
  const lines = input.messages.at(-1).content.split('\n');
  asked.push(...lines);
  const answer = lines.map((line) => {
    const [, label, text] = /^(\d+[HS]): (.*)$/.exec(line);
    return `${label}: ${KNOWN.get(text.replace(' (sample)', '')) ?? 'A quiet item, as the outlet wrote it'} (sample)`;
  });
  return { choices: [{ message: { content: answer.join('\n') } }], usage: { neurons: 2 * lines.length } };
}

/** What an Arabic feed carries: the reports published to it, and one that is always there. */
const arabicEntries = (host) => [
  ...events.filter((e) => e.hosts?.includes(host) && ARABIC_SCRIPT.test(e.titles[0])).map((e) => ({ ...e, title: e.titles[0] })),
  { titles: [], at: START - 300 * MIN, title: 'خبر هادئ من مصدر تجريبي (sample)', summary: 'لا شيء يذكر في هذا الخبر.' },
];

/** The entries one upstream carries, newest first. */
function entriesFor(host) {
  if (host === FRENCH) return frenchEntries;
  // The paper of a small place is kept whatever it writes about, except this.
  if (OTHERS.has(host)) return [{ titles: [], at: START - 300 * MIN, title: 'Public notice from a sample outlet (sample)', summary: 'One quiet item.' }];
  if (SINGLES.includes(host)) {
    const n = SINGLES.indexOf(host);
    return [
      { titles: [], at: START - (200 + n * 31) * MIN, title: `Notes from sample outlet number ${n + 1} (sample)`, summary: 'One quiet item.' },
      ...events.filter((e) => e.hosts?.includes(host)).map((e) => ({ ...e, title: e.titles[0] })),
    ];
  }
  const h = Math.max(0, HOSTS.indexOf(host));
  const out = [];
  events.forEach((e, i) => {
    if (e.hosts) {
      if (!e.hosts.includes(host) || ARABIC_SCRIPT.test(e.titles[0])) return;
      out.push({ ...e, title: e.titles[0] });
      return;
    }
    // An event with n wordings is carried by n outlets, offset per event so
    // the coverage is spread rather than all sitting with the first host.
    const position = (h - (i % HOSTS.length) + HOSTS.length) % HOSTS.length;
    if (position >= e.titles.length) return;
    out.push({ ...e, at: e.at + position * 3 * MIN, title: e.titles[position] });
  });
  return out.filter((e) => e.at <= Date.now()).sort((a, b) => b.at - a.at);
}

/**
 * Two sizes, as real feeds list them. A few outlets supply none, and nothing
 * answers at this address: a test that wants to see photos has to serve them.
 */
const photo = (host, e) =>
  ['www.aljazeera.com', 'rss.dw.com', ...SINGLES].includes(host)
    ? ''
    : [140, 700]
        .map((w) => `<media:content url="https://photos.example.com/${w}/${slug(e.title)}.jpg" width="${w}" type="image/jpeg"/>`)
        .join('');

const link = (host, e) => `https://example.com/sample/${host}/${slug(e.title)}`;

const rss = (host, entries = entriesFor(host)) =>
  `<?xml version="1.0"?><rss version="2.0"><channel><title>Sample feed for ${host}</title>${entries
    .map(
      (e) =>
        `<item><title>${esc(e.title)}</title><link>${link(host, e)}</link>${photo(host, e)}` +
        `<pubDate>${new Date(e.at).toUTCString()}</pubDate><description>${esc(e.summary ?? '')}</description>${e.section ? `<category>${e.section}</category>` : ''}</item>`,
    )
    .join('')}</channel></rss>`;

const atom = (name, entries) =>
  `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><title>${name}</title>${entries
    .map(
      (e) =>
        `<entry><title>${esc(e.title)}</title><link href="${e.url}"/><id>${e.url}</id>` +
        `<published>${new Date(e.at).toISOString()}</published><updated>${new Date(e.at).toISOString()}</updated></entry>`,
    )
    .join('')}</feed>`;

function gdelt() {
  const stamp = (ms) => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  const domains = ['straitstimes.com', 'thehindu.com', 'clarin.com', 'nation.africa', 'elpais.com'];
  const articles = events
    .filter((e) => !e.hosts && START - e.at < 1440 * MIN)
    .map((e, i) => ({
      url: `https://${domains[i % domains.length]}/sample/${slug(e.titles[0])}`,
      title: e.titles[e.titles.length - 1],
      seendate: stamp(e.at + 5 * MIN),
      domain: domains[i % domains.length],
      sourcecountry: 'Singapore',
    }))
    .filter((_, i) => i % 3 === 0);
  const found = events
    .filter((e) => e.hosts?.includes('api.gdeltproject.org'))
    .map((e) => ({ url: link('www.france24.com', { title: e.titles[0] }), title: e.titles[0], seendate: stamp(e.at), domain: 'france24.com', sourcecountry: 'France' }));
  return { articles: [...found, ...articles] };
}

const quakes = [
  { id: 'sample1', mag: 5.1, place: 'sample location, eastern Turkey', lon: 41.2, lat: 38.9, depth: 10, at: START - 207 * MIN },
  { id: 'sample2', mag: 4.7, place: 'sample location, off Honshu', lon: 142.9, lat: 38.2, depth: 32, at: START - 95 * MIN },
  { id: 'sample3', mag: 6.2, place: 'sample location, Peru-Chile coast', lon: -71.6, lat: -17.3, depth: 55, at: START - 640 * MIN },
  { id: 'sample4', mag: 4.9, place: 'sample location, Banda Sea', lon: 129.1, lat: -6.4, depth: 140, at: START - 1010 * MIN },
];

const usgs = () => ({
  type: 'FeatureCollection',
  metadata: { generated: Date.now(), title: 'Sample earthquakes' },
  features: quakes.map((q) => ({
    type: 'Feature',
    id: q.id,
    properties: {
      mag: q.mag,
      place: q.place,
      time: q.at,
      updated: q.at,
      url: `https://earthquake.usgs.gov/earthquakes/eventpage/${q.id}`,
      tsunami: 0,
      alert: null,
      type: 'earthquake',
    },
    geometry: { type: 'Point', coordinates: [q.lon, q.lat, q.depth] },
  })),
});

const b = (v) => ({ value: v });

function sparql(query) {
  if (query.includes('p:P35') || query.includes('p:P6 ')) {
    const role = query.includes('p:P35') ? 'state' : 'government';
    return ['UA', 'KE', 'JP', 'FR', 'DE', 'BR', 'IN', 'SD', 'GB', 'US', 'NG', 'TR'].map((iso, i) => ({
      iso: b(iso),
      person: b(`http://www.wikidata.org/entity/Q90000${i}${role === 'state' ? 1 : 2}`),
      personLabel: b(`Sample head of ${role}`),
      start: b('2024-01-01T00:00:00Z'),
    }));
  }
  if (query.includes('COUNT(DISTINCT')) {
    return [
      { org: b('http://www.wikidata.org/entity/Q1065'), orgLabel: b('United Nations'), short: b('UN'), n: b('193') },
      { org: b('http://www.wikidata.org/entity/Q7184'), orgLabel: b('NATO'), short: b('NATO'), n: b('32') },
      { org: b('http://www.wikidata.org/entity/Q458'), orgLabel: b('European Union'), short: b('EU'), n: b('27') },
    ];
  }
  const eu = ['FR', 'DE', 'ES', 'IT', 'PL', 'SE', 'FI', 'GR'];
  const nato = [...eu, 'GB', 'US', 'CA', 'NO', 'TR'];
  const un = [...nato, 'UA', 'KE', 'JP', 'BR', 'IN', 'SD', 'NG'];
  const row = (iso, q) => ({ iso: b(iso), org: b(`http://www.wikidata.org/entity/${q}`) });
  return [...eu.map((i) => row(i, 'Q458')), ...nato.map((i) => row(i, 'Q7184')), ...un.map((i) => row(i, 'Q1065'))];
}

function spotPrices(path) {
  const base = path.includes('brent') ? 78.42 : path.includes('wti') ? 74.1 : 2.86;
  const day = (n) => new Date(START - n * 1440 * MIN).toISOString().slice(0, 10);
  return `Date,Price\n${day(2)},${(base * 0.991).toFixed(2)}\n${day(1)},${base}\n`;
}

// ---------------------------------------------------------------------------

const failing = new Map();
const hits = new Map();

function answer(target) {
  const { host } = target;
  if (host === 'api.gdeltproject.org') return ['application/json', JSON.stringify(gdelt())];
  if (host === 'earthquake.usgs.gov') return ['application/json', JSON.stringify(usgs())];
  if (host === 'query.wikidata.org') {
    return ['application/json', JSON.stringify({ results: { bindings: sparql(target.searchParams.get('query') ?? '') } })];
  }
  if (host === 'datahub.io') return ['text/csv', spotPrices(target.pathname)];
  if (host === 'www.reddit.com') {
    const entries = events
      .filter((e, i) => !e.hosts && i % 4 === 1)
      .map((e) => ({ title: e.titles[0], at: e.at + 11 * MIN, url: `https://www.reddit.com/sample/${slug(e.titles[0])}` }));
    return ['application/atom+xml', atom('Sample subreddit', entries)];
  }
  if (host === 'www.youtube.com') {
    const entries = events
      .filter((e, i) => !e.hosts && i % 9 === 4)
      .map((e) => ({ title: `Press conference: ${e.titles[0]}`, at: e.at + 25 * MIN, url: `https://www.youtube.com/watch?v=${slug(e.titles[0]).slice(0, 11)}` }));
    return ['application/atom+xml', atom('Sample channel', entries)];
  }
  if (ARABIC_FEEDS.has(target.href)) return ['application/rss+xml', rss(host, arabicEntries(host))];
  if (HOSTS.includes(host) || SINGLES.includes(host) || OTHERS.has(host)) return ['application/rss+xml', rss(host)];
  return null;
}

/** Every notification sent, oldest first. */
const pushes = [];

createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://127.0.0.1:${PORT}`);
  try {
    if (req.method === 'POST' && url.pathname === '/inject') {
      const { title, hosts = ['feeds.bbci.co.uk'], summary = 'Injected by the realtime test.', ago = 0, section } = await readBody(req);
      if (!title) return json(res, { error: 'title is required' }, 400);
      events.push({ at: Date.now() - ago * MIN, titles: [`${title} (sample)`], summary, hosts, section });
      return json(res, { ok: true, events: events.length });
    }
    if (req.method === 'POST' && url.pathname === '/quake') {
      const q = await readBody(req);
      quakes.unshift({ id: `sample${Date.now()}`, mag: 5, depth: 10, lon: 0, lat: 0, place: 'sample location', ...q, at: Date.now() });
      return json(res, { ok: true });
    }
    if (req.method === 'POST' && url.pathname === '/fail') {
      const { host, status = 503 } = await readBody(req);
      if (status) failing.set(host, status);
      else failing.delete(host);
      return json(res, { ok: true, failing: [...failing] });
    }
    if (req.method === 'POST' && url.pathname === '/translate') {
      const input = await readBody(req);
      const failure = failing.get('translate');
      if (failure) return json(res, { error: 'sample failure' }, failure);
      return json(res, translation(input));
    }
    // The push services. What arrives is kept as it came, for the test to read.
    if (req.method === 'POST' && url.pathname === '/push') {
      const to = new URL(url.searchParams.get('to'));
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const status = failing.get(to.host) ?? 201;
      pushes.push({ to: to.href, status, at: Date.now(), headers: req.headers, body: Buffer.concat(chunks).toString('base64url') });
      res.writeHead(status).end();
      return;
    }
    if (url.pathname === '/pushes') return json(res, pushes);
    if (url.pathname === '/asked') return json(res, asked);
    if (url.pathname === '/hits') return json(res, Object.fromEntries(hits));

    const raw = url.searchParams.get('url');
    if (!raw) return json(res, { error: 'missing url parameter' }, 400);
    const target = new URL(raw);
    const key = `${target.host}${target.pathname}`;
    const row = hits.get(key) ?? { ok: 0, notModified: 0, failed: 0 };
    hits.set(key, row);

    const failure = failing.get(target.host);
    if (failure) {
      row.failed += 1;
      res.writeHead(failure, { 'content-type': 'text/plain' }).end('sample failure');
      return;
    }

    const body = answer(target);
    if (!body) {
      res.writeHead(404, { 'content-type': 'text/plain' }).end(`no fixture for ${target.host}`);
      return;
    }
    // Real feeds send validators, so the conditional-request path is exercised.
    const etag = `"${createHash('sha1').update(body[1]).digest('hex').slice(0, 16)}"`;
    if (req.headers['if-none-match'] === etag) {
      row.notModified += 1;
      res.writeHead(304, { etag }).end();
      return;
    }
    row.ok += 1;
    res.writeHead(200, { 'content-type': body[0], etag }).end(body[1]);
  } catch (err) {
    json(res, { error: err.message }, 500);
  }
}).listen(PORT, '127.0.0.1', () => {
  console.log(`fixture bridge on http://127.0.0.1:${PORT} (every headline is a labelled sample)`);
});
