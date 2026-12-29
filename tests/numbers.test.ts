// Numbers as Excel, instruments and people write them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decodeText, exactNumber, isBinary, isMissing, numberStyle, readNumber, readWithUnit } from '../core/numbers.ts';
import { clipboardRows, parseTable, pasteCells, sheetFromColumns } from '../core/table.ts';
import { UserError, type Sheet } from '../core/model.ts';

const col = (text: string, i = 1) => parseTable(text).columns[i];
const sheet = (n = 2): Sheet => ({ id: 's', name: 's', columns: Array.from({ length: n }, (_, i) => ({ id: `c${i}`, name: 'AB'[i], unit: '', values: [] })) });

test('single numbers in many notations', () => {
  for (const [s, v] of [['1,234.5', 1234.5], ['12,345,678', 12345678], ['−5', -5], ['–3.2', -3.2], ['+7', 7], ['２．５', 2.5], ['－１', -1], ['1 234', 1234], ['1\u00a0234\u202f567,5', 1234567.5], ["1'234.50", 1234.5], ['1.2×10^3', 1200], ['1.2 x 10^-3', 0.0012], ['3×10⁵', 300000], ['10^6', 1e6], ['10⁻²', 0.01], ['1.5e−3', 0.0015], ['1.234,5', 1234.5], ['.5', 0.5], ['5.', 5], ['0', 0]] as const)
    assert.equal(readNumber(s), v, s);
  for (const s of ['<0.01', '2.5±0.1', '1.2×103', '2026-01-05', '0:30', '28.12.2026', '192.168.100.200', 'A1', '1,23,4', '12 34', '1.2.3', '', 'x', '(3,4)', '1/2']) assert.equal(readNumber(s), null, s);
});

test('percent and currency', () => {
  assert.deepEqual(readWithUnit('12.5 %'), { v: 12.5, unit: '%' });
  assert.deepEqual(readWithUnit('$1,234.50'), { v: 1234.5, unit: '$' });
  assert.deepEqual(readWithUnit('-￥3'), { v: -3, unit: '¥' });
  assert.deepEqual(readWithUnit('3,50 €', { comma: 'decimal', pointGroups: false, guessed: false }), { v: 3.5, unit: '€' });
  assert.deepEqual(readWithUnit('20元'), { v: 20, unit: '元' });
  assert.equal(readWithUnit('5 kg'), null);
});

test('missing values and errors of a spreadsheet', () => {
  for (const s of ['', ' ', '#N/A', '#DIV/0!', '#VALUE!', '#REF!', '#NAME?', '#NUM!', '#WERT!', '#NV', '####', 'NaN', 'n/a', '-', 'inf', '-Infinity', '1e400', '1.#QNAN']) assert.equal(isMissing(s), true, s);
  for (const s of ['0', 'None', '#1', '#A12', 'info', 'control']) assert.equal(isMissing(s), false, s);
});

test('what a comma means is decided for the whole table', () => {
  assert.equal(numberStyle(['1,5', '2,25', '1,234']).comma, 'decimal');
  assert.equal(numberStyle(['1,234.5', '1,234']).comma, 'thousands');
  assert.deepEqual(numberStyle(['1,234', '5,678']), { comma: 'thousands', pointGroups: false, guessed: true });
  assert.equal(numberStyle(['0,123', '1,234']).comma, 'decimal');
  assert.equal(numberStyle(['1,234.5', '1,5']).comma, 'unclear');
  assert.equal(numberStyle(['(3,4)', '1,234']).comma, 'thousands');
});

test('cells copied from Excel are numbers', () => {
  assert.deepEqual(col('x\ty\n1\t1,234.5\n2\t2,345.6\n3\t10,000\n').values, [1234.5, 2345.6, 10000]);
  const p = col('x\ty\n1\t12%\n2\t15.5%\n3\t\n');
  assert.deepEqual([p.values, p.unit], [[12, 15.5, null], '%']);
  const m = col('x\tPrice\n1\t$3.50\n2\t$1,200.00\n');
  assert.deepEqual([m.values, m.unit, m.name], [[3.5, 1200], '$', 'Price']);
  assert.deepEqual(col('x\ty\n1\t2\n2\t#DIV/0!\n3\t#N/A\n4\t5\n').values, [2, null, null, 5]);
  // Mixed signs stay as they were written
  assert.deepEqual(col('x\ty\n1\t$3.50\n2\t¥1,200\n').values, ['$3.50', '¥1,200']);
  assert.deepEqual(col('x\ty\n1\t12%\n2\t0.5\n').values, ['12%', 0.5]);
  assert.deepEqual(col('c\ty\n1\t<0.01\n2\t0.5\n').values, ['<0.01', 0.5]);
});

