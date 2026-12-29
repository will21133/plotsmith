// Curve fitting: linear least squares (Householder QR) and Levenberg–Marquardt for
// nonlinear models. Parameter standard errors come from the covariance matrix
// s²·(JᵀJ)⁻¹ at the solution. Accuracy is checked against NIST StRD datasets.
import { UserError, type FitModel } from './model.ts';
import { maxOf, minOf } from './stats.ts';

export interface FitResult {
  model: FitModel;
  degree?: number;
  /** Parameter names in display order, e.g. ['a', 'b'] */
  names: string[];
  params: number[];
  stderr: number[];
  r2: number;
  adjR2: number;
  /** Residual sum of squares */
  sse: number;
  /** Residual standard deviation, sqrt(SSE / (n − p)) */
  sigma: number;
  n: number;
  dof: number;
  /** The model as a formula with symbols, e.g. "y = a + b·x" */
  formula: string;
  /** The model with fitted numbers, e.g. "y = 1.23 + 4.56x" */
  equation: string;
  iterations?: number;
  /** Reduced chi-square: weighted SSE / (n − p) */
  chi2red: number;
  weighted: boolean;
  /** Quantities computed from the parameters (FWHM, area, time constant …) */
  derived: { name: string; value: number; stderr: number }[];
  /** Covariance matrix of the parameters (matches stderr) */
  cov: number[][];
  /** How standard errors were computed: unweighted, weighted and scaled by reduced χ², or weighted with absolute σ */
  errorMode: 'unweighted' | 'scaled' | 'absolute';
  /** The equation with uncertainties, e.g. "y = (23.17 ± 0.15)x − (0.04 ± 0.03)" */
  equationWithErrors: string;
  /** Problems with the fit worth telling the user about */
  warnings: { en: string; zh: string }[];
}

// ---------------- Linear algebra ----------------

/**
 * Least squares by Householder QR with column scaling.
 * Returns the solution and the inverse of RᵀR (unscaled), which gives the covariance.
 */
export function lstsq(A: number[][], b: number[]): { x: number[]; xtxInv: number[][]; rank: number } {
  const m = A.length;
  const n = A[0]?.length ?? 0;
  if (m < n) throw new UserError('Not enough data points for this model.', '数据点太少，无法用这个模型拟合。');
  // Column scaling improves conditioning (e.g. polynomial terms of very different size)
  const scale = new Array(n).fill(0);
  for (let j = 0; j < n; j++) {
    let s = 0;
    for (let i = 0; i < m; i++) s += A[i][j] * A[i][j];
    scale[j] = Math.sqrt(s) || 1;
  }
  const R = A.map((row) => row.map((v, j) => v / scale[j]));
  const y = b.slice();
  let rank = n;
  for (let k = 0; k < n; k++) {
    let norm = 0;
    for (let i = k; i < m; i++) norm += R[i][k] * R[i][k];
    norm = Math.sqrt(norm);
    if (norm < 1e-14) {
      rank--;
      continue;
    }
    const alpha = R[k][k] > 0 ? -norm : norm;
    const v = new Array(m).fill(0);
    v[k] = R[k][k] - alpha;
    for (let i = k + 1; i < m; i++) v[i] = R[i][k];
    let vv = 0;
    for (let i = k; i < m; i++) vv += v[i] * v[i];
    if (vv === 0) continue;
    for (let j = k; j < n; j++) {
      let d = 0;
      for (let i = k; i < m; i++) d += v[i] * R[i][j];
      const f = (2 * d) / vv;
      for (let i = k; i < m; i++) R[i][j] -= f * v[i];
    }
    let d = 0;
    for (let i = k; i < m; i++) d += v[i] * y[i];
    const f = (2 * d) / vv;
    for (let i = k; i < m; i++) y[i] -= f * v[i];
  }
  if (rank < n) throw new UserError('The data cannot determine all parameters (for example, all x values are the same).', '数据无法确定所有参数（例如所有 x 值都相同）。');
  // Back substitution R x = Qᵀy
  const xs = new Array(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let s = y[i];
    for (let j = i + 1; j < n; j++) s -= R[i][j] * xs[j];
    xs[i] = s / R[i][i];
  }
  // Rinv (upper triangular), then (RᵀR)⁻¹ = Rinv Rinvᵀ
  const Ri: number[][] = Array.from({ length: n }, () => new Array(n).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    Ri[i][i] = 1 / R[i][i];
    for (let j = i + 1; j < n; j++) {
      let s = 0;
      for (let k = i + 1; k <= j; k++) s += R[i][k] * Ri[k][j];
      Ri[i][j] = -s / R[i][i];
    }
  }
  const C: number[][] = Array.from({ length: n }, () => new Array(n).fill(0));
  for (let i = 0; i < n; i++)
    for (let j = 0; j < n; j++) {
      let s = 0;
      for (let k = Math.max(i, j); k < n; k++) s += Ri[i][k] * Ri[j][k];
      C[i][j] = s / (scale[i] * scale[j]);
    }
  return { x: xs.map((v, j) => v / scale[j]), xtxInv: C, rank };
}

