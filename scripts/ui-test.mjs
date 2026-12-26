#!/usr/bin/env node
/**
 * Drives the real app in a real browser and checks what a reader would see.
 *
 *   npm run test:ui                          # against sample news, self-contained
 *   node scripts/ui-test.mjs [baseUrl]       # against an app already running
 *
 * Three readers use it at once: one at a desk, one on a phone, and one who
 * just leaves it open while news arrives. Console errors and failed requests
 * fail the run too, because a globe that throws on every frame still looks
 * fine in a screenshot. Screenshots go to UI_TEST_OUT, or test-results/.
 * UI_TEST_ONLY=desk, phone or live runs one of the three; phone,live runs two.
 * UI_TEST_MATCH=weather runs only the first check, which opens the page, and
 * those with that word in their name.
 */

import { createECDH, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { argv, env, exit } from 'node:process';
import { chromium } from 'playwright';
import { streetTile } from './street-tile.mjs';

const BASE = argv.slice(2).find((a) => a.startsWith('http')) ?? env.APP_URL ?? 'http://127.0.0.1:8787';
/** Set by with-fixture.mjs. Without it, nothing can be published on demand. */
const FIXTURE = env.FIXTURE_URL ?? null;
const OUT = env.UI_TEST_OUT ?? 'test-results';
mkdirSync(OUT, { recursive: true });

/** Optional extras from other hosts. Losing one must not break the app. */
const EXTERNAL = /photos\.example\.com|openfreemap\.org|flagcdn\.com|arcgisonline\.com|cesium\.com|googleapis\.com|gstatic\.com/;

/** What a request says while this test has the reader's network switched off. */
const UNPLUGGED = /ERR_INTERNET_DISCONNECTED/;

const results = [];
const problems = [];

/** Stands in for the outlets' picture servers. One of them has lost its picture. */
const PICTURE = '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="450"><rect width="800" height="450" fill="#3b4a52"/><circle cx="520" cy="190" r="90" fill="#c9b48a"/></svg>';
const servePhotos = (context) =>
  context.route(/photos\.example\.com/, (route) =>
    route.fulfill(/lost/.test(route.request().url()) ? { status: 404 } : { contentType: 'image/svg+xml', body: PICTURE }));

/** Stands in for the map with the streets: the same square everywhere, with a few streets in it. */
const SQUARE = streetTile(
  Array.from({ length: 12 }, (_, i) => ({ class: i % 4 ? 'minor' : 'primary', name: `Sample Street ${i + 1}`, lines: [i % 2 ? [[0, 300 * i + 200], [4096, 300 * i + 400]] : [[300 * i + 200, 0], [300 * i + 300, 4096]]] })),
);
const serveStreets = (context) =>
  FIXTURE && context.route(/openfreemap\.org/, (route) =>
    route.fulfill(
      route.request().url().endsWith('/planet')
        ? { json: { tiles: ['https://tiles.openfreemap.org/planet/sample/{z}/{x}/{y}.pbf'] }, headers: { 'access-control-allow-origin': '*' } }
        : { body: SQUARE, contentType: 'application/x-protobuf', headers: { 'access-control-allow-origin': '*' } },
    ));

function reader(who, page) {
  page.setDefaultTimeout(20_000);
  page.on('pageerror', (err) => problems.push(`${who}: ${err.message}`));
  page.on('console', (msg) => {
    // Real outlets take pictures down or keep them to themselves. The page leaves those out, which has a check of its own.
    if (!FIXTURE && msg.location().url && !msg.location().url.startsWith(BASE)) return;
    if (msg.type() !== 'error' || UNPLUGGED.test(msg.text()) || EXTERNAL.test(msg.location().url) || EXTERNAL.test(msg.text())) return;
    problems.push(`${who}: ${msg.text().slice(0, 200)}`);
  });
  page.on('requestfailed', (req) => {
    if (!FIXTURE && !req.url().startsWith(BASE)) return;
    // Aborted means this test navigated away mid-request.
    if (EXTERNAL.test(req.url()) || req.failure()?.errorText === 'net::ERR_ABORTED' || UNPLUGGED.test(req.failure()?.errorText)) return;
    problems.push(`${who}: ${req.url()} ${req.failure()?.errorText}`);
  });
  let opened = false;
  return {
    async check(name, fn) {
      if (opened && env.UI_TEST_MATCH && !name.includes(env.UI_TEST_MATCH)) return;
      opened = true;
      try {
        const detail = await fn();
        results.push({ name: `${who}: ${name}`, ok: true });
        console.log(`PASS  ${who}: ${name}${detail ? `  (${detail})` : ''}`);
      } catch (err) {
        const why = err.message.split('\n')[0];
        results.push({ name: `${who}: ${name}`, ok: false, why });
        console.log(`FAIL  ${who}: ${name}  (${why})`);
        // What it was waiting for, which the first line does not say.
        for (const line of err.message.split('\n').slice(1, 16)) console.log(`        ${line}`);
        await page.screenshot({ path: `${OUT}/fail-${who}-${name.replace(/\W+/g, '-')}.png` }).catch(() => {});
      }
    },
    shot: (name) => page.screenshot({ path: `${OUT}/${who}-${name}.png` }),
  };
}

/**
 * A browser under test has no push service to subscribe to. This gives it an
 * address of the right kind with real keys; the server sends to a stand-in.
 */
async function withPushService(context) {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  const device = {
    endpoint: `https://web.push.apple.com/${randomBytes(9).toString('base64url')}`,
    keys: { p256dh: ecdh.getPublicKey('base64url'), auth: randomBytes(16).toString('base64url') },
  };
  await context.grantPermissions(['notifications'], { origin: BASE });
  await context.addInitScript((d) => {
    let held = null;
    PushManager.prototype.getSubscription = async () => held;
    PushManager.prototype.subscribe = async (options) =>
      (held = { endpoint: d.endpoint, options, toJSON: () => d, unsubscribe: async () => Boolean((held = null)) || true });
  }, device);
  return device;
}

const must = (ok, message) => {
  if (!ok) throw new Error(message);
};
const has = (page, param) => page.waitForURL((url) => url.search.includes(param), { timeout: 8000 });
const lacks = (page, param) => page.waitForURL((url) => !url.search.includes(param), { timeout: 8000 });
const count = async (page) => Number.parseInt(await page.locator('.pane-latest .pane-count').textContent(), 10);

// ---------------------------------------------------------------------------
// At a desk
// ---------------------------------------------------------------------------

async function atDesk(browser) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, reducedMotion: 'reduce' });
  if (FIXTURE) await servePhotos(context);
  await serveStreets(context);
  const page = await context.newPage();
  const { check, shot } = reader('desk', page);

  await check('the first screen has news, countries, prices and a globe', async () => {
    await page.goto(BASE);
    await page.locator('#latest .story-title').nth(3).waitFor();
    must((await page.locator('#countries .country-row').count()) > 200, 'the country list is not complete');
    await page.locator('#markets .price').nth(2).waitFor();
    const markets = await page.locator('#markets').innerText();
    const prices = FIXTURE ? /Brent crude\s+78\.42[^]*Nat gas\s+2\.86/ : /Brent crude\s+\d+\.\d\d[^]*Nat gas\s+\d+\.\d\d/;
    must(prices.test(markets), `prices read "${markets}"`);
    must((await page.locator('#markets .price-day').count()) === 1, 'the bar does not say which day the prices are for');
    const box = await page.locator('#globe canvas').boundingBox();
    must(box && box.width > 400 && box.height > 400, `globe is ${JSON.stringify(box)}`);
    return `${await count(page)} stories`;
  });

  await check('the globe has air all round it, and the stars behind it', async () => {
    const box = await page.locator('#globe canvas').boundingBox();
    const sheet = await context.newPage();
    const read = async () => {
      const picture = (await page.screenshot({ clip: box, scale: 'css' })).toString('base64');
      return sheet.evaluate(async (png) => {
        const image = new Image();
        image.src = `data:image/png;base64,${png}`;
        await image.decode();
        const { width: w, height: h } = image;
        const paper = Object.assign(document.createElement('canvas'), { width: w, height: h }).getContext('2d');
        paper.drawImage(image, 0, 0);
        const { data } = paper.getImageData(0, 0, w, h);
        const light = (x, y) => Math.max(...data.slice((y * w + x) * 4, (y * w + x) * 4 + 3));
        const edge = 0.44 * Math.min(w, h);
        // Its middle value over a few steps outwards, or a star would count as air.
        const air = (out, turn) => {
          const along = [-2, -1, 0, 1, 2].map((d) => {
            const r = edge * out + d;
            return light(Math.round(w / 2 + r * Math.cos(turn)), Math.round(h / 2 + r * Math.sin(turn)));
          });
          return along.sort((a, b) => a - b)[2];
        };
        let lit = 0;
        for (let i = 0; i < 360; i++) if (air(1.03, (i * Math.PI) / 180) > 5) lit++;
        let stars = 0;
        for (let y = 4; y < h - 4; y++) {
          for (let x = 4; x < w - 4; x++) {
            if (Math.hypot(x - w / 2, y - h / 2) < edge * 1.1 || light(x, y) < 40) continue;
            const round = [[-3, 0], [3, 0], [0, -3], [0, 3], [-3, -3], [3, 3], [-3, 3], [3, -3]].map(([a, b]) => light(x + a, y + b));
            if (Math.max(...round) < 25 && light(x, y) >= light(x - 1, y) && light(x, y) > light(x + 1, y) && light(x, y) >= light(x, y - 1) && light(x, y) > light(x, y + 1)) stars++;
          }
        }
        return { lit: lit / 360, stars };
      }, picture);
    };
    // The sky comes in after the news.
    let seen = await read();
    for (let left = 8; left && seen.stars < 5; left--) {
      await page.waitForTimeout(700);
      seen = await read();
    }
    await sheet.close();
    must(seen.lit > 0.9, `there is air along ${Math.round(seen.lit * 100)}% of its edge`);
    must(seen.stars >= 5, `${seen.stars} stars`);
    return `${Math.round(seen.lit * 100)}% of its edge, ${seen.stars} stars in the corners`;
  });

  await check('it says it is live, and when the sources were checked', async () => {
    await page.locator('#live[data-state="live"]').waitFor();
    await page.locator('#live').click();
    const text = await page.locator('#live-menu').innerText();
    must(/Sources checked\s+\d+s ago/.test(text), text);
    must(/Answering\s+\d+ of \d+/.test(text), text);
    await page.keyboard.press('Escape');
    await page.locator('#live').click();
    await page.locator('.brand').click();
    must(await page.locator('#live-menu').isHidden(), 'the menu did not close');
  });

  await check('the front page leads with a picture, and the rest follow', async () => {
    const lead = page.locator('.top-stories .story').first();
    await lead.locator('.photo img.is-loaded').waitFor();
    const [photo, column] = [await lead.locator('.photo').boundingBox(), await page.locator('#latest').boundingBox()];
    must(photo.width > column.width - 20, `the lead picture is ${photo.width}px in a ${column.width}px column`);
    const titles = await page.locator('#latest .story-title').allInnerTexts();
    must(new Set(titles).size === titles.length, 'a story is shown twice');
    return `${await page.locator('.top-stories .story').count()} top stories`;
  });

  await check('what people are discussing is under the top stories, apart from the news', async () => {
    const section = page.locator('.discussions');
    const shown = await section.isVisible();
    if (!FIXTURE && !shown) return 'nothing is being discussed now';
    must(shown, 'the section is not there');
    const lines = await section.locator('li').evaluateAll((all) => all.map((li) => {
      const link = li.querySelector('a');
      return { href: link.href, tab: link.target, comments: Number.parseInt(li.querySelector('.num').textContent, 10) };
    }));
    must(lines.length && lines.length <= 4 && lines.every((l) => /^https:\/\/lemmy\.world\/post\/\d+$/.test(l.href) && l.tab === '_blank'), JSON.stringify(lines));
    must(lines.every((l, i) => !i || lines[i - 1].comments >= l.comments), `not in order: ${JSON.stringify(lines)}`);
    must(/no evidence/.test(await section.innerText()), 'it does not say what it is worth');
    must((await section.locator('.story, .evidence-toggle').count()) === 0, 'it looks like news');
    const [above, below] = [await page.locator('.top-stories').boundingBox(), await page.locator('#latest .story-list').last().boundingBox()];
    const box = await section.boundingBox();
    must(box.y >= above.y + above.height - 1 && box.y + box.height <= below.y + 1, 'it is not between the top stories and the newest');
    await section.scrollIntoViewIfNeeded();
    await shot('discussions');
    // No filter says anything about these, so none leaves them there.
    await page.locator('#latest .chip', { hasText: 'Politics' }).click();
    await section.waitFor({ state: 'hidden' });
    await page.locator('#latest .chip', { hasText: /^All$/ }).click();
    await section.waitFor({ state: 'visible' });
    return `${lines.length} discussions`;
  });

  await check('the globe turns under the pointer, and a click opens what is there', async () => {
    const box = await page.locator('#globe canvas').boundingBox();
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    const pick = async () => {
      await page.mouse.click(x, y);
      await has(page, 'c=');
      const iso2 = new URL(page.url()).searchParams.get('c');
      await page.keyboard.press('Escape');
      await lacks(page, 'c=');
      return iso2;
    };
    // The shapes arrive a moment after the page does.
    await page.waitForTimeout(2500);
    const first = await pick();
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x - 140, y, { steps: 8 });
    await page.waitForTimeout(250);
    await page.mouse.up();
    must(!page.url().includes('c='), 'a drag was taken for a click');
    // A click opens what is on screen, so the screen has to have caught up.
    await page.evaluate(async () => {
      for (let i = 0; i < 6; i++) await new Promise(requestAnimationFrame);
    });
    const second = await pick();
    must(first !== second, `still ${first} after a drag`);
    await page.locator('#zoom-home').click();
    return `${first}, then ${second}`;
  });

  await check('imagery is credited on screen', async () => {
    must(/OpenStreetMap.*OpenMapTiles.*GeoNames.*NASA/s.test(await page.locator('#credits').textContent()), 'no credit');
    // Cesium pins its credits to the corner of the page unless told otherwise.
    const stray = await page.evaluate(() => {
      const line = document.querySelector('.stage-foot').getBoundingClientRect();
      const box = document.querySelector('.cesium-widget-credits').getBoundingClientRect();
      return box.width > 0 && (box.left < line.left || box.right > line.right || box.top < line.top);
    });
    must(!stray, 'the credit sits outside its line');
  });

  await check('a story shows how well evidenced it is, and by whom', async () => {
    // Held by element, not by position: the readers share one feed, and a story
    // published for another of them can arrive on top at any moment.
    const story = await page.locator('#latest .story').first().elementHandle();
    const toggle = await story.$('.evidence-toggle');
    await toggle.click();
    const detail = await story.waitForSelector('.story-detail');
    must((await detail.$$('.score-part')).length === 5, 'expected five score components');
    must((await detail.$$('.citation a')).length >= 1, 'no citation links');
    await shot('evidence');
    await toggle.click();
    const closed = await story.$('.story-detail');
    must(!closed || (await closed.isHidden()), 'the breakdown did not close');
  });

  await check('a category filters the feed, the URL and nothing else', async () => {
    const before = await count(page);
    await page.locator('#latest .chip', { hasText: /^Politics$/ }).click();
    await has(page, 'cat=politics');
    await page.waitForFunction((n) => Number.parseInt(document.querySelector('.pane-latest .pane-count').textContent, 10) < n, before);
    const after = await count(page);
    await page.locator('.applied-tag', { hasText: 'Politics' }).click();
    await lacks(page, 'cat=');
    // Real news also drops out after a day, even while this is running.
    await page.waitForFunction((n) => Number.parseInt(document.querySelector('.pane-latest .pane-count').textContent, 10) >= n, FIXTURE ? before : Math.floor(before * 0.97));
    return `${before} to ${after} and back`;
  });

  await page.locator('.filters-toggle').click();
  for (const [label, param] of [
    ['1 hour', 'since=1'], ['7 days', 'since=168'], ['Most reported', 'sort=reported'], ['Most relevant', 'sort=relevant'],
    ['Confirmed only', 'confirmed=1'], ['Score 70+', 'score=70'], ['TV', 'src=tv'], ['Europe', 'region=Europe'],
  ]) {
    await check(`filter "${label}" applies and clears`, async () => {
      await page.locator('.filters .chip', { hasText: label }).first().click();
      await has(page, param);
      const answer = await page.request.get(`${BASE}/api/feed?${new URLSearchParams({ since: '24' })}`);
      must(answer.ok(), `feed answered ${answer.status()}`);
      await page.locator('.applied-tag').first().click();
      await lacks(page, param);
    });
  }

  await check('a source is on offer only while it has news in the time range', async () => {
    const said = [];
    for (const [hours, range] of [[1, '1 hour'], [168, '7 days'], [24, '24 hours']]) {
      await page.locator('.filters .chip', { hasText: range }).click();
      let offered, stocked;
      // Real news comes and goes between the two questions, so it may take a second look.
      for (let tries = 0; tries < 10 && (!offered || offered !== stocked); tries += 1) {
        await page.waitForTimeout(tries ? 1000 : 100);
        const totals = await Promise.all(['news', 'tv', 'press'].map(async (sourceType) => {
          const answer = await page.request.get(`${BASE}/api/feed?${new URLSearchParams({ since: String(hours), sourceType, limit: '1' })}`);
          return [sourceType, (await answer.json()).total];
        }));
        stocked = totals.filter(([, n]) => n).map(([id]) => `src-${id}`).join(', ');
        offered = (await page.locator('.filters [data-key^="src-"]').evaluateAll((chips) => chips.map((c) => c.dataset.key))).join(', ');
      }
      must(offered === stocked, `within ${range} it offers ${offered} and has ${stocked}`);
      said.push(`${range}: ${offered.replaceAll('src-', '')}`);
    }
    if (FIXTURE) must(new Set(said.map((s) => s.split(': ')[1])).size > 1, `nothing was ever hidden: ${said}`);
    return said.join('; ');
  });
  await page.locator('.filters-toggle').click();

  await check('the key to the statuses adds up, and has no line for one that no country has', async () => {
    const lines = await page.locator('.legend-row').evaluateAll((rows) => rows.map((r) => [r.dataset.status, Number(r.querySelector('.count').textContent)]));
    must(lines.length > 1 && lines.every(([, n]) => n > 0), `it says ${JSON.stringify(lines)}`);
    const sum = lines.reduce((n, [, m]) => n + m, 0);
    const all = Number.parseInt(await page.locator('#countries .pane-count').textContent(), 10);
    must(sum === all, `${sum} of ${all} countries`);
    return lines.map((l) => l.join(' ')).join(', ');
  });

  await check('statuses filter and sorts reorder the country list', async () => {
    await page.locator('.legend-row[data-status="tension"]').click();
    await has(page, 'status=tension');
    must((await page.locator('[aria-label="All countries"] .country-row').count()) < 200, 'nothing was filtered');
    await page.locator('.legend-row[data-status="tension"]').click();
    await page.locator('#countries .chip', { hasText: 'A to Z' }).click();
    const names = await page.locator('[aria-label="All countries"] .country-name').allTextContents();
    const wrong = names.findIndex((n, i) => i > 0 && names[i - 1].localeCompare(n) > 0);
    must(wrong < 0, `${names[wrong - 1]} comes before ${names[wrong]}`);
    await page.locator('#countries .chip', { hasText: /^Status$/ }).click();
  });

  for (const [typed, name] of [['ukra', 'Ukraine'], ['united sta', 'United States'], ['fran', 'France'], ['braz', 'Brazil']]) {
    await check(`${name} opens from search with status, leaders and sources`, async () => {
      await page.keyboard.press('/');
      await page.locator('#search-input').fill(typed);
      await page.locator('.search-result', { hasText: name }).first().waitFor();
      await page.keyboard.press('Enter');
      await page.locator('#country h2', { hasText: name }).waitFor();
      await page.locator('#country .status .reason').waitFor();
      must((await page.locator('#country .reason').first().innerText()).length > 20, 'the status gives no reason');
      must((await page.locator('#country .row .k', { hasText: /Head of/ }).count()) > 0, 'no leaders');
      must((await page.locator('#country .cite').count()) >= 2, 'facts without sources');
      // The government may have to be asked for first.
      await page.waitForFunction(() => !document.querySelector('#country .skeleton'), null, { timeout: 40_000 });
      return (await page.locator('.status-label').innerText()).trim();
    });
  }
  await page.waitForTimeout(1800);
  await shot('country');

  await check('a country whose answer gets lost is asked for again, and says so meanwhile', async () => {
    const open = async (typed, name) => {
      await page.keyboard.press('/');
      await page.locator('#search-input').fill(typed);
      await page.locator('.search-result', { hasText: name }).first().waitFor();
      await page.keyboard.press('Enter');
      await page.locator('#country h2', { hasText: name }).waitFor();
    };
    const reason = page.locator('#country .status .reason');
    let asked = 0;
    const lost = /\/api\/country\/KE/;
    // The first is never answered, as when the server goes away in the middle.
    await page.route(lost, (route) => (++asked === 1 ? undefined : route.continue()));
    await open('keny', 'Kenya');
    await page.locator('#country .empty', { hasText: 'Loading the news about Kenya' }).waitFor({ timeout: 2000 });
    await reason.waitFor({ timeout: 15_000 });
    must(asked === 2, `it was asked for ${asked} times`);
    await page.unroute(lost);
    const none = /\/api\/country\/PE/;
    await page.route(none, (route) => route.abort('internetdisconnected'));
    await open('peru', 'Peru');
    await page.locator('#country .empty', { hasText: 'could not be reached' }).waitFor({ timeout: 6000 });
    await page.unroute(none);
    await page.locator('#country .chip', { hasText: 'Try again' }).click();
    await reason.waitFor();
    // As it was found.
    await open('braz', 'Brazil');
    await reason.waitFor();
  });

  await check('a country can be watched, and the watchlist filters the feed', async () => {
    await page.locator('#country .star').click();
    must((await page.locator('#country .star').getAttribute('aria-pressed')) === 'true', 'the star did not fill');
    await page.locator('.watching .country-row', { hasText: 'Brazil' }).waitFor();
    await page.keyboard.press('Escape');
    await lacks(page, 'c=BR');
    must(await page.locator('#country').isHidden(), 'Escape did not close the country');
    await page.locator('#latest .chip', { hasText: 'Watching' }).click();
    await has(page, 'watching=1');
    await page.waitForFunction(() => [...document.querySelectorAll('#latest .story')].every((s) => s.textContent.includes('Brazil')));
    await page.locator('#latest .chip', { hasText: /^All$/ }).click();
  });

  await check('search answers each letter by itself, and Enter opens what is typed', async () => {
    const asked = [];
    const note = (r) => /\/api\/search/.test(r.url()) && asked.push(r.url());
    page.on('request', note);
    await page.keyboard.press('/');
    const box = page.locator('#search-input');
    // Let the list of places arrive once.
    await box.fill('duba');
    await page.locator('.search-result', { hasText: 'Dubai' }).waitFor();
    await box.fill('');
    // No waiting between the letters, nor before Enter.
    const seen = await box.evaluate((input) =>
      ['f', 'fr', 'fra', 'j', 'ja', 'jap'].map((typed) => {
        input.value = typed;
        input.dispatchEvent(new Event('input', { bubbles: true }));
        return document.querySelector('.search-result')?.textContent ?? 'nothing';
      }),
    );
    must(/^France/.test(seen[2]) && /^Japan/.test(seen[5]), `it said ${seen.join(', ')}`);
    await box.fill('');
    await box.pressSequentially('ukraine');
    await box.fill('kenya');
    await page.keyboard.press('Enter');
    await has(page, 'c=KE');
    await page.keyboard.press('Escape');
    await lacks(page, 'c=KE');
    page.off('request', note);
    must(!asked.length, `it asked the server for ${asked[0]}`);
  });

  await check('a city can be searched, and opens where it is', async () => {
    await page.keyboard.press('/');
    await page.locator('#search-input').fill('dubai');
    await page.locator('.search-result', { hasText: 'United Arab Emirates' }).first().waitFor();
    await page.keyboard.press('Enter');
    await has(page, 'c=AE');
    await has(page, 'at=25.');
    await page.locator('#country h2', { hasText: 'United Arab Emirates' }).waitFor();
    must(await page.locator('.search-result').first().isHidden(), 'the list stayed open');
    await page.waitForTimeout(1500);
    await shot('search-city');
    await page.keyboard.press('Escape');
    await lacks(page, 'c=AE');
  });

  await check('searching headlines filters the feed', async () => {
    await page.keyboard.press('/');
    await page.locator('#search-input').fill('election');
    await page.locator('.search-result', { hasText: 'Headlines containing' }).click();
    await has(page, 'q=election');
    await page.keyboard.press('c');
    await lacks(page, 'q=election');
  });

  // The samples are of the test's own making.
  if (FIXTURE) {
    await check('a country shows who is in its government, and where that is from', async () => {
      const go = async (iso2) => {
        await page.goto(`${BASE}/?c=${iso2}`);
        await page.locator('#country .members-from').waitFor();
      };
      await go('UA');
      const members = page.locator('#country .members li');
      must((await members.count()) === 6, `${await members.count()} at first`);
      must((await members.first().innerText()).replace(/\s+/g, ' ') === 'Sample Deputy Deputy Prime Minister', await members.first().innerText());
      await page.locator('#country .chip', { hasText: 'Show all 11' }).click();
      must((await members.count()) === 11, `${await members.count()} after asking for all`);
      must((await members.filter({ hasText: 'Minister of Defense' }).innerText()).startsWith('Sample Successor'), 'the new minister is not there');
      const from = await page.locator('#country .members-from').innerText();
      must(/World Leaders, as it was on .+\. One change since then is from Wikidata\./.test(from), from);
      must((await page.locator('#country .section:has(.members) .reason').count()) === 0, 'a recent list is called old');
      await go('FR');
      must((await page.locator('#country .section:has(.members) .reason').innerText()).includes('may have left since'), 'an old list is not called old');
      await go('JP');
      must((await page.locator('#country .members-from').innerText()).includes('still has the government before'), 'nothing says why the list is short');
      return from;
    });
  }

  await check('a country opens on its news, with its topics to choose from', async () => {
    await page.goto(`${BASE}/?c=BR`);
    await page.locator('#country .story').first().waitFor();
    const heads = await page.locator('#country .section:visible h3').allInnerTexts();
    must(/latest news/i.test(heads[0]), `it opens on "${heads[0]}"`);
    must(!(await page.locator('#country').innerText()).includes('No data No'), 'it says No data for a status');
    const count = async (name) => Number(/\d+/.exec(await page.locator('#country .topics .chip', { hasText: name }).innerText())[0]);
    const all = await count('All');
    const [first] = (await page.locator('#country .topics .chip').allInnerTexts()).slice(1);
    const name = first.replace(/\s*\d+$/, '');
    const some = await count(name);
    must(some > 0 && some <= all, `${some} of ${all} on ${name}`);
    await page.locator('#country .topics .chip', { hasText: name }).click();
    await page.locator('#country .section-head', { hasText: `${some} in 7 days` }).waitFor();
    must((await page.locator('#country .topics [aria-pressed="true"]').innerText()).startsWith(name), 'the topic is not marked');
    await page.locator('#country .topics .chip', { hasText: 'All' }).click();
    await page.locator('#country .section-head', { hasText: `${all} in 7 days` }).waitFor();
    await page.keyboard.press('Escape');
    return `${name} ${some} of ${all}`;
  });

  /** Chooses what the button under the globe goes round the world for. */
  const goRound = async (subject) => {
    await page.locator('.rounds-here').click();
    await page.locator('.rounds-menu button', { hasText: subject }).click();
  };

  await check('the globe goes round the countries with the most news, and those with good news', async () => {
    must(/^Most news/.test(await page.locator('.rounds-here').innerText()), 'it does not start on the news');
    await page.getByRole('button', { name: 'Next country' }).click();
    const busiest = new URL(page.url()).searchParams.get('c');
    const { countries } = await (await page.request.get(`${BASE}/api/countries?sort=news`)).json();
    const row = countries.find((c) => c.iso2 === busiest);
    must(row?.newsCount24h === countries[0].newsCount24h, `it went to ${busiest} first`);
    await goRound('Good news');
    await page.locator('#country .topics [aria-pressed="true"]', { hasText: 'Good news' }).waitFor();
    await page.locator('#country .story').first().waitFor();
    const good = countries.find((c) => c.iso2 === new URL(page.url()).searchParams.get('c'));
    must(good.topics.good > 0, 'it went where there is none');
    await shot('good-news');
    await page.reload();
    await page.locator('.rounds-here', { hasText: 'Good news' }).waitFor();
    await page.locator('#country .close').click();
    return `${row.name}, then ${good.name}`;
  });

  await check('the globe goes round every country in conflict, gravest first', async () => {
    const said = () => page.locator('.rounds-here').innerText();
    await goRound('Wars and conflicts');
    await page.keyboard.press('Escape');
    const total = Number(/\d+/.exec(await said())[0]);
    must(total > 1, `only ${total} to go round`);
    const next = page.getByRole('button', { name: 'Next country' });
    const been = [];
    for (let i = 0; i < total; i++) {
      await next.click();
      must((await said()).includes(`${i + 1} of ${total}`), `it says "${await said()}"`);
      been.push([new URL(page.url()).searchParams.get('c'), await page.locator('.rounds-here').getAttribute('data-status')]);
    }
    must(new Set(been.map(([c]) => c)).size === total, 'it went to one twice');
    const order = been.map(([, status]) => ['war', 'conflict', 'tension'].indexOf(status));
    must(order.every((r, i) => r >= Math.max(0, order[i - 1] ?? 0)), `out of order: ${order}`);
    await page.keyboard.press('n');
    await has(page, `c=${been[0][0]}`);
    await page.keyboard.press('p');
    await has(page, `c=${been.at(-1)[0]}`);
    // One visit, however many stops, so one step back leaves it.
    await page.goBack();
    await lacks(page, 'c=');
    return `${total} countries`;
  });

  await check('map layers switch and stay switched', async () => {
    await page.locator('#layers-toggle').click();
    await page.locator('#layers-menu input[value="night"]').uncheck();
    await page.reload();
    await page.locator('#latest .story-title').first().waitFor();
    await page.locator('#layers-toggle').click();
    must(!(await page.locator('#layers-menu input[value="night"]').isChecked()), 'the choice was forgotten');
    await page.keyboard.press('Escape');
  });

  if (FIXTURE) await check('storms and large fires are on the globe without the weather, and can be taken off it', async () => {
    // A link to the town where the sample burns, so that it is in the middle.
    await page.goto(`${BASE}/?c=AU&at=${encodeURIComponent('-35.0269,117.8837')}`);
    await page.locator('#country .city-name', { hasText: 'Albany' }).waitFor();
    await page.waitForFunction(() => document.querySelector('#fire-count').textContent === '2', null, { timeout: 30_000 });
    await page.waitForTimeout(2500);
    const box = await page.locator('#globe canvas').boundingBox();
    const pointed = page.locator('#hover-card', { hasText: /Large fire\s*At Albany, Australia\s*Seen .* ago/ });
    // The town is framed a little above the middle, clear of what lies over the map.
    const flame = [box.x + box.width / 2, box.y + box.height / 2 + 8];
    while (!(await pointed.isVisible())) {
      flame[1] -= 8;
      must(flame[1] > box.y + box.height / 4, 'there is no flame where the fire is');
      await page.mouse.move(...flame, { steps: 2 });
      await page.waitForTimeout(250);
    }
    await page.mouse.click(...flame);
    const card = page.locator('#event-card');
    await card.waitFor();
    const said = await card.innerText();
    must(/Large fire/.test(said) && /1,200 megawatts/.test(said) && /not what lit it/.test(said), `the fire says "${said}"`);
    must(/^https:\/\/firms\.modaps\.eosdis\.nasa\.gov\/map\//.test(await card.locator('a').getAttribute('href')), 'no link to NASA');
    await shot('fire');
    await page.keyboard.press('Escape');
    must(await card.isHidden(), 'Escape did not close it');
    must((await page.locator('#weather-toggle').getAttribute('aria-pressed')) !== 'true', 'the weather is on');
    must((await page.locator('.storm-name', { hasText: 'Sample' }).count()) === 1 && (await page.locator('#storm-count').textContent()) === '1', 'the storm is not there');
    const flip = async () => {
      await page.locator('#layers-toggle').click();
      for (const layer of ['storms', 'fires']) await page.locator(`#layers-menu input[value=${layer}]`).click();
      await shot('layers');
      await page.keyboard.press('Escape');
      if (await page.locator('#layers-menu').isVisible()) await page.locator('#layers-toggle').click();
      await page.mouse.move(flame[0] + 60, flame[1] + 60);
      await page.waitForTimeout(400);
      await page.mouse.move(...flame, { steps: 3 });
      await page.waitForTimeout(400);
    };
    const there = async () => [await page.locator('#hover-card', { hasText: 'Large fire' }).isVisible(), await page.locator('.storms').isVisible()].join();
    await flip();
    must((await there()) === 'false,false', `taken off, they are still there: ${await there()}`);
    // And they stay off for the next visit.
    must(await page.evaluate(() => /"fires":false/.test(localStorage['world-pulse:layers'])), 'it is not remembered');
    await flip();
    must((await there()) === 'true,true', `put back, they are not there: ${await there()}`);
  });

  if (FIXTURE) await check('the weather goes over the globe, storms by name, and says how far to trust it', async () => {
    await page.goto(`${BASE}/?c=PH`);
    await page.locator('#country .status .reason').waitFor();
    await page.keyboard.press('w');
    await page.locator('.weather-score').waitFor({ timeout: 60_000 });
    must((await page.locator('#weather-toggle').getAttribute('aria-pressed')) === 'true', 'the button does not show it is on');
    const score = Number(await page.locator('.weather-score strong').innerText());
    must(score > 20 && score < 90, `the score is ${score}`);
    await page.locator('.weather-score').click();
    const points = await page.locator('.weather-panel .pts').allInnerTexts();
    must(points.length === 4 && points.reduce((n, p) => n + parseInt(p, 10), 0) === Number(await page.locator('.weather-panel .score').innerText()), `the parts are ${points.join()}`);
    must(/NOAA rain/.test(await page.locator('.weather-panel').innerText()), 'it does not say where it comes from');
    must((await page.locator('.storm-name').count()) === 1, 'the storm is there twice');
    await shot('weather-score');
    await page.keyboard.press('Escape');
    must(await page.locator('.weather-panel').isHidden() && (await page.locator('#country').isVisible()), 'Escape did not close the score alone');
    // It is out at sea, east of the country.
    for (let i = 0; i < 4; i += 1) {
      await page.locator('#zoom-out').click();
      await page.waitForTimeout(300);
    }
    const storm = page.locator('.storm-name', { hasText: 'Sample' });
    await storm.click();
    const card = await page.locator('.storm-card').innerText();
    must(/Typhoon Sample/.test(card) && /162 km\/h/.test(card) && /west/.test(card), `the storm says "${card}"`);
    await shot('weather');
    return `${score} out of 100`;
  });

  if (FIXTURE) await check('the weather goes back in time and forward again', async () => {
    const age = page.locator('.weather-age');
    must(/^latest/.test(await age.innerText()), `it starts at "${await age.innerText()}"`);
    await page.locator('.weather-slider').focus();
    await page.keyboard.press('Home');
    await page.waitForFunction(() => /ago$/.test(document.querySelector('.weather-age').textContent) && !/latest/.test(document.querySelector('.weather-age').textContent));
    const first = await page.locator('.weather-when').innerText();
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction((was) => document.querySelector('.weather-when').textContent !== was, first);
    const track = await page.locator('.weather-slider').boundingBox();
    // Under the hand it shows one picture after another, and stays where it is let go.
    const at = (share) => [track.x + 8 + (track.width - 16) * share, track.y + track.height / 2];
    await page.evaluate(() => {
      window.shownTimes = new Set();
      new MutationObserver(() => window.shownTimes.add(document.querySelector('.weather-when').textContent)).observe(document.querySelector('.weather-when'), { childList: true, characterData: true, subtree: true });
    });
    await page.mouse.move(...at(0.05));
    await page.mouse.down();
    for (let i = 0; i <= 40; i += 1) {
      await page.mouse.move(...at(0.05 + 0.8 * (i / 40)));
      await page.waitForTimeout(40);
    }
    await page.mouse.up();
    const left = await page.locator('.weather-slider').inputValue();
    const during = await page.evaluate(() => window.shownTimes.size);
    must(during >= 3, `only ${during} times were shown on the way`);
    const jumps = await page.evaluate(async (was) => {
      const slider = document.querySelector('.weather-slider');
      const other = new Set();
      for (let i = 0; i < 40; i += 1) {
        if (slider.value !== was) other.add(slider.value);
        await new Promise((next) => setTimeout(next, 40));
      }
      return [...other];
    }, left);
    must(!jumps.length, `let go at ${left}, it went to ${jumps.join(', ')}`);
    // Pressed where it is and let go again, it must still move by itself after.
    await page.mouse.click(track.x + track.width / 2, track.y + track.height / 2);
    await page.mouse.click(track.x + track.width / 2, track.y + track.height / 2);
    const middle = Number(await page.locator('.weather-slider').inputValue());
    must(middle > 0 && middle < Number(await page.locator('.weather-slider').getAttribute('max')), `half way along is ${middle}`);
    await page.locator('.weather-play').click();
    await page.locator('.weather-play[aria-label="Pause"]').waitFor();
    await page.waitForFunction((was) => Number(document.querySelector('.weather-slider').value) > was, middle, { timeout: 15_000 });
    // Past the end, back to the start, and so to now.
    await page.waitForFunction(() => /^latest/.test(document.querySelector('.weather-age').textContent), null, { timeout: 60_000 });
    await page.locator('.weather-play[aria-label="Pause"]').click();
    if (await page.locator('.weather-latest').isVisible()) await page.locator('.weather-latest').click();
    await page.reload();
    await page.locator('.weather-score').waitFor({ timeout: 30_000 });
    await page.locator('#weather-toggle').click();
    must(await page.locator('.weather').isHidden() && (await page.locator('.storm-name').count()) === 1, 'it did not go away, or took the storm with it');
  });

  if (FIXTURE) await check('the weather goes on into the forecast, which is told apart from what was seen', async () => {
    // It comes last, once the day behind is filled.
    for (let tries = 0; ; tries += 1) {
      if ((await (await fetch(`${BASE}/api/weather`)).json()).ahead) break;
      must(tries < 90, 'there is no forecast');
      await page.waitForTimeout(1000);
    }
    await page.goto(`${BASE}/?c=PH`);
    await page.locator('#weather-toggle').click();
    await page.locator('.weather-score').waitFor({ timeout: 30_000 });
    const says = async () => (await page.locator('.weather-age').innerText()).trim();
    const until = (what) => page.waitForFunction((source) => new RegExp(source).test(document.querySelector('.weather-age').textContent) && !document.querySelector('.weather-score').hidden, what.source, { timeout: 30_000 });
    must(/^latest/.test(await says()), `it starts at "${await says()}"`);
    must((await page.locator('.weather-now').innerText()) === 'Now' && (await page.locator('.weather-latest').isHidden()), 'it is not marked where now is');
    const [now, line, thumb] = await page.evaluate(() => {
      const slider = document.querySelector('.weather-slider');
      const box = slider.getBoundingClientRect();
      return [document.querySelector('.weather-now').getBoundingClientRect().left, box.width, box.left + 6 + (box.width - 12) * (slider.value / slider.max)];
    });
    must(Math.abs(now - thumb) < 4, `the mark for now is at ${now} and the handle at ${thumb} of ${line}`);
    await page.locator('.weather-slider').focus();
    await page.keyboard.press('ArrowRight');
    await until(/^forecast, (for now|in 1 hour)/);
    await page.keyboard.press('End');
    await until(/^forecast, in (2½|3|3½) days/);
    // The words come at once, the picture once it is here.
    await page.locator('.storm-name').waitFor({ state: 'detached', timeout: 15_000 }).catch(() => must(false, 'the storm is still there days after its forecast ends'));
    // A day and a half on, where the forecast has the storm further west.
    await page.locator('.weather-slider').evaluate((slider) => {
      const now = Number(getComputedStyle(slider).getPropertyValue('--turn').replace('%', '')) / 100;
      slider.value = String(now * slider.max + 30 * 60);
      for (const type of ['input', 'change']) slider.dispatchEvent(new Event(type, { bubbles: true }));
    });
    // There is a picture every three hours, and the nearest is shown.
    await until(/^forecast, in (2[7-9]|3[0-3]) hours/);
    await page.locator('.weather-score').click();
    const panel = await page.locator('.weather-panel').innerText();
    must(/How past ones came true/.test(panel) && /forecasts made (a day|2 days) before/.test(panel) && /Global Forecast System/.test(panel) && !/Not a forecast/.test(panel), `its score says "${panel}"`);
    const points = await page.locator('.weather-panel .pts').allInnerTexts();
    must(points.reduce((n, p) => n + parseInt(p, 10), 0) === Number(await page.locator('.weather-panel .score').innerText()), `the parts are ${points.join()}`);
    await shot('forecast');
    await page.keyboard.press('Escape');
    for (let i = 0; i < 4; i += 1) {
      await page.locator('#zoom-out').click();
      await page.waitForTimeout(300);
    }
    await page.locator('.storm-name', { hasText: 'Sample' }).click();
    await page.waitForFunction(() => /Forecast to be here/.test(document.querySelector('.storm-card')?.textContent ?? ''), null, { timeout: 15_000 }).catch(() => {});
    const card = await page.locator('.storm-card').innerText();
    must(/Forecast to be here in (2[7-9]|3[0-3]) hours/.test(card) && !/km\/h/.test(card), `the storm says "${card}"`);
    await page.locator('.weather-latest').click();
    await until(/^latest/);
    await page.waitForFunction(() => /km\/h/.test(document.querySelector('.storm-card')?.textContent ?? ''), null, { timeout: 15_000 }).catch(() => must(false, 'the storm did not come back to now'));
    // From now it plays on, not back.
    await page.locator('.weather-play').click();
    await until(/^forecast/);
    await page.locator('.weather-play').click();
    await page.locator('#weather-toggle').click();
    // As the ones after this expect to find it.
    await page.goto(BASE);
    await page.locator('#latest .story-title').first().waitFor();
  });

  await check('the columns can be put away for a larger globe, and stay away', async () => {
    const wide = () => page.locator('#globe').evaluate((n) => n.getBoundingClientRect().width);
    const all = await page.evaluate(() => window.innerWidth);
    const before = await wide();
    await page.locator('#side-left').click();
    must(!(await page.locator('#countries').isVisible()), 'the countries are still there');
    must((await wide()) > before + 150, 'the globe did not grow');
    await page.keyboard.press('f');
    await page.keyboard.press('f');
    must((await page.locator('#countries').isVisible()) && (await page.locator('#latest').isVisible()), 'f twice did not bring both back');
    await page.locator('#whole-window').click();
    must((await wide()) === all, `the globe is ${await wide()} of ${all} wide`);
    must(await page.locator('#credits').isVisible(), 'the credits are gone');
    await page.waitForTimeout(700);
    must((await page.locator('#globe canvas').first().evaluate((n) => n.getBoundingClientRect().width)) === all, 'the globe is not drawn as wide as its frame');
    await shot('only-globe');
    await page.reload();
    await page.waitForSelector('#app[data-right="off"]');
    must((await wide()) === all, 'it was forgotten');
    // A country brings the right column back for as long as it is open.
    await page.locator('.rounds', { hasText: /\d+ countries/ }).waitFor();
    await page.keyboard.press('n');
    await page.waitForSelector('#country:not([hidden])');
    must(await page.locator('#country').isVisible(), 'the country does not show');
    await page.keyboard.press('Escape');
    await page.waitForFunction((w) => document.querySelector('#globe').getBoundingClientRect().width === w, all);
    await page.keyboard.press('f');
    must((await wide()) === before, 'the columns came back at another width');
  });

  await check('coming close brings finer borders, towns and a scale', async () => {
    must(await page.locator('.scale').isHidden(), 'there is a scale on the whole globe');
    const square = page.waitForResponse((r) => r.url().endsWith('/data/near/100_0.json'));
    const cities = page.waitForResponse((r) => r.url().endsWith('/data/near/cities.json'));
    await page.goto(`${BASE}/?c=SG`);
    for (const got of await Promise.all([square, cities])) must(got.ok(), `${got.url()} answered ${got.status()}`);
    const reading = async () => {
      const text = await page.locator('.scale').textContent();
      const [, length, unit, lat, lon] = /([\d.]+) (k?m)([\d.]+)° N\s+([\d.]+)° E/.exec(text) ?? [];
      must(length, `the scale reads "${text}"`);
      return { metres: length * (unit === 'km' ? 1000 : 1), lat: +lat, lon: +lon };
    };
    await page.locator('.scale').waitFor();
    await page.waitForTimeout(2500);
    const far = await reading();
    must(Math.abs(far.lat - 1.36) < 0.15 && Math.abs(far.lon - 103.82) < 0.15, `Singapore is at ${far.lat}, ${far.lon}`);
    for (let i = 0; i < 6; i++) {
      await page.locator('.map-tools button').first().click();
      await page.waitForTimeout(350);
    }
    await page.waitForTimeout(1500);
    const near = await reading();
    must(near.metres < far.metres / 5, `from ${far.metres} m only to ${near.metres} m`);
    return `${far.metres} m to ${near.metres} m`;
  });

  await check('a country can be searched for before the globe and the news are there, and opens once they are', async () => {
    const slow = [/\/assets\/with-globe[^/]*\.js/, /\/api\/(countries|feed)/, /\/data\/towns\.json/];
    let held = 0;
    let release;
    const released = new Promise((done) => (release = done));
    const hold = async (route) => {
      held++;
      await released;
      await route.continue();
    };
    for (const url of slow) await page.route(url, hold);
    await page.goto(BASE, { waitUntil: 'commit' });
    await page.locator('#search-input').fill('zimbabwe');
    const first = page.locator('.search-result').first();
    await first.waitFor({ timeout: 5000 });
    must(/^\s*Zimbabwe/.test(await first.innerText()), `the first found is "${await first.innerText()}"`);
    await page.locator('#search-input').press('Enter');
    await page.locator('.toast', { hasText: 'Opening Zimbabwe' }).waitFor();
    must(held >= 3, `only ${held} were held back`);
    release();
    await page.locator('#country h2', { hasText: 'Zimbabwe' }).waitFor();
    must(new URL(page.url()).searchParams.get('c') === 'ZW', page.url());
    must(!(await page.locator('.toast', { hasText: 'Opening' }).count()), 'it still says that it is opening');
    // A town is found as soon as the file of towns is here.
    await page.locator('#search-input').fill('london');
    await page.locator('.search-result', { hasText: /^\s*London/ }).first().waitFor();
    await page.locator('#search-input').fill('');
    for (const url of slow) await page.unroute(url, hold);
  });

  await check('weather asked for before the globe is there comes with it', async () => {
    const slow = /\/assets\/with-globe[^/]*\.js/;
    await page.route(slow, async (route) => {
      await new Promise((done) => setTimeout(done, 2500));
      await route.continue();
    });
    await page.goto(BASE);
    const cloud = page.locator('#weather-toggle');
    must((await cloud.getAttribute('aria-pressed')) === 'false', 'it was on already');
    await cloud.click();
    must((await page.locator('.weather').count()) === 0, 'the globe was ready before it was asked for');
    must((await cloud.getAttribute('aria-pressed')) === 'true', 'the button does not show it was pressed');
    await page.locator('.weather-score').waitFor({ timeout: 60_000 });
    await page.unroute(slow);
    await cloud.click();
    must(await page.locator('.weather').isHidden(), 'it did not go away');
  });

  await check('close to the ground streets have their names, and only there', async () => {
    const asked = [];
    const listen = (r) => /openfreemap/.test(r.url()) && asked.push(r.url());
    page.on('request', listen);
    const names = () => page.locator('#globe').evaluate((el) => Number(el.dataset.streets));
    await page.goto(BASE);
    await page.locator('#search-input').fill('london');
    await page.locator('.search-result', { hasText: /^\s*London/ }).first().click();
    await has(page, 'at=51.5');
    await page.locator('.scale').waitFor();
    await page.waitForTimeout(2500);
    // With the columns away the map is wider, and the city still in the middle of it.
    await page.keyboard.press('f');
    await page.waitForTimeout(1500);
    const before = await page.locator('.scale').textContent();
    must(!asked.length && !(await names()), `from high up ${asked.length} squares were asked for`);
    for (let i = 0; i < 8; i++) {
      await page.keyboard.press('+');
      await page.waitForTimeout(300);
    }
    await page.waitForFunction(() => Number(document.querySelector('#globe').dataset.streets) > 0, null, { timeout: 25_000 });
    // What was in the middle of the open part of the map still is.
    must(/51\.50\d+° N\s+0\.12\d+° W/.test(await page.locator('.scale').textContent()), `from ${before} to ${await page.locator('.scale').textContent()}`);
    await page.waitForTimeout(1200);
    const shown = await names();
    await shot('streets');
    must(asked.filter((url) => url.endsWith('/planet')).length === 1 && asked.every((url) => /\/planet(\/.+\/1[34]\/\d+\/\d+\.pbf)?$/.test(url)), asked.slice(0, 4).join());
    // The switch for names is theirs too, and what is hidden is not fetched.
    await page.locator('#layers-toggle').click();
    await page.locator('#layers-menu label', { hasText: 'street names' }).click();
    const count = asked.length;
    await page.locator('.brand').click();
    for (const key of ['ArrowRight', 'ArrowRight', 'ArrowRight']) {
      await page.keyboard.press(key);
      await page.waitForTimeout(300);
    }
    await page.waitForTimeout(800);
    must(asked.length === count, 'streets are fetched with names switched off');
    await page.locator('#layers-toggle').click();
    await page.locator('#layers-menu label', { hasText: 'street names' }).click();
    await page.locator('#layers-toggle').click();
    await page.waitForFunction(() => Number(document.querySelector('#globe').dataset.streets) > 0, null, { timeout: 25_000 });
    page.off('request', listen);
    await page.keyboard.press('f');
    return `${shown} names from ${count - 1} squares`;
  });

  if (FIXTURE) await check('a city in the news has its dot where it stands, and a page of its own news', async () => {
    const { places } = await (await page.request.get(`${BASE}/api/cities`)).json();
    const city = places.find((p) => p.name === 'Kharkiv');
    must(city && Math.abs(city.lat - 49.99) < 0.05 && Math.abs(city.lon - 36.23) < 0.05, `Kharkiv is at ${city?.lat}, ${city?.lon}`);
    const at = `at=${encodeURIComponent(`${city.lat},${city.lon}`)}`;
    const scale = () => page.locator('.scale').textContent();
    // A link to it goes there.
    await page.goto(`${BASE}/?c=UA&${at}`);
    await page.locator('#country .city-name', { hasText: 'Kharkiv' }).waitFor();
    must((await page.locator('#country .story').count()) === 1 && /Kharkiv/.test(await page.locator('#country .story-title').innerText()), 'the page has other news too');
    await page.waitForTimeout(2500);
    must(/49\.98° N\s+36\.25° E/.test(await scale()), `the map shows ${await scale()}`);
    const box = await page.locator('#globe canvas').boundingBox();
    const middle = [box.x + box.width / 2, box.y + box.height / 2];
    await page.mouse.move(...middle, { steps: 3 });
    await page.locator('#hover-card', { hasText: /Kharkiv\s*Ukraine, 1 story in 7 days/ }).waitFor();
    await shot('city');
    // Neither the ground round it nor the dot moves a reader who is already there.
    const view = await scale();
    await page.mouse.click(middle[0] - 140, middle[1] + 60);
    await lacks(page, 'at=');
    await has(page, 'c=UA');
    await page.mouse.click(...middle);
    await has(page, at);
    await page.locator('#country .close').click();
    await lacks(page, 'c=');
    await page.waitForTimeout(900);
    must((await scale()) === view, `the view went from ${view} to ${await scale()}`);
    // From a headline to its city, and out again to the whole country.
    await page.goto(BASE);
    await page.locator('#latest .place-city', { hasText: 'Kharkiv' }).first().click();
    await has(page, at);
    await page.locator('#country .city-back').click();
    await lacks(page, 'at=');
    await page.locator('#country .eyebrow', { hasText: 'Latest news' }).waitFor();
    return `${places.length} cities`;
  });

  if (FIXTURE) await check("a small island's page shows its own paper, and which language that is in", async () => {
    await page.goto(`${BASE}/?c=MF`);
    const story = page.locator('#country .story', { hasText: 'Grand-Case school' });
    await story.waitFor({ timeout: 20_000 });
    must(/from French/.test(await story.locator('.story-translated').getAttribute('title')), 'it does not say it was in French');
    await story.locator('.evidence-toggle').click();
    const original = story.locator('.original-title');
    must((await original.getAttribute('dir')) === 'ltr' && (await original.getAttribute('lang')) === 'fr', 'the original is not marked as French');
    must(/in French/.test(await story.locator('.citation').first().innerText()), 'the outlet is not marked as French');
    await shot('island');
  });

  if (FIXTURE) await check('a place with no news this week shows the last there was, with its date', async () => {
    const report = { title: 'Nauru opens its new port after years of work', hosts: ['www.aljazeera.com'], ago: 20 * 1440 };
    await fetch(`${FIXTURE}/inject`, { method: 'POST', body: JSON.stringify(report) });
    for (let i = 0; i < 60 && !(await (await fetch(`${BASE}/api/country/NR`)).json()).earlier.length; i++) await page.waitForTimeout(500);
    await page.goto(`${BASE}/?c=NR`);
    const earlier = page.locator('#country .earlier');
    await earlier.waitFor({ timeout: 10_000 });
    must(/before this week/i.test(await earlier.innerText()) && /Nauru opens its new port/.test(await earlier.innerText()), 'the older report is not listed');
    const year = String(new Date(Date.now() - 20 * 86_400_000).getFullYear());
    must((await earlier.locator('time').first().innerText()).includes(year), 'it is not dated in full');
    must(/No story in the last 7 days/.test(await page.locator('#country').innerText()), 'the page does not say there is no news');
    await shot('earlier');
  });

  await check('a shared link restores the same view', async () => {
    await page.goto(`${BASE}/?c=JP&cat=economy&since=168`);
    await page.locator('#country h2', { hasText: 'Japan' }).waitFor();
    must((await page.locator('#latest .chip[data-cat="economy"]').getAttribute('aria-pressed')) === 'true', 'category lost');
    must((await page.locator('.applied-tag', { hasText: '7 days' }).count()) === 1, 'time range lost');
  });

  await check('a country, a city and a filtered feed can each be passed on', async () => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    const copied = async (button) => {
      await button.click();
      await page.locator('.toast', { hasText: 'Link copied' }).waitFor();
      return page.evaluate(() => navigator.clipboard.readText());
    };
    await page.goto(`${BASE}/?c=JP&cat=economy&watching=1`);
    await page.locator('#country h2', { hasText: 'Japan' }).waitFor();
    const country = await copied(page.locator('#country .share'));
    must(country === `${new URL(BASE).origin}/?c=JP`, `it copied ${country}`);
    await shot('shared');
    await page.keyboard.press('Escape');
    const feed = await copied(page.locator('#latest .share'));
    must(feed === `${new URL(BASE).origin}/?cat=economy`, `it copied ${feed}`);
    await page.goto(`${BASE}/?c=JP&at=35.6895,139.6917`);
    await page.locator('#country h2').first().waitFor();
    const city = new URL(await copied(page.locator('#country .share')));
    must(city.searchParams.get('at') === '35.6895,139.6917', `it copied ${city}`);
  });

  await check('an old link to a source that is gone still opens on the news', async () => {
    await page.goto(`${BASE}/?src=reddit`);
    await page.waitForFunction(() => document.querySelectorAll('.pane-latest .story').length > 5, null, { timeout: 20_000 });
    must((await page.locator('.applied-tag').count()) === 0, 'it filters by a source that no longer exists');
  });

  await check('a source that was chosen stays on offer when it has nothing', async () => {
    await page.goto(`${BASE}/?src=tv&since=1`);
    await page.locator('.applied-tag', { hasText: 'TV' }).waitFor();
    await page.waitForFunction(() => /\d/.test(document.querySelector('.pane-latest .pane-count').textContent), null, { timeout: 20_000 });
    await page.locator('.filters-toggle').click();
    must((await page.locator('.filters [data-key="src-tv"]').getAttribute('aria-pressed')) === 'true', 'it cannot be turned off where it was turned on');
  });

  await check('nothing scrolls sideways', async () => {
    for (const width of [1280, 1100, 920]) {
      await page.setViewportSize({ width, height: 800 });
      const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      must(over <= 0, `${over}px over at ${width}px`);
    }
  });
  await context.close();
}