test('European decimals', () => {
  const t = parseTable('x\ty\n1,5\t2,3\n2,5\t3,3\n');
  assert.deepEqual(t.columns.map((c) => c.values), [[1.5, 2.5], [2.3, 3.3]]);
  assert.match(t.notes[0].en, /decimal/);
  assert.deepEqual(col('x;y\n1,5;1.234,5\n2,5;2.345,6\n').values, [1234.5, 2345.6]);
  // 1.234 in a table that writes decimals with a comma can only be 1234
  assert.deepEqual(col('x;y\n1,5;1.234\n2,5;900\n').values, [1234, 900]);
  assert.deepEqual(col('x;y\n1.5;1.234\n2.5;2.5\n').values, [1.234, 2.5]);
  // Many rows must not turn the commas into columns
  const long = `x\ty\n${Array.from({ length: 50 }, (_, i) => `${i},5\t${i},25`).join('\n')}`;
  assert.equal(parseTable(long).columns.length, 2);
  const semi = `x;y\n${Array.from({ length: 50 }, (_, i) => `${i},5;${i},25`).join('\n')}`;
  assert.deepEqual([parseTable(semi).delimiter, parseTable(semi).columns.length], [';', 2]);
});

test('numbers that are known already keep their value beside European texts', () => {
  // Number cells of an Excel file next to texts such as "1.234,5"
  const rows = [['a', 'b', 'c'], [1.234, '1.234,5', '1.234'], [-2.345, '2.345,6', '5.678'], [1000, '3', '9']];
  const text = rows.map((r) => r.map((v) => (typeof v === 'number' ? exactNumber(v) : v)).join('\t')).join('\n');
  assert.deepEqual(parseTable(text).columns.map((c) => c.values), [[1.234, -2.345, 1000], [1234.5, 2345.6, 3], [1234, 5678, 9]]);
  for (const v of [0, 5, -7, 1.234, -0.001, 0.1 + 0.2, 1e21, 1.234e-7, 1.7976931348623157e308, 123456789.125]) assert.equal(parseTable(`a\tb\n${exactNumber(v)}\t1,5\n1\t2,5`).columns[0].values[0], v, String(v));
  // Numbers as headings look as before
  assert.deepEqual(parseTable(`dose\t${exactNumber(0.5)}\t${exactNumber(1.5)}\nA\t1\t2\nB\t3\t4`).columns.map((c) => c.name), ['dose', '0.5', '1.5']);
});

test('a point before an exponent is always a decimal mark', () => {
  assert.deepEqual(parseTable('a;b\n1.234E+03;1,5\n2.345E+03;2,5\n').columns.map((c) => c.values), [[1234, 2345], [1.5, 2.5]]);
});

test('one column with commas stays one column', () => {
  assert.deepEqual(parseTable('Mass\n1,234.5\n2,345.6\n10,000\n').columns.map((c) => c.values), [[1234.5, 2345.6, 10000]]);
  assert.deepEqual(parseTable('Mass\n1,5\n2,5\n').columns.map((c) => c.values), [[1.5, 2.5]]);
  assert.equal(parseTable('a,b\n1,5\n2,6\n').columns.length, 2);
});

test('lines above the table are left out and mentioned', () => {
  const t = parseTable('# made by device X\n# date 2026\nx,y\n1,2\n2,4\n');
  assert.deepEqual([t.skipped, t.columns.map((c) => [c.name, ...c.values])], [2, [['x', 1, 2], ['y', 2, 4]]]);
  assert.match(t.notes[0].zh, /2 行/);
  const u = parseTable('Device: UV-1800\nOperator: A\n\nWavelength nm.,Abs.\n400.0,0.12\n401.0,0.13\n402.0,0.14\n');
  assert.deepEqual([u.skipped, u.columns.map((c) => c.name), u.columns[1].values], [2, ['Wavelength nm.', 'Abs.'], [0.12, 0.13, 0.14]]);
  const v = parseTable('Tensile test\nDate: 2026, Tokyo\nStrain\tStress\n%\tMPa\n0\t0\n1\t70\n2\t140\n');
  assert.deepEqual([v.skipped, v.columns.map((c) => [c.name, c.unit])], [2, [['Strain', '%'], ['Stress', 'MPa']]]);
  // The header itself may be a remark, as numpy writes it
  const n = parseTable('# time value\n0.0 1.5\n1.0 2.5\n');
  assert.deepEqual([n.skipped, n.columns.map((c) => c.name)], [0, ['time', 'value']]);
});

