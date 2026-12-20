import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectDelimiter, parseTable, sheetFromColumns, sheetToDelimited, splitDelimited, splitUnit } from '../core/table.ts';
import { formatTick, linearTicks, logTicks, makeScale, niceStep } from '../core/scale.ts';
import { histogram, boxStats, summarize, quantile } from '../core/stats.ts';
import { layoutText, parseMarkup, textWidth } from '../core/text.ts';
import { emptyProject, parseProject, projectSchema, figureSchema, UserError } from '../core/model.ts';
import { exampleProject } from '../core/examples.ts';
import { makeSeries, patchFigure, quickFigure, removeColumn, removeSheet } from '../core/ops.ts';

// ---------- Tables ----------

test('CSV with quotes, embedded commas, CRLF and BOM', () => {
  const rows = splitDelimited('﻿a,b\r\n"x, y","he said ""hi"""\r\n1,2\r\n', ',');
  assert.deepEqual(rows, [['a', 'b'], ['x, y', 'he said "hi"'], ['1', '2']]);
});

test('delimiter detection: tab, comma, semicolon, whitespace', () => {
  assert.equal(detectDelimiter('a\tb\n1\t2\n'), '\t');
  assert.equal(detectDelimiter('a,b,c\n1,2,3\n'), ',');
  assert.equal(detectDelimiter('a;b\n1,5;2,5\n'), ';');
  assert.equal(detectDelimiter('1.0  2.0\n3.0  4.0\n'), ' ');
});

test('parseTable finds header, units and numbers', () => {
  const t = parseTable('Time (s),Temp [°C],Group\n0,20.5,A\n1,21,B\n2,,A\n');
  assert.equal(t.hasHeader, true);
  assert.deepEqual(t.columns.map((c) => [c.name, c.unit]), [['Time', 's'], ['Temp', '°C'], ['Group', '']]);
  assert.deepEqual(t.columns[1].values, [20.5, 21, null]);
  assert.deepEqual(t.columns[2].values, ['A', 'B', 'A']);
});

test('a second row of units is read as units, not data', () => {
  const t = parseTable('Rate\tStress\n(s^-1)\tMPa\n0.001\t120\n0.01\t150\n');
  assert.deepEqual(t.columns.map((c) => [c.name, c.unit]), [['Rate', 's^-1'], ['Stress', 'MPa']]);
  assert.deepEqual(t.columns[1].values, [120, 150]);
  assert.equal(t.rows, 2);
});

test('parseTable without header names columns A, B, …', () => {
  const t = parseTable('1\t2\n3\t4\n');
  assert.equal(t.hasHeader, false);
  assert.deepEqual(t.columns.map((c) => c.name), ['A', 'B']);
  assert.deepEqual(t.columns[0].values, [1, 3]);
});

test('European CSV with semicolons uses decimal commas', () => {
  const t = parseTable('x;y\n1,5;2,25\n3;4\n');
  assert.deepEqual(t.columns[0].values, [1.5, 3]);
  assert.deepEqual(t.columns[1].values, [2.25, 4]);
});

test('scientific notation, NA markers and ragged rows', () => {
  const t = parseTable('a,b\n1e-3,NA\n-2.5E+4\n.5,n/a\n');
  assert.deepEqual(t.columns[0].values, [0.001, -25000, 0.5]);
  assert.deepEqual(t.columns[1].values, [null, null, null]);
});

test('empty input is a user error', () => {
  assert.throws(() => parseTable('  \n '), UserError);
});

test('round trip through CSV keeps names, units and text with commas', () => {
  const s = sheetFromColumns('S', [
    { name: 'x', unit: 'mm', values: [1, 2, null] },
    { name: 'label', values: ['a, b', 'c"d', 'e'] },
  ]);
  const t = parseTable(sheetToDelimited(s));
  assert.deepEqual(t.columns.map((c) => [c.name, c.unit]), [['x', 'mm'], ['label', '']]);
  assert.deepEqual(t.columns[1].values, ['a, b', 'c"d', 'e']);
  assert.deepEqual(t.columns[0].values, [1, 2, null]);
});

test('splitUnit', () => {
  assert.deepEqual(splitUnit('Force (N)'), { name: 'Force', unit: 'N' });
  assert.deepEqual(splitUnit('Plain'), { name: 'Plain', unit: '' });
});

