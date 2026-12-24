#!/usr/bin/env node
/**
 * Runs the whole app against the offline stand-in for its sources.
 *
 *   npm run dev:offline                    # leave it running, http://127.0.0.1:8787
 *   node scripts/with-fixture.mjs <cmd>    # run a command against it, then stop
 *
 * It starts scripts/fixture-bridge.mjs, starts `wrangler dev` with every
 * upstream request pointed at it, and waits for the first stories. Nothing
 * reaches a real source, so it works without a network, without keys and the
 * same way every time. Every headline it serves ends in "(sample)".
 */

import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { argv, env, exit } from 'node:process';

const APP = 'http://127.0.0.1:8787';
const FIXTURE = 'http://127.0.0.1:8899';
const command = argv.slice(2);

// A fresh hub each time: a test must not pass on what the last run stored.
const state = mkdtempSync(join(tmpdir(), 'world-pulse-'));
const children = [];
let log = '';

const start = (cmd, args) => {
  const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], detached: true });
  for (const stream of [child.stdout, child.stderr]) {
    // Requests that worked are not worth reading after a failure.
    stream.on('data', (d) => (log = (log + String(d).replace(/^.*GET .* (200|304) .*\n/gm, '')).slice(-6000)));
  }
  children.push(child);
};

let stopping = false;
function stop(code) {
  if (stopping) return;
  stopping = true;
  for (const child of children) {
    try {
      // The group, because npx and wrangler each start processes of their own.
      process.kill(-child.pid, 'SIGTERM');
    } catch {
      // Already gone.
    }
  }
  setTimeout(() => {
    rmSync(state, { recursive: true, force: true });
    exit(code);
  }, 600);
}
process.on('SIGINT', () => stop(130));
process.on('SIGTERM', () => stop(143));

const taken = await fetch(`${APP}/api/meta`).then(() => true, () => false);
if (taken) {
  console.error(`Something is already answering on ${APP}. Stop it first.`);
  exit(2);
}

start('node', ['scripts/fixture-bridge.mjs', '8899']);
start('npx', [
  'wrangler', 'dev', '--port', '8787', '--local', '--persist-to', state,
  '--var', `FETCH_BRIDGE:${FIXTURE}/`,
  // Sources are asked ten times as often, so a test waits seconds, not minutes.
  '--var', 'PACE_SCALE:0.1',
]);

/**
 * Ready once everybody has been asked: until then the wires wait behind sources
 * that never were, and a story published to one takes longer than it should.
 */
const ready = async () => {
  let asked = 0;
  for (let i = 0; i < 60; i += 1) {
    await new Promise((r) => setTimeout(r, 1500));
    const health = await fetch(`${APP}/api/health`).then((r) => r.json(), () => null);
    const now = health?.blocks.news.sources.length ?? 0;
    if (now && now === asked && health.counts.items > 50 && health.blocks.leaders.updatedAt) return true;
    asked = now;
  }
  return false;
};

if (!(await ready())) {
  console.error(`The app did not start.\n${log}`);
  stop(1);
} else if (!command.length) {
  console.log(`World Pulse is running on ${APP} with sample news.
Publish a story:  curl -d '{"title":"Volcano erupts in Italy","hosts":["feeds.bbci.co.uk"]}' ${FIXTURE}/inject
Stop with Ctrl+C.`);
} else {
  const run = spawn(command[0], command.slice(1), {
    stdio: 'inherit',
    env: { ...env, APP_URL: APP, FIXTURE_URL: FIXTURE },
  });
  run.on('exit', (code) => {
    if (code) console.error(`\n--- worker log ---\n${log.slice(-3000)}`);
    stop(code ?? 1);
  });
}
