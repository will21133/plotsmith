// Comparing groups of repeated measurements: t tests, Mann–Whitney, analysis of variance with Tukey's test. Checked against SciPy.
import { pfUpper, pnorm, pt, qt } from './dist.ts';
import { mixedAnova, repeatedAnova, twoWayAnova, type AnovaRow } from './anova.ts';

export const TESTS = ['welch', 'paired', 'mannwhitney', 'tukey', 'repeated', 'twoway', 'mixed'] as const;
/** Tests that need to know which values come from the same subject */
export const PER_SUBJECT: readonly TestName[] = ['paired', 'repeated', 'mixed'];
export type TestName = (typeof TESTS)[number];

export interface Group {
  name: string;
  values: number[];
  /** Rows of the sheet the values come from, or numbers of the subjects, for pairs */
  rows: number[];
  sheet: string;
  /** Two factors: the group on the axis (a) and the colour (b) this one belongs to */
  cell?: { a: string; b: string };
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
  /** For repeated measurements p, df1 and df2 are corrected by eps (Greenhouse–Geisser) */
  anova?: { F: number; df1: number; df2: number; p: number; eps?: number; n?: number };
  /** Table of the analysis with two factors */
  table?: AnovaRow[];
  /** Mixed design: the factor that differs between subjects, the correction and the subjects used */
  mixed?: { between: 'a' | 'b'; eps: number; n: number; sizes: { name: string; n: number }[] };
  /** With two factors only groups at the same place on the axis are compared */
  within?: boolean;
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

/** Tests that make sense for a figure with one factor, or with two */
export const testsFor = (two: boolean): readonly TestName[] => (two ? ['twoway', 'mixed', 'welch', 'paired', 'mannwhitney'] : ['welch', 'paired', 'mannwhitney', 'tukey', 'repeated']);

export function compareGroups(groups: Group[], test: TestName, onlyFirst = false): Comparison {
  const problems: Comparison['problems'] = [];
  const two = groups.some((g) => g.cell);
  const out: Comparison = { test, pairs: [], holm: false, problems, ...(two ? { within: true } : {}) };
  if (!testsFor(two).includes(test)) {
    problems.push(two ? { en: 'This figure has two factors. Choose the two-way analysis of variance, or the mixed one when the same subjects were measured several times.', zh: '这张图有两个因素，请选双因素方差分析；同一批对象测了多次的话，选混合设计方差分析。' } : { en: test === 'mixed' ? 'A mixed design needs two factors: choose “Split by” for the series, or draw a column for every condition over the same groups.' : 'A two-way analysis needs a second factor: choose “Split by” for the series.', zh: test === 'mixed' ? '混合设计需要两个因素：请在数据系列里选“再按……分开”，或把每个条件的列画在同样的分组上。' : '双因素方差分析需要第二个因素：请在数据系列里选“再按……分开”。' });
    return out;
  }
  const few = groups.filter((g) => g.values.length < 2);
  if (groups.length < 2) problems.push({ en: 'A test needs at least two groups.', zh: '检验至少需要两组数据。' });
  if (few.length) problems.push({ en: `Fewer than two values in ${few.map((g) => `“${g.name}”`).join(', ')}: no test is possible.`, zh: `${few.map((g) => `“${g.name}”`).join('、')}少于两个数值，无法检验。` });
  if (problems.length) return out;
  const twice = PER_SUBJECT.includes(test) ? groups.find((g) => new Set(g.rows).size < g.rows.length) : undefined;
  if (twice) {
    problems.push({ en: `“${twice.name}” has several values for the same subject. Use their mean, so that every subject counts once.`, zh: `“${twice.name}”里同一个对象有多个数值。请先求平均，让每个对象只算一次。` });
    return out;
  }
  const flat = groups.filter((g) => variance(g.values) === 0);
  if (test !== 'mannwhitney' && !PER_SUBJECT.includes(test) && flat.length === groups.length) {
    problems.push({ en: 'All values within each group are the same, so there is no scatter to compare with.', zh: '每组内的数值都相同，没有波动可以比较。' });
    return out;
  }
  const list = groups.flatMap((_, a) => groups.slice(a + 1).map((_, k): [number, number] => [a, a + 1 + k])).filter(([a, b]) => (two ? groups[a].cell!.a === groups[b].cell!.a && (!onlyFirst || groups[a].cell!.b === groups[0].cell!.b) : !onlyFirst || a === 0));
  const adjust = () => {
    if (out.pairs.length < 2) return;
    out.holm = true;
    holm(out.pairs.map((r) => r.p)).forEach((p, i) => (out.pairs[i].p = p));
  };
  if (test === 'twoway') {
    const [A, B] = [[...new Set(groups.map((g) => g.cell!.a))], [...new Set(groups.map((g) => g.cell!.b))]];
    const cells = A.map((a) => B.map((b) => groups.find((g) => g.cell!.a === a && g.cell!.b === b)?.values ?? []));
    const none = A.flatMap((a, i) => B.filter((_, j) => !cells[i][j].length).map((b) => `“${a}, ${b}”`));
    const r = twoWayAnova(cells);
    if (!r) {
      problems.push(none.length ? { en: `No values for ${none.join('; ')}: a two-way analysis needs values for every combination.`, zh: `${none.join('、')}没有数值：双因素方差分析要求每种组合都有数据。` } : { en: 'A two-way analysis needs at least two levels of each factor.', zh: '双因素方差分析要求每个因素至少有两个水平。' });
      return out;
    }
    out.table = r.rows;
    for (const [a, b] of list) {
      const [x, y] = [groups[a].values, groups[b].values];
      const difference = mean(y) - mean(x);
      const t = difference / Math.sqrt(r.mse * (1 / x.length + 1 / y.length));
      out.pairs.push({ a, b, difference, statistic: t, df: r.df, p: twoSided(t, r.df) });
    }
    adjust();
  } else if (test === 'mixed') {
    const levels = { a: [...new Set(groups.map((g) => g.cell!.a))], b: [...new Set(groups.map((g) => g.cell!.b))] };
    const where = new Map<number, { a: Set<string>; b: Set<string>; v: Map<string, number> }>();
    for (const g of groups) g.rows.forEach((r, i) => { const s = where.get(r) ?? { a: new Set(), b: new Set(), v: new Map() }; s.a.add(g.cell!.a); s.b.add(g.cell!.b); s.v.set(`${levels.a.indexOf(g.cell!.a)}|${levels.b.indexOf(g.cell!.b)}`, g.values[i]); where.set(r, s); });
    const all = groups.some((g) => g.sheet !== groups[0].sheet) ? [] : [...where.values()];
    const one = (k: 'a' | 'b') => all.every((s) => s[k].size === 1);
    if (!all.length || one('a') === one('b')) {
      problems.push(!all.length || one('a')
        ? { en: 'Every row stands for a subject with a single value, so nothing is repeated. Choose the column that names the subject, or put the conditions of one subject into columns of the same row.', zh: '现在每一行被当成一个只有单个数值的对象，没有重复测量。请选出标明对象的列，或把同一对象的各个条件放在同一行的不同列。' }
        : { en: 'Some subjects occur in more than one group. If the numbering starts again in every group, give each subject a number of its own; if everybody took part in everything, this is not a mixed design.', zh: '有的对象同时出现在多个组里。如果每组都从 1 开始编号，请给每个对象单独的编号；如果所有人都参加了所有条件，就不是混合设计。' });
      return out;
    }
    const between = one('a') ? 'a' : 'b';
    const within = between === 'a' ? 'b' : 'a';
    const key = (g: number, c: number) => (between === 'a' ? `${g}|${c}` : `${c}|${g}`);
    const data = levels[between].map((name, g) => all.filter((s) => s[between].has(name)).map((s) => levels[within].map((_, c) => s.v.get(key(g, c)))).filter((r): r is number[] => r.every((x) => x !== undefined)));
    const r = mixedAnova(data);
    const n = data.flat().length;
    if (!r || !(r.residual.ss > 1e-12 * Math.abs(r.within.ss + r.interaction.ss + r.residual.ss)) || !(r.subjects.ss > 0)) {
      const none = levels[between].filter((_, g) => !data[g].length);
      problems.push(none.length ? { en: `Nobody in ${none.map((x) => `“${x}”`).join(', ')} was measured under every condition.`, zh: `${none.map((x) => `“${x}”`).join('、')}里没有对象测全了所有条件。` } : { en: 'There is too little scatter or too few subjects for this analysis.', zh: '数据没有足够的波动，或对象太少，无法做这个分析。' });
      return out;
    }
    if (all.length > n) problems.push({ en: `${all.length - n} subject${all.length - n > 1 ? 's' : ''} without a value for every condition left out of the test.`, zh: `${all.length - n} 个对象没有测全所有条件，没有纳入检验。` });
    out.mixed = { between, eps: r.eps, n, sizes: data.map((g, i) => ({ name: levels[between][i], n: g.length })) };
    const [x, y] = between === 'a' ? [r.between, r.within] : [r.within, r.between];
    out.table = [{ ...x, key: 'a' }, { ...y, key: 'b' }, r.interaction, { ...r.subjects, key: 'errorBetween' }, { ...r.residual, key: 'errorWithin' }];
    for (const [a, b] of list) {
      const at = (g: Group) => ({ g: levels[between].indexOf(g.cell![between]), c: levels[within].indexOf(g.cell![within]) });
      const [u, v] = [at(groups[a]), at(groups[b])];
      const [p, q] = [data[u.g].map((s) => s[u.c]), data[v.g].map((s) => s[v.c])];
      // Same subjects at one place on the axis: pairs. Other subjects: two samples
      if (u.g === v.g) { const d = q.map((w, i) => w - p[i]); if (d.length > 1 && variance(d) > 0) out.pairs.push({ a, b, difference: mean(d), n: d.length, ...paired(d) }); }
      else if (p.length > 1 && q.length > 1 && variance(p) + variance(q) > 0) out.pairs.push({ a, b, difference: mean(q) - mean(p), ...welch(p, q) });
    }
    adjust();
  } else if (test === 'repeated') {
    const ids = groups.some((g) => g.sheet !== groups[0].sheet) ? [] : groups[0].rows.filter((r) => groups.every((g) => g.rows.includes(r)));
    const rows = ids.map((r) => groups.map((g) => g.values[g.rows.indexOf(r)]));
    const r = repeatedAnova(rows);
    if (!r || !(r.rows[2].ss > 0)) {
      problems.push(r ? { en: 'The differences between the conditions are the same for everybody, so there is no scatter to compare with.', zh: '每个对象在各条件之间的差都一样，没有波动可以比较。' } : { en: 'Repeated measurements must stand in the same row: one row per subject, one column per condition. Or choose the column that names the subject.', zh: '重复测量的数据要放在同一行：每个对象一行，每个条件一列。也可以选出标明对象的列。' });
      return out;
    }
    out.anova = { F: r.F, df1: r.df1 * r.eps, df2: r.df2 * r.eps, p: r.pCorrected, eps: r.eps, n: ids.length };
    const left = new Set(groups.flatMap((g) => g.rows)).size - ids.length;
    if (left) problems.push({ en: `${left} row${left > 1 ? 's' : ''} with a missing value left out of the test.`, zh: `${left} 行有缺失值，没有纳入检验。` });
    for (const [a, b] of list) {
      const d = rows.map((q) => q[b] - q[a]);
      if (variance(d) > 0) out.pairs.push({ a, b, difference: mean(d), n: d.length, ...paired(d) });
    }
    adjust();
  } else if (test === 'tukey') {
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
          problems.push(d.length < 2 ? { en: `“${x.name}” and “${y.name}” have no pairs: values of one pair must stand in the same row, or a column must name the subject.`, zh: `“${x.name}”和“${y.name}”没有配对：同一对的数值要在同一行，或者用一列标明对象。` } : { en: `All differences between “${x.name}” and “${y.name}” are the same.`, zh: `“${x.name}”和“${y.name}”的差值全都相同。` });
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
    adjust();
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
  repeated: { en: 'Repeated-measures ANOVA', zh: '重复测量方差分析' },
  twoway: { en: 'Two-way ANOVA', zh: '双因素方差分析' },
  mixed: { en: 'Mixed ANOVA', zh: '混合设计方差分析' },
};
/** A sentence for the caption or the methods section. Only what the figure really shows. */
export function comparisonSentence(c: Comparison, groups: { n: number }[], o: { lang: 'en' | 'zh'; bars: ErrorKind | 'box'; points: boolean; show: 'stars' | 'p'; which: string; factors?: [string, string] }): string {
  const zh = o.lang === 'zh';
  const ns = [...new Set(groups.map((g) => g.n))];
  const n = c.mixed && ns.length > 1 ? `n = ${c.mixed.sizes.map((g) => (zh ? `${g.n}（${g.name}）` : `${g.n} (${g.name})`)).join(zh ? '、' : ', ')}` : ns.length === 1 ? (zh ? `每组 n = ${ns[0]}` : `n = ${ns[0]} per group`) : `n = ${groups.map((g) => g.n).join(', ')}`;
  const what = { sd: zh ? '均值 ± 标准差' : 'Mean ± SD', sem: zh ? '均值 ± 标准误' : 'Mean ± SEM', ci95: zh ? '均值和 95% 置信区间' : 'Mean with 95% confidence interval', box: zh ? '箱线图：中位数和四分位数' : 'Median and quartiles' }[o.bars];
  const d = (v: number) => String(Number(v.toFixed(2)));
  const f = c.anova ? `F(${d(c.anova.df1)}, ${d(c.anova.df2)}) = ${c.anova.F.toPrecision(3)}, ${pText(c.anova.p)}` : '';
  const same = zh ? `同一横轴位置的各组再做两两比较${c.holm ? '，p 值经 Holm 法校正' : ''}` : `groups at the same place on the axis compared${c.holm ? ', p values adjusted by Holm’s method' : ''}`;
  const test = c.mixed
    ? mixedText(c, o)
    : c.table
    ? `${zh ? '双因素方差分析（III 型）：' : 'Two-way ANOVA (Type III): '}${c.table.filter((r) => r.F !== null).map((r) => `${factorName(r.key, o.factors, o.lang)} F(${r.df}, ${c.table!.at(-1)!.df}) = ${r.F!.toPrecision(3)}, ${pText(r.p!)}`).join(zh ? '；' : '; ')}${zh ? '。' : '. '}${zh ? `${same}（用方差分析的误差项）` : `Then ${same}, with the error term of the ANOVA`}`
    : c.test === 'repeated'
    ? zh ? `重复测量方差分析（Greenhouse–Geisser 校正，ε = ${c.anova!.eps!.toFixed(2)}；${f}；${c.anova!.n} 个对象），两两比较用配对 t 检验${c.holm ? '，p 值经 Holm 法校正' : ''}` : `Repeated-measures ANOVA with Greenhouse–Geisser correction (ε = ${c.anova!.eps!.toFixed(2)}; ${f}; ${c.anova!.n} subjects), followed by paired t tests${c.holm ? ' with p values adjusted by Holm’s method' : ''}`
    : c.within
    ? `${TEST_NAMES[c.test][o.lang]}${zh ? '，双侧。' : ', two-sided; '}${same}`
    : c.test === 'tukey'
    ? zh ? `单因素方差分析（${f}），两两比较用 Tukey 检验` : `One-way ANOVA (${f}) with Tukey’s multiple comparisons`
    : `${TEST_NAMES[c.test][o.lang]}${c.holm ? (zh ? '，p 值经 Holm 法校正' : ', p values adjusted by Holm’s method') : zh ? '，双侧' : ', two-sided'}`;
  const used: string[] = o.show === 'stars' ? [...new Set(c.pairs.map((q) => stars(q.p)))] : [];
  const key = [['*', '0.05'], ['**', '0.01'], ['***', '0.001'], ['****', '0.0001']].filter(([k]) => used.includes(k)).map(([k, v]) => `${k} p < ${v}`);
  if (used.includes('ns') && o.which !== 'significant') key.push(zh ? 'ns 不显著' : 'ns not significant');
  return zh ? `${what}，${n}${o.points ? '，点为各次测量值' : ''}。${test}。${key.length ? `${key.join('，')}。` : ''}` : `${what}, ${n}${o.points ? '; points are single values' : ''}. ${test}. ${key.length ? `${key.join(', ')}.` : ''}`.trim();
}
/** One row of a table as F(df1, df2) = …, with the error it was tested against */
function mixedText(c: Comparison, o: { lang: 'en' | 'zh'; factors?: [string, string] }): string {
  const zh = o.lang === 'zh';
  const m = c.mixed!;
  const within = m.between === 'a' ? 'b' : 'a';
  const d = (v: number) => String(Number(v.toFixed(2)));
  const names = withDefaults(c, o.factors, o.lang);
  const rows = c.table!.filter((r) => r.F !== null).map((r) => `${factorName(r.key, names, o.lang)} F(${d(r.df1!)}, ${d(r.df2!)}) = ${r.F!.toPrecision(3)}, ${pText(r.p!)}`).join(zh ? '；' : '; ');
  const eps = c.table!.find((r) => r.key === within)!.df > 1;
  const after = m.between === 'a' ? (zh ? '配对 t 检验' : 'paired t tests') : zh ? 'Welch t 检验' : 'Welch’s t tests';
  const holmed = c.holm ? (zh ? '，p 值经 Holm 法校正' : ', p values adjusted by Holm’s method') : '';
  return zh
    ? `混合设计方差分析（III 型；对象间因素：${factorName(m.between, names, 'zh')}，对象内因素：${factorName(within, names, 'zh')}；${m.n} 个对象${eps ? `；Greenhouse–Geisser 校正，ε = ${m.eps.toFixed(2)}` : ''}）：${rows}。同一横轴位置的各组再用${after}两两比较${holmed}`
    : `Mixed ANOVA (Type III; between subjects: ${factorName(m.between, names, 'en')}, within subjects: ${factorName(within, names, 'en')}; ${m.n} subjects${eps ? `; Greenhouse–Geisser correction, ε = ${m.eps.toFixed(2)}` : ''}): ${rows}. Then groups at the same place on the axis compared by ${after}${holmed}`;
}
/** Conditions that stand in columns have no common name of their own */
export function withDefaults(c: Comparison | null | undefined, factors: [string, string] | undefined, lang: 'en' | 'zh'): [string, string] | undefined {
  if (!c?.mixed || !factors) return factors;
  const w = lang === 'zh' ? '条件' : 'condition';
  return c.mixed.between === 'a' ? [factors[0], factors[1] || w] : [factors[0] || w, factors[1]];
}
export function factorName(key: AnovaRow['key'], factors: [string, string] | undefined, lang: 'en' | 'zh'): string {
  const zh = lang === 'zh';
  const [a, b] = [factors?.[0] || (zh ? '横轴因素' : 'axis factor'), factors?.[1] || (zh ? '颜色因素' : 'colour factor')];
  return key === 'a' ? a : key === 'b' ? b : key === 'ab' ? (zh ? `交互作用（${a} × ${b}）` : `interaction (${a} × ${b})`)  : key === 'errorBetween' ? (zh ? '误差（对象间）' : 'error between subjects') : key === 'errorWithin' ? (zh ? '误差（对象内）' : 'error within subjects') : zh ? '误差' : 'residual';
}
export function comparisonReport(c: Comparison, names: string[], factors0?: [string, string]) {
  const factors = withDefaults(c, factors0, 'en');
  const r = (v: number) => Number(v.toPrecision(5));
  return { test: TEST_NAMES[c.test].en, ...(c.table ? { anova_table: c.table.map((q) => ({ source: factorName(q.key, factors, 'en'), ss: r(q.ss), df: q.df, ...(q.df2 !== undefined && c.mixed && q.key !== c.mixed.between ? { corrected_df: [r(q.df1!), r(q.df2)] } : {}), ...(q.F !== null ? { F: r(q.F), p: r(q.p!) } : {}) })) } : {}), ...(c.mixed ? { between_subjects: factorName(c.mixed.between, factors, 'en'), greenhouse_geisser_epsilon: r(c.mixed.eps), subjects: c.mixed.n } : {}), ...(c.anova?.eps ? { greenhouse_geisser_epsilon: r(c.anova.eps), subjects: c.anova.n } : {}), ...(c.anova ? { anova: { F: r(c.anova.F), df: [r(c.anova.df1), r(c.anova.df2)], p: r(c.anova.p) } } : {}), adjusted: c.test === 'tukey' ? 'Tukey-Kramer' : c.holm ? 'Holm' : 'not needed', pairs: c.pairs.map((q) => ({ groups: [names[q.a], names[q.b]], difference: r(q.difference), [c.test === 'mannwhitney' ? 'U' : c.test === 'tukey' ? 'q' : 't']: r(q.statistic), ...(q.df !== null ? { df: r(q.df) } : {}), p: r(q.p), stars: stars(q.p) })), ...(c.problems.length ? { notes: c.problems.map((x) => x.en) } : {}) };
}
