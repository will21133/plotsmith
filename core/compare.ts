// Comparing groups of repeated measurements: t tests, Mann–Whitney, analysis of variance with Tukey's test. Checked against SciPy.
import { pfUpper, pnorm, pt, qt } from './dist.ts';

export const TESTS = ['welch', 'paired', 'mannwhitney', 'tukey'] as const;
export type TestName = (typeof TESTS)[number];

export interface Group {
  name: string;
  values: number[];
  /** Rows of the sheet the values come from, for pairs */
  rows: number[];
  sheet: string;
}
export interface PairResult {
  a: number;
  b: number;
  /** Mean of b minus mean of a (medians for Mann–Whitney) */
  difference: number;
  statistic: number;
  df: number | null;
  /** Adjusted when there are more than two groups */
  p: number;
  n?: number;
}
export interface Comparison {
  test: TestName;
  pairs: PairResult[];
  /** p values of several pairs were adjusted by Holm's method */
  holm: boolean;
  anova?: { F: number; df1: number; df2: number; p: number };
  problems: { en: string; zh: string }[];
}

export const mean = (v: number[]) => v.reduce((s, x) => s + x, 0) / v.length;
export const variance = (v: number[]) => { const m = mean(v); return v.reduce((s, x) => s + (x - m) ** 2, 0) / (v.length - 1); };
export type ErrorKind = 'sd' | 'sem' | 'ci95';
export function spread(v: number[], kind: ErrorKind): number | null {
  if (v.length < 2) return null;
  const sd = Math.sqrt(variance(v));
  return kind === 'sd' ? sd : (sd / Math.sqrt(v.length)) * (kind === 'ci95' ? qt(0.975, v.length - 1) : 1);
}
const median = (v: number[]) => { const s = [...v].sort((a, b) => a - b); const k = s.length >> 1; return s.length % 2 ? s[k] : (s[k - 1] + s[k]) / 2; };
const twoSided = (t: number, df: number) => 2 * pt(-Math.abs(t), df);

export function welch(a: number[], b: number[]) {
  const va = variance(a) / a.length;
  const vb = variance(b) / b.length;
  const t = (mean(b) - mean(a)) / Math.sqrt(va + vb);
  const df = (va + vb) ** 2 / (va ** 2 / (a.length - 1) + vb ** 2 / (b.length - 1));
  return { statistic: t, df, p: twoSided(t, df) };
}
export function paired(d: number[]) {
  const t = mean(d) / Math.sqrt(variance(d) / d.length);
  return { statistic: t, df: d.length - 1, p: twoSided(t, d.length - 1) };
}
/** Exact for small samples without ties, otherwise the normal approximation with corrections for ties and continuity (as R does). */
export function mannWhitney(a: number[], b: number[]) {
  const all = [...a.map((v) => ({ v, g: 0 })), ...b.map((v) => ({ v, g: 1 }))].sort((x, y) => x.v - y.v);
  let rankA = 0;
  let ties = 0;
  for (let i = 0; i < all.length; ) {
    let j = i;
    while (j < all.length && all[j].v === all[i].v) j++;
    const r = (i + 1 + j) / 2;
    for (let k = i; k < j; k++) if (all[k].g === 0) rankA += r;
    const t = j - i;
    ties += t ** 3 - t;
    i = j;
  }
  const [n, m] = [a.length, b.length];
  const U = rankA - (n * (n + 1)) / 2;
  if (!ties && n < 50 && m < 50) {
    // Number of orders that lead to each U: coefficients of the Gaussian binomial
    let c = new Float64Array(n * m + 1);
    c[0] = 1;
    for (let i = 1; i <= n; i++) {
      for (let u = n * m; u >= m + i; u--) c[u] -= c[u - m - i];
      for (let u = i; u <= n * m; u++) c[u] += c[u - i];
    }
    const total = c.reduce((s, x) => s + x, 0);
    const small = Math.min(U, n * m - U);
    let s = 0;
    for (let u = 0; u <= small; u++) s += c[u];
    return { statistic: U, df: null, p: Math.min(1, (2 * s) / total), exact: true };
  }
  const N = n + m;
  const sd = Math.sqrt(((n * m) / 12) * (N + 1 - ties / (N * (N - 1))));
  const z = Math.max(0, Math.abs(U - (n * m) / 2) - 0.5) / sd;
  return { statistic: U, df: null, p: Math.min(1, 2 * pnorm(-z)), exact: false };
}

