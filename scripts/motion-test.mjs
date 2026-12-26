/**
 * Whether the globe moves the way a hand expects.
 *
 *   npm run test:motion
 *
 * Runs the camera on its own against a pretend screen and clock, so it is exact
 * and takes a second: the ground stays under the finger, nothing starts or
 * stops with a lurch, any movement can be interrupted by another, and a slow
 * computer gets fewer pixels to draw while a fast one never does.
 */
import { build } from 'esbuild';
const built = await build({ entryPoints: ['web/src/rig.ts'], write: false, format: 'esm', bundle: true, logLevel: 'error' });
const { Rig } = await import(`data:text/javascript;base64,${Buffer.from(built.outputFiles[0].text).toString('base64')}`);
const W = 750,
  H = 730,
  R = 6371000,
  f = H / 2 / Math.tan(Math.PI / 6),
  deg = 180 / Math.PI;
let clock = 1000;
performance.now = () => clock;
function make(view, opts = {}) {
  const on = {};
  const surface = {
    style: {},
    clientWidth: W,
    clientHeight: H,
    addEventListener: (t, h) => (on[t] = h),
    getBoundingClientRect: () => ({ left: 0, top: 0 }),
    setPointerCapture() {},
  };
  const taps = [];
  const rig = new Rig(
    { surface, focal: () => f, apply() {}, reducedMotion: false, onTap: (x, y) => taps.push([x, y]), onTake() {}, ...opts },
    view,
  );
  rig.setHighest(3e7);
  rig.idle(!!opts.idle);
  const fire = (t, x, y, o = {}) =>
    on[t]({ type: t, clientX: x, clientY: y, button: 0, pointerId: 1, preventDefault() {}, deltaMode: 0, ...o });
  const run = (ms, cb) => {
    for (let t = 0; t < ms; t += 16) {
      clock += 16;
      rig.step(clock);
      cb?.();
    }
  };
  return { rig, fire, run, taps };
}
// Where on screen a place appears.
function screen(v, lon, lat) {
  const c = Math.cos,
    s = Math.sin,
    d = lon - v.lon;
  const right = c(lat) * s(d),
    out = c(lat) * c(d);
  const up = s(lat) * c(v.lat) - out * s(v.lat),
    near = s(lat) * s(v.lat) + out * c(v.lat);
  const z = (R + v.height) / R - near;
  return [W / 2 + (right / z) * f, H / 2 - (up / z) * f];
}
/** The same for a camera that leans to the south, as the real one is turned. */
function leaning(v, lean, lon, lat) {
  const [x, y] = screen(v, lon, lat);
  const right = x - W / 2,
    up = H / 2 - y;
  const ahead = f * Math.cos(lean) - up * Math.sin(lean);
  return [W / 2 + (right * f) / ahead, H / 2 - ((up * Math.cos(lean) + f * Math.sin(lean)) * f) / ahead];
}
const start = { lon: 18 / deg, lat: 20 / deg, height: 1.6e7 };
let ok = 0,
  bad = 0;
