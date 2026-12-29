// Several figures on one page, as A, B, C. Every figure keeps its own size, so letters and lines stay as large as they were chosen.
import type { Figure, PanelSpec, Project } from './model.ts';
import { MM, type PathCmd, type Prim, type Scene } from './scene.ts';
import { layoutText } from './text.ts';

const PT = 1 / MM;
export const members = (p: Project, f: Figure): Figure[] => (f.panels?.figures ?? []).flatMap((id) => p.figures.filter((x) => x.id === id && x.id !== f.id && !x.panels));
export const panelLabel = (i: number, style: PanelSpec['labels']) => {
  const c = String.fromCharCode(65 + (i % 26));
  return style === 'A' ? c : style === 'a' ? c.toLowerCase() : style === '(a)' ? `(${c.toLowerCase()})` : '';
};
/** Places in millimetres */
function grid(p: Project, f: Figure) {
  const s = f.panels!;
  const l = members(p, f);
  const n = Math.min(s.columns, Math.max(1, l.length));
  const head = s.labels === 'none' ? 0 : s.labelSize * 1.05 * PT;
  const rows = Math.ceil(l.length / n);
  const w = Array.from({ length: n }, (_, c) => Math.max(0, ...l.filter((_, i) => i % n === c).map((x) => x.width)));
  const h = Array.from({ length: rows }, (_, r) => Math.max(0, ...l.slice(r * n, r * n + n).map((x) => x.height)) + head);
  const sum = (a: number[], k: number) => a.slice(0, k).reduce((q, v) => q + v + s.gap, 0);
  return { list: l.map((x, i) => ({ f: x, x: sum(w, i % n), y: sum(h, Math.floor(i / n)) })), head, width: l.length ? sum(w, n) - s.gap : f.width, height: l.length ? sum(h, rows) - s.gap : f.height };
}
/** Size of a figure in mm; that of a page of panels follows from its parts. */
export function figureSize(p: Project, f: Figure): [number, number] {
  if (!f.panels) return [f.width, f.height];
  const g = grid(p, f);
  return [Math.round(g.width * 10) / 10, Math.round(g.height * 10) / 10];
}
const shift = (d: PathCmd[], dx: number, dy: number) => d.map((c) => c.map((v, i) => (i === 0 ? v : (v as number) + (i % 2 ? dx : dy)))) as PathCmd[];

export function renderPanels(p: Project, f: Figure, render: (f: Figure) => Scene): Scene {
  const g = grid(p, f);
  const s = f.panels!;
  const items: Prim[] = [];
  const warnings: Scene['warnings'] = [];
  const regions: Scene['regions'] = [];
  g.list.forEach(({ f: part, x, y }, i) => {
    const scene = render(part);
    const [dx, dy] = [x * MM, (y + g.head) * MM];
    const clipTo = { x: scene.clip.x + dx, y: scene.clip.y + dy, w: scene.clip.w, h: scene.clip.h };
    const name = panelLabel(i, s.labels) || String(i + 1);
    for (const q of scene.items) {
      const group = `${name} ${q.group ?? ''}`.trim();
      if (q.t === 'path') items.push({ ...q, d: shift(q.d, dx, dy), group, clipTo });
      else if (q.t === 'circle') items.push({ ...q, cx: q.cx + dx, cy: q.cy + dy, group, clipTo });
      else items.push({ ...q, x: q.x + dx, y: q.y + dy, group });
    }
    const label = panelLabel(i, s.labels);
    if (label) {
      const lay = layoutText(label, s.labelSize, part.fontFamily);
      items.push({ t: 'text', x: dx + s.labelSize * 0.15, y: y * MM + s.labelSize * 0.95, rot: 0, anchor: 'start', width: lay.width, runs: lay.runs, color: '#111111', family: part.fontFamily, group: `${name} label` });
    }
    regions.push({ kind: 'panel', id: part.id, x: dx, y: y * MM, w: part.width * MM, h: (part.height + g.head) * MM });
    for (const w of scene.warnings) warnings.push({ en: `${part.name}: ${w.en}`, zh: `${part.name}：${w.zh}` });
  });
  if (!g.list.length) warnings.push({ en: 'Choose the figures for this page.', zh: '请选择要拼在一起的图。' });
  const fonts = new Set(g.list.map((x) => `${x.f.fontFamily} ${x.f.fontSize}`));
  if (fonts.size > 1) warnings.push({ en: 'The figures have different fonts or font sizes.', zh: '这几张图的字体或字号不一样。' });
  const [W, H] = [g.width * MM, g.height * MM];
  return { width: W, height: H, clip: { x: 0, y: 0, w: W, h: H }, items, regions, warnings, fits: [], groups: [], comparison: null };
}
