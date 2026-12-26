import { $, button, el } from './dom';

/** Short messages over the map. Persistent state belongs in the status menu. */

const open = new Map<string, HTMLElement>();

export type ToastKind = 'info' | 'error' | 'alert';

export function toast(
  message: string,
  opts: { kind?: ToastKind; key?: string; action?: { label: string; run: () => void }; ms?: number } = {},
): () => void {
  const { kind = 'info', key = message, action, ms = kind === 'error' ? 12_000 : 7000 } = opts;
  // One per distinct subject, replaced rather than repeated.
  open.get(key)?.remove();

  const close = () => {
    node.remove();
    if (open.get(key) === node) open.delete(key);
  };
  const node = el('div', { class: 'toast', 'data-kind': kind, role: 'status' }, [
    el('span', { class: 'toast-text', text: message }),
    action
      ? button({ class: 'toast-action' }, [action.label], () => {
          close();
          action.run();
        })
      : null,
    button({ class: 'toast-x', 'aria-label': 'Dismiss' }, [el('span', { 'aria-hidden': 'true', text: '×' })], close),
  ]);
  open.set(key, node);
  $('#toasts').append(node);
  window.setTimeout(close, ms);
  return close;
}

/** Polite announcement for screen readers when content changes live. */
export const announce = (message: string): void => {
  $('#announcer').textContent = message;
};