// ---------- Studentized range, for Tukey's test ----------
const GL = (() => {
  // Gauss–Legendre nodes for 32 points, by Newton's method
  const n = 32;
  const out: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    let x = Math.cos((Math.PI * (i + 0.75)) / (n + 0.5));
    let dp = 1;
    for (let k = 0; k < 100; k++) {
      let p0 = 1;
      let p1 = x;
      for (let j = 2; j <= n; j++) [p0, p1] = [p1, ((2 * j - 1) * x * p1 - (j - 1) * p0) / j];
      dp = (n * (x * p1 - p0)) / (x * x - 1);
      const dx = p1 / dp;
      x -= dx;
      if (Math.abs(dx) < 1e-15) break;
    }
    out.push([x, 2 / ((1 - x * x) * dp * dp)]);
  }
  return out;
})();
const integral = (f: (x: number) => number, a: number, b: number, parts: number) => {
  const h = (b - a) / parts;
  let s = 0;
  for (let k = 0; k < parts; k++) for (const [x, w] of GL) s += w * f(a + h * (k + (x + 1) / 2));
  return (s * h) / 2;
};
/** P(range of k standard normal values ≤ w) */
function rangeCdf(w: number, k: number): number {
  if (w <= 0) return 0;
  const phi = (z: number) => Math.exp(-z * z / 2) / Math.sqrt(2 * Math.PI);
  return Math.min(1, k * integral((z) => phi(z) * Math.max(0, pnorm(z) - pnorm(z - w)) ** (k - 1), -8, 8 + Math.min(w, 8), 6));
}
/** Upper tail of the studentized range distribution */
export function tukeyUpper(q: number, k: number, df: number): number {
  if (!(q > 0)) return 1;
  if (df > 5000) return Math.max(0, 1 - rangeCdf(q, k));
  // s = sqrt(chi²/df); its density, in logarithms
  const half = df / 2;
  let lg = 0;
  { // ln Γ(df/2)
    let x = half;
    while (x < 20) lg -= Math.log(x++);
    lg += (x - 0.5) * Math.log(x) - x + 0.5 * Math.log(2 * Math.PI) + 1 / (12 * x) - 1 / (360 * x ** 3) + 1 / (1260 * x ** 5);
  }
  const dens = (s: number) => (s <= 0 ? 0 : Math.exp(half * Math.log(df) - lg - (half - 1) * Math.log(2) + (df - 1) * Math.log(s) - (df * s * s) / 2));
  const sd = 1 / Math.sqrt(2 * df);
  const lo = Math.max(0, 1 - 9 * sd);
  const hi = 1 + (df < 5 ? 14 : 10) * sd;
  return Math.min(1, Math.max(0, integral((s) => dens(s) * (1 - rangeCdf(q * s, k)), lo, hi, 5)));
}
export function anova(groups: number[][]) {
  const all = groups.flat();
  const m = mean(all);
  const between = groups.reduce((s, g) => s + g.length * (mean(g) - m) ** 2, 0);
  const within = groups.reduce((s, g) => s + (g.length - 1) * variance(g), 0);
  const df1 = groups.length - 1;
  const df2 = all.length - groups.length;
  const F = between / df1 / (within / df2);
  return { F, df1, df2, p: pfUpper(F, df1, df2), mse: within / df2 };
}

/** Holm's step-down method: adjusted p values in the given order */
export function holm(p: number[]): number[] {
  const order = p.map((_, i) => i).sort((a, b) => p[a] - p[b]);
  const out = [...p];
  let top = 0;
  order.forEach((i, k) => { top = Math.max(top, Math.min(1, p[i] * (p.length - k))); out[i] = top; });
  return out;
}

