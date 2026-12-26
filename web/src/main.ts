// Cesium resolves its workers and assets against this at runtime. It must be
// set before the engine is imported, which is why it leads the file.
window.CESIUM_BASE_URL = CESIUM_BASE_URL;

import './styles/base.css';
import './styles/layout.css';
import './styles/components.css';

import type { ImagerySource } from './globe';
import { type AnyGlobe, noGlobe, sayWhy } from './no-globe';
import { Steady } from './steady';
import { api, subscribeLive, ApiError, type AppMeta, type Place, type Quake, type StoryView } from './api';
import { Model, type Change, type City } from './model';
import { Finder } from './find';
import { countryName } from './names';
import { Hazards } from './hazards';
import { Store, storyFilter, toApiQuery, type AppState } from './state';
import { now, setServerTime } from './clock';
import { DeviceAlerts } from './alerts';
import { alertsOffered, introduced, layers, type Shown, sides, type Sides, startVisit, Watchlist, weatherOn } from './prefs';
import type { Fire } from '../../shared/hazards';
import { PLACE_HOURS, placeKey, type StatusId } from '../../shared/live';
import { $, ago, button, el, FLAME, icon, refreshTimes, timeAgo } from './ui/dom';
import { Arrivals, type Scene } from './ui/arrivals';
import { CountriesView, storiesToday } from './ui/countries';
import { FeedView } from './ui/feed';
import { CountryPanel } from './ui/panel';
import { Rounds } from './ui/rounds';
import { Scale } from './ui/scale';
import { installSearch } from './ui/search';
import { Sheet } from './ui/sheet';
import { alertsToggle, LiveStatus, renderMarkets } from './ui/status';
import { Storms } from './ui/storms';
import { shareButton } from './ui/share';
import { announce, toast } from './ui/toast';
import type { StoryContext } from './ui/story';
import type { Weather } from './ui/weather';

declare global {
  interface Window {
    CESIUM_BASE_URL: string;
  }
}

/**
 * Application shell.
 *
 * Two things change what is on screen: the reader, through the store, which
 * is mirrored in the URL; and the news, through the model, which the live
 * connection keeps current. This file connects both to the views and holds no
 * state of its own beyond which country is being loaded.
 */

const TITLE = document.title;
/** A quake this strong is worth interrupting for. */
const MAJOR_QUAKE = 6;
/** Countries that get a dot. One for every country would be confetti. */
const MOST_PINS = 45;

/** Below this height, in metres, the cities in the news are fetched: a little before their dots show. */
const CITIES_FROM = 4.6e6;

/** Arrow keys move the globe when nothing else has the focus. */
const PAN: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };

const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const small = window.matchMedia('(max-width: 900px)');

/** Only phones and tablets end a page for the room it takes. */
const steady = new Steady(window.matchMedia('(pointer: coarse)').matches);
/** The engine is most of what there is to load, so it is asked for at once, and not at all where it is not wanted. */
const engine = steady.less === 2 ? null : import('./with-globe').catch(() => null);

