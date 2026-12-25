/** Letters that have no accent to take off, and what is typed for them. */
const PLAIN: Record<string, string> = { ł: 'l', ø: 'o', đ: 'd', ı: 'i', ß: 'ss', æ: 'ae', œ: 'oe', ð: 'd', þ: 'th', ə: 'a' };

/** Without accents, apostrophes, stops or hyphens, so that "Sao Paulo" is São Paulo. */
export const fold = (s: string): string =>
  // Most names are plain, and there are thousands to go through.
  /^[a-z]+( [a-z]+)*$/i.test(s) ? s.toLowerCase() : foldFully(s);

const foldFully = (s: string): string =>
  s
    .normalize('NFD')
    .replace(/[\p{M}'’‘ʻʼ.]/gu, '')
    .toLowerCase()
    .replace(/[-–\s]+/g, ' ')
    .replace(/[łøđıßæœðþə]/g, (c) => PLAIN[c]!)
    .trim();
