// Numbers as people and programs write them: 1,234.5 · 1.234,5 · 12% · $3.50 · −5 · ２．５ · 1.2×10^3 · #N/A.
// A comma can be a decimal mark or a thousands separator. That is decided once for a whole table, never cell by cell.
import type { Cell } from './model.ts';

export type CommaMeans = 'decimal' | 'thousands' | 'unclear';
export interface NumberStyle {
  comma: CommaMeans;
  /** A point separates thousands (1.234,5) */
  pointGroups: boolean;
  /** Only cells like 1,234 were seen: reading them as thousands is a guess worth telling */
  guessed: boolean;
}
export const PLAIN: NumberStyle = { comma: 'thousands', pointGroups: false, guessed: false };

const GROUPS = /^\d{1,3}(,\d{3})+$/;
const SPACE = '[ \\u00a0\\u202f\\u2009\'’]';
const SPACED = new RegExp(`^\\d{1,3}(${SPACE}\\d{3})+(?![\\d])`);
const EMPTY = /^(nan|na|n\/a|-|--|—|[+-]?(inf|infinity|∞)|-?nan\(ind\)|-?1\.#(inf|ind|qnan)\d*)$/i;
/** #N/A, #DIV/0!, #VALUE! … and the names other languages use (#WERT!, #NV), or a column that was too narrow (####) */
const SHEET_ERROR = /^#(N\/A|NV|DIV\/0!|[A-ZÄÖÜÉÈ0-9_/]+[!?]|#+)$/i;
const SUPER: Record<string, string> = { '⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4', '⁵': '5', '⁶': '6', '⁷': '7', '⁸': '8', '⁹': '9', '⁻': '-', '⁺': '+' };

/** Full-width characters, the real minus sign and odd spaces become their plain forms */
function plain(raw: string): string {
  let s = raw.trim();
  if (/[\uff01-\uff5e]/.test(s)) s = s.replace(/[\uff01-\uff5e]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
  if (/^[−–﹣]\s?(?=[\d.,$€£¥￥₩₹])/.test(s)) s = `-${s.slice(1).trimStart()}`;
  return s.replace(/([eE^])−/g, '$1-');
}

/** Digits with their separators, without sign, unit or exponent. Returns null when it is no number in this style. */
function mantissa(s: string, st: NumberStyle): number | null {
  if (/^(\d+\.?\d*|\.\d+)$/.test(s)) {
    if (st.pointGroups && /^\d{1,3}(\.\d{3})+$/.test(s)) return Number(s.replace(/\./g, ''));
    return Number(s);
  }
  if (SPACED.test(s)) {
    const t = s.replace(new RegExp(SPACE, 'g'), '');
    return /^\d+$/.test(t) ? Number(t) : /^\d+[.,]\d+$/.test(t) ? Number(t.replace(',', '.')) : null;
  }
  // Both marks: the last one is the decimal mark, whatever the rest of the table does
  if (/^\d{1,3}(,\d{3})+\.\d*$/.test(s)) return Number(s.replace(/,/g, ''));
  if (/^\d{1,3}(\.\d{3})+,\d+$/.test(s)) return Number(s.replace(/\./g, '').replace(',', '.'));
  // 1.234.567, but not the address 192.168.100.200
  if (/^\d{1,3}(\.\d{3}){2,}$/.test(s)) return s.split('.').length === 4 && s.split('.').every((p) => Number(p) < 256) ? null : Number(s.replace(/\./g, ''));
  if (/^\d{1,3}(,\d{3}){2,}$/.test(s)) return Number(s.replace(/,/g, ''));
  if (GROUPS.test(s)) return st.comma === 'thousands' ? Number(s.replace(/,/g, '')) : st.comma === 'decimal' ? Number(s.replace(',', '.')) : null;
  if (/^\d*,\d+$/.test(s)) return Number(s.replace(',', '.'));
  return null;
}

/** A number without any unit, or null */
export function readNumber(raw: string, st: NumberStyle = PLAIN): number | null {
  const s = plain(raw);
  const m = s.match(/^([+-]?)\s?(.+?)(?:[eE]([+-]?\d+)|\s*[×xX*·]\s*10\s*(?:\^|\*\*)\s*\(?\s*([+-]?\d+)\s*\)?|\s*[×xX*·]\s*10([⁻⁺]?[⁰¹²³⁴-⁹]+))?$/);
  if (!m) return null;
  let v: number | null;
  const alone = m[2].match(/^10(?:\^\(?([+-]?\d+)\)?|([⁻⁺]?[⁰¹²³⁴-⁹]+))$/);
  if (alone && !m[3] && !m[4] && !m[5]) v = 10 ** Number(alone[1] ?? [...alone[2]].map((c) => SUPER[c]).join(''));
  // Nobody groups thousands in front of an exponent: 1.234E+03 is 1234 in every table
  else v = mantissa(m[2], m[3] || m[4] || m[5] ? { ...st, pointGroups: false } : st);
  if (v === null) return null;
  const e = m[3] ?? m[4] ?? (m[5] ? [...m[5]].map((c) => SUPER[c]).join('') : '');
  // Through text, so that 1.2×10^3 is exactly 1200
  if (e) v = Number(`${v}e${Number(e)}`);
  if (m[1] === '-') v = -v;
  return Number.isFinite(v) ? v : null;
}

const CURRENCY = /^([+-]?)\s*(US\$|HK\$|A\$|C\$|NT\$|[$€£¥₩₹₽]|RMB|CNY|USD|EUR|GBP|JPY)\s*(.+)$/i;
const CURRENCY_AFTER = /^(.+?)\s*([$€£¥₩₹₽]|元|円|RMB|CNY|USD|EUR|GBP|JPY)$/i;

const DRESS = /^[+-]?\s*(US\$|HK\$|A\$|C\$|NT\$|[$€£¥￥₩₹₽]|RMB|CNY|USD|EUR|GBP|JPY)?\s*[+-]?/i;
const DRESS_AFTER = /(\s*(%|[$€£¥￥₩₹₽]|元|円|RMB|CNY|USD|EUR|GBP|JPY)|[eE][+-]?\d+|\s*[×xX*·]\s*10.*)$/i;

/** A number that carries a percent sign or a currency */
export function readWithUnit(raw: string, st: NumberStyle = PLAIN): { v: number; unit: string } | null {
  const s = plain(raw).replace('￥', '¥');
  const p = s.match(/^(.+?)\s*%$/);
  if (p) {
    const v = readNumber(p[1], st);
    return v === null ? null : { v, unit: '%' };
  }
  const a = s.match(CURRENCY);
  if (a) {
    const v = readNumber(a[1] + a[3], st);
    return v === null ? null : { v, unit: a[2].toUpperCase() };
  }
  const b = s.match(CURRENCY_AFTER);
  if (b) {
    const v = readNumber(b[1], st);
    return v === null ? null : { v, unit: b[2].toUpperCase() };
  }
  return null;
}

/** Nothing was measured here: an empty cell, NaN, infinity, or an error of the spreadsheet */
export function isMissing(raw: string): boolean {
  const s = raw.trim();
  if (s === '' || EMPTY.test(s.replace('−', '-')) || SHEET_ERROR.test(s)) return true;
  // Too large for any number: 1e400
  return /^[+-]?(\d+\.?\d*|\.\d+)[eE]\+?\d{3,}$/.test(s) && !Number.isFinite(Number(s));
}

const EXACT = /^-?\d+\.\d+e0$/;
/**
 * A number that is already known, such as a number cell of an Excel file, written so that it is read back as this very number.
 * Plain "1.234" would be 1234 beside a text like "1.234,5". It says nothing about how the texts in the table are written.
 */
export const exactNumber = (v: number): string => (/^-?\d+\.\d+$/.test(String(v)) ? `${v}e0` : String(v));
/** The same number as people write it, for headings */
export const withoutExactMark = (s: string): string => (EXACT.test(s) ? s.slice(0, -2) : s);

/** The text of a worksheet as it is shown to people */
export const readable = (text: string): string => text.replace(/(^|[\t\n])(-?\d+\.\d+)e0(?=[\t\n]|$)/g, '$1$2');

/** Looks at all cells and decides what a comma and a point mean in this table. */
export function numberStyle(cells: Iterable<string>, semicolons = false): NumberStyle {
  let commaDecimal = 0;
  let commaGroups = 0;
  let pointDecimal = 0;
  let pointGroups = 0;
  let either = 0;
  for (const raw of cells) {
    if (!/\d/.test(raw) || !/[.,．，]/.test(raw) || EXACT.test(raw)) continue;
    // Only numbers count: not "(3,4)" or "fig. 1,2"
    const s = plain(raw).replace(DRESS, '').replace(DRESS_AFTER, '');
    if (!/^[\d.,]+$/.test(s)) continue;
    if (/^\d{1,3}(,\d{3})+\.\d+$/.test(s) || /^\d{1,3}(,\d{3}){2,}$/.test(s)) commaGroups++;
    else if (/^\d{1,3}(\.\d{3})+,\d+$/.test(s)) commaDecimal++, pointGroups++;
    else if (/^\d{1,3}(\.\d{3}){2,}$/.test(s)) pointGroups++;
    else if (GROUPS.test(s)) /^0/.test(s) ? commaDecimal++ : either++;
    else if (/^\d*,\d+$/.test(s)) commaDecimal++;
    else if (/^\d*\.\d+$/.test(s) && !/^[1-9]\d{0,2}\.\d{3}$/.test(s)) pointDecimal++;
  }
  // Contradicting cells: then only what is clear by itself is read as a number
  if (commaDecimal && commaGroups) return { comma: 'unclear', pointGroups: false, guessed: false };
  if (commaDecimal) return { comma: 'decimal', pointGroups: !pointDecimal, guessed: false };
  if (commaGroups || pointDecimal) return { comma: 'thousands', pointGroups: false, guessed: false };
  if (semicolons && either) return { comma: 'decimal', pointGroups: false, guessed: true };
  return { comma: 'thousands', pointGroups: pointGroups > 0, guessed: either > 0 };
}

export function readCell(raw: string, st: NumberStyle): Cell {
  if (isMissing(raw)) return null;
  return readNumber(raw, st) ?? raw.trim();
}

/** Reads a column. If every cell carries the same sign (%, $, €), the sign becomes the unit. */
export function readColumn(raw: string[], table: NumberStyle): { values: Cell[]; unit: string } {
  let st = table;
  if (st.comma === 'unclear') {
    // The table contradicts itself, but this column alone may be clear
    const own = numberStyle(raw);
    if (!own.guessed) st = own;
  }
  let unit = '';
  const values: Cell[] = [];
  for (const r of raw) {
    if (isMissing(r)) {
      values.push(null);
      continue;
    }
    const u = readWithUnit(r, st);
    if (!u || (unit && u.unit !== unit)) return { values: raw.map((x) => readCell(x, st)), unit: '' };
    unit = u.unit;
    values.push(u.v);
  }
  return { values, unit };
}

/** Counts as a number when headers are told from data */
export const looksNumeric = (raw: string, st: NumberStyle): boolean => !isMissing(raw) && (readNumber(raw, st) !== null || readWithUnit(raw, st) !== null);

/**
 * Whether bytes that are no UTF-8 are Chinese (GB18030) rather than Western European (Windows-1252).
 * Chinese characters are pairs of high bytes, often several in a row; in European words a high byte mostly stands alone among ASCII letters.
 */
export function looksChinese(b: Uint8Array): boolean {
  const letter = (c: number | undefined) => c !== undefined && ((c >= 65 && c <= 90) || (c >= 97 && c <= 122));
  let chinese = 0;
  let western = 0;
  const n = Math.min(b.length, 200_000);
  for (let i = 0; i < n; i++) {
    if (b[i] < 0x80) continue;
    let j = i;
    while (j < b.length && b[j] >= 0x80) j++;
    const [x, y] = [b[i], b[i + 1]];
    const before = letter(b[i - 1]);
    const after = letter(b[j]);
    // Three and more in a row do not occur in European words
    if (j - i > 2) chinese += (j - i) >> 1;
    // One alone: é. Before a sign such as _ it may also be the first half of a rare Chinese character
    else if (j - i === 1) western += b[j] >= 0x40 && b[j] <= 0x7e && !after ? 0 : 1;
    // Two accented letters inside a word, a doubled one at its end, or "¡Él": HÄÄT, SÄÄ
    else if ((before && after) || ((before || after) && x === y) || (x === 0xa1 && after && [0xc1, 0xc9, 0xcd, 0xd3, 0xda].includes(y))) western++;
    // Punctuation, Greek and the 3755 common characters
    else if (y >= 0xa1 && ((x >= 0xa1 && x <= 0xa9) || (x >= 0xb0 && x <= 0xd7))) chinese++;
    // Rare characters next to a letter look like two accented letters: pää
    else if (before || after) western++;
    else chinese++;
    i = j;
  }
  return chinese > 0 && chinese >= western && !new TextDecoder('gb18030').decode(b.subarray(0, n)).slice(0, -2).includes('\ufffd');
}

/** The bytes of a text file. Excel writes "Unicode text" as UTF-16, and CSV in the code page of the country. */
export function decodeText(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder(looksChinese(bytes) ? 'gb18030' : 'windows-1252').decode(bytes);
  }
}

/** A picture, a program or a real Excel file that only bears the name of a text file */
export function isBinary(text: string): boolean {
  if (/^(PK\x03\x04|\x89PNG|.?PNG\r\n\x1a|%PDF-|GIF8)/.test(text)) return true;
  const n = Math.min(text.length, 8000);
  let odd = 0;
  for (let i = 0; i < n; i++) {
    const c = text.charCodeAt(i);
    if (c < 9 || (c > 13 && c < 32) || c === 0xfffd) odd++;
  }
  return odd >= 4 && odd > n * 0.005;
}
