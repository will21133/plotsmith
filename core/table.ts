// Reading delimited text (CSV, TSV, clipboard from Excel) into a sheet, and back.
import { newId, num, UserError, type Cell, type Column, type Sheet } from './model.ts';
import { isBinary, isMissing, looksNumeric, numberStyle, readCell, readColumn, readWithUnit, withoutExactMark } from './numbers.ts';

export const MAX_ROWS = 200_000;
export const MAX_COLS = 500;

/** Split delimited text into rows of fields. Handles quotes, escaped quotes, CRLF and a BOM. */
export function splitDelimited(input: string, delim: string): string[][] {
  const text = input.replace(/^﻿/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  let i = 0;
  const n = text.length;
  while (i < n) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        quoted = false;
        i++;
        continue;
      }
      field += ch;
      i++;
      continue;
    }
    if (ch === '"' && field.trim() === '') {
      quoted = true;
      field = '';
      i++;
      continue;
    }
    if (ch === delim) {
      row.push(field);
      field = '';
      i++;
      continue;
    }
    if (ch === '\r' || ch === '\n') {
      row.push(field);
      rows.push(row);
      if (rows.length > MAX_ROWS + 1) throw new UserError(`Too many rows (limit ${MAX_ROWS.toLocaleString('en')}).`, `行数太多（上限 ${MAX_ROWS} 行）。`);
      row = [];
      field = '';
      if (ch === '\r' && text[i + 1] === '\n') i++;
      i++;
      continue;
    }
    field += ch;
    i++;
  }
  if (field !== '' || row.length) {
    row.push(field);
    rows.push(row);
  }
  // Drop trailing empty lines
  while (rows.length && rows[rows.length - 1].every((f) => f.trim() === '')) rows.pop();
  return rows;
}

const splitWords = (l: string) => l.trim().split(/\s+/);
/** "# made by …" above a table, but not "#N/A" and not a column that is called "#" */
const isComment = (l: string) => /^\s*#/.test(l) ? !/^\s*#\s*[\t,;|]/.test(l) && !isMissing(l.split(/[\t,;|]/)[0]) : /^\s*(%|\/\/)/.test(l) && !/[\t,;|]/.test(l);

interface Layout {
  delimiter: string;
  /** Rows before the table (comments, device, operator …) */
  skip: number;
}

const COMMA_NUMBER = /^\s*[+\-−]?(\d{1,3}(,\d{3})+(\.\d+)?|\d+,\d+)\s*$/;

/**
 * Finds the delimiter and the row in which the table begins. Instruments write a few lines about themselves first,
 * so not the first line decides but what most lines look like.
 */
