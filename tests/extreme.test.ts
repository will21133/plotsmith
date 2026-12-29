// Extreme data: nothing may hang, crash or draw shapes at impossible places.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emptyProject, type Series } from '../core/model.ts';
import { quickFigure } from '../core/ops.ts';
import { renderFigure } from '../core/render.ts';
import { sceneToSvg } from '../core/svg.ts';
import { sheetFromColumns } from '../core/table.ts';
import { fitModel } from '../core/fit.ts';
import { linearTicks, makeScale } from '../core/scale.ts';
import { histogram } from '../core/stats.ts';

function draw(kind: Series['kind'], x: (number | string)[], y: number[], log = '') {
  const p = emptyProject('p');
  const s = sheetFromColumns('s', [{ name: 'x', values: x }, { name: 'y', values: y }]);
  p.sheets.push(s);
  const f = quickFigure(p, s, kind, []);
  if (log.includes('x')) f.x.scale = 'log';
  if (log.includes('y')) f.y.scale = 'log';
  p.figures.push(f);
  const scene = renderFigure(p, f);
  const svg = sceneToSvg(scene);
  assert.doesNotMatch(svg, /NaN|Infinity|undefined/, `${kind} ${log}`);
  return { scene, svg, rects: scene.items.filter((i) => i.t === 'path' && i.fill && i.group?.startsWith('series')) };
}

test('log axes with zero and negative values', () => {
  for (const kind of ['bar', 'box', 'histogram', 'scatter', 'linesymbol'] as const)
    for (const log of ['x', 'y', 'xy']) {
      draw(kind, [-1, 0, 1, 10], [-5, 0, 3, 40], log);
      draw(kind, [0, 0, 0], [0, 0, 0], log);
      draw(kind, [-1, -2], [-3, -4], log);
    }
});

test('bars at x ≤ 0 are skipped on a log axis, the others stay', () => {
  const r = draw('bar', [0, 1, 2, 3], [5, 6, 7, 8], 'x');
  assert.equal(r.rects.length, 3);
  assert.ok(r.scene.warnings.some((w) => /x ≤ 0/.test(w.en)));
});

test('a box plot cut off by a log axis keeps its true median and says so', () => {
  const y = [-2, 1, 5, 10, 20, 50, 100];
  const r = draw('box', y.map(() => 'a'), y, 'y');
  assert.ok(r.scene.warnings.some((w) => /cut off/.test(w.en) && /截断/.test(w.zh)));
  assert.equal(r.scene.warnings.filter((w) => /not shown/.test(w.en)).length, 0);
  assert.ok(r.rects.length > 0);
});

test('a histogram on a log axis leaves out values ≤ 0 and counts them', () => {
  const y = [-1, 0, ...Array.from({ length: 60 }, (_, i) => 1 + i)];
  const r = draw('histogram', y, y, 'x');
  assert.ok(r.scene.warnings.some((w) => /^2 values ≤ 0/.test(w.en)));
  assert.ok(r.rects.length > 1);
});

test('huge, tiny and nearly equal numbers do not hang', () => {
  for (const y of [[1e300, 2e300, 3e300], [1e-300, 2e-300, 3e-300], [1e308, 1.7e308], [5e-324, 1], [1e16, 1e16 + 2, 1e16 + 4], [1e17, 1e17, 1e17]])
    for (const kind of ['histogram', 'scatter', 'bar', 'box'] as const) for (const log of ['', 'x', 'y', 'xy']) draw(kind, y.map((_, i) => i + 1), y, log);
  assert.ok(linearTicks(1e17, 1e17 + 64, 5).ticks.length <= 200);
  for (const log of [true, false]) assert.ok(Number.isFinite(makeScale({ dataMin: 1e307, dataMax: 1.7e308, min: null, max: null, log, pad: true, includeZero: false, target: 5 }).norm(1e308)));
  assert.deepEqual(histogram([1e300, 1e300]).counts, [2]);
});

test('as many rows as a sheet may have', () => {
  const x = Array.from({ length: 199_000 }, (_, i) => i / 1000);
  const y = x.map((v) => 3 * Math.exp(-((v - 90) ** 2) / 800));
  for (const kind of ['scatter', 'line'] as const) draw(kind, x, y);
  const r = fitModel('gaussian', x, y);
  assert.ok(Math.abs(r.params[2] - 90) < 1e-6);
});

test('exponential with offset: many points, same answer, no long wait', () => {
  let s = 7;
  const rnd = () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648;
  const x = Array.from({ length: 20_000 }, () => rnd() * 10);
  const y = x.map((v) => 1 + 3 * Math.exp(-0.5 * v) + (rnd() - 0.5) * 0.1);
  const t = Date.now();
  const r = fitModel('exp_offset', x, y);
  assert.ok(Date.now() - t < 6000, 'took too long');
  [1, 3, -0.5].forEach((v, i) => assert.ok(Math.abs(r.params[i] - v) < 5 * r.stderr[i], `${r.names[i]} = ${r.params[i]}`));
  // At the minimum the residuals are orthogonal to the derivatives
  const e = x.map((v, i) => y[i] - r.params[0] - r.params[1] * Math.exp(r.params[2] * v));
  assert.ok(Math.abs(e.reduce((a, b) => a + b, 0)) < 1e-4);
});
