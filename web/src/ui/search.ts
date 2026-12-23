import { api, type SearchHit } from '../api';
import { $, el, flag } from './dom';

/**
 * The search box: countries as you type, with the same words offered as a
 * headline search underneath.
 */
export function installSearch(open: (iso2: string) => void, searchHeadlines: (q: string) => void): HTMLInputElement {
  const input = $<HTMLInputElement>('#search-input');
  const list = $('#search-results');
  type Option = { hit: SearchHit } | { headlines: string };
  let options: Option[] = [];
  let cursor = -1;
  let timer: number | undefined;
  let run = 0;

  const render = () => {
    list.replaceChildren(
      ...options.map((o, i) => {
        const node = el(
          'div',
          { class: 'search-result', role: 'option', id: `search-opt-${i}`, 'aria-selected': String(i === cursor) },
          'hit' in o
            ? [flag(o.hit.iso2, o.hit.name, 32), el('span', { class: 'name', text: o.hit.name }), el('span', { class: 'meta', text: o.hit.capital ?? '' })]
            : [el('span', { class: 'name', text: `Headlines containing “${o.headlines}”` })],
        );
        // Before blur, so choosing with the pointer keeps the click.
        node.addEventListener('pointerdown', (e) => e.preventDefault());
        node.addEventListener('click', () => choose(i));
        return node;
      }),
    );
    list.hidden = !options.length;
    input.setAttribute('aria-expanded', String(options.length > 0));
    if (cursor >= 0) input.setAttribute('aria-activedescendant', `search-opt-${cursor}`);
    else input.removeAttribute('aria-activedescendant');
  };

  const close = () => {
    run += 1;
    window.clearTimeout(timer);
    options = [];
    cursor = -1;
    render();
  };

  const choose = (index: number) => {
    const option = options[index];
    if (!option) return;
    input.value = '';
    close();
    input.blur();
    if ('hit' in option) open(option.hit.iso2);
    else searchHeadlines(option.headlines);
  };

  input.addEventListener('input', () => {
    const q = input.value.trim();
    window.clearTimeout(timer);
    if (q.length < 2) {
      close();
      return;
    }
    const mine = ++run;
    // Debounced, so typing a country name is one request, not seven.
    timer = window.setTimeout(async () => {
      let hits: SearchHit[] = [];
      try {
        hits = (await api.search(q)).results;
      } catch {
        // The headline search still works without it.
      }
      if (mine !== run) return;
      options = [...hits.slice(0, 7).map((hit) => ({ hit })), { headlines: q }];
      cursor = 0;
      render();
    }, 140);
  });

  input.addEventListener('keydown', (e) => {
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && options.length) {
      e.preventDefault();
      cursor = (cursor + (e.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length;
      render();
      list.children[cursor]?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter' && cursor >= 0) {
      e.preventDefault();
      choose(cursor);
    } else if (e.key === 'Escape') {
      e.stopPropagation();
      if (options.length) close();
      else input.blur();
    }
  });
  input.addEventListener('blur', close);
  return input;
}
