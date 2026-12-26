import type { AppState } from './state';
import { storyFilter, toApiQuery } from './state';
import { api, type CountryRow, type Counts, type DeltaMessage, type Discussion, type Place, type Quake, type StoryView } from './api';
import { compareStories, matchesFilter, matchesInCity, PLACE_HOURS, placeKey } from '../../shared/live';
import { now } from './clock';

/**
 * Everything the page knows, kept in step with the hub.
 *
 * It loads once over HTTP and is then patched by what the socket pushes. Each
 * answer and each push carries the hub's revision, so a push that arrives
 * while a load is in flight is held and applied on top of it, one already
 * included is skipped, and a gap means something was missed and is reloaded.
 */

/** Stories held for the current filter. The total is reported beside it. */
const LIMIT = 300;

export interface Change {
  feed: boolean;
  countries: boolean;
  cities: boolean;
  quakes: boolean;
  /** Reloaded rather than patched, so anything may be different. */
  reloaded: boolean;
  /** Stories that did not exist a moment ago and match the current filter. */
  arrived: StoryView[];
  /** The same, whatever the filter. */
  published: StoryView[];
  /** Ids of every story touched or dropped, for views of a single country. */
  touched: { countries: Set<string>; ids: Set<string> };
}

interface Wanted {
  feed: boolean;
  countries: boolean;
  cities: boolean;
  quakes: boolean;
}

/** A city in the news, and what was last reported from it. */
export interface City {
  key: string;
  place: Place;
  count: number;
  latestAt: string;
  title: string;
}

const NOTHING: Wanted = { feed: false, countries: false, cities: false, quakes: false };

export class Model {
  revision = -1;
  stories: StoryView[] = [];
  total = 0;
  counts: Counts | null = null;
  countries = new Map<string, CountryRow>();
  quakes: Quake[] = [];
  discussions: Discussion[] = [];
  /** When the sources were last checked, as of the last load. */
  checkedAt: string | null = null;
  /** True until the first load finishes, one way or the other. */
  pending = true;
  error: string | null = null;

  /** The story in each city, once anybody has come near enough to see one. */
  private inCities: Map<string, { place: Place; latestAt: string; title: string }> | null = null;
  private nearCities = false;

  private wanted: Wanted = NOTHING;
  private run = 0;
  private loading = false;
  /** The filter was changed, and the answer to it is not here yet. */
  asking = false;
  private held: DeltaMessage[] = [];

  constructor(
    private readonly state: () => AppState,
    private readonly watched: () => ReadonlySet<string>,
    private readonly onChange: (change: Change) => void,
  ) {}

  private filter() {
    return storyFilter(this.state(), this.watched());
  }

  private readonly continentOf = (iso2: string) => this.countries.get(iso2)?.continent;

  /**
   * Asks at once. Nothing is done with the answers, or said about them, before
   * `ready`. Done when the news is here, also if a newer load brought it.
   */
  load(what: Partial<Wanted> = { feed: true, countries: true, quakes: true }, ready?: Promise<void>): Promise<void> {
    return (this.latest = this.ask(what, ready));
  }

  private latest = Promise.resolve();

  private async ask(what: Partial<Wanted>, ready?: Promise<void>): Promise<void> {
    // A newer load takes over whatever an unfinished one still owed.
    this.wanted = {
      feed: this.wanted.feed || Boolean(what.feed),
      countries: this.wanted.countries || Boolean(what.countries),
      quakes: this.wanted.quakes || Boolean(what.quakes),
      // The filters of the feed are theirs too.
      cities: this.wanted.cities || (this.nearCities && Boolean(what.feed || what.cities)),
    };
    const wanted = this.wanted;
    const run = ++this.run;
    this.loading = true;
    try {
      const answers = Promise.all([
        wanted.feed ? api.feed(toApiQuery(this.filter(), { sort: this.state().sort, limit: String(LIMIT) })) : null,
        wanted.countries ? api.countries() : null,
        wanted.quakes ? api.quakes() : null,
        wanted.cities ? api.cities(toApiQuery({ ...this.filter(), since: null })) : null,
      ]);
      if (ready) {
        // A failure meanwhile is not lost: it is met below.
        answers.catch(() => {});
        await ready;
      }
      const [feed, countries, quakes, cities] = await answers;
      if (run !== this.run) return this.latest;

      if (feed) {
        this.stories = feed.stories;
        this.total = feed.total;
        this.counts = feed.counts;
        this.discussions = feed.discussions ?? [];
        this.checkedAt = feed.meta.updatedAt;
      }
      if (countries) this.countries = new Map(countries.countries.map((c) => [c.iso2, c]));
      if (quakes) this.quakes = quakes.quakes;
      if (cities) this.inCities = new Map(cities.stories.map(([id, at, latestAt, title]) => [id, { place: cities.places[at]!, latestAt, title }]));
      // The oldest answer sets the baseline. Pushes carry whole values, so
      // applying one that part of this already includes does no harm.
      this.revision = Math.min(
        ...[feed?.revision, countries?.revision, cities?.revision].filter((r) => r !== undefined),
        ...(feed && countries ? [] : [this.revision]),
      );
      this.error = null;
      this.settle(wanted);
      this.report(wanted);
    } catch (err) {
      if (run !== this.run) return this.latest;
      this.error = err instanceof Error ? err.message : String(err);
      this.settle(wanted);
      this.report(wanted);
    }
  }

