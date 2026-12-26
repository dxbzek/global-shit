import { fold } from '../../shared/fold';
import type { Government, Member } from '../../shared/government';
import { COUNTRIES } from './countries.generated';

/**
 * Two sources tell who is in a government, and neither will do alone. The
 * CIA's directory has every post, but a country's page can go a year without
 * being looked at. Wikidata has a change within days, but not every post. So
 * the directory's list is taken, and what Wikidata says has changed since the
 * day it is from is put right in it.
 */

export interface Listed {
  /** The day the directory gives for it. */
  on: string;
  url: string;
  members: Array<{ role: string; name: string }>;
}

/** One time in office, as Wikidata has it. */
export interface Holding {
  person: string;
  personId: string;
  role: string;
  roleId: string;
  start: string | null;
  end: string | null;
}

export interface Head {
  role: string;
  name: string;
  since: string | null;
  /** By the directory. */
  listed?: true;
}

// --- how the directory writes ----------------------------------------------

const SHORT: Array<[RegExp, string]> = [
  [/\bAdmin\. Min\./g, 'Administrative Minister'],
  [/\bMin (?=of|for)/g, 'Minister '],
  [/\bSec\. ?Gen\./g, 'Secretary General'],
  [/\bAtty\. ?Gen\./g, 'Attorney General'],
  [/\bMin\./g, 'Minister'],
  [/\bMins\./g, 'Ministers'],
  [/\bDep\./g, 'Deputy'],
  [/\bSec\./g, 'Secretary'],
  [/\bPres\./g, 'President'],
  [/\bGen\./g, 'General'],
  [/\bChmn\./g, 'Chairman'],
  [/\bGovt\./g, 'Government'],
  [/\bGov\./g, 'Governor'],
  [/\bAdmin\./g, 'Administration'],
  [/\bIntl\./g, 'International'],
  [/\bNatl\./g, 'National'],
  [/\bDel\./g, 'Delegate'],
  [/\bDir\./g, 'Director'],
  [/\bCtte\./g, 'Committee'],
  [/\bComm\./g, 'Commission'],
  [/\bFed\./g, 'Federal'],
  [/\bDept\./g, 'Department'],
  [/\bDev\./g, 'Development'],
  [/\bAsst\./g, 'Assistant'],
  [/\bRep\./g, 'Republic'],
  [/\s*&\s*/g, ' and '],
];

/** "Min. of Agriculture, Forestry, & Fisheries", in whole words. */
export const roleInFull = (role: string): string =>
  SHORT.reduce((text, [short, whole]) => text.replace(short, whole), role).replace(/\s+/g, ' ').replace(/[\s*]+$/, '').trim();

/** "ISHIBA Shigeru" is Ishiba Shigeru. The capitals mark the family name. */
export function nameInFull(name: string): string {
  return name
    .replace(/\((?:OIC|O\.I\.C\.)\)/g, '(officer in charge)')
    .replace(/\(Acting\)/gi, '(acting)')
    .split(' ')
    .map((word, n) =>
      n > 0 && /^(?:II|III|IV|V|VI|VII|VIII|IX|X|XI|XII|XIV|XVI),?$/.test(word)
        ? word
        : word.replace(/\bMC(?=\p{Lu})/gu, 'Mc').replace(/\p{Lu}{2,}/gu, (run) => run[0] + run.slice(1).toLowerCase()),
    )
    .join(' ')
    .trim();
}

// --- telling whether two mean the same --------------------------------------

/** Parts of names that many people share, or that one source gives and another leaves out. */
const PARTICLES = new Set('al el bin bint ben ibn de del della da das do dos di la le las los du van von der den i y e jr sr ii iii iv dr sir acting officer in charge'.split(' '));

const nameParts = (name: string): string[] => fold(name).replace(/[^\p{L}\s]/gu, ' ').split(/\s+/).filter((w) => w.length > 1 && !PARTICLES.has(w));

/** Letters to change to get from one to the other. */
function apart(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length]!;
}

/** Names from other scripts are spelled in more than one way: Khachatryan, and Khachaturyan. */
const sameWord = (a: string, b: string): boolean => a === b || apart(a, b) <= Math.floor(Math.max(a.length, b.length) / 4.5);

/** Names so common that having one in common says nothing, and those of whole ruling houses. */
const COMMON = ['muhammad', 'mohamed', 'ahmad', 'abdullah', 'jose', 'maria', 'john', 'sabah', 'thani', 'khalifa', 'nahyan', 'maktoum', 'saud'];
const common = (word: string): boolean => COMMON.some((c) => sameWord(word, c));

