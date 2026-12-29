// The workbook in fixtures/ was written by openpyxl, not by this program.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { workbook } from '../app/xlsx.ts';
import { parseTable, sheetFromTable } from '../core/table.ts';
import { emptyProject } from '../core/model.ts';
import { quickFigure } from '../core/ops.ts';

const file = readFileSync(join(import.meta.dirname, 'fixtures/openpyxl.xlsx'));
const table = (text: string) => parseTable(text, { delimiter: '\t' });

test('Excel: worksheets with content, headings with units, gaps', () => {
  const all = workbook(file);
  assert.deepEqual(all.map((s) => s.name), ['标准曲线', 'Dates & <text>']);
  const t = table(all[0].text);
  assert.deepEqual(t.columns.map((c) => [c.name, c.unit]), [['Concentration', 'mg/L'], ['Absorbance', ''], ['SD', '']]);
  assert.deepEqual(t.columns[1].values, [0.004, 0.121, 0.238, null, 0.471]);
  const p = emptyProject('p');
  p.sheets.push(sheetFromTable('s', t));
  assert.equal(quickFigure(p, p.sheets[0], 'scatter', []).series.length, 1);
});
test('Excel: dates, times, formatted numbers, tabs and line breaks in cells, error values', () => {
  const t = table(workbook(file, 'Dates & <text>')[0].text);
  assert.deepEqual(t.columns[0].values.slice(0, 3), ['2026-03-05', '2026-03-06 12:30', '00:45']);
  assert.deepEqual(t.columns[1].values, [1234.5, 2345.25, -3, 7]);
  assert.deepEqual(t.columns[2].values, ['a\tb', 'say "hi"\nnew line', '😀 &', null]);
});
test('Excel: what cannot be read is said', () => {
  assert.throws(() => workbook(Buffer.from('not a workbook at all, just text')), /not a valid/);
  assert.throws(() => workbook(Buffer.concat([Buffer.from('d0cf11e0a1b11ae1', 'hex'), Buffer.alloc(600)])), /old \.xls|password/);
  assert.throws(() => workbook(file, 'Nothing'), /No sheet named/);
});