// ---------------------------------------------------------------------------
// On a phone
// ---------------------------------------------------------------------------

async function onPhone(browser) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, reducedMotion: 'reduce' });
  if (FIXTURE) await servePhotos(context);
  await serveStreets(context);
  const device = await withPushService(context);
  const page = await context.newPage();
  const { check, shot } = reader('phone', page);
  const top = async () => (await page.locator('#sheet-head').boundingBox()).y;

  await check('the globe and the news share the first screen', async () => {
    await page.goto(BASE);
    await page.locator('#latest .story-title').nth(1).waitFor();
    const globe = await page.locator('#globe canvas').boundingBox();
    must(globe.height > 200, `globe is ${globe.height}px tall`);
    must((await page.locator('#latest .story-title').first().boundingBox()).y < 700, 'the first headline is off screen');
  });

  /**
   * Where the globe is in the picture, up and down its middle: nothing but the
   * odd star above it, and between it and what is over the bottom of the view.
   */
  const globeAbove = async (cover) => {
    const canvas = await page.locator('#globe canvas').boundingBox();
    const free = (await page.locator(cover).boundingBox()).y - canvas.y;
    const clip = { x: canvas.x + canvas.width / 2 - 20, y: canvas.y, width: 40, height: Math.floor(free) - 1 };
    const sheet = await context.newPage();
    const rows = await sheet.evaluate(async (png) => {
      const image = new Image();
      image.src = `data:image/png;base64,${png}`;
      await image.decode();
      const { width: w, height: h } = image;
      const paper = Object.assign(document.createElement('canvas'), { width: w, height: h }).getContext('2d');
      paper.drawImage(image, 0, 0);
      const { data } = paper.getImageData(0, 0, w, h);
      // The middle value across, which no star or name's edge can change.
      return Array.from({ length: h }, (_, y) => Array.from({ length: w }, (_, x) => Math.max(...data.slice((y * w + x) * 4, (y * w + x) * 4 + 3))).sort((a, b) => a - b)[w >> 1]);
    }, (await page.screenshot({ clip, scale: 'css' })).toString('base64'));
    await sheet.close();
    const lit = (value) => value > 45;
    const first = rows.findIndex(lit);
    const last = rows.findLastIndex(lit);
    return { above: first, below: rows.length - 1 - last, tall: last - first + 1, free };
  };

  await check('the whole globe is above the bar', async () => {
    let seen = null;
    for (let left = 12; left; left--) {
      seen = await globeAbove('.rounds');
      if (seen.above >= 2 && seen.below >= 2 && seen.tall > seen.free * 0.8) break;
      await page.waitForTimeout(700);
    }
    const said = `${seen.tall}px of ${Math.round(seen.free)}, ${seen.above} above and ${seen.below} below`;
    must(seen.above >= 2 && seen.below >= 2 && seen.tall > seen.free * 0.8, said);
    must(Math.abs(seen.above - seen.below) <= 8, `not in the middle: ${said}`);
    // Before there is news the bar is not to be seen, but the globe already knows of it.
    const [now, early] = await page.locator('.rounds').evaluate(async (bar) => {
      const look = () => ({ seen: getComputedStyle(bar).visibility, top: bar.getBoundingClientRect().top });
      const now = look();
      bar.setAttribute('data-empty', '');
      // Less motion is a transition of next to nothing, which is still not at once.
      for (let i = 0; i < 2; i++) await new Promise(requestAnimationFrame);
      const early = look();
      bar.removeAttribute('data-empty');
      return [now, early];
    });
    must(early.seen === 'hidden' && early.top === now.top, `its place is not kept until there is news: ${JSON.stringify([now, early])}`);
    await shot('whole');
    return said;
  });

  if (FIXTURE) await check('a headline on the map keeps clear of the bar below it', async () => {
    // Low on the globe, where the first choice of place is under the bar.
    await fetch(`${FIXTURE}/inject`, { method: 'POST', body: JSON.stringify({ title: 'Landslide in Nigeria buries dozens of houses', hosts: ['feeds.bbci.co.uk'] }) });
    const card = page.locator('.arrival-card', { hasText: 'Nigeria' });
    await card.waitFor({ state: 'attached', timeout: 40_000 });
    const shown = await card.evaluate((n) => {
      const a = n.getBoundingClientRect();
      const b = document.querySelector('.rounds').getBoundingClientRect();
      const under = a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
      return { visible: getComputedStyle(n).visibility === 'visible', under };
    });
    must(!(shown.visible && shown.under), 'it is under the bar');
    await shot('headline');
    return shown.visible ? 'shown beside it' : 'only the ring, for want of room';
  });

  await check('tabs switch between news and countries', async () => {
    await page.locator('[role=tab][data-tab=countries]').tap();
    await page.locator('#countries .country-row').first().waitFor();
    must(await page.locator('#latest').isHidden(), 'both panels are showing');
    await shot('countries');
  });

  await check('the sheet follows a drag and settles', async () => {
    const before = await top();
    const grip = await page.locator('.sheet-grip').boundingBox();
    await page.mouse.move(195, grip.y + 1);
    await page.mouse.down();
    await page.mouse.move(195, 200, { steps: 6 });
    await page.mouse.up();
    await page.waitForFunction(() => document.querySelector('#app').dataset.sheet === 'full');
    await page.waitForTimeout(400);
    const after = await top();
    must(after < before - 150, `moved from ${before} to ${after}`);
    await page.locator('.sheet-grip').click();
    await page.waitForFunction(() => document.querySelector('#app').dataset.sheet === 'half');
  });

  await check('a country takes over the sheet and gives it back', async () => {
    await page.locator('#countries .country-open').first().tap();
    await page.locator('#country .status .reason').waitFor();
    await shot('country');
    const box = await page.locator('#country').boundingBox();
    must(Math.round(box.width) === 390, `panel is ${box.width}px wide`);
    await page.locator('#country .close').tap();
    must(await page.locator('#country').isHidden(), 'it did not close');
  });

  await check("sharing opens the phone's own way of doing it, and leaves the sheet where it is", async () => {
    await page.evaluate(() => {
      window.passedOn = [];
      navigator.share = async (what) => void window.passedOn.push(what);
    });
    const last = async () => (await page.waitForFunction(() => window.passedOn.pop())).jsonValue();
    await page.locator('#sheet-share .share').tap();
    must((await last()).url === `${new URL(BASE).origin}/`, 'the page itself was not shared');
    must((await page.locator('#app').getAttribute('data-sheet')) === 'half', 'the sheet moved');
    await page.locator('#countries .country-open').first().tap();
    const name = await page.locator('#country h2').first().innerText();
    await page.locator('#country .share').tap();
    const { title, url } = await last();
    must(title === `${name} — World Pulse` && /\/\?c=[A-Z]{2}$/.test(url), `${title} ${url}`);
    must(await page.locator('#sheet-share').isHidden(), 'there are two ways to share on one screen');
    await page.locator('#country .close').tap();
  });

  await check('a thumb can go from one conflict to the next', async () => {
    await page.locator('.rounds-here').tap();
    await page.locator('.rounds-menu button', { hasText: 'Wars and conflicts' }).tap();
    await page.getByRole('button', { name: 'Next country' }).tap();
    await page.locator('#country .status .reason').waitFor();
    const [bar, sheet] = [await page.locator('.rounds').boundingBox(), await page.locator('#sheet-head').boundingBox()];
    must(bar.height >= 44, `${bar.height}px tall`);
    must(!sheet || bar.y + bar.height <= sheet.y, 'the sheet covers it');
    await page.locator('#country .close').tap();
  });

  if (FIXTURE) await check('alerts can be turned on, arrive while it is closed, open the country, and stop', async () => {
    await page.goto(`${BASE}/?c=PE`);
    // Beside two other browsers, all drawing a globe without a graphics chip,
    // the page can be busy with that for longer than the usual limit.
    await page.locator('#country .star').waitFor({ timeout: 60_000 });
    await page.locator('#country .star').click();
    await page.locator('.toast', { hasText: 'Watching Peru' }).locator('.toast-action').click();
    const sent = async () => (await (await fetch(`${FIXTURE}/pushes`)).json()).filter((x) => x.to === device.endpoint);
    await page.waitForFunction(() => document.querySelector('.alerts-toggle')?.textContent === 'Alerts on');
    must((await sent()).length === 1, 'the server did not greet the phone');

    // The browser's half: a message from the push service, shown and tapped.
    const cdp = await context.newCDPSession(page);
    const registered = new Promise((resolve) => cdp.on('ServiceWorker.workerRegistrationUpdated', (e) => e.registrations[0] && resolve(e.registrations[0].registrationId)));
    await cdp.send('ServiceWorker.enable');
    await cdp.send('ServiceWorker.deliverPushMessage', {
      origin: BASE, registrationId: await registered,
      data: JSON.stringify({ title: 'Kenya', body: 'Floods in Kenya\nBBC News and 2 more outlets', url: '/?c=KE', tag: 'x', at: new Date().toISOString() }),
    });
    const [worker] = context.serviceWorkers();
    const shown = await worker.evaluate(async () => {
      for (let i = 0; i < 40; i += 1) {
        const [n] = await self.registration.getNotifications();
        if (n) return `${n.title}: ${n.body}`;
        await new Promise((r) => setTimeout(r, 100));
      }
      return null;
    });
    must(shown?.startsWith('Kenya: Floods'), `the notification says "${shown}"`);
    await worker.evaluate(async () => {
      const [notification] = await self.registration.getNotifications();
      self.dispatchEvent(Object.assign(new Event('notificationclick'), { notification, waitUntil: (p) => p.catch(() => {}) }));
    });
    await has(page, 'c=KE');

    await page.locator('#country .close').click();
    await page.locator('[role=tab]', { hasText: 'Countries' }).click();
    await page.locator('.alerts-toggle').click();
    await page.waitForFunction(() => document.querySelector('.alerts-toggle').textContent === 'Alert me');
    let left = 1;
    for (let i = 0; i < 20 && left; i += 1) {
      left = (await (await fetch(`${BASE}/api/health`)).json()).alerts.devices;
      await page.waitForTimeout(100);
    }
    must(left === 0, 'the server still has the phone');
    await shot('alerts');
  });
  if (FIXTURE) await check('asking for the weather makes room for it', async () => {
    const before = await top();
    await page.locator('#weather-toggle').tap();
    await page.locator('.weather-score').waitFor({ timeout: 60_000 });
    await page.waitForTimeout(500);
    must((await top()) > before + 200, 'the news is still in the way');
    const [bar, rounds, globe] = [await page.locator('.weather').boundingBox(), await page.locator('.rounds').boundingBox(), await page.locator('#globe').boundingBox()];
    must(bar.y + bar.height <= rounds.y && bar.y > globe.y + globe.height / 2, `the bar is at ${JSON.stringify(bar)}`);
    // The words of each hour are all there, or not at all.
    const cut = await page.locator('.weather-marks > span').evaluateAll((marks) => marks.filter((mark) => mark.firstElementChild).filter((mark) => {
      const [room, words] = [mark.getBoundingClientRect(), mark.firstElementChild.getBoundingClientRect()];
      return words.top < room.bottom - 1 && words.right > room.right + 0.5;
    }).map((mark) => mark.textContent));
    must(!cut.length, `cut off: ${cut}`);
    // The globe moves up for it, and is all there.
    await page.waitForTimeout(1200);
    const seen = await globeAbove('.weather');
    must(seen.above >= 2 && seen.below >= 2 && seen.tall > seen.free * 0.8, `${seen.tall}px of the globe in ${Math.round(seen.free)}, ${seen.above} above and ${seen.below} below`);
    await shot('weather');
    await page.locator('.sheet-grip').tap();
    await page.waitForFunction(() => document.querySelector('#app').dataset.sheet === 'half');
    await page.waitForTimeout(400);
    const small = await page.locator('.weather').boundingBox();
    must(small.height < 100 && (await page.locator('.rounds').isHidden()), `with the news up the bar takes ${small.height}px`);
    await shot('weather-small');
    await page.locator('#weather-toggle').tap();
    must(await page.locator('.rounds').isVisible(), 'the bar below did not come back');
  });

  await check('everything is large enough to tap', async () => {
    await page.locator('[role=tab][data-tab=latest]').tap();
    const small = await page.evaluate(() => {
      // Notifications come and go, so one is put up for the measurement.
      const toast = document.createElement('div');
      toast.className = 'toast';
      toast.innerHTML = '<span class="toast-text">Sample</span><button class="toast-action">Show</button><button class="toast-x">×</button>';
      document.querySelector('.toasts').append(toast);
      const found = [...document.querySelectorAll('button, .weather-slider, #latest a.story-title, .chip:not(.chip-static)')]
        .map((n) => ({ n, r: n.getBoundingClientRect() }))
        .filter(({ n, r }) => r.width && r.top < innerHeight && r.height < (n.matches('.story-title') ? 20 : 32))
        .map(({ n, r }) => `${n.className} ${Math.round(r.height)}px`);
      toast.remove();
      return found;
    });
    must(!small.length, [...new Set(small)].slice(0, 4).join(', '));
  });

  await check('nothing scrolls sideways', async () => {
    const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    must(over <= 0, `${over}px`);
  });

  await check('reduced motion is respected', async () => {
    const speed = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--t-base').trim());
    must(speed === '1ms', `transitions take ${speed}`);
  });

  // A phone ends a page that takes too much memory without telling it. What it leaves behind is a visit that never said it was leaving.
  const end = (tab) =>
    tab.evaluate(() => {
      const cut = () => sessionStorage.setItem('world-pulse:drawing', '1');
      window.addEventListener('pagehide', cut);
      document.addEventListener('visibilitychange', cut);
      window.location.reload();
    });
  await check('tapping a country on the globe opens it, and reloading is not taken for a crash', async () => {
    await page.goto(`${BASE}/?c=DZ`);
    await page.locator('#country h2', { hasText: 'Algeria' }).waitFor();
    await page.waitForTimeout(2500);
    await page.goto(`${BASE}/`);
    await page.locator('#latest .story-title').first().waitFor();
    await page.reload();
    await page.locator('#globe canvas').waitFor();
    must(!(await page.locator('.globe-off').count()) && !(await page.evaluate(() => localStorage.getItem('world-pulse:less'))), 'a reload counted as one');
    const box = await page.locator('#globe canvas').boundingBox();
    const free = (await page.locator('.rounds').boundingBox()).y - box.y;
    // The Sahara, a little left of the middle of what is above the bar, once the shapes have arrived.
    for (let tries = 0; ; tries++) {
      await page.waitForTimeout(1500);
      await page.touchscreen.tap(box.x + box.width / 2 - 30, box.y + free / 2 - 6);
      if (await has(page, 'c=').then(() => true, () => false)) break;
      must(tries < 2, 'no country opened');
    }
    const opened = new URL(page.url()).searchParams.get('c');
    must(opened === 'DZ', `it opened ${opened}, not Algeria`);
    return opened;
  });

  await check('a phone that closed the page gets a lighter globe', async () => {
    await page.goto(BASE);
    const full = await page.locator('#globe canvas').evaluate((c) => c.width);
    await end(page);
    await page.locator('.toast', { hasText: 'drawn more simply' }).waitFor();
    const lighter = await page.locator('#globe canvas').evaluate((c) => c.width);
    must(lighter <= full, `${lighter} pixels across, ${full} before`);
  });

  await check('closed again, it gets the news without one, and can ask for it back', async () => {
    let engine = 0;
    const count = (req) => /cesium-/.test(req.url()) && engine++;
    page.on('request', count);
    await end(page);
    await page.locator('.globe-off', { hasText: 'closed the page twice' }).waitFor();
    await page.locator('#latest .story-title').nth(1).waitFor();
    page.off('request', count);
    must(!engine, 'the engine was fetched for nothing');
    must(!(await page.locator('.map-tools').isVisible()), 'the buttons of the globe are still there');
    await shot('no-globe');
    await page.locator('#latest .story-title').first().tap();
    await page.goto(BASE);
    await page.locator('.globe-again').tap();
    await page.locator('#globe canvas').waitFor();
    must(!(await page.locator('.globe-off').count()), 'the message stayed');
  });

  await check('a device that takes the picture away says so', async () => {
    await page.waitForTimeout(1000);
    await page.locator('#globe canvas').evaluate((c) => c.getContext('webgl2').getExtension('WEBGL_lose_context').loseContext());
    await page.locator('.globe-off', { hasText: 'The globe has stopped' }).waitFor();
    must(await page.locator('#latest .story-title').first().isVisible(), 'the news went with it');
  });

  await check('a browser without 3D still has the news', async () => {
    const plain = await context.newPage();
    await plain.addInitScript(() => {
      const real = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (kind, options) {
        return /webgl/.test(kind) ? null : real.call(this, kind, options);
      };
    });
    await plain.goto(BASE);
    await plain.locator('.globe-off', { hasText: 'cannot draw the globe' }).waitFor();
    await plain.locator('#latest .story-title').nth(1).waitFor();
    await plain.locator('[role=tab][data-tab=countries]').tap();
    await plain.locator('#countries .country-row, #countries li').first().waitFor();
    await plain.close();
  });
  await context.close();
}