/** Whether two names are one person's. Unsure means no. */
export function samePerson(a: string, b: string): boolean {
  const [x, y] = [[...new Set(nameParts(a))], [...new Set(nameParts(b))]];
  if (!x.length || !y.length) return false;
  if (sameWord(x.join(''), y.join(''))) return true;
  const shared = x.filter((w) => y.some((v) => sameWord(w, v)));
  return shared.length >= 2 && shared.length / Math.min(x.length, y.length) > 0.6 && !shared.every(common);
}

/** The same of two who are said to lead one country at one time. Then one name in common will do: Nizar Amidi, and Nizar Muhammad Said Amedi. */
export const sameLeader = (a: string, b: string): boolean =>
  samePerson(a, b) ||
  nameParts(a).some((w) => w.length > 3 && !common(w) && nameParts(b).some((v) => sameWord(w, v))) ||
  sameWord(fold(a).replace(/\W/g, ''), fold(b).replace(/\W/g, ''));

const EMPTY = new Set('of the and for in a an to on with at minister ministers ministry secretary secretaries department office affairs matters national federal'.split(' '));
const SPELLED: Record<string, string> = { defence: 'defense', labour: 'labor', economic: 'economy', financial: 'finance', programme: 'program', organisation: 'organization', forests: 'forestry', cultural: 'culture', armies: 'defense', armed: 'defense', home: 'interior', educational: 'education', ecological: 'environment' };
const JUNIOR = /\b(?:deputy|vice|assistant|under|parliamentary|junior|delegate|associate)\b|\bministers? of state\b|\bsecretar(?:y|ies) of state (?:for|to|in)\b.*\bunder\b|\bstate minister\b/i;

interface Role {
  words: Set<string>;
  junior: boolean;
}

function readRole(role: string): Role {
  const plain = fold(role.replace(/&/g, ' and ')).replace(/[^\p{L}\s]/gu, ' ').replace(/\b(minister|secretary)s? of state (?=for|of|in)/g, '$1 ');
  const words = plain.split(/\s+/).filter((w) => w.length > 1 && !EMPTY.has(w));
  return {
    words: new Set(words.map((w) => SPELLED[w] ?? (w.length > 4 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w))),
    junior: JUNIOR.test(role),
  };
}

/** How much two posts have in common, from 0 to 1. A minister's deputy has another post. */
export const likeRole = (a: string, b: string): number => compareRoles(a, b).like;

function compareRoles(a: string, b: string): { like: number; within: boolean } {
  const [x, y] = [readRole(a), readRole(b)];
  if (x.junior !== y.junior || !x.words.size || !y.words.size) return { like: 0, within: false };
  let shared = 0;
  for (const w of x.words) if (y.words.has(w)) shared += 1;
  return { like: shared / (x.words.size + y.words.size - shared), within: shared === Math.min(x.words.size, y.words.size) };
}

/** "Minister for Reconstruction of Japan", on a page about Japan. */
export function roleAtHome(role: string, iso2: string): string {
  const { names = [], demonyms = [] } = COUNTRIES[iso2]?.match ?? {};
  const own = [...names, COUNTRIES[iso2]?.name ?? '', ...demonyms].filter(Boolean).sort((a, b) => b.length - a.length)
    .map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  const short = own
    ? role
        .replace(new RegExp(`\\s*(?:,|\\bof|\\bin|\\bfor)\\s+(?:the\\s+)?(?:Republic of\\s+|Kingdom of\\s+)?(?:${own})$`, 'i'), '')
        .replace(new RegExp(`\\s*\\((?:${own})\\)$`, 'i'), '')
        .replace(new RegExp(`^(?:the\\s+)?(?:${own})\\s+(?=\\p{L})`, 'iu'), '')
    : role;
  // "Prime Minister of France" is that. "Minister" would say nothing.
  const kept = /^(?:minister|secretary|deputy|ministry)$/i.test(short.trim()) ? role : short.trim();
  return kept.charAt(0).toUpperCase() + kept.slice(1);
}

// --- putting them together ---------------------------------------------------

const DAY = 86_400_000;
/** Ministers can be named a little before whoever leads them is sworn in. */
const BEFORE_HEAD_MS = 5 * DAY;
const ALIKE = 0.6;
/** Enough where all there is to one of them is in the other: "of Education", and "of Education, Culture and Sports". */
const WITHIN = 0.33;

const ACTING = '^(?:(?:acting|interim|transition(?:al)?) )*';
const PRESIDENT = new RegExp(`${ACTING}(?:federal )?president(?:$| of the republic|,? presidency council)`, 'i');
const MONARCH = /^(?:king|queen|emperor|sultan|amir|emir|grand duke|prince|pope|supreme pontiff)\b/i;
const OF_STATE = new RegExp(`${ACTING}(?:king|queen|emperor|sultan|amir|emir|grand duke|prince|pope|supreme pontiff|supreme leader|head of state|chief of state|captain regent|presidency member)(?:$|[ ,(])`, 'i');
const OF_GOVERNMENT = new RegExp(
  `${ACTING}(?:prime minister|premier|chancellor|head of government|taoiseach|chief minister|chairman,? (?:of the )?(?:council|cabinet) of ministers|president,? (?:of the )?(?:council of ministers|government))(?=$| ?[,(]| and )`, 'i');

