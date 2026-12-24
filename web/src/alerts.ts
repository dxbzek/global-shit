import { api } from './api';
import { alertsWanted } from './prefs';

/**
 * Alerts on this device, sent by the server so that they arrive while World
 * Pulse is closed. web/public/sw.js shows them.
 *
 *   unavailable  this browser cannot
 *   install      an iPhone or iPad can, once the app is on its Home Screen
 *   blocked      the reader has refused notifications in the browser
 *   off, busy, on
 */
export type AlertsState = 'unavailable' | 'install' | 'blocked' | 'off' | 'busy' | 'on';

const APPLE_TOUCH = /iP(hone|ad|od)/.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
// The static preview is served from a folder and has no server to send anything.
const HOSTED = import.meta.env.BASE_URL === '/';
const ABLE = HOSTED && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

const bytes = (text: string): Uint8Array<ArrayBuffer> =>
  Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

export class DeviceAlerts {
  private busy = false;
  private timer: number | undefined;

  constructor(
    private readonly countries: () => ReadonlySet<string>,
    private readonly onChange: () => void,
  ) {}

  get state(): AlertsState {
    if (!ABLE) return HOSTED && APPLE_TOUCH && !('PushManager' in window) ? 'install' : 'unavailable';
    if (this.busy) return 'busy';
    if (Notification.permission === 'denied') return 'blocked';
    return alertsWanted.get() && Notification.permission === 'granted' ? 'on' : 'off';
  }

  /** Must be called from a click: browsers only ask for permission then. */
  async turnOn(): Promise<void> {
    this.busy = true;
    this.onChange();
    try {
      if ((await Notification.requestPermission()) !== 'granted') return;
      await this.register();
      alertsWanted.set(true);
    } finally {
      this.busy = false;
      this.onChange();
    }
  }

  async turnOff(): Promise<void> {
    alertsWanted.set(false);
    this.onChange();
    const registration = await navigator.serviceWorker.getRegistration('/');
    const subscription = await registration?.pushManager.getSubscription();
    if (!subscription) return;
    // The browser's end first. If the server cannot be told, it finds out from
    // the push service the next time it sends something.
    await subscription.unsubscribe();
    await api.leaveAlerts(subscription.endpoint);
  }

  /** Tells the server what is watched now. Called on every visit and change. */
  sync(): void {
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => {
      if (this.state !== 'on') return;
      this.register().catch((err: unknown) => console.warn('alerts could not be brought up to date:', err));
    }, 800);
  }

  private async register(): Promise<void> {
    const registration = await navigator.serviceWorker.register('/sw.js');
    await navigator.serviceWorker.ready;
    const { key } = await api.alertsKey();
    const applicationServerKey = bytes(key);
    let subscription = await registration.pushManager.getSubscription();
    const held = subscription?.options.applicationServerKey;
    // Made for a server that has since been set up anew: it cannot be used.
    if (held && new Uint8Array(held).join() !== applicationServerKey.join()) {
      await subscription!.unsubscribe();
      subscription = null;
    }
    subscription ??= await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey });
    await api.joinAlerts(subscription, [...this.countries()]);
  }
}
