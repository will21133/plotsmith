// Scene → SVG. Sizes are in millimetres; the viewBox is in points.
import { FONT_STACK, MM, type Prim, type Scene, type PathCmd } from './scene.ts';

const r2 = (v: number) => (Math.round(v * 100) / 100).toString();

export function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function pathData(d: PathCmd[]): string {
  return d
    .map((c) => {
      switch (c[0]) {
        case 'M':
        case 'L':
          return `${c[0]}${r2(c[1])} ${r2(c[2])}`;
        case 'C':
          return `C${c.slice(1).map((v) => r2(v as number)).join(' ')}`;
        case 'Z':
          return 'Z';
      }
    })
    .join('');
}

function prim(p: Prim): string {
  switch (p.t) {
    case 'path': {
      const a = [`d="${pathData(p.d)}"`, `fill="${p.fill ?? 'none'}"`];
      if (p.fill && p.fillOpacity !== undefined) a.push(`fill-opacity="${p.fillOpacity}"`);
      if (p.stroke && p.width > 0) {
        a.push(`stroke="${p.stroke}"`, `stroke-width="${r2(p.width)}"`);
        if (p.dash) a.push(`stroke-dasharray="${p.dash.map((v) => r2(v * Math.max(p.width, 0.5))).join(' ')}"`);
        if (p.cap && p.cap !== 'butt') a.push(`stroke-linecap="${p.cap}"`);
        if (p.join && p.join !== 'miter') a.push(`stroke-linejoin="${p.join}"`);
      }
      return `<path ${a.join(' ')}/>`;
    }
    case 'circle': {
      const a = [`cx="${r2(p.cx)}"`, `cy="${r2(p.cy)}"`, `r="${r2(p.r)}"`, `fill="${p.fill ?? 'none'}"`];
      if (p.stroke && p.width > 0) a.push(`stroke="${p.stroke}"`, `stroke-width="${r2(p.width)}"`);
      return `<circle ${a.join(' ')}/>`;
    }
    case 'text': {
      const tr = p.rot ? ` transform="rotate(${p.rot} ${r2(p.x)} ${r2(p.y)})"` : '';
      const base = p.runs[0]?.size ?? 8;
      const spans = p.runs
        .map((r) => `<tspan x="${r2(p.x + r.dx)}" y="${r2(p.y + r.dy)}"${r.size !== base ? ` font-size="${r2(r.size)}"` : ''}>${esc(r.text)}</tspan>`)
        .join('');
      return `<text font-family="${esc(FONT_STACK[p.family])}" font-size="${r2(base)}" fill="${p.color}" xml:space="preserve"${tr}>${spans}</text>`;
    }
  }
}

export interface SvgOptions {
  /** White background rectangle (default true) */
  background?: boolean;
  title?: string;
}

export function sceneToSvg(scene: Scene, opts: SvgOptions = {}): string {
  const { width: W, height: H, clip } = scene;
  const out: string[] = [];
  out.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${r2(W / MM)}mm" height="${r2(H / MM)}mm" viewBox="0 0 ${r2(W)} ${r2(H)}" version="1.1">`,
  );
  if (opts.title) out.push(`<title>${esc(opts.title)}</title>`);
  out.push(`<defs><clipPath id="plot"><rect x="${r2(clip.x)}" y="${r2(clip.y)}" width="${r2(clip.w)}" height="${r2(clip.h)}"/></clipPath></defs>`);
  if (opts.background !== false) out.push(`<rect width="100%" height="100%" fill="#FFFFFF"/>`);
  let inClip = false;
  for (const p of scene.items) {
    const c = p.t !== 'text' && !!p.clip;
    if (c !== inClip) {
      out.push(c ? '<g clip-path="url(#plot)">' : '</g>');
      inClip = c;
    }
    out.push(prim(p));
  }
  if (inClip) out.push('</g>');
  out.push('</svg>');
  return out.join('\n');
}
