// Regression tests for issues found in the first round of user testing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fitModel } from '../core/fit.ts';
import { makeScale } from '../core/scale.ts';
import { renderFigure, literal } from '../core/render.ts';
import { sceneToSvg } from '../core/svg.ts';
import { figure, series } from '../core/examples.ts';
import { sheetFromColumns } from '../core/table.ts';
import { emptyProject, fitSchema } from '../core/model.ts';
import { quickFigure } from '../core/ops.ts';
import { parseMarkup } from '../core/text.ts';

test('weighted linear fit matches the closed-form weighted least squares solution', () => {
  const x = [1, 2, 3, 4, 5, 6];
  const y = [2.1, 3.9, 6.2, 7.8, 10.3, 11.7];
  const s = [0.1, 0.2, 0.1, 0.4, 0.2, 0.5];
  const w = s.map((v) => 1 / (v * v));
  const W = w.reduce((a, b) => a + b, 0);
  const Sx = w.reduce((a, wi, i) => a + wi * x[i], 0);
  const Sy = w.reduce((a, wi, i) => a + wi * y[i], 0);
  const Sxx = w.reduce((a, wi, i) => a + wi * x[i] * x[i], 0);
  const Sxy = w.reduce((a, wi, i) => a + wi * x[i] * y[i], 0);
  const D = W * Sxx - Sx * Sx;
  const b = (W * Sxy - Sx * Sy) / D;
  const a = (Sxx * Sy - Sx * Sxy) / D;
  const r = fitModel('linear', x, y, 2, s);
  assert.ok(r.weighted);
  assert.ok(Math.abs(r.params[0] - a) < 1e-10 && Math.abs(r.params[1] - b) < 1e-10, `${r.params} vs ${a},${b}`);
  const chi2 = w.reduce((acc, wi, i) => acc + wi * (y[i] - a - b * x[i]) ** 2, 0) / 4;
  assert.ok(Math.abs(r.chi2red - chi2) < 1e-9);
  // Unweighted differs
  assert.ok(Math.abs(fitModel('linear', x, y).params[1] - b) > 1e-4);
});

test('weighted fits skip points without an error value', () => {
  const r = fitModel('linear', [1, 2, 3, 4, 5], [1, 2, 3, 4, 50], 2, [0.1, 0.1, 0.1, 0.1, null]);
  assert.equal(r.n, 4);
  assert.ok(Math.abs(r.params[1] - 1) < 1e-9);
});

test('Gaussian fit reports FWHM and area; exponential reports the time constant', () => {
  const x = Array.from({ length: 101 }, (_, i) => 40 + i * 0.1);
  const g = fitModel('gaussian', x, x.map((t) => 80 + 1200 * Math.exp(-((t - 44.5) ** 2) / (2 * 0.25 ** 2))));
  const fwhm = g.derived.find((d) => d.name === 'FWHM')!;
  assert.ok(Math.abs(fwhm.value - 2.354820045 * 0.25) < 1e-6);
  const area = g.derived.find((d) => d.name === 'Area')!;
  assert.ok(Math.abs(area.value - 1200 * 0.25 * Math.sqrt(2 * Math.PI)) < 1e-4);
  const e = fitModel('exponential', [0, 1, 2, 3, 4, 5], [0, 1, 2, 3, 4, 5].map((t) => 5 * Math.exp(-t / 2)));
  assert.ok(Math.abs(e.derived[0].value - 2) < 1e-8);
});

test('Gaussian equation never shows a double minus', () => {
  const x = Array.from({ length: 50 }, (_, i) => -60 + i);
  const r = fitModel('gaussian', x, x.map((t) => Math.exp(-((t + 37.86) ** 2) / 50)));
  assert.ok(!/− −|- -|−−/.test(r.equation), r.equation);
  assert.match(r.equation, /\(x \+ 37\.86\)/);
});

test('fixed tick step: ticks every 20 and limits on a tick', () => {
  const s = makeScale({ dataMin: 3, dataMax: 128, min: 0, max: null, log: false, pad: false, includeZero: true, target: 5, step: 20 });
  assert.deepEqual(s.ticks.map((t) => t.v), [0, 20, 40, 60, 80, 100, 120, 140]);
  assert.equal(s.max, 140);
});

function bars() {
  const p = emptyProject();
  const s = sheetFromColumns('d', [
    { name: 'Alloy', values: ['A', 'B', 'C', 'D'] },
    { name: 'K_IC 25 °C', values: [120, 95, 60, 30] },
    { name: 'SD', values: [5, 4, 3, 2] },
    { name: 'K_IC 300 °C', values: [110, 85, 50, 20] },
  ]);
  p.sheets.push(s);
  return { p, s };
}

