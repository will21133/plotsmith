// The mixed design against pingouin and the R package car, clustering against SciPy (fixtures/make_mixed_reference.py and .R)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mixedAnova } from '../core/anova.ts';
import { pfUpper } from '../core/dist.ts';
import { cluster, distance, flip, standardise, treeOf, type Tree } from '../core/cluster.ts';

const read = (f: string) => JSON.parse(readFileSync(new URL(`./fixtures/${f}`, import.meta.url), 'utf8'));
const near = (a: number, b: number, what: string, tol = 1e-8) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)) && (b > 0 && b < 1e-3 ? Math.abs(a / b - 1) < 1e-5 : true), `${what}: ${a} instead of ${b}`);

for (const q of read('mixed_reference.json'))
  test(`mixed design, ${q.name}`, () => {
    const r = mixedAnova(q.groups)!;
    const pairs = [['between', r.between, r.subjects], ['within', r.within, r.residual], ['interaction', r.interaction, r.residual]] as const;
    for (const [k, x, err] of pairs) {
      const c = q.car[k];
      near(x.ss, c.ss, `${k} SS`); near(x.F!, c.F, `${k} F`); assert.equal(x.df, c.df1); near(err.ss, c.sse, `${k} error SS`); assert.equal(err.df, c.df2);
      // With very few subjects car gives no correction; then its plain p value is compared
      if (k !== 'between' && q.groups[0][0].length > 2 && !q.car.eps) near(pfUpper(x.F!, x.df, err.df), c.p, `${k} p, not corrected`);
      else near(x.p!, c.pgg ?? c.p, `${k} p`);
    }
    if (q.car.eps) near(r.eps, q.car.eps, 'ε');
    if (q.pingouin) for (const [k, x] of [['g', r.between], ['c', r.within], ['Interaction', r.interaction]] as const) near(x.F!, q.pingouin[k].F, `${k} F, pingouin`, 1e-6);
  });

test('a mixed design needs two groups, two conditions and more subjects than groups', () => {
  assert.equal(mixedAnova([[[1, 2], [2, 3]]]), null);
  assert.equal(mixedAnova([[[1], [2]], [[3], [4]]]), null);
  assert.equal(mixedAnova([[[1, 2]], [[3, 4]]]), null);
});

for (const q of read('cluster_reference.json'))
  test(`clustering, ${q.name}: heights and order as in SciPy`, () => {
    for (const t of q.trees) {
      const r = treeOf(t.axis === 'rows' ? q.data : flip(q.data), t.distance, t.method) as Tree;
      t.height.forEach((h: number, i: number) => near(r.joins[i].height, h, `${t.method} ${t.distance} ${t.axis}`));
      assert.deepEqual(r.order, t.order, `${t.method} ${t.distance} ${t.axis}`);
    }
    standardise(q.data).forEach((row, i) => row.forEach((v, j) => near(v!, q.zrows[i][j], 'z of rows')));
    flip(standardise(flip(q.data))).forEach((row, i) => row.forEach((v, j) => near(v!, q.zcols[i][j], 'z of columns')));
  });

test('clustering with gaps, ties and too little data', () => {
  assert.ok(Math.abs(distance([1, 2, null, 4], [2, 4, 6, null], 'euclidean')! - Math.sqrt((5 * 4) / 2)) < 1e-12);
  assert.equal(distance([1, null], [null, 2], 'euclidean'), null);
  assert.equal(distance([1, 1, 1], [1, 2, 3], 'correlation'), null);
  assert.deepEqual(treeOf([[1, 2, 3], [2, 2, 2], [3, 1, 2]], 'correlation', 'average'), { bad: 1 });
  // Everything equally far apart still gives one tree with every row once
  const same = cluster(Array.from({ length: 6 }, (_, i) => Array.from({ length: 6 }, (_, j) => (i === j ? 0 : 1))), 'average');
  assert.equal(same.joins.length, 5);
  assert.deepEqual([...same.order].sort(), [0, 1, 2, 3, 4, 5]);
  const t = Date.now(); const n = 1500; const pts = Array.from({ length: n }, (_, i) => [Math.sin(i * 12.9898) * 43758.5453 % 1, Math.cos(i * 78.233) * 12543.123 % 1]);
  assert.equal((treeOf(pts, 'euclidean', 'ward') as Tree).order.length, n);
  assert.ok(Date.now() - t < 4000);
});

// ---------- In figures ----------
import { emptyProject, figureSchema, parseProject, type Figure } from '../core/model.ts';
import { figureSpec, makeSeries, quickFigure, quickHeatmap, removeColumn } from '../core/ops.ts';
import { heatTable } from '../core/heatmap.ts';
import { renderFigure } from '../core/render.ts';
import { sceneToSvg } from '../core/svg.ts';
import { parseTable, sheetFromTable } from '../core/table.ts';
import { comparisonReport, comparisonSentence } from '../core/compare.ts';
import { exportFigure } from '../app/export.ts';

