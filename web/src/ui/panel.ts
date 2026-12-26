import { api, type AppMeta, type CountryDetail, type Meta, type Organization } from '../api';
import type { Government } from '../../../shared/government';
import type { Watchlist } from '../prefs';
import { starButton } from './countries';
import { button, el, exactTime, flag, timeEl, cite, dataRow, noData, skeleton } from './dom';
import { shareButton } from './share';
import { StoryList, translatedFrom, type StoryContext } from './story';
import { DEFAULT_STATE, toSearch } from '../state';

/**
 * The country panel.
 *
 * Order is deliberate: where am I looking, what is happening there now, who
 * runs it, and then the reference material. A war, a conflict or a tension
 * comes before all of that, with who says so. Where there is none, saying so
 * is reference material too: a country is more than whether it is at war.
 * Every block names its own source and date, and anything a source did not
 * provide reads "No data" rather than being quietly left out.
 *
 * The panel stays open while the news changes, so an update replaces only the
 * sections whose content is different and leaves the reader's place alone.
 */

/** Stories shown before "Show all", so the sections below stay within reach. */
const STORIES_SHOWN = 8;
const MEMBERSHIPS_SHOWN = 8;
/** Of a government's thirty or so. The first are those who stand in for its head and the great offices. */
const MEMBERS_SHOWN = 6;
/** A list from before this has most likely lost some of those in it, and after two years many. */
const OLD_LIST_MS = 300 * 86_400_000;
const VERY_OLD_LIST_MS = 730 * 86_400_000;
/** A government nobody asked for before takes some seconds to fetch. */
const ASK_AGAIN_MS = 4000;
const ASK_TIMES = 8;
/** Evidence listed before the rest is asked for. The newest comes first. */
const EVIDENCE_SHOWN = 3;

export class CountryPanel {
  private readonly head: HTMLElement;
  private readonly body: HTMLElement;
  private heading: HTMLElement | null = null;
  private stories: StoryList | null = null;
  private showAll = false;
  private sections = new Map<string, { key: string; node: HTMLElement }>();
  private detail: CountryDetail | null = null;
  private filtered = false;
  private topics: readonly string[] = [];
  /** The city its news is narrowed to, by its `placeKey`, and what it is called if that is known yet. */
  private place: { key: string; name: string | null } | null = null;
  /** Who is in the government: asked for once a page, and null where that did not work. */
  private government: Government | null | undefined;
  private allMembers = false;
  private list: StoryContext;

  constructor(
    private readonly root: HTMLElement,
    private readonly watchlist: Watchlist,
    private readonly context: StoryContext,
    private readonly categories: AppMeta['categories'],
    private readonly onTopics: (topics: string[]) => void,
    private readonly onWhole: () => void,
    private readonly onClose: () => void,
  ) {
    this.list = context;
    this.head = el('header', { class: 'pane-head panel-head' });
    this.body = el('div', { class: 'pane-scroll' });
    root.replaceChildren(this.head, this.body);
  }

  /** Ids on screen, so the app knows whether a change concerns this panel. */
  get storyIds(): ReadonlySet<string> {
    return new Set(this.detail?.stories.map((s) => s.id));
  }

  /** Shows the frame at once, so a click is answered before the data is. */
  open(iso2: string, name: string, place: string): void {
    this.detail = null;
    this.showAll = false;
    this.government = undefined;
    this.allMembers = false;
    void this.askGovernment(iso2);
    this.sections.clear();
    this.place = null;
    this.list = { ...this.context, omitCountry: iso2 };
    this.stories = new StoryList(this.list, `Stories about ${name}`);
    this.root.hidden = false;
    this.root.setAttribute('aria-label', name);
    this.renderHead(iso2, name, place);
    this.body.replaceChildren(
      el('div', { class: 'section' }, [el('p', { class: 'empty', text: `Loading the news about ${name}…` }), skeleton(60)]),
      ...[44, 120].map((h) => el('div', { class: 'section' }, [skeleton(10, '32%'), skeleton(h)])),
    );
    this.body.scrollTop = 0;
    this.heading?.focus({ preventScroll: true });
  }

  /**
   * Narrows the news to a city, or opens it up again. The rest of the page is
   * about the country either way, and stays where it is.
   */
  narrow(place: { key: string; name: string | null } | null): void {
    this.place = place;
    this.list.omitPlace = place?.key ?? null;
    this.showAll = false;
    this.body.scrollTop = 0;
    // What was pressed to get here may be gone with the old list.
    if (this.detail) this.heading?.focus({ preventScroll: true });
  }

