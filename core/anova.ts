// Analysis of variance with two factors (Type III sums of squares, so unequal group sizes are allowed), with repeated
// measurements of the same subjects (Greenhouse–Geisser correction), and with both: groups of subjects, each measured
// repeatedly (mixed design). Checked against statsmodels, pingouin and the R package car.
import { pfUpper } from './dist.ts';

export interface AnovaRow {
  /** Which factor: a, b, their interaction, the repeated condition */
  key: 'a' | 'b' | 'ab' | 'within' | 'subjects' | 'residual' | 'errorBetween' | 'errorWithin';
  ss: number;
  df: number;
  F: number | null;
  p: number | null;
  /** Degrees of freedom of the error this row is tested with, when it is not the last row; both corrected where p is */
  df1?: number;
  df2?: number;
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

/**
 * Mixed design: groups[g][s][c] is subject s of group g under condition c (complete subjects). One factor between subjects,
 * one within. Type III, so the groups may differ in size: every group counts the same in the means of the conditions.
 */
export function mixedAnova(groups: number[][][]): { between: AnovaRow; within: AnovaRow; interaction: AnovaRow; subjects: AnovaRow; residual: AnovaRow; eps: number; n: number } | null {
  const G = groups.length;
  const k = groups[0]?.[0]?.length ?? 0;
  const n = groups.reduce((s, g) => s + g.length, 0);
  if (G < 2 || k < 2 || groups.some((g) => !g.length) || n - G < 1) return null;
  const mean = (v: number[]) => v.reduce((s, x) => s + x, 0) / v.length;
  // Between subjects: an ordinary analysis of the subjects' means
  const subj = groups.map((g) => g.map(mean));
  const gm = subj.map(mean);
  const all = mean(subj.flat());
  const ssG = k * subj.reduce((s, g, i) => s + g.length * (gm[i] - all) ** 2, 0);
  const ssS = k * subj.reduce((s, g, i) => s + g.reduce((u, x) => u + (x - gm[i]) ** 2, 0), 0);
  // Within subjects: k − 1 orthonormal contrasts (Helmert), each with the groups as only factor
  const C = Array.from({ length: k - 1 }, (_, c) => Array.from({ length: k }, (_, j) => (j <= c ? 1 : j === c + 1 ? -(c + 1) : 0) / Math.sqrt((c + 1) * (c + 2))));
  const z = groups.map((g) => g.map((r) => C.map((w) => w.reduce((s, x, j) => s + x * r[j], 0))));
  const cell = z.map((g) => C.map((_, c) => mean(g.map((r) => r[c]))));
  const share = groups.reduce((s, g) => s + 1 / g.length, 0);
  let ssW = 0;
  let ssI = 0;
  C.forEach((_, c) => {
    ssW += cell.reduce((s, m) => s + m[c], 0) ** 2 / share;
    const m = mean(z.flatMap((g) => g.map((r) => r[c])));
    ssI += groups.reduce((s, g, i) => s + g.length * (cell[i][c] - m) ** 2, 0);
  });
  const E = C.map((_, a) => C.map((_, b) => z.reduce((s, g, i) => s + g.reduce((u, r) => u + (r[a] - cell[i][a]) * (r[b] - cell[i][b]), 0), 0)));
  const ssE = E.reduce((s, r, i) => s + r[i], 0);
  const eps = ssE > 0 ? Math.min(1, Math.max(1 / (k - 1), ssE ** 2 / ((k - 1) * E.flat().reduce((s, x) => s + x * x, 0)))) : 1;
  const [dG, dS, dW, dI, dE] = [G - 1, n - G, k - 1, (G - 1) * (k - 1), (n - G) * (k - 1)];
  const row = (key: AnovaRow['key'], ss: number, df: number, err: number, dfE: number, e: number): AnovaRow => { const F = ss / df / (err / dfE); return { key, ss, df, F, p: pfUpper(F, df * e, dfE * e), df1: df * e, df2: dfE * e }; };
  return { between: row('a', ssG, dG, ssS, dS, 1), within: row('b', ssW, dW, ssE, dE, eps), interaction: row('ab', ssI, dI, ssE, dE, eps), subjects: { key: 'subjects', ss: ssS, df: dS, F: null, p: null }, residual: { key: 'residual', ss: ssE, df: dE, F: null, p: null }, eps, n };
}