async function boot(): Promise<void> {
  const app = $('#app');
  const lastVisit = startVisit(now);
  const store = new Store();
  const status = new LiveStatus();

  // The button is there before the globe is, and a press on it is not lost.
  const cloudButton = $('#weather-toggle');
  let askedForWeather: boolean | null = null;
  const askEarly = () => {
    askedForWeather = cloudButton.getAttribute('aria-pressed') !== 'true';
    cloudButton.setAttribute('aria-pressed', String(askedForWeather));
  };
  cloudButton.addEventListener('click', askEarly);

  // So is the search box, and it answers from the start. What is chosen is
  // opened once there is something to open it on.
  let ready = false;
  let chosen = null as { run: () => void; said: () => void } | null;
  const whenReady = (what: string, run: () => void) => {
    if (ready) return run();
    chosen?.said();
    chosen = { run, said: toast(`Opening ${what}`, { key: 'opening', ms: 120_000 }) };
  };
  let newsOf = (_iso2: string): number => 0;
  let searching = (_busy: boolean): void => {};
  const search = installSearch({
    // The countries people read about go first.
    finder: new Finder((iso2) => newsOf(iso2)),
    onCountry: (iso2) => whenReady(countryName(iso2), () => open(iso2)),
    onPlace: (place) => whenReady(place.name, () => openPlace(place)),
    onHeadlines: (q) => whenReady(`headlines containing “${q}”`, () => {
      store.set({ search: q, country: null }, true);
      showTab('latest');
    }),
    onBusy: (busy) => searching(busy),
  });

  const watchlist = new Watchlist(() => {
    countriesView.render(model.countries);
    panel.refreshStar();
    if (store.get().watching) void model.load({ feed: true });
    alerts.sync();
    offerAlerts();
  });
  const model = new Model(() => store.get(), () => watchlist.all, onNews);
  newsOf = (iso2) => model.countries.get(iso2)?.newsCount24h ?? 0;
  // Asked now, so that the news travels while the engine does and the globe is built.
  let build = (): void => {};
  const loaded = model.load(undefined, new Promise<void>((done) => (build = done)));

  let meta: AppMeta;
  try {
    meta = await api.meta();
  } catch (err) {
    status.setReachable(false);
    chosen?.said();
    toast(`The server could not be reached: ${(err as Error).message}`, {
      kind: 'error',
      ms: 3_600_000,
      action: { label: 'Reload', run: () => window.location.reload() },
    });
    return;
  }
  const kit = await engine;

  // -------------------------------------------------------------------------
  // Model and views
  // -------------------------------------------------------------------------

  const alerts = new DeviceAlerts(() => watchlist.all, () => alertsSwitch.render());
  const alertsSwitch = alertsToggle(alerts, (why) => toast(why, { key: 'alerts', ms: 20_000 }));
  /** Said once, with the first country watched: that is when it can mean something. */
  const offerAlerts = () => {
    const [first] = watchlist.all;
    if (!first || document.hidden || alertsOffered.get() || !['off', 'install'].includes(alerts.state)) return;
    alertsOffered.set();
    toast(`Watching ${nameOf(first)}. This device can tell you about big news there.`, {
      key: 'alerts', ms: 12_000, action: { label: 'Alert me', run: alertsSwitch.press },
    });
  };

  const nameOf = (iso2: string) => model.countries.get(iso2)?.name ?? countryName(iso2);
  const open = (iso2: string) => store.set({ country: iso2 }, true);
  const close = () => store.set({ country: null }, true);
  /** The city asked for last. The address only says where it is. */
  let asked: Place | null = null;
  /** What is being opened was picked on the globe, so the reader is there and the view is theirs. */
  let there = false;
  /** The same of what is open. Closing it then leaves the view alone too. */
  let stayed = false;
  const stay = (change: () => void) => {
    there = true;
    change();
    there = false;
  };
  const openPlace = (place: Place) => {
    const key = placeKey(place);
    asked = place;
    // Asked for again after wandering off: it is only a matter of going back.
    if (store.get().country === place.iso2 && store.get().place === key) {
      if (!there) globe.visit(place);
    } else store.set({ country: place.iso2, place: key }, true);
  };
  /** Every city in the news, by its `placeKey`. */
  let cities: ReadonlyMap<string, City> = new Map();
  /** Where a story happened, as exactly as is known. */
  const sceneOf = (s: StoryView): Scene | null => {
    const country = s.countries.map((c) => model.countries.get(c)).find(Boolean);
    const { place } = s;
    if (!place) return country ? { iso2: country.iso2, at: country.centroid, name: country.name, open: () => open(country.iso2) } : null;
    const home = nameOf(place.iso2);
    return { iso2: place.iso2, at: [place.lon, place.lat], name: place.name === home ? home : `${place.name}, ${home}`, open: () => openPlace(place) };
  };
  // A story under the pointer lights up its country, so the list and the globe
  // read as one thing. It waits a moment: a pointer crossing the list is not
  // asking about everything it passes.
  let considering: number | undefined;
  const onConsider = (story: StoryView | null) => {
    window.clearTimeout(considering);
    considering = window.setTimeout(() => {
      const scene = story && sceneOf(story);
      globe.point(scene ? { iso2: scene.iso2 } : null, false);
      if (scene && !store.get().country && !globe.project(scene.at)) globe.turnTowards(scene.at);
    }, story ? 220 : 60);
  };
  const context: StoryContext = { countryName: nameOf, onOpenCountry: open, onOpenPlace: openPlace, onConsider };

  const feed = new FeedView($('#latest'), store, meta, lastVisit, context);
  const countriesView = new CountriesView(
    $('#countries'),
    store,
    meta,
    watchlist,
    open,
    alertsSwitch.node,
  );
  /** What the open country's news is narrowed to. None is all of it. */
  let topics: string[] = [];
  const panel = new CountryPanel($('#country'), watchlist, context, meta.categories, (chosen) => {
    topics = chosen;
    const iso2 = store.get().country;
    if (iso2) void loadCountry(iso2);
  }, () => store.set({ place: null }, true), close);
  $('#today').textContent = new Date(now()).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });

  const sheet = new Sheet(app, $('#sheet-head'));
  const showTab = installTabs(app, sheet, feed);
  $('#sheet-share').append(shareButton('Share this page', () => feed.shared));

  // Stepping from one to the next is one visit: Back leaves it, not each stop.
  const rounds = new Rounds(meta.categories, (iso2, about) => {
    if (iso2 !== store.get().country) store.set({ country: iso2 }, store.get().country === null);
    else frame(iso2);
    // The page opened on the feed's topics, and this is asked for by name.
    if (about.join() !== topics.join()) {
      topics = about;
      void loadCountry(iso2);
    }
  });
  $('#map').append(rounds.root);
  const scale = new Scale();
  // Before the hint, which makes way for it.
  $('#hint').before(scale.root);

  let weather: Weather | null = null;
  /** The weather's bar goes in here once there is a globe for it. */
  const weatherSlot = el('div', { class: 'weather-slot' });
  $('#map').append(weatherSlot);
  const again = { label: 'Try the globe again', run: () => steady.again() };
  const withGlobe = (): InstanceType<NonNullable<typeof kit>['Globe']> | null => {
    if (steady.less === 2) sayWhy(app, $('#map'), 'This device closed the page twice with the globe on, so it is off for now. The news works without it.', again);
    else if (!kit) sayWhy(app, $('#map'), 'The globe could not be loaded. The news works without it.', again);
    if (!kit) return null;
    try {
      return new kit.Globe({
        container: $('#globe'),
        credits: $('#credits'),
        lowDetail: small.matches,
        light: steady.less > 0,
        reducedMotion,
        imagery: meta.imagery.active as ImagerySource,
        onPickCountry: (iso2) => {
          hideEvent();
          const { country, place } = store.get();
          // The ground round a city: back to its country's news, from where the reader is.
          if (iso2 && iso2 === country && place) stay(() => store.set({ place: null }, true));
          else if (iso2) open(iso2);
          else if (country) close();
        },
        onPickPlace: (key) => {
          hideEvent();
          const city = cities.get(key);
          if (city) stay(() => openPlace(city.place));
        },
        onPickQuake: showQuake,
        onPickFire: showFire,
        onHover: showHover,
        onImageryError: () => $('#credits').setAttribute('data-fallback', ''),
        over: [scale.root, $('.map-tools'), rounds.root, weatherSlot],
        onView: (view) => {
          scale.show(view);
          weather?.look(view);
          if (view.height < CITIES_FROM) model.approach();
        },
        onStopped: () => {
          // Taken away while the reader was elsewhere, it is simply there again when they are back.
          if (document.hidden) document.addEventListener('visibilitychange', () => window.location.reload(), { once: true });
          else sayWhy(app, $('#map'), 'The globe has stopped. The news works without it.', { label: again.label, run: () => steady.easier() });
        },
      });
    } catch (err) {
      console.error(err);
      sayWhy(app, $('#map'), 'This browser cannot draw the globe. The news works without it.');
      return null;
    }
  };
  const whole = withGlobe();
  const globe: AnyGlobe = whole ?? noGlobe();
  if (whole && steady.ended) {
    toast('This device closed the page a moment ago, so the globe is now drawn more simply.', { key: 'lighter', ms: 12_000, action: { label: 'Draw it in full', run: again.run } });
  }
  /** Those inside the filters, as on the globe. */
  const renderRounds = () => {
    const { country, statuses, regions } = store.get();
    rounds.render(
      [...model.countries.values()].filter(
        (c) => (!statuses.length || statuses.includes(c.status)) && (!regions.length || (c.continent !== null && regions.includes(c.continent))),
      ),
      country,
    );
  };
  const frame = (iso2: string) => {
    const row = model.countries.get(iso2);
    if (row) globe.flyTo(row.bbox, row.centroid);
  };
  const arrivals = new Arrivals($('#arrivals'), globe, [rounds.root, weatherSlot, $('.map-tools'), $('#side-left'), $('#side-right')]);
  const storms = whole && new Storms(whole, $('#map'));
  const hazards = new Hazards(() => {
    storms?.set(hazards.storms);
    globe.setFires(hazards.fires, now());
    $('#storm-count').textContent = String(hazards.storms.length);
    $('#fire-count').textContent = String(hazards.fires.length);
  });
  installMapTools(globe, storms);
  cloudButton.removeEventListener('click', askEarly);
  if (whole && storms && kit?.skySupported()) {
    const makeRoom = () => {
      if (small.matches && sheet.position !== 'low') sheet.set('low');
    };
    weather = new kit.Weather({
      globe: whole, storms, map: $('#map'), slot: weatherSlot, toggle: cloudButton, reducedMotion, makeRoom,
      onTurned: (on) => {
        weatherOn.set(on);
        // On a phone the news takes half the screen, and this is asking for the globe.
        if (on) makeRoom();
        else if (small.matches && sheet.position === 'low') sheet.set('half');
      },
    });
    // It is as much again to draw, so it waits to be asked for where that was too much.
    weather.set(askedForWeather ?? (weatherOn.get() && steady.less === 0), askedForWeather !== null);
  } else cloudButton.hidden = true;

  // -------------------------------------------------------------------------
  // News arriving
  // -------------------------------------------------------------------------

  let unread = 0;
  const retitle = () => {
    const iso2 = store.get().country;
    document.title = `${unread ? `(${unread}) ` : ''}${iso2 && model.countries.has(iso2) ? `${nameOf(iso2)} — World Pulse` : TITLE}`;
  };

  function onNews(change: Change): void {
    if (change.reloaded) {
      status.setReachable(!model.error);
      if (model.checkedAt) status.setChecked(model.checkedAt, null);
      if (change.countries) void loadPrices();
    }
    if (change.arrived.length) feed.arrive(change.arrived);
    if (change.feed) {
      feed.renderList(model);
    }
    if (change.countries) {
      countriesView.render(model.countries);
      renderRounds();
      globe.setStatuses(statusMap(store.get()));
    }
    if (change.feed || change.countries) setPins();
    if (change.cities || change.countries) setCities();
    if (change.quakes) {
      globe.setQuakes(model.quakes, now());
      $('#quake-count').textContent = String(model.quakes.length);
    }

    if (change.published.length) welcome(change.published, change.arrived);
    if (change.arrived.length) {
      announce(`${change.arrived.length} new ${change.arrived.length === 1 ? 'story' : 'stories'}`);
      if (document.hidden) {
        unread += change.arrived.length;
        retitle();
      }
    }

    // Keep an open country current without touching one nothing happened to.
    const iso2 = store.get().country;
    if (iso2 && (change.reloaded ? change.feed : change.touched.countries.has(iso2) || [...change.touched.ids].some((id) => panel.storyIds.has(id)))) {
      window.clearTimeout(refreshTimer);
      refreshTimer = window.setTimeout(() => void loadCountry(iso2), 250);
    }
  }

  /** Shows new stories on the globe, and speaks up for watched countries. */
  function welcome(published: StoryView[], matching: StoryView[]): void {
    const opened = store.get().country;
    const large = (s: StoryView) => s.outletCount > 1 || s.countries.some((c) => c === opened || watchlist.has(c));
    const placed = matching
      .flatMap((s) => {
        const scene = sceneOf(s);
        return scene ? [{ s, scene, large: large(s) }] : [];
      })
      .sort((a, b) => Number(b.large) - Number(a.large))
      .slice(0, 3);
    // Something is always arriving, so small stories take turns. What a story is
    // about has no say in it: when it had, the map told of nothing but disaster.
    // One on the far side of a globe the reader is holding still does not use up a turn.
    const next = arrivals.telling ? undefined : placed.find((p) => globe.canShow(p.scene.at));
    const told = placed.filter((p) => p.large || p === next);
    for (const p of placed) arrivals.announce(p.s, p.scene, !told.includes(p));
    // Turn to the news only when none of it can be read from here: it is on the
    // far side, or so near the edge that its headline has no room.
    if (told[0] && !told.some((p) => arrivals.legible(p.scene.iso2))) globe.turnTowards(told[0].scene.at);

    const watched = published.filter((s) => s.countries.some((c) => watchlist.has(c)));
    const [first] = watched;
    if (!first) return;
    const iso2 = first.countries.find((c) => watchlist.has(c))!;
    const text = watched.length === 1 ? `${nameOf(iso2)}: ${first.title}` : `${watched.length} new stories from countries you watch`;
    const show = () => (watched.length === 1 ? open(iso2) : store.set({ watching: true, country: null }));
    // While the page is out of sight, the server's alerts speak for it.
    if (!document.hidden && store.get().country !== iso2) {
      toast(text, { kind: 'alert', key: 'watched', action: { label: 'Open', run: show } });
    }
  }

  function setPins(): void {
    const counts = new Map<string, number>();
    for (const s of model.stories) for (const c of s.countries) counts.set(c, (counts.get(c) ?? 0) + 1);
    globe.setPins(
      [...counts]
        .sort((a, b) => b[1] - a[1])
        .slice(0, MOST_PINS)
        .flatMap(([iso2, count]) => {
          const c = model.countries.get(iso2);
          return c ? [{ iso2, centroid: c.centroid, status: c.status, count }] : [];
        }),
    );
  }

  let citiesDrawn = '[]';
  function setCities(): void {
    const all = model.cities();
    cities = new Map(all.map((c) => [c.key, c]));
    const pins = all.map(({ key, place, count }) => ({ key, place, count, status: model.countries.get(place.iso2)?.status ?? ('unknown' as const) }));
    const looks = JSON.stringify(pins);
    if (looks === citiesDrawn) return;
    citiesDrawn = looks;
    globe.setCities(pins);
  }

  /** A country outside the filters loses its colour, never gains a false one. */
  function statusMap(state: AppState): Map<string, StatusId> {
    return new Map(
      [...model.countries.values()].map((c) => {
        const kept =
          (!state.statuses.length || state.statuses.includes(c.status)) &&
          (!state.regions.length || (c.continent !== null && state.regions.includes(c.continent)));
        return [c.iso2, kept ? c.status : 'unknown'];
      }),
    );
  }

  // -------------------------------------------------------------------------
  // The columns beside the globe
  // -------------------------------------------------------------------------

  const shown = sides.get();
  /** The right column is back only for the country that was opened. */
  let lent = false;

  function setSides(next: Partial<Sides>, forCountry = false): void {
    Object.assign(shown, next);
    if (next.right !== undefined) lent = forCountry && next.right;
    // One that is only lent stays hidden on the next visit.
    sides.set({ left: shown.left, right: shown.right && !lent });
    app.dataset.left = shown.left ? 'on' : 'off';
    app.dataset.right = shown.right ? 'on' : 'off';
    for (const [id, on, what, key] of [['#side-left', shown.left, 'countries', '['], ['#side-right', shown.right, 'news', ']']] as const) {
      const text = `${on ? 'Hide' : 'Show'} the ${what}`;
      $(id).setAttribute('aria-expanded', String(on));
      $(id).setAttribute('aria-label', text);
      $(id).title = `${text} (${key})`;
    }
    const alone = !shown.left && !shown.right;
    $('#whole-window').setAttribute('aria-pressed', String(alone));
    $('#whole-window').title = alone ? 'Show the columns again (f)' : 'Only the globe (f)';
  }
  const flipLeft = () => setSides({ left: !shown.left });
  const flipRight = () => setSides({ right: !shown.right });
  const flipBoth = () => {
    const alone = !shown.left && !shown.right;
    setSides({ left: alone, right: alone });
  };
  $('#side-left').addEventListener('click', flipLeft);
  $('#side-right').addEventListener('click', flipRight);
  $('#whole-window').addEventListener('click', flipBoth);
  setSides({});

  // -------------------------------------------------------------------------
  // The open country
  // -------------------------------------------------------------------------

  let refreshTimer: number | undefined;
  let countryRun = 0;
  let opener: HTMLElement | null = null;

  async function loadCountry(iso2: string): Promise<void> {
    const run = ++countryRun;
    const asked = topics;
    const { place } = store.get();
    const filter = { ...storyFilter(store.get(), watchlist.all), countries: [], regions: [], categories: asked, since: PLACE_HOURS, place };
    const filtered =
      filter.sourceTypes.length + filter.outlets.length > 0 ||
      filter.confirmedOnly || filter.minScore !== null || filter.search !== null;
    try {
      const detail = await api.country(iso2, toApiQuery(filter));
      if (run !== countryRun || store.get().country !== iso2) return;
      const fresh = panel.storyIds.size === 0;
      panel.update(detail, asked, filtered);
      if (fresh || detail.place?.name !== said) announce(`${detail.place ? `${detail.place.name}, ` : ''}${detail.country.name}: ${detail.status.status === 'unknown' ? '' : `${detail.status.label}. `}${detail.newsTotal} stories.`);
      said = detail.place?.name;
      const lines = JSON.stringify(detail.lines.map((l) => l.iso2));
      if (lines !== drawn) {
        drawn = lines;
        globe.drawLines(detail.country.centroid, detail.lines);
      }
    } catch (err) {
      if (run !== countryRun) return;
      panel.fail(
        err instanceof ApiError && err.status === 404
          ? 'There is no country with that code.'
          : `This country could not be loaded: ${(err as Error).message}.`,
        () => void loadCountry(iso2),
      );
    }
  }
  let drawn = '';
  /** The city last read out. */
  let said: string | undefined;

  function showCountry(iso2: string | null): void {
    window.clearTimeout(refreshTimer);
    countryRun += 1;
    drawn = '';
    globe.clearLines();
    globe.select(iso2);
    app.toggleAttribute('data-country', iso2 !== null);
    // Covered by the country, so it must not be reachable by Tab either.
    $('#latest').inert = iso2 !== null;
    retitle();

    if (iso2 === null) {
      const hadFocus = $('#country').contains(document.activeElement);
      panel.close();
      if (lent) setSides({ right: false });
      if (!stayed) globe.goHome();
      stayed = false;
      if (hadFocus && opener?.isConnected) opener.focus({ preventScroll: true });
      opener = null;
      return;
    }
    if (!$('#country').contains(document.activeElement)) {
      opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    }
    $('#hint').hidden = true;
    introduced.set();
    if (!shown.right) setSides({ right: true }, true);
    const row = model.countries.get(iso2);
    topics = store.get().categories;
    panel.open(iso2, nameOf(iso2), [row?.capital, row?.continent].filter(Boolean).join(', '));
    showPlace(iso2);
  }

  /** What of the open country is asked for: the news of one city, or all of it. */
  function showPlace(iso2: string): void {
    const { place } = store.get();
    const [lat, lon] = (place ?? '').split(',').map(Number) as [number, number];
    const city = !place ? null : asked && placeKey(asked) === place ? asked : (cities.get(place)?.place ?? null);
    panel.narrow(place ? { key: place, name: city?.name ?? null } : null);
    if (sheet.position === 'low') sheet.set('half');
    stayed = there;
    if (!place) {
      if (!there) frame(iso2);
    } else if (!there || small.matches) {
      // On a phone the page rises over half the map, and the city with it.
      globe.visit(city ?? { name: '', iso2, lon, lat, people: 300 }, there);
    }
    void loadCountry(iso2);
  }

  // -------------------------------------------------------------------------
  // The map
  // -------------------------------------------------------------------------

  const quakeLine = (q: Quake) => `Magnitude ${q.magnitude.toFixed(1)}, ${q.place}`;

  function showQuake(id: string): void {
    const q = model.quakes.find((x) => x.id === id);
    if (!q) return;
    showEvent('Earthquake', [
      el('span', { class: 'event-figure num', text: q.magnitude.toFixed(1) }),
      el('div', {}, [
        el('strong', { text: q.place }),
        el('span', { class: 'detail', text: [`Earthquake, ${timeAgo(q.at)}`, q.depthKm === null ? null : `${Math.round(q.depthKm)} km deep`].filter(Boolean).join(', ') }),
      ]),
    ], [
      ...(q.tsunami ? [el('p', { class: 'detail', text: 'Flagged for tsunami information. Check your local warning centre.' })] : []),
      el('a', { class: 'cite', href: q.url, target: '_blank', rel: 'noopener noreferrer', text: 'USGS event page' }),
    ]);
  }

  const fireLine = (f: Fire) => (f.name ? `${f.name} fire` : 'Large fire');

  function showFire(id: string): void {
    const f = hazards.fires.find((x) => x.id === id);
    if (!f) return;
    showEvent('Fire', [
      el('span', { class: 'event-figure event-flame' }, [icon(FLAME)]),
      el('div', {}, [
        el('strong', { text: fireLine(f) }),
        el('span', { class: 'detail', text: f.place }),
      ]),
    ], [
      el('p', { class: 'detail', text: `Burning across about ${f.km} km, and giving off ${Number(f.mw.toPrecision(2)).toLocaleString('en')} megawatts of heat at its strongest today. A satellite last saw it ${ago(f.last)}.` }),
      el('p', { class: 'detail', text: 'Satellites see the heat, not what lit it. Some of these are set to clear land.' }),
      el('a', { class: 'cite', href: `https://firms.modaps.eosdis.nasa.gov/map/#d:24hrs;@${f.lon},${f.lat},10.0z`, target: '_blank', rel: 'noopener noreferrer', text: 'NASA fire map' }),
    ]);
  }

  /** The card of one thing that happened on the globe and is not news: a quake or a fire. */
  function showEvent(what: string, top: HTMLElement[], rest: HTMLElement[]): void {
    const card = $('#event-card');
    card.setAttribute('aria-label', what);
    card.replaceChildren(
      el('div', { class: 'event-top' }, [...top, button({ class: 'close', 'aria-label': 'Close' }, [el('span', { 'aria-hidden': 'true', text: '×' })], hideEvent)]),
      ...rest,
    );
    card.hidden = false;
  }

  function hideEvent(): void {
    $('#event-card').hidden = true;
  }

  function showHover(hit: { iso2?: string; quake?: string; fire?: string; place?: string; x: number; y: number } | null): void {
    const card = $('#hover-card');
    const city = hit?.place ? cities.get(hit.place) : undefined;
    const row = hit?.iso2 ? model.countries.get(hit.iso2) : undefined;
    const quake = hit?.quake ? model.quakes.find((q) => q.id === hit.quake) : undefined;
    const fire = hit?.fire ? hazards.fires.find((f) => f.id === hit.fire) : undefined;
    if (!hit || small.matches || (!row && !quake && !fire && !city)) {
      card.hidden = true;
      return;
    }
    card.replaceChildren(
      ...(city
        ? [
            el('strong', { text: city.place.name }),
            el('span', { text: `${nameOf(city.place.iso2)}, ${city.count} ${city.count === 1 ? 'story' : 'stories'} in 7 days` }),
            el('span', { class: 'hover-title', text: city.title }),
          ]
        : row
        ? [
            el('strong', { text: row.name }),
            ...(row.status === 'unknown' ? [] : [el('span', { 'data-status': row.status }, [el('span', { class: 'dot' }), row.statusLabel])]),
            el('span', { class: 'num', text: storiesToday(row) ?? 'No stories today' }),
          ]
        : fire
        ? [el('strong', { text: fireLine(fire) }), el('span', { text: fire.place }), el('span', { text: `Seen ${ago(fire.last)}` })]
        : [el('strong', { text: quakeLine(quake!) }), el('span', { text: timeAgo(quake!.at) })]),
    );
    card.hidden = false;
    // Beside the pointer, and never past the edge of the map.
    const stage = $('#map');
    const x = Math.min(stage.clientWidth - card.offsetWidth - 8, hit.x + 16);
    const y = Math.min(stage.clientHeight - card.offsetHeight - 8, hit.y + 18);
    card.style.transform = `translate(${Math.max(8, x)}px, ${Math.max(8, y)}px)`;
  }

  // -------------------------------------------------------------------------
  // The reader
  // -------------------------------------------------------------------------

  store.subscribe((next, was) => {
    if (next.country !== was.country) showCountry(next.country);
    else if (next.country && next.place !== was.place) showPlace(next.country);
    const same = { ...was, country: next.country, place: next.place, statuses: next.statuses, countrySort: next.countrySort };
    const filtersChanged = (Object.keys(next) as Array<keyof AppState>).some((k) => next[k] !== same[k]);
    if (filtersChanged) {
      // What was asked for is in the column that is hidden.
      if (!shown.right || lent) setSides({ right: true });
      feed.renderControls();
      feed.scrollToTop();
      model.refilter();
      feed.renderList(model);
    }
    if (next.statuses !== was.statuses || next.regions !== was.regions) globe.setStatuses(statusMap(next));
    if (next.statuses !== was.statuses || next.regions !== was.regions || next.countrySort !== was.countrySort || next.country !== was.country) {
      countriesView.render(model.countries);
      renderRounds();
    }
  });

  searching = (busy) => globe.rest(busy);
  if (document.activeElement === search) globe.rest(true);

  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    const digit = Number(e.key);
    if (e.key === 'Escape') {
      if (!$('#event-card').hidden) hideEvent();
      else if (store.get().country) close();
      else return;
    } else if (e.key === '/') search.focus();
    else if (e.key === '?') {
      toast('Keys: / search, Esc close, c clear filters, arrows move the globe, + and − zoom, r whole globe, f only the globe, w weather, [ and ] hide the left and right columns, n and p next and previous country, 1 to 7 categories.', { key: 'help' });
    } else if (e.key === 'c') store.clearFilters();
    else if (e.key === 'r') globe.goHome();
    else if (e.key === 'f') flipBoth();
    else if (e.key === '[') flipLeft();
    else if (e.key === ']') flipRight();
    else if (e.key === 'w') weather?.set(!weather.shown);
    else if (e.key === 'n') rounds.step(1);
    else if (e.key === 'p') rounds.step(-1);
    else if (e.key === '+' || e.key === '=') globe.zoom(1, e.repeat);
    else if (e.key === '-') globe.zoom(-1, e.repeat);
    else if (PAN[e.key] && (document.activeElement === document.body || $('#map').contains(document.activeElement))) {
      const [right, up] = PAN[e.key]!;
      globe.pan(right * (e.repeat ? 0.25 : 1), up * (e.repeat ? 0.25 : 1));
    }
    else if (digit >= 1 && digit <= meta.categories.length) store.toggleIn('categories', meta.categories[digit - 1]!.id);
    else return;
    e.preventDefault();
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    unread = 0;
    retitle();
    refreshTimes();
  });

  // An alert was tapped while the app was already open.
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('message', (event: MessageEvent<{ open?: string }>) => {
      const iso2 = event.data.open && new URL(event.data.open, window.location.href).searchParams.get('c');
      if (iso2) open(iso2);
    });
  }

  // -------------------------------------------------------------------------
  // Start
  // -------------------------------------------------------------------------

  async function loadPrices(): Promise<void> {
    try {
      const { prices, meta: from } = await api.prices();
      renderMarkets(prices, from.sources.find((s) => !s.ok)?.error ?? null);
    } catch (err) {
      renderMarkets([], (err as Error).message);
    }
  }

  alerts.sync();

  feed.renderControls();
  ready = true;
  chosen?.said();
  chosen?.run();
  build();
  await loaded;
  globe
    .loadCountries([...model.countries.values()], statusMap(store.get()))
    .catch((err: Error) => toast(`Country borders could not be loaded: ${err.message}`, { kind: 'error' }));
  // They are only to be seen on the globe.
  if (whole) hazards.start();

  if (store.get().country) showCountry(store.get().country);
  else $('#hint').hidden = introduced.get();

  let knownQuakes = new Set(model.quakes.map((q) => q.id));
  subscribeLive({
    onState: (s) => {
      status.setConnection(s);
      // Whatever changed between the first load and the connection opening.
      if (s === 'live') void loadPrices();
    },
    onClock: setServerTime,
    onChecked: (at, sources) => {
      status.setReachable(true);
      status.setChecked(at, sources);
    },
    onBehind: (revision) => model.catchUp(revision),
    onDelta: (delta) => {
      model.apply(delta);
      if (delta.prices) void loadPrices();
      if (!delta.quakes) return;
      const major = delta.quakes.find((q) => q.magnitude >= MAJOR_QUAKE && !knownQuakes.has(q.id));
      knownQuakes = new Set(delta.quakes.map((q) => q.id));
      if (major) {
        toast(quakeLine(major), {
          kind: 'alert',
          key: major.id,
          ms: 15_000,
          action: {
            label: 'Show',
            run: () => {
              globe.lookAt([major.lon, major.lat]);
              showQuake(major.id);
            },
          },
        });
      }
    },
  });

  window.setInterval(() => {
    refreshTimes();
    model.expire();
    setCities();
    feed.renderList(model);
  }, 30_000);
}

