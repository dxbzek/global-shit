/**
 * The camera.
 *
 * It always looks down with north up, so where it is comes to three numbers.
 * Where a bar covers the bottom of the picture it leans a little to the south,
 * which moves the globe up. Everything that moves it (a drag, a flick, the wheel, a pinch, the
 * buttons, a flight to a country, the idle turn) only says where it should be
 * going, and one step per frame eases it there. That is why any movement can
 * be interrupted by any other without a jump.
 */

/** Longitude and latitude in radians, height in metres. */
export interface View {
  lon: number;
  lat: number;
  height: number;
}

type Vec = [number, number, number];

export interface RigOptions {
  /** What the pointer is over: the globe's canvas. */
  surface: HTMLElement;
  /** Half the canvas height over the tangent of half the vertical field of view. */
  focal: () => number;
  /** Points the real camera, leaning it so far from straight down. Called once per frame while anything moves. */
  apply: (view: View, lean: number) => void;
  reducedMotion: boolean;
  onTap: (x: number, y: number) => void;
  /** The reader has taken hold of the globe. */
  onTake: () => void;
}

const RADIUS = 6_371_000;
/** Closer than this, the satellite imagery has nothing more to show in most places. */
const MIN_HEIGHT = 800;
/** Below this height what counts as standing still shrinks with it: from 1 km up, 60 m is a jolt. */
const COARSE_ABOVE = 2e6;
const MAX_LAT = 1.45;
/** How fast a flick dies away, in seconds. The same feel as a phone's scrolling. */
const GLIDE = 0.34;
/** How far the globe trails a finger, in seconds: enough to smooth a jumpy one. */
const HAND = 0.028;
/** About one turn every six minutes: present, not distracting. */
const IDLE_TURN = 0.0175;
/** Further than this between press and release is a drag, not a tap. */
const TAP_SLOP = 6;

const clamp = (v: number, low: number, high: number): number => Math.min(high, Math.max(low, v));
const wrap = (a: number): number => a - 2 * Math.PI * Math.floor((a + Math.PI) / (2 * Math.PI));
/** Share of the remaining distance to cover in `dt`, so easing does not depend on frame rate. */
const share = (dt: number, tau: number): number => 1 - Math.exp(-dt / tau);

/** Starts from rest, moves off quickly, and settles slowly. */
const glideIn = (t: number): number => 1 - (1 - t * t * (3 - 2 * t)) ** 1.7;

const toVec = (lon: number, lat: number): Vec => [
  Math.cos(lat) * Math.cos(lon),
  Math.cos(lat) * Math.sin(lon),
  Math.sin(lat),
];
const dot = (a: Vec, b: Vec): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/**
 * A path that rises, crosses and comes down as one curve, after van Wijk and
 * Nuij's "Smooth and efficient zooming and panning". `width` is how much of the
 * ground is in view and `far` the angle to travel, both in radians.
 */
function arc(from: number, to: number, far: number): { length: number; at: (t: number) => { along: number; width: number } } {
  const rho = 1.2;
  if (far < 1e-5) {
    const s = Math.log(to / from) / rho;
    return { length: Math.abs(s), at: (t) => ({ along: t, width: from * Math.exp(rho * t * s) }) };
  }
  const rho2 = rho * rho;
  const b = (w: number, sign: 1 | -1) => (to * to - from * from + sign * rho2 * rho2 * far * far) / (2 * w * rho2 * far);
  const r = (x: number) => Math.log(Math.sqrt(x * x + 1) - x);
  const r0 = r(b(from, 1));
  const length = (r(b(to, -1)) - r0) / rho;
  const cosh0 = Math.cosh(r0);
  const sinh0 = Math.sinh(r0);
  return {
    length,
    at: (t) => {
      const s = rho * t * length + r0;
      return { along: (from / (rho2 * far)) * (cosh0 * Math.tanh(s) - sinh0), width: (from * cosh0) / Math.cosh(s) };
    },
  };
}

