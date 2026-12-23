/**
 * The server's idea of the time.
 *
 * "4m ago" is a comparison between a publisher's clock and the reader's, and
 * plenty of laptops are minutes wrong. The live connection sends its own time
 * when it opens and everything relative is measured from that.
 */

let offset = 0;

export const now = (): number => Date.now() + offset;

export function setServerTime(iso: string): void {
  const server = Date.parse(iso);
  // A second or two is only latency; correcting for it would add noise.
  if (Number.isFinite(server) && Math.abs(server - Date.now()) > 5000) offset = server - Date.now();
}