test('ordinary and uneven tables lose nothing', () => {
  for (const [s, names, rows] of [
    ['x,y\n1,2,3\n4\n5,6\n', ['x', 'y', 'C'], 3], ['x,y\n1,2,\n3,4,\n', ['x', 'y'], 2], ['#,x,y\n1,2,3\n2,3,4\n', ['#', 'x', 'y'], 2], ['% Recovery,Time\n90,1\n95,2\n', ['% Recovery', 'Time'], 2],
    ['id,x\n#1,5\n#2,6\n', ['id', 'x'], 2], ['name\t2020\t2021\nA\t1\t2\nB\t3\t4\n', ['name', '2020', '2021'], 2],
    ['"Time\n(s)","y"\n1,2\n2,3\n', ['Time', 'y'], 2], ['x,y\r1,2\r2,3\r', ['x', 'y'], 2], ['5\n6\n7\n', ['A'], 3], ['Site,Note\nA,"5"" pipe"\nB,ok\n', ['Site', 'Note'], 2],
  ] as const) {
    const t = parseTable(s);
    assert.deepEqual([t.columns.map((c) => c.name), t.rows, t.skipped], [names, rows, 0], JSON.stringify(s));
  }
  assert.equal(parseTable('"Time\n(s)","y"\n1,2\n2,3\n').columns[0].unit, 's');
});

test('typing and pasting into the grid reads the same way', () => {
  const one = (s: string, into = sheet()) => pasteCells(into, 0, 0, [[s]]).sheet.columns[0];
  assert.equal(one('1,234.5').values[0], 1234.5);
  assert.equal(one('1,5').values[0], 1.5);
  assert.equal(one('−5').values[0], -5);
  assert.deepEqual([one('12%').values[0], one('12%').unit], [12, '%']);
  // Among plain numbers a percentage must not silently become 12
  const s = sheet();
  s.columns[0].values = [0.5, 0.6];
  assert.equal(pasteCells(s, 2, 0, [['12%']]).sheet.columns[0].values[2], '12%');
  // One column from Excel has no tabs
  assert.deepEqual(clipboardRows('Mass\n1,234.5\n2,345.6\n'), [['Mass'], ['1,234.5'], ['2,345.6']]);
  assert.deepEqual(clipboardRows('$1,200\n$3,400'), [['$1,200'], ['$3,400']]);
  assert.deepEqual(clipboardRows('a,b\n1,2\n'), [['a', 'b'], ['1', '2']]);
  const t = pasteCells(sheet(), 0, 0, clipboardRows('Load (N)\tShare\n1,234.5\t12%\n2,000\t#N/A\n'));
  assert.deepEqual(t.sheet.columns.map((c) => [c.name, c.unit, ...c.values]), [['Load', 'N', 1234.5, 2000], ['Share', '%', 12]]);
  assert.equal(t.rows, 2);
});

test('columns given by an AI tool', () => {
  const s = sheetFromColumns('s', [{ name: 'a', values: ['1,234.5', '2,000'] }, { name: 'b', values: ['12%', '15%'] }, { name: 'c', values: [1, '2,5', null] }]);
  assert.deepEqual(s.columns.map((c) => [c.unit, ...c.values]), [['', 1234.5, 2000], ['%', 12, 15], ['', 1, 2.5, null]]);
});

test('encodings, and files that are no text', () => {
  const u16 = new Uint8Array([0xff, 0xfe, ...Buffer.from('x\t温度\n1\t2,5\n', 'utf16le')]);
  assert.deepEqual(parseTable(decodeText(u16)).columns.map((c) => c.name), ['x', '温度']);
  assert.equal(decodeText(new Uint8Array([0xce, 0xc2, 0xb6, 0xc8])), '温度');
  assert.equal(decodeText(new Uint8Array(Buffer.from('Köln;Größe (µm);Müller\n', 'latin1'))), 'Köln;Größe (µm);Müller\n');
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0x49, 0x48, 0x44, 0x52, 0, 0, 1, 0, 0, 0, 1, 0, 8, 6, 0, 0, 0]);
  assert.equal(isBinary(decodeText(png)), true);
  assert.throws(() => parseTable(decodeText(png)), UserError);
  assert.throws(() => parseTable('PK\x03\x04\x14\x00\x06\x00'), UserError);
  assert.equal(isBinary('x,y\n1,2\n\x1a'), false);
});