interface Flight {
  started: number;
  ms: number;
  at: (t: number) => View;
}

export class Rig {
  readonly view: View;
  private readonly goal: View;
  /** Seconds the view trails the goal by. Short under a finger, longer after a click. */
  private lag = 0.05;
  private flight: Flight | null = null;
  /** Radians per second still left from a flick. */
  private glide: [number, number] = [0, 0];
  /** The place on the ground a zoom holds still, and where on screen it is held. */
  private anchor: { x: number; y: number; ground: Vec } | null = null;
  /** Held button or key: e-folds of height per second. */
  private climb = 0;
  private turning: boolean;
  /** Held still for as long as the reader is doing something else. */
  private paused = false;
  /** Does not turn by itself, but still goes round to face what it is told to. */
  still = false;
  private turnSpeed = 0;
  private last = performance.now();
  private moved = true;
  private highest = 3e7;
  /** Pixels between the middle of the picture and of the part of it nothing covers, now and soon. */
  private lift = 0;
  private liftTo = 0;
  private readonly pointers = new Map<number, { x: number; y: number }>();
  private pinch: { gap: number; height: number } | null = null;
  private press: { x: number; y: number; far: boolean } | null = null;
  private trail: Array<{ at: number; lon: number; lat: number }> = [];

  constructor(private readonly o: RigOptions, start: View) {
    this.view = { ...start };
    this.goal = { ...start };
    this.turning = !o.reducedMotion;
    this.listen();
  }

  /** True while the picture is changing under the pointer for any reason but the idle turn. */
  get busy(): boolean {
    return this.pointers.size > 0 || this.flight !== null || this.climb !== 0 || Math.hypot(...this.glide) > 1e-3 * this.fine() || !this.settled();
  }

  /** Whether nobody has hold of the globe, so that it may turn by itself or to the news. */
  get idling(): boolean {
    return this.turning && !this.paused;
  }

  /** Stops the idle turn for a while, without forgetting that it was turning. */
  pause(on: boolean): void {
    this.paused = on;
  }

  setHighest(height: number): void {
    this.highest = height;
  }

  /** Moves the globe up by so many pixels, for what covers the bottom of the picture. */
  raise(pixels: number, ease: boolean): void {
    this.liftTo = pixels;
    if (!ease || this.o.reducedMotion) this.lift = pixels;
    this.moved = true;
  }

  /**
   * How many of those pixels the place right below the camera is moved up by.
   * All that it takes while the edge of the globe is in view, where nothing else
   * would move it. None close to, where leaning would show in the map.
   */
  raised(height: number, lift = this.liftTo): number {
    if (!lift) return 0;
    const { clientWidth, clientHeight } = this.o.surface;
    const sine = RADIUS / (RADIUS + height);
    const limb = this.o.focal() * Math.tan(Math.asin(sine));
    const size = limb / (Math.min(clientWidth, clientHeight - 2 * lift) / 2);
    // Seen at an angle, the middle of a ball's outline is past the middle of the ball.
    return lift * clamp((2 - size) / 0.95, 0, 1) * (1 - sine * sine);
  }

  /** The angle between where the camera looks and straight down. */
  private lean(height: number): number {
    return Math.atan(this.raised(height, this.lift) / this.o.focal());
  }

  /** Goes there at once. */
  jump(to: View): void {
    this.halt();
    this.turnSpeed = 0;
    Object.assign(this.goal, to);
    Object.assign(this.view, to);
    this.moved = true;
  }

  /** Eases there directly, for small corrections. */
  settle(to: View): void {
    this.halt();
    Object.assign(this.goal, to);
    this.lag = this.o.reducedMotion ? 0.001 : 0.12;
  }