function layout(sample: string[], given?: string): Layout {
  const lines = sample.map((l) => l.replace(/\s+$/, ''));
  const full = lines.filter((l) => l.trim());
  if (!full.length) return { delimiter: given ?? ',', skip: 0 };
  // The later half shows the data best
  const typical = (d: string) => {
    const counts = full.map((l) => (d === ' ' ? splitWords(l).length : (splitDelimited(l, d)[0]?.length ?? 1)));
    const later = counts.slice(Math.floor(counts.length / 2));
    const n = new Map<number, number>();
    for (const c of later) n.set(c, (n.get(c) ?? 0) + 1);
    let m = 1;
    for (const [c, k] of n) if (k > (n.get(m) ?? 0) || (k === n.get(m) && c > m)) m = c;
    // Files with a few lines only: the first line counts as well
    if (m < 2 && counts[0] > 1) m = counts[0];
    return { m, share: counts.filter((c) => c === m).length / counts.length };
  };
  let delimiter = given;
  if (delimiter === undefined) {
    const tab = typical('\t');
    if (tab.m > 1) delimiter = '\t';
    else {
      // One column of numbers with commas, under a single word: 1,5 or 1,234.5 are not two columns
      const body = full.slice(1);
      if (body.length && !full[0].includes(',') && !COMMA_NUMBER.test(full[0]) && body.every((l) => COMMA_NUMBER.test(l) || isMissing(l))) return { delimiter: '\t', skip: 0 };
      // Of two that fit, the right one leaves whole numbers: 1,5;2,5
      let best = 0;
      for (const d of [',', ';', '|']) {
        const t = typical(d);
        if (t.m < 2) continue;
        const fields = full.slice(-40).flatMap((l) => splitDelimited(l, d)[0] ?? []);
        const clean = fields.filter((f) => !/[;|\t]/.test(f)).length / Math.max(1, fields.length);
        const score = t.m * t.share * clean ** 4 + (d === ';' && clean > 0.99 ? 0.5 : 0);
        if (score > best + 1e-9) best = score, (delimiter = d);
      }
      delimiter ??= full.some((l) => /\S\s+\S/.test(l.trim())) ? ' ' : ',';
    }
  }
  const d = delimiter;
  const rows = lines.map((l) => (d === ' ' ? (l.trim() ? splitWords(l) : ['']) : (splitDelimited(l, d)[0] ?? [''])));
  const { m } = typical(d);
  if (m < 2) return { delimiter: d, skip: 0 };
  const st = numberStyle(rows.slice(0, 400).flat(), d === ';');
  const numeric = (r: string[]) => r.some((f) => looksNumeric(f, st));
  const blank = (r: string[]) => r.every((f) => !f.trim());
  for (let i = 0; i < rows.length; i++) {
    if (blank(rows[i]) || rows[i].length !== m) continue;
    // A header, perhaps a row of units, and then numbers
    let j = i;
    while (j < rows.length && j <= i + 2 && rows[j].length === m && !blank(rows[j]) && !numeric(rows[j])) j++;
    if (j >= rows.length || j > i + 2 || rows[j].length !== m || !numeric(rows[j])) continue;
    let k = i;
    // A header that is shorter than its rows ("x,y" above "1,2,") still belongs to them
    while (j === k && k > 0 && !blank(rows[k - 1]) && rows[k - 1].length > 1 && !numeric(rows[k - 1])) k--, j--;
    // Everything above must look like remarks; a table that is merely uneven keeps all its rows
    if (rows.slice(0, k).some((r) => r.length > 1 && numeric(r) && r.length >= m)) return { delimiter: d, skip: 0 };
    return { delimiter: d, skip: rows.slice(0, k).some((r) => !blank(r) && r.length > 1 && r.every((f) => looksNumeric(f, st))) ? 0 : k };
  }
  return { delimiter: d, skip: 0 };
}

