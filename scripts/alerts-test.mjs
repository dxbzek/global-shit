#!/usr/bin/env node
/**
 * Checks alerts from the news to the phone.
 *
 * First the encryption, against the worked example in RFC 8291: a mistake
 * there fails silently, as a notification that never shows. Then the real
 * worker, with a stand-in for the push services that keeps what it is sent.
 * This test plays the phone, and has to be able to read it.
 *
 *   npm run test:alerts
 */

import { createDecipheriv, createECDH, createHmac, createPublicKey, hkdfSync, randomBytes, verify, webcrypto } from 'node:crypto';
import { env, exit } from 'node:process';
import { build } from 'esbuild';

const APP = env.APP_URL ?? 'http://127.0.0.1:8787';
const FIXTURE = env.FIXTURE_URL ?? 'http://127.0.0.1:8899';

const results = [];
const check = (name, ok, detail = '') => {
  results.push(Boolean(ok));
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
};
const b64 = (text) => Buffer.from(text, 'base64url');

/** One of the app's own modules, as the worker has it. */
async function load(path) {
  const { outputFiles } = await build({
    stdin: { contents: `export * from '${path}';`, resolveDir: process.cwd(), loader: 'ts' },
    bundle: true, write: false, format: 'esm', platform: 'neutral',
  });
  return import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`);
}

// --- the encryption, against RFC 8291 section 5 ------------------------------

const push = await load('./worker/lib/push');

const point = b64('BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8');
const jwk = { kty: 'EC', crv: 'P-256', x: point.subarray(1, 33).toString('base64url'), y: point.subarray(33).toString('base64url'), ext: true };
const curve = { name: 'ECDH', namedCurve: 'P-256' };
const sender = {
  publicKey: await webcrypto.subtle.importKey('jwk', jwk, curve, true, []),
  privateKey: await webcrypto.subtle.importKey('jwk', { ...jwk, d: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw' }, curve, true, ['deriveBits']),
};
const sealed = await push.encrypt(
  'When I grow up, I want to be a watermelon',
  {
    p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
    auth: 'BTBZMqHH6r4Tts7J_aSIgg',
  },
  { salt: b64('DGv6ra1nlYgDCS1FRnbzlw'), sender },
);
check('a message is encrypted exactly as the standard shows', Buffer.from(sealed).toString('base64url') ===
  'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');

// --- phones ------------------------------------------------------------------

/** A browser with alerts: its address, its keys, and a way to read what it gets. */
function phone(service) {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  const auth = randomBytes(16);
  const endpoint = `https://${service}/send/${randomBytes(12).toString('base64url')}`;
  const read = (message) => {
    const salt = message.subarray(0, 16);
    const from = message.subarray(21, 21 + message[20]);
    const body = message.subarray(21 + message[20]);
    const info = Buffer.concat([Buffer.from('WebPush: info\0'), ecdh.getPublicKey(), from]);
    const input = Buffer.from(hkdfSync('sha256', ecdh.computeSecret(from), auth, info, 32));
    const key = Buffer.from(hkdfSync('sha256', input, salt, 'Content-Encoding: aes128gcm\0', 16));
    const nonce = Buffer.from(hkdfSync('sha256', input, salt, 'Content-Encoding: nonce\0', 12));
    const open = createDecipheriv('aes-128-gcm', key, nonce);
    open.setAuthTag(body.subarray(-16));
    const plain = Buffer.concat([open.update(body.subarray(0, -16)), open.final()]);
    return JSON.parse(plain.subarray(0, plain.lastIndexOf(2)).toString());
  };
  return { endpoint, subscription: { endpoint, keys: { p256dh: ecdh.getPublicKey('base64url'), auth: auth.toString('base64url') } }, read };
}

const get = async (path) => (await fetch(`${APP}${path}`)).json();
const post = (path, body) => fetch(`${FIXTURE}${path}`, { method: 'POST', body: JSON.stringify(body) }).then((r) => r.json());
const ask = async (method, body, type = 'application/json') => {
  for (let left = 3; ; left--) {
    const res = await fetch(`${APP}/api/alerts`, { method, headers: { 'content-type': type }, body: JSON.stringify(body) });
    // `wrangler dev` itself, after a body the worker did not read to its end: it asks for another try.
    if (!left || res.status !== 503 || !(await res.clone().text()).startsWith('Your worker restarted')) return res;
  }
};
const pushes = async (p) => (await (await fetch(`${FIXTURE}/pushes`)).json()).filter((x) => x.to === p.endpoint);
const notes = async (p) => (await pushes(p)).filter((x) => x.status === 201).map((x) => p.read(b64(x.body)));
async function until(probe, ms, every = 250) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const value = await probe();
    if (value) return value;
    await new Promise((r) => setTimeout(r, every));
  }
  return null;
}