type Office = 'Head of state' | 'Head of government';

/** Who the directory has at the head. A president with no prime minister leads the government too. */
function headsIn(listed: Listed, office: Office): Listed['members'] {
  const having = (what: RegExp) => listed.members.filter((m) => what.test(m.role));
  const [state, presidents, government] = [having(OF_STATE), having(PRESIDENT), having(OF_GOVERNMENT)];
  if (office === 'Head of state') return state.length ? state : presidents.slice(0, 1);
  return (government.length ? government : presidents).slice(0, 1);
}

/** A list from before this cannot say who is right about somebody whose first day is not known. */
const SETTLES_MS = 3 * 365 * DAY;

/**
 * Who is at the head, by both. Wikidata is quicker, but where nobody has put
 * in a change it still has whoever came before, and now and then a prank. So
 * the directory is believed about anybody who would have been there on the day
 * its list is from.
 */
export function headsBy<T extends Head>(heads: readonly T[], listed: Listed | null, now = Date.now()): Array<T | Head> {
  if (!listed) return [...heads];
  const settled = (role: Office, state: Array<T | Head>): Array<T | Head> => {
    const own = heads.filter((h) => h.role === role);
    const named = headsIn(listed, role);
    // No throne changes hands unnoticed, and kings go by more names than one.
    if (own.length && named.some((m) => MONARCH.test(m.role))) return own;
    // Where the president leads the government it is the president, and the next one too. A vice president standing in is not.
    if (role === 'Head of government' && named.length > 0 && headsIn(listed, 'Head of state')[0] === named[0]) {
      const president = state.find((h) => sameLeader(h.name, named[0]!.name) || (h.since ?? '') > listed.on);
      if (president && !own.some((h) => sameLeader(h.name, president.name))) return [{ ...president, role }];
    }
    if (!named.length || own.some((h) => named.some((m) => sameLeader(m.name, h.name)))) return own;
    if (own.some((h) => (h.since ?? '') > listed.on)) return own;
    if (own.some((h) => !h.since) && now - Date.parse(listed.on) > SETTLES_MS) return own;
    // The other office may be the same person's, by the name most people know.
    return named.map((m) => ({ ...(heads.find((h) => h.role !== role && samePerson(h.name, m.name)) ?? { name: m.name, since: null, listed: true as const }), role }));
  };
  const state = settled('Head of state', []);
  return [...state, ...settled('Head of government', state)];
}

/** Who leads the government, and otherwise the state. The newest, where one was not closed. */
export function leaderOf(heads: readonly Head[]): Head | null {
  const by = (role: string) => heads.filter((h) => h.role === role).sort((a, b) => (b.since ?? '').localeCompare(a.since ?? ''))[0];
  return by('Head of government') ?? by('Head of state') ?? null;
}

/** Whether the directory's list is from before the present government. */
export const isBefore = (listed: Listed, head: Head | null): boolean =>
  !!head?.since && head.since.slice(0, 10) > listed.on && !headsIn(listed, head.role as Office).some((m) => sameLeader(m.name, head.name));

/** Without a list to hold them against, those who came before this are as likely to have left unnoticed. */
const VOUCHED_MS = 3 * 365 * DAY;

/** The day from which changes matter. */
export function changesFrom(listed: Listed | null, head: Head | null, now = Date.now()): string {
  if (listed && !isBefore(listed, head)) return listed.on;
  const since = Date.parse(head?.since?.slice(0, 10) ?? '');
  return new Date(Math.max(since ? since - BEFORE_HEAD_MS : 0, now - VOUCHED_MS)).toISOString().slice(0, 10);
}

