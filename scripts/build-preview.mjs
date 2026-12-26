#!/usr/bin/env node
/**
 * Builds a static copy of the app, frozen at one moment.
 *
 *   npm run build:preview                        # from a worker on :8787
 *   node scripts/build-preview.mjs [app] [out]
 *
 * It captures what the worker is serving and ships it beside the normal
 * build, with scripts/preview-shim.ts answering the app's requests from those
 * files. The page carries a notice with the capture time, because a preview
 * that looked live would misrepresent when the news is from.
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { argv } from 'node:process';
import { build as bundle } from 'esbuild';
import { build } from 'vite';

const APP = argv[2] ?? 'http://127.0.0.1:8787';
const OUT = resolve(argv[3] ?? 'preview');

// A relative base, because a preview is served from a sub-path. Vite empties
// the output folder first.
process.env.BUILD_BASE = './';
process.env.BUILD_OUTDIR = OUT;
await build({ logLevel: 'warn' });

let bytes = 0;
async function capture(path, name) {
  const res = await fetch(`${APP}/api/${path}`);
  if (!res.ok) throw new Error(`/api/${path} answered ${res.status}`);
  const data = await res.json();
  const file = resolve(OUT, 'snapshot', `${name}.json`);
  mkdirSync(dirname(file), { recursive: true });
  const text = JSON.stringify(data);
  bytes += text.length;
  writeFileSync(file, text);
  return data;
}

const capturedAt = new Date().toISOString();
const { countries } = await capture('countries', 'countries');
const feed = await capture('feed?limit=300&since=168', 'feed');
for (const name of ['meta', 'cities', 'prices', 'quakes', 'hazards', 'outlets', 'health']) await capture(name, name);
for (const { iso2 } of countries) await capture(`country/${iso2}?since=168`, `country/${iso2}`);
// Of the weather only the last moment. The whole day would be forty megabytes.
const weather = await capture('weather', 'weather');
const rain = weather.rain.slice(-1);
const clouds = weather.clouds.filter((at) => rain[0] && Math.abs(at - rain[0].at) < 3 * 3_600_000).slice(-1);
writeFileSync(resolve(OUT, 'snapshot/weather.json'), JSON.stringify({ ...weather, rain, clouds }));
for (const [kind, times] of [['rain', rain.map((f) => f.at)], ['clouds', clouds]]) {
  for (const at of times) {
    for (const detail of ['near', 'far']) {
      const res = await fetch(`${APP}/api/weather/${kind}/${at}/${detail}`);
      if (!res.ok) throw new Error(`the weather of ${at} answered ${res.status}`);
      const file = resolve(OUT, 'snapshot/weather', kind, String(at), detail);
      mkdirSync(dirname(file), { recursive: true });
      const picture = Buffer.from(await res.arrayBuffer());
      bytes += picture.length;
      writeFileSync(file, picture);
    }
  }
}
writeFileSync(resolve(OUT, 'snapshot/index.json'), JSON.stringify({ capturedAt }));

await bundle({
  entryPoints: [resolve('scripts/preview-shim.ts')],
  outfile: resolve(OUT, 'preview-shim.js'),
  bundle: true,
  minify: true,
  format: 'iife',
  target: 'es2022',
});

const when = `${capturedAt.slice(0, 16).replace('T', ' ')} UTC`;
const notice = `<p style="position:fixed;inset:auto 0 0;z-index:99;margin:0;padding:7px 16px;font:500 13px/1.4 Archivo,sans-serif;text-align:center;color:#000;background:#ede8e0">Preview, frozen at ${when}. It is not live.</p>`;
const page = resolve(OUT, 'index.html');
writeFileSync(
  page,
  readFileSync(page, 'utf8')
    .replace('<script type="module"', '<script src="./preview-shim.js"></script>\n    <script type="module"')
    .replace('</body>', `${notice}\n  </body>`)
    .replace('<title>', '<title>Preview: '),
);
console.log(`Preview in ${OUT}: ${feed.stories.length} stories, ${countries.length} countries, ${(bytes / 1e6).toFixed(1)} MB, captured ${when}`);