/** From this many points on, large systems are first reduced to a small one that has the same solution */
const LARGE = 2000;

/** The first k rows of the QR decomposition of A, and of Qᵀb: least squares with them gives what A and b would give. */
function reduceRows(A: number[][], b: number[]): { A: number[][]; b: number[] } {
  const m = A.length;
  const k = A[0].length;
  const cols = Array.from({ length: k + 1 }, (_, j) => Float64Array.from({ length: m }, (_, i) => (j < k ? A[i][j] : b[i])));
  for (let j = 0; j < k; j++) {
    const v = cols[j].slice();
    let norm = 0;
    for (let i = j; i < m; i++) norm += v[i] * v[i];
    norm = Math.sqrt(norm);
    if (norm === 0) continue;
    v[j] += v[j] > 0 ? norm : -norm;
    let vv = 0;
    for (let i = j; i < m; i++) vv += v[i] * v[i];
    for (let c = j; c <= k; c++) {
      const col = cols[c];
      let d = 0;
      for (let i = j; i < m; i++) d += v[i] * col[i];
      const f = (2 * d) / vv;
      for (let i = j; i < m; i++) col[i] -= f * v[i];
    }
  }
  return { A: Array.from({ length: k }, (_, i) => Array.from({ length: k }, (_, j) => (j < i ? 0 : cols[j][i]))), b: Array.from({ length: k }, (_, i) => cols[k][i]) };
}

// ---------------- Generic fitting ----------------

export type ModelFn = (x: number, p: number[]) => number;

function stats(x: number[], y: number[], f: (x: number) => number, p: number, w?: number[]) {
  const n = y.length;
  const wt = (i: number) => (w ? w[i] : 1);
  let mean = 0;
  let sw = 0;
  for (let i = 0; i < n; i++) {
    mean += wt(i) * y[i];
    sw += wt(i);
  }
  mean /= sw;
  let sse = 0;
  let sst = 0;
  for (let i = 0; i < n; i++) {
    const r = y[i] - f(x[i]);
    sse += wt(i) * r * r;
    sst += wt(i) * (y[i] - mean) ** 2;
  }
  const dof = n - p;
  const r2 = sst > 0 ? 1 - sse / sst : 1;
  const adjR2 = dof > 0 && sst > 0 ? 1 - (sse / dof) / (sst / (n - 1)) : r2;
  return { sse, dof, r2, adjR2, sigma: dof > 0 ? Math.sqrt(sse / dof) : 0 };
}

/** Linear-in-parameters fit y ≈ Σ p_j·basis_j(x). */
export function fitLinearBasis(x: number[], y: number[], basis: ((x: number) => number)[], w?: number[]) {
  const sq = (i: number) => (w ? Math.sqrt(w[i]) : 1);
  const A = x.map((xi, i) => basis.map((g) => g(xi) * sq(i)));
  const { x: p, xtxInv } = lstsq(A, y.map((v, i) => v * sq(i)));
  const f = (xi: number) => basis.reduce((s, g, j) => s + p[j] * g(xi), 0);
  const st = stats(x, y, f, p.length, w);
  const s2 = st.dof > 0 ? st.sse / st.dof : 0;
  const se = p.map((_, j) => Math.sqrt(Math.max(0, s2 * xtxInv[j][j])));
  return { params: p, stderr: se, unscaled: xtxInv, s2, ...st };
}