  /** Flies there over a curve whose length decides how long it takes. */
  fly(to: View, pace = 1): void {
    this.halt();
    // What was left of the idle turn would carry it kilometres past the place.
    this.turnSpeed = 0;
    if (this.o.reducedMotion) {
      this.jump(to);
      return;
    }
    const from = { ...this.view };
    const a = toVec(from.lon, from.lat);
    const b = toVec(to.lon, to.lat);
    const far = Math.acos(clamp(dot(a, b), -1, 1));
    const span = (height: number) => (2 * height) / RADIUS;
    const path = arc(span(from.height), span(to.height), far);
    const sin = Math.sin(far);
    const top = Math.max(from.height, to.height, this.highest);
    this.flight = {
      started: performance.now(),
      ms: clamp(path.length * 640 * pace, 420, 2300),
      at: (t) => {
        const { along, width } = path.at(t);
        const f = clamp(along, 0, 1);
        // Along the great circle, except between points too close to need one.
        const p: Vec = far < 1e-5 || sin < 1e-5
          ? toVec(from.lon + wrap(to.lon - from.lon) * f, from.lat + (to.lat - from.lat) * f)
          : [0, 1, 2].map((i) => (Math.sin((1 - f) * far) * a[i]! + Math.sin(f * far) * b[i]!) / sin) as Vec;
        return {
          lon: Math.atan2(p[1], p[0]),
          lat: clamp(Math.asin(clamp(p[2], -1, 1)), -MAX_LAT, MAX_LAT),
          height: Math.min(top, (width * RADIUS) / 2),
        };
      },
    };
  }

  /**
   * Multiplies the height, easing there. Clicks in quick succession add up. What
   * is under `at` stays there, which is the middle of the view if left out.
   */
  zoomBy(factor: number, at?: { x: number; y: number }): void {
    this.take();
    this.anchor = null;
    this.lag = 0.16;
    this.goal.height = this.within(this.goal.height * factor);
    if (at) this.anchorAt(at.x, at.y);
    if (!this.o.reducedMotion) return;
    if (!at) this.jump({ ...this.goal });
    this.view.height = this.goal.height;
    this.moved = true;
  }

  /** Keeps zooming until called with 0. */
  hold(speed: number, at?: { x: number; y: number }): void {
    if (speed) {
      this.take();
      if (at) this.anchorAt(at.x, at.y);
    }
    this.climb = this.o.reducedMotion ? 0 : speed;
  }

  /** Moves by a share of what is in view: 1 right is about one screen east. */
  panBy(right: number, up: number): void {
    this.take();
    this.lag = 0.16;
    const step = Math.min(0.6, this.goal.height / RADIUS) * 0.5;
    this.shift(right * step, up * step);
    if (this.o.reducedMotion) this.jump({ ...this.goal });
  }

  /** Lets the globe turn by itself, or stops it. */
  idle(on: boolean): void {
    this.turning = on && !this.o.reducedMotion;
  }

  /** Swings an idle globe round to face a longitude, then lets it carry on. */
  face(lon: number): void {
    if (!this.idling || this.flight) return;
    const from = { ...this.view };
    const by = wrap(lon - from.lon);
    this.turnSpeed = 0;
    this.flight = {
      started: performance.now(),
      ms: clamp(Math.abs(by) * 1700, 900, 3200),
      at: (t) => ({ ...from, lon: wrap(from.lon + by * t) }),
    };
  }

