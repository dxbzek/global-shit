import type { Env } from './env';
import { appMeta, json, notFound, searchCountries } from './api';

export { PulseHub } from './hub';

/**
 * The Worker is a thin front door. Static reference is answered here; anything
 * that depends on the news goes to the hub, the one object that holds it.
 */
export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';

    if (!path.startsWith('/api/')) {
      // Everything else is the single-page app, served from Workers Assets.
      return env.ASSETS.fetch(request);
    }
    if (request.method !== 'GET' && !(request.method === 'POST' && path === '/api/refresh')) {
      return json({ error: 'method not allowed' }, 405, { allow: 'GET' });
    }

    try {
      if (path === '/api/meta') return appMeta(env);
      if (path === '/api/search') return searchCountries(url);
      if (!/^\/api\/(live|feed|countries|country\/[A-Za-z]{2,3}|prices|quakes|outlets|health|refresh)$/.test(path)) {
        return notFound();
      }
      return await env.HUB.get(env.HUB.idFromName('world')).fetch(request);
    } catch (err) {
      // Surface the failure rather than an empty 200, so the UI can say the
      // API is down instead of silently rendering nothing.
      console.error(`${path} failed:`, err);
      return json({ error: 'internal error', detail: (err as Error).message }, 500);
    }
  },
} satisfies ExportedHandler<Env>;
