/**
 * Small DOM helpers.
 *
 * Everything is built with createElement and textContent rather than
 * innerHTML, because every string rendered here comes from a news feed or a
 * SPARQL label. Treating that as markup would be an injection waiting to
 * happen, so it is never parsed as HTML.
 */

import { now } from '../clock';

type Attrs = Record<string, string | number | boolean | null | undefined>;
type Child = Node | string | null | undefined | false;

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Attrs = {},
  children: Child[] = [],
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value == null || value === false) continue;
    if (key === 'class') node.className = String(value);
    else if (key === 'text') node.textContent = String(value);
    else if (key === 'style') node.setAttribute('style', String(value));
    else node.setAttribute(key, String(value));
  }
  for (const child of children) {
    if (child == null || child === false) continue;
    node.append(typeof child === 'string' ? document.createTextNode(child) : child);
  }
  return node;
}

/** A button, wired up. Every control in the app is a real one. */
export function button(attrs: Attrs, children: Child[], onClick: (event: MouseEvent) => void): HTMLButtonElement {
  const node = el('button', { type: 'button', ...attrs }, children);
  node.addEventListener('click', onClick);
  return node;
}

export function clear(node: Element): void {
  node.replaceChildren();
}

export const $ = <T extends Element = HTMLElement>(sel: string, root: ParentNode = document): T => {
  const found = root.querySelector<T>(sel);
  if (!found) throw new Error(`missing element: ${sel}`);
  return found;
};

/** Relative time, e.g. "4m ago". Short enough for a dense list. */
export function timeAgo(iso: string): string {
  const ms = now() - Date.parse(iso);
  if (!Number.isFinite(ms)) return 'unknown time';
  const s = Math.round(ms / 1000);
  if (s < 45) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.round(h / 24);
  if (d < 30) return `${d}d ago`;
  return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

/** "3½ hours ago", for a person rather than a table. */
export function ago(at: number): string {
  const mins = Math.max(0, Math.round((now() - at) / 60_000));
  if (mins < 90) return `${mins} ${mins === 1 ? 'minute' : 'minutes'} ago`;
  const halves = Math.round(mins / 30);
  return `${Math.floor(halves / 2)}${halves % 2 ? '½' : ''} hours ago`;
}

/** The same for a time to come. */
export function ahead(at: number): string {
  const hours = Math.round((at - now()) / 3_600_000);
  if (hours < 1) return 'for now';
  if (hours <= 36) return `in ${hours} ${hours === 1 ? 'hour' : 'hours'}`;
  return `in ${(Math.round(hours / 12) / 2).toString().replace('.5', '½')} days`;
}

/**
 * A calendar date the source gave with no time, such as a trading day. Read as
 * UTC, because local time would show the day before anywhere west of London.
 */
export const calendarDay = (iso: string): string =>
  new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' });

/** Absolute time for the title attribute, so the exact moment is available. */
export function exactTime(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? 'unknown' : d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

/** A <time> element carrying both the relative and the exact time. */
export const timeEl = (iso: string): HTMLElement =>
  el('time', { datetime: iso, title: exactTime(iso), 'data-ago': '', text: timeAgo(iso) });

/** Brings every relative time on the page up to date. */
export function refreshTimes(): void {
  for (const node of document.querySelectorAll<HTMLTimeElement>('time[data-ago]')) {
    const text = timeAgo(node.dateTime);
    if (node.textContent !== text) node.textContent = text;
  }
}

/**
 * Real national flag, from flagcdn's SVG set. Falls back to hiding itself
 * rather than showing a broken-image glyph.
 */
export function flag(iso2: string, name: string, size = 64): HTMLImageElement {
  const img = el('img', {
    class: 'flag',
    src: `https://flagcdn.com/w${size}/${iso2.toLowerCase()}.png`,
    srcset: `https://flagcdn.com/w${size * 2}/${iso2.toLowerCase()}.png 2x`,
    alt: `Flag of ${name}`,
    width: String(Math.round(size / 2)),
    height: String(Math.round(size / 2 * 0.75)),
    loading: 'lazy',
    decoding: 'async',
  });
  img.addEventListener('error', () => {
    img.remove();
  });
  return img;
}

/** Source link shown beside a fact. Always carries the source's own name. */
export function cite(source: { source: string; url: string | null; retrievedAt?: string }): HTMLElement {
  const label = source.source;
  if (!source.url) {
    return el('span', { class: 'cite', text: label, title: 'This source provides no direct link.' });
  }
  return el(
    'a',
    {
      class: 'cite',
      href: source.url,
      target: '_blank',
      rel: 'noopener noreferrer',
      title: source.retrievedAt ? `${label} - retrieved ${exactTime(source.retrievedAt)}` : label,
    },
    [label],
  );
}

/** Row of key and value, with an optional citation under the value. */
export function dataRow(key: string, value: Child[], source?: { source: string; url: string | null }): HTMLElement {
  return el('div', { class: 'row' }, [
    el('span', { class: 'k', text: key }),
    el('span', { class: 'v' }, [...value, source ? el('div', {}, [cite(source)]) : null]),
  ]);
}

/** Consistent "No data" treatment, used anywhere a source gave nothing. */
export const noData = (why: string): HTMLElement =>
  el('span', { class: 'no-data', title: why, text: 'No data' });

/** Skeleton block for loading states. */
export const skeleton = (height: number, width = '100%'): HTMLElement =>
  el('div', { class: 'skeleton', style: `height:${height}px;width:${width}` });

export const icon = (path: string, box = 16): SVGSVGElement => {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', `0 0 ${box} ${box}`);
  svg.setAttribute('aria-hidden', 'true');
  const shape = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  shape.setAttribute('d', path);
  svg.append(shape);
  return svg;
};
/** The sign for a cyclone on weather charts everywhere. */
export const STORM_SIGN = 'M8 5.4a2.6 2.6 0 1 0 0 5.2 2.6 2.6 0 0 0 0-5.2zM12.6 1.6C8 1.4 3.6 3.4 3.6 8M3.4 14.4c4.6.2 9-1.8 9-6.4';
export const FLAME = 'M8.6 1.2c.4 2.4 4.6 4.3 4.6 8.3a5.2 5.2 0 0 1-10.4 0c0-2 1-3.3 2-4.3.2 1.1.6 1.7 1.3 2.1C6 5 6.8 2.8 8.6 1.2z';
/** The hottest of it, inside the other. */
export const FLAME_HEART = 'M8.2 7.8c.3 1.2 2 1.9 2 3.7a2.2 2.2 0 0 1-4.4 0c0-1.7 1.6-2.2 2.4-3.7z';
