/** Whose is what, as the scripts that build the map read OpenStreetMap. */
import iso from 'i18n-iso-countries';

/** Parts of the world without a page of their own, and whose they are. */
const PARENT = {
  GUF: 'FR', GLP: 'FR', MTQ: 'FR', MYT: 'FR', REU: 'FR', SJM: 'NO', BVT: 'NO', BES: 'NL',
  CCK: 'AU', CXR: 'AU', GIB: 'GB', TKL: 'NZ', UMI: 'US', XKX: '',
};
export const isoOf = (a3) => PARENT[a3] ?? iso.alpha3ToAlpha2(a3) ?? '';

/**
 * Where two countries list the same ground, the smaller has it: an enclave from
 * the country round it, Western Sahara from Morocco, Crimea for Ukraine. These
 * come first regardless: East Jerusalem, Abyei, Madha, and the east bank of the Danube, which Serbia holds.
 */
export const FIRST = ['PSE', 'SDN', 'OMN', 'SRB'];

/** Drawn dashed: the line itself is what the two disagree on. A box limits it to a stretch. */
const DISPUTED = [
  ['EH', 'MA'], ['IL', 'PS'], ['IL', 'SY'], ['', 'RS'],
  ['IN', 'PK', [73, 32.4, 78, 37.2]], ['CN', 'IN', [77, 31.5, 81, 36]], ['CN', 'IN', [91.4, 26.5, 97.6, 29.6]],
  ['CN', 'PK', [74, 34, 79, 38]],
  ['EG', 'SD', [33, 21.5, 37.5, 23.5]], ['KE', 'SS'], ['HR', 'RS', [18.8, 45.2, 19.3, 45.95]],
];
/** Where the line between two countries is disputed. `a` comes before `b` in the alphabet. */
export const boxesOf = (a, b) => DISPUTED.filter(([p, q]) => p === a && q === b).map(([, , box]) => box ?? [-180, -90, 180, 90]);
export const isIn = (boxes, [x, y]) => boxes.some(([w, s, e, n]) => x >= w && x <= e && y >= s && y <= n);
