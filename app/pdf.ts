// Scene → vector PDF. Text is drawn as glyph outlines read from system fonts
// (Arial / Times New Roman, with CJK fallbacks), so the PDF matches the preview and
// needs no embedded font. If no usable font is found, Latin text falls back to the
// PDF standard fonts.
import { readFileSync, existsSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { join } from 'node:path';
import { TrueTypeFont } from '../core/ttf.ts';
import type { Scene, Prim, PathCmd } from '../core/scene.ts';
import { charWidth, type FontFamily } from '../core/text.ts';

type Cand = [string, number];

function candidates(family: FontFamily): Cand[] {
  const win = process.env.WINDIR || 'C:\\Windows';
  const wf = (f: string) => join(win, 'Fonts', f);
  const mac = '/System/Library/Fonts';
  const sup = `${mac}/Supplemental`;
  const latin: Cand[] =
    family === 'serif'
      ? [[`${sup}/Times New Roman.ttf`, 0], [wf('times.ttf'), 0], ['/usr/share/fonts/truetype/liberation/LiberationSerif-Regular.ttf', 0], ['/usr/share/fonts/liberation/LiberationSerif-Regular.ttf', 0]]
      : [[`${sup}/Arial.ttf`, 0], [wf('arial.ttf'), 0], ['/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf', 0], ['/usr/share/fonts/liberation/LiberationSans-Regular.ttf', 0]];
  const cjk: Cand[] =
    family === 'serif'
      ? [[`${sup}/Songti.ttc`, 0], [wf('simsun.ttc'), 0], [`${mac}/STHeiti Light.ttc`, 0], [wf('msyh.ttc'), 0], ['/usr/share/fonts/truetype/wqy/wqy-microhei.ttc', 0]]
      : [[`${mac}/STHeiti Light.ttc`, 0], [wf('msyh.ttc'), 0], [wf('msyh.ttf'), 0], [wf('simhei.ttf'), 0], [`${sup}/Songti.ttc`, 0], ['/usr/share/fonts/truetype/wqy/wqy-microhei.ttc', 0]];
  const extra: Cand[] = [[`${sup}/Arial Unicode.ttf`, 0], [wf('seguisym.ttf'), 0], [wf('YuGothR.ttc'), 0], [wf('malgun.ttf'), 0], [`${mac}/AppleSDGothicNeo.ttc`, 0]];
  return [...latin, ...cjk, ...extra];
}

/** Existing font files for PNG rendering: both families plus CJK fallbacks. */
export function systemFontFiles(): string[] {
  const seen = new Set<string>();
  for (const fam of ['sans', 'serif'] as const) for (const [path] of candidates(fam)) if (!seen.has(path) && existsSync(path)) seen.add(path);
  return [...seen];
}

const fontCache = new Map<string, TrueTypeFont | null>();
/** Weight word of a face name, e.g. "Bold" in "Arial Bold" or "黑體" in "宋體-簡 黑體". */
const weightOf = (name: string) => name.trim().split(/\s+/).pop() ?? '';
const HEAVY = /^(bold|black|heavy|medium|semibold|demibold|粗體|粗体|黑體|黑体|中黑)$/i;
const REGULAR = /^(regular|light|book|標準體|标准体|細體|细体|常規體|常规体)$/i;

function loadFont([path, index]: Cand): TrueTypeFont | null {
  const key = `${path}#${index}`;
  if (fontCache.has(key)) return fontCache.get(key)!;
  let f: TrueTypeFont | null = null;
  try {
    if (existsSync(path)) {
      const bytes = new Uint8Array(readFileSync(path));
      f = new TrueTypeFont(bytes, index);
      // In a collection (.ttc), use a regular face rather than bold or black
      if (/\.ttc$/i.test(path) && HEAVY.test(weightOf(f.fullName))) {
        let fallback: TrueTypeFont | null = null;
        for (let i = 0; i < 16; i++) {
          let g: TrueTypeFont;
          try {
            g = new TrueTypeFont(bytes, i);
          } catch {
            break;
          }
          if (REGULAR.test(weightOf(g.fullName))) {
            f = g;
            fallback = null;
            break;
          }
          if (!fallback && !HEAVY.test(weightOf(g.fullName))) fallback = g;
        }
        if (fallback) f = fallback;
      }
    }
  } catch {
    f = null;
  }
  fontCache.set(key, f);
  return f;
}

/** Fonts for a family, loaded lazily in fallback order. */
class FontChain {
  private loaded: (TrueTypeFont | null)[] = [];
  private cands: Cand[];
  constructor(family: FontFamily) {
    this.cands = candidates(family);
  }
  private at(i: number) {
    if (this.loaded[i] === undefined) this.loaded[i] = loadFont(this.cands[i]);
    return this.loaded[i];
  }
  find(cp: number): TrueTypeFont | null {
    for (let i = 0; i < this.cands.length; i++) {
      const f = this.at(i);
      if (f && f.has(cp)) return f;
    }
    return null;
  }
}

const n = (v: number) => {
  const r = Math.round(v * 1000) / 1000;
  return Object.is(r, -0) ? '0' : String(r);
};

function rgb(hex: string): string {
  const v = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  return v.map((x) => n(x)).join(' ');
}

const WIN_ANSI_EXTRA: Record<number, number> = { 0x2212: 0x2d, 0x2013: 0x96, 0x2014: 0x97, 0x2022: 0x95, 0x2026: 0x85, 0x2018: 0x91, 0x2019: 0x92, 0x201c: 0x93, 0x201d: 0x94 };
function winAnsi(cp: number): number | null {
  if ((cp >= 32 && cp <= 126) || (cp >= 0xa0 && cp <= 0xff)) return cp;
  return WIN_ANSI_EXTRA[cp] ?? null;
}
function pdfString(bytes: number[]): string {
  return '(' + bytes.map((b) => (b === 0x28 || b === 0x29 || b === 0x5c ? '\\' + String.fromCharCode(b) : b < 32 || b > 126 ? '\\' + b.toString(8).padStart(3, '0') : String.fromCharCode(b))).join('') + ')';
}

function pathOps(d: PathCmd[]): string {
  return d
    .map((c) => {
      switch (c[0]) {
        case 'M':
          return `${n(c[1])} ${n(c[2])} m`;
        case 'L':
          return `${n(c[1])} ${n(c[2])} l`;
        case 'C':
          return `${n(c[1])} ${n(c[2])} ${n(c[3])} ${n(c[4])} ${n(c[5])} ${n(c[6])} c`;
        case 'Z':
          return 'h';
      }
    })
    .join('\n');
}

export interface PdfOptions {
  title?: string;
  /** Override font lookup (tests). */
  noSystemFonts?: boolean;
}

export function sceneToPdf(scene: Scene, opts: PdfOptions = {}): Buffer {
  const W = scene.width;
  const H = scene.height;
  const ops: string[] = [];
  const alphas = new Map<number, string>();
  const chains: Partial<Record<FontFamily, FontChain>> = {};
  const usedStd = new Set<'F1' | 'F2'>();
  const chain = (f: FontFamily) => (chains[f] ??= new FontChain(f));

  ops.push(`1 0 0 -1 0 ${n(H)} cm`);
  ops.push('1 1 1 rg', `0 0 ${n(W)} ${n(H)} re f`);
  const clip = scene.clip;
  let inClip: typeof clip | null = null;

  const drawPrim = (p: Prim) => {
    if (p.t === 'path' || p.t === 'circle') {
      const fill = p.fill;
      const stroke = p.stroke && p.width > 0 ? p.stroke : null;
      if (!fill && !stroke) return;
      const shape = p.t === 'path' ? pathOps(p.d) : circleOps(p.cx, p.cy, p.r);
      const pre: string[] = [];
      if (stroke) {
        pre.push(`${rgb(stroke)} RG`, `${n(p.width)} w`);
        const cap = p.t === 'path' ? p.cap : undefined;
        const join = p.t === 'path' ? p.join : undefined;
        pre.push(`${cap === 'round' ? 1 : cap === 'square' ? 2 : 0} J`, `${join === 'round' ? 1 : 0} j`);
        const dash = p.t === 'path' ? p.dash : undefined;
        pre.push(dash ? `[${dash.map((v) => n(v * Math.max(p.width, 0.5))).join(' ')}] 0 d` : '[] 0 d');
      }
      const opacity = p.t === 'path' ? p.fillOpacity : undefined;
      if (fill && opacity !== undefined && opacity < 1) {
        // Fill with transparency, then stroke separately at full opacity
        let gs = alphas.get(opacity);
        if (!gs) {
          gs = `GS${alphas.size + 1}`;
          alphas.set(opacity, gs);
        }
        ops.push('q', `/${gs} gs`, `${rgb(fill)} rg`, shape, 'f', 'Q');
        if (stroke) ops.push(...pre, shape, 'S');
        return;
      }
      if (fill) pre.push(`${rgb(fill)} rg`);
      ops.push(...pre, shape, fill && stroke ? 'B' : fill ? 'f' : 'S');
      return;
    }
    // Text
    const t = p;
    ops.push('q', `${rgb(t.color)} rg`);
    if (t.rot) {
      const a = (t.rot * Math.PI) / 180;
      ops.push(`${n(Math.cos(a))} ${n(Math.sin(a))} ${n(-Math.sin(a))} ${n(Math.cos(a))} ${n(t.x)} ${n(t.y)} cm`);
    } else ops.push(`1 0 0 1 ${n(t.x)} ${n(t.y)} cm`);
    // Measure with the real glyphs, then place: runs flow one after another from the anchor
    const advance = (ch: string, size: number) => {
      const cp = ch.codePointAt(0)!;
      const font = opts.noSystemFonts ? null : chain(t.family).find(cp);
      return font ? (font.advance(font.glyphIndex(cp)) * size) / font.unitsPerEm : (charWidth(ch, t.family) * size) / 1000;
    };
    let total = 0;
    for (const r of t.runs) for (const ch of r.text) total += advance(ch, r.size);
    let pen = t.anchor === 'middle' ? -total / 2 : t.anchor === 'end' ? -total : 0;
    for (const r of t.runs) {
      for (const ch of r.text) {
        const cp = ch.codePointAt(0)!;
        const font = opts.noSystemFonts ? null : chain(t.family).find(cp);
        if (font) {
          const g = font.glyph(font.glyphIndex(cp));
          const k = r.size / font.unitsPerEm;
          if (g.path.length) {
            const parts: string[] = [];
            let cx = 0;
            let cy = 0;
            const X = (x: number) => pen + x * k;
            const Y = (y: number) => r.dy - y * k;
            for (const c of g.path) {
              if (c[0] === 'M') {
                parts.push(`${n(X(c[1]))} ${n(Y(c[2]))} m`);
                [cx, cy] = [c[1], c[2]];
              } else if (c[0] === 'L') {
                parts.push(`${n(X(c[1]))} ${n(Y(c[2]))} l`);
                [cx, cy] = [c[1], c[2]];
              } else if (c[0] === 'Q') {
                const [qx, qy, ex, ey] = [c[1], c[2], c[3], c[4]];
                const c1x = cx + (2 / 3) * (qx - cx);
                const c1y = cy + (2 / 3) * (qy - cy);
                const c2x = ex + (2 / 3) * (qx - ex);
                const c2y = ey + (2 / 3) * (qy - ey);
                parts.push(`${n(X(c1x))} ${n(Y(c1y))} ${n(X(c2x))} ${n(Y(c2y))} ${n(X(ex))} ${n(Y(ey))} c`);
                [cx, cy] = [ex, ey];
              } else parts.push('h');
            }
            ops.push(parts.join('\n'), 'f');
          }
          pen += g.advance * k;
        } else {
          const code = winAnsi(cp);
          const F = t.family === 'serif' ? 'F2' : 'F1';
          if (code !== null) {
            usedStd.add(F);
            ops.push('BT', `/${F} ${n(r.size)} Tf`, `1 0 0 -1 ${n(pen)} ${n(r.dy)} Tm`, `${pdfString([code])} Tj`, 'ET');
          }
          pen += (charWidth(ch, t.family) * r.size) / 1000;
        }
      }
    }
    ops.push('Q');
  };

  for (const p of scene.items) {
    const c = p.t !== 'text' && p.clip ? (p.clipTo ?? clip) : null;
    if (c !== inClip) {
      if (inClip) ops.push('Q');
      if (c) ops.push(`q ${n(c.x)} ${n(c.y)} ${n(c.w)} ${n(c.h)} re W n`);
      inClip = c;
    }
    drawPrim(p);
  }
  if (inClip) ops.push('Q');

  const content = deflateSync(Buffer.from(ops.join('\n'), 'latin1'));
  // Objects
  const objs: (string | Buffer)[] = [];
  const add = (o: string | Buffer) => (objs.push(o), objs.length);
  const catalog = add('');
  const pages = add('');
  const page = add('');
  const contents = add(Buffer.concat([Buffer.from(`<< /Length ${content.length} /Filter /FlateDecode >>\nstream\n`, 'latin1'), content, Buffer.from('\nendstream', 'latin1')]));
  const fonts: string[] = [];
  if (usedStd.has('F1')) fonts.push(`/F1 ${add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>')} 0 R`);
  if (usedStd.has('F2')) fonts.push(`/F2 ${add('<< /Type /Font /Subtype /Type1 /BaseFont /Times-Roman /Encoding /WinAnsiEncoding >>')} 0 R`);
  const gs = [...alphas].map(([a, name]) => `/${name} ${add(`<< /Type /ExtGState /ca ${n(a)} >>`)} 0 R`);
  const title = opts.title ? utf16(opts.title) : '';
  const info = add(`<< /Producer (Plotsmith)${title ? ` /Title ${title}` : ''} >>`);
  objs[catalog - 1] = `<< /Type /Catalog /Pages ${pages} 0 R >>`;
  objs[pages - 1] = `<< /Type /Pages /Kids [${page} 0 R] /Count 1 >>`;
  const res = `<< ${fonts.length ? `/Font << ${fonts.join(' ')} >> ` : ''}${gs.length ? `/ExtGState << ${gs.join(' ')} >> ` : ''}>>`;
  objs[page - 1] = `<< /Type /Page /Parent ${pages} 0 R /MediaBox [0 0 ${n(W)} ${n(H)}] /Resources ${res} /Contents ${contents} 0 R >>`;

  const chunks: Buffer[] = [Buffer.from('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n', 'latin1')];
  let offset = chunks[0].length;
  const xref: number[] = [];
  objs.forEach((o, i) => {
    xref.push(offset);
    const body = typeof o === 'string' ? Buffer.from(o, 'latin1') : o;
    const b = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`, 'latin1'), body, Buffer.from('\nendobj\n', 'latin1')]);
    chunks.push(b);
    offset += b.length;
  });
  const xrefStart = offset;
  let tail = `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (const x of xref) tail += `${String(x).padStart(10, '0')} 00000 n \n`;
  tail += `trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R /Info ${info} 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  chunks.push(Buffer.from(tail, 'latin1'));
  return Buffer.concat(chunks);
}

function circleOps(cx: number, cy: number, r: number): string {
  const k = 0.5522847498 * r;
  return [
    `${n(cx + r)} ${n(cy)} m`,
    `${n(cx + r)} ${n(cy + k)} ${n(cx + k)} ${n(cy + r)} ${n(cx)} ${n(cy + r)} c`,
    `${n(cx - k)} ${n(cy + r)} ${n(cx - r)} ${n(cy + k)} ${n(cx - r)} ${n(cy)} c`,
    `${n(cx - r)} ${n(cy - k)} ${n(cx - k)} ${n(cy - r)} ${n(cx)} ${n(cy - r)} c`,
    `${n(cx + k)} ${n(cy - r)} ${n(cx + r)} ${n(cy - k)} ${n(cx + r)} ${n(cy)} c`,
    'h',
  ].join('\n');
}

/** PDF text string in UTF-16BE with BOM (for the document title). */
function utf16(s: string): string {
  const bytes = [0xfe, 0xff];
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    bytes.push(c >> 8, c & 0xff);
  }
  return '<' + bytes.map((b) => b.toString(16).padStart(2, '0')).join('') + '>';
}
