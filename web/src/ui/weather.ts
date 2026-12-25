import { rainWord, type Box, type Storm, type StormPoint } from '../../../shared/weather';
import { now } from '../clock';
import type { Globe } from '../globe';
import { Sky } from '../sky';
import { stormAt } from '../storm-track';
import { button, el } from './dom';

/** Closer than this, what the weather is in the middle of the map can be put in words. */
const READ_BELOW = 6_000_000;
const HOUR = 3_600_000;

const icon = (path: string, box = 16): SVGSVGElement => {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', `0 0 ${box} ${box}`);
  svg.setAttribute('aria-hidden', 'true');
  const shape = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  shape.setAttribute('d', path);
  svg.append(shape);
  return svg;
};
const PLAY = 'M5 3.2 12.6 8 5 12.8z';
const PAUSE = 'M4.6 3.2h2.2v9.6H4.6zM9.2 3.2h2.2v9.6H9.2z';

const clockTime = (at: number): string => new Date(at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
const weekday = (at: number): string => new Date(at).toLocaleDateString(undefined, { weekday: 'short' });
/** "3½ hours ago", for a person rather than a table. */
function ago(at: number): string {
  const mins = Math.max(0, Math.round((now() - at) / 60_000));
  if (mins < 90) return `${mins} ${mins === 1 ? 'minute' : 'minutes'} ago`;
  const halves = Math.round(mins / 30);
  return `${Math.floor(halves / 2)}${halves % 2 ? '½' : ''} hours ago`;
}

export interface WeatherOptions {
  globe: Globe;
  /** The map, which the storms are laid over. */
  map: HTMLElement;
  /** Where on it the bar goes. */
  slot: HTMLElement;
  toggle: HTMLElement;
  reducedMotion: boolean;
  /** The reader turned it on or off. */
  onTurned: (on: boolean) => void;
  /** Something is about to open that needs a map of some height. */
  makeRoom: () => void;
}

/**
 * The weather, as the reader meets it: a button that turns it on, a bar to go
 * back and forth through the last day, how far to trust it, and the names of
 * the storms.
 */
export class Weather {
  readonly root: HTMLElement;
  private readonly sky: Sky;
  private readonly storms: Storms;
  private readonly playButton: HTMLButtonElement;
  private readonly slider: HTMLInputElement;
  private readonly marks: HTMLElement;
  private readonly when: HTMLElement;
  private readonly age: HTMLElement;
  private readonly latest: HTMLButtonElement;
  private readonly scoreButton: HTMLButtonElement;
  private readonly panel: HTMLElement;
  private readonly here: HTMLElement;
  private readonly parts = { rain: true, cloud: true };
  private on = false;
  private dragging = false;
  private view = { lon: 0, lat: 0, height: Infinity };
  private judging: number | undefined;

  constructor(private readonly options: WeatherOptions) {
    const { globe, map, slot, toggle, reducedMotion } = options;
    this.sky = new Sky({
      layer: globe.sky,
      reducedMotion,
      onTime: (time) => this.showTime(time),
      onChange: () => this.render(),
    });
    this.storms = new Storms(globe, map);

    this.playButton = button({ class: 'weather-play' }, [], () => this.sky.play(!this.sky.playing));
    this.when = el('strong', { class: 'weather-when num' });
    this.age = el('span', { class: 'weather-age' });
    this.latest = button({ class: 'weather-latest', title: 'Go to the latest picture' }, ['Latest'], () => this.sky.seek(Infinity));
    this.scoreButton = button({ class: 'weather-score', 'aria-expanded': 'false', 'aria-controls': 'weather-panel' }, [], () => this.showPanel(this.panel.hidden));
    // In minutes from the first picture, so that it moves without jumps.
    this.slider = el('input', { type: 'range', class: 'weather-slider', min: '0', max: '1440', step: '1', 'aria-label': 'Time of the weather shown' });
    this.slider.addEventListener('pointerdown', () => {
      this.dragging = true;
      this.sky.hold(true);
    });
    this.slider.addEventListener('input', () => {
      this.fill();
      this.sky.seek(this.nearest(Number(this.slider.value)));
    });
    // The browser only speaks of a change where there was one, and it may have been let go where it was.
    for (const end of ['change', 'pointerup', 'pointercancel']) {
      this.slider.addEventListener(end, () => {
        this.dragging = false;
        this.sky.hold(false);
        if (!this.sky.playing && this.sky.target) this.showTime(this.sky.target);
      });
    }
    this.slider.addEventListener('keydown', (e) => {
      const by = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, PageDown: -6, PageUp: 6, Home: -Infinity, End: Infinity }[e.key];
      if (by === undefined) return;
      e.preventDefault();
      e.stopPropagation();
      this.sky.seek(this.sky.times.indexOf(this.sky.target) + by);
    });
    this.marks = el('div', { class: 'weather-marks num', 'aria-hidden': 'true' });
    this.here = el('span', { class: 'weather-here' });
    const part = (name: 'rain' | 'cloud', label: string, key: HTMLElement[]) =>
      button({ class: `weather-key weather-key-${name}`, 'aria-pressed': 'true', title: `Show or hide ${name}` }, [label, ...key], (e) => {
        this.parts[name] = !this.parts[name];
        (e.currentTarget as HTMLElement).setAttribute('aria-pressed', String(this.parts[name]));
        globe.sky.set({ [`${name}Shown`]: this.parts[name] ? 1 : 0 });
      });

    this.panel = el('div', { id: 'weather-panel', class: 'menu weather-panel', role: 'group', 'aria-label': 'How accurate the weather is', hidden: 'hidden' });
    this.root = el('section', { class: 'weather', 'aria-label': 'Weather', hidden: 'hidden' }, [
      this.panel,
      el('div', { class: 'weather-top' }, [
        this.playButton,
        el('div', { class: 'weather-time' }, [this.when, this.age]),
        this.latest,
        this.scoreButton,
      ]),
      el('div', { class: 'weather-line' }, [this.slider, this.marks]),
      el('div', { class: 'weather-foot' }, [
        part('rain', 'Rain', [el('span', { class: 'weather-ramp', 'aria-hidden': 'true' }), el('span', { class: 'weather-ends', text: 'light to violent' })]),
        part('cloud', 'Cloud', [el('span', { class: 'weather-cloud', 'aria-hidden': 'true' })]),
        this.here,
      ]),
    ]);
    slot.append(this.root);

    toggle.addEventListener('click', () => this.set(!this.on));
    document.addEventListener('pointerdown', (e) => {
      if (!this.root.contains(e.target as Node)) this.showPanel(false);
    });
    this.root.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || this.panel.hidden) return;
      e.stopPropagation();
      this.showPanel(false);
      this.scoreButton.focus();
    });
    // "20 minutes ago" gets older by itself.
    window.setInterval(() => {
      if (this.on && !document.hidden) this.render();
    }, 30_000);
  }

  get shown(): boolean {
    return this.on;
  }

  set(on: boolean, byReader = true): void {
    if (this.on === on) return;
    this.on = on;
    const { globe, map, toggle } = this.options;
    if (byReader) this.options.onTurned(on);
    toggle.setAttribute('aria-pressed', String(on));
    this.root.hidden = !on;
    map.toggleAttribute('data-weather', on);
    globe.setWeather(on);
    if (on) void this.sky.start();
    else {
      this.showPanel(false);
      this.sky.stop();
      this.storms.show([], null);
    }
    this.render();
  }

  /** The view has moved. What is said about it follows once it rests. */
  look(view: { lon: number; lat: number; height: number; metresPerPixel: number }): void {
    this.view = view;
    this.sky.approach(view.metresPerPixel / 1000 / window.devicePixelRatio);
    if (!this.on || this.judging) return;
    this.judging = window.setTimeout(() => {
      this.judging = undefined;
      if (this.on) this.judge();
    }, 300);
  }

  // -------------------------------------------------------------------------

  private nearest(minutes: number): number {
    const { times } = this.sky;
    const at = (times[0] ?? 0) + minutes * 60_000;
    let best = 0;
    times.forEach((t, i) => {
      if (Math.abs(t - at) < Math.abs(times[best]! - at)) best = i;
    });
    return best;
  }

  /** Called many times a second while it plays, so it only writes what moves. */
  private showTime(time: number | null): void {
    this.options.globe.setTime(time === null || time === this.sky.newest ? null : time);
    if (time === null) return;
    const { times, newest } = this.sky;
    if (!this.dragging) {
      // Only while it plays does it go along with the picture. Let go, it stays
      // where it was put, and the picture comes to it.
      this.slider.value = String(((this.sky.playing ? time : this.sky.target || time) - times[0]!) / 60_000);
      this.fill();
    }
    // Between two pictures the clock runs, but not by the minute.
    const at = this.sky.playing ? Math.round(time / 600_000) * 600_000 : this.sky.target || time;
    const text = `${weekday(at)} ${clockTime(at)}`;
    if (this.when.textContent !== text) this.when.textContent = text;
    const age = at >= newest ? `latest, ${ago(newest)}` : ago(at);
    if (this.age.textContent !== age) {
      this.age.textContent = age;
      this.slider.setAttribute('aria-valuetext', `${text}, ${age}`);
    }
    this.storms.show(this.sky.index?.storms ?? [], time);
  }

  private fill(): void {
    const { value, max } = this.slider;
    this.slider.style.setProperty('--at', `${(Number(value) / Math.max(1, Number(max))) * 100}%`);
  }

  private render(): void {
    if (!this.on) return;
    const { sky } = this;
    const { times, playing, problem, visible } = sky;
    this.root.toggleAttribute('data-waiting', !times.length);
    const label = playing ? 'Pause' : 'Play the last day';
    if (this.playButton.title !== label) {
      this.playButton.title = label;
      this.playButton.setAttribute('aria-label', label);
      this.playButton.replaceChildren(icon(playing ? PAUSE : PLAY));
    }
    this.playButton.disabled = times.length < 2;
    this.slider.disabled = times.length < 2;
    this.latest.hidden = !times.length || sky.target === sky.newest;
    if (!times.length) {
      this.when.textContent = '';
      this.age.textContent = problem ?? 'Fetching the satellite pictures.';
      this.scoreButton.hidden = true;
      return;
    }
    const first = times[0]!;
    const span = Math.max(1, (sky.newest - first) / 60_000);
    if (Number(this.slider.max) !== span) this.slider.max = String(span);
    this.drawMarks(first, span);
    if (visible !== null && !playing) this.showTime(sky.target);
    if (problem) this.age.textContent = problem;
    this.judge();
  }

  /** Every six hours on the reader's clock, with the day where a new one begins. */
  private drawMarks(first: number, span: number): void {
    const mark = new Date(first);
    mark.setHours(Math.ceil((mark.getHours() + (mark.getMinutes() ? 0.5 : 0)) / 6) * 6, 0, 0, 0);
    const key = `${mark.getTime()}/${first}/${span}`;
    if (this.marks.dataset.key === key) return;
    this.marks.dataset.key = key;
    this.marks.replaceChildren();
    for (let at = mark.getTime(); at <= first + span * 60_000; at += 6 * HOUR) {
      const place = ((at - first) / 60_000 / span) * 100;
      const text = new Date(at).getHours() === 0 ? weekday(at) : clockTime(at);
      // One at the very end would run off it.
      if (place < 97) this.marks.append(el('span', { style: `left:${place.toFixed(2)}%`, text }));
    }
  }

  // -------------------------------------------------------------------------
  // How far to trust it
  // -------------------------------------------------------------------------

  private showPanel(on: boolean): void {
    if (this.panel.hidden === !on) return;
    this.panel.hidden = !on;
    this.scoreButton.setAttribute('aria-expanded', String(on));
    if (!on) return;
    this.options.makeRoom();
    this.judge();
  }

  private judge(): void {
    const box: Box | null = this.options.globe.inView();
    const score = this.sky.score(box);
    this.scoreButton.hidden = !score;
    this.readHere();
    if (!score) return;
    const text = `${score.total}/${score.band}`;
    if (this.scoreButton.dataset.key !== text) {
      this.scoreButton.dataset.key = text;
      this.scoreButton.setAttribute('aria-label', `Accuracy ${score.total} out of 100, ${score.band}. Show why.`);
      this.scoreButton.replaceChildren(
        el('span', { class: 'weather-score-label', text: 'Accuracy' }),
        el('strong', { class: 'num', text: String(score.total) }),
        el('span', { class: 'weather-score-band', text: score.band }),
        icon('M4 10l4-4 4 4'),
      );
    }
    if (this.panel.hidden) return;
    const world = box && this.sky.score(null);
    const late = this.sky.index?.late ?? [];
    this.panel.replaceChildren(
      el('div', { class: 'score-head' }, [
        el('span', { class: 'score num', text: String(score.total) }),
        el('span', { class: 'band', text: score.band }),
        el('span', { class: 'score-note', text: box ? 'out of 100, for the part of the world in view' : 'out of 100, for the whole world' }),
      ]),
      el('p', { class: 'detail weather-rule', text: `${score.summary}${world ? ` The whole world has ${world.total}.` : ''}` }),
      el('div', { class: 'score-parts' }, score.parts.map((p) =>
        el('div', { class: 'score-part' }, [
          el('div', { class: 'score-part-top' }, [el('span', { text: p.label }), el('span', { class: 'pts num', text: `${p.points} of ${p.max}` })]),
          el('div', { class: 'meter' }, [el('span', { style: `width:${Math.round((p.points / p.max) * 100)}%` })]),
          el('div', { class: 'detail', text: p.detail }),
        ]),
      )),
      el('p', { class: 'detail weather-notes', text: 'The score is for rain. Satellites often miss snow, as cold ground looks the same to them. Cloud is seen directly, on the hour, and blended in between. A storm is placed by its last official report.' }),
      ...(late.length ? [el('p', { class: 'detail', text: `Not arriving at the moment: ${late.map((l) => (l.what === 'airports' ? 'airport reports' : l.what)).join(', ')}.` })] : []),
      el('p', { class: 'detail' }, [
        'From ',
        el('a', { href: 'https://registry.opendata.aws/noaa-ghe/', target: '_blank', rel: 'noopener' }, ['NOAA rain']),
        ', ',
        el('a', { href: 'https://registry.opendata.aws/noaa-gmgsi/', target: '_blank', rel: 'noopener' }, ['cloud']),
        ' and ',
        el('a', { href: 'https://aviationweather.gov/', target: '_blank', rel: 'noopener' }, ['airport reports']),
        ', altered by World Pulse. Not a forecast, and not for safety.',
      ]),
    );
    // It opens upwards, and the map may be getting taller for it.
    this.fitPanel();
    window.setTimeout(() => this.fitPanel(), 400);
  }

  private fitPanel(): void {
    this.panel.style.maxHeight = `${this.options.slot.offsetTop - 16}px`;
  }

  /** What it is doing in the middle of the map, for whoever cannot go by colour. */
  private readHere(): void {
    const { lon, lat, height } = this.view;
    const sky = height < READ_BELOW ? this.sky.at(lon, lat) : null;
    let text = '';
    if (sky) {
      const word = sky.rain ? rainWord(sky.rain) : null;
      const cover = sky.cloud > 0.6 ? 'thick cloud' : sky.cloud > 0.2 ? 'some cloud' : 'little or no cloud';
      text = `Middle of the map: ${word ? `${word.toLowerCase()}, about ${sky.rain < 1 ? sky.rain.toFixed(1) : Math.round(sky.rain)} mm an hour` : `no rain, ${cover}`}`;
    }
    if (this.here.textContent !== text) this.here.textContent = text;
  }
}

