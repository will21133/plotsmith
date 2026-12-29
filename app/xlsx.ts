// Minimal reader for Excel workbooks (.xlsx): zip and a few XML parts. Values, shared and inline text, and dates by cell style.
import { exactNumber } from '../core/numbers.ts';
import { inflateRawSync } from 'node:zlib';
import { UserError, type Cell } from '../core/model.ts';
import { MAX_COLS, MAX_ROWS } from '../core/table.ts';

const pad = (n: number) => String(n).padStart(2, '0');
/** Excel counts days since 1900 */
function excelSerialToDate(n: number): string | null {
  if (!(n >= 0 && n < 2958466)) return null;
  const secs = Math.round((n % 1) * 86400);
  const time = `${pad(Math.floor(secs / 3600))}:${pad(Math.floor(secs / 60) % 60)}${secs % 60 ? ':' + pad(secs % 60) : ''}`;
  if (n < 1) return time;
  const d = new Date(Math.round((Math.floor(n) - 25569) * 86400000));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}${secs ? ` ${time}` : ''}`;
}

// ---------- Zip ----------

interface ZipEntry {
  name: string;
  method: number;
  size: number;
  offset: number;
}

function zipEntries(buf: Buffer): Map<string, ZipEntry> {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new UserError('This is not a valid .xlsx file.', '这不是有效的 .xlsx 文件。');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const out = new Map<string, ZipEntry>();
  for (let k = 0; k < count; k++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new UserError('The .xlsx file is damaged.', '.xlsx 文件已损坏。');
    const method = buf.readUInt16LE(p + 10);
    const size = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const offset = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    out.set(name.replace(/^\//, ''), { name, method, size, offset });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

function zipRead(buf: Buffer, e: ZipEntry): Buffer {
  const p = e.offset;
  if (buf.readUInt32LE(p) !== 0x04034b50) throw new UserError('The .xlsx file is damaged.', '.xlsx 文件已损坏。');
  const start = p + 30 + buf.readUInt16LE(p + 26) + buf.readUInt16LE(p + 28);
  const data = buf.subarray(start, start + e.size);
  if (e.method === 0) return data;
  if (e.method === 8) return inflateRawSync(data, { maxOutputLength: 1_500_000_000 });
  throw new UserError('This .xlsx file uses an unsupported compression method.', '这个 .xlsx 文件使用了不支持的压缩方式。');
}

// ---------- XML helpers ----------

const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
function unescapeXml(s: string): string {
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_, e: string) =>
    e[0] === '#' ? String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : ENT[e],
  ).replace(/_x([0-9A-Fa-f]{4})_/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)));
}
const attr = (tag: string, name: string) => tag.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1];
/** All text inside <t> elements of a fragment (rich text runs joined). */
function texts(xml: string): string {
  let s = '';
  for (const m of xml.matchAll(/<(?:\w+:)?t(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?t>/g)) s += m[1];
  return unescapeXml(s);
}

function colIndex(ref: string): number {
  let n = 0;
  for (const ch of ref) {
    const c = ch.charCodeAt(0);
    if (c < 65 || c > 90) break;
    n = n * 26 + (c - 64);
  }
  return n - 1;
}

// Built-in number formats that are dates or times
const DATE_FORMATS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 30, 36, 45, 46, 47, 50, 57]);

export interface XlsxSheet {
  name: string;
  rows: Cell[][];
}

export function xlsxSheetNames(buf: Buffer): string[] {
  const z = zipEntries(buf);
  const wb = z.get('xl/workbook.xml');
  if (!wb) throw new UserError('This is not an Excel workbook.', '这不是 Excel 工作簿。');
  return [...zipRead(buf, wb).toString('utf8').matchAll(/<(?:\w+:)?sheet\s[^>]*>/g)].map((m) => unescapeXml(attr(m[0], 'name') ?? ''));
}

/** Read one worksheet (by name, or the first) as rows of cells. */
export function readXlsx(buf: Buffer, sheetName?: string): XlsxSheet {
  const z = zipEntries(buf);
  const get = (n: string) => {
    const e = z.get(n);
    return e ? zipRead(buf, e).toString('utf8') : null;
  };
  const wb = get('xl/workbook.xml');
  if (!wb) throw new UserError('This is not an Excel workbook.', '这不是 Excel 工作簿。');
  const sheets = [...wb.matchAll(/<(?:\w+:)?sheet\s[^>]*>/g)].map((m) => ({ name: unescapeXml(attr(m[0], 'name') ?? ''), rid: attr(m[0], 'r:id') ?? attr(m[0], 'id') ?? '' }));
  if (!sheets.length) throw new UserError('The workbook has no sheets.', '工作簿中没有工作表。');
  const sheet = sheetName ? sheets.find((s) => s.name === sheetName) : sheets[0];
  if (!sheet) throw new UserError(`No sheet named “${sheetName}”. Sheets: ${sheets.map((s) => s.name).join(', ')}.`, `没有名为“${sheetName}”的工作表。现有：${sheets.map((s) => s.name).join('、')}。`);
  const rels = get('xl/_rels/workbook.xml.rels') ?? '';
  let target = '';
  for (const m of rels.matchAll(/<Relationship\s[^>]*>/g)) if (attr(m[0], 'Id') === sheet.rid) target = attr(m[0], 'Target') ?? '';
  const path = target ? (target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`) : `xl/worksheets/sheet${sheets.indexOf(sheet) + 1}.xml`;
  const xml = get(path);
  if (xml === null) throw new UserError('The worksheet could not be found in the file.', '文件中找不到这个工作表。');

  const shared: string[] = [];
  const sst = get('xl/sharedStrings.xml');
  if (sst) for (const m of sst.matchAll(/<(?:\w+:)?si>([\s\S]*?)<\/(?:\w+:)?si>/g)) shared.push(texts(m[1].replace(/<(?:\w+:)?rPh[\s\S]*?<\/(?:\w+:)?rPh>/g, '')));

  // Which cell styles are dates
  const dateStyles = new Set<number>();
  const styles = get('xl/styles.xml');
  if (styles) {
    const custom = new Map<number, string>();
    for (const m of styles.matchAll(/<(?:\w+:)?numFmt\s[^>]*>/g)) custom.set(Number(attr(m[0], 'numFmtId')), unescapeXml(attr(m[0], 'formatCode') ?? ''));
    const xfs = styles.match(/<(?:\w+:)?cellXfs[^>]*>([\s\S]*?)<\/(?:\w+:)?cellXfs>/)?.[1] ?? '';
    let k = 0;
    for (const m of xfs.matchAll(/<(?:\w+:)?xf\s[^>]*?\/?>/g)) {
      const id = Number(attr(m[0], 'numFmtId') ?? 0);
      const code = custom.get(id)?.replace(/"[^"]*"|\[[^\]]*\]|\\./g, '') ?? '';
      if (DATE_FORMATS.has(id) || (code && /[dy]|(^|[^h])m{1,2}([^m]|$).*[dy]|[dy].*m/i.test(code) && !/^[#0.,%\s]+$/.test(code))) dateStyles.add(k);
      k++;
    }
  }

  const rows: Cell[][] = [];
  let width = 0;
  for (const rm of xml.matchAll(/<(?:\w+:)?row\b([^>]*)>([\s\S]*?)<\/(?:\w+:)?row>|<(?:\w+:)?row\b([^>]*)\/>/g)) {
    const rAttr = rm[1] ?? rm[3] ?? '';
    const rowNo = Number(attr(rAttr, 'r') ?? rows.length + 1) - 1;
    if (rowNo >= MAX_ROWS + 1) throw new UserError(`Too many rows (limit ${MAX_ROWS.toLocaleString('en')}).`, `行数太多（上限 ${MAX_ROWS} 行）。`);
    const row: Cell[] = [];
    let next = 0;
    for (const cm of (rm[2] ?? '').matchAll(/<(?:\w+:)?c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g)) {
      const a = cm[1];
      const ref = attr(a, 'r');
      const ci = ref ? colIndex(ref) : next;
      next = ci + 1;
      if (ci >= MAX_COLS) continue;
      const type = attr(a, 't') ?? 'n';
      const style = Number(attr(a, 's') ?? -1);
      const inner = cm[2] ?? '';
      const v = inner.match(/<(?:\w+:)?v>([\s\S]*?)<\/(?:\w+:)?v>/)?.[1];
      let cell: Cell = null;
      if (type === 's') cell = v !== undefined ? shared[Number(v)] ?? '' : null;
      else if (type === 'inlineStr') cell = texts(inner);
      else if (type === 'str') cell = v !== undefined ? unescapeXml(v) : null;
      else if (type === 'b') cell = v === '1' ? 'TRUE' : 'FALSE';
      else if (type === 'e') cell = null; // #DIV/0!, #N/A: there is no value
      else if (v !== undefined && v !== '') {
        const n = Number(v);
        if (!Number.isFinite(n)) cell = unescapeXml(v);
        else if (dateStyles.has(style)) cell = excelSerialToDate(n) ?? n;
        else cell = n;
      }
      if (cell === '') cell = null;
      while (row.length < ci) row.push(null);
      row[ci] = cell;
    }
    while (rows.length < rowNo) rows.push([]);
    rows[rowNo] = row;
    width = Math.max(width, row.length);
  }
  // Trim trailing empty rows
  while (rows.length && rows[rows.length - 1].every((c) => c === null || c === '')) rows.pop();
  return { name: sheet.name, rows: rows.map((r) => Array.from({ length: width }, (_, c) => r[c] ?? null)) };
}

/** A worksheet as tab-separated text, so that headings, units and gaps are recognised the same way as in pasted cells. */
export function sheetText(rows: Cell[][]): string {
  const field = (v: Cell) => (v === null ? '' : typeof v === 'number' ? exactNumber(v) : /[\t"\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  return rows.map((r) => r.map(field).join('\t')).join('\n');
}

/** All worksheets that hold something, as text. */
export function workbook(buf: Buffer, only?: string): { name: string; text: string }[] {
  if (buf.length > 4 && buf.readUInt32BE(0) === 0xd0cf11e0) throw new UserError('This is an old .xls file or protected with a password. Open it in Excel and save it as .xlsx without a password.', '这是旧的 .xls 文件，或者设了密码。请在 Excel 里另存为不带密码的 .xlsx。');
  const out = (only ? [only] : xlsxSheetNames(buf)).map((n) => ({ name: n, text: sheetText(readXlsx(buf, n).rows) })).filter((s) => s.text.trim());
  if (!out.length) throw new UserError('The workbook is empty.', '工作簿是空的。');
  return out;
}
