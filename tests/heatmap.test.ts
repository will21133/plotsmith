import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emptyProject, parseProject, type Figure } from '../core/model.ts';
import { figureSpec, quickFigure, quickHeatmap, removeColumn, removeSheet } from '../core/ops.ts';
import { correlate, heatTable, rampColor } from '../core/heatmap.ts';
import { renderFigure } from '../core/render.ts';
import { sceneToSvg } from '../core/svg.ts';
import { parseTable, sheetFromTable } from '../core/table.ts';
import { exportFigure } from '../app/export.ts';

const project = (text: string) => { const p = emptyProject('p'); p.sheets.push(sheetFromTable('s', parseTable(text))); return p; };
const add = (p: ReturnType<typeof project>, f: Figure) => { p.figures.push(f); parseProject(JSON.parse(JSON.stringify(p))); return renderFigure(p, f); };
// scipy.stats.pearsonr / spearmanr of the first five rows of these columns
const X = 'Site,A,B,C\nN1,1.2,3.4,9\nN2,2.1,2.9,7\nN3,3.3,4.8,7\nN4,4.7,4.1,3\nN5,5.0,6.2,1\n';

test('correlations agree with SciPy; missing cells leave out the pair', () => {
  const p = project(X), [, a, b, c] = p.sheets[0].columns;
  const near = (x: number, y: number) => assert.ok(Math.abs(x - y) < 1e-9, `${x} ${y}`);
  const REF = {"ab": [0.7717094261228585, 0.12635854498080867], "ac": [-0.9454800187994068, 0.01515596252632644], "sac": [-0.9746794344808964, 0.0048182304681985335]};
  near(correlate(a, b, 'pearson').r, REF.ab[0]); near(correlate(a, b, 'pearson').p, REF.ab[1]);
  near(correlate(a, c, 'pearson').r, REF.ac[0]); near(correlate(a, c, 'pearson').p, REF.ac[1]);
  near(correlate(a, c, 'spearman').r, REF.sac[0]); near(correlate(a, c, 'spearman').p, REF.sac[1]);
  a.values[2] = null;
  assert.equal(correlate(a, b, 'pearson').n, 4);
  const s = add(p, quickHeatmap(p, p.sheets[0], 'correlation', []));
  assert.match(s.warnings[0].en, /4 to 5 rows/);
});

test('values: names of rows and columns, numbers, colours; every export format', () => {
  const p = project(X), f = quickHeatmap(p, p.sheets[0], 'values', []), s = add(p, f), svg = sceneToSvg(s);
  for (const x of ['N1', 'N5', '>A<', '>C<', '4.8']) assert.ok(svg.includes(x), x);
  assert.ok(svg.includes(rampColor('viridis', 1)) && svg.includes(rampColor('viridis', 0)));
  for (const k of ['pdf', 'svg', 'png'] as const) assert.ok(exportFigure(p, f.id, k, { dpi: 100 }).data.length > 1000);
  assert.deepEqual((figureSpec(p, f.id) as any).heatmap.columns, ['A', 'B', 'C']);
});

test('both signs: blue and red meet at 0', () => {
  const p = project('a,b\n-1,2\n0,4\n'), s = add(p, quickHeatmap(p, p.sheets[0], 'values', []));
  const fills = s.items.filter((i) => i.group === 'cells').map((i: any) => i.fill);
  assert.equal(fills[2], rampColor('redblue', 0.5));
  assert.equal(fills[3], rampColor('redblue', 1));
});

