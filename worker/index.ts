import type { Env } from './env';
import { appMeta, json, notFound, searchCountries } from './api';
import { page } from './share';

export { PulseHub } from './hub';
export { WeatherHub } from './weather';

/** The only paths that take anything other than a question. */
const ALLOWED: Record<string, string[]> = {
  '/api/refresh': ['GET', 'POST'],
  '/api/alerts': ['GET', 'POST', 'DELETE'],
};

/**
 * The Worker is a thin front door. Static reference is answered here; anything
 * that depends on the news goes to the hub, the one object that holds it, and
 * the weather to another.
 */
export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';

    // The page itself, which says what it is to whoever only wants to show a link to it.
    if (path === '/' && (request.method === 'GET' || request.method === 'HEAD')) return page(request, env);
    if (!path.startsWith('/api/')) {
      // Everything else is the single-page app, served from Workers Assets.
      return env.ASSETS.fetch(request);
    }
    const allowed = ALLOWED[path] ?? ['GET'];
    if (!allowed.includes(request.method)) {
      return json({ error: 'method not allowed' }, 405, { allow: allowed.join(', ') });
    }

    try {
      const weather = env.WEATHER.get(env.WEATHER.idFromName('world'));
      if (path === '/api/meta') {
        // Every page asks this first. The weather is thereby being kept before
        // anybody turns it on, and there is a day of it to look back over.
        ctx.waitUntil(weather.wake().catch((err: Error) => console.warn('weather asleep:', err.message)));
        return appMeta(env);
      }
      if (path === '/api/hazards' || /^\/api\/weather(\/(rain|clouds)\/\d{12,14}\/(near|far)|\/ahead\/\d{12,14}\/(rain|clouds)\/\d{12,14})?$/.test(path)) return await weather.fetch(request);
      if (path === '/api/search') return searchCountries(url);
      if (!/^\/api\/(live|feed|countries|cities|country\/[A-Za-z]{2,3}|government\/[A-Za-z]{2}|prices|quakes|outlets|health|refresh|alerts)$/.test(path)) {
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