export function compose(iso2: string, listed: Listed | null, holdings: readonly Holding[], heads: readonly Head[]): Pick<Government, 'members' | 'basis' | 'changed' | 'listedOn'> {
  const head = leaderOf(heads);
  const listedOn = listed?.on ?? null;
  if (!listed || isBefore(listed, head)) {
    const members = recent(iso2, holdings, changesFrom(listed, head));
    return { members: inOrder(members), basis: members.length ? 'recent' : null, changed: 0, listedOn };
  }

  // They stand above the list already.
  const above = new Set(heads.flatMap((h) => headsIn(listed, h.role as Office)));
  const all: Array<{ member: Member; gone?: true }> = listed.members.filter((m) => !above.has(m)).map(({ role, name }) => ({ member: { role, name, since: null } }));
  let changed = 0;
  const ended = holdings.filter((h) => h.end !== null && h.end >= listed.on);
  for (const now of standing(holdings, listed.on)) {
    const role = roleAtHome(now.role, iso2);
    const compared = all.map((entry) => compareRoles(entry.member.role, role));
    const like = compared.map((c) => c.like);
    const there = all.findIndex((entry, i) => samePerson(entry.member.name, now.person) && like[i]! >= 0.5);
    if (there >= 0) {
      all[there]!.member.since ??= now.start;
      continue;
    }
    // First by whoever had this very post until then, and otherwise by its name.
    const before = ended.filter((h) => h.roleId === now.roleId);
    let at = all.findIndex((entry, i) => like[i]! >= 0.3 && !entry.member.url && before.some((h) => samePerson(h.person, entry.member.name)));
    if (at < 0) {
      const most = Math.max(0, ...like);
      // Three deputy prime ministers have one name between them, and nobody says which it was.
      const best = like.indexOf(most);
      if (most >= (compared[best]?.within ? WITHIN : ALIKE) && like.filter((l) => l === most).length === 1) at = best;
    }
    if (at < 0 || all[at]!.member.url) continue;
    all[at]!.member = { role: like[at]! >= ALIKE ? all[at]!.member.role : role, name: now.person, since: now.start, url: itemOf(now.personId) };
    changed += 1;
  }
  for (const entry of all) {
    if (entry.member.url) continue;
    const left = ended.find((h) => samePerson(h.person, entry.member.name) && likeRole(h.role, entry.member.role) >= 0.5);
    // A ministry given another name is another post there, with the same person.
    if (!left || holdings.some((h) => h.end === null && h.personId === left.personId && likeRole(h.role, entry.member.role) >= 0.5)) continue;
    entry.gone = true;
    changed += 1;
  }
  return { members: inOrder(all.filter((e) => !e.gone).map((e) => e.member)), basis: 'listed', changed, listedOn };
}

const itemOf = (id: string) => `https://www.wikidata.org/wiki/${id}`;

/** Who holds each post now, having taken it up since. Where the last one was never closed, the newest. */
function standing(holdings: readonly Holding[], from: string): Holding[] {
  const by = new Map<string, Holding[]>();
  for (const h of holdings) {
    if (h.end !== null || !h.start || h.start < from) continue;
    const others = by.get(h.roleId);
    if (!others || others[0]!.start! < h.start) by.set(h.roleId, [h]);
    else if (others[0]!.start === h.start && !others.some((o) => o.personId === h.personId)) others.push(h);
  }
  return [...by.values()].flat().sort((a, b) => a.start!.localeCompare(b.start!));
}

/** Those who took office with the present head or since. One person with three posts is one member. */
function recent(iso2: string, holdings: readonly Holding[], from: string): Member[] {
  const members = new Map<string, Member>();
  for (const h of standing(holdings, from)) {
    const role = roleAtHome(h.role, iso2);
    if (OF_GOVERNMENT.test(role) || PRESIDENT.test(role)) continue;
    const already = members.get(h.personId);
    if (!already) members.set(h.personId, { role, name: h.person, since: h.start, url: itemOf(h.personId) });
    else if (!already.role.split(' · ').some((r) => likeRole(r, role) >= 0.99)) already.role += ` · ${role}`;
  }
  return [...members.values()].sort((a, b) => a.role.localeCompare(b.role));
}

const OUTSIDE = /\b(?:ambassador|permanent representative|central bank|national bank|reserve bank|bank of|monetary authority|bundesbank)\b/i;
const FIRST = [
  /^(?:(?:acting|first|second|third|1st|2nd|permanent|senior|executive) )*(?:vice[- ]president|deputy president|(?:deputy|vice) (?:prime minister|premier)|vice[- ]chancellor|tanaiste|prime cabinet secretary)/i,
  /\bforeign|\bexternal (?:affairs|relations)|\binternational relations|^secretary of state$/i,
  /\bdefen[cs]e\b|\barmed forces\b/i,
  /\bfinances?\b|\btreasury\b|\bexchequer\b/i,
  /\binterior\b|\bhome (?:affairs|department|secretary)|\binternal affairs\b|\bhomeland\b/i,
  /\bjustice\b|\battorney general\b/i,
];

/** The offices people ask after first, and otherwise as they came. */
export function inOrder(members: readonly Member[]): Member[] {
  const rank = ({ role }: Member): number => {
    const first = FIRST.findIndex((what) => what.test(role));
    if (first === 0) return 0;
    if (OUTSIDE.test(role)) return 9;
    if (JUNIOR.test(role)) return 8;
    return first > 0 ? first : 7;
  };
  return [...members].sort((a, b) => rank(a) - rank(b));
}
