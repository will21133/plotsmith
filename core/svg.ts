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

function prim(p: Prim, family?: string): string {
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
      const base = p.runs.find((r) => r.dy === 0)?.size ?? p.runs[0]?.size ?? 8;
      const anchor = p.anchor === 'start' ? '' : ` text-anchor="${p.anchor}"`;
      // A single plain run is one text element; mixed runs (super/subscripts, CJK) flow with relative shifts
      if (p.runs.length === 1 && p.runs[0].dy === 0 && p.runs[0].size === base) {
        return `<text x="${r2(p.x)}" y="${r2(p.y)}" font-size="${r2(base)}" fill="${p.color}"${p.family !== (family ?? p.family) ? ` font-family="${esc(FONT_STACK[p.family])}"` : ''}${anchor} xml:space="preserve"${tr}>${esc(p.runs[0].text)}</text>`;
      }
      let prev = 0;
      const spans = p.runs
        .map((r) => {
          const dy = r.dy - prev;
          prev = r.dy;
          return `<tspan${dy ? ` dy="${r2(dy)}"` : ''}${r.size !== base ? ` font-size="${r2(r.size)}"` : ''}>${esc(r.text)}</tspan>`;
        })
        .join('');
      return `<text x="${r2(p.x)}" y="${r2(p.y)}" font-size="${r2(base)}" fill="${p.color}"${p.family !== (family ?? p.family) ? ` font-family="${esc(FONT_STACK[p.family])}"` : ''}${anchor} xml:space="preserve"${tr}>${spans}</text>`;
    }
  }
}

export interface SvgOptions {
  /** White background rectangle (default true) */
  background?: boolean;
  title?: string;
  /** Prefix for element ids, so several figures can be combined in one drawing */
  id?: string;
}

const slug = (s: string) => s.replace(/[^A-Za-z0-9\u00C0-\uFFFF]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'layer';

export function sceneToSvg(scene: Scene, opts: SvgOptions = {}): string {
  const { width: W, height: H, clip } = scene;
  const out: string[] = [];
  out.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${r2(W / MM)}mm" height="${r2(H / MM)}mm" viewBox="0 0 ${r2(W)} ${r2(H)}" version="1.1" font-family="${esc(FONT_STACK[scene.items.find((i) => i.t === 'text')?.family ?? 'sans'] ?? FONT_STACK.sans)}">`,
  );
  if (opts.title) out.push(`<title>${esc(opts.title)}</title>`);
  const uid = slug(opts.id ?? Math.random().toString(36).slice(2, 8));
  const clipId = `plot-${uid}`;
  const main = scene.items.find((i) => i.t === 'text')?.family ?? 'sans';
  const clips = [clip];
  const clipOf = (p: Prim) => {
    if (p.t === 'text' || !p.clip) return -1;
    if (!p.clipTo) return 0;
    const k = clips.indexOf(p.clipTo);
    return k >= 0 ? k : clips.push(p.clipTo) - 1;
  };
  scene.items.forEach(clipOf);
  out.push(`<defs>${clips.map((c, k) => `<clipPath id="${clipId}${k || ''}"><rect x="${r2(c.x)}" y="${r2(c.y)}" width="${r2(c.w)}" height="${r2(c.h)}"/></clipPath>`).join('')}</defs>`);
  if (opts.background !== false) out.push(`<rect width="100%" height="100%" fill="#FFFFFF"/>`);
  // Named layers (grid, series …, axes, labels, legend) for editing in Illustrator or Inkscape
  let group: string | undefined;
  let inClip = -1;
  const used = new Map<string, number>();
  const open = (g: string) => {
    const base = `${slug(g)}-${uid}`;
    const k = (used.get(base) ?? 0) + 1;
    used.set(base, k);
    out.push(`<g id="${esc(k > 1 ? `${base}-${k}` : base)}">`);
  };
  for (const p of scene.items) {
    const c = clipOf(p);
    if (p.group !== group) {
      if (inClip >= 0) out.push('</g>');
      inClip = -1;
      if (group !== undefined) out.push('</g>');
      group = p.group;
      if (group !== undefined) open(group);
    }
    if (c !== inClip) {
      if (inClip >= 0) out.push('</g>');
      if (c >= 0) out.push(`<g clip-path="url(#${clipId}${c || ''})">`);
      inClip = c;
    }
    out.push(prim(p, main));
  }
  if (inClip >= 0) out.push('</g>');
  if (group !== undefined) out.push('</g>');
  out.push('</svg>');
  return out.join('\n');
}