  close(): void {
    this.root.hidden = true;
    this.detail = null;
  }

  fail(message: string, retry: () => void): void {
    if (this.detail) return;
    this.body.replaceChildren(
      el('div', { class: 'section' }, [el('p', { class: 'empty', text: message }), button({ class: 'chip' }, ['Try again'], retry)]),
    );
  }

  /** Redraws the star after the watchlist changes. */
  refreshStar(): void {
    const old = this.head.querySelector('.star');
    if (!old || !this.heading) return;
    const iso2 = this.head.dataset.iso2!;
    const next = starButton(this.watchlist, iso2, this.heading.textContent ?? iso2, this.watchlist.has(iso2));
    const focused = old === document.activeElement;
    old.replaceWith(next);
    if (focused) next.focus({ preventScroll: true });
  }

  private renderHead(iso2: string, name: string, place: string): void {
    this.head.dataset.iso2 = iso2;
    this.heading = el('h2', { tabindex: '-1', text: name });
    this.head.replaceChildren(
      flag(iso2, name, 160),
      el('div', { class: 'panel-title' }, [this.heading, el('span', { class: 'panel-place', text: place })]),
      starButton(this.watchlist, iso2, name, this.watchlist.has(iso2)),
      shareButton(`Share ${name}`, () => ({
        title: `${this.place?.name ? `${this.place.name}, ` : ''}${name} — World Pulse`,
        search: toSearch({ ...DEFAULT_STATE, country: iso2, place: this.place?.key ?? null }),
      })),
      button({ class: 'close', 'aria-label': 'Back to the latest news', title: 'Close (Esc)' }, [
        el('span', { 'aria-hidden': 'true', text: '×' }),
      ], this.onClose),
    );
  }

  /**
   * `topics` are those the stories were asked for, none meaning every one.
   * `filtered` says whether the reader's other filters narrowed them too.
   */
  update(detail: CountryDetail, topics = this.topics, filtered = this.filtered): void {
    const first = !this.detail;
    this.detail = detail;
    this.topics = topics;
    this.filtered = filtered;
    if (first) this.body.replaceChildren();

    const { status, leaders, conflicts, relations, lines, meta } = detail;
    this.section('status', [status], () => statusSection(detail));
    if (this.place && detail.place) this.place.name = detail.place.name;
    this.section('news', [this.place, detail.newsTotal, detail.topics, detail.everyTopicTotal, topics, this.showAll, filtered, detail.earlier], () => this.newsSection(detail));
    this.section('leaders', [leaders, freshness(meta.leaders), this.government, this.allMembers], () => this.leadersSection(detail));
    this.stories?.update(this.showAll ? detail.stories : detail.stories.slice(0, STORIES_SHOWN));
    this.section('conflicts', [conflicts, status.basis, freshness(meta.conflicts)], () => conflictSection(detail));
    this.section('relations', [relations, lines, freshness(meta.relations)], () => relationsSection(detail, this.context));
    this.section('prices', [detail.benchmarkPrices, freshness(meta.prices)], () => pricesSection(detail));
    this.section('confidence', [detail.confidence], () => confidenceSection(detail));

    const troubled = ['war', 'conflict', 'tension'].includes(status.status);
    // With neither a status nor a conflict on record, the status says it all.
    const quiet = !troubled && !conflicts.length;
    const order = troubled && !this.place
      ? ['status', 'news', 'leaders', 'conflicts', 'relations', 'prices', 'confidence']
      : troubled
        // Whoever asked for a city wants what happened there.
        ? ['news', 'status', 'leaders', 'conflicts', 'relations', 'prices', 'confidence']
        : ['news', 'leaders', 'relations', 'status', 'conflicts', 'prices', 'confidence'];
    let after: HTMLElement | null = null;
    for (const id of order) {
      const { node } = this.sections.get(id)!;
      if ((after ? after.nextElementSibling : this.body.firstElementChild) !== node) {
        if (after) after.after(node);
        else this.body.prepend(node);
      }
      after = node;
    }
    this.sections.get('conflicts')!.node.hidden = quiet;
  }

