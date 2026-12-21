// Regressions for issues found in the third round of user testing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeScale } from '../core/scale.ts';
import { renderFigure, wrapLabel } from '../core/render.ts';
import { figure, series } from '../core/examples.ts';
import { sheetFromColumns } from '../core/table.ts';
import { applyPreset, emptyProject, fitSchema, SIZE_PRESETS } from '../core/model.ts';
import { quickFigure, withStyle } from '../core/ops.ts';
import { fitModel } from '../core/fit.ts';
import { parseMarkup } from '../core/text.ts';

const preset = (id: string) => SIZE_PRESETS.find((p) => p.id === id)!;

test('presets set absolute sizes, so any order gives the same figure', () => {
  const f0 = figure({ name: 'f', series: [series({ kind: 'scatter', sheetId: 's', x: 'a', y: 'b' })] });
  let f = applyPreset(f0, preset('poster'));
  f = { ...f, width: 380 }; // a custom width in between used to break the lookup
  f = applyPreset(f, preset('slide'));
  f = applyPreset(f, preset('single'));
  assert.equal(f.series[0].lineWidth, preset('single').lineWidth);
  assert.equal(f.series[0].markerSize, preset('single').markerSize);
  assert.deepEqual(applyPreset(applyPreset(f, preset('double')), preset('double')), applyPreset(f, preset('double')));
});

test('withStyle keeps the legend unless asked, and is idempotent', () => {
  const a = figure({ name: 'a', legend: 'top-left', fontSize: 12, series: [series({ kind: 'scatter', sheetId: 's', x: 'a', y: 'b', lineWidth: 2, markerSize: 6 })] });
  const b = figure({ name: 'b', legend: 'bottom-right', series: [series({ kind: 'scatter', sheetId: 's', x: 'a', y: 'c' })] });
  const c = withStyle(b, a);
  assert.equal(c.legend, 'bottom-right');
  assert.equal(c.fontSize, 12);
  assert.equal(c.series[0].markerSize, 6);
  assert.deepEqual(withStyle(c, a), c);
  assert.equal(withStyle(b, a, ['legend']).legend, 'top-left');
});

test('log axes over one to three decades end at a minor tick, not a whole decade', () => {
  const s = makeScale({ dataMin: 2, dataMax: 300, min: null, max: null, log: true, pad: false, includeZero: false, target: 5 });
  assert.equal(s.min, 2);
  assert.equal(s.max, 300);
  const nearDecade = makeScale({ dataMin: 0.0177, dataMax: 9, min: null, max: null, log: true, pad: false, includeZero: false, target: 5 });
  assert.equal(nearDecade.min, 0.01);
  assert.equal(nearDecade.max, 10);
  const wide = makeScale({ dataMin: 2, dataMax: 3e5, min: null, max: null, log: true, pad: false, includeZero: false, target: 5 });
  assert.equal(wide.min, 1);
  assert.equal(wide.max, 1e6);
});

test('power fit equation with errors is valid markup and dropped points are reported', () => {
  const r = fitModel('power', [0, 1, 2, 3, 4, 5], [0, 2, 8.1, 17.9, 32.2, 50]);
  assert.ok(r.warnings.some((w) => /1 point with x ≤ 0/.test(w.en)));
  // Balanced braces: every ^{ is closed
  const eq = r.equationWithErrors;
  assert.equal((eq.match(/\{/g) ?? []).length, (eq.match(/\}/g) ?? []).length);
  assert.doesNotThrow(() => parseMarkup(eq));
});

test('long legend labels wrap at commas instead of shrinking the text', () => {
  const w = (s: string) => s.length * 4;
  assert.deepEqual(wrapLabel('short', 100, w), ['short']);
  const lines = wrapLabel('y = (2.03 ± 0.05)x + (0.10 ± 0.20), R^{2} = 0.9987', 120, w);
  assert.equal(lines.length, 2);
  assert.equal(lines[1], 'R^{2} = 0.9987');
  // Commas inside braces or brackets are not break points
  assert.deepEqual(wrapLabel('f(a, b), c', 20, w), ['f(a, b)', 'c']);
});

test('fit legends with uncertainties stay readable and inside the plot', () => {
  const p = emptyProject();
  const x = [0, 1, 2, 3, 4, 5, 6, 7];
  const s = sheetFromColumns('d', [{ name: 'x', values: x }, { name: 'y', values: x.map((v) => 1.1 + 2.03 * v + (v % 2 ? 0.1 : -0.1)) }]);
  p.sheets.push(s);
  const fit = fitSchema.parse({ model: 'linear', showEquation: true, showErrors: true });
  p.figures.push(figure({ name: 'f', series: [series({ kind: 'scatter', sheetId: s.id, x: s.columns[0].id, y: s.columns[1].id, fit })] }));
  const sc = renderFigure(p, p.figures[0]);
  const texts = sc.items.filter((it: any) => it.t === 'text' && it.group === 'legend') as any[];
  assert.ok(texts.length >= 2);
  for (const t of texts) for (const r of t.runs) assert.ok(r.size >= 8 * 0.9 * 0.8 * 0.6 - 1e-9 && (r.dy || 0) !== 0 || r.size >= 8 * 0.9 * 0.8 - 1e-9, `legend text ${r.size} pt`);
  // The plot keeps most of the page height
  assert.ok(sc.clip.h > sc.height * 0.6, `plot height ${sc.clip.h} of ${sc.height}`);
});

test('bars and histograms keep a gap to the frame', () => {
  const p = emptyProject();
  const s = sheetFromColumns('d', [{ name: 'x', values: [1, 2, 3, 4] }, { name: 'y', values: [3, 5, 2, 4] }]);
  p.sheets.push(s);
  p.figures.push(figure({ name: 'f', series: [series({ kind: 'bar', sheetId: s.id, x: s.columns[0].id, y: s.columns[1].id })] }));
  const sc = renderFigure(p, p.figures[0]);
  const bars = sc.items.filter((it: any) => it.t === 'path' && it.group?.startsWith('series') && it.fill) as any[];
  const xs = bars.flatMap((b) => b.d.filter((c: any) => c[0] !== 'Z').map((c: any) => c[1]));
  assert.ok(Math.min(...xs) > sc.clip.x + 1, 'left gap');
  assert.ok(Math.max(...xs) < sc.clip.x + sc.clip.w - 1, 'right gap');
});

test('warnings for hidden error bars and a legend over data', () => {
  const p = emptyProject();
  const x = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
  const s = sheetFromColumns('d', [{ name: 'x', values: x }, { name: 'y', values: x.map((v) => 10 - v) }, { name: 'e', values: x.map(() => 0.01) }]);
  p.sheets.push(s);
  p.figures.push(figure({ name: 'f', legend: 'top-left', series: [series({ kind: 'scatter', sheetId: s.id, x: s.columns[0].id, y: s.columns[1].id, yErr: s.columns[2].id, label: 'data', markerSize: 6 })] }));
  const w = renderFigure(p, p.figures[0]).warnings.map((x) => x.en).join(' | ');
  assert.match(w, /smaller than its markers/);
  assert.match(w, /legend covers some data/);
});

test('a bar quick plot with nothing selected uses the text column for categories', () => {
  const p = emptyProject();
  const s = sheetFromColumns('d', [{ name: 'n', values: [10, 20, 30] }, { name: 'Group', values: ['a', 'b', 'c'] }, { name: 'v', values: [3, 5, 2] }]);
  p.sheets.push(s);
  const f = quickFigure(p, s, 'bar', []);
  assert.equal(f.series[0].x, s.columns[1].id);
});
