// Two-way and repeated-measures analysis of variance against statsmodels and pingouin (fixtures/make_anova_reference.py)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compareGroups, comparisonSentence, type Group } from '../core/compare.ts';

const R = JSON.parse(readFileSync(new URL('./fixtures/anova_reference.json', import.meta.url), 'utf8'));
const near = (a: number, b: number, what: string, tol = 1e-8) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)) && (b < 1e-4 ? Math.abs(a / b - 1) < 1e-4 : true), `${what}: ${a} instead of ${b}`);
const cells = (rows: { a: string; b: string; y: number }[]): Group[] => [...new Set(rows.map((r) => `${r.a} ${r.b}`))].map((k) => { const [a, b] = k.split(' '); const v = rows.filter((r) => r.a === a && r.b === b).map((r) => r.y); return { name: k, values: v, rows: v.map((_, i) => i), sheet: 's', cell: { a, b } }; });

for (const q of R.two) {
  test(`two factors, ${q.name}: Type III table and comparisons`, () => {
    const c = compareGroups(cells(q.data), 'twoway');
    assert.deepEqual(c.problems, []);
    q.table.forEach(([ss, df, F, p]: number[], i: number) => {
      const r = c.table![i];
      near(r.ss, ss, 'SS'); assert.equal(r.df, df);
      if (F === null) assert.equal(r.F, null); else { near(r.F!, F, 'F'); near(r.p!, p, 'p'); }
    });
    assert.equal(c.pairs.length, q.pairs.length);
    c.pairs.forEach((r, i) => { near(r.statistic, q.pairs[i].t, 't'); near(r.p, q.pairs[i].holm, 'Holm'); });
    assert.match(comparisonSentence(c, cells(q.data).map((g) => ({ n: g.values.length })), { lang: 'en', bars: 'sd', points: true, show: 'stars', which: 'significant', factors: ['Dose', 'Strain'] }), /Two-way ANOVA \(Type III\): Dose F\(\d, \d+\)/);
  });
}

test('repeated measurements: F, Greenhouse–Geisser, paired comparisons; rows with a gap are left out', () => {
  const r = R.repeated, g: Group[] = [0, 1, 2, 3].map((c) => ({ name: `c${c}`, values: r.data.map((x: number[]) => x[c]), rows: r.data.map((_: unknown, i: number) => i), sheet: 's' }));
  const c = compareGroups(g, 'repeated');
  near(c.anova!.F, r.F, 'F', 1e-6); near(c.anova!.eps!, r.eps, 'ε', 1e-6); near(c.anova!.p, r.pgg, 'p', 1e-6);
  near(c.anova!.df1, 3 * r.eps, 'df', 1e-6);
  c.pairs.forEach((q, i) => near(q.p, r.holm[i], 'Holm', 1e-6));
  const gap = g.map((x, k) => (k ? x : { ...x, values: x.values.slice(1), rows: x.rows.slice(1) }));
  const d = compareGroups(gap, 'repeated');
  assert.equal(d.anova!.n, 11);
  assert.match(d.problems[0].en, /1 row with a missing value/);
  assert.match(compareGroups(g.map((x, k) => ({ ...x, rows: x.rows.map((i) => i + 100 * k) })), 'repeated').problems[0].en, /same row/);
});

test('missing combinations and wrong tests are explained', () => {
  const rows = R.two[0].data;
  assert.match(compareGroups(cells(rows.filter((r: any) => !(r.a === 'a1' && r.b === 'b2'))), 'twoway').problems[0].en, /every combination/);
  assert.match(compareGroups(cells(rows), 'tukey').problems[0].en, /two factors/);
  assert.match(compareGroups(cells(rows).map(({ cell, ...g }) => g), 'twoway').problems[0].en, /second factor/);
  // Ordinary tests work inside each place on the axis
  const w = compareGroups(cells(rows), 'welch', true);
  assert.equal(w.pairs.length, 4);
});