test('automatic legend goes to the corner with the least data', () => {
  const { p, s } = bars();
  const [a, k25, sd, k300] = s.columns.map((c) => c.id);
  p.figures.push(figure({ name: 'f', series: [series({ kind: 'bar', sheetId: s.id, x: a, y: k25, yErr: sd }), series({ kind: 'bar', sheetId: s.id, x: a, y: k300 })] }));
  const sc = renderFigure(p, p.figures[0]);
  const leg = sc.regions.find((r) => r.kind === 'legend')!;
  const plot = sc.regions.find((r) => r.kind === 'plot')!;
  // Bars are tall on the left and short on the right: legend must be on the right
  assert.ok(leg.x > plot.x + plot.w / 2, `legend at ${leg.x}`);
});

test('column names are literal: an underscore is not a subscript', () => {
  assert.equal(literal('K_IC 25'), 'K\\_IC 25');
  assert.equal(literal('x_{1}'), 'x_{1}');
  assert.deepEqual(parseMarkup(literal('K_IC')), [{ text: 'K_IC', shift: 0 }]);
  const { p, s } = bars();
  p.figures.push(figure({ name: 'f', series: [series({ kind: 'bar', sheetId: s.id, x: s.columns[0].id, y: s.columns[1].id })] }));
  const sc = renderFigure(p, p.figures[0]);
  const texts = sc.items.filter((i) => i.t === 'text').map((i) => (i as any).runs.map((r: any) => r.text).join(''));
  assert.ok(texts.some((t) => t.includes('K_IC 25')), texts.join(' | '));
});

test('mirrored ticks appear on the top and right axes', () => {
  const { p, s } = bars();
  const base = figure({ name: 'f', frame: 'box', series: [series({ kind: 'scatter', sheetId: s.id, y: s.columns[1].id })] });
  p.figures.push(base, { ...base, id: 'f2', mirrorTicks: true });
  const n0 = renderFigure(p, p.figures[0]).items.length;
  const n1 = renderFigure(p, p.figures[1]).items.length;
  assert.ok(n1 > n0 + 4);
});

test('fit range limits the points used and the drawn curve', () => {
  const p = emptyProject();
  const x = Array.from({ length: 20 }, (_, i) => i);
  const s = sheetFromColumns('d', [{ name: 'x', values: x }, { name: 'y', values: x.map((t) => (t < 10 ? 2 * t : 100)) }]);
  p.sheets.push(s);
  p.figures.push(figure({ name: 'f', series: [series({ kind: 'scatter', sheetId: s.id, x: s.columns[0].id, y: s.columns[1].id, fit: fitSchema.parse({ model: 'linear', xmax: 9 }) })] }));
  const sc = renderFigure(p, p.figures[0]);
  assert.equal(sc.fits[0].result.n, 10);
  assert.ok(Math.abs(sc.fits[0].result.params[1] - 2) < 1e-10);
});

test('power fit tells the user when x ≤ 0 points were left out', () => {
  const p = emptyProject();
  const s = sheetFromColumns('d', [{ name: 't', values: [0, 1, 2, 3, 4] }, { name: 'v', values: [5, 3, 2, 1.1, 0.7] }]);
  p.sheets.push(s);
  p.figures.push(figure({ name: 'f', series: [series({ kind: 'scatter', sheetId: s.id, x: s.columns[0].id, y: s.columns[1].id, fit: fitSchema.parse({ model: 'power' }) })] }));
  const sc = renderFigure(p, p.figures[0]);
  assert.ok(sc.warnings.some((w) => /used 4 of 5 points \(x ≤ 0\)/.test(w.en)), JSON.stringify(sc.warnings));
});

test('Chinese error-column names become error bars in a quick plot', () => {
  const p = emptyProject();
  const s = sheetFromColumns('d', [{ name: '时间', values: [0, 1, 2] }, { name: '电压', values: [5, 3, 1.8] }, { name: '误差', values: [0.05, 0.04, 0.04] }]);
  p.sheets.push(s);
  const f = quickFigure(p, s, 'scatter', []);
  assert.equal(f.series.length, 1);
  assert.equal(f.series[0].yErr, s.columns[2].id);
});

test('over-long axis titles shrink to stay on the page', () => {
  const p = emptyProject();
  const s = sheetFromColumns('d', [{ name: 'x', values: [1, 2, 3] }, { name: 'y', values: [1, 2, 3] }]);
  p.sheets.push(s);
  const long = 'A very long axis title that describes the quantity in far too much detail for a single column figure (units)';
  p.figures.push(figure({ name: 'f', x: { label: long, scale: 'linear', min: null, max: null, grid: false, minorTicks: true, step: null }, y: { label: long, scale: 'linear', min: null, max: null, grid: false, minorTicks: true, step: null }, series: [series({ kind: 'scatter', sheetId: s.id, x: s.columns[0].id, y: s.columns[1].id })] }));
  const sc = renderFigure(p, p.figures[0]);
  for (const it of sc.items) {
    if (it.t !== 'text') continue;
    const w = it.runs.reduce((a, r) => Math.max(a, r.dx), 0);
    if (it.rot === 0) assert.ok(it.x + it.runs[0].dx >= -0.5 && it.x + w <= sc.width + 0.5, 'x title fits');
  }
  assert.ok(sc.warnings.some((w) => /too long/.test(w.en)));
});