const project = (text: string) => { const p = emptyProject('p'); p.sheets.push(sheetFromTable('s', parseTable(text))); return p; };
const add = (p: ReturnType<typeof project>, f: Figure) => { p.figures.push(f); parseProject(JSON.parse(JSON.stringify(p))); return renderFigure(p, f); };
const ref = read('mixed_reference.json')[3]; // 5 and 9 subjects, 3 conditions
const names = ['Control', 'Drug'];
const times = ['Before', 'Week 4', 'Week 8'];
const wide = 'Group,' + times.join(',') + '\n' + ref.groups.flatMap((g: number[][], i: number) => g.map((r) => `${names[i]},${r.join(',')}`)).join('\n');
let no = 0;
const long = 'Person,Group,Time,Score\n' + ref.groups.flatMap((g: number[][], i: number) => g.flatMap((r) => { no++; return r.map((v, c) => `P${no},${names[i]},${times[c]},${v}`); })).join('\n');
const compare = (test: string, x = {}) => ({ test, show: 'stars', which: 'all', ...x }) as Figure['compare'];

test('mixed design from a wide table: one row per subject, one column per condition', () => {
  const p = project(wide), f = quickFigure(p, p.sheets[0], 'means', p.sheets[0].columns.map((c) => c.id));
  assert.equal(f.series.length, 3);
  f.compare = compare('mixed');
  const s = add(p, f), c = s.comparison!;
  assert.deepEqual(c.problems, []);
  assert.deepEqual([c.mixed!.between, c.mixed!.n], ['a', 14]);
  near(c.table![0].p!, ref.car.between.p, 'Group'); near(c.table![1].p!, ref.car.within.pgg, 'Time'); near(c.table![2].p!, ref.car.interaction.pgg, 'Group × Time');
  // Within one group the conditions are compared as pairs
  assert.equal(c.pairs.length, 6); assert.deepEqual([...new Set(c.pairs.map((q) => q.n))].sort(), [5, 9]);
  const say = (lang: 'en' | 'zh') => comparisonSentence(c, s.groups, { lang, bars: 'sd', points: true, show: 'stars', which: 'all', factors: s.factors });
  assert.match(say('en'), /Mixed ANOVA \(Type III; between subjects: Group, within subjects: condition; 14 subjects; Greenhouse–Geisser correction, ε = 0\.\d\d\): Group F\(1, 12\)/);
  assert.match(say('en'), /paired t tests/);
  assert.match(say('en'), /n = 5 \(Control\), 9 \(Drug\)/);
  assert.match(say('zh'), /对象间因素：Group，对象内因素：条件/);
  const r: any = comparisonReport(c, s.groups.map((g) => g.name), s.factors);
  assert.equal(r.between_subjects, 'Group'); assert.equal(r.anova_table[1].corrected_df.length, 2);
  assert.ok(!/NaN|undefined/.test(JSON.stringify(r) + say('en') + say('zh')));
  assert.equal(removeColumn(p, p.sheets[0].id, f.series[2].y).figures[0].series.length, 2);
});

test('mixed design from a long table: the column of the subjects joins the rows', () => {
  const p = project(long), [person, group, time, score] = p.sheets[0].columns;
  const f = figureSchema.parse({ id: 'f1', name: 'F', series: [makeSeries(p.sheets[0], { kind: 'means', x: time.id, y: score.id, split: group.id })] });
  f.compare = compare('mixed');
  assert.match(add(p, f).comparison!.problems[0].en, /nothing is repeated/);
  f.compare = compare('mixed', { subject: person.id });
  const s = renderFigure(p, f), c = s.comparison!;
  parseProject(JSON.parse(JSON.stringify(p)));
  assert.equal(c.mixed!.between, 'b');
  near(c.table![1].p!, ref.car.between.p, 'Group'); near(c.table![0].p!, ref.car.within.pgg, 'Time');
  assert.equal(c.pairs.length, 3); assert.match(comparisonSentence(c, s.groups, { lang: 'en', bars: 'sd', points: false, show: 'p', which: 'all', factors: s.factors }), /Welch’s t tests/);
  assert.equal((figureSpec(p, 'f1') as any).compare.subject, 'Person');
  // The numbering starts again in every group
  const q = project(long.replace(/^P(\d+),Drug/gm, (_, n) => `P${Number(n) - 5},Drug`)); q.sheets[0].columns.forEach((x, i) => (x.id = p.sheets[0].columns[i].id)); q.sheets[0].id = p.sheets[0].id;
  assert.match(renderFigure(q, f).comparison!.problems[0].en, /more than one group/);
  // A gap leaves out the subject, a name that is missing leaves out the value
  score.values[0] = null; assert.equal(renderFigure(p, f).comparison!.mixed!.n, 13);
  person.values[5] = null; const w = renderFigure(p, f); assert.ok(w.warnings.some((x) => /without a subject/.test(x.en))); assert.equal(w.comparison!.mixed!.n, 12);
  assert.equal(removeColumn(p, p.sheets[0].id, person.id).figures[0].compare!.subject, null);
});

