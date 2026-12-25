/**
 * Writes a map tile with streets in it, as OpenFreeMap serves them, for the
 * tests. `streets` are { class, name, lines } and whatever else is known of them;
 * lines are in the tile's own steps, 4096 to a side.
 */
export function streetTile(streets, { layer = 'transportation_name', before = [] } = {}) {
  const number = (n) => {
    const bytes = [];
    for (; n > 127; n = Math.floor(n / 128)) bytes.push((n % 128) | 128);
    return [...bytes, n];
  };
  const part = (field, bytes) => [...number(field * 8 + 2), ...number(bytes.length), ...bytes];
  const text = (field, value) => part(field, [...Buffer.from(value)]);
  const zigzag = (n) => (n < 0 ? -2 * n - 1 : 2 * n);
  const [keys, values, features] = [[], [], []];
  const index = (all, value) => (all.includes(value) ? all.indexOf(value) : all.push(value) - 1);
  for (const { lines, point, ...told } of streets) {
    const tags = Object.entries(told).flatMap(([key, value]) => [index(keys, key), index(values, value)]);
    const shape = [];
    let [x, y] = [0, 0];
    const to = ([u, v]) => {
      shape.push(zigzag(u - x), zigzag(v - y));
      [x, y] = [u, v];
    };
    for (const line of point ? [[point]] : lines) {
      shape.push(1 + 8);
      to(line[0]);
      if (line.length > 1) shape.push(2 + 8 * (line.length - 1));
      line.slice(1).forEach(to);
    }
    features.push([...part(2, tags.flatMap(number)), ...number(3 * 8), point ? 1 : 2, ...part(4, shape.flatMap(number))]);
  }
  // A number among the words, as there are in real ones.
  const value = (v) => (typeof v === 'number' ? [...number(4 * 8), ...number(v)] : text(1, v));
  const ours = [...text(1, layer), ...features.flatMap((f) => part(2, f)), ...keys.flatMap((k) => text(3, k)), ...values.flatMap((v) => part(4, value(v))), ...number(5 * 8), ...number(4096), ...number(15 * 8), 2];
  return Buffer.from([...before.flatMap((tile) => [...tile]), ...part(3, ours)]);
}
