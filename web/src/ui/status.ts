import type { LiveState, PriceView, SourceSummary } from '../api';
import { now } from '../clock';
import { $, button, calendarDay, el, exactTime } from './dom';

/**
 * The Live button and what is behind it.
 *
 * One place says whether the page is connected, when the sources were last
 * asked and which are failing. A source being down is ordinary, so it is
 * listed here for whoever wants it rather than announced over the map.
 */
export class LiveStatus {
  private readonly root = $<HTMLButtonElement>('#live');
  private readonly label = $('#live-label');
  private readonly menu = $('#live-menu');
  private state: LiveState = 'connecting';
  private checkedAt: string | null = null;
  private sources: SourceSummary | null = null;
  private reachable = true;

  constructor() {
    this.root.addEventListener('click', () => this.toggle(this.menu.hidden));
    document.addEventListener('pointerdown', (e) => {
      if (!this.menu.hidden && !this.menu.contains(e.target as Node) && !this.root.contains(e.target as Node)) this.toggle(false);
    });
    this.menu.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      this.toggle(false);
      this.root.focus();
    });
    window.setInterval(() => this.render(), 1000);
    this.render();
  }

  private toggle(open: boolean): void {
    this.menu.hidden = !open;
    this.root.setAttribute('aria-expanded', String(open));
    if (open) this.render();
  }

  setConnection(state: LiveState): void {
    this.state = state;
    this.render();
  }

  setReachable(ok: boolean): void {
    this.reachable = ok;
    this.render();
  }

  setChecked(checkedAt: string | null, sources: SourceSummary | null): void {
    if (checkedAt) this.checkedAt = checkedAt;
    if (sources) this.sources = sources;
    // A single beat of the dot each time the sources have actually been asked.
    this.root.classList.remove('did-check');
    void this.root.offsetWidth;
    this.root.classList.add('did-check');
    this.render();
  }

  private render(): void {
    const seconds = this.checkedAt ? Math.max(0, Math.round((now() - Date.parse(this.checkedAt)) / 1000)) : null;
    const ago = seconds === null ? null : seconds < 90 ? `${seconds}s ago` : `${Math.round(seconds / 60)}m ago`;
    const offline = !this.reachable || !navigator.onLine;
    const look = offline ? 'down' : this.state === 'live' ? 'live' : this.state === 'polling' ? 'slow' : 'wait';
    this.root.dataset.state = look;
    this.label.textContent = { down: 'Offline', live: 'Live', slow: 'Every minute', wait: 'Connecting' }[look];
    this.root.title = ago ? `Sources last checked ${ago}` : 'Connection and sources';
    if (this.menu.hidden) return;

    const { sources } = this;
    const say = {
      down: 'The server cannot be reached. What is on screen may be out of date; this page keeps trying.',
      live: 'Connected. New stories appear here the moment they are found.',
      slow: 'The live connection is blocked on this network, so the page reloads its news once a minute.',
      wait: 'Connecting to the live feed.',
    }[look];
    this.menu.replaceChildren(
      el('p', { text: say }),
      el('dl', {}, [
        el('dt', { text: 'Sources checked' }),
        el('dd', { class: 'num', text: ago ?? 'not yet', title: this.checkedAt ? exactTime(this.checkedAt) : null }),
        el('dt', { text: 'Answering' }),
        el('dd', { class: 'num', text: sources?.total ? `${sources.up} of ${sources.total}` : 'not yet known' }),
      ]),
      ...(sources?.down.length
        ? [
            el('h3', { class: 'eyebrow', text: 'Not answering' }),
            el('ul', {}, sources.down.map((s) =>
              el('li', { title: s.error }, [el('span', { text: s.name }), el('span', { class: 'why', text: s.error ?? '' })]))),
          ]
        : []),
    );
  }
}

/** Why the prices are not today's, for a reader who wonders. */
const PRICES_WHEN =
  'Official daily prices from the U.S. Energy Information Administration. It publishes each week of them on a Wednesday, so the newest is one to eight days old.';

/** Brent, WTI and natural gas in the top bar, each linked to its source. */
export function renderMarkets(prices: PriceView[], why: string | null): void {
  const root = $('#markets');
  const order: Record<string, number> = { brent: 0, wti: 1, natgas: 2 };
  if (!prices.length) {
    root.replaceChildren(
      el('span', { class: 'price-missing', text: 'Oil and gas: no data', title: why ?? 'No prices could be loaded.' }),
    );
    return;
  }
  // The figures run days behind, so the bar says which day they are for: once
  // when they share it, otherwise beside each.
  const oneDay = new Set(prices.map((p) => p.asOf)).size === 1;
  const day = (p: PriceView): HTMLElement => el('span', { class: 'price-day', title: PRICES_WHEN, text: calendarDay(p.asOf) });
  root.replaceChildren(
    ...[...prices]
      .sort((a, b) => (order[a.key] ?? 9) - (order[b.key] ?? 9))
      .map((p) =>
        el(
          'a',
          {
            class: 'price',
            href: p.provenance.url,
            target: '_blank',
            rel: 'noopener noreferrer',
            // The bar is compact, so the unit, the period and the source of
            // each figure are one hover away rather than left out.
            title: `${p.label}: ${p.value} ${p.unit}\nFor ${p.asOf.slice(0, 10)}, the latest published. New ones come out on Wednesdays.\nSource: ${p.provenance.source}`,
          },
          [
            el('span', { class: 'price-label', text: p.label.replace(/ \(.*\)$/, '').replace('Natural gas', 'Nat gas') }),
            el('span', { class: 'price-value num', text: p.value.toFixed(2) }),
            p.changePct === null
              ? null
              : el('span', { class: 'price-change num', text: `${p.changePct >= 0 ? '+' : '−'}${Math.abs(p.changePct).toFixed(1)}%` }),
            oneDay ? null : day(p),
          ],
        ),
      ),
    ...(oneDay ? [day(prices[0]!)] : []),
    el('span', { class: 'price-often', title: PRICES_WHEN, text: 'Official, updated weekly' }),
  );
}

/** Desktop notifications for watched countries. Off until asked for. */
export function alertsToggle(wanted: { get: () => boolean; set: (on: boolean) => void }, onBlocked: () => void): HTMLButtonElement {
  const node = button({ class: 'link' }, [], async () => {
    const on = !wanted.get();
    if (on && Notification.permission !== 'granted' && (await Notification.requestPermission()) !== 'granted') {
      onBlocked();
      return;
    }
    wanted.set(on);
    render();
  });
  const render = () => {
    const on = wanted.get() && Notification.permission === 'granted';
    node.textContent = on ? 'Alerts on' : 'Alert me';
    node.setAttribute('aria-pressed', String(on));
    node.title = on
      ? 'Notifying you of new stories from these countries while this page is in the background'
      : 'Notify me of new stories from these countries while this page is in the background';
  };
  if ('Notification' in window) render();
  else node.hidden = true;
  return node;
}
