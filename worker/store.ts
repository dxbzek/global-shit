import type { NewsItem } from './types';

/**
 * SQLite storage for the hub.
 *
 * One table of named, chunked JSON. It is deliberately not a row per article:
 * storage is billed and limited by rows written, and a sweep that finds forty
 * new articles would write forty rows. Items are packed by the hour they were
 * published in, so the same sweep rewrites the two or three hours that moved.
 *
 * Reads happen once, when the object wakes; after that everything is served
 * from memory.
 */

const HOUR_MS = 3_600_000;

/**
 * Characters per row. SQLite rows here are capped at 2 MB and a character can
 * take up to three bytes in UTF-8, so this stays under the cap for any script.
 */
const CHUNK = 600_000;

export const hourOf = (iso: string): number => Math.floor(Date.parse(iso) / HOUR_MS);

const itemsKey = (hour: number): string => `items:${hour}`;

export class HubStore {
  private readonly sql: SqlStorage;

  constructor(private readonly storage: DurableObjectStorage) {
    this.sql = storage.sql;
    this.sql.exec(
      `CREATE TABLE IF NOT EXISTS chunks (
         name TEXT NOT NULL,
         part INTEGER NOT NULL,
         data TEXT NOT NULL,
         PRIMARY KEY (name, part)
       ) WITHOUT ROWID`,
    );
  }

  /** Runs several writes as one: all of them land, or none do. */
  atomically(write: () => void): void {
    this.storage.transactionSync(write);
  }

  read<T>(name: string): T | null {
    const parts = this.sql
      .exec<{ data: string }>('SELECT data FROM chunks WHERE name = ? ORDER BY part', name)
      .toArray();
    return parts.length ? (JSON.parse(parts.map((p) => p.data).join('')) as T) : null;
  }

  write(name: string, value: unknown): void {
    const text = JSON.stringify(value);
    let part = 0;
    for (let at = 0; at < text.length; at += CHUNK, part++) {
      this.sql.exec(
        'INSERT OR REPLACE INTO chunks (name, part, data) VALUES (?, ?, ?)',
        name,
        part,
        text.slice(at, at + CHUNK),
      );
    }
    // Drops the tail left behind when a value shrinks.
    this.sql.exec('DELETE FROM chunks WHERE name = ? AND part >= ?', name, part);
  }

  readItems(): NewsItem[] {
    const byName = new Map<string, string>();
    // ';' is the character after ':', so this range is exactly the 'items:' keys.
    const rows = this.sql.exec<{ name: string; data: string }>(
      "SELECT name, data FROM chunks WHERE name >= 'items:' AND name < 'items;' ORDER BY name, part",
    );
    for (const row of rows) byName.set(row.name, (byName.get(row.name) ?? '') + row.data);
    return [...byName.values()].flatMap((text) => JSON.parse(text) as NewsItem[]);
  }

  /** Rewrites the given hours from the current item set. */
  writeHours(hours: ReadonlySet<number>, items: Iterable<NewsItem>): void {
    if (!hours.size) return;
    const byHour = new Map<number, NewsItem[]>();
    for (const item of items) {
      const hour = hourOf(item.publishedAt);
      if (!hours.has(hour)) continue;
      const list = byHour.get(hour);
      if (list) list.push(item);
      else byHour.set(hour, [item]);
    }
    for (const hour of hours) {
      const list = byHour.get(hour);
      if (list) this.write(itemsKey(hour), list);
      else this.sql.exec('DELETE FROM chunks WHERE name = ?', itemsKey(hour));
    }
  }
}
