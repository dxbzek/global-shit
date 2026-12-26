import { type Drawn, makeLevel, type World } from './shapes';

/** Reads a map file and makes it ready to draw, apart from the page. It is ended after one. */
self.onmessage = async ({ data: { url, drawn } }: MessageEvent<{ url: string; drawn: Drawn[] }>) => {
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`country borders: HTTP ${res.status}`);
    const level = makeLevel((await res.json()) as World, drawn);
    // Handed over, and not copied.
    const parts = [level.fill.points, level.fill.corners, level.rings.points, ...level.lines.map((l) => l.points)].map((a) => a.buffer as ArrayBuffer);
    (self as unknown as { postMessage(message: unknown, transfer: Transferable[]): void }).postMessage({ level }, parts);
  } catch (err) {
    self.postMessage({ error: err instanceof Error ? err.message : String(err) });
  }
};