test('Gaussian area uncertainty uses the full covariance', async () => {
  const { fitModel } = await import('../core/fit.ts');
  let seed = 7;
  const rnd = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296) - 0.5;
  const x = Array.from({ length: 81 }, (_, i) => 5 + i * 0.1);
  const y = x.map((t) => 2 + 10 * Math.exp(-((t - 9.3) ** 2) / (2 * 1.2 ** 2)) + rnd() * 0.6);
  const r = fitModel('gaussian', x, y);
  const [, A, , w] = r.params;
  const k = Math.sqrt(2 * Math.PI);
  const g = [0, Math.abs(w) * k, 0, A * k];
  let v = 0;
  for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) v += g[i] * r.cov[i][j] * g[j];
  const area = r.derived.find((d) => d.name === 'Area')!;
  assert.ok(Math.abs(area.stderr - Math.sqrt(v)) < 1e-12);
  // With correlated A and w, the result differs from the naive quadrature sum
  const naive = Math.abs(area.value) * Math.hypot(r.stderr[1] / A, r.stderr[3] / w);
  assert.ok(Math.abs(area.stderr - naive) / naive > 0.01);
});

test('quick plot pairs "X SD" columns by name and cycles marker shapes', () => {
  const p = emptyProject();
  const s = sheetFromColumns('d', [
    { name: 'Day', values: [0, 2, 4] },
    { name: 'Control', unit: 'cm', values: [1, 2, 3] },
    { name: 'Nitrogen', unit: 'cm', values: [1, 3, 5] },
    { name: 'Control SD', values: [0.1, 0.1, 0.2] },
    { name: 'Nitrogen SD', values: [0.2, 0.2, 0.3] },
  ]);
  p.sheets.push(s);
  const f = quickFigure(p, s, 'scatter', []);
  assert.equal(f.series.length, 2);
  assert.equal(f.series[0].yErr, s.columns[3].id);
  assert.equal(f.series[1].yErr, s.columns[4].id);
  assert.notEqual(f.series[0].marker, f.series[1].marker);
  p.figures.push(f);
  const sc = renderFigure(p, f);
  const texts = sc.items.filter((i) => i.t === 'text').map((i) => (i as any).runs.map((r: any) => r.text).join(''));
  assert.ok(texts.includes('Value (cm)'), texts.join(' | '));
});

test('integer data gets integer ticks and lines end at the data', () => {
  const s = makeScale({ dataMin: 0, dataMax: 14, min: null, max: null, log: false, pad: false, includeZero: false, target: 6, integer: true });
  assert.equal(s.min, 0);
  assert.equal(s.max, 14);
  assert.ok(s.ticks.every((t) => Number.isInteger(t.v)), s.ticks.map((t) => t.label).join(' '));
  const step = makeScale({ dataMin: 0, dataMax: 14, min: null, max: null, log: false, pad: true, includeZero: false, target: 6, step: 2, integer: true });
  assert.ok(step.min > -1 && step.max < 15, `${step.min}..${step.max}`);
});

test('slide preset scales type and line weights', async () => {
  const { applyPreset, SIZE_PRESETS } = await import('../core/model.ts');
  const f = figure({ name: 'f', series: [] });
  const g = applyPreset({ ...f, series: [series({ kind: 'scatter', sheetId: 's1', y: 'c1' })] }, SIZE_PRESETS.find((x) => x.id === 'slide')!);
  assert.equal(g.fontSize, 18);
  assert.equal(g.series[0].lineWidth, 2.5);
  assert.equal(g.series[0].markerSize, 8);
});

test('SVG has named layers, a unique clip id and anchored text', () => {
  const { p, s } = bars();
  p.figures.push(figure({ name: 'f', series: [series({ kind: 'bar', sheetId: s.id, x: s.columns[0].id, y: s.columns[1].id })] }));
  const svg = sceneToSvg(renderFigure(p, p.figures[0]), { id: 'fig1' });
  assert.match(svg, /<g id="axes-fig1">/);
  assert.match(svg, /<g id="series-K-IC-25-C-fig1">/);
  assert.match(svg, /clip-path="url\(#plot-fig1\)"/);
  assert.match(svg, /text-anchor="middle"/);
});