// ---------------------------------------------------------------------------
// Left open while news arrives
// ---------------------------------------------------------------------------

async function leftOpen(browser) {
  const context = await browser.newContext({ viewport: { width: 1000, height: 640 } });
  await servePhotos(context);
  await serveStreets(context);
  // As if the reader had been here before, an hour ago.
  await context.addInitScript(() => localStorage.setItem('world-pulse:last-here', JSON.stringify(Date.now() - 3_600_000)));
  const page = await context.newPage();
  const { check, shot } = reader('live', page);
  const publish = (path, body) => fetch(`${FIXTURE}${path}`, { method: 'POST', body: JSON.stringify(body) });

  await check('the feed marks where the reader left off', async () => {
    await page.goto(BASE);
    await page.locator('.last-here').waitFor();
    return (await page.locator('.last-here').innerText()).replace(/\s+/g, ' ');
  });
  await page.locator('#live[data-state="live"]').waitFor();
  await page.waitForTimeout(3000);

  await check('a new story lands in the feed and on the globe without a reload', async () => {
    const before = await page.evaluate(() => performance.timeOrigin);
    const started = Date.now();
    await publish('/inject', { title: 'Lighthouse in Portugal reopens to visitors', hosts: ['feeds.bbci.co.uk'], summary: 'The tower in Portugal had been shut for years.' });
    const story = page.locator('#latest .story', { hasText: 'Lighthouse in Portugal' });
    await story.waitFor({ timeout: 30_000 });
    const took = Date.now() - started;
    must((await story.locator('.tag-new').count()) === 1, 'it is not marked new');
    // At least the ring: another story may be having its turn.
    await page.locator('.arrival', { hasText: 'Lighthouse' }).waitFor({ state: 'attached', timeout: 5000 });
    await page.waitForTimeout(1200);
    await shot('arrival');
    must((await page.evaluate(() => performance.timeOrigin)) === before, 'the page reloaded');
    return `${(took / 1000).toFixed(1)} s after it was published`;
  });

  await check('a translated story says so, and shows what the outlet wrote', async () => {
    const arabic = 'إعادة فتح ميناء بيرا في موزمبيق بعد الإعصار';
    await publish('/inject', { title: arabic, hosts: ['asharq.com'], summary: 'عادت السفن إلى الميناء.' });
    const story = page.locator('#latest .story', { hasText: 'Beira port reopens' });
    await story.waitFor({ timeout: 30_000 });
    must((await story.locator('.story-translated').innerText()) === 'Translated', 'it is not marked as a translation');
    await story.locator('.evidence-toggle').click();
    const original = story.locator('.original-title');
    must((await original.innerText()).startsWith(arabic), 'the original headline is not shown');
    must((await original.getAttribute('dir')) === 'rtl' && (await original.getAttribute('lang')) === 'ar', 'it is not marked as Arabic');
    must(/in Arabic/.test(await story.locator('.citation').first().innerText()), 'the outlet is not marked as Arabic');
    await story.scrollIntoViewIfNeeded();
    await shot('translated');
    await story.locator('.evidence-toggle').click();
  });

  await check('small stories take turns over the map, whatever they are about', async () => {
    await page.locator('.arrival').first().waitFor({ state: 'detached', timeout: 20_000 });
    await publish('/inject', { title: 'Flash floods in Oman force thousands to flee their homes', hosts: ['feeds.bbci.co.uk'] });
    await publish('/inject', { title: 'Choir of 400 children sings in Chad cathedral', hosts: ['feeds.bbci.co.uk'] });
    await publish('/inject', { title: 'Night train returns to Zambia after ten years', hosts: ['www.theguardian.com'] });
    await publish('/inject', { title: 'Beekeepers of Angola count a record harvest', hosts: ['www.aljazeera.com'] });
    await publish('/inject', { title: 'Museum of radio opens in Tunisia', hosts: ['www.france24.com'] });
    // Each outlet is asked at its own time, so these come in one after another.
    const [said, rest] = await page.evaluate(async () => {
      const seen = [];
      const rest = new Set();
      const end = performance.now() + 30_000;
      while (performance.now() < end) {
        const out = [...document.querySelectorAll('.arrival:not(.is-leaving) .arrival-card')].filter((n) => getComputedStyle(n).visibility === 'visible').map((n) => n.querySelector('.arrival-title').textContent);
        if (out.length) seen.push({ at: performance.now(), out });
        for (const n of document.querySelectorAll('.arrival')) {
          rest.add(`${n.querySelector('.arrival-title').textContent.slice(0, 14)}: ${n.style.visibility}${n.hasAttribute('data-ring-only') ? ', ring' : ''} ${n.style.transform}`);
        }
        if (seen.length && performance.now() - seen[0].at > 9000) break;
        await new Promise((r) => setTimeout(r, 100));
      }
      return [seen, [...rest]];
    });
    must(said.length, `no headline came up, only ${rest.join(' | ') || 'nothing'}`);
    must(said.every((s) => s.out.length === 1), 'two at once');
    const first = said.filter((s) => s.out[0] === said[0].out[0]);
    const ms = first.at(-1).at - first[0].at;
    must(ms > 5000, `the first was gone after ${(ms / 1000).toFixed(1)} s`);
    return `the first stood for ${(ms / 1000).toFixed(1)} s`;
  });

  await check('a headline has room on the narrowest phone, in the middle of the map too', async () => {
    await page.setViewportSize({ width: 360, height: 740 });
    try {
      await page.waitForFunction(() => !document.querySelector('.arrival'), null, { timeout: 20_000 });
      // Nowhere near the last ones, so the globe turns until it is in the middle.
      await publish('/inject', { title: 'Kite festival fills the sky over Japan for a week', hosts: ['feeds.bbci.co.uk'] });
      const card = page.locator('.arrival-card', { hasText: 'Kite festival' });
      await card.waitFor({ state: 'visible', timeout: 40_000 });
      await page.waitForTimeout(1500);
      // Asked before the picture, which can take longer than a headline stands.
      const [there, box, map] = [await card.isVisible(), await card.boundingBox(), await page.locator('#globe').boundingBox()];
      await shot('narrow-headline');
      must(there && box, 'it went away again');
      must(box.x >= 0 && box.x + box.width <= 360 && box.y >= map.y && box.y + box.height <= map.y + map.height, 'it runs off the map');
    } finally {
      await page.setViewportSize({ width: 1000, height: 640 });
    }
  });

  await check('a reader close above a city sees its news arrive, and none from elsewhere', async () => {
    const { places } = await (await page.request.get(`${BASE}/api/cities`)).json();
    const city = places.find((p) => p.name === 'Kharkiv');
    const near = await browser.newContext({ viewport: { width: 1000, height: 640 }, reducedMotion: 'reduce' });
    try {
      await servePhotos(near);
      await serveStreets(near);
      const above = await near.newPage();
      await above.goto(`${BASE}/?c=UA&at=${city.lat},${city.lon}`);
      await above.locator('#live[data-state="live"]').waitFor();
      await above.waitForTimeout(3000);
      // Every headline that is painted, if only for a frame.
      await above.evaluate(() => {
        window.painted = new Set();
        const look = () => {
          for (const n of document.querySelectorAll('.arrival-card')) if (getComputedStyle(n).visibility === 'visible') window.painted.add(n.querySelector('.arrival-title').textContent);
          requestAnimationFrame(look);
        };
        look();
      });
      await publish('/inject', { title: 'Lantern parade lights up the old town of Hoi An in Vietnam', hosts: ['feeds.bbci.co.uk'] });
      await above.locator('.arrival', { hasText: 'Lantern parade' }).waitFor({ state: 'attached', timeout: 40_000 });
      await publish('/inject', { title: 'Ballet returns to the stage in Kharkiv, Ukraine', hosts: ['www.theguardian.com'] });
      const arrived = above.locator('.arrival', { hasText: 'Ballet returns' });
      await arrived.waitFor({ state: 'attached', timeout: 40_000 });
      await arrived.locator('.arrival-card').waitFor({ state: 'visible', timeout: 4000 });
      const [box, map] = [await arrived.locator('.ripple').boundingBox(), await above.locator('#globe').boundingBox()];
      await above.screenshot({ path: `${OUT}/live-above-city.png` });
      const off = Math.hypot(box.x + box.width / 2 - map.x - map.width / 2, box.y + box.height / 2 - map.y - map.height / 2);
      must(off < 40, `its ring is ${Math.round(off)}px from the city`);
      const painted = await above.evaluate(() => [...window.painted]);
      must(!painted.some((t) => /Lantern/.test(t)), 'a headline from out of view was painted');
    } finally {
      await near.close();
    }
  });

  await check('good news has a place among the top stories', async () => {
    await publish('/inject', { title: 'Fiji declared free of Ebola after an outbreak', hosts: ['feeds.bbci.co.uk', 'www.theguardian.com'] });
    const story = page.locator('.top-stories .story', { hasText: 'Fiji declared free of Ebola' });
    await story.waitFor({ timeout: 30_000 });
    must((await story.locator('.story-category').innerText()) === 'Good news', 'it is tagged as something else');
    return `${await page.locator('.top-stories .story').count()} top stories`;
  });

  await check('a picture that cannot be loaded leaves no gap', async () => {
    await publish('/inject', { title: 'Lost and found office in Iceland returns a ring', hosts: ['feeds.bbci.co.uk'] });
    const story = page.locator('#latest .story', { hasText: 'Lost and found office' });
    await story.waitFor({ timeout: 30_000 });
    await page.waitForFunction((n) => !n.querySelector('.photo'), await story.elementHandle());
    const short = await story.evaluate((n) => {
      const right = parseFloat(getComputedStyle(n).paddingRight);
      return n.getBoundingClientRect().right - right - n.querySelector('.story-foot').getBoundingClientRect().right;
    });
    must(Math.abs(short) < 1, `the text stops ${Math.round(short)}px early`);
  });

  await check('a reader further down keeps their place and is told', async () => {
    const scroller = page.locator('#latest .pane-scroll');
    await scroller.evaluate((n) => (n.scrollTop = 900));
    // The one being read, as ui/feed.ts has it. What is above that may move: the
    // newest stories come in under the top ones, and both can be in view.
    const { title, y } = await scroller.evaluate((n) => {
      const view = n.getBoundingClientRect();
      const seen = [...n.querySelectorAll('.story')].find((story) => story.getBoundingClientRect().bottom > view.top + view.height * 0.4);
      return { title: seen.querySelector('.story-title').innerText, y: seen.getBoundingClientRect().y };
    });
    await publish('/inject', { title: 'Harbour in Uruguay welcomes record sailing fleet', hosts: ['www.france24.com'] });
    await page.locator('.new-pill:not([hidden])').waitFor({ timeout: 30_000 });
    const after = (await page.locator('#latest .story', { hasText: title.slice(0, 40) }).boundingBox()).y;
    must(Math.abs(after - y) < 4, `the page jumped ${Math.round(after - y)}px`);
    await page.locator('.new-pill').click();
    await page.waitForFunction(() => document.querySelector('#latest .pane-scroll').scrollTop < 10);
    await page.locator('.new-pill').waitFor({ state: 'hidden', timeout: 3000 });
  });

  await check('a strong earthquake is announced and can be shown', async () => {
    await publish('/quake', { mag: 7.1, place: '40 km W of Sample City, Chile', lon: -72.4, lat: -33.2 });
    const toast = page.locator('.toast', { hasText: 'Magnitude 7.1' });
    await toast.waitFor({ timeout: 40_000 });
    await toast.locator('.toast-action').click();
    await page.locator('#event-card', { hasText: 'Sample City' }).waitFor();
    must(/^https:/.test(await page.locator('#event-card a').getAttribute('href')), 'no link to USGS');
    await page.waitForTimeout(1500);
    await shot('quake');
  });

  await check('losing the connection says so and recovers', async () => {
    await context.setOffline(true);
    await page.locator('#live[data-state="down"]').waitFor({ timeout: 10_000 });
    await context.setOffline(false);
    await page.locator('#live[data-state="live"]').waitFor({ timeout: 30_000 });
  });
  await context.close();
}