// ---------------------------------------------------------------------------

const COMPASS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
const compass = (degrees: number): string => COMPASS[Math.round(degrees / 45) % 8]!;

/** Tropical storms by name, each with the line it has come along. */
class Storms {
  private readonly root = el('div', { class: 'storms' });
  private readonly lines = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  private readonly shown = new Map<string, { storm: Storm; at: StormPoint; node: HTMLElement; line: SVGPathElement; card: HTMLElement }>();
  private open: string | null = null;

  constructor(private readonly globe: Globe, map: HTMLElement) {
    this.lines.setAttribute('aria-hidden', 'true');
    this.root.append(this.lines);
    // Under everything else that lies over the map.
    map.querySelector('#arrivals')!.before(this.root);
    globe.onFrame(() => this.place());
    document.addEventListener('pointerdown', (e) => {
      if (this.open && !this.root.contains(e.target as Node)) this.toggle(null);
    });
  }

  show(storms: Storm[], time: number | null): void {
    const seen = new Set<string>();
    for (const storm of time === null ? [] : storms) {
      const at = stormAt(storm, time!);
      if (!at) continue;
      seen.add(storm.id);
      const there = this.shown.get(storm.id) ?? this.add(storm);
      const changed = there.at.at !== at.at || there.storm !== storm;
      there.storm = storm;
      there.at = at;
      if (changed) this.describe(storm.id);
    }
    for (const [id, { node, line }] of this.shown) {
      if (seen.has(id)) continue;
      node.remove();
      line.remove();
      this.shown.delete(id);
      if (this.open === id) this.open = null;
    }
    this.place();
  }

