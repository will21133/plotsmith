// Text measurement and simple label markup.
// Markup: x^2, x^{-1}, H_2O, k_{on}. A backslash escapes ^ and _.
// Widths use Helvetica / Times metrics, which Arial / Times New Roman match.

export type FontFamily = 'sans' | 'serif';

// Advance widths (1/1000 em) for characters 32..126
const HELV = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556,
  1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556,
  333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];
const TIMES = [
  250, 333, 408, 500, 500, 833, 778, 180, 333, 333, 500, 564, 250, 333, 250, 278, 500, 500, 500, 500, 500, 500, 500, 500, 500, 500, 278, 278, 564, 564, 564, 444,
  921, 722, 667, 667, 722, 611, 556, 722, 722, 333, 389, 722, 611, 889, 722, 722, 556, 722, 667, 556, 611, 722, 722, 944, 722, 722, 611, 333, 278, 333, 469, 500,
  333, 444, 500, 444, 500, 444, 333, 500, 500, 278, 278, 500, 278, 778, 500, 500, 500, 500, 333, 389, 278, 500, 500, 722, 500, 500, 444, 480, 200, 480, 541,
];

export function charWidth(ch: string, family: FontFamily): number {
  const c = ch.codePointAt(0)!;
  const table = family === 'serif' ? TIMES : HELV;
  if (c >= 32 && c <= 126) return table[c - 32];
  if (c === 0x2212 || c === 0xd7 || c === 0xb1) return family === 'serif' ? 564 : 584; // − × ±
  if (c === 0xb0) return 400; // °
  if (c === 0xb7 || c === 0x2009) return 278;
  if (c >= 0x2e80 || (c >= 0x1100 && c <= 0x11ff) || (c >= 0xff00 && c <= 0xffef)) return 1000; // CJK, full-width
  if (c >= 0x0370 && c <= 0x03ff) return family === 'serif' ? 520 : 570; // Greek
  return family === 'serif' ? 500 : 556;
}

export function textWidth(s: string, size: number, family: FontFamily): number {
  let w = 0;
  for (const ch of s) w += charWidth(ch, family);
  return (w / 1000) * size;
}

export interface Run {
  text: string;
  /** 0 normal, 1 superscript, −1 subscript */
  shift: 0 | 1 | -1;
}

/** Parse label markup into runs. */
export function parseMarkup(s: string): Run[] {
  const runs: Run[] = [];
  let buf = '';
  const flush = () => {
    if (buf) runs.push({ text: buf, shift: 0 });
    buf = '';
  };
  const chars = [...s];
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    if (ch === '\\' && (chars[i + 1] === '^' || chars[i + 1] === '_' || chars[i + 1] === '\\')) {
      buf += chars[i + 1];
      i++;
      continue;
    }
    if ((ch === '^' || ch === '_') && i + 1 < chars.length) {
      const shift = ch === '^' ? 1 : -1;
      let j = i + 1;
      let inner = '';
      if (chars[j] === '{') {
        const close = chars.indexOf('}', j);
        if (close < 0) {
          buf += ch;
          continue;
        }
        inner = chars.slice(j + 1, close).join('');
        j = close;
      } else {
        // A signed number, or a single character
        const m = chars.slice(j).join('').match(/^[−+-]?[0-9]+(\.[0-9]+)?/);
        if (m) {
          inner = m[0];
          j += [...m[0]].length - 1;
        } else {
          inner = chars[j];
        }
      }
      if (!inner) {
        buf += ch;
        continue;
      }
      flush();
      runs.push({ text: inner.replace(/-/g, '−'), shift: shift as 1 | -1 });
      i = j;
      continue;
    }
    buf += ch;
  }
  flush();
  return runs;
}

export const SCRIPT_SCALE = 0.7;

export interface PlacedRun {
  text: string;
  /** Offset along the baseline from the start of the text */
  dx: number;
  /** Baseline offset, positive = down (screen coordinates) */
  dy: number;
  size: number;
}

const isWide = (ch: string) => {
  const c = ch.codePointAt(0)!;
  return c >= 0x2e80 || (c >= 0x1100 && c <= 0x11ff) || (c >= 0xff00 && c <= 0xffef);
};

/** Split text where it changes between CJK and other scripts, so each piece gets its own font. */
export function splitScripts(s: string): string[] {
  const out: string[] = [];
  let cur = '';
  let wide: boolean | null = null;
  for (const ch of s) {
    // Spaces stay with the preceding text
    const w: boolean = /\s/.test(ch) && wide !== null ? wide : isWide(ch);
    if (wide !== null && w !== wide) {
      out.push(cur);
      cur = '';
    }
    cur += ch;
    wide = w;
  }
  if (cur) out.push(cur);
  return out;
}

/** Lay runs out left to right; returns the runs and the total width. */
export function layoutText(s: string, size: number, family: FontFamily): { runs: PlacedRun[]; width: number } {
  const runs: PlacedRun[] = [];
  let x = 0;
  for (const r of parseMarkup(s)) {
    const sz = r.shift ? size * SCRIPT_SCALE : size;
    const dy = r.shift === 1 ? -size * 0.38 : r.shift === -1 ? size * 0.2 : 0;
    for (const piece of splitScripts(r.text)) {
      runs.push({ text: piece, dx: x, dy, size: sz });
      x += textWidth(piece, sz, family);
    }
  }
  return { runs, width: x };
}

/** Plain text without markup, for accessibility and file names. */
export function plainText(s: string): string {
  return parseMarkup(s)
    .map((r) => r.text)
    .join('');
}
