#!/usr/bin/env node
/**
 * Checks how often sources are asked, and how long they are left alone.
 *
 * Needs no network.
 *
 *   npm run test:pace
 */

import { exit } from 'node:process';
import { build } from 'esbuild';

const { outputFiles } = await build({
  stdin: {
    contents: `export * from './worker/pace';
               export { LIVE_SOURCES } from './worker/sources/fetchers';`,
    resolveDir: process.cwd(),
    loader: 'ts',
  },
  bundle: true,
  format: 'esm',
  write: false,
});
const { APART_MS, LIVE_SOURCES, oneOfEach, restFor } = await import(
  `data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`
);

let failed = 0;
const check = (ok, name, got = '') => {
  if (!ok) failed += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || got === '' ? '' : `  (${JSON.stringify(got)})`}`);
};

const minutes = (source, times) => Array.from({ length: times }, (_, n) => restFor(source, n + 1) / 60_000);
const wire = minutes({ every: 60 }, 6);
check(wire.join() === '2,4,8,16,30,30', 'a wire that fails is left alone for longer each time, up to half an hour', wire);

const gdelt = LIVE_SOURCES.filter((s) => s.url(0).includes('api.gdeltproject.org'));
check(gdelt.length === 2 && gdelt.every((s) => s.limit === 'gdelt'), "both of GDELT's searches count towards its one limit", gdelt.map((s) => s.id));
check(gdelt.every((s) => s.every >= 900), 'neither is asked again before GDELT has anything new', gdelt.map((s) => s.every));
const rests = minutes(gdelt.find((s) => s.every === 900), 4);
check(rests.join() === '30,60,120,120', 'one that is refused waits up to two hours', rests);
check(APART_MS >= 60_000, 'and they are asked minutes apart', APART_MS);

const due = [{ id: 'a' }, { id: 'b', limit: 'x' }, { id: 'c' }, { id: 'd', limit: 'x' }, { id: 'e', limit: 'y' }];
check(oneOfEach(due).map((s) => s.id).join('') === 'abce', 'of two due at once that share a limit, the one that has waited longest goes', oneOfEach(due));

const polls = Array.from({ length: 5 }, (_, n) => gdelt[0].url(n));
check(new Set(polls).size === 5, 'each turn asks about another subject', polls.length);

console.log(failed ? `\n${failed} failed` : '\nall passed');
exit(failed ? 1 : 0);
