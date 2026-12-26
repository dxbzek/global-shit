import type { Storm } from './weather';

/** A large fire, as satellites have seen it over the last day. */
export interface Fire {
  /** Where it is, near enough to be the same one the next time it is looked at. */
  id: string;
  lon: number;
  lat: number;
  /** From one end of it to the other. */
  km: number;
  /** The heat it gave off when it was strongest, in megawatts, all of it together. */
  mw: number;
  /** When a satellite last saw it burn. They pass about every twelve hours. */
  last: number;
  /** "55 km south-west of Albany, Australia". */
  place: string;
  /** What it is called, for the American ones that have a name. */
  name?: string;
}

/** What /api/hazards answers. */
export interface HazardIndex {
  now: number;
  storms: Storm[];
  fires: Fire[];
}