// ---------------------------------------------------------------------------

const options = { args: ['--no-sandbox', '--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] };
const fallback = env.PLAYWRIGHT_CHROMIUM_PATH ?? '/opt/pw-browsers/chromium';
const browser = await chromium.launch(options).catch((err) => {
  if (!existsSync(fallback)) throw err;
  return chromium.launch({ ...options, executablePath: fallback });
});

console.log(`World Pulse in a browser, ${BASE}\n`);
const started = Date.now();
const wanted = (who) => !env.UI_TEST_ONLY || env.UI_TEST_ONLY.split(',').includes(who);
const readers = [];
if (wanted('desk')) readers.push(atDesk(browser));
if (wanted('phone')) readers.push(onPhone(browser));
if (FIXTURE && wanted('live')) readers.push(leftOpen(browser));
if (!FIXTURE) console.log('SKIP  live: no fixture to publish news from. Use `npm run test:ui`.');
for (const end of await Promise.allSettled(readers)) {
  if (end.status === 'rejected') results.push({ name: 'a reader could not finish', ok: false, why: end.reason.message.split('\n')[0] });
}
await browser.close();

const unique = [...new Set(problems)];
results.push({ name: 'no console errors or failed requests', ok: !unique.length, why: unique.slice(0, 4).join(' | ') });

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length} of ${results.length} passed in ${Math.round((Date.now() - started) / 1000)} s. Screenshots in ${OUT}/`);
for (const f of failed) console.log(`  FAILED  ${f.name}: ${f.why}`);
exit(failed.length ? 1 : 0);