export interface LMOptions {
  maxIter?: number;
  tol?: number;
  jac?: (x: number, p: number[]) => number[];
  /** Point weights (1/σ²) */
  weights?: number[];
}

/** Levenberg–Marquardt least squares for y ≈ f(x, p). */
export function levenbergMarquardt(x: number[], y: number[], f: ModelFn, p0: number[], opts: LMOptions = {}) {
  const n = x.length;
  const k = p0.length;
  if (n < k) throw new UserError('Not enough data points for this model.', '数据点太少，无法用这个模型拟合。');
  const maxIter = opts.maxIter ?? 500;
  const tol = opts.tol ?? 1e-15;
  let p = p0.slice();
  const sq = opts.weights ? opts.weights.map(Math.sqrt) : null;
  const resid = (q: number[]) => {
    const r = new Array(n);
    for (let i = 0; i < n; i++) r[i] = (y[i] - f(x[i], q)) * (sq ? sq[i] : 1);
    return r;
  };
  const ssq = (r: number[]) => r.reduce((s, v) => s + v * v, 0);
  const jacobian = (q: number[]): number[][] => {
    if (sq) return rawJacobian(q).map((row, i) => row.map((v) => v * sq[i]));
    return rawJacobian(q);
  };
  const rawJacobian = (q: number[]) => {
    if (opts.jac) return x.map((xi) => opts.jac!(xi, q));
    const J: number[][] = Array.from({ length: n }, () => new Array(k).fill(0));
    for (let j = 0; j < k; j++) {
      const h = 1e-7 * Math.max(Math.abs(q[j]), 1e-7);
      const qp = q.slice();
      const qm = q.slice();
      qp[j] += h;
      qm[j] -= h;
      for (let i = 0; i < n; i++) J[i][j] = (f(x[i], qp) - f(x[i], qm)) / (2 * h);
    }
    return J;
  };
  let r = resid(p);
  let S = ssq(r);
  if (!Number.isFinite(S)) throw new UserError('The model cannot be evaluated at the starting values.', '模型在初始参数处无法计算。');
  let lambda = 1e-3;
  let iter = 0;
  for (; iter < maxIter; iter++) {
    const J = jacobian(p);
    // Diagonal scaling (Marquardt): D_j = sqrt(Σ J_ij²)
    const D = new Array(k).fill(0);
    for (let j = 0; j < k; j++) {
      let s = 0;
      for (let i = 0; i < n; i++) s += J[i][j] * J[i][j];
      D[j] = Math.sqrt(s) || 1;
    }
    // Each try below only changes λ, so many points need to be worked through once per step only
    const sys = n > LARGE ? reduceRows(J, r) : { A: J, b: r };
    let improved = false;
    for (let tries = 0; tries < 40; tries++) {
      // Solve min ‖[J; √λ D] δ − [r; 0]‖ by QR: stable even when JᵀJ is ill-conditioned
      const A = sys.A.map((row) => row.slice());
      const b = sys.b.slice();
      for (let j = 0; j < k; j++) {
        const row = new Array(k).fill(0);
        row[j] = Math.sqrt(lambda) * D[j];
        A.push(row);
        b.push(0);
      }
      let delta: number[];
      try {
        delta = lstsq(A, b).x;
      } catch {
        lambda *= 10;
        continue;
      }
      const pn = p.map((v, j) => v + delta[j]);
      const rn = resid(pn);
      const Sn = ssq(rn);
      if (Number.isFinite(Sn) && Sn <= S) {
        const rel = (S - Sn) / Math.max(S, 1e-300);
        const step = Math.sqrt(delta.reduce((s, d, j) => s + (d / Math.max(Math.abs(p[j]), 1e-12)) ** 2, 0));
        p = pn;
        r = rn;
        S = Sn;
        lambda = Math.max(lambda / 10, 1e-12);
        improved = true;
        if (rel < tol || step < 1e-14) iter = maxIter;
        break;
      }
      lambda *= 10;
      if (lambda > 1e16) break;
    }
    if (!improved) break;
  }
  const J = jacobian(p);
  const { xtxInv } = lstsq(J, new Array(n).fill(0));
  const st = stats(x, y, (xi) => f(xi, p), k, opts.weights);
  const s2 = st.dof > 0 ? st.sse / st.dof : 0;
  const stderr = p.map((_, j) => Math.sqrt(Math.max(0, s2 * xtxInv[j][j])));
  if (p.some((v) => !Number.isFinite(v))) throw new UserError('The fit did not converge.', '拟合没有收敛。');
  return { params: p, stderr, unscaled: xtxInv, s2, iterations: Math.min(iter, maxIter), ...st };
}