export function compareGroups(groups: Group[], test: TestName, onlyFirst = false): Comparison {
  const problems: Comparison['problems'] = [];
  const out: Comparison = { test, pairs: [], holm: false, problems };
  const few = groups.filter((g) => g.values.length < 2);
  if (groups.length < 2) problems.push({ en: 'A test needs at least two groups.', zh: '检验至少需要两组数据。' });
  if (few.length) problems.push({ en: `Fewer than two values in ${few.map((g) => `“${g.name}”`).join(', ')}: no test is possible.`, zh: `${few.map((g) => `“${g.name}”`).join('、')}少于两个数值，无法检验。` });
  if (problems.length) return out;
  const flat = groups.filter((g) => variance(g.values) === 0);
  if (test !== 'mannwhitney' && test !== 'paired' && flat.length === groups.length) {
    problems.push({ en: 'All values within each group are the same, so there is no scatter to compare with.', zh: '每组内的数值都相同，没有波动可以比较。' });
    return out;
  }
  const list = groups.flatMap((_, a) => groups.slice(a + 1).map((_, k): [number, number] => [a, a + 1 + k])).filter(([a]) => !onlyFirst || a === 0);
  if (test === 'tukey') {
    const v = groups.map((g) => g.values);
    const { mse, ...rest } = anova(v);
    out.anova = rest;
    for (const [a, b] of list) {
      const difference = mean(v[b]) - mean(v[a]);
      const q = Math.abs(difference) / Math.sqrt((mse / 2) * (1 / v[a].length + 1 / v[b].length));
      out.pairs.push({ a, b, difference, statistic: q, df: rest.df2, p: tukeyUpper(q, groups.length, rest.df2) });
    }
  } else {
    for (const [a, b] of list) {
      const [x, y] = [groups[a], groups[b]];
      if (test === 'paired') {
        const at = new Map(x.rows.map((r, i) => [r, x.values[i]]));
        const d = x.sheet === y.sheet ? y.rows.flatMap((r, i) => (at.has(r) ? [y.values[i] - at.get(r)!] : [])) : [];
        if (d.length < 2 || variance(d) === 0) {
          problems.push(d.length < 2 ? { en: `“${x.name}” and “${y.name}” have no pairs: values of one pair must stand in the same row.`, zh: `“${x.name}”和“${y.name}”没有配对：同一对的数值要在同一行。` } : { en: `All differences between “${x.name}” and “${y.name}” are the same.`, zh: `“${x.name}”和“${y.name}”的差值全都相同。` });
          continue;
        }
        out.pairs.push({ a, b, difference: mean(d), n: d.length, ...paired(d) });
      } else if (test === 'welch') {
        if (variance(x.values) === 0 && variance(y.values) === 0) {
          problems.push({ en: `“${x.name}” and “${y.name}” have no scatter to compare with.`, zh: `“${x.name}”和“${y.name}”都没有波动，无法比较。` });
          continue;
        }
        out.pairs.push({ a, b, difference: mean(y.values) - mean(x.values), ...welch(x.values, y.values) });
      } else {
        const { exact, ...r } = mannWhitney(x.values, y.values);
        void exact;
        out.pairs.push({ a, b, difference: median(y.values) - median(x.values), ...r });
      }
    }
    if (out.pairs.length > 1) {
      out.holm = true;
      holm(out.pairs.map((r) => r.p)).forEach((p, i) => (out.pairs[i].p = p));
    }
  }
  if (groups.some((g) => g.values.length < 3)) problems.push({ en: 'Groups of two values say very little; report such a test with care.', zh: '每组只有两个数值，结论很弱，报告时要谨慎。' });
  return out;
}
export const stars = (p: number) => (p < 0.0001 ? '****' : p < 0.001 ? '***' : p < 0.01 ? '**' : p < 0.05 ? '*' : 'ns');
export const pText = (p: number) => (p < 0.001 ? 'p < 0.001' : `p = ${p < 0.01 ? p.toFixed(3) : p.toFixed(p > 0.99 ? 2 : p < 0.1 ? 3 : 2)}`);