  /** One frame. Returns whether the picture changed. */
  step(now = performance.now()): boolean {
    const dt = Math.min(0.06, (now - this.last) / 1000);
    this.last = now;
    const was = { ...this.view };
    if (this.lift !== this.liftTo) {
      this.lift += (this.liftTo - this.lift) * share(dt, 0.12);
      if (Math.abs(this.liftTo - this.lift) < 0.1) this.lift = this.liftTo;
      this.moved = true;
    }

    if (this.flight) {
      const t = clamp((now - this.flight.started) / this.flight.ms, 0, 1);
      Object.assign(this.view, this.flight.at(glideIn(t)));
      Object.assign(this.goal, this.view);
      if (t === 1) this.flight = null;
    } else {
      if (this.climb) {
        this.goal.height = this.within(this.goal.height * Math.exp(this.climb * dt));
        this.lag = 0.12;
      }
      const [east, north] = this.glide;
      if (Math.hypot(east, north) > 1e-4 * this.fine()) {
        this.shift(east * dt, north * dt);
        const keep = Math.exp(-dt / GLIDE);
        this.glide = [east * keep, north * keep];
      }
      // Eases in and out, so taking hold or letting go never shows as a step.
      const turns = this.idling && !this.still;
      this.turnSpeed += ((turns ? IDLE_TURN : 0) - this.turnSpeed) * share(dt, turns ? 1.4 : 0.12);
      // Slower than this nobody sees it move, but each step of it is a whole picture to draw.
      if (!turns && Math.abs(this.turnSpeed) < 1e-3) this.turnSpeed = 0;
      if (Math.abs(this.turnSpeed) > 1e-5) {
        this.goal.lon = wrap(this.goal.lon + this.turnSpeed * dt);
        this.view.lon = wrap(this.view.lon + this.turnSpeed * dt);
      }
      this.follow(dt);
    }

    const fine = this.fine();
    const changed =
      this.moved ||
      Math.abs(wrap(this.view.lon - was.lon)) > 1e-8 * fine ||
      Math.abs(this.view.lat - was.lat) > 1e-8 * fine ||
      Math.abs(this.view.height - was.height) > 0.5 * fine;
    this.moved = false;
    if (changed) this.o.apply(this.view, this.lean(this.view.height));
    return changed;
  }

  /** What part of the usual tolerance is right this close to the ground. */
  private fine(): number {
    return Math.min(1, this.view.height / COARSE_ABOVE);
  }

  private settled(): boolean {
    return (
      Math.abs(Math.log(this.goal.height / this.view.height)) < 1e-3 &&
      Math.abs(wrap(this.goal.lon - this.view.lon)) + Math.abs(this.goal.lat - this.view.lat) < 1e-5 * this.fine()
    );
  }

  private follow(dt: number): void {
    const { view, goal } = this;
    const f = share(dt, this.lag);
    // Height is eased as a ratio, because that is how zooming is seen.
    const ratio = Math.log(goal.height / view.height);
    view.height = Math.abs(ratio) < 1e-4 ? goal.height : view.height * Math.exp(ratio * f);
    if (this.anchor) {
      const held = this.holding(this.anchor.ground, this.ray(this.anchor.x, this.anchor.y, view.height));
      goal.lon = view.lon = held.lon;
      goal.lat = view.lat = held.lat;
      if (Math.abs(ratio) < 1e-4) this.anchor = null;
      return;
    }
    view.lon = wrap(view.lon + wrap(goal.lon - view.lon) * f);
    view.lat += (goal.lat - view.lat) * f;
  }

  /** Moves the goal by an angle over the ground, east and north. */
  private shift(east: number, north: number): void {
    this.goal.lat = clamp(this.goal.lat + north, -MAX_LAT, MAX_LAT);
    this.goal.lon = wrap(this.goal.lon + east / Math.max(0.35, Math.cos(this.goal.lat)));
  }

  private within(height: number): number {
    return clamp(height, MIN_HEIGHT, this.highest);
  }

  private halt(): void {
    this.flight = null;
    this.anchor = null;
    this.glide = [0, 0];
    this.climb = 0;
    Object.assign(this.goal, this.view);
  }

  private take(): void {
    if (this.flight) this.halt();
    this.glide = [0, 0];
    this.turning = false;
    this.o.onTake();
  }

  // -------------------------------------------------------------------------
  // Between the screen and the ground
  // -------------------------------------------------------------------------

  /** Where a pixel would be, right and up of the middle, if the camera looked straight down. */
  private straight(x: number, y: number, height: number): [number, number] {
    const f = this.o.focal();
    const right = x - this.o.surface.clientWidth / 2;
    const up = this.o.surface.clientHeight / 2 - y;
    const lean = this.lean(height);
    if (!lean) return [right, up];
    const down = f * Math.cos(lean) + up * Math.sin(lean);
    return [(right * f) / down, ((up * Math.cos(lean) - f * Math.sin(lean)) * f) / down];
  }