test('repeated measurements and pairs work in long tables too', () => {
  const p = project(long), [person, , time, score] = p.sheets[0].columns;
  const f = figureSchema.parse({ id: 'f1', name: 'F', series: [makeSeries(p.sheets[0], { kind: 'means', x: time.id, y: score.id })] });
  f.compare = compare('repeated', { subject: person.id });
  assert.equal(add(p, f).comparison!.anova!.n, 14);
  f.compare = compare('paired', { subject: person.id });
  assert.equal(renderFigure(p, f).comparison!.pairs[0].n, 14);
  person.values[1] = person.values[0]; time.values[1] = time.values[0];
  assert.match(renderFigure(p, f).comparison!.problems[0].en, /several values for the same subject/);
});

test('clustered heat map: order, trees, standardised rows, every format', () => {
  const q = read('cluster_reference.json')[0], p = project('Gene,' + q.data[0].map((_: number, j: number) => `S${j}`).join(',') + '\n' + q.data.map((r: number[], i: number) => `g${i},${r.join(',')}`).join('\n'));
  const f = quickHeatmap(p, p.sheets[0], 'values', []);
  f.heatmap = { ...f.heatmap!, cluster: 'both' };
  const T = heatTable(p, f.heatmap), order = (axis: string) => q.trees.find((t: any) => t.method === 'average' && t.distance === 'euclidean' && t.axis === axis).order;
  assert.deepEqual(T.rows, order('rows').map((i: number) => `g${i}`)); assert.deepEqual(T.columns, order('columns').map((i: number) => `S${i}`));
  T.cells.forEach((r, i) => r.forEach((v, j) => assert.equal(v, q.data[order('rows')[i]][order('columns')[j]])));
  const s = add(p, f), trees = s.items.filter((i) => i.group === 'trees') as any[];
  assert.equal(trees.length, 2); assert.equal(trees[0].d.length, 4 * 4); assert.equal(trees[1].d.length, 6 * 4);
  for (const t of trees) for (const [, x, y] of t.d) assert.ok(x > 0 && x < s.width && y > 0 && y < s.height && Number.isFinite(x + y));
  for (const k of ['pdf', 'svg', 'png'] as const) assert.ok(exportFigure(p, f.id, k, { dpi: 100 }).data.length > 1000);
  f.heatmap = { ...f.heatmap, scale: 'rows', tree: false };
  const z = heatTable(p, f.heatmap); z.cells.forEach((r) => assert.ok(Math.abs(r.reduce((a: number, v) => a + v!, 0)) < 1e-9));
  const svg = sceneToSvg(renderFigure(p, f)); assert.match(svg, /z score/); assert.equal(renderFigure(p, f).items.filter((i) => i.group === 'trees').length, 0);
  // Correlations: one order for both sides, also in the half table
  const c = quickHeatmap(p, p.sheets[0], 'correlation', []); c.heatmap = { ...c.heatmap!, cluster: 'both' };
  const u = heatTable(p, c.heatmap); assert.deepEqual(u.rows, u.columns); assert.ok(u.rowTree && u.columnTree); u.cells.forEach((r, i) => assert.equal(r[i], 1));
  const half = heatTable(p, { ...c.heatmap, half: true }); assert.deepEqual([half.rows.length, half.columns.length], [4, 4]); assert.equal(half.cells[0][1], null); assert.equal(half.cells[2][1], u.cells[3][1]); add(p, c);
});

test('rows that cannot be compared are named instead of being clustered', () => {
  const p = project('Gene,a,b,c\ng1,1,2,3\ng2,2,2,2\ng3,4,1,2\n'), f = quickHeatmap(p, p.sheets[0], 'values', []);
  f.heatmap = { ...f.heatmap!, cluster: 'rows', distance: 'correlation' };
  const s = add(p, f); assert.ok(s.warnings.some((w) => /“g2”/.test(w.en) && /“g2”/.test(w.zh))); assert.equal(heatTable(p, f.heatmap).rows[0], 'g1');
});