// --- how often the news is looked for -----------------------------------------

const pace = await load('./worker/pace');
const idle = 5 * 3_600_000;
const sweep = (who) => pace.paceFor({ pages: 0, devices: 0, idleMs: idle, ...who }).sweepMs / 1000;
check('nobody waiting is a slow pace, and an open page the fastest', sweep({}) === 300 && sweep({ pages: 1 }) === 20 && sweep({ pages: 1, devices: 1 }) === 20);
check('one phone with alerts on is enough to keep it from slowing down', sweep({ devices: 1 }) === 60 && sweep({ idleMs: 60_000 }) === 60);

// --- asking for alerts --------------------------------------------------------

const { key } = await get('/api/alerts');
check('the app has a signing key of its own, and keeps it', b64(key).length === 65 && (await get('/api/alerts')).key === key);
check('the private half is not in any answer', !JSON.stringify([await get('/api/alerts'), await get('/api/health')]).match(/"d"|privateKey/));

const apple = phone('web.push.apple.com');
const google = phone('fcm.googleapis.com');
const firefox = phone('updates.push.services.mozilla.com');
const joined = await ask('POST', { subscription: apple.subscription, countries: ['PE', 'KE', 'XX', 5] });
check('a phone can ask for alerts', joined.status === 200, String(joined.status));
const [hello] = await notes(apple);
check('it is told at once that they are on, and for which countries',
  hello?.title === 'Alerts are on' && /Kenya and Peru\.$/.test(hello.body), hello?.body);

const [sent] = await pushes(apple);
const [, token, k] = /^vapid t=([^,]+), k=(.+)$/.exec(sent.headers.authorization) ?? [];
const [head, claims, signature] = token.split('.');
const said = JSON.parse(b64(claims));
const raw = b64(k);
const publicKey = createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: raw.subarray(1, 33).toString('base64url'), y: raw.subarray(33).toString('base64url') }, format: 'jwk' });
check('each message is signed for the service that carries it',
  k === key && said.aud === 'https://web.push.apple.com' && said.sub === new URL(APP).origin && said.exp - Date.now() / 1000 < 86_400 &&
  verify('sha256', Buffer.from(`${head}.${claims}`), { key: publicKey, dsaEncoding: 'ieee-p1363' }, b64(signature)));
check('it is marked as encrypted and says how long it is worth keeping',
  sent.headers['content-encoding'] === 'aes128gcm' && Number(sent.headers.ttl) > 0);

await ask('POST', { subscription: google.subscription, countries: ['PE'] });
await ask('POST', { subscription: firefox.subscription, countries: ['NZ'] });
const again = await (await ask('POST', { subscription: google.subscription, countries: ['PE'] })).json();
check('a phone that is known is not greeted twice', again.known === true && (await pushes(google)).length === 1);

for (const [name, body] of [
  ['an address that is not a push service', { ...apple.subscription, endpoint: 'https://example.com/hook' }],
  ['one that only looks like one', { ...apple.subscription, endpoint: 'https://web.push.apple.com.example.com/x' }],
  ['one that is not encrypted', { ...apple.subscription, endpoint: 'http://web.push.apple.com/x' }],
  ['keys that are not keys', { ...phone('fcm.googleapis.com').subscription, keys: { p256dh: 'AAAA', auth: 'AAAA' } }],
]) {
  const { status } = await ask('POST', { subscription: body, countries: ['PE'] });
  check(`refused: ${name}`, status === 400, String(status));
}
check("refused: another website's form", (await ask('POST', { subscription: apple.subscription }, 'text/plain')).status === 415);
// Not larger: `wrangler dev` loses its connection over a long body left unread.
const huge = await ask('POST', { subscription: apple.subscription, countries: Array(3000).fill('PE') });
check('refused: far more than an address and a list of countries', huge.status === 413, String(huge.status));
await post('/fail', { host: 'a.notify.windows.com', status: 410 });
const invented = await ask('POST', { subscription: phone('a.notify.windows.com').subscription, countries: ['PE'] });
check('refused: an address its push service does not know', invented.status === 502, String(invented.status));
check('only real phones are kept', (await get('/api/health')).alerts.devices === 3);

