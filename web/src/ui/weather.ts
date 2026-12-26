import { rainWord, type Box } from '../../../shared/weather';
import type { Globe } from '../globe';
import { Sky } from '../sky';
import { ago, ahead, button, el, icon } from './dom';
import type { Storms } from './storms';

/** Closer than this, what the weather is in the middle of the map can be put in words. */
const READ_BELOW = 6_000_000;
const HOUR = 3_600_000;
/** What a time or a day takes along the line, in points. Closer together than this they could not be read. */
const MARK_WIDTH = 64;
const NOW_WIDTH = 34;

const PLAY = 'M5 3.2 12.6 8 5 12.8z';
const PAUSE = 'M4.6 3.2h2.2v9.6H4.6zM9.2 3.2h2.2v9.6H9.2z';

const clockTime = (at: number): string => new Date(at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
const weekday = (at: number): string => new Date(at).toLocaleDateString(undefined, { weekday: 'short' });
export interface WeatherOptions {
  globe: Globe;
  map: HTMLElement;
  /** Which are shown where they were at the time looked at. */
  storms: Storms;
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
 * back through the last day and on through the next three, and how far to trust it.
 */
export class Weather {
  readonly root: HTMLElement;
  private readonly sky: Sky;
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
    const { globe, slot, toggle, reducedMotion } = options;
    this.sky = new Sky({
      layer: globe.sky,
      reducedMotion,
      onTime: (time) => this.showTime(time),
      onChange: () => this.render(),
    });

    this.playButton = button({ class: 'weather-play' }, [], () => this.sky.play(!this.sky.playing));
    this.when = el('strong', { class: 'weather-when num' });
    this.age = el('span', { class: 'weather-age' });
    this.latest = button({ class: 'weather-latest', title: 'Go to the latest picture', 'aria-label': 'Back to now' }, ['Now'], () => this.sky.latest());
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
      this.options.storms.at(null);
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
    this.root.toggleAttribute('data-ahead', time !== null && this.sky.isAhead(this.sky.playing ? time : this.sky.target || time));
    if (time === null) return;
    const { times, newest } = this.sky;
    if (!this.dragging) {
      // Only while it plays does it go along with the picture. Let go, it stays
      // where it was put, and the picture comes to it.
      this.slider.value = String(((this.sky.playing ? time : this.sky.target || time) - times[0]!) / 60_000);
      this.fill();
    }
    // Between two pictures the clock runs, but not by the minute, and where they are hours apart not by minutes at all.
    const step = this.sky.isAhead(time) ? HOUR : HOUR / 6;
    const at = this.sky.playing ? Math.round(time / step) * step : this.sky.target || time;
    const text = `${weekday(at)} ${clockTime(at)}`;
    if (this.when.textContent !== text) this.when.textContent = text;
    const age = this.sky.isAhead(at) ? `forecast, ${ahead(at)}` : at === newest || time === newest ? `latest, ${ago(newest)}` : ago(at);
    if (this.age.textContent !== age) {
      this.age.textContent = age;
      this.slider.setAttribute('aria-valuetext', `${text}, ${age}`);
    }
    this.options.storms.at({ storms: this.sky.index?.storms ?? [], time });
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
    const label = playing ? 'Pause' : 'Play';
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
    const span = Math.max(1, (times.at(-1)! - first) / 60_000);
    if (Number(this.slider.max) !== span) this.slider.max = String(span);
    this.drawMarks(first, span, sky.isAhead(times.at(-1)!) ? sky.newest : null);
    if (visible !== null && !playing) this.showTime(sky.target);
    if (problem) this.age.textContent = problem;
    this.judge();
  }

  /**
   * Every six hours on the reader's clock, or as many as there is room for, with
   * the day where a new one begins. Where what was seen ends and the forecast
   * begins it says so.
   */
  private drawMarks(first: number, span: number, turn: number | null): void {
    const wide = this.marks.clientWidth || 280;
    const hours = [6, 12, 24].find((h) => (h * 60 * wide) / span >= MARK_WIDTH) ?? 24;
    const mark = new Date(first);
    mark.setHours(Math.ceil((mark.getHours() + (mark.getMinutes() ? 0.5 : 0)) / hours) * hours, 0, 0, 0);
    const key = `${mark.getTime()}/${first}/${span}/${turn}/${hours}`;
    if (this.marks.dataset.key === key) return;
    this.marks.dataset.key = key;
    this.marks.replaceChildren();
    const share = (at: number): number => ((at - first) / 60_000 / span) * 100;
    this.root.style.setProperty('--turn', `${turn === null ? 100 : share(turn)}%`);
    if (turn !== null) this.marks.append(el('span', { class: 'weather-now', style: `left:${share(turn).toFixed(2)}%` }, [el('span', { text: 'Now' })]));
    // By the calendar and not by adding hours, as a day may have 23 of them or 25.
    for (; mark.getTime() <= first + span * 60_000; mark.setHours(mark.getHours() + hours)) {
      const at = mark.getTime();
      const text = mark.getHours() === 0 ? weekday(at) : clockTime(at);
      // At the very end it would be under the handle.
      if (share(at) >= 97) continue;
      const off = turn === null ? Infinity : ((at - turn) / 60_000 / span) * wide;
      if (off >= 0 && off < NOW_WIDTH) continue;
      const hidden = off < 0 && off > -NOW_WIDTH;
      this.marks.append(el('span', { style: `left:${share(at).toFixed(2)}%` }, hidden ? [] : [el('span', { text })]));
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
    const coming = this.sky.visible !== null && this.sky.isAhead(this.sky.visible) ? this.sky.index?.ahead : null;
    const link = (href: string, text: string) => el('a', { href, target: '_blank', rel: 'noopener' }, [text]);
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
      el('p', { class: 'detail weather-notes', text: coming
        ? 'The score is for rain. The forecast knows the weather only every 28 km, so showers are rougher in it than in what satellites see, and it has light rain that they miss. Snow is drawn as the water in it. Cloud is what satellites would then see.'
        : 'The score is for rain. Satellites often miss snow, as cold ground looks the same to them. Cloud is seen directly, on the hour, and blended in between. A storm is placed by its last official report.' }),
      ...(late.length ? [el('p', { class: 'detail', text: `Not arriving at the moment: ${late.map((l) => ({ airports: 'airport reports', forecast: 'the newest forecast' } as Record<string, string>)[l.what] ?? l.what).join(', ')}.` })] : []),
      el('p', { class: 'detail' }, coming ? [
        'From NOAA’s ',
        link('https://registry.opendata.aws/noaa-gfs-bdp-pds/', 'Global Forecast System'),
        `, started ${weekday(coming.run)} ${clockTime(coming.run)}, and `,
        link('https://aviationweather.gov/', 'airport reports'),
        ', altered by World Pulse. Not for safety: for that, go by your weather service.',
      ] : [
        'From ',
        link('https://registry.opendata.aws/noaa-ghe/', 'NOAA rain'),
        ', ',
        link('https://registry.opendata.aws/noaa-gmgsi/', 'cloud'),
        ' and ',
        link('https://aviationweather.gov/', 'airport reports'),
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
