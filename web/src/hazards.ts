import type { Fire, HazardIndex } from '../../shared/hazards';
import type { Storm } from '../../shared/weather';
import { api } from './api';
import { now } from './clock';
import { stormAt } from './storm-track';

/** The server has new ones every half hour at the soonest. */
const EVERY = 10 * 60_000;

/** The storms and large fires there are now, kept current while the page is looked at. */
export class Hazards {
  storms: Storm[] = [];
  fires: Fire[] = [];
  private asked = 0;

  constructor(private readonly onChange: () => void) {}

  start(): void {
    void this.load();
    window.setInterval(() => this.refresh(), 60_000);
    document.addEventListener('visibilitychange', () => this.refresh());
  }

  private refresh(): void {
    if (!document.hidden && Date.now() - this.asked >= EVERY) void this.load();
  }

  private async load(): Promise<void> {
    this.asked = Date.now();
    try {
      const { storms, fires }: HazardIndex = await api.hazards();
      // One not reported on for half a day may be anywhere.
      this.storms = storms.filter((s) => stormAt(s, now()));
      this.fires = fires;
      this.onChange();
      // A server that has only just started is still fetching them.
      if (!fires.length) this.asked -= EVERY - 60_000;
    } catch (err) {
      // The ones there were stay: they are hours old in any case.
      console.warn('storms and fires:', (err as Error).message);
      this.asked -= EVERY - 60_000;
    }
  }
}
