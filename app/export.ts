// Export a figure as SVG, PNG or PDF.
import { createRequire } from 'node:module';
import { findFigure, UserError, type Project } from '../core/model.ts';
import { renderFigure } from '../core/render.ts';
import { figureSize } from '../core/panels.ts';
import { sceneToSvg } from '../core/svg.ts';
import { sceneToPdf, systemFontFiles } from './pdf.ts';

const require = createRequire(import.meta.url);
let resvg: typeof import('@resvg/resvg-js') | null = null;
function Resvg() {
  resvg ??= require('@resvg/resvg-js') as typeof import('@resvg/resvg-js');
  return resvg.Resvg;
}

export type ExportFormat = 'svg' | 'png' | 'pdf';

let fontFiles: string[] | null = null;

export function svgToPng(svg: string, dpi: number, family: 'sans' | 'serif' = 'sans'): Buffer {
  const R = Resvg();
  // Loading only the fonts a figure can use is much faster than scanning every system font
  fontFiles ??= systemFontFiles();
  const r = new R(svg, {
    // The SVG size is in mm, which resvg converts at 96 px per inch
    fitTo: { mode: 'zoom', value: dpi / 96 },
    font: fontFiles.length
      ? { fontFiles, loadSystemFonts: false, defaultFontFamily: family === 'serif' ? 'Times New Roman' : 'Arial' }
      : { loadSystemFonts: true, defaultFontFamily: family === 'serif' ? 'Times New Roman' : 'Arial' },
    background: '#ffffff',
  });
  return r.render().asPng();
}

/** Add a pHYs chunk so image programs and journals see the intended DPI. */
export function setPngDpi(png: Buffer, dpi: number): Buffer {
  const ppm = Math.round(dpi / 0.0254);
  const data = Buffer.alloc(9);
  data.writeUInt32BE(ppm, 0);
  data.writeUInt32BE(ppm, 4);
  data[8] = 1;
  const type = Buffer.from('pHYs', 'latin1');
  const len = Buffer.alloc(4);
  len.writeUInt32BE(9);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([type, data])));
  const chunk = Buffer.concat([len, type, data, crc]);
  // Insert right after IHDR (8-byte signature + 25-byte IHDR chunk), replacing any existing pHYs
  let rest = png.subarray(33);
  const out: Buffer[] = [png.subarray(0, 33), chunk];
  let o = 0;
  while (o < rest.length) {
    const l = rest.readUInt32BE(o);
    const t = rest.toString('latin1', o + 4, o + 8);
    const end = o + 12 + l;
    if (t !== 'pHYs') out.push(rest.subarray(o, end));
    o = end;
  }
  rest = Buffer.alloc(0);
  return Buffer.concat(out);
}

let table: number[] | null = null;
function crc32(buf: Buffer): number {
  if (!table) {
    table = [];
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c >>> 0;
    }
  }
  let r = 0xffffffff;
  for (const b of buf) r = table[(r ^ b) & 0xff] ^ (r >>> 8);
  return (r ^ 0xffffffff) >>> 0;
}

export function exportFigure(p: Project, figureRef: string, format: ExportFormat, opts: { dpi?: number; lang?: 'en' | 'zh' } = {}): { data: Buffer | string; mime: string; ext: string; warnings: { en: string; zh: string }[] } {
  const f = findFigure(p, figureRef);
  const scene = renderFigure(p, f, { lang: opts.lang });
  switch (format) {
    case 'svg':
      return { data: sceneToSvg(scene, { title: f.name, id: f.id }), mime: 'image/svg+xml', ext: 'svg', warnings: scene.warnings };
    case 'png': {
      const dpi = Math.max(72, Math.min(1200, Math.round(opts.dpi ?? 300)));
      const [mmW, mmH] = figureSize(p, f);
      const px = (mmW / 25.4) * dpi * ((mmH / 25.4) * dpi);
      if (px > 120e6) throw new UserError('The image would be too large. Lower the DPI or the figure size.', '图片太大，请降低分辨率或缩小图的尺寸。');
      return { data: setPngDpi(svgToPng(sceneToSvg(scene), dpi, f.fontFamily), dpi), mime: 'image/png', ext: 'png', warnings: scene.warnings };
    }
    case 'pdf':
      return { data: sceneToPdf(scene, { title: f.name }), mime: 'application/pdf', ext: 'pdf', warnings: scene.warnings };
    default:
      throw new UserError('Unknown format. Use svg, png or pdf.', '不支持的格式，请使用 svg、png 或 pdf。');
  }
}