  private section(id: string, parts: unknown[], build: () => HTMLElement): void {
    const key = JSON.stringify(parts);
    const was = this.sections.get(id);
    if (was?.key === key) return;
    const node = build();
    const focused = was?.node.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.key : undefined;
    if (was) was.node.replaceWith(node);
    else this.body.append(node);
    if (focused) node.querySelector<HTMLElement>(`[data-key="${CSS.escape(focused)}"]`)?.focus({ preventScroll: true });
    this.sections.set(id, { key, node });
  }

  /** Beside the rest of the page, which does not wait for it. */
  private async askGovernment(iso2: string): Promise<void> {
    const here = () => !this.root.hidden && this.head.dataset.iso2 === iso2 && this.government === undefined;
    let answer: Government | null = null;
    for (let n = 0; n < ASK_TIMES; n++) {
      answer = await api.government(iso2).catch(() => null);
      if (!here() || !answer?.pending) break;
      await new Promise((done) => setTimeout(done, ASK_AGAIN_MS));
      if (!here()) return;
    }
    if (!here()) return;
    this.government = answer?.pending ? null : answer;
    if (this.detail) this.update(this.detail);
  }

  private leadersSection(detail: CountryDetail): HTMLElement {
    const { government } = this;
    return el('section', { class: 'section' }, [
      el('h3', { class: 'eyebrow', text: 'Leadership' }),
      ...leaderRows(government?.leaders ?? detail.leaders),
      metaLine(detail.meta.leaders),
      el('h4', { class: 'eyebrow government-title' }, [
        'Government',
        government?.members.length ? el('span', { class: 'count num', text: String(government.members.length) }) : null,
      ]),
      ...(government === undefined
        ? [skeleton(92)]
        : governmentRows(government, this.allMembers, () => {
            this.allMembers = true;
            this.update(detail);
          })),
    ]);
  }

  /** What the news here is about. It opens on all of it. */
  private topicChips({ topics, everyTopicTotal }: CountryDetail): HTMLElement {
    const chip = (id: string, label: string, n: number, on: boolean, next: string[]) =>
      button({ class: 'chip', 'data-key': `topic-${id}`, 'aria-pressed': String(on) }, [label, el('span', { class: 'count num', text: String(n) })], () => {
        this.showAll = false;
        // Answered at once; the stories follow.
        this.update(this.detail!, next);
        this.onTopics(next);
      });
    return el('div', { class: 'chips topics', role: 'group', 'aria-label': 'Topics' }, [
      chip('all', 'All', everyTopicTotal, !this.topics.length, []),
      ...this.categories
        .filter((c) => topics[c.id] || this.topics.includes(c.id))
        .map((c) => chip(c.id, c.label, topics[c.id] ?? 0, this.topics.includes(c.id), [c.id])),
    ]);
  }

  private newsSection(detail: CountryDetail): HTMLElement {
    const { filtered, topics, place } = this;
    const n = detail.newsTotal;
    const more = detail.stories.length - STORIES_SHOWN;
    const none = filtered
      ? 'No story here matches the filters on the Latest panel.'
      : topics.length && detail.everyTopicTotal
        ? 'Nothing on this in the last 7 days.'
        : place
          ? 'No story in the last 7 days was placed here.'
          : 'No story in the last 7 days named this country.';
    return el('section', { class: 'section' }, [
      el('div', { class: 'section-head' }, [
        place ? el('h3', { class: 'city-name', text: place.name ?? 'This place' }) : el('h3', { class: 'eyebrow', text: 'Latest news' }),
        el('span', { class: 'detail num', text: `${n} in 7 days${filtered ? ', filtered' : ''}` }),
      ]),
      place ? button({ class: 'link city-back', 'data-key': 'whole' }, [`All news from ${detail.country.name}`], this.onWhole) : null,
      detail.everyTopicTotal ? this.topicChips(detail) : null,
      n
        ? this.stories!.root
        : el('p', { class: 'empty', text: none }),
      more > 0 && !this.showAll
        ? button({ class: 'chip show-all' }, [`Show ${more} more`], () => {
            this.showAll = true;
            this.update(detail);
          })
        : null,
      // What a topic or a filter leaves out is another matter.
      detail.earlier.length && !filtered && !topics.length ? earlierReports(detail.earlier) : null,
    ]);
  }
}

/**
 * The last that was reported about a place which seldom is. Under its own
 * heading and with whole dates, so nobody takes it for this week's news.
 */
