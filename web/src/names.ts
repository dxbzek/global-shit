import { COUNTRY_NAMES } from './countries.generated';

/** For the map and for lists, where the full name would not fit. */
const SHORT_NAMES: Record<string, string> = {
  AE: 'UAE',
  BA: 'Bosnia',
  CD: 'DR Congo',
  CF: 'Central African Rep.',
  CG: 'Congo',
  DO: 'Dominican Rep.',
};

const NAMES = new Map(COUNTRY_NAMES.map(([iso2, name]) => [iso2, name]));

/** Known before anything has been fetched. */
export const countryName = (iso2: string): string => NAMES.get(iso2) ?? iso2;

export const shortName = (iso2: string, name: string): string => SHORT_NAMES[iso2] ?? name;

/** For a narrow column: the full name wherever it fits. */
export const listName = (c: { iso2: string; name: string }): string => (c.name.length > 26 ? shortName(c.iso2, c.name) : c.name);
