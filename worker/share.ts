import type { Env } from './env';
import { COUNTRIES } from './lib/countries.generated';
import type { Preview } from './api';

/**
 * What a link to World Pulse says of itself in a chat or a post.
 *
 * The apps that show it do not run the page: they read a few tags from it and
 * leave. So a link that opens on a country gets its tags changed on the way out,
 * to the country's picture and what is being reported from there.
 */

/** How long an app waits for a headline before it gets the page without one. */
const PATIENCE = 4000;

/** Programs that read the page to show a link to it. Some do that with a whole browser, but say so. */
const SHOWS_LINKS = /bot|crawl|spider|preview|embed|facebookexternalhit|whatsapp|slack|discord|skype/i;

/** Whether somebody is opening the page to read it: they do not see the tags, and should not wait for them. */
const isReader = (request: Request) => request.headers.get('sec-fetch-mode') === 'navigate' && !SHOWS_LINKS.test(request.headers.get('user-agent') ?? '');

/** Latitude and longitude, as a link has them. */
const PLACE = /^-?\d{1,2}(?:\.\d{1,4})?,-?\d{1,3}(?:\.\d{1,4})?$/;

/** The news a link opens on, or null if that cannot be said in time. */
async function newsOf(request: Request, env: Env, iso2: string | null, place: string | null): Promise<Preview | null> {
  const ask = new URL('/api/preview', request.url);
  if (iso2) ask.searchParams.set('c', iso2);
  if (place) ask.searchParams.set('at', place);
  let bell: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      env.HUB.get(env.HUB.idFromName('world')).fetch(new Request(ask)).then((res) => (res.ok ? (res.json() as Promise<Preview>) : null)),
      new Promise<null>((resolve) => (bell = setTimeout(resolve, PATIENCE, null))),
    ]);
  } catch {
    return null;
  } finally {
    clearTimeout(bell);
  }
}

export async function page(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const asked = url.searchParams.get('c')?.toUpperCase() ?? '';
  const country = Object.hasOwn(COUNTRIES, asked) ? COUNTRIES[asked]! : null;
  const at = url.searchParams.get('at');
  const place = country && at && PLACE.test(at) ? at : null;
  const reader = isReader(request);
  if (reader && !country) return env.ASSETS.fetch(request);

  // Without what the browser remembers of the page: that is of another headline.
  const [shell, news] = await Promise.all([
    env.ASSETS.fetch(new Request(url.origin, { method: request.method })),
    reader ? null : newsOf(request, env, country?.iso2 ?? null, place),
  ]);
  if (!shell.ok) return shell;

  const where = country && [news?.city, country.name].filter(Boolean).join(', ');
  const title = where ? `${where} — World Pulse` : null;
  const description = news?.headline ?? (where ? `The news from ${where} now, good and bad, and who leads it.` : null);
  const link = new URL('/', url.origin);
  if (country) link.searchParams.set('c', country.iso2);
  if (place) link.searchParams.set('at', place);

  const tags: Record<string, string | null> = {
    'og:title': title,
    'og:description': description,
    'og:url': link.href,
    'og:image': new URL(`/share/${country?.iso2 ?? 'world'}.jpg`, url.origin).href,
    'og:image:alt': country ? `${country.name} on the globe` : null,
  };
  const answer = new HTMLRewriter()
    .on('meta[property^="og:"]', {
      element(tag) {
        const content = tags[tag.getAttribute('property')!];
        if (content) tag.setAttribute('content', content);
      },
    })
    .on('title', {
      element(tag) {
        if (title) tag.setInnerContent(title);
      },
    })
    .transform(shell);
  const headers = new Headers(answer.headers);
  headers.delete('etag');
  return new Response(answer.body, { status: answer.status, headers });
}
