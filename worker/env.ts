import type { PulseHub } from './hub';
import type { WeatherHub } from './weather';

export interface Env {
  /** The one Durable Object that holds the news and pushes it to readers. */
  HUB: DurableObjectNamespace<PulseHub>;
  /** Another, which keeps the last day of the world's weather. */
  WEATHER: DurableObjectNamespace<WeatherHub>;
  ASSETS: Fetcher;
  /**
   * Workers AI, which puts reports in other languages into English. Without it
   * they are left out and everything else works. See lib/translate.ts.
   */
  AI?: { run(model: string, input: unknown): Promise<unknown> };
  /** Optional. UCDP now requires one: https://ucdp.uu.se/apidocs/ */
  UCDP_API_TOKEN?: string;
  /** Optional second conflict dataset. */
  ACLED_API_KEY?: string;
  ACLED_EMAIL?: string;
  /** Optional. Enables Google Photorealistic 3D Tiles in the globe. */
  GOOGLE_MAPS_API_KEY?: string;
  /** Optional. Enables Cesium Ion imagery and terrain. */
  CESIUM_ION_TOKEN?: string;
  /**
   * Local development only. `workerd` resolves DNS itself and ignores HTTP
   * proxy variables, so in a sandboxed container every upstream fetch fails.
   * Setting this routes outbound requests through scripts/dev-fetch-bridge.mjs
   * (or scripts/fixture-bridge.mjs, which needs no network at all). It is
   * never set in production.
   */
  FETCH_BRIDGE?: string;
  /**
   * Tests only, and ignored unless FETCH_BRIDGE is set. Multiplies every wait
   * in the hub's loop, so 0.1 runs it ten times faster than real sources
   * should ever be asked.
   */
  PACE_SCALE?: string;
}