  /** Where the line through a pixel meets the ground, as seen from above it: right, up, towards the camera. */
  private ray(x: number, y: number, height: number): Vec {
    const f = this.o.focal();
    const far = RADIUS + height;
    let [right, up] = this.straight(x, y, height);
    // Past the edge of the globe, the nearest point just inside it is used.
    const limb = 0.94 * f * Math.tan(Math.asin(RADIUS / far));
    const out = Math.hypot(right, up);
    if (out > limb) {
      right *= limb / out;
      up *= limb / out;
    }
    const length = Math.hypot(right, up, f);
    const along = (far * f) / length;
    const t = along - Math.sqrt(Math.max(0, along * along - far * far + RADIUS * RADIUS));
    return [(right / length) * t / RADIUS, (up / length) * t / RADIUS, (far - (f / length) * t) / RADIUS];
  }

  /** The place on Earth at a point the camera sees. */
  private ground([right, up, near]: Vec, { lon, lat }: View): Vec {
    const north = up * Math.cos(lat) + near * Math.sin(lat);
    const out = near * Math.cos(lat) - up * Math.sin(lat);
    return toVec(lon + Math.atan2(right, out), Math.asin(clamp(north, -1, 1)));
  }

  /** Where the camera has to be for a place to appear at a given point. */
  private holding(place: Vec, [right, up, near]: Vec): { lon: number; lat: number } {
    const lat = Math.asin(clamp(place[2], -1, 1));
    const off = Math.asin(clamp(right / Math.max(0.05, Math.cos(lat)), -1, 1));
    return {
      lon: wrap(Math.atan2(place[1], place[0]) - off),
      lat: clamp(Math.atan2(Math.sin(lat), Math.cos(lat) * Math.cos(off)) - Math.atan2(up, near), -MAX_LAT, MAX_LAT),
    };
  }

  private anchorAt(x: number, y: number): void {
    this.anchor = { x, y, ground: this.ground(this.ray(x, y, this.view.height), this.view) };
  }

  // -------------------------------------------------------------------------
  // Hands
  // -------------------------------------------------------------------------