export const TEST_NAMES: Record<TestName, { en: string; zh: string }> = {
  welch: { en: 'Welch’s t test', zh: 'Welch t 检验' },
  paired: { en: 'Paired t test', zh: '配对 t 检验' },
  mannwhitney: { en: 'Mann–Whitney U test', zh: 'Mann–Whitney U 检验' },
  tukey: { en: 'One-way ANOVA with Tukey’s test', zh: '单因素方差分析 + Tukey 检验' },
};
/** A sentence for the caption or the methods section. Only what the figure really shows. */
export function comparisonSentence(c: Comparison, groups: { n: number }[], o: { lang: 'en' | 'zh'; bars: ErrorKind | 'box'; points: boolean; show: 'stars' | 'p'; which: string }): string {
  const zh = o.lang === 'zh';
  const ns = [...new Set(groups.map((g) => g.n))];
  const n = ns.length === 1 ? (zh ? `每组 n = ${ns[0]}` : `n = ${ns[0]} per group`) : `n = ${groups.map((g) => g.n).join(', ')}`;
  const what = { sd: zh ? '均值 ± 标准差' : 'Mean ± SD', sem: zh ? '均值 ± 标准误' : 'Mean ± SEM', ci95: zh ? '均值和 95% 置信区间' : 'Mean with 95% confidence interval', box: zh ? '箱线图：中位数和四分位数' : 'Median and quartiles' }[o.bars];
  const f = c.anova ? `F(${c.anova.df1}, ${c.anova.df2}) = ${c.anova.F.toPrecision(3)}, ${pText(c.anova.p)}` : '';
  const test = c.test === 'tukey'
    ? zh ? `单因素方差分析（${f}），两两比较用 Tukey 检验` : `One-way ANOVA (${f}) with Tukey’s multiple comparisons`
    : `${TEST_NAMES[c.test][o.lang]}${c.holm ? (zh ? '，p 值经 Holm 法校正' : ', p values adjusted by Holm’s method') : zh ? '，双侧' : ', two-sided'}`;
  const used: string[] = o.show === 'stars' ? [...new Set(c.pairs.map((q) => stars(q.p)))] : [];
  const key = [['*', '0.05'], ['**', '0.01'], ['***', '0.001'], ['****', '0.0001']].filter(([k]) => used.includes(k)).map(([k, v]) => `${k} p < ${v}`);
  if (used.includes('ns') && o.which !== 'significant') key.push(zh ? 'ns 不显著' : 'ns not significant');
  return zh ? `${what}，${n}${o.points ? '，点为各次测量值' : ''}。${test}。${key.length ? `${key.join('，')}。` : ''}` : `${what}, ${n}${o.points ? '; points are single values' : ''}. ${test}. ${key.length ? `${key.join(', ')}.` : ''}`.trim();
}
export function comparisonReport(c: Comparison, names: string[]) {
  const r = (v: number) => Number(v.toPrecision(5));
  return { test: TEST_NAMES[c.test].en, ...(c.anova ? { anova: { F: r(c.anova.F), df: [c.anova.df1, c.anova.df2], p: r(c.anova.p) } } : {}), adjusted: c.test === 'tukey' ? 'Tukey-Kramer' : c.holm ? 'Holm' : 'not needed', pairs: c.pairs.map((q) => ({ groups: [names[q.a], names[q.b]], difference: r(q.difference), [c.test === 'mannwhitney' ? 'U' : c.test === 'tukey' ? 'q' : 't']: r(q.statistic), ...(q.df !== null ? { df: r(q.df) } : {}), p: r(q.p), stars: stars(q.p) })), ...(c.problems.length ? { notes: c.problems.map((x) => x.en) } : {}) };
}