// ---------------- Built-in models ----------------

export const MODEL_INFO: Record<FitModel, { en: string; zh: string; formula: (deg: number) => string }> = {
  linear: { en: 'Linear', zh: '线性', formula: () => 'y = a + b·x' },
  polynomial: {
    en: 'Polynomial',
    zh: '多项式',
    formula: (d) => 'y = ' + Array.from({ length: d + 1 }, (_, i) => (i === 0 ? 'a0' : i === 1 ? 'a1·x' : `a${i}·x^${i}`)).join(' + '),
  },
  exponential: { en: 'Exponential', zh: '指数', formula: () => 'y = a·exp(b·x)' },
  exp_offset: { en: 'Exponential + offset', zh: '指数+偏移', formula: () => 'y = y0 + A·exp(b·x)' },
  power: { en: 'Power', zh: '幂函数', formula: () => 'y = a·x^b' },
  logarithmic: { en: 'Logarithmic', zh: '对数', formula: () => 'y = a + b·ln(x)' },
  gaussian: { en: 'Gaussian', zh: '高斯', formula: () => 'y = y0 + A·exp(−(x − xc)²/(2w²))' },
};

/** Format a number with `sig` significant digits, without trailing zeros. */
export function fmtNum(v: number, sig = 4): string {
  if (!Number.isFinite(v)) return String(v);
  if (v === 0) return '0';
  const a = Math.abs(v);
  if (a >= 1e5 || a < 1e-3) {
    const [m, e] = v.toExponential(sig - 1).split('e');
    return `${String(Number(m))}×10^${Number(e)}`;
  }
  return String(Number(v.toPrecision(sig))).replace('-', '−');
}

const signed = (v: number, sig: number) => (v < 0 ? ` − ${fmtNum(-v, sig)}` : ` + ${fmtNum(v, sig)}`);
/** Coefficient in front of a term: "x" rather than "1x", "−x" rather than "−1x". */
const coef = (v: number, sig: number, term: string, lead: boolean) => {
  const t = fmtNum(Math.abs(v), sig);
  const body = term && t === '1' ? term : `${t}${term}`;
  if (lead) return v < 0 ? `−${body}` : body;
  return v < 0 ? ` − ${body}` : ` + ${body}`;
};

function equationFor(model: FitModel, p: number[], sig = 4): string {
  switch (model) {
    case 'linear':
      return `y = ${coef(p[1], sig, 'x', true)}${signed(p[0], sig)}`;
    case 'polynomial': {
      let s = '';
      for (let i = p.length - 1; i >= 0; i--) {
        const term = i === 0 ? '' : i === 1 ? 'x' : `x^${i}`;
        s += coef(p[i], sig, term, !s);
      }
      return `y = ${s}`;
    }
    case 'exponential':
      return `y = ${fmtNum(p[0], sig)}·exp(${fmtNum(p[1], sig)}x)`;
    case 'exp_offset':
      return `y = ${fmtNum(p[0], sig)}${signed(p[1], sig)}·exp(${fmtNum(p[2], sig)}x)`;
    case 'power':
      return `y = ${fmtNum(p[0], sig)}x^${fmtNum(p[1], sig)}`;
    case 'logarithmic':
      return `y = ${fmtNum(p[0], sig)}${signed(p[1], sig)}·ln x`;
    case 'gaussian':
      return `y = ${fmtNum(p[0], sig)}${signed(p[1], sig)}·exp(−(x${signed(-p[2], sig)})²/(2·${fmtNum(Math.abs(p[3]), sig)}²))`;
  }
}

