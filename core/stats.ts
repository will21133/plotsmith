// Descriptive statistics, histogram binning and box-plot summaries.

export interface Summary {
  n: number;
  missing: number;
  mean: number;
  sd: number;
  sem: number;
  min: number;
  q1: number;
  median: number;
  q3: number;
  max: number;
  sum: number;
}

/** Smallest and largest value. Math.min(...values) fails beyond about 100,000 values. */
export function minOf(v: number[]): number {
  let m = Infinity;
  for (const x of v) if (x < m) m = x;
  return m;
}
export function maxOf(v: number[]): number {
  let m = -Infinity;
  for (const x of v) if (x > m) m = x;
  return m;
}

/** Quantile with linear interpolation between order statistics (type 7, as in R and Excel). */
export function quantile(sorted: number[], q: number): number {
  if (!sorted.length) return NaN;
  const h = (sorted.length - 1) * q;
  const lo = Math.floor(h);
  const hi = Math.ceil(h);
  return sorted[lo] + (h - lo) * (sorted[hi] - sorted[lo]);
}

export function summarize(values: number[], missing = 0): Summary {
  const v = values.filter(Number.isFinite).sort((a, b) => a - b);
  const n = v.length;
  if (!n) return { n: 0, missing, mean: NaN, sd: NaN, sem: NaN, min: NaN, q1: NaN, median: NaN, q3: NaN, max: NaN, sum: 0 };
  // Two-pass mean and variance for accuracy
  let sum = 0;
  for (const x of v) sum += x;
  const mean = sum / n;
  let ss = 0;
  let c = 0;
  for (const x of v) {
    ss += (x - mean) ** 2;
    c += x - mean;
  }
  const variance = n > 1 ? (ss - (c * c) / n) / (n - 1) : NaN;
  const sd = Math.sqrt(variance);
  return {
    n,
    missing,
    mean,
    sd,
    sem: sd / Math.sqrt(n),
    min: v[0],
    q1: quantile(v, 0.25),
    median: quantile(v, 0.5),
    q3: quantile(v, 0.75),
    max: v[n - 1],
    sum,
  };
}

export interface BoxStats {
  q1: number;
  median: number;
  q3: number;
  /** Whisker ends: most extreme points within 1.5 × IQR of the box */
  lo: number;
  hi: number;
  mean: number;
  outliers: number[];
  n: number;
}

export function boxStats(values: number[]): BoxStats | null {
  const v = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!v.length) return null;
  const q1 = quantile(v, 0.25);
  const q3 = quantile(v, 0.75);
  const iqr = q3 - q1;
  const loFence = q1 - 1.5 * iqr;
  const hiFence = q3 + 1.5 * iqr;
  const inside = v.filter((x) => x >= loFence && x <= hiFence);
  return {
    q1,
    median: quantile(v, 0.5),
    q3,
    lo: inside[0],
    hi: inside[inside.length - 1],
    mean: v.reduce((s, x) => s + x, 0) / v.length,
    outliers: v.filter((x) => x < loFence || x > hiFence),
    n: v.length,
  };
}

export interface Bins {
  edges: number[];
  counts: number[];
}

/** Round a bin width to 1, 2, 2.5 or 5 × 10ⁿ so edges land on readable numbers. */
function niceWidth(w: number): number {
  const e = Math.floor(Math.log10(w));
  const f = w / 10 ** e;
  const nice = f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10;
  return nice * 10 ** e;
}

/** Histogram with `count` bins, or an automatic count (Freedman–Diaconis, falling back to Sturges). */
export function histogram(values: number[], count: number | null = null): Bins {
  const v = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!v.length) return { edges: [], counts: [] };
  const min = v[0];
  const max = v[v.length - 1];
  if (max - min <= Math.max(Math.abs(min), Math.abs(max)) * 1e-13) {
    const d = Math.max(0.5, Math.abs(min) * 1e-9);
    return { edges: [min - d, max + d], counts: [v.length] };
  }
  let width: number;
  let start: number;
  let k: number;
  if (count) {
    k = count;
    width = (max - min) / k;
    start = min;
  } else {
    const iqr = quantile(v, 0.75) - quantile(v, 0.25);
    const fd = (2 * iqr) / Math.cbrt(v.length);
    const sturges = (max - min) / (Math.ceil(Math.log2(v.length)) + 1);
    width = niceWidth(fd > 0 ? fd : sturges);
    // Keep the bin count reasonable
    while ((max - min) / width > 200) width = niceWidth(width * 2.01);
    start = Math.floor(min / width) * width;
    k = Math.max(1, Math.ceil((max - start) / width - 1e-9));
    if (start + k * width <= max) k++;
  }
  const edges = Array.from({ length: k + 1 }, (_, i) => start + i * width);
  edges[k] = Math.max(edges[k], max);
  const counts = new Array(k).fill(0);
  for (const x of v) {
    let i = Math.floor((x - start) / width);
    if (i >= k) i = k - 1;
    if (i < 0) i = 0;
    counts[i]++;
  }
  return { edges, counts };
}
