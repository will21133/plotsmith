// Reference values in fixtures/compare-scipy.json: SciPy 1.13.1 (ttest_ind, ttest_rel, mannwhitneyu, f_oneway, tukey_hsd, studentized_range).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { anova, compareGroups, holm, mannWhitney, stars, tukeyUpper, welch, type Group } from '../core/compare.ts';

const ref = JSON.parse(readFileSync(join(import.meta.dirname, 'fixtures/compare-scipy.json'), 'utf8'));
const near = (a: number, b: number, what: string, rel = 1e-7) => assert.ok(Math.abs(a - b) <= Math.max(1e-9, rel * Math.abs(b)), `${what}: ${a} instead of ${b}`);
const groups = (g: number[][]): Group[] => g.map((values, i) => ({ name: `G${i}`, values, rows: values.map((_, k) => k), sheet: 's' }));

test('studentized range distribution', () => {
  for (const [q, k, df, p] of ref.range) assert.ok(Math.abs(tukeyUpper(q, k, df) - p) < 2e-6, `q ${q} k ${k} df ${df}: ${tukeyUpper(q, k, df)} instead of ${p}`);
});
test('t tests, Mann–Whitney, analysis of variance and Tukey', () => {
  for (const [c, r] of ref.cases.entries()) {
    const g: number[][] = r.groups;
    let i = 0;
    for (let a = 0; a < g.length; a++)
      for (let b = a + 1; b < g.length; b++, i++) {
        const w = welch(g[a], g[b]);
        near(w.statistic, r.welch[i][0], `case ${c} t`), near(w.df, r.welch[i][1], `case ${c} df`), near(w.p, r.welch[i][2], `case ${c} p`);
        const m = mannWhitney(g[a], g[b]);
        near(m.statistic, r.mw[i][0], `case ${c} U`), near(m.p, r.mw[i][1], `case ${c} U p`, 1e-6);
      }
    const f = anova(g);
    near(f.F, r.anova[0], `case ${c} F`), near(f.p, r.anova[1], `case ${c} F p`);
    for (const [a, b, t, p] of r.paired ?? []) {
      const x = compareGroups(groups([g[a], g[b]]), 'paired').pairs[0];
      near(x.statistic, t, `case ${c} paired t`), near(x.p, p, `case ${c} paired p`);
    }
    if (r.tukey) for (const x of compareGroups(groups(g), 'tukey').pairs) assert.ok(Math.abs(x.p - r.tukey[x.a][x.b]) < 2e-6, `case ${c} Tukey ${x.p} ${r.tukey[x.a][x.b]}`);
  }
});
test('several pairs are adjusted; hopeless data are refused with a reason', () => {
  assert.deepEqual(holm([0.01, 0.04, 0.03]).map((x) => Number(x.toFixed(4))), [0.03, 0.06, 0.06]);
  const three = compareGroups(groups([[1, 2, 3], [2, 3, 4], [7, 8, 9]]), 'welch');
  assert.ok(three.holm && three.pairs.length === 3);
  assert.equal(compareGroups(groups([[1, 2, 3]]), 'welch').pairs.length, 0);
  assert.match(compareGroups(groups([[1], [2, 3]]), 'welch').problems[0].en, /Fewer than two/);
  assert.match(compareGroups(groups([[2, 2], [3, 3]]), 'tukey').problems[0].en, /no scatter/);
  const other = groups([[1, 2, 3], [2, 3, 5]]);
  other[1].rows = [7, 8, 9];
  assert.match(compareGroups(other, 'paired').problems[0].en, /same row/);
  assert.deepEqual([0.2, 0.049, 0.009, 0.0009, 0.00001].map(stars), ['ns', '*', '**', '***', '****']);
});