  private add(storm: Storm) {
    const card = el('div', { class: 'storm-card menu', hidden: 'hidden' });
    const node = el('div', { class: 'storm' }, [
      button({ class: 'storm-name', 'aria-expanded': 'false', 'aria-label': `${storm.kind} ${storm.name}` }, [
        // The sign for a cyclone on weather charts everywhere.
        icon('M8 5.4a2.6 2.6 0 1 0 0 5.2 2.6 2.6 0 0 0 0-5.2zM12.6 1.6C8 1.4 3.6 3.4 3.6 8M3.4 14.4c4.6.2 9-1.8 9-6.4'),
        el('span', { text: storm.name }),
      ], () => this.toggle(this.open === storm.id ? null : storm.id)),
      card,
    ]);
    node.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || !this.open) return;
      e.stopPropagation();
      this.toggle(null);
    });
    const line = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    this.lines.append(line);
    this.root.append(node);
    const entry = { storm, at: storm.track[0]!, node, line, card };
    this.shown.set(storm.id, entry);
    this.describe(storm.id);
    return entry;
  }

  private toggle(id: string | null): void {
    this.open = id;
    for (const [key, { node, card }] of this.shown) {
      card.hidden = key !== id;
      node.toggleAttribute('data-open', key === id);
      node.querySelector('button')!.setAttribute('aria-expanded', String(key === id));
    }
  }

  private describe(id: string): void {
    const { storm, at, card } = this.shown.get(id)!;
    card.replaceChildren(
      el('strong', { text: `${storm.kind} ${storm.name}` }),
      el('span', { text: `Winds of ${at.wind} km/h${at.pressure ? `, pressure ${at.pressure} hPa` : ''}` }),
      el('span', { text: at.speed ? `Moving ${compass(at.heading)} at ${at.speed} km/h` : 'Hardly moving' }),
      el('span', { class: 'detail', text: `Reported ${ago(at.at)}. The line is where it has been in the last day.` }),
    );
  }

  private place(): void {
    if (!this.shown.size) return;
    const { clientWidth: w, clientHeight: h } = this.root;
    for (const { storm, at, node, line } of this.shown.values()) {
      const p = this.globe.project([at.lon, at.lat]);
      const visible = p !== null && p.x > 0 && p.y > 0 && p.x < w && p.y < h;
      node.style.visibility = visible ? 'visible' : 'hidden';
      let path = '';
      if (visible) {
        node.style.transform = `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px)`;
        node.toggleAttribute('data-left', p.x > w - 250);
        node.toggleAttribute('data-up', p.y > h - 300);
        const been = storm.track.filter((t) => t.at < at.at || t === at).map((t) => this.globe.project([t.lon, t.lat]));
        path = [...been, p].flatMap((q) => (q ? [`${q.x.toFixed(1)} ${q.y.toFixed(1)}`] : [])).join('L');
      }
      line.setAttribute('d', path && `M${path}`);
    }
  }
}
