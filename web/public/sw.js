/**
 * Shows alerts while World Pulse is closed. Sent by worker/alerts.ts.
 *
 * It does not touch the page's own requests: this app is about what is new, and
 * nothing here may ever answer with something old.
 */

self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('push', (event) => {
  let note = {};
  try {
    note = event.data.json();
  } catch {
    // Something has to be shown for every message, or the browser stops them.
  }
  event.waitUntil(
    self.registration.showNotification(note.title || 'World Pulse', {
      body: note.body || 'There is news from a country you watch.',
      tag: note.tag || 'world-pulse',
      icon: '/icons/icon-192.png',
      badge: '/icons/badge.png',
      timestamp: Date.parse(note.at) || Date.now(),
      data: { url: note.url || '/' },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const { url } = event.notification.data;
  event.waitUntil(
    (async () => {
      const pages = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const [page] = pages.sort((a, b) => Number(b.focused) - Number(a.focused));
      if (!page) return self.clients.openWindow(url);
      page.postMessage({ open: url });
      return page.focus();
    })(),
  );
});

/** The browser changed this device's address. Without this, alerts would just stop. */
self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil(
    (async () => {
      const old = event.oldSubscription;
      if (!old) return; // The page sees to it the next time it is opened.
      const next = event.newSubscription ?? (await self.registration.pushManager.subscribe(old.options));
      await fetch('/api/alerts', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ subscription: next, replaces: old.endpoint }),
      });
    })(),
  );
});