function earlierReports(reports: CountryDetail['earlier']): HTMLElement {
  return el('div', { class: 'earlier' }, [
    el('h4', { class: 'eyebrow', text: 'Before this week' }),
    el('ul', {}, reports.map((r) =>
      el('li', {}, [
        el('a', { class: 'earlier-title', href: r.url, target: '_blank', rel: 'noopener noreferrer', text: r.title }),
        el('span', { class: 'detail' }, [
          el('time', { datetime: r.publishedAt, title: exactTime(r.publishedAt), text: wholeDay(r.publishedAt) }),
          `, ${r.outlet}`,
          r.language ? el('span', { class: 'story-translated', title: translatedFrom(r.language), text: 'Translated' }) : null,
        ]),
      ]),
    )),
  ]);
}

const wholeDay = (iso: string): string =>
  new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });

/** The parts of a dataset's freshness that are on screen. */
const freshness = (m: Meta) => [m.updatedAt, m.stale, m.sources.map((s) => s.ok)];

function statusSection({ status }: CountryDetail): HTMLElement {
  const basis = { dataset: 'From a dataset', 'two-outlet': 'From 2+ outlets', none: null }[status.basis];
  const quiet = status.basis === 'none';
  return el('section', { class: 'section status', 'data-status': status.status }, [
    quiet ? el('h3', { class: 'eyebrow', text: 'War and conflict' }) : null,
    el('div', { class: 'status-line' }, [
      el('span', { class: 'dot' }),
      el('span', { class: 'status-label', text: status.label }),
      basis ? el('span', { class: 'status-basis', text: basis, title: 'What this status is based on' }) : null,
    ]),
    // The rule that produced the status is always on screen, never hidden.
    el('p', { class: 'reason', text: status.reason }),
    status.evidence.length ? evidenceList(status.evidence) : null,
  ]);
}

function evidenceList(evidence: CountryDetail['status']['evidence']): HTMLElement {
  const item = (e: (typeof evidence)[number]) => {
    // Reports are named "Outlet: headline"; a dataset is just named.
    const [, outlet, headline] = /^([^:]{2,40}): (.+)$/s.exec(e.source) ?? [];
    const node = cite(headline ? { ...e, source: headline } : e);
    return el('li', {}, [outlet ? el('span', { class: 'evidence-outlet', text: outlet }) : null, node]);
  };
  const list = el('ul', { class: 'evidence' }, evidence.slice(0, EVIDENCE_SHOWN).map(item));
  const rest = evidence.slice(EVIDENCE_SHOWN);
  if (rest.length) {
    const more = el('li', {}, [
      button({ class: 'link' }, [`${rest.length} more ${rest.length === 1 ? 'report' : 'reports'}`], () => more.replaceWith(...rest.map(item))),
    ]);
    list.append(more);
  }
  return el('div', {}, [el('h4', { class: 'eyebrow', text: 'Evidence' }), list]);
}

function leaderRows(leaders: CountryDetail['leaders']): HTMLElement[] {
  return leaders.length
    ? leaders.map((l) =>
        dataRow(
          l.role,
          [
            el('span', { class: 'person', text: l.name }),
            el('span', { class: 'since', text: l.since ? `since ${sinceDay(l.since)}` : 'start date not recorded', title: l.since ?? null }),
          ],
          l.source,
        ),
      )
    : [dataRow('Leader', [noData('Neither source has a current head of state or government for this country.')])];
}