export function evalModel(model: FitModel, p: number[], x: number): number {
  switch (model) {
    case 'linear':
      return p[0] + p[1] * x;
    case 'polynomial': {
      let s = 0;
      for (let i = p.length - 1; i >= 0; i--) s = s * x + p[i];
      return s;
    }
    case 'exponential':
      return p[0] * Math.exp(p[1] * x);
    case 'exp_offset':
      return p[0] + p[1] * Math.exp(p[2] * x);
    case 'power':
      return p[0] * Math.pow(x, p[1]);
    case 'logarithmic':
      return p[0] + p[1] * Math.log(x);
    case 'gaussian':
      return p[0] + p[1] * Math.exp(-((x - p[2]) ** 2) / (2 * p[3] * p[3]));
  }
}

/** Fit one of the built-in models. Points with non-finite values are ignored. */
/**
 * sigmas: per-point σ for a weighted fit (1/σ² weights).
 * absolute: with weights, use σ as absolute errors (do not scale by reduced χ²).
 */
export function fitModel(model: FitModel, xs: number[], ys: number[], degree = 2, sigmas?: (number | null)[], absolute = false): FitResult {
  let x: number[] = [];
  let y: number[] = [];
  let w: number[] | undefined = sigmas ? [] : undefined;
  const dropped = { nan: 0, domain: 0, sigma: 0 };
  for (let i = 0; i < Math.min(xs.length, ys.length); i++) {
    if (!Number.isFinite(xs[i]) || !Number.isFinite(ys[i])) {
      dropped.nan++;
      continue;
    }
    if ((model === 'power' || model === 'logarithmic') && xs[i] <= 0) {
      dropped.domain++;
      continue;
    }
    if (sigmas) {
      const sg = sigmas[i];
      // Weighted fits skip points without a positive error
      if (sg === null || sg === undefined || !(Math.abs(sg) > 0)) {
        dropped.sigma++;
        continue;
      }
      w!.push(1 / (sg * sg));
    }
    x.push(xs[i]);
    y.push(ys[i]);
  }
  const needs: Record<FitModel, number> = { linear: 3, polynomial: degree + 2, exponential: 3, exp_offset: 4, power: 3, logarithmic: 3, gaussian: 5 };
  if (x.length < needs[model]) {
    const why: string[] = [];
    const whyZh: string[] = [];
    if (dropped.domain) (why.push(`${dropped.domain} with x ≤ 0`), whyZh.push(`${dropped.domain} 个 x ≤ 0`));
    if (dropped.sigma) (why.push(`${dropped.sigma} without a positive error`), whyZh.push(`${dropped.sigma} 个没有正的误差`));
    if (dropped.nan) (why.push(`${dropped.nan} missing`), whyZh.push(`${dropped.nan} 个缺失`));
    const tail = why.length ? ` (${x.length} usable; left out: ${why.join(', ')})` : ` (${x.length} given)`;
    const tailZh = whyZh.length ? `（可用 ${x.length} 个；未使用：${whyZh.join('，')}）` : `（现有 ${x.length} 个）`;
    throw new UserError(`At least ${needs[model]} data points are needed for this fit${tail}.`, `这个拟合至少需要 ${needs[model]} 个数据点${tailZh}。`);
  }
  const deg = model === 'polynomial' ? Math.max(2, Math.min(6, Math.round(degree))) : undefined;
  let r: { params: number[]; stderr: number[]; unscaled: number[][]; s2: number; sse: number; dof: number; r2: number; adjR2: number; sigma: number; iterations?: number };
  let names: string[];
  switch (model) {
    case 'linear':
      r = fitLinearBasis(x, y, [() => 1, (t) => t], w);
      names = ['a', 'b'];
      break;
    case 'polynomial':
      r = fitLinearBasis(x, y, Array.from({ length: deg! + 1 }, (_, i) => (t: number) => t ** i), w);
      names = Array.from({ length: deg! + 1 }, (_, i) => `a${i}`);
      break;
    case 'logarithmic':
      r = fitLinearBasis(x, y, [() => 1, (t) => Math.log(t)], w);
      names = ['a', 'b'];
      break;
    case 'exponential': {
      // Start from a log-linear fit on the points with y of the dominant sign
      const sign = y.filter((v) => v > 0).length >= y.length / 2 ? 1 : -1;
      const px: number[] = [];
      const py: number[] = [];
      x.forEach((xi, i) => {
        if (sign * y[i] > 0) {
          px.push(xi);
          py.push(Math.log(sign * y[i]));
        }
      });
      let p0 = [sign * (y.reduce((s, v) => s + Math.abs(v), 0) / y.length), 0];
      if (px.length >= 2 && new Set(px).size >= 2) {
        const l = fitLinearBasis(px, py, [() => 1, (t) => t]);
        p0 = [sign * Math.exp(l.params[0]), l.params[1]];
      }
      r = levenbergMarquardt(x, y, (t, p) => p[0] * Math.exp(p[1] * t), p0, {
        weights: w,
        jac: (t, p) => {
          const e = Math.exp(p[1] * t);
          return [e, p[0] * t * e];
        },
      });
      names = ['a', 'b'];
      break;
    }
    case 'exp_offset': {
      // Try several asymptotes, take a log-linear start for each, keep the best LM result
      const ymin = minOf(y);
      const ymax = maxOf(y);
      const span = ymax - ymin || Math.abs(ymax) || 1;
      const f = (t: number, p: number[]) => p[0] + p[1] * Math.exp(p[2] * t);
      const jac = (t: number, p: number[]) => {
        const e = Math.exp(p[2] * t);
        return [1, e, p[1] * t * e];
      };
      let best = null as ReturnType<typeof levenbergMarquardt> | null;
      let lastErr: unknown = null;
      const asymptotes = [ymin - 0.05 * span, ymax + 0.05 * span, ymin - 0.5 * span, ymax + 0.5 * span, ymin - 3 * span, ymax + 3 * span];
      const search = (xs: number[], ys: number[], ws: number[] | undefined) => {
        for (const y0 of asymptotes) {
          const sign = y0 < ymin ? 1 : -1;
          const px: number[] = [];
          const py: number[] = [];
          xs.forEach((xi, i) => {
            const d = sign * (ys[i] - y0);
            if (d > 0) {
              px.push(xi);
              py.push(Math.log(d));
            }
          });
          if (px.length < 2 || new Set(px).size < 2) continue;
          const l = fitLinearBasis(px, py, [() => 1, (t) => t]);
          try {
            const r = levenbergMarquardt(xs, ys, f, [y0, sign * Math.exp(l.params[0]), l.params[1]], { jac, weights: ws });
            if (!best || r.sse < best.sse) best = r;
          } catch (e) {
            lastErr = e;
          }
        }
      };
      if (x.length > LARGE) {
        // Many points: a sample of them, even along x, finds the right start; the fit itself then uses all
        const order = x.map((_, i) => i).sort((a, b) => x[a] - x[b]);
        const pick = Array.from({ length: 500 }, (_, i) => order[Math.round((i * (order.length - 1)) / 499)]);
        search(pick.map((i) => x[i]), pick.map((i) => y[i]), w ? pick.map((i) => w![i]) : undefined);
        const start = best as ReturnType<typeof levenbergMarquardt> | null;
        best = null;
        if (start) {
          try {
            best = levenbergMarquardt(x, y, f, start.params, { jac, weights: w });
          } catch {
            // The search over all points follows
          }
        }
      }
      if (!best) search(x, y, w);
      if (!best) throw lastErr ?? new UserError('The fit did not converge.', '拟合没有收敛。');
      r = best;
      names = ['y0', 'A', 'b'];
      break;
    }
    case 'power': {
      const sign = y.filter((v) => v > 0).length >= y.length / 2 ? 1 : -1;
      const px: number[] = [];
      const py: number[] = [];
      x.forEach((xi, i) => {
        if (sign * y[i] > 0) {
          px.push(Math.log(xi));
          py.push(Math.log(sign * y[i]));
        }
      });
      let p0 = [sign, 1];
      if (px.length >= 2 && new Set(px).size >= 2) {
        const l = fitLinearBasis(px, py, [() => 1, (t) => t]);
        p0 = [sign * Math.exp(l.params[0]), l.params[1]];
      }
      r = levenbergMarquardt(x, y, (t, p) => p[0] * Math.pow(t, p[1]), p0, {
        weights: w,
        jac: (t, p) => {
          const e = Math.pow(t, p[1]);
          return [e, p[0] * e * Math.log(t)];
        },
      });
      names = ['a', 'b'];
      break;
    }
    case 'gaussian': {
      const order = x.map((_, i) => i).sort((a, b) => x[a] - x[b]);
      const sx = order.map((i) => x[i]);
      const sy = order.map((i) => y[i]);
      const swt = w ? order.map((i) => w![i]) : undefined;
      const ymin = minOf(sy);
      const ymax = maxOf(sy);
      // Peak or dip: whichever deviates more from the median
      const med = [...sy].sort((a, b) => a - b)[Math.floor(sy.length / 2)];
      const up = ymax - med >= med - ymin;
      const peak = up ? sy.indexOf(ymax) : sy.indexOf(ymin);
      const base = up ? ymin : ymax;
      const amp = (up ? ymax : ymin) - base;
      const half = base + amp / 2;
      let lo = peak;
      let hi = peak;
      while (lo > 0 && (up ? sy[lo] > half : sy[lo] < half)) lo--;
      while (hi < sy.length - 1 && (up ? sy[hi] > half : sy[hi] < half)) hi++;
      const span = sx[sx.length - 1] - sx[0] || 1;
      const w0 = Math.max((sx[hi] - sx[lo]) / 2.3548, span / 100);
      const g = (t: number, p: number[]) => p[0] + p[1] * Math.exp(-((t - p[2]) ** 2) / (2 * p[3] * p[3]));
      r = levenbergMarquardt(sx, sy, g, [base, amp, sx[peak], w0], {
        weights: swt,
        jac: (t, p) => {
          const d = t - p[2];
          const e = Math.exp(-(d * d) / (2 * p[3] * p[3]));
          return [1, e, (p[1] * e * d) / (p[3] * p[3]), (p[1] * e * d * d) / (p[3] * p[3] * p[3])];
        },
      });
      r.params[3] = Math.abs(r.params[3]);
      names = ['y0', 'A', 'xc', 'w'];
      x = sx;
      y = sy;
      w = swt;
      break;
    }
  }
  const errorMode: FitResult['errorMode'] = !w ? 'unweighted' : absolute ? 'absolute' : 'scaled';
  const k = errorMode === 'absolute' ? 1 : r.s2;
  const cov = r.unscaled.map((row) => row.map((v) => v * k));
  const stderr = cov.map((row, j) => Math.sqrt(Math.max(0, row[j])));
  const warnings: FitResult['warnings'] = [];
  r.params.forEach((v, j) => {
    if (Number.isFinite(stderr[j]) && Math.abs(stderr[j]) > Math.abs(v) && Math.abs(v) > 1e-12) {
      warnings.push({ en: `Parameter ${names[j]} is poorly determined (its standard error exceeds its value).`, zh: `参数 ${names[j]} 不确定性很大（标准误差大于参数本身）。` });
    }
  });
  if (dropped.domain) warnings.push({ en: `${dropped.domain} point${dropped.domain > 1 ? 's' : ''} with x ≤ 0 left out (the ${model} model needs x > 0).`, zh: `${dropped.domain} 个 x ≤ 0 的点未使用（该模型要求 x > 0）。` });
  if (dropped.sigma) warnings.push({ en: `${dropped.sigma} point${dropped.sigma > 1 ? 's' : ''} without a positive error left out of the weighted fit.`, zh: `${dropped.sigma} 个没有正误差的点未参与加权拟合。` });
  if (model === 'gaussian' && (r.params[2] < minOf(x) || r.params[2] > maxOf(x))) {
    warnings.push({ en: 'The fitted peak centre lies outside the data range; a Gaussian may not suit these data.', zh: '拟合得到的峰中心在数据范围之外，数据可能不适合用高斯模型。' });
  }
  return {
    model,
    degree: deg,
    names,
    params: r.params,
    stderr,
    r2: r.r2,
    adjR2: r.adjR2,
    sse: r.sse,
    sigma: r.sigma,
    n: x.length,
    dof: r.dof,
    formula: MODEL_INFO[model].formula(deg ?? 0),
    equation: equationFor(model, r.params),
    iterations: r.iterations,
    chi2red: r.dof > 0 ? r.sse / r.dof : 0,
    weighted: !!w,
    derived: derivedValues(model, r.params, cov),
    cov,
    errorMode,
    equationWithErrors: equationWithErrors(model, r.params, stderr),
    warnings,
  };
}