const check = (n, c, d = '') => {
  c ? ok++ : bad++;
  console.log((c ? 'ok   ' : 'FAIL ') + n + (d ? '  ' + d : ''));
};
{
  const t = make({ ...start });
  t.fire('pointerdown', 375, 365);
  for (let i = 1; i <= 20; i++) {
    t.fire('pointermove', 375 + i * 6, 365 + i * 3);
    t.run(16);
  }
  t.run(200);
  const p = screen(t.rig.view, start.lon, start.lat);
  check(
    'a slow drag keeps the ground under the finger',
    Math.hypot(p[0] - 495, p[1] - 425) < 1.5,
    p.map((n) => n.toFixed(1)).join(',') + ' wanted 495,425',
  );
  t.fire('pointerup', 495, 425);
  const v = { ...t.rig.view };
  t.run(600);
  check('letting go after a pause leaves it there', Math.abs(t.rig.view.lon - v.lon) < 1e-4);
  check('a drag is not a tap', t.taps.length === 0);
}
{
  // A slow screen may not have drawn the first swipe when the second begins.
  const swipes = (between) => {
    const t = make({ ...start });
    for (let n = 0; n < 3; n++) {
      t.fire('pointerdown', 415, 365);
      for (let i = 1; i <= 8; i++) t.fire('pointermove', 415 - i * 10, 365);
      if (between) t.run(300);
      t.fire('pointerup', 335, 365);
    }
    t.run(600);
    return (t.rig.view.lon - start.lon) * deg;
  };
  const [slow, fast] = [swipes(false), swipes(true)];
  check('quick swipes add up on a slow screen', slow > 20 && Math.abs(slow - fast) < 1, `${slow.toFixed(1)} and ${fast.toFixed(1)} degrees`);
}
{
  const t = make({ ...start });
  const L = [];
  let l = t.rig.view.lon;
  t.fire('pointerdown', 375, 365);
  for (let i = 1; i <= 60; i++) {
    t.fire('pointermove', 375 + i * 9, 365);
    t.run(16, () => {
      L.push(Math.abs(t.rig.view.lon - l));
      l = t.rig.view.lon;
    });
  }
  const m = L.slice(8, -1);
  check(
    'dragging on past the edge keeps turning evenly',
    Math.min(...m) > 0 && Math.max(...m) / Math.min(...m) < 2.2,
    `${(Math.min(...m) * deg).toFixed(2)} to ${(Math.max(...m) * deg).toFixed(2)} degrees a frame`,
  );
}
{
  const t = make({ ...start, lat: 68 / deg });
  let w = 0,
    l = { ...t.rig.view };
  t.fire('pointerdown', 375, 365);
  for (let i = 1; i <= 60; i++) {
    t.fire('pointermove', 375 + i * 4, 365 + i * 5);
    t.run(16, () => {
      w = Math.max(w, Math.hypot(t.rig.view.lon - l.lon, t.rig.view.lat - l.lat));
      l = { ...t.rig.view };
    });
  }
  check('dragging over the pole stays calm', w * deg < 9, (w * deg).toFixed(1) + ' degrees in the busiest frame');
}
{
  const t = make({ ...start });
  t.fire('pointerdown', 375, 365);
  for (let i = 1; i <= 8; i++) {
    t.fire('pointermove', 375 + i * 18, 365);
    t.run(16);
  }
  t.fire('pointerup', 519, 365);
  const sp = [];
  let last = t.rig.view.lon;
  t.run(1800, () => {
    sp.push(Math.abs(t.rig.view.lon - last));
    last = t.rig.view.lon;
  });
  const mono = sp.slice(6).every((s, i, a) => !i || s <= a[i - 1] * 1.02 + 1e-9);
  check('a flick glides on', sp.reduce((a, b) => a + b) > 0.12, (sp.reduce((a, b) => a + b) * deg).toFixed(1) + ' degrees');
  check('and slows steadily to a stop', mono && sp.at(-1) < 1e-3);
}
{
  const t = make({ ...start, height: 9e6 });
  const g = [40 / deg, 35 / deg];
  const at = screen(t.rig.view, ...g);
  let worst = 0;
  for (let i = 0; i < 8; i++) {
    t.fire('wheel', at[0], at[1], { deltaY: -100 });
    t.run(48, () => {
      const p = screen(t.rig.view, ...g);
      worst = Math.max(worst, Math.hypot(p[0] - at[0], p[1] - at[1]));
    });
  }
  t.run(900, () => {
    const p = screen(t.rig.view, ...g);
    worst = Math.max(worst, Math.hypot(p[0] - at[0], p[1] - at[1]));
  });
  check(
    'the wheel zooms about the cursor',
    worst < 2,
    'worst drift ' + worst.toFixed(2) + ' px, height ' + (t.rig.view.height / 1e6).toFixed(2) + 'M',
  );
}
{
  const t = make({ ...start });
  const h = [];
  t.fire('wheel', 375, 365, { deltaY: -100 });
  t.run(700, () => h.push(t.rig.view.height));
  const steps = h.map((x, i) => Math.log((i ? h[i - 1] : start.height) / x));
  check(
    'one notch is spread over many frames',
    steps.filter((s) => s > 0.002).length > 10 && Math.max(...steps) < 0.05,
    'largest single step ' + (Math.max(...steps) * 100).toFixed(1) + '%',
  );
}
{
  const t = make({ ...start });
  t.rig.zoomBy(0.56);
  t.run(60);
  t.rig.zoomBy(0.56);
  t.run(60);
  t.rig.zoomBy(0.56);
  t.run(1500);
  check('three quick clicks zoom three steps', Math.abs(t.rig.view.height / (start.height * 0.56 ** 3) - 1) < 0.01);
}
for (const [n, to] of [
  ['near', { lon: 31 / deg, lat: 49 / deg, height: 1.4e6 }],
  ['far side', { lon: -170 / deg, lat: -41 / deg, height: 1.5e6 }],
  ['same place', { ...start, height: 2e6 }],
  ['due north', { lon: 18 / deg, lat: 75 / deg, height: 2e6 }],
]) {
  const t = make({ ...start });
  const sp = [];
  let p = { ...t.rig.view },
    t0 = clock,
    end = 0,
    top = 0;
  t.rig.fly(to);
  t.run(2800, () => {
    const v = t.rig.view;
    const d = Math.acos(
      Math.min(1, Math.sin(p.lat) * Math.sin(v.lat) + Math.cos(p.lat) * Math.cos(v.lat) * Math.cos(v.lon - p.lon)),
    );
    const px = ((d * R) / v.height) * f + Math.abs(Math.log(v.height / p.height)) * 300;
    sp.push(px);
    if (px > 0.01) end = clock - t0;
    top = Math.max(top, v.height);
    p = { ...v };
  });
  const jump = Math.max(...sp.map((s, i) => Math.abs(s - (sp[i - 1] ?? 0))));
  check(
    `flight to ${n}: arrives`,
    Math.abs(t.rig.view.height / to.height - 1) < 0.002 && Math.abs(t.rig.view.lat - to.lat) < 1e-4,
    `${end} ms, top ${(top / 1e6).toFixed(1)}M`,
  );
  check(
    `flight to ${n}: starts gently, no lurch`,
    sp[0] < Math.max(...sp) * 0.12 && jump < Math.max(...sp) * 0.22,
    `first ${sp[0].toFixed(1)} px, peak ${Math.max(...sp).toFixed(1)}, biggest change ${jump.toFixed(1)}`,
  );
}
{
  const t = make({ ...start });
  t.rig.fly({ lon: 2, lat: 0.5, height: 2e6 });
  t.run(500);
  const v = { ...t.rig.view };
  t.fire('pointerdown', 300, 300);
  t.run(16);
  check(
    'a flight can be caught mid-way',
    Math.abs(t.rig.view.lon - v.lon) < 0.002 && Math.abs(t.rig.view.height / v.height - 1) < 0.002,
  );
  t.fire('pointerup', 300, 300);
  check('catching is not a tap', t.taps.length === 0);
}
{
  const t = make({ ...start });
  t.fire('pointerdown', 300, 300, { pointerId: 1 });
  t.fire('pointerdown', 500, 300, { pointerId: 2 });
  for (let i = 1; i <= 20; i++) {
    t.fire('pointermove', 300 - i * 5, 300, { pointerId: 1 });
    t.fire('pointermove', 500 + i * 5, 300, { pointerId: 2 });
    t.run(16);
  }
  t.run(300);
  check(
    'spreading two fingers to twice as far halves the height',
    Math.abs(t.rig.view.height / (start.height / 2) - 1) < 0.03,
    (t.rig.view.height / start.height).toFixed(3),
  );
  t.fire('pointerup', 200, 300, { pointerId: 1 });
  const v = { ...t.rig.view };
  t.fire('pointermove', 602, 300, { pointerId: 2 });
  t.run(50);
  check('lifting one finger does not jump', Math.abs(t.rig.view.lon - v.lon) * deg < 1);
  t.fire('pointerup', 602, 300, { pointerId: 2 });
  check('a pinch is not a tap', t.taps.length === 0);
}
{
  const t = make({ ...start }, { idle: true });
  const sp = [];
  let l = t.rig.view.lon;
  t.rig.idle(true);
  t.run(5000, () => {
    sp.push(t.rig.view.lon - l);
    l = t.rig.view.lon;
  });
  check(
    'the idle turn eases in',
    sp[2] < sp.at(-1) * 0.1 && sp.at(-1) > 0,
    (sp.at(-1) * 62.5 * deg).toFixed(2) + ' degrees a second',
  );
  t.fire('pointerdown', 300, 300);
  t.fire('pointerup', 300, 300);
  check('a still tap is a tap', t.taps.length === 1);
  t.run(1500);
  l = t.rig.view.lon;
  t.run(500);
  check('and stops the turn', Math.abs(t.rig.view.lon - l) < 1e-5);
}
{
  const t = make({ ...start }, { reducedMotion: true });
  t.rig.fly({ lon: 1, lat: 0.5, height: 2e6 });
  check('reduced motion arrives at once', t.rig.view.height === 2e6);
  t.rig.zoomBy(0.5);
  t.run(16);
  check('reduced motion zooms at once', Math.abs(t.rig.view.height - 1e6) < 1);
}
{
  // Under a bar across the bottom, the middle of what is seen is above the middle of the view.
  const city = { lon: 120.982 / deg, lat: 14.604 / deg };
  for (const reducedMotion of [false, true]) {
    const t = make({ ...city, height: 25_000 }, { reducedMotion });
    const from = screen(t.rig.view, city.lon, city.lat);
    const at = { x: from[0], y: from[1] - 60 };
    const place = { lon: city.lon, lat: city.lat + ((60 / f) * 25_000) / R };
    for (let i = 0; i < 5; i++) {
      t.rig.zoomBy(0.56, at);
      t.run(180);
    }
    t.run(1500);
    const p = screen(t.rig.view, place.lon, place.lat);
    check(`zooming in keeps what is above a bar where it is${reducedMotion ? ', with reduced motion too' : ''}`, Math.hypot(p[0] - at.x, p[1] - at.y) < 1.5 && t.rig.view.height < 1500, `${p.map((n) => n.toFixed(1))} wanted ${at.x},${at.y}`);
  }
  const t = make({ ...city, height: 25_000 });
  t.rig.hold(-1.5, { x: 375, y: 305 });
  t.run(1500);
  t.rig.hold(0);
  t.run(800);
  const p = screen(t.rig.view, city.lon, city.lat + ((60 / f) * 25_000) / R);
  check('and so does holding the button', Math.hypot(p[0] - 375, p[1] - 305) < 1.5 && t.rig.view.height < 4000, `${p.map((n) => n.toFixed(1))} at ${t.rig.view.height.toFixed(0)} m`);
}
{
  // At 1.5 km a pixel is two metres, far less than what once counted as standing still.
  const low = { lon: 55.309 / deg, lat: 25.27 / deg, height: 1500 };
  const t = make({ ...low });
  t.fire('pointerdown', 375, 365);
  for (let i = 1; i <= 20; i++) {
    t.fire('pointermove', 375 + i * 6, 365 + i * 3);
    t.run(16);
  }
  t.run(300);
  const p = screen(t.rig.view, low.lon, low.lat);
  check('close to the ground, a drag still keeps it under the finger', Math.hypot(p[0] - 495, p[1] - 425) < 1.5, p.map((n) => n.toFixed(1)).join(',') + ' wanted 495,425');
  t.fire('pointerup', 495, 425);
  t.run(1500);
  t.rig.zoomBy(0.01);
  t.run(3000);
  check('zooming in stops above the ground', t.rig.view.height === 800, `${t.rig.view.height} m`);
}
{
  // What was left of the idle turn once carried the view kilometres past the place.
  const place = { lon: 103.85 / deg, lat: 1.29 / deg, height: 9000 };
  for (const [name, go] of [['a flight', (rig) => rig.fly(place)], ['a jump', (rig) => rig.jump(place)]]) {
    const t = make({ ...start }, { idle: true });
    t.rig.idle(true);
    t.run(5000);
    t.rig.idle(false);
    go(t.rig);
    t.run(12000);
    const { lon, lat, height } = t.rig.view;
    const off = Math.hypot((lon - place.lon) * Math.cos(lat), lat - place.lat) * R;
    check(`${name} from an idling globe ends on the place`, off < 1 && Math.abs(height - 9000) < 1, `${off.toFixed(2)} m off, ${height.toFixed(0)} m up`);
  }
}
{
  const t = make({ ...start }, { idle: true });
  t.rig.idle(true);
  t.rig.still = true;
  t.run(4000);
  check('told not to turn by itself, it does not', Math.abs(t.rig.view.lon - start.lon) < 1e-9);
  t.rig.face(start.lon + 1.2);
  t.run(5000);
  check('but goes round to the news, and stays there', Math.abs(t.rig.view.lon - start.lon - 1.2) < 1e-6, `${((t.rig.view.lon - start.lon) * deg).toFixed(2)} degrees round`);
}
{
  // Four frames a second, as on the computers this is for.
  const t = make({ ...start }, { idle: true });
  t.rig.idle(true);
  t.run(6000);
  t.rig.still = true;
  let frames = 0;
  for (; frames < 100; frames++) {
    clock += 250;
    if (!t.rig.step(clock)) break;
  }
  check('a slow computer is soon done turning', frames <= 8, `${frames} more frames`);
}
{
  const { outputFiles } = await build({ entryPoints: ['web/src/pace.ts'], write: false, format: 'esm', bundle: true, logLevel: 'error' });
  const { Pace } = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString('base64')}`);
  /** Frames on a computer that needs so long for all the pixels, on top of what has nothing to do with them. */
  const draw = (pace, frames, { pixels, fixed = 0, atLeast = 16.7, idle = false }) => {
    for (let i = 0; i < frames; i++) pace.sample(Math.max(atLeast, fixed + pixels * pace.share ** 2), idle);
  };

  const fast = new Pace();
  draw(fast, 600, { pixels: 9 });
  check('a computer that keeps up is always given every pixel', fast.share === 1 && fast.easy, `${fast.share}`);

  const slow = new Pace();
  draw(slow, 10, { pixels: 90 });
  check('a slow one is given fewer after a handful of frames', slow.share < 0.6 && !slow.easy, `${slow.share}`);
  draw(slow, 60, { pixels: 90 });
  check('and then keeps up', Math.max(16.7, 90 * slow.share ** 2) < 29, `${slow.share}`);

  const capped = new Pace();
  draw(capped, 200, { pixels: 5, atLeast: 33.3 });
  check('one held to 30 a second loses no sharpness for nothing', capped.share === 1 && capped.easy, `${capped.share}`);

  const hiccup = new Pace();
  for (let i = 0; i < 200; i++) hiccup.sample(i % 12 ? 16.7 : 240);
  check('a hiccup now and then changes nothing', hiccup.share === 1, `${hiccup.share}`);
  hiccup.sample(60_000);
  check('nor does a page that was out of sight', hiccup.share === 1, `${hiccup.share}`);

  const first = new Pace();
  draw(first, 27, { pixels: 40, idle: true });
  check('a second of trouble does not stop the idle turn', first.easy);
  draw(first, 60, { pixels: 40, idle: true });
  check('but a computer it is too much for stops it', !first.easy);

  const hopeless = new Pace();
  draw(hopeless, 200, { pixels: 0, fixed: 80 });
  check('where pixels are not what is slow, they are kept, and it stops turning', hopeless.share === 1 && !hopeless.easy, `${hopeless.share}`);
  hopeless.reset();
  check('with something else to draw it starts afresh', hopeless.easy);
}
// --- a bar over the bottom of the picture -------------------------------------
{
  const BAR = 220,
    middle = (H - BAR) / 2;
  let lean = 0;
  const covered = (view) => {
    const t = make(view, { apply: (_, by) => (lean = by) });
    t.rig.raise(BAR / 2, false);
    t.run(32);
    return t;
  };
  const at = (t, lon, lat) => leaning(t.rig.view, lean, lon, lat);
  const away = (p, x, y) => Math.hypot(p[0] - x, p[1] - y);

  // As high as the globe is all in view above the bar.
  const [half, up] = [((H - BAR) * 0.92) / 2 / f, BAR / 2 / f];
  const home = R / Math.sin((Math.atan(half + up) + Math.atan(half - up)) / 2) - R;
  {
    const t = covered({ ...start, height: home });
    // The edge of what is seen of a ball is this far round from right below.
    const edge = Math.acos(R / (R + home));
    const top = at(t, start.lon, start.lat + edge)[1],
      bottom = at(t, start.lon, start.lat - edge)[1];
    const [left, right] = [-1, 1].map((side) => {
      const lat = Math.asin(Math.sin(start.lat) * Math.cos(edge));
      return at(t, start.lon + side * Math.atan2(Math.sin(edge), Math.cos(edge) * Math.cos(start.lat)), lat)[0];
    });
    check('the whole globe is above a bar', Math.abs(bottom - top - (H - BAR) * 0.92) < 1 && top > 0 && bottom < H - BAR, `${top.toFixed(1)} to ${bottom.toFixed(1)} of ${H - BAR}`);
    check('in the middle of what is left', Math.abs((top + bottom) / 2 - middle) < 1, `${((top + bottom) / 2).toFixed(1)}, wanted ${middle}`);
    check('and still round', Math.abs((bottom - top) / (right - left) - 1) < 0.04, ((bottom - top) / (right - left)).toFixed(3));
  }
  for (const height of [home, 4e6, 5e5]) {
    const t = covered({ ...start, height });
    const from = [W / 2, middle];
    // What the finger is on, found by halving.
    let [south, north] = [start.lat - 0.6, start.lat + 0.3];
    for (let i = 0; i < 50; i++) {
      const lat = (south + north) / 2;
      if (at(t, start.lon, lat)[1] > middle) south = lat;
      else north = lat;
    }
    t.fire('pointerdown', ...from);
    t.fire('pointermove', from[0] + 60, from[1] - 40);
    t.run(300);
    const p = at(t, start.lon, south);
    check(`a drag keeps the ground under the finger from ${(height / 1e6).toFixed(1)}M up`, away(p, from[0] + 60, from[1] - 40) < 1.5, p.map((n) => n.toFixed(1)).join(','));
  }
  {
    // All the way from the whole globe to a town, over which the lean goes away.
    const t = covered({ ...start, height: home });
    const g = [30 / deg, 30 / deg];
    const p = at(t, ...g);
    let worst = 0;
    for (let i = 0; i < 40; i++) {
      t.fire('wheel', p[0], p[1], { deltaY: -100 });
      t.run(48, () => (worst = Math.max(worst, away(at(t, ...g), ...p))));
    }
    t.run(900, () => (worst = Math.max(worst, away(at(t, ...g), ...p))));
    check('the wheel still zooms about the cursor, all the way down', worst < 2, `worst drift ${worst.toFixed(2)} px, height ${(t.rig.view.height / 1e3).toFixed(0)} km`);
    check('close to, the camera looks straight down', lean === 0, String(lean));
  }
  {
    const t = make({ ...start, height: home }, { apply: (_, by) => (lean = by) });
    t.run(32);
    lean = 0;
    t.rig.raise(BAR / 2, true);
    const steps = [];
    let last = 0;
    t.run(1200, () => {
      steps.push(lean - last);
      last = lean;
    });
    check('a bar that appears moves the globe gently', steps.every((d) => d >= 0 && d < 0.05) && lean > 0.1 && steps.at(-1) === 0, `${(lean * deg).toFixed(1)} degrees, at most ${(Math.max(...steps) * deg).toFixed(1)} a frame`);
  }
}
console.log(`${ok} passed, ${bad} failed`);
process.exit(bad ? 1 : 0);