  private report(wanted: Wanted): void {
    this.onChange({ ...wanted, reloaded: true, arrived: [], published: [], touched: { countries: new Set(), ids: new Set() } });
    const held = this.held;
    this.held = [];
    for (const delta of held) this.apply(delta);
  }

  /**
   * The filter has changed. What is already here that fits is shown at once,
   * and the server is asked for the rest.
   */
  refilter(): void {
    this.asking = true;
    this.expire();
    this.stories.sort(compareStories(this.state().sort));
    void this.load({ feed: true });
  }

  private settle(done: Wanted): void {
    this.asking = false;
    if (this.wanted === done) this.wanted = NOTHING;
    this.loading = false;
    this.pending = false;
  }

  /** The dots on cities are only fetched by a reader who has come close enough to see them. */
  approach(): void {
    if (this.nearCities) return;
    this.nearCities = true;
    void this.load({ cities: true });
  }

  /** Every city in the news, the one with the most first. */
  cities(): City[] {
    const since = now() - PLACE_HOURS * 3_600_000;
    const cities = new Map<string, City>();
    for (const { place, latestAt, title } of this.inCities?.values() ?? []) {
      if (Date.parse(latestAt) < since) continue;
      const key = placeKey(place);
      const city = cities.get(key);
      if (!city) cities.set(key, { key, place, count: 1, latestAt, title });
      else {
        city.count += 1;
        if (latestAt > city.latestAt) Object.assign(city, { latestAt, title });
      }
    }
    return [...cities.values()].sort((a, b) => b.count - a.count || (a.latestAt < b.latestAt ? 1 : -1));
  }

  /** Reloads unless this page is already at `revision`. */
  catchUp(revision: number | null): void {
    if (revision !== null && (this.loading || revision <= this.revision)) return;
    void this.load();
  }

  apply(delta: DeltaMessage): void {
    if (this.loading) {
      this.held.push(delta);
      return;
    }
    if (delta.revision <= this.revision) return;
    if (delta.revision !== this.revision + 1) {
      void this.load();
      return;
    }
    this.revision = delta.revision;
    this.counts = delta.counts;
    if (delta.quakes) this.quakes = delta.quakes;
    if (delta.discussions) this.discussions = delta.discussions;

    for (const live of delta.countries) {
      const row = this.countries.get(live.iso2);
      if (row) this.countries.set(live.iso2, { ...row, ...live });
    }

    const filter = this.filter();
    const added = new Set(delta.added);
    const byId = new Map(this.stories.map((s) => [s.id, s]));
    const arrived: StoryView[] = [];
    const touched = { countries: new Set(delta.countries.map((c) => c.iso2)), ids: new Set(delta.removed) };

    let cities = false;
    const move = (id: string, story: StoryView | null) => {
      if (!this.inCities) return;
      cities = this.inCities.delete(id) || cities;
      if (!story?.place || !matchesInCity(story, filter, this.continentOf, now())) return;
      this.inCities.set(id, { place: story.place, latestAt: story.latestAt, title: story.title });
      cities = true;
    };
    for (const id of delta.removed) move(id, null);
    for (const story of delta.stories) move(story.id, story);

    const drop = (id: string) => {
      if (byId.delete(id)) this.total -= 1;
    };
    for (const id of delta.removed) drop(id);
    for (const story of delta.stories) {
      touched.ids.add(story.id);
      for (const iso2 of story.countries) touched.countries.add(iso2);
      if (!matchesFilter(story, filter, this.continentOf, now())) {
        drop(story.id);
        continue;
      }
      if (!byId.has(story.id)) this.total += 1;
      byId.set(story.id, story);
      if (added.has(story.id)) arrived.push(story);
    }
    this.stories = [...byId.values()].sort(compareStories(this.state().sort)).slice(0, LIMIT);

    this.onChange({
      feed: true,
      countries: delta.countries.length > 0,
      cities,
      quakes: delta.quakes !== undefined,
      reloaded: false,
      arrived,
      published: delta.stories.filter((s) => added.has(s.id)),
      touched,
    });
  }

  /** Drops stories that have aged out of the chosen time range. */
  expire(): boolean {
    const filter = this.filter();
    const kept = this.stories.filter((s) => matchesFilter(s, filter, this.continentOf, now()));
    if (kept.length === this.stories.length) return false;
    this.total -= this.stories.length - kept.length;
    this.stories = kept;
    return true;
  }
}