/** The Latest and Countries tabs that head the sheet on a phone. */
function installTabs(app: HTMLElement, sheet: Sheet, feed: FeedView): (id: string) => void {
  const tabs = [...document.querySelectorAll<HTMLButtonElement>('#sheet-head [role="tab"]')];
  const show = (id: string) => {
    app.dataset.tab = id;
    for (const tab of tabs) {
      const on = tab.dataset.tab === id;
      tab.setAttribute('aria-selected', String(on));
      tab.tabIndex = on ? 0 : -1;
    }
  };
  for (const [i, tab] of tabs.entries()) {
    tab.addEventListener('click', () => {
      // Tapping the tab you are on goes back to its top, as phone apps do.
      if (app.dataset.tab === tab.dataset.tab) feed.scrollToTop();
      show(tab.dataset.tab!);
      if (sheet.position === 'low') sheet.set('half');
    });
    tab.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      const next = tabs[(i + 1) % tabs.length]!;
      show(next.dataset.tab!);
      next.focus();
    });
  }
  show('latest');
  return show;
}

function installMapTools(globe: AnyGlobe, storms: Storms | null): void {
  for (const [id, direction] of [['#zoom-in', 1], ['#zoom-out', -1]] as const) {
    const node = $(id);
    let timer: number | undefined;
    let held = false;
    // A click zooms one step; keeping it pressed zooms until let go.
    node.addEventListener('pointerdown', () => {
      held = false;
      timer = window.setTimeout(() => {
        held = true;
        globe.holdZoom(direction);
      }, 280);
    });
    for (const end of ['pointerup', 'pointerleave', 'pointercancel']) {
      node.addEventListener(end, () => {
        window.clearTimeout(timer);
        if (held) globe.holdZoom(0);
      });
    }
    node.addEventListener('click', () => {
      if (!held) globe.zoom(direction);
      held = false;
    });
  }
  $('#zoom-home').addEventListener('click', () => globe.goHome());

  const toggle = $<HTMLButtonElement>('#layers-toggle');
  const menu = $('#layers-menu');
  const show = (on: boolean) => {
    menu.hidden = !on;
    toggle.setAttribute('aria-expanded', String(on));
  };
  toggle.addEventListener('click', () => show(menu.hidden));
  document.addEventListener('pointerdown', (e) => {
    if (!menu.contains(e.target as Node) && !toggle.contains(e.target as Node)) show(false);
  });
  menu.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    e.stopPropagation();
    show(false);
    toggle.focus();
  });

  const on = layers.get();
  for (const box of menu.querySelectorAll<HTMLInputElement>('input')) {
    const layer = box.value as Shown;
    const set = () => (layer === 'storms' ? storms?.setVisible(on.storms) : globe.setLayer(layer, on[layer]));
    box.checked = on[layer];
    set();
    box.addEventListener('change', () => {
      on[layer] = box.checked;
      layers.set(on);
      set();
    });
  }
}

void boot().catch((err: Error) => {
  console.error(err);
  toast(`World Pulse could not start: ${err.message}`, { kind: 'error', ms: 3_600_000 });
});
