import { button, icon } from './dom';
import { toast } from './toast';

/**
 * Passing a page on.
 *
 * A phone has its own way of doing that, with the reader's own chats in it. On a
 * computer that is a detour, and the link is copied. What the link shows where it
 * is pasted is made by the worker: see worker/share.ts.
 */

export interface Shared {
  title: string;
  /** The page's query string. */
  search: string;
}

const SIGN = 'M8 10V2.4M5.1 5.1 8 2.2l2.9 2.9M4.6 7.5H3v6.3h10V7.5h-1.6';

export async function share({ title, search }: Shared): Promise<void> {
  const url = new URL(search || './', new URL('.', location.href)).href;
  if (typeof navigator.share === 'function' && matchMedia('(pointer: coarse)').matches) {
    try {
      await navigator.share({ title, url });
      return;
    } catch (err) {
      // Closed again without choosing anybody.
      if ((err as Error).name === 'AbortError') return;
    }
  }
  try {
    await navigator.clipboard.writeText(url);
    toast(`Link copied: ${title}`, { key: 'share', ms: 4000 });
  } catch {
    // Not every browser lets a page copy. The link can still be copied by hand.
    toast(url, { key: 'share', ms: 20_000 });
  }
}

export const shareButton = (label: string, what: () => Shared): HTMLButtonElement =>
  button({ class: 'share', 'aria-label': label, title: label }, [icon(SIGN)], () => void share(what()));