test('half a correlation table; stars; nothing leaves the page', () => {
  const head = Array.from({ length: 14 }, (_, i) => `a rather long column name ${i}`).join(',');
  const rows = Array.from({ length: 30 }, (_, r) => Array.from({ length: 14 }, (_, c) => (Math.sin(r * (c + 1.3)) * 5 + r * (c % 3) * 0.3).toFixed(2)).join(',')).join('\n');
  const p = project(`${head}\n${rows}`), f = quickHeatmap(p, p.sheets[0], 'correlation', []);
  Object.assign(f.heatmap!, { half: true, stars: true });
  const t = heatTable(p, f.heatmap!);
  assert.equal(t.rows.length, 13); assert.equal(t.cells.flat().filter((v) => v !== null).length, 91);
  for (const [w, h] of [[85, 65], [40, 40], [180, 160]]) {
    const s = renderFigure(p, { ...f, width: w, height: h });
    for (const i of s.items) if (i.t === 'text') {
      const a = (i.rot * Math.PI) / 180, from = i.anchor === 'start' ? 0 : i.anchor === 'end' ? -i.width : -i.width / 2;
      for (const d of [from, from + i.width]) { const x: number = i.x + Math.cos(a) * d, y: number = i.y + Math.sin(a) * d; assert.ok(x > -1 && x < s.width + 1 && y > -1 && y < s.height + 1, `${w}×${h} ${i.runs.map((r) => r.text).join('')} at ${x.toFixed(0)},${y.toFixed(0)}`); }
    }
  }
});

test('deleting a column or the sheet keeps the project valid', () => {
  const p = project(X), f = quickHeatmap(p, p.sheets[0], 'values', []); p.figures.push(f);
  const q = removeColumn(removeColumn(p, p.sheets[0].id, f.heatmap!.rowNames!), p.sheets[0].id, f.heatmap!.columns[0]);
  parseProject(JSON.parse(JSON.stringify(q)));
  assert.equal(q.figures[0].heatmap!.columns.length, 2); assert.equal(q.figures[0].heatmap!.rowNames, null);
  assert.equal(removeSheet(p, p.sheets[0].id).figures.length, 0);
  assert.match(renderFigure({ ...p, figures: [] }, { ...f, heatmap: { ...f.heatmap!, columns: [] } }).warnings[0].en, /No numbers/);
});

const LONG = 'Dose,Strain,Weight\n' + ['0', '5', '10'].flatMap((d, i) => ['wild', 'mutant'].flatMap((g, j) => [0, 1, 2, 3, 4].map((k) => `${d} mg,${g},${(10 + i * (j ? 0.4 : 2.5) + Math.sin(k * 7 + i + 3 * j)).toFixed(2)}`))).join('\n');
test('two factors: bars side by side with a legend; brackets join bars of one place', () => {
  const p = project(LONG), f = quickFigure(p, p.sheets[0], 'means', []);
  assert.equal(p.sheets[0].columns.find((c) => c.id === f.series[0].split)?.name, 'Strain');
  f.compare = { test: 'twoway', show: 'stars', which: 'significant' };
  const s = add(p, f), svg = sceneToSvg(s);
  assert.equal(s.groups.length, 6); assert.equal(s.groups[1].name, '0 mg, mutant');
  assert.deepEqual(s.factors, ['Dose', 'Strain']);
  assert.equal(s.comparison!.pairs.length, 3); assert.ok(s.comparison!.table!.length === 4);
  assert.ok(svg.includes('wild') && svg.includes('mutant'));
  const bars = s.regions.filter((r) => r.kind === 'series').sort((a, b) => a.x - b.x);
  bars.slice(1).forEach((b, i) => assert.ok(b.x >= bars[i].x + bars[i].w - 0.01, 'bars do not overlap'));
  assert.ok(s.items.some((i) => i.group === 'test'));
  const box = renderFigure(p, { ...f, series: f.series.map((x) => ({ ...x, kind: 'box' as const })) });
  assert.equal(box.regions.filter((r) => r.kind === 'series').length, 6);
});

test('two columns over the same groups stand side by side instead of on top of each other', () => {
  const p = project('Group,Before,After\nA,1,2\nA,1.5,2.6\nA,1.2,2.4\nB,2,2.2\nB,2.4,2.1\nB,2.2,2.9\n'), f = quickFigure(p, p.sheets[0], 'means', []);
  const [g, a, b] = p.sheets[0].columns;
  f.series = [f.series[0], { ...f.series[0], id: 'ser_2', y: b.id }];
  assert.equal(f.series[0].x, g.id); assert.equal(f.series[0].y, a.id);
  f.compare = { test: 'paired', show: 'p', which: 'all' };
  const s = add(p, f);
  assert.deepEqual(s.groups.map((q) => q.name), ['A, Before', 'B, Before', 'A, After', 'B, After']);
  assert.equal(s.comparison!.pairs.length, 2); assert.equal(s.comparison!.pairs[0].n, 3);
});