/** Round a value to match its uncertainty (two significant digits of the error). */
export function withError(v: number, e: number): string {
  if (!Number.isFinite(e) || e <= 0) return fmtNum(v, 4);
  const d = Math.max(0, 1 - Math.floor(Math.log10(e)));
  const a = Math.abs(v);
  if (a >= 1e5 || (a > 0 && a < 1e-3) || e >= 1e5 || d > 8) {
    const exp = Math.floor(Math.log10(Math.max(a, e)));
    const s = 10 ** exp;
    const dd = Math.max(0, 1 - Math.floor(Math.log10(e / s)));
    return `(${(v / s).toFixed(dd)} ± ${(e / s).toFixed(dd)})×10^{${exp}}`.replace(/-/g, '−');
  }
  return `${v.toFixed(d)} ± ${e.toFixed(d)}`.replace(/-/g, '−');
}

function equationWithErrors(model: FitModel, p: number[], se: number[]): string {
  const t = (i: number) => `(${withError(p[i], se[i])})`;
  switch (model) {
    case 'linear':
      return `y = ${t(1)}x + ${t(0)}`;
    case 'polynomial':
      return 'y = ' + p.map((_, i) => p.length - 1 - i).map((i) => `${t(i)}${i === 0 ? '' : i === 1 ? 'x' : `x^${i}`}`).join(' + ');
    case 'exponential':
      return `y = ${t(0)}·exp(${t(1)}x)`;
    case 'exp_offset':
      return `y = ${t(0)} + ${t(1)}·exp(${t(2)}x)`;
    case 'power':
      return `y = a·x^{b}, a = ${withError(p[0], se[0])}, b = ${withError(p[1], se[1])}`;
    case 'logarithmic':
      return `y = ${t(0)} + ${t(1)}·ln x`;
    case 'gaussian':
      return `xc = ${withError(p[2], se[2])}, w = ${withError(Math.abs(p[3]), se[3])}, A = ${withError(p[1], se[1])}, y0 = ${withError(p[0], se[0])}`;
  }
}