  private listen(): void {
    const { surface } = this.o;
    surface.style.touchAction = 'none';
    const at = (e: PointerEvent | WheelEvent) => {
      const box = surface.getBoundingClientRect();
      return { x: e.clientX - box.left, y: e.clientY - box.top };
    };

    surface.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      surface.setPointerCapture(e.pointerId);
      this.pointers.set(e.pointerId, at(e));
      // Catching a moving globe stops it, and is not a tap on whatever is there.
      const caught = this.busyBefore();
      this.take();
      this.anchor = null;
      // What an earlier swipe has yet to show is kept, or a slow screen would
      // lose ground to quick ones. Anything else stops where it is.
      if (this.lag !== HAND) Object.assign(this.goal, this.view);
      this.trail = [];
      this.press = this.pointers.size === 1 ? { ...at(e), far: caught } : this.press && { ...this.press, far: true };
      this.startPinch();
    });

    surface.addEventListener('pointermove', (e) => {
      if (!this.pointers.has(e.pointerId)) return;
      const is = at(e);
      // Until it is clearly a drag nothing moves, and then all of it counts.
      if (this.press && !this.press.far) {
        if (Math.hypot(is.x - this.press.x, is.y - this.press.y) <= TAP_SLOP) return;
        this.press.far = true;
      }
      const before = this.middle();
      const wasHeight = this.goal.height;
      this.pointers.set(e.pointerId, is);
      const after = this.middle();

      this.lag = HAND;
      if (this.pinch) {
        const gap = this.gap();
        if (gap > 0) this.goal.height = this.within(this.pinch.height * (this.pinch.gap / gap));
      }
      this.drag(before, wasHeight, after);
      this.trail.push({ at: performance.now(), lon: this.goal.lon, lat: this.goal.lat });
      if (this.trail.length > 12) this.trail.shift();
    });

    const up = (e: PointerEvent) => {
      if (!this.pointers.delete(e.pointerId)) return;
      if (this.pointers.size) {
        this.trail = [];
        this.startPinch();
        return;
      }
      this.pinch = null;
      const press = this.press;
      this.press = null;
      if (e.type === 'pointerup' && press && !press.far) this.o.onTap(press.x, press.y);
      else this.flick();
    };
    surface.addEventListener('pointerup', up);
    surface.addEventListener('pointercancel', up);

    surface.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const p = at(e);
        this.take();
        // Lines and pages arrive from some mice; a pinch on a trackpad arrives
        // as a wheel with ctrl held and much smaller steps.
        const px = e.deltaY * (e.deltaMode === 1 ? 32 : e.deltaMode === 2 ? 400 : 1);
        const by = clamp(px, -240, 240) * (e.ctrlKey ? 0.009 : 0.0021);
        this.lag = 0.1;
        this.goal.height = this.within(this.goal.height * Math.exp(by));
        if (!this.anchor || Math.hypot(this.anchor.x - p.x, this.anchor.y - p.y) > 2) this.anchorAt(p.x, p.y);
        if (this.o.reducedMotion) {
          this.view.height = this.goal.height;
          this.moved = true;
        }
      },
      { passive: false },
    );
  }

  /** Moving in a way the reader would want to catch, rather than just settling. */
  private busyBefore(): boolean {
    return this.flight !== null || Math.hypot(...this.glide) > 0.04 * this.fine();
  }

  private middle(): { x: number; y: number } {
    const all = [...this.pointers.values()];
    return { x: all.reduce((n, p) => n + p.x, 0) / all.length, y: all.reduce((n, p) => n + p.y, 0) / all.length };
  }

  private gap(): number {
    const [a, b] = [...this.pointers.values()];
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  }

  /** Moves the goal so that what was under one point is under another. */
  private drag(from: { x: number; y: number }, fromHeight: number, to: { x: number; y: number }): void {
    const f = this.o.focal();
    const limb = f * Math.tan(Math.asin(RADIUS / (RADIUS + this.goal.height)));
    const out = (p: { x: number; y: number }) => Math.hypot(...this.straight(p.x, p.y, this.goal.height)) / limb;
    const place = this.ground(this.ray(from.x, from.y, fromHeight), this.goal);
    if (Math.max(out(from), out(to)) < 0.8 && Math.abs(place[2]) < 0.94) {
      Object.assign(this.goal, this.holding(place, this.ray(to.x, to.y, this.goal.height)));
      return;
    }
    // Near the edge, and past it, a pixel covers ever more ground. There the
    // globe turns at an even pace instead of racing away from the finger.
    const perPixel = (1.35 * this.goal.height) / RADIUS / f;
    this.shift(-(to.x - from.x) * perPixel, (to.y - from.y) * perPixel);
  }

  private startPinch(): void {
    this.pinch = this.pointers.size > 1 ? { gap: this.gap(), height: this.goal.height } : null;
  }

  /** Lets go with whatever speed the last tenth of a second had. */
  private flick(): void {
    const now = performance.now();
    const recent = this.trail.filter((p) => now - p.at < 110);
    const first = recent[0];
    const end = recent.at(-1);
    this.trail = [];
    // A pause before letting go means "leave it here".
    if (this.o.reducedMotion || !first || !end || now - end.at > 60 || end.at - first.at < 12) return;
    const seconds = (end.at - first.at) / 1000;
    const most = Math.min(2.6, 2.2 * (this.goal.height / RADIUS));
    const east = (wrap(end.lon - first.lon) * Math.cos(end.lat)) / seconds;
    const north = (end.lat - first.lat) / seconds;
    const speed = Math.hypot(east, north);
    const kept = speed > most ? most / speed : 1;
    this.glide = [east * kept, north * kept];
    this.lag = HAND;
  }
}
