#!/usr/bin/env node
/**
 * What the search box looks through while somebody types.
 *
 *   node scripts/build-search.mjs
 *
 * Run by hand after scripts/build-places.mjs or scripts/build-countries.mjs;
 * what it writes is committed. The page fetches it when the box is first
 * used, so that each letter is answered on the spot and not by the server.
 */
import { writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
/** Thousands of people. Under this there are too many places of the same name to be of use. */
const SMALLEST = 30;

export async function searchIndex() {
  const built = await build({
    stdin: { contents: "export { TOWNS } from './worker/lib/cities.generated'; export { COUNTRY_LIST } from './worker/lib/match';", resolveDir: root, loader: 'ts' },
    write: false,
    bundle: true,
    format: 'esm',
    logLevel: 'error',
  });
  const { TOWNS, COUNTRY_LIST } = await import(`data:text/javascript;base64,${Buffer.from(built.outputFiles[0].text).toString('base64')}`);
  const towns = {};
  for (const [iso2, all] of Object.entries(TOWNS)) {
    const kept = all.split(';').filter((row) => row.startsWith('*') || Number(row.split(',')[3]) >= SMALLEST);
    if (kept.length) towns[iso2] = kept.join(';');
  }
  // A headline that says Dubai means the Emirates, but somebody typing it means Dubai.
  const countries = COUNTRY_LIST.map((c) => {
    const own = new Set([c.name, c.capital, ...(towns[c.iso2] ?? '').split(';').flatMap((row) => row.replace('*', '').split(',')[0].split('/'))]);
    return [c.iso2, c.name, c.capital ?? '', ...new Set(c.match.names.filter((n) => !own.has(n)))];
  });
  return { countries, towns };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const index = await searchIndex();
  writeFileSync(resolve(root, 'web/public/data/search.json'), JSON.stringify(index));
  console.log(`${index.countries.length} countries, ${Object.values(index.towns).join(';').split(';').length} towns`);
}