/** The first lines with the place where each ends. A quoted field may run over several lines. */
function firstLines(text: string): { line: string; end: number }[] {
  const out: { line: string; end: number }[] = [];
  const odd = (s: string) => (s.match(/"/g)?.length ?? 0) % 2 === 1;
  let at = 0;
  while (at < text.length && out.length < 400 && at < 400_000) {
    const next = (from: number) => {
      const m = /\r\n|\r|\n/g;
      m.lastIndex = from;
      const x = m.exec(text);
      return x ? { stop: x.index, end: x.index + x[0].length } : { stop: text.length, end: text.length };
    };
    let e = next(at);
    if (odd(text.slice(at, e.stop))) {
      // Look for the closing quote nearby; a lone inch sign has none
      let f = e;
      for (let i = 0; i < 6 && f.end < text.length; i++) {
        f = next(f.end);
        if (!odd(text.slice(at, f.stop))) {
          e = f;
          break;
        }
      }
    }
    out.push({ line: text.slice(at, e.stop), end: e.end });
    at = e.end;
  }
  return out;
}

/** Guess the delimiter: tab, comma, semicolon or whitespace. */
export function detectDelimiter(text: string): string {
  return layout(firstLines(text.replace(/^\ufeff/, '')).map((l) => l.line).filter((l) => !isComment(l))).delimiter;
}

export interface ParsedTable {
  columns: { name: string; unit: string; values: Cell[] }[];
  rows: number;
  delimiter: string;
  hasHeader: boolean;
  /** Lines above the table that were left out */
  skipped: number;
  /** What the reader should know about how the text was read */
  notes: { en: string; zh: string }[];
}

/** Split "Time (s)" or "Time [s]" into name and unit. */
export function splitUnit(header: string): { name: string; unit: string } {
  const m = header.trim().match(/^(.*?)\s*[([]([^()[\]]{1,40})[)\]]\s*$/);
  if (m && m[1]) return { name: m[1].trim(), unit: m[2].trim() };
  return { name: header.trim(), unit: '' };
}

export function parseTable(input: string, opts: { delimiter?: string; header?: boolean } = {}): ParsedTable {
  if (!input.trim()) throw new UserError('The file is empty.', '文件是空的。');
  if (isBinary(input)) throw new UserError('This is not a text table. It may be a picture or an Excel file with another name.', '这不是文本表格，可能是改了名字的图片或 Excel 文件。');
  let text = input.replace(/^\ufeff/, '');
  // Remarks at the top. The last one may be the header, as numpy writes it: "# x y"
  let skipped = 0;
  let headerRemark = '';
  for (;;) {
    const m = text.match(/^([^\r\n]*)(\r\n|\r|\n)/);
    if (!m || !(isComment(m[1]) || (skipped > 0 && !m[1].trim()))) break;
    if (m[1].trim()) skipped++, (headerRemark = m[1].replace(/^\s*(#+|%+|\/\/+)\s*/, ''));
    text = text.slice(m[0].length);
  }
  // Rows that are called #1, #2 … are no remarks
  if (!text.trim()) (text = input.replace(/^\ufeff/, '')), (skipped = 0), (headerRemark = '');
  const top = firstLines(text);
  const found = layout(top.map((l) => l.line), opts.delimiter);
  const delimiter = found.delimiter;
  let rows: string[][];
  if (found.skip) {
    skipped += top.slice(0, found.skip).filter((l) => l.line.trim()).length;
    headerRemark = '';
    text = text.slice(top[found.skip - 1].end);
  }
  if (delimiter === ' ') {
    rows = text
      .split(/\r\n|\r|\n/)
      .filter((l) => l.trim() && !isComment(l))
      .map(splitWords);
  } else {
    rows = splitDelimited(text, delimiter);
  }
  rows = rows.filter((r) => r.some((f) => f.trim() !== ''));
  if (!rows.length) throw new UserError('No data found in the file.', '文件里没有数据。');
  let width = 0;
  for (const r of rows) width = Math.max(width, r.length);
  if (width > MAX_COLS) throw new UserError(`Too many columns (limit ${MAX_COLS}).`, `列数太多（上限 ${MAX_COLS} 列）。`);
  const style = numberStyle(cellsOf(rows), delimiter === ';');
  const isNum = (f: string) => looksNumeric(f, style);
  if (headerRemark && rows[0].some(isNum)) {
    const h = delimiter === ' ' ? splitWords(headerRemark) : (splitDelimited(headerRemark, delimiter)[0] ?? []);
    if (h.length === width && h.length > 1 && !h.some(isNum)) rows.unshift(h), skipped--;
  }
  const first = rows[0];
  // A header row has at least one non-numeric field while the next row is mostly numeric.
  const hasHeader =
    opts.header ??
    (rows.length > 1 && first.some((f) => f.trim() !== '' && !isMissing(f) && !isNum(f)) && rows[1].filter(isNum).length >= first.filter(isNum).length);
  // A second header row of units (as Origin and many instruments write): "s", "MPa", …
  const unitRow =
    hasHeader &&
    rows.length > 2 &&
    rows[1].some((f) => f.trim() !== '') &&
    rows[1].every((f) => f.trim() === '' || (!isNum(f) && f.trim().length <= 24)) &&
    rows[2].filter(isNum).length >= Math.max(1, rows[1].filter((f) => f.trim()).length / 2);
  const body = hasHeader ? rows.slice(unitRow ? 2 : 1) : rows;
  if (body.length > MAX_ROWS) throw new UserError(`Too many rows (limit ${MAX_ROWS.toLocaleString('en')}).`, `行数太多（上限 ${MAX_ROWS} 行）。`);
  const columns = [];
  for (let c = 0; c < width; c++) {
    const head = hasHeader ? withoutExactMark(first[c] ?? '') : '';
    const { name, unit } = splitUnit(head);
    const unitCell = unitRow ? (rows[1][c] ?? '').trim().replace(/^[([](.*)[)\]]$/, '$1') : '';
    const read = readColumn(body.map((r) => r[c] ?? ''), style);
    columns.push({ name: name || columnLetter(c), unit: unit || unitCell || read.unit, values: read.values });
  }
  // Drop columns that are completely empty and unnamed (trailing delimiters)
  const kept = columns.filter((c, i) => !(c.values.every((v) => v === null) && (!hasHeader || !(first[i] ?? '').trim())));
  const notes: ParsedTable['notes'] = [];
  if (skipped > 0) notes.push({ en: `${skipped} line${skipped > 1 ? 's' : ''} above the table left out.`, zh: `跳过了表格前面的 ${skipped} 行说明。` });
  if (style.guessed && style.comma === 'thousands') notes.push({ en: 'Commas were read as thousands separators: 1,234 is 1234.', zh: '逗号按千分位读取：1,234 就是 1234。' });
  if (style.comma === 'decimal') notes.push({ en: 'Commas were read as decimal marks: 1,5 is 1.5.', zh: '逗号按小数点读取：1,5 就是 1.5。' });
  if (style.comma === 'unclear') notes.push({ en: 'Commas are used in two ways here. Numbers such as 1,234 were left as text; please check them.', zh: '这里的逗号有两种用法。像 1,234 这样分不清的数保留为文字，请检查。' });
  return { columns: kept, rows: body.length, delimiter, hasHeader, skipped, notes };
}

function* cellsOf(rows: string[][]): Generator<string> {
  for (const r of rows) for (const f of r) yield f;
}

/** Copy of the sheet with cells set; grows columns and rows as needed; trims trailing empty cells. */
export function setCells(sheet: Sheet, r0: number, c0: number, block: Cell[][]): Sheet {
  const columns = sheet.columns.map((c) => ({ ...c, values: c.values.slice() }));
  let width = 0;
  for (const row of block) width = Math.max(width, row.length);
  while (columns.length < c0 + width) columns.push({ id: newId('col'), name: columnLetter(columns.length), unit: '', values: [] });
  block.forEach((row, i) => {
    row.forEach((v, j) => {
      const col = columns[c0 + j];
      while (col.values.length < r0 + i) col.values.push(null);
      col.values[r0 + i] = v;
    });
  });
  for (const col of columns) while (col.values.length && (col.values[col.values.length - 1] === null || col.values[col.values.length - 1] === '')) col.values.pop();
  return { ...sheet, columns };
}

/** The clipboard as rows. Spreadsheets put tabs between columns; one column has none, whatever commas are in it. */
export function clipboardRows(text: string): string[][] {
  if (text.includes('\t') || !text.includes(',')) return splitDelimited(text, '\t');
  const lines = text.split(/\r\n|\r|\n/).filter((l) => l.trim());
  const body = lines.length > 1 && !lines[0].includes(',') ? lines.slice(1) : lines;
  return splitDelimited(text, body.every((l) => COMMA_NUMBER.test(l) || readWithUnit(l) !== null || isMissing(l)) ? '\t' : ',');
}

/** Puts text into the sheet at a cell: typed by hand (one cell) or pasted. Reads numbers just like an imported file. */
export function pasteCells(sheet: Sheet, r0: number, c0: number, raw: string[][]): { sheet: Sheet; rows: number; cols: number } {
  let rows = raw;
  let cols = 0;
  for (const r of rows) cols = Math.max(cols, r.length);
  const style = numberStyle(cellsOf(rows));
  const isNum = (f: string) => looksNumeric(f, style);
  // Pasting a table with a header row into an empty area: use it for column names
  const empty = sheet.columns.slice(c0, c0 + cols).every((c) => c.values.every((v) => v === null || v === ''));
  const header = r0 === 0 && empty && rows.length > 1 && rows[0].some((f) => !isMissing(f) && !isNum(f)) && rows[1].some(isNum) ? rows[0] : null;
  if (header) rows = rows.slice(1);
  const block: Cell[][] = rows.map((r) => new Array(r.length).fill(null));
  const units: string[] = [];
  for (let c = 0; c < cols; c++) {
    const cells = rows.map((r) => r[c] ?? '');
    const old = sheet.columns[c0 + c];
    let read = readColumn(cells, style);
    // 12% among plain numbers would silently become 12: only a column that is empty otherwise, or has this unit, takes it
    const others = old?.values.some((v, i) => v !== null && v !== '' && (i < r0 || i >= r0 + rows.length)) ?? false;
    if (read.unit && old && old.unit !== read.unit && (others || (old.unit && !header))) read = { values: cells.map((x) => readCell(x, style)), unit: '' };
    units[c] = read.unit;
    rows.forEach((r, i) => {
      if (c < r.length) block[i][c] = read.values[i];
    });
  }
  const s = setCells(sheet, r0, c0, block);
  return {
    rows: rows.length,
    cols,
    sheet: {
      ...s,
      columns: s.columns.map((col, i) => {
        const c = i - c0;
        if (c < 0 || c >= cols) return col;
        const h = header?.[c]?.trim() ? splitUnit(header[c]) : null;
        return { ...col, name: h?.name || col.name, unit: h?.unit || units[c] || (h ? '' : col.unit) };
      }),
    },
  };
}

export function columnLetter(i: number): string {
  let s = '';
  let n = i;
  do {
    s = String.fromCharCode(65 + (n % 26)) + s;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return s;
}

export function sheetFromTable(name: string, t: ParsedTable): Sheet {
  return {
    id: newId('sheet'),
    name,
    columns: t.columns.map((c) => ({ id: newId('col'), name: c.name, unit: c.unit, values: c.values })),
  };
}

export function sheetFromColumns(name: string, cols: { name: string; unit?: string; values: (number | string | null)[] }[]): Sheet {
  if (!cols.length) throw new UserError('A sheet needs at least one column.', '数据表至少要有一列。');
  const texts = function* () {
    for (const c of cols) for (const v of c.values) if (typeof v === 'string') yield v;
  };
  const style = numberStyle(texts());
  return {
    id: newId('sheet'),
    name,
    columns: cols.map((c) => {
      const given = c.values.map((v) => (typeof v === 'number' ? (Number.isFinite(v) ? v : null) : (v ?? null)));
      // Numbers and signs mixed ("12%" beside 0.5) stay as they are
      const read = given.some((v) => typeof v === 'number') ? null : readColumn(given.map((v) => (v === null ? '' : String(v))), style);
      return {
        id: newId('col'),
        name: String(c.name || 'Column'),
        unit: String(c.unit || read?.unit || ''),
        values: read ? read.values : given.map((v) => (typeof v === 'string' ? readCell(v, style) : v)),
      };
    }),
  };
}

/** Columns with the header "Name (unit)" when a unit is set. */
export function columnHeader(c: Column): string {
  return c.unit ? `${c.name} (${c.unit})` : c.name;
}

function csvField(v: Cell, delim: string): string {
  if (v === null) return '';
  const s = typeof v === 'number' ? String(v) : v;
  if (s.includes(delim) || /["\r\n]/.test(s) || /^\s|\s$/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function sheetToDelimited(s: Sheet, delim = ','): string {
  const n = s.columns.reduce((m, c) => Math.max(m, c.values.length), 0);
  const lines = [s.columns.map((c) => csvField(columnHeader(c), delim)).join(delim)];
  for (let r = 0; r < n; r++) lines.push(s.columns.map((c) => csvField(c.values[r] ?? null, delim)).join(delim));
  return lines.join('\n') + '\n';
}

/** Numeric pairs from two columns, skipping rows where either is missing. */
export function pairs(x: Column | null, y: Column, xErr?: Column | null, yErr?: Column | null) {
  const out: { x: number; y: number; i: number; xe: number | null; ye: number | null }[] = [];
  const n = y.values.length;
  for (let i = 0; i < n; i++) {
    const yv = num(y.values[i]);
    const xv = x ? num(x.values[i]) : i + 1;
    if (yv === null || xv === null) continue;
    const ye = yErr ? num(yErr.values[i]) : null;
    const xe = xErr ? num(xErr.values[i]) : null;
    out.push({ x: xv, y: yv, i, xe, ye });
  }
  return out;
}
