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

import { emptyProject, figureSchema, parseProject } from '../core/model.ts';
import { patchFigure, quickFigure } from '../core/ops.ts';
import { renderFigure } from '../core/render.ts';
import { sceneToSvg } from '../core/svg.ts';
import { parseTable, sheetFromTable } from '../core/table.ts';
import { comparisonSentence } from '../core/compare.ts';
const drawn = (text: string, kind: 'means' | 'box', compare: object | null, more: object = {}) => {
  const p = emptyProject('p');
  p.sheets.push(sheetFromTable('s', parseTable(text)));
  const f = patchFigure(quickFigure(p, p.sheets[0], kind, []), { compare, ...more });
  p.figures.push(f);
  parseProject(JSON.parse(JSON.stringify(p)));
  const scene = renderFigure(p, f);
  return { p, f, scene, svg: sceneToSvg(scene) };
};
const WIDE = 'A\tB\tC\n4.1\t5.2\t8.1\n3.8\t5.9\t7.4\n4.6\t5.1\t8.8\n4.0\t6.3\t7.9\n';
test('figures: groups as columns and groups named in a column give the same test', () => {
  const wide = drawn(WIDE, 'means', { test: 'tukey' });
  const rows = WIDE.trim().split('\n').slice(1).map((l) => l.split('\t'));
  const long = drawn(`group\ty\n${['A', 'B', 'C'].flatMap((g, i) => rows.map((r) => `${g}\t${r[i]}`)).join('\n')}`, 'means', { test: 'tukey' });
  assert.deepEqual(long.scene.groups, wide.scene.groups);
  assert.deepEqual(long.scene.comparison!.pairs, wide.scene.comparison!.pairs);
  assert.equal(wide.scene.groups[0].n, 4);
  assert.ok(wide.svg.includes('***'));
});
test('figures: brackets stay inside the picture, also on a log axis and with many groups', () => {
  const many = Array.from({ length: 5 }, (_, r) => Array.from({ length: 7 }, (_, g) => (g + 1) * 3 + r * 0.2).join('\t')).join('\n');
  for (const [text, more] of [[WIDE, {}], [WIDE, { y: { scale: 'log' } }], [`${'ABCDEFG'.split('').join('\t')}\n${many}`, { height: 110 }], ['A\tB\n-4\t-7\n-4.2\t-7.5\n-3.9\t-7.1', {}]] as [string, object][])
    for (const kind of ['means', 'box'] as const) {
      const { svg, scene } = drawn(text, kind, { test: 'welch', which: 'all' }, more);
      assert.ok(!/NaN|Infinity|undefined/.test(svg), `${kind} ${text.slice(0, 9)}`);
      for (const i of scene.items) if (i.t === 'text') assert.ok(i.y > 0, `text above the picture: ${kind} ${text.slice(0, 9)} ${i.y}`);
    }
});
test('figures: no test asked for, none drawn; old projects open unchanged; the caption tells what is shown', () => {
  const none = drawn(WIDE, 'means', null);
  assert.equal(none.scene.comparison, null);
  assert.equal(figureSchema.parse({ id: 'f', name: 'old' }).compare, null);
  const { scene, f } = drawn(WIDE, 'means', { test: 'welch', which: 'first' });
  assert.equal(scene.comparison!.pairs.length, 2);
  const s = comparisonSentence(scene.comparison!, scene.groups, { lang: 'en', bars: f.series[0].error, points: true, show: 'stars', which: 'first' });
  assert.match(s, /^Mean ± SD, n = 4 per group; points are single values\. Welch’s t test, p values adjusted by Holm’s method\./);
  assert.equal(patchFigure(f, { compare: { show: 'p' } }).compare!.which, 'first');
});
