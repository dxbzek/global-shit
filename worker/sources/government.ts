import { fold } from '../../shared/fold';
import { COUNTRIES } from '../lib/countries.generated';
import { nameInFull, roleInFull, type Holding, type Listed } from '../lib/government';
import { fetchText, HttpError, type FetchOptions } from '../lib/http';
import { cleanText } from '../lib/xml';
import { sparqlWithRetry } from './wikidata';

/**
 * World Leaders, the CIA's directory of "chiefs of state and cabinet members
 * of foreign governments". It is in the public domain, and its robots.txt asks
 * for ten seconds between two pages.
 */
const DIRECTORY = 'https://www.cia.gov/resources/world-leaders/foreign-governments';
export const DIRECTORY_GAP_MS = 10_000;

/** Pages that do not go by the name this app uses. Null where the directory has none. */
const PAGES: Record<string, string | null> = {
  // It lists foreign governments.
  US: null,
  PS: null,
  BS: 'bahamas-the',
  CD: 'congo-democratic-republic-of-the',
  CG: 'congo-republic-of-the',
  CI: 'cote-divoire',
  FM: 'micronesia-federated-states-of',
  GM: 'gambia-the',
  KP: 'korea-north',
  KR: 'korea-south',
  MM: 'burma',
  TL: 'timor-leste',
  TR: 'turkey',
  VA: 'holy-see-vatican-city',
};

/** The address of a country's page there. */
export function pageOf(iso2: string): string | null {
  const own = PAGES[iso2];
  if (own === null) return null;
  const name = own ?? fold(COUNTRIES[iso2]?.name ?? '').replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return name ? `${DIRECTORY}/${name}/` : null;
}

/** Null where the directory has no such country. */
export async function fetchListed(iso2: string, options: FetchOptions = {}): Promise<Listed | null> {
  const url = pageOf(iso2);
  if (!url) return null;
  try {
    return readListed(await fetchText(url, { ...options, timeoutMs: 20_000 }), url);
  } catch (err) {
    if (err instanceof HttpError && err.status === 404) return null;
    throw err;
  }
}

export function readListed(html: string, url: string): Listed {
  const [, month, day, year] = /Last Updated<\/b>:?\s*<span>\s*(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(html) ?? [];
  const members: Listed['members'] = [];
  for (const [, role, name] of html.matchAll(/<h4[^>]*>(.*?)<\/h4>\s*<p[^>]*>(.*?)<\/p>/gs)) {
    const who = nameInFull(cleanText(name!.replace(/<i class="honorific">.*?<\/i>/gs, '')));
    // A post nobody has is no member.
    if (!who || /^vacant$/i.test(who)) continue;
    members.push({ role: roleInFull(cleanText(role)), name: who });
  }
  if (!year || members.length < 2) throw new Error('the page is not laid out as it was');
  return { on: `${year}-${month!.padStart(2, '0')}-${day!.padStart(2, '0')}`, url, members };
}

/** Where a cabinet is itself listed, its posts are only those that are part of it. */
const CABINETS: Record<string, string> = { US: 'Q639738' };

/** Everybody who took up or left a ministerial post of this country since then. */
export async function fetchHoldings(iso2: string, from: string, options: FetchOptions = {}): Promise<Holding[]> {
  const posts = CABINETS[iso2]
    ? `?post p:P361 ?in . ?in ps:P361 wd:${CABINETS[iso2]} . FILTER NOT EXISTS { ?in pq:P582 ?over }`
    // What it applies to says more than what country it is in, which a minister of Bavaria also is.
    : `?country wdt:P297 "${iso2}" .
       { ?post wdt:P1001 ?country } UNION { ?post wdt:P17 ?country FILTER NOT EXISTS { ?post wdt:P1001 ?other } }
       ?post wdt:P279* wd:Q83307 .`;
  const rows = await sparqlWithRetry(`
    SELECT DISTINCT ?person ?personLabel ?post ?postLabel ?start ?end ?died WHERE {
      ${posts}
      ?st ps:P39 ?post . ?person p:P39 ?st .
      OPTIONAL { ?st pq:P580 ?start } OPTIONAL { ?st pq:P582 ?end }
      FILTER(?start >= "${from}T00:00:00Z"^^xsd:dateTime || ?end >= "${from}T00:00:00Z"^^xsd:dateTime)
      OPTIONAL { ?person wdt:P570 ?died }
      SERVICE wikibase:label { bd:serviceParam wikibase:language "en,mul" }
    }`, options);
  const id = (uri: string | undefined) => uri?.split('/').pop() ?? '';
  const day = (value: string | undefined) => value?.slice(0, 10) ?? null;
  const today = new Date().toISOString().slice(0, 10);
  return rows.flatMap((r): Holding[] => {
    const [person, role] = [r.personLabel?.value ?? '', r.postLabel?.value ?? ''];
    // One without an English name would be shown as a number.
    if (!person || !role || /^Q\d+$/.test(person) || /^Q\d+$/.test(role)) return [];
    const end = day((r.end ?? r.died)?.value);
    // A term that is to end some day has not ended.
    return [{ person, personId: id(r.person?.value), role, roleId: id(r.post?.value), start: day(r.start?.value), end: end && end <= today ? end : null }];
  });
}
