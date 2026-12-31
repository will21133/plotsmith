// Hierarchical clustering of the rows or columns of a table, for heat maps: which ones are alike, and in which order to
// draw them. Same heights and same order as scipy.cluster.hierarchy (checked in the tests).

export const LINKAGES = ['average', 'complete', 'single', 'ward'] as const;
export const DISTANCES = ['euclidean', 'correlation'] as const;
export type Linkage = (typeof LINKAGES)[number];
export type Distance = (typeof DISTANCES)[number];

export interface Tree {
  /** Joined pairs, lowest first; numbers from n on are earlier joins */
  joins: { a: number; b: number; height: number; size: number }[];
  /** The things from first to last, so that no branches cross */
  order: number[];
}

/** Distance over the places where both have a number; null when there are none (or no scatter, for correlations). */
export function distance(a: (number | null)[], b: (number | null)[], kind: Distance): number | null {
  const x: number[] = [];
  const y: number[] = [];
  a.forEach((v, i) => { const w = b[i]; if (v !== null && w !== null) (x.push(v), y.push(w)); });
  const n = x.length;
  if (!n) return null;
  // Missing places count like the others on average, as in R's dist()
  if (kind === 'euclidean') return Math.sqrt((x.reduce((s, v, i) => s + (v - y[i]) ** 2, 0) * a.length) / n);
  if (n < 2) return null;
  const [mx, my] = [x, y].map((v) => v.reduce((s, q) => s + q, 0) / n);
  let [xy, xx, yy] = [0, 0, 0];
  for (let i = 0; i < n; i++) { xy += (x[i] - mx) * (y[i] - my); xx += (x[i] - mx) ** 2; yy += (y[i] - my) ** 2; }
  return xx > 0 && yy > 0 ? 1 - Math.max(-1, Math.min(1, xy / Math.sqrt(xx * yy))) : null;
}

/** d[i][j]: distances between n things. Joins the closest two again and again (nearest-neighbour chains, n² steps). */
export function cluster(d: number[][], method: Linkage): Tree {
  const n = d.length;
  if (n < 2) return { joins: [], order: d.map((_, i) => i) };
  const D = d.map((r) => Float64Array.from(r));
  const size = new Array<number>(n).fill(1);
  const alive = new Uint8Array(n).fill(1);
  const raw: { a: number; b: number; height: number }[] = [];
  const chain: number[] = [];
  let from = 0;
  while (raw.length < n - 1) {
    if (!chain.length) { while (!alive[from]) from++; chain.push(from); }
    const x = chain[chain.length - 1];
    // The one before stays the neighbour when another is equally close, so that chains end
    let y = chain.length > 1 ? chain[chain.length - 2] : -1;
    let best = y >= 0 ? D[x][y] : Infinity;
    for (let i = 0; i < n; i++) if (alive[i] && i !== x && D[x][i] < best) { best = D[x][i]; y = i; }
    if (chain.length > 1 && y === chain[chain.length - 2]) {
      chain.length -= 2;
      raw.push({ a: x, b: y, height: best });
      const [p, q] = [size[x], size[y]];
      for (let i = 0; i < n; i++) {
        if (!alive[i] || i === x || i === y) continue;
        const [u, v] = [D[x][i], D[y][i]];
        const r = size[i];
        D[y][i] = D[i][y] = method === 'average' ? (p * u + q * v) / (p + q) : method === 'complete' ? Math.max(u, v) : method === 'single' ? Math.min(u, v) : Math.sqrt(Math.max(0, ((p + r) * u * u + (q + r) * v * v - r * best * best) / (p + q + r)));
      }
      alive[x] = 0;
      size[y] = p + q;
    } else chain.push(y);
  }
  // From the lowest join up, with a number for every join
  const sorted = raw.map((j, i) => ({ ...j, i })).sort((a, b) => a.height - b.height || a.i - b.i);
  const parent = Array.from({ length: 2 * n - 1 }, (_, i) => i);
  const root = (i: number) => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i; };
  const count = new Array<number>(2 * n - 1).fill(1);
  const joins = sorted.map((j, k) => {
    const [a, b] = [root(j.a), root(j.b)].sort((u, v) => u - v);
    parent[a] = parent[b] = n + k;
    count[n + k] = count[a] + count[b];
    return { a, b, height: j.height, size: count[n + k] };
  });
  const order: number[] = [];
  const stack = [2 * n - 2];
  while (stack.length) { const i = stack.pop()!; if (i < n) order.push(i); else stack.push(joins[i - n].b, joins[i - n].a); }
  return { joins, order };
}

/** A tree for the rows of a table, or the index of the first row that cannot be compared with some other. */
export function treeOf(rows: (number | null)[][], kind: Distance, method: Linkage): Tree | { bad: number } {
  const D = rows.map(() => new Array<number>(rows.length).fill(0));
  for (let i = 0; i < rows.length; i++) for (let j = 0; j < i; j++) { const v = distance(rows[i], rows[j], kind); if (v === null) return { bad: rows[i].filter((q) => q !== null).length < rows[j].filter((q) => q !== null).length || distance(rows[j], rows[j], kind) !== null ? i : j }; D[i][j] = D[j][i] = v; }
  return cluster(D, method);
}

/** Every row as distances from its own mean in standard deviations (divisor n − 1); rows without scatter become 0. */
export const standardise = (rows: (number | null)[][]): (number | null)[][] => rows.map((r) => {
  const v = r.filter((x): x is number => x !== null);
  const m = v.reduce((s, x) => s + x, 0) / v.length;
  const sd = v.length > 1 ? Math.sqrt(v.reduce((s, x) => s + (x - m) ** 2, 0) / (v.length - 1)) : 0;
  return r.map((x) => (x === null ? null : sd > 0 ? (x - m) / sd : 0));
});
export const flip = <T,>(m: T[][]): T[][] => (m[0] ?? []).map((_, j) => m.map((r) => r[j]));
