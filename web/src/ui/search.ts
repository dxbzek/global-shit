import { api, type Place } from '../api';
import { Finder, type Found } from '../find';
import { $, el, flag } from './dom';

export interface SearchOptions {
  finder: Finder;
  onCountry: (iso2: string) => void;
  onPlace: (place: Place) => void;
  onHeadlines: (q: string) => void;
  /** The box is in use, or no longer. */
  onBusy: (busy: boolean) => void;
}

/**
 * The search box: countries and cities as you type, with the same words
 * offered as a headline search underneath. Nothing here waits for the server.
 */
export function installSearch({ finder, onCountry, onPlace, onHeadlines, onBusy }: SearchOptions): HTMLInputElement {
  const input = $<HTMLInputElement>('#search-input');
  const list = $('#search-results');
  type Option = Found | { key: 'headlines'; q: string };
  let options: Option[] = [];
  let cursor = -1;
  /** Kept from one letter to the next, so that flags do not blink. */
  const rows = new Map<string, HTMLElement>();
  const said = el('span', { class: 'name' });

  const rowOf = (o: Option): HTMLElement => {
    let row = rows.get(o.key);
    if (!row) {
      row = el(
        'div',
        { class: 'search-result', role: 'option' },
        'q' in o ? [said] : [flag(o.iso2, '', 32), el('span', { class: 'name', text: o.name }), el('span', { class: 'meta', text: o.note })],
      );
      // Before blur, so choosing with the pointer keeps the click.
      row.addEventListener('pointerdown', (e) => e.preventDefault());
      row.addEventListener('click', () => choose(options.findIndex((x) => x.key === o.key)));
      row.addEventListener('pointermove', () => point(options.findIndex((x) => x.key === o.key)));
      rows.set(o.key, row);
    }
    if ('q' in o) said.textContent = `Headlines containing “${o.q}”`;
    return row;
  };

  const point = (at: number) => {
    if (at === cursor) return;
    cursor = at;
    mark();
  };
  const mark = () => {
    [...list.children].forEach((row, i) => {
      row.id = `search-opt-${i}`;
      row.setAttribute('aria-selected', String(i === cursor));
    });
    if (cursor >= 0) input.setAttribute('aria-activedescendant', `search-opt-${cursor}`);
    else input.removeAttribute('aria-activedescendant');
  };

  const show = (next: Option[]) => {
    options = next;
    cursor = next.length ? 0 : -1;
    list.replaceChildren(...next.map(rowOf));
    list.hidden = !next.length;
    list.scrollTop = 0;
    input.setAttribute('aria-expanded', String(next.length > 0));
    mark();
    if (rows.size > 200) for (const [key, row] of rows) if (!row.isConnected) rows.delete(key);
  };
  const close = () => show([]);
  const look = () => {
    const q = input.value.trim();
    show(q ? [...finder.find(q), ...(q.length > 1 ? [{ key: 'headlines' as const, q }] : [])] : []);
  };

  const choose = (index: number) => {
    const option = options[index];
    if (!option) return;
    input.value = '';
    close();
    input.blur();
    if ('q' in option) onHeadlines(option.q);
    else if (option.place) onPlace(option.place);
    else onCountry(option.iso2);
  };

  let asked = false;
  /** The towns, and what else countries are called. Countries are found without it. */
  const fetchFile = () => {
    if (asked) return;
    asked = true;
    api.searchFile().then(
      (file) => {
        finder.setFile(file);
        if (document.activeElement === input && cursor <= 0) look();
      },
      // Asked again the next time the box is used.
      () => (asked = false),
    );
  };

  input.addEventListener('pointerenter', fetchFile);
  const use = () => {
    fetchFile();
    onBusy(true);
    look();
  };
  input.addEventListener('focus', use);
  input.addEventListener('blur', () => {
    onBusy(false);
    close();
  });
  input.addEventListener('input', look);
  input.addEventListener('keydown', (e) => {
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && options.length) {
      e.preventDefault();
      point((cursor + (e.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length);
      list.children[cursor]?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter' && !e.isComposing && cursor >= 0) {
      e.preventDefault();
      choose(cursor);
    } else if (e.key === 'Escape') {
      e.stopPropagation();
      if (options.length) close();
      else input.blur();
    }
  });
  // The box is there before the rest of the page is, and somebody may be typing in it already.
  if (document.activeElement === input) use();
  return input;
}