// --- the news -----------------------------------------------------------------

const title = 'Peru parliament elects new speaker after marathon session';
await post('/inject', { title, hosts: ['feeds.bbci.co.uk'] });
const one = await until(async () => (await get('/api/feed?limit=300&since=24')).stories.find((s) => s.title.startsWith(title)), 25_000);
await new Promise((r) => setTimeout(r, 2500));
check('one outlet is not enough to disturb anybody', one && (await pushes(apple)).length === 1, one ? '' : 'the story did not arrive');

await post('/inject', { title, hosts: ['www.aljazeera.com'] });
await until(async () => (await get('/api/feed?limit=300&since=24')).stories.find((s) => s.title.startsWith(title) && s.outletCount === 2), 25_000);
await new Promise((r) => setTimeout(r, 2500));
check("nor is one agency's text in two papers", (await pushes(apple)).length === 1);

await post('/inject', { title: `${title}, officials say`, hosts: ['www.theguardian.com'] });
const told = await until(async () => (await notes(apple))[1], 25_000);
check('one more with its own words makes it an alert, whatever it is about, with the country and who reports it',
  told?.title === 'Peru' && told.body.startsWith(title) && / and [12] more outlets?$/.test(told.body) && told.url === '/?c=PE', JSON.stringify(told));
check('everyone watching the country gets it', await until(async () => (await notes(google)).length === 2, 5000));
check('nobody else does', (await pushes(firefox)).length === 1);

await post('/inject', { title: `${title}, it is reported`, hosts: ['www.france24.com'] });
await until(async () => (await get('/api/feed?limit=300&since=24')).stories.find((s) => s.title.startsWith(title) && s.outletCount === 4), 25_000);

const quake = 'Earthquake kills dozens in New Zealand';
await post('/fail', { host: 'updates.push.services.mozilla.com', status: 503 });
await post('/inject', { title: quake, hosts: ['feeds.bbci.co.uk', 'www.theguardian.com'] });
const tried = await until(async () => (await pushes(firefox)).find((x) => x.status === 503), 25_000);
check('a disaster wakes a sleeping phone', tried?.headers.urgency === 'high', tried ? '' : 'nothing was sent');
await post('/fail', { host: 'updates.push.services.mozilla.com', status: 0 });
const late = await until(async () => (await notes(firefox))[1], 25_000);
check('an alert waits while a push service is down', late?.title === 'New Zealand' && late.body.startsWith(quake), late?.body);
const cure = 'Peru declared free of measles after three years';
await post('/inject', { title: cure, hosts: ['feeds.bbci.co.uk', 'www.theguardian.com'] });
const cheer = await until(async () => (await notes(apple))[2], 25_000);
check('good news gets through as easily', cheer?.body.startsWith(cure), cheer?.body);
check('a story is told once, however many more report it', (await pushes(apple)).length === 3, `${(await pushes(apple)).length - 1} alerts`);

// --- changing one's mind ------------------------------------------------------

await ask('POST', { subscription: google.subscription, countries: ['KE'] });
await ask('DELETE', { endpoint: apple.endpoint });
await post('/fail', { host: 'fcm.googleapis.com', status: 410 });
check('a phone that turns alerts off is forgotten', (await get('/api/health')).alerts.devices === 2);
await post('/inject', { title: 'Kenya floods kill 12 as rivers burst their banks', hosts: ['feeds.bbci.co.uk', 'www.theguardian.com'] });
const gone = await until(async () => (await pushes(google)).find((x) => x.status === 410), 25_000);
check('a change of countries counts from then on', gone);
check('a phone that removed the app is forgotten too', await until(async () => (await get('/api/health')).alerts.devices === 1, 5000));
check('one that turned them off hears nothing more', (await pushes(apple)).length === 3);

const passed = results.filter(Boolean).length;
console.log(`\n${passed}/${results.length} passed`);
exit(passed === results.length ? 0 : 1);