// ---------- Scales ----------

test('nice steps and linear ticks', () => {
  assert.equal(niceStep(10, 5), 2);
  assert.equal(niceStep(1, 4), 0.25);
  const t = linearTicks(0, 1, 5);
  assert.deepEqual(t.ticks.map((x) => x.label), ['0.0', '0.2', '0.4', '0.6', '0.8', '1.0']);
});

test('tick labels avoid floating point noise and use a real minus sign', () => {
  const t = linearTicks(-0.3, 0.3, 6);
  assert.ok(t.ticks.every((x) => !/0000|9999/.test(x.label)), t.ticks.map((x) => x.label).join(' '));
  assert.ok(t.ticks.some((x) => x.label.startsWith('−')));
});

test('large and tiny values use ×10^n', () => {
  assert.equal(formatTick(200000, 100000, 1e6), '2×10^{5}');
  assert.equal(formatTick(1e-5, 1e-5, 1e-4), '10^{−5}');
});

test('log ticks: decades, and 1-2-5 inside one decade', () => {
  const t = logTicks(1, 1000, 5);
  assert.deepEqual(t.ticks.map((x) => x.v), [1, 10, 100, 1000]);
  assert.ok(t.minor.includes(2) && t.minor.includes(500));
  const n = logTicks(2, 8, 5);
  assert.ok(n.ticks.length >= 2);
});

test('auto range snaps outward; bars include zero; fixed limits are kept', () => {
  const s = makeScale({ dataMin: 0.3, dataMax: 9.7, min: null, max: null, log: false, pad: false, includeZero: false, target: 5 });
  assert.ok(s.min <= 0.3 && s.max >= 9.7);
  const b = makeScale({ dataMin: 5, dataMax: 9, min: null, max: null, log: false, pad: false, includeZero: true, target: 5 });
  assert.equal(b.min, 0);
  const f = makeScale({ dataMin: 0, dataMax: 100, min: 10, max: 20, log: false, pad: true, includeZero: false, target: 5 });
  assert.deepEqual([f.min, f.max], [10, 20]);
  const flat = makeScale({ dataMin: 3, dataMax: 3, min: null, max: null, log: false, pad: false, includeZero: false, target: 5 });
  assert.ok(flat.max > flat.min);
  const lg = makeScale({ dataMin: 3, dataMax: 4000, min: null, max: null, log: true, pad: false, includeZero: false, target: 5 });
  assert.deepEqual([lg.min, lg.max], [1, 10000]);
});

// ---------- Statistics ----------

test('summary statistics match known values', () => {
  const s = summarize([2, 4, 4, 4, 5, 5, 7, 9]);
  assert.equal(s.mean, 5);
  assert.ok(Math.abs(s.sd - 2.138089935299395) < 1e-12);
  assert.equal(s.median, 4.5);
  assert.equal(quantile([1, 2, 3, 4], 0.25), 1.75);
});

test('variance stays accurate with a large offset', () => {
  const s = summarize([1e9 + 4, 1e9 + 7, 1e9 + 13, 1e9 + 16]);
  assert.ok(Math.abs(s.sd ** 2 - 30) < 1e-6);
});

test('histogram counts every value once', () => {
  const v = Array.from({ length: 1000 }, (_, i) => Math.sin(i) * 10);
  const h = histogram(v);
  assert.equal(h.counts.reduce((a, b) => a + b, 0), 1000);
  assert.equal(h.edges.length, h.counts.length + 1);
  const fixed = histogram([0, 1, 2, 3, 4, 5], 5);
  assert.deepEqual(fixed.counts, [1, 1, 1, 1, 2]);
});

test('box plot statistics and outliers', () => {
  const b = boxStats([1, 2, 3, 4, 5, 6, 7, 8, 100])!;
  assert.equal(b.median, 5);
  assert.deepEqual(b.outliers, [100]);
  assert.equal(b.hi, 8);
});

// ---------- Text ----------

