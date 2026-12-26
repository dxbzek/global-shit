import type { Globe } from './globe';
import { button, el } from './ui/dom';

/** What the rest of the page asks of the globe. */
export type AnyGlobe = Omit<Pick<Globe, keyof Globe>, 'widget' | 'sky'>;

/** Stands in for the globe where there is none: the news needs nothing from it. */
export const noGlobe = (): AnyGlobe => ({
  render() {},
  onFrame() {},
  setImagery: () => Promise.resolve(),
  setTime() {},
  setWeather() {},
  inView: () => null,
  loadCountries: () => Promise.resolve(),
  setStatuses() {},
  select() {},
  setPins() {},
  setCities() {},
  setQuakes() {},
  setFires() {},
  setLayer() {},
  drawLines() {},
  clearLines() {},
  project: () => null,
  goHome() {},
  rest() {},
  flyTo() {},
  visit() {},
  lookAt() {},
  zoom() {},
  holdZoom() {},
  pan() {},
  canShow: () => false,
  turnTowards() {},
  point() {},
});

/** Says in the globe's place why it is not there, and what can be done about it. */
export function sayWhy(app: HTMLElement, map: HTMLElement, why: string, action?: { label: string; run: () => void }): void {
  if (app.hasAttribute('data-no-globe')) return;
  app.setAttribute('data-no-globe', '');
  map.append(
    el('div', { class: 'globe-off', role: 'status' }, [
      el('p', { text: why }),
      action ? button({ class: 'globe-again' }, [action.label], action.run) : null,
    ]),
  );
}