/** Everybody else in it, and how far the list is to be trusted. */
function governmentRows(government: Government | null, all: boolean, showAll: () => void): Array<HTMLElement | null> {
  if (!government || government.failed) return [el('p', { class: 'detail', text: 'The list of its members could not be fetched. Open the page again later.' })];
  const { members, basis, listedOn, changed, compared, directory } = government;
  const link = (href: string, text: string) => el('a', { class: 'cite', href, target: '_blank', rel: 'noopener noreferrer' }, [text]);
  const wikidata = link('https://www.wikidata.org/', 'Wikidata');
  const listing = directory ? link(directory, 'World Leaders') : null;
  if (!members.length) {
    return [el('p', { class: 'detail' }, listing && listedOn
      ? ['The CIA’s ', listing, ` has a list, but it is from ${sinceDay(listedOn)}, before the present government. `, wikidata, ' has nobody new yet.']
      : ['Neither the CIA’s World Leaders nor ', wikidata, ' has its members.'])];
  }
  const rest = members.length - MEMBERS_SHOWN;
  const shown = all || rest < 3 ? members : members.slice(0, MEMBERS_SHOWN);
  const age = basis === 'listed' && listedOn ? Date.now() - Date.parse(listedOn) : 0;
  return [
    age > OLD_LIST_MS ? el('p', { class: 'reason', text: `This list is from ${sinceDay(listedOn!)}. ${age > VERY_OLD_LIST_MS ? 'Many' : 'Some'} of these people may have left since.` }) : null,
    el('ul', { class: 'members' }, shown.map((m) => el('li', {}, [
      el('span', { class: 'member-name' }, [
        m.name,
        m.since ? el('span', { class: 'since', text: `since ${sinceDay(m.since)}` }) : null,
      ]),
      el('span', { class: 'member-role', text: m.role }),
    ]))),
    shown.length < members.length ? button({ class: 'chip show-all', 'data-key': 'members' }, [`Show all ${members.length}`], showAll) : null,
    el('p', { class: 'detail members-from' }, basis === 'listed'
      ? [
          'From the CIA’s ', listing, `, as it was on ${sinceDay(listedOn!)}.`,
          ...(changed
            ? [` ${changed === 1 ? 'One change' : `${changed} changes`} since then ${changed === 1 ? 'is' : 'are'} from `, wikidata, '.']
            : compared ? [' ', wikidata, ' has no change since then.'] : []),
        ]
      : [
          'From ', wikidata, ', which may not have everybody. ',
          ...(listing && listedOn ? ['The CIA’s ', listing, ` still has the government before, of ${sinceDay(listedOn)}.`] : []),
        ]),
  ];
}

/** "20 May 2019", or only the year when that is all the source has. */
const sinceDay = (iso: string): string =>
  /^\d{4}-\d{2}-\d{2}/.test(iso)
    ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
    : iso;

function conflictSection(detail: CountryDetail): HTMLElement {
  const heading = el('h3', { class: 'eyebrow', text: 'Conflicts on record' });
  if (!detail.conflicts.length) {
    return el('section', { class: 'section' }, [
      heading,
      dataRow('Named conflicts', [
        noData(
          detail.status.basis === 'two-outlet'
            ? 'No conflict dataset row. The status above rests on reporting, which is listed as evidence.'
            : 'No conflict dataset is configured, or the dataset lists nothing for this country.',
        ),
      ]),
    ]);
  }
  const side = (label: string, parties: Array<{ name: string }>) =>
    el('div', {}, [el('span', { class: 'eyebrow', text: label }), el('span', { text: parties.map((p) => p.name).join(', ') || 'Not recorded' })]);

  return el('section', { class: 'section' }, [
    heading,
    ...detail.conflicts.map((c) =>
      el('article', { class: 'conflict' }, [
        el('h4', { text: c.name }),
        el('div', { class: 'conflict-sides' }, [side('Side A', c.sideA), side('Side B', c.sideB)]),
        el('div', { class: 'conflict-facts' }, [
          c.deaths !== null
            ? el('span', { class: 'num', text: `${c.deaths.toLocaleString()} recorded deaths` })
            : noData('The dataset records no death count for this conflict.'),
          c.typeOfViolence ? el('span', { text: c.typeOfViolence }) : null,
          c.latestEventDate ? el('span', { text: `latest event ${c.latestEventDate}` }) : null,
          cite(c.source),
        ]),
      ]),
    ),
    metaLine(detail.meta.conflicts),
  ]);
}

/**
 * Membership chips, capped. Bodies arrive most-specific first, and a
 * well-connected country belongs to forty of them. Nobody learns much from
 * "also in the Universal Postal Union", so the rest expand on request.
 */
function membershipChips(orgs: Organization[]): HTMLElement {
  const chip = (o: Organization) => el('span', { class: 'chip chip-static', text: o.abbreviation ?? o.name, title: `${o.name}, from Wikidata` });
  const wrap = el('div', { class: 'chips' }, orgs.slice(0, MEMBERSHIPS_SHOWN).map(chip));
  const rest = orgs.slice(MEMBERSHIPS_SHOWN);
  if (rest.length) {
    const more = button({ class: 'chip' }, [`${rest.length} more`], () => more.replaceWith(...rest.map(chip)));
    wrap.append(more);
  }
  return wrap;
}