test('label markup: superscripts and subscripts', () => {
  assert.deepEqual(parseMarkup('m^2'), [{ text: 'm', shift: 0 }, { text: '2', shift: 1 }]);
  assert.deepEqual(parseMarkup('s^{-1}'), [{ text: 's', shift: 0 }, { text: '−1', shift: 1 }]);
  assert.deepEqual(parseMarkup('H_2O'), [{ text: 'H', shift: 0 }, { text: '2', shift: -1 }, { text: 'O', shift: 0 }]);
  assert.deepEqual(parseMarkup('a\\_b'), [{ text: 'a_b', shift: 0 }]);
  assert.deepEqual(parseMarkup('x^'), [{ text: 'x^', shift: 0 }]);
});

test('mixed Chinese and Latin text is split so each part gets its own font', async () => {
  const { splitScripts } = await import('../core/text.ts');
  assert.deepEqual(splitScripts('抗拉强度 (MPa)'), ['抗拉强度 ', '(MPa)']);
  assert.deepEqual(splitScripts('Time 时间 (s)'), ['Time ', '时间 ', '(s)']);
  assert.deepEqual(splitScripts('plain'), ['plain']);
});

test('text width uses font metrics; CJK is one em', () => {
  assert.ok(Math.abs(textWidth('0', 10, 'sans') - 5.56) < 1e-9);
  assert.equal(textWidth('中文', 10, 'sans'), 20);
  assert.ok(layoutText('m^2', 10, 'sans').width < textWidth('m2', 10, 'sans'));
});

// ---------- Model and edits ----------

test('example project validates and covers every figure kind', () => {
  const p = parseProject(exampleProject('zh'));
  const kinds = new Set(p.figures.flatMap((f) => f.series.map((s) => s.kind)));
  for (const k of ['scatter', 'linesymbol', 'bar', 'histogram', 'box']) assert.ok(kinds.has(k as any), k);
});

test('parseProject rejects broken references and bad values', () => {
  const p = exampleProject();
  const bad = structuredClone(p);
  bad.figures[0].series[0].y = 'col_missing';
  assert.throws(() => parseProject(bad), /column that does not exist/);
  const bad2 = structuredClone(p);
  (bad2.figures[0] as any).width = -5;
  assert.throws(() => parseProject(bad2), UserError);
  assert.throws(() => parseProject({ format: 'other' }), UserError);
});

test('quick figure: first column x, error columns become error bars', () => {
  const p = emptyProject();
  const s = sheetFromColumns('d', [
    { name: 'x', values: [1, 2, 3] },
    { name: 'y1', values: [2, 4, 6] },
    { name: 'SD', values: [0.1, 0.2, 0.3] },
    { name: 'y2', values: [1, 1, 1] },
  ]);
  p.sheets.push(s);
  const f = quickFigure(p, s, 'scatter', []);
  assert.equal(f.series.length, 2);
  assert.equal(f.series[0].x, s.columns[0].id);
  assert.equal(f.series[0].yErr, s.columns[2].id);
  assert.equal(f.series[1].yErr, null);
  const h = quickFigure(p, s, 'histogram', [s.columns[1].id]);
  assert.equal(h.series[0].x, null);
});

test('patchFigure merges axis fields and validates', () => {
  const f = figureSchema.parse({ id: 'f1', name: 'F' });
  const g = patchFigure(f, { x: { scale: 'log' }, width: 120 });
  assert.equal(g.x.scale, 'log');
  assert.equal(g.x.minorTicks, true);
  assert.equal(g.width, 120);
  assert.throws(() => patchFigure(f, { fontSize: 1000 }), UserError);
});

test('removing a sheet or column also removes series that use it', () => {
  const p = exampleProject();
  const s0 = p.sheets[0];
  const q = removeSheet(p, s0.id);
  assert.ok(q.figures.every((f) => f.series.every((s) => s.sheetId !== s0.id)));
  projectSchema.parse(q);
  const errCol = s0.columns[2].id;
  const r = removeColumn(p, s0.id, errCol);
  assert.equal(r.figures[0].series[0].yErr, null);
  parseProject(r);
});

test('makeSeries refuses a text column as y', () => {
  const s = sheetFromColumns('d', [{ name: 'g', values: ['a', 'b'] }, { name: 'v', values: [1, 2] }]);
  assert.throws(() => makeSeries(s, { kind: 'bar', x: 'g', y: 'g' }), /text/);
  assert.equal(makeSeries(s, { kind: 'bar', x: 'g', y: 'v' }).y, s.columns[1].id);
});
