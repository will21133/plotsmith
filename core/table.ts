// Reading delimited text (CSV, TSV, clipboard from Excel) into a sheet, and back.
import { newId, num, UserError, type Cell, type Column, type Sheet } from './model.ts';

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

/** Guess the delimiter from the first lines: tab, comma, semicolon or whitespace. */
export function detectDelimiter(text: string): string {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim()).slice(0, 20);
  if (!lines.length) return ',';
  const score = (d: string) => {
    const counts = lines.map((l) => splitDelimited(l, d)[0]?.length ?? 1);
    const first = counts[0];
    if (first < 2) return 0;
    const consistent = counts.filter((c) => c === first).length / counts.length;
    return first * consistent;
  };
  const cands = ['\t', ',', ';', '|'];
  let best = ',';
  let bestScore = 0;
  for (const d of cands) {
    const s = score(d);
    if (s > bestScore + 1e-9) {
      best = d;
      bestScore = s;
    }
  }
  if (bestScore === 0 && lines.some((l) => /\S\s+\S/.test(l.trim()))) return ' ';
  return best;
}

/** Parse "1,5" as 1.5 only when the file uses semicolons (European CSV). */
function toCell(raw: string, decimalComma: boolean): Cell {
  const t = raw.trim();
  if (t === '') return null;
  const s = decimalComma && /^[+-]?\d+,\d+([eE][+-]?\d+)?$/.test(t) ? t.replace(',', '.') : t;
  if (/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(s)) {
    const v = Number(s);
    if (Number.isFinite(v)) return v;
  }
  if (/^(nan|na|n\/a|-|--)$/i.test(t)) return null;
  return t;
}

export interface ParsedTable {
  columns: { name: string; unit: string; values: Cell[] }[];
  rows: number;
  delimiter: string;
  hasHeader: boolean;
}

/** Split "Time (s)" or "Time [s]" into name and unit. */
export function splitUnit(header: string): { name: string; unit: string } {
  const m = header.trim().match(/^(.*?)\s*[([]([^()[\]]{1,40})[)\]]\s*$/);
  if (m && m[1]) return { name: m[1].trim(), unit: m[2].trim() };
  return { name: header.trim(), unit: '' };
}

export function parseTable(text: string, opts: { delimiter?: string; header?: boolean } = {}): ParsedTable {
  if (!text.trim()) throw new UserError('The file is empty.', '文件是空的。');
  const delimiter = opts.delimiter ?? detectDelimiter(text);
  let rows: string[][];
  if (delimiter === ' ') {
    rows = text
      .replace(/^﻿/, '')
      .split(/\r?\n/)
      .filter((l) => l.trim() && !l.trim().startsWith('#'))
      .map((l) => l.trim().split(/\s+/));
  } else {
    rows = splitDelimited(text, delimiter);
  }
  rows = rows.filter((r) => r.some((f) => f.trim() !== ''));
  if (!rows.length) throw new UserError('No data found in the file.', '文件里没有数据。');
  const width = Math.max(...rows.map((r) => r.length));
  if (width > MAX_COLS) throw new UserError(`Too many columns (limit ${MAX_COLS}).`, `列数太多（上限 ${MAX_COLS} 列）。`);
  const decimalComma = delimiter === ';';
  const first = rows[0];
  const isNum = (f: string) => typeof toCell(f, decimalComma) === 'number';
  // A header row has at least one non-numeric field while the next row is mostly numeric.
  const hasHeader =
    opts.header ??
    (rows.length > 1 && first.some((f) => f.trim() !== '' && !isNum(f)) && rows[1].filter(isNum).length >= first.filter(isNum).length);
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
    const head = hasHeader ? (first[c] ?? '') : '';
    const { name, unit } = splitUnit(head);
    const unitCell = unitRow ? (rows[1][c] ?? '').trim().replace(/^[([](.*)[)\]]$/, '$1') : '';
    columns.push({
      name: name || columnLetter(c),
      unit: unit || unitCell,
      values: body.map((r) => toCell(r[c] ?? '', decimalComma)),
    });
  }
  // Drop columns that are completely empty and unnamed (trailing delimiters)
  const kept = columns.filter((c, i) => !(c.values.every((v) => v === null) && (!hasHeader || !(first[i] ?? '').trim())));
  return { columns: kept, rows: body.length, delimiter, hasHeader };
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
  return {
    id: newId('sheet'),
    name,
    columns: cols.map((c) => ({
      id: newId('col'),
      name: String(c.name || 'Column'),
      unit: String(c.unit ?? ''),
      values: c.values.map((v) => (typeof v === 'number' ? (Number.isFinite(v) ? v : null) : v === null || v === undefined ? null : toCell(String(v), false))),
    })),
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
