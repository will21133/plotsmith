// Analysis of variance with two factors (Type III sums of squares, so unequal group sizes are allowed) and with repeated
// measurements of the same subjects (Greenhouse–Geisser correction). Checked against statsmodels and pingouin.
import { pfUpper } from './dist.ts';

export interface AnovaRow {
  /** Which factor: a, b, their interaction, the repeated condition */
  key: 'a' | 'b' | 'ab' | 'within' | 'subjects' | 'residual';
  ss: number;
  df: number;
  F: number | null;
  p: number | null;
}

/** Residual sum of squares of y on the columns (Gaussian elimination on the normal equations) */
function sse(X: number[][], y: number[]): number {
  const k = X.length;
  const n = y.length;
  const A = X.map((u) => [...X.map((v) => { let s = 0; for (let r = 0; r < n; r++) s += u[r] * v[r]; return s; }), u.reduce((s, x, r) => s + x * y[r], 0)]);
  for (let c = 0; c < k; c++) {
    let best = c;
    for (let r = c + 1; r < k; r++) if (Math.abs(A[r][c]) > Math.abs(A[best][c])) best = r;
    [A[c], A[best]] = [A[best], A[c]];
    if (Math.abs(A[c][c]) < 1e-10) return NaN;
    for (let r = 0; r < k; r++) {
      if (r === c) continue;
      const f = A[r][c] / A[c][c];
      if (f) for (let j = c; j <= k; j++) A[r][j] -= f * A[c][j];
    }
  }
  const b = A.map((row, i) => row[k] / row[i]);
  let s = 0;
  for (let r = 0; r < n; r++) {
    let e = y[r];
    for (let i = 0; i < k; i++) e -= b[i] * X[i][r];
    s += e * e;
  }
  return s;
}

/** cells[a][b] are the values of one combination. Every combination needs values, and one of them at least two. */
export function twoWayAnova(cells: number[][][]): { rows: AnovaRow[]; mse: number; df: number } | null {
  const a = cells.length;
  const b = cells[0]?.length ?? 0;
  const n = cells.flat().reduce((s, c) => s + c.length, 0);
  if (a < 2 || b < 2 || cells.some((r) => r.length !== b || r.some((c) => !c.length)) || n <= a * b) return null;
  const all = cells.flat(2);
  const m = all.reduce((s, x) => s + x, 0) / n;
  const y = all.map((x) => x - m); // centred: better conditioned
  const at = cells.flatMap((r, i) => r.flatMap((c, j) => c.map(() => [i, j])));
  // Effect coding: +1 for the level, −1 for the last one
  const code = (which: 0 | 1, level: number, last: number) => at.map((q) => (q[which] === level ? 1 : q[which] === last ? -1 : 0));
  const A = Array.from({ length: a - 1 }, (_, i) => code(0, i, a - 1));
  const B = Array.from({ length: b - 1 }, (_, j) => code(1, j, b - 1));
  const AB = A.flatMap((u) => B.map((v) => u.map((x, r) => x * v[r])));
  const one = y.map(() => 1);
  // With all effects in the model the residuals are those from the means of the cells
  const full = cells.flat().reduce((s, c) => { const q = c.reduce((u, x) => u + x, 0) / c.length; return s + c.reduce((u, x) => u + (x - q) ** 2, 0); }, 0);
  const df = n - a * b;
  const mse = full / df;
  const effect = (key: AnovaRow['key'], rest: number[][], d: number): AnovaRow => {
    const ss = Math.max(0, sse([one, ...rest], y) - full);
    const F = ss / d / mse;
    return { key, ss, df: d, F, p: pfUpper(F, d, df) };
  };
  return { rows: [effect('a', [...B, ...AB], a - 1), effect('b', [...A, ...AB], b - 1), effect('ab', [...A, ...B], (a - 1) * (b - 1)), { key: 'residual', ss: full, df, F: null, p: null }], mse, df };
}

/** rows[s][c]: subject s under condition c, complete rows only */
export function repeatedAnova(rows: number[][]): { rows: AnovaRow[]; eps: number; df1: number; df2: number; F: number; p: number; pCorrected: number } | null {
  const n = rows.length;
  const k = rows[0]?.length ?? 0;
  if (n < 2 || k < 2) return null;
  const mean = (v: number[]) => v.reduce((s, x) => s + x, 0) / v.length;
  const cond = Array.from({ length: k }, (_, c) => mean(rows.map((r) => r[c])));
  const subj = rows.map(mean);
  const m = mean(subj);
  const ssC = n * cond.reduce((s, x) => s + (x - m) ** 2, 0);
  const ssS = k * subj.reduce((s, x) => s + (x - m) ** 2, 0);
  const ssE = rows.reduce((s, r, i) => s + r.reduce((u, x, c) => u + (x - subj[i] - cond[c] + m) ** 2, 0), 0);
  const df1 = k - 1;
  const df2 = (k - 1) * (n - 1);
  const F = ssC / df1 / (ssE / df2);
  // Greenhouse–Geisser: from the covariances between conditions, centred by row and column
  const S = cond.map((mi, i) => cond.map((mj, j) => rows.reduce((s, r) => s + (r[i] - mi) * (r[j] - mj), 0) / (n - 1)));
  const rm = S.map(mean);
  const g = mean(rm);
  let tr = 0;
  let sq = 0;
  for (let i = 0; i < k; i++) for (let j = 0; j < k; j++) { const v = S[i][j] - rm[i] - rm[j] + g; if (i === j) tr += v; sq += v * v; }
  const eps = Math.min(1, Math.max(1 / df1, (tr * tr) / (df1 * sq)));
  return { rows: [{ key: 'within', ss: ssC, df: df1, F, p: pfUpper(F, df1, df2) }, { key: 'subjects', ss: ssS, df: n - 1, F: null, p: null }, { key: 'residual', ss: ssE, df: df2, F: null, p: null }], eps, df1, df2, F, p: pfUpper(F, df1, df2), pCorrected: pfUpper(F, df1 * eps, df2 * eps) };
}