function relationsSection(detail: CountryDetail, context: StoryContext): HTMLElement {
  const rel = detail.relations;
  const shared = detail.lines.filter((l) => l.kind === 'pact');
  const adversaries = detail.lines.filter((l) => l.kind === 'adversary');
  const anchor = rel?.anchorOrganization ?? null;
  const countryChips = (lines: typeof shared, most: number) =>
    el('div', { class: 'chips' }, [
      ...lines.slice(0, most).map((p) => button({ class: 'chip', title: p.basis }, [p.name], () => context.onOpenCountry(p.iso2))),
      lines.length > most ? el('span', { class: 'detail', text: `and ${lines.length - most} more` }) : null,
    ]);

  return el('section', { class: 'section' }, [
    el('h3', { class: 'eyebrow', text: 'Memberships and relations' }),
    dataRow(
      'Memberships',
      [rel?.organizations.length ? membershipChips(rel.organizations) : noData('Wikidata records no membership of the bodies this app tracks.')],
      rel?.source,
    ),
    dataRow(anchor ? `Also in ${anchor.abbreviation ?? anchor.name}` : 'Shares a body with', [
      shared.length ? countryChips(shared, 12) : noData('No shared multilateral membership found in Wikidata.'),
      // Stated plainly: shared membership is not the same as alliance.
      anchor && shared.length ? el('p', { class: 'detail', text: 'These share a membership, which is not an alliance, and none is claimed.' }) : null,
    ]),
    dataRow('Opposing parties', [
      adversaries.length
        ? countryChips(adversaries, 10)
        : noData('No conflict dataset names an opposing state. This app does not infer adversaries from reporting.'),
    ]),
    metaLine(detail.meta.relations),
  ]);
}

function pricesSection(detail: CountryDetail): HTMLElement {
  const prices = detail.benchmarkPrices;
  // Three series from one agency read better credited once, each still linked.
  const agencies = new Set(prices.map((p) => p.provenance.source.replace(/ \(.*\)$/, '')));
  return el('section', { class: 'section' }, [
    el('h3', { class: 'eyebrow', text: 'Oil and gas benchmarks' }),
    prices.length
      ? el(
          'div',
          { class: 'price-grid' },
          prices.map((p) =>
            el('div', {}, [
              el('span', { class: 'detail', text: p.label.replace(/ \(.*\)$/, ''), title: p.label }),
              el('a', {
                class: 'price-figure num',
                href: p.provenance.url,
                target: '_blank',
                rel: 'noopener noreferrer',
                title: p.provenance.source,
                text: p.value.toFixed(2),
              }),
              el('span', { class: 'detail num', text: p.unit }),
              el('span', { class: 'detail num', text: p.asOf.slice(0, 10) }),
            ]),
          ),
        )
      : noData('No prices could be loaded.'),
    prices.length ? el('p', { class: 'detail price-from', text: `From ${[...agencies].join(' and ')}. These are official daily prices, published once a week, on Wednesdays. Each figure links to its source.` }) : null,
    // Presenting a benchmark as a local pump price would be exactly the kind
    // of invention this app is built to avoid.
    el('p', { class: 'reason', text: detail.localPrices.note }),
    metaLine(detail.meta.prices),
  ]);
}

function confidenceSection({ confidence }: CountryDetail): HTMLElement {
  return el('section', { class: 'section' }, [
    el('h3', { class: 'eyebrow', text: 'How well evidenced is this page' }),
    el('div', { class: 'score-head' }, [
      el('span', { class: 'score num', text: String(confidence.total) }),
      el('span', { class: 'band', text: confidence.band }),
    ]),
    el(
      'ul',
      { class: 'checks' },
      confidence.parts.map((p) =>
        el('li', { 'data-ok': String(p.ok) }, [
          el('span', { class: 'check-name', text: p.label }),
          el('span', { class: 'check-state', text: p.ok ? 'Present' : 'Missing' }),
          el('span', { class: 'detail', text: p.detail }),
        ]),
      ),
    ),
  ]);
}

/** When the data was fetched, with a marker when it is older than it should be. */
function metaLine(meta: Meta): HTMLElement {
  if (!meta.updatedAt) return el('div', { class: 'meta-line' }, [el('span', { text: 'Not fetched yet' })]);
  const failed = meta.sources.filter((s) => !s.ok);
  return el('div', { class: 'meta-line' }, [
    el('span', {}, ['Updated ', timeEl(meta.updatedAt)]),
    meta.stale ? el('span', { class: 'flag-stale', text: 'Overdue' }) : null,
    failed.length ? el('span', { class: 'flag-stale', text: 'Source not answering', title: failed.map((s) => `${s.name}: ${s.error}`).join('\n') }) : null,
  ]);
}