/** Values people usually want from a fit; standard errors by first-order propagation with the full covariance. */
function derivedValues(model: FitModel, p: number[], cov: number[][]): FitResult['derived'] {
  const se = (g: number[]) => {
    let v = 0;
    for (let i = 0; i < g.length; i++) for (let j = 0; j < g.length; j++) v += g[i] * cov[i][j] * g[j];
    return Math.sqrt(Math.max(0, v));
  };
  const K = 2 * Math.sqrt(2 * Math.LN2); // FWHM = 2.3548 σ
  if (model === 'gaussian') {
    const sgn = p[3] < 0 ? -1 : 1;
    const r2pi = Math.sqrt(2 * Math.PI);
    const area = p[1] * Math.abs(p[3]) * r2pi;
    return [
      { name: 'FWHM', value: K * Math.abs(p[3]), stderr: se([0, 0, 0, K * sgn]) },
      { name: 'Area', value: area, stderr: se([0, Math.abs(p[3]) * r2pi, 0, p[1] * sgn * r2pi]) },
    ];
  }
  if (model === 'exponential' || model === 'exp_offset') {
    const ib = model === 'exponential' ? 1 : 2;
    const b = p[ib];
    if (!b) return [];
    const g = (d: number) => p.map((_, i) => (i === ib ? d : 0));
    return [
      { name: 'τ = −1/b', value: -1 / b, stderr: se(g(1 / (b * b))) },
      { name: b < 0 ? 't½' : 't×2', value: Math.LN2 / Math.abs(b), stderr: se(g(Math.LN2 / (b * b))) },
    ];
  }
  return [];
}
