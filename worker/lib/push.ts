/**
 * Web Push: how a notification reaches a phone while World Pulse is closed.
 *
 * Every browser has a push service of its own (Apple's, Google's, Mozilla's,
 * Microsoft's). A browser that wants alerts hands over an address there and two
 * keys. The message is encrypted with those keys, so the service carries it
 * without being able to read it (RFC 8291), and signed, so that only this app
 * can use the address (VAPID, RFC 8292). No account and no fee are involved.
 *
 * All of it is WebCrypto. scripts/alerts-test.mjs checks the encryption against
 * the worked example in the RFC.
 */

export interface Subscription {
  endpoint: string;
  /** The browser's public key and shared secret, base64url. */
  p256dh: string;
  auth: string;
}

/** This app's own signing keys. Made once, by the hub, and never sent anywhere. */
export interface SigningKeys {
  /** Uncompressed point, base64url: what a browser is given to subscribe with. */
  publicKey: string;
  privateKey: JsonWebKey;
}

/**
 * The push services browsers use. An address anywhere else is refused, or
 * anyone could have this app send requests to a server of their choosing.
 */
const SERVICES = [
  /^fcm\.googleapis\.com$/,
  /(?:^|\.)push\.apple\.com$/,
  /(?:^|\.)push\.services\.mozilla\.com$/,
  /(?:^|\.)notify\.windows\.com$/,
];

/** A signature is good for a day at most. Apple asks for no more than one an hour. */
export const SIGNED_FOR_MS = 12 * 3_600_000;

/** An alert that could not be delivered by then is no longer news. */
const KEEP_FOR_SECONDS = 6 * 3600;

const TIMEOUT_MS = 10_000;

const utf8 = new TextEncoder();

export function toBase64Url(bytes: Uint8Array): string {
  let text = '';
  for (const b of bytes) text += String.fromCharCode(b);
  return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromBase64Url(text: string): Uint8Array {
  const raw = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

const join = (...parts: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};

/** What a browser sent, if it is an address a browser could have been given. */
export function readSubscription(raw: unknown): Subscription | null {
  const { endpoint, keys } = (raw ?? {}) as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
  const { p256dh, auth } = keys ?? {};
  if (typeof endpoint !== 'string' || typeof p256dh !== 'string' || typeof auth !== 'string') return null;
  if (endpoint.length > 1500 || p256dh.length > 100 || auth.length > 40) return null;
  try {
    const url = new URL(endpoint);
    if (url.protocol !== 'https:' || url.port || url.username || !SERVICES.some((s) => s.test(url.hostname))) return null;
    const point = fromBase64Url(p256dh);
    if (point.length !== 65 || point[0] !== 4 || fromBase64Url(auth).length !== 16) return null;
  } catch {
    return null;
  }
  return { endpoint, p256dh, auth };
}

export async function newSigningKeys(): Promise<SigningKeys> {
  const pair = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair;
  return {
    publicKey: toBase64Url(new Uint8Array((await crypto.subtle.exportKey('raw', pair.publicKey)) as ArrayBuffer)),
    privateKey: (await crypto.subtle.exportKey('jwk', pair.privateKey)) as JsonWebKey,
  };
}

/**
 * Encrypts a message for one browser, as RFC 8291 has it. The salt and the
 * sender's key pair are new for every message; only a test passes its own.
 */
export async function encrypt(
  message: string,
  to: Pick<Subscription, 'p256dh' | 'auth'>,
  fixed?: { salt: Uint8Array; sender: CryptoKeyPair },
): Promise<Uint8Array> {
  const curve = { name: 'ECDH', namedCurve: 'P-256' };
  const sender = fixed?.sender ?? ((await crypto.subtle.generateKey(curve, true, ['deriveBits'])) as CryptoKeyPair);
  const salt = fixed?.salt ?? crypto.getRandomValues(new Uint8Array(16));
  const theirs = fromBase64Url(to.p256dh);
  const ours = new Uint8Array((await crypto.subtle.exportKey('raw', sender.publicKey)) as ArrayBuffer);

  const browser = await crypto.subtle.importKey('raw', theirs, curve, false, []);
  // Workers' own type for this names the field `$public`; the runtime takes the standard one.
  const agree = { name: 'ECDH', public: browser } as unknown as SubtleCryptoDeriveKeyAlgorithm;
  const shared = new Uint8Array(await crypto.subtle.deriveBits(agree, sender.privateKey, 256));

  const expand = async (secret: Uint8Array, salted: Uint8Array, info: Uint8Array, bytes: number) => {
    const key = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits']);
    return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: salted, info }, key, bytes * 8));
  };
  const input = await expand(shared, fromBase64Url(to.auth), join(utf8.encode('WebPush: info\0'), theirs, ours), 32);
  const contentKey = await expand(input, salt, utf8.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await expand(input, salt, utf8.encode('Content-Encoding: nonce\0'), 12);

  const key = await crypto.subtle.importKey('raw', contentKey, 'AES-GCM', false, ['encrypt']);
  // One record, and 2 marks it as the last.
  const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, join(utf8.encode(message), new Uint8Array([2])));
  const header = new Uint8Array(21);
  header.set(salt);
  new DataView(header.buffer).setUint32(16, 4096);
  header[20] = ours.length;
  return join(header, ours, new Uint8Array(sealed));
}

/** Signs for one push service. `about` is a page that says who is sending. */
export async function sign(keys: SigningKeys, service: string, about: string, now = Date.now()): Promise<string> {
  const part = (value: unknown) => toBase64Url(utf8.encode(JSON.stringify(value)));
  const claims = { aud: service, exp: Math.floor((now + SIGNED_FOR_MS) / 1000), sub: about };
  const text = `${part({ typ: 'JWT', alg: 'ES256' })}.${part(claims)}`;
  const key = await crypto.subtle.importKey('jwk', keys.privateKey, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, utf8.encode(text));
  return `${text}.${toBase64Url(new Uint8Array(signature))}`;
}

export interface Sending {
  to: Subscription;
  message: string;
  urgent: boolean;
  /** From `sign`, for this address's service. */
  token: string;
  publicKey: string;
  /** Tests only: where requests go instead of the push service. */
  bridge?: string | undefined;
}

/** Hands one message to the push service. Returns its status, 0 if it could not be reached. */
export async function send({ to, message, urgent, token, publicKey, bridge }: Sending): Promise<number> {
  const body = await encrypt(message, to);
  try {
    const res = await fetch(bridge ? new URL(`push?to=${encodeURIComponent(to.endpoint)}`, bridge) : to.endpoint, {
      method: 'POST',
      headers: {
        authorization: `vapid t=${token}, k=${publicKey}`,
        'content-encoding': 'aes128gcm',
        'content-type': 'application/octet-stream',
        ttl: String(KEEP_FOR_SECONDS),
        urgency: urgent ? 'high' : 'normal',
      },
      body,
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    await res.body?.cancel();
    return res.status;
  } catch {
    return 0;
  }
}
