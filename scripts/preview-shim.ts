/**
 * Stands in for the worker in a static preview.
 *
 * The app is not modified. Its requests to /api/ are answered here from the
 * files build-preview.mjs captured, using the same filter and sort code the
 * worker uses. There is no server to push news, so the socket never opens and
 * the page says so.
 */

import { compareStories, matchesFilter, type SortKey, type StoryView } from '../shared/live';

const base = new URL('./snapshot/', (document.currentScript as HTMLScriptElement).src);
const realFetch = window.fetch.bind(window);
const files = new Map<string, Promise<any>>();

const load = (name: string): Promise<any> => {
  let file = files.get(name);
  if (!file) {
    file = realFetch(new URL(name, base)).then((r) => {
      if (!r.ok) throw new Error(`not in this preview: ${name}`);
      return r.json();
    });
    files.set(name, file);
  }
  return file;
};

const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

async function answer(url: URL): Promise<Response> {
  const p = url.searchParams;
  const list = (key: string) => (p.get(key) ?? '').split(',').filter(Boolean);
  const { countries } = await load('countries.json');
  const { capturedAt } = await load('index.json');

  const filter = {
    categories: list('category'),
    countries: list('country'),
    regions: list('region'),
    sourceTypes: list('sourceType'),
    outlets: list('outlet'),
    since: Number(p.get('since') ?? 24),
    minScore: p.has('minScore') ? Number(p.get('minScore')) : null,
    confirmedOnly: p.get('confirmed') === '1',
    search: p.get('q'),
    place: p.get('place'),
  };
  const continent = (iso2: string) => countries.find((c: { iso2: string }) => c.iso2 === iso2)?.continent;
  // Ages are counted from the capture, or a week-old preview would be empty.
  const pick = (stories: StoryView[]) =>
    stories
      .filter((s) => matchesFilter(s, filter, continent, Date.parse(capturedAt)))
      .sort(compareStories((p.get('sort') as SortKey) ?? 'newest'));

  if (url.pathname === '/api/feed') {
    const feed = await load('feed.json');
    const stories = pick(feed.stories);
    return reply({ ...feed, stories: stories.slice(0, Number(p.get('limit') ?? 60)), total: stories.length });
  }
  if (url.pathname === '/api/search') {
    const q = (p.get('q') ?? '').toLowerCase();
    return reply({ results: countries.filter((c: { name: string }) => c.name.toLowerCase().includes(q)).slice(0, 12) });
  }
  const country = /^\/api\/country\/(\w\w)$/.exec(url.pathname)?.[1]?.toUpperCase();
  if (country) {
    const detail = await load(`country/${country}.json`);
    const stories = pick(detail.stories);
    return reply({ ...detail, stories, newsTotal: stories.length, place: (filter.place && stories[0]?.place) || null });
  }
  // The weather comes as pictures, which are handed on as they are.
  if (/^\/api\/weather\/./.test(url.pathname)) return realFetch(new URL(url.pathname.replace('/api/', ''), base));
  return reply(await load(`${url.pathname.replace('/api/', '')}.json`));
}

window.fetch = (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input, location.href);
  if (!url.pathname.startsWith('/api/')) return realFetch(input, init);
  return answer(url).catch((err: Error) => reply({ error: err.message }, 404));
};

window.WebSocket = class extends EventTarget {
  readyState = 3;
  constructor() {
    super();
    setTimeout(() => this.dispatchEvent(new CloseEvent('close')), 0);
  }
  send() {}
  close() {}
} as unknown as typeof WebSocket;
