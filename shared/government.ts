/** Who is in a country's government: what the worker sends and the page shows. */

export interface LeaderView {
  role: string;
  name: string;
  since: string | null;
  source: { source: string; url: string | null; retrievedAt: string };
}

export interface Member {
  /** "Minister of Finance". */
  role: string;
  name: string;
  /** The day it was taken up, where that is known. */
  since: string | null;
  /** Where Wikidata says so. Without it, the directory does. */
  url?: string;
}

export interface Government {
  iso2: string;
  /** Its heads, by both sources: what the country's page has, or newer. */
  leaders: LeaderView[];
  /** Everybody else. */
  members: Member[];
  /**
   * `listed`: the CIA's directory, with whoever Wikidata says came since.
   * `recent`: only Wikidata, as the directory has none or one from before the
   * present head of government. That is seldom everybody.
   */
  basis: 'listed' | 'recent' | null;
  /** The day the directory says its list is from, also where it is too old to show. */
  listedOn: string | null;
  /** Posts that have changed hands since, or were given up. */
  changed: number;
  /** Whether Wikidata could be asked about changes at all. */
  compared: boolean;
  /** The country's page in the directory. */
  directory: string | null;
  /** When both were last asked. */
  checkedAt: string | null;
  /** It is being fetched for the first time. Ask again shortly. */
  pending?: boolean;
  /** Neither source could be read, and there is nothing from before. */
  failed?: boolean;
}
