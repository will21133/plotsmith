// Heat map: the numbers of a table as colours, or the correlations between its columns.
import { isTextColumn, num, rowCount, type Column, type Figure, type HeatmapSpec, type Project } from './model.ts';
import { linearTicks } from './scale.ts';
import { layoutText } from './text.ts';
import { MM, type PathCmd, type Prim, type Region, type Scene } from './scene.ts';
import { pt } from './dist.ts';
import { stars } from './compare.ts';
import { literal } from './render.ts';
import { cluster, flip, standardise, treeOf, type Tree } from './cluster.ts';

const RAMPS = {
  viridis: ['#440154', '#482878', '#3E4A89', '#31688E', '#26828E', '#1F9E89', '#35B779', '#6DCD59', '#B4DE2C', '#FDE725'],
  blues: ['#F7FBFF', '#DEEBF7', '#C6DBEF', '#9ECAE1', '#6BAED6', '#4292C6', '#2171B5', '#08519C', '#08306B'],
  redblue: ['#2166AC', '#4393C3', '#92C5DE', '#D1E5F0', '#F7F7F7', '#FDDBC7', '#F4A582', '#D6604D', '#B2182B'],
};
const rgb = (c: string) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
export function rampColor(name: keyof typeof RAMPS, t: number): string {
  const r = RAMPS[name];
  const f = Math.max(0, Math.min(1, t)) * (r.length - 1);
  const k = Math.min(r.length - 2, Math.floor(f));
  const [a, b] = [rgb(r[k]), rgb(r[k + 1])];
  return '#' + a.map((v, i) => Math.round(v + (b[i] - v) * (f - k)).toString(16).padStart(2, '0')).join('').toUpperCase();
}
/** Black or white, whichever reads better on the colour */
const inkOn = (c: string) => { const [r, g, b] = rgb(c).map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.32 ? '#1A1A1A' : '#FFFFFF'; };

const ranks = (v: number[]) => {
  const o = v.map((x, i) => [x, i]).sort((a, b) => a[0] - b[0]);
  const out = new Array<number>(v.length);
  for (let i = 0; i < o.length; ) {
    let j = i;
    while (j < o.length && o[j][0] === o[i][0]) j++;
    for (let k = i; k < j; k++) out[o[k][1]] = (i + j + 1) / 2;
    i = j;
  }
  return out;
};
/** Correlation of two columns over the rows where both have a number */
export function correlate(a: Column, b: Column, method: HeatmapSpec['method']): { r: number; n: number; p: number } {
  let x: number[] = [];
  let y: number[] = [];
  for (let i = 0; i < Math.max(a.values.length, b.values.length); i++) {
    const [u, v] = [num(a.values[i]), num(b.values[i])];
    if (u !== null && v !== null) x.push(u), y.push(v);
  }
  const n = x.length;
  if (n < 3) return { r: NaN, n, p: NaN };
  if (method === 'spearman') [x, y] = [ranks(x), ranks(y)];
  const [mx, my] = [x, y].map((v) => v.reduce((s, q) => s + q, 0) / n);
  let [sxy, sxx, syy] = [0, 0, 0];
  for (let i = 0; i < n; i++) (sxy += (x[i] - mx) * (y[i] - my)), (sxx += (x[i] - mx) ** 2), (syy += (y[i] - my) ** 2);
  const r = Math.max(-1, Math.min(1, sxy / Math.sqrt(sxx * syy)));
  return { r, n, p: Math.abs(r) >= 1 ? 0 : 2 * pt(-Math.abs(r) * Math.sqrt((n - 2) / (1 - r * r)), n - 2) };
}

export interface HeatTable {
  rows: string[];
  columns: string[];
  cells: (number | null)[][];
  p?: (number | null)[][];
  n?: [number, number];
  /** Joins from the clustering, for places counted in the drawn order */
  rowTree?: Tree['joins'];
  columnTree?: Tree['joins'];
  /** Why there is no clustering */
  problems?: { en: string; zh: string }[];
}
/** More than this many rows or columns are not compared pair by pair */
const MOST = 3000;
/** The same joins with the leaves numbered by their place in the drawing */
const placed = (t: Tree): Tree['joins'] => { const at = new Map(t.order.map((x, i) => [x, i])); return t.joins.map((j) => ({ ...j, a: at.get(j.a) ?? j.a, b: at.get(j.b) ?? j.b })); };

/** The table as it is drawn: standardised and in the order of the clustering where that is asked for */
export function heatTable(p: Project, h: HeatmapSpec): HeatTable {
  let T = plainTable(p, h);
  if (h.mode === 'values' && h.scale !== 'none') T = { ...T, cells: h.scale === 'rows' ? standardise(T.cells) : flip(standardise(flip(T.cells))) };
  if (h.cluster === 'none' || !T.rows.length || !T.columns.length) return h.half && h.mode === 'correlation' ? lower(T) : T;
  const problems: { en: string; zh: string }[] = h.linkage === 'ward' && (h.mode === 'correlation' || h.distance === 'correlation') ? [{ en: 'Ward’s method is meant for Euclidean distances; with correlations average linkage is the usual choice.', zh: 'Ward 法是为欧氏距离设计的；用相关系数时，一般选“平均”。' }] : [];
  if (h.mode === 'correlation') {
    // Columns that rise and fall together are close: 1 − r
    const k = T.cells.findIndex((r) => r.filter((v) => v === null).length > r.length / 2);
    const any = T.cells.some((r) => r.some((v) => v === null));
    if (any) problems.push({ en: `Some correlations cannot be calculated${k >= 0 ? ` (look at “${T.columns[k]}”)` : ''}, so the columns are not clustered.`, zh: `有的相关系数算不出来${k >= 0 ? `（请检查“${T.columns[k]}”）` : ''}，因此没有聚类。` });
    else {
      const t = cluster(T.cells.map((r, i) => r.map((v, j) => (i === j ? 0 : 1 - v!))), h.linkage);
      const pick = <V,>(m: V[][]) => t.order.map((i) => t.order.map((j) => m[i][j]));
      const names = t.order.map((i) => T.columns[i]);
      T = { ...T, rows: names, columns: names, cells: pick(T.cells), p: pick(T.p!), ...(h.half ? {} : { rowTree: placed(t), columnTree: placed(t) }) };
    }
    return { ...(h.half ? lower(T) : T), problems };
  }
  // Both trees come from the same table, before anything is moved
  const from = T.cells;
  const tree = (rows: (number | null)[][], names: string[], en: string, zh: string): Tree | null => {
    if (rows.length > MOST) { problems.push({ en: `More than ${MOST} ${en} are not clustered.`, zh: `超过 ${MOST} ${zh}，没有聚类。` }); return null; }
    const t = treeOf(rows, h.distance, h.linkage);
    if ('order' in t) return t;
    problems.push({ en: `The ${en} are not clustered: “${names[t.bad]}” has too few numbers${h.distance === 'correlation' ? ' or no scatter' : ''} to be compared with the others.`, zh: `${zh === '行' ? '各行' : '各列'}没有聚类：“${names[t.bad]}”的数值太少${h.distance === 'correlation' ? '或没有波动' : ''}，无法和其他的比较。` });
    return null;
  };
  const R = h.cluster !== 'columns' ? tree(from, T.rows, 'rows', '行') : null;
  const C = h.cluster !== 'rows' ? tree(flip(from), T.columns, 'columns', '列') : null;
  if (R) T = { ...T, rows: R.order.map((i) => T.rows[i]), cells: R.order.map((i) => T.cells[i]), rowTree: placed(R) };
  if (C) T = { ...T, columns: C.order.map((j) => T.columns[j]), cells: T.cells.map((r) => C.order.map((j) => r[j])), columnTree: placed(C) };
  return { ...T, problems };
}
/** Below the diagonal only, without the empty first row and last column */
const lower = (T: HeatTable): HeatTable => {
  const cut = <V,>(m: (V | null)[][]) => m.slice(1).map((r, i) => r.slice(0, -1).map((v, j) => (j > i ? null : v)));
  return { ...T, rows: T.rows.slice(1), columns: T.columns.slice(0, -1), cells: cut(T.cells), p: cut(T.p!) };
};

function plainTable(p: Project, h: HeatmapSpec): HeatTable {
  const sheet = p.sheets.find((s) => s.id === h.sheetId);
  const cols = h.columns.flatMap((id) => sheet?.columns.filter((c) => c.id === id && !isTextColumn(c)) ?? []);
  const columns = cols.map((c) => c.name);
  if (h.mode === 'values') {
    const names = sheet?.columns.find((c) => c.id === h.rowNames);
    const rows = Array.from({ length: sheet ? rowCount(sheet) : 0 }, (_, i) => i).filter((i) => cols.some((c) => num(c.values[i]) !== null));
    return { rows: rows.map((i) => { const v = names?.values[i]; return names ? (v === null || v === undefined ? '' : String(v)) : String(i + 1); }), columns, cells: rows.map((i) => cols.map((c) => num(c.values[i]))) };
  }
  const all = cols.map((a, i) => cols.map((b, j) => (i === j ? { r: 1, n: 0, p: NaN } : correlate(a, b, h.method))));
  const ns = all.flat().filter((q) => q && q.n).map((q) => q!.n);
  return { rows: columns, columns, cells: all.map((r) => r.map((q) => (Number.isFinite(q.r) ? q.r : null))), p: all.map((r) => r.map((q) => (Number.isFinite(q.p) ? q.p : null))), n: ns.length ? [Math.min(...ns), Math.max(...ns)] : [0, 0] };
}

export function renderHeatmap(p: Project, f: Figure, lang: 'en' | 'zh' = 'en'): Scene {
  const h = f.heatmap!;
  const T = heatTable(p, h);
  const items: Prim[] = [];
  const regions: Region[] = [];
  const warnings: Scene['warnings'] = [];
  const warn = (en: string, zh: string) => void warnings.push({ en, zh });
  const [W, H, fs, fam] = [f.width * MM, f.height * MM, f.fontSize, f.fontFamily];
  const INK = '#1A1A1A';
  const zh = /[\u2e80-\u9fff]/.test([f.title, f.x.label, f.y.label, h.label, ...T.columns, ...T.rows].join('')) || (lang === 'zh' && !T.columns.length);
  const width = (s: string, size = fs) => layoutText(s, size, fam).width;
  const text = (s: string, x: number, y: number, size: number, anchor: 'start' | 'middle' | 'end', rot = 0, color = INK, group = 'labels') => { const l = layoutText(s, size, fam); items.push({ t: 'text', x, y, rot, anchor, width: l.width, runs: l.runs, color, family: fam, group }); };
  const box = (x: number, y: number, w: number, k: number, fill: string | null, stroke: string | null, line: number, group: string) => { const d: PathCmd[] = [['M', x, y], ['L', x + w, y], ['L', x + w, y + k], ['L', x, y + k], ['Z']]; items.push({ t: 'path', d, fill, stroke, width: line, join: 'miter', clip: false, group }); };

  const [nr, nc] = [T.rows.length, T.columns.length];
  const values = T.cells.flat().filter((v): v is number => v !== null);
  if (nr * nc > 40000) warn('The table is very large; choose fewer columns or rows.', '表太大了，请少选一些列或行。');
  const corr = h.mode === 'correlation';
  // ---- Colours ----
  let lo = corr ? -1 : values.length ? values.reduce((a, b) => Math.min(a, b)) : 0;
  let hi = corr ? 1 : values.length ? values.reduce((a, b) => Math.max(a, b)) : 1;
  const signs = lo < 0 && hi > 0;
  const ramp = h.colors === 'auto' ? (corr || signs ? 'redblue' : 'viridis') : h.colors;
  // Red and blue meet at 0, so both sides reach equally far
  if (ramp === 'redblue' && signs && h.min === null && h.max === null) { hi = Math.max(-lo, hi); lo = -hi; }
  if (h.min !== null) lo = h.min;
  if (h.max !== null) hi = h.max;
  if (!(hi > lo)) { const d = Math.abs(lo) * 0.05 || 0.5; if (h.min === null) lo -= d; if (!(hi > lo)) hi = lo + 2 * d; }
  const colour = (v: number) => rampColor(ramp, (v - lo) / (hi - lo));
  const outside = values.filter((v) => v < lo - 1e-12 || v > hi + 1e-12).length;
  if (outside) warn(`${outside} value${outside > 1 ? 's lie' : ' lies'} outside the colour range and ${outside > 1 ? 'get' : 'gets'} the colour of its end.`, `有 ${outside} 个数值超出颜色范围，按两端的颜色显示。`);

  // ---- Layout ----
  const edge = fs * 0.5;
  const pad = fs * 0.4;
  const xl = f.x.label;
  const yl = f.y.label;
  const rowNames = T.rows.map((s) => literal(s));
  const colNames = T.columns.map((s) => literal(s));
  const barTitle = h.label || (corr ? (h.method === 'pearson' ? (zh ? '相关系数 r' : 'Correlation r') : zh ? 'Spearman 相关系数 ρ' : 'Spearman’s ρ') : h.scale !== 'none' ? (zh ? 'z 分数' : 'z score') : '');
  for (const q of T.problems ?? []) warn(q.en, q.zh);
  const ticks = linearTicks(lo, hi, 5).ticks.filter((t) => t.v >= lo - 1e-9 * (hi - lo) && t.v <= hi + 1e-9 * (hi - lo));
  const tickW = Math.max(fs, ...ticks.map((t) => width(t.label)));
  const barW = fs * 1.1;
  const right = edge + (barTitle ? fs * 1.35 : 0) + tickW + pad + fs * 0.35 + barW + fs * 1.1;
  // The trees stand between the title and the cells, and between the names and the cells
  const treeH = h.tree && T.columnTree?.length ? Math.min(H * 0.16, fs * 4) : 0;
  const treeW = h.tree && T.rowTree?.length ? Math.min(W * 0.14, fs * 4) : 0;
  const top = edge + (f.title ? fs * 1.9 : fs * 0.2) + treeH;
  const roomForRows = W * 0.45;
  const rowW = Math.min(roomForRows, Math.max(0, ...rowNames.map((s) => width(s))));
  const left = edge + (yl ? fs * 1.45 : 0) + rowW + pad + treeW;
  const pw = Math.max(10, W - left - right);
  const cw = pw / Math.max(1, nc);
  const widest = Math.max(0, ...colNames.map((s) => width(s)));
  const turned = widest > cw * 0.94;
  // Steep when the columns are narrow
  const steep = turned && cw < fs * 1.5;
  const colH = !turned ? fs * 1.1 : Math.min(H * 0.45, steep ? widest : widest * 0.72 + fs * 0.6);
  const bottom = edge + (xl ? fs * 1.45 : 0) + colH + pad;
  const ph = Math.max(10, H - top - bottom);
  const ch = ph / Math.max(1, nr);
  regions.push({ kind: 'plot', x: left, y: top, w: pw, h: ph });

  // ---- Cells ----
  T.cells.forEach((r, i) => r.forEach((v, j) => {
    if (v === null) {
      // No number: left white, with a thin cross line (not in the empty half of a correlation table)
      if (!(corr && h.half)) items.push({ t: 'path', d: [['M', left + j * cw, top + (i + 1) * ch], ['L', left + (j + 1) * cw, top + i * ch]], stroke: '#BBBBBB', fill: null, width: 0.4, clip: false, group: 'cells' });
      return;
    }
    const c = colour(v);
    // The thin outline in the same colour closes the hairlines that some PDF viewers show between cells
    box(left + j * cw, top + i * ch, cw, ch, c, c, 0.2, 'cells');
  }));
  // ---- Numbers ----
  if (h.numbers || (h.stars && T.p)) {
    const step = values.length ? (hi - lo) / 100 : 1;
    const digits = corr ? 2 : values.every(Number.isInteger) ? 0 : Math.max(0, Math.min(4, Math.ceil(-Math.log10(step))));
    const show = (v: number, q: number | null | undefined) => `${h.numbers ? (corr ? v.toFixed(2) : v.toFixed(digits)).replace(/^-/, '−') : ''}${h.stars && q !== null && q !== undefined && q < 0.05 ? (h.numbers ? `^{${stars(q)}}` : stars(q)) : ''}`;
    const list = T.cells.flatMap((r, i) => r.map((v, j) => ({ i, j, v, s: v === null ? '' : show(v, T.p?.[i][j]) })));
    const w1 = Math.max(1, ...list.map((q) => width(q.s, 1)));
    const size = Math.min(fs, (cw * 0.88) / w1, ch * 0.72);
    if (size < 4 && size < fs * 0.8) warn('The cells are too small for the numbers. Make the figure larger or switch the numbers off.', '格子太小，放不下数字。可以把图加大，或关掉数字。');
    else for (const q of list) if (q.s) text(q.s, left + (q.j + 0.5) * cw, top + (q.i + 0.5) * ch + size * 0.35, size, 'middle', 0, inkOn(colour(q.v!)), 'numbers');
  }
  if (f.frame === 'box') box(left, top, pw, ph, null, INK, f.axisWidth, 'axes');

  // ---- Trees: the height of a join is the distance between what it joins ----
  const draw = (joins: Tree['joins'], n0: number, at: (place: number, height: number) => [number, number]) => {
    const most = joins.reduce((m, j) => Math.max(m, j.height), 0) || 1;
    const node = Array.from({ length: n0 }, (_, i) => ({ place: i + 0.5, height: 0 }));
    const d: PathCmd[] = [];
    for (const j of joins) {
      const [u, v] = [node[j.a], node[j.b]];
      const y = j.height / most;
      const pts = [at(u.place, u.height), at(u.place, y), at(v.place, y), at(v.place, v.height)];
      pts.forEach(([px, py], i) => d.push([i ? 'L' : 'M', px, py]));
      node.push({ place: (u.place + v.place) / 2, height: y });
    }
    items.push({ t: 'path', d, fill: null, stroke: INK, width: Math.max(0.3, f.axisWidth * 0.7), join: 'miter', clip: false, group: 'trees' });
  };
  const gap = pad * 0.4;
  if (treeH) draw(T.columnTree!, nc, (q, y) => [left + q * cw, top - gap - y * (treeH - gap * 2)]);
  if (treeW) draw(T.rowTree!, nr, (q, y) => [left - gap - y * (treeW - gap * 2), top + q * ch]);

  // ---- Names; every second, third … when they would touch ----
  const everyR = Math.max(1, Math.ceil((fs * 1.05) / ch));
  const everyC = turned ? Math.max(1, Math.ceil((fs * 1.05) / cw)) : 1;
  const shorten = (s: string, room: number) => { if (width(s) <= room) return s; let k = s.length; while (k > 1 && width(s.slice(0, k) + '…') > room) k--; return s.slice(0, k).replace(/\\$/, '') + '…'; };
  rowNames.forEach((s, i) => { if (i % everyR === 0) text(shorten(s, rowW + 0.01), left - treeW - pad, top + (i + 0.5) * ch + fs * 0.35, fs, 'end'); });
  colNames.forEach((s, j) => {
    if (j % everyC) return;
    const x = left + (j + 0.5) * cw;
    const y = top + ph + pad;
    if (!turned) text(s, x, y + fs * 0.8, fs, 'middle');
    else if (steep) text(shorten(s, colH), x + fs * 0.35, y, fs, 'end', -90);
    else text(shorten(s, (colH - fs * 0.6) / 0.72 + 0.01), x + fs * 0.25, y + fs * 0.5, fs, 'end', -45);
  });
  if (everyR > 1 || everyC > 1) warn('Not every name fits, so some are left out. Make the figure larger to show all.', '名称放不下，省略了一部分。把图加大就能全部显示。');
  const fit = (s: string, room: number) => fs * Math.min(1, room / Math.max(1, width(s)));
  if (xl) text(xl, left + pw / 2, H - edge - fs * 0.15, fit(xl, W * 0.9), 'middle');
  if (yl) text(yl, edge + fs * 0.85, top + ph / 2, fit(yl, H * 0.9), 'middle', -90);
  if (f.title) text(f.title, left + pw / 2, edge + fs * 1.0, Math.min(fs * 1.15, fit(f.title, W * 0.92) * 1.15), 'middle');
  regions.push({ kind: 'x', x: left, y: top + ph, w: pw, h: H - top - ph }, { kind: 'y', x: 0, y: top, w: left, h: ph });

  // ---- Colour bar ----
  const bx = left + pw + fs * 1.1;
  const bh = Math.min(ph, Math.max(fs * 9, ph * 0.8));
  const by = top + (ph - bh) / 2;
  const n = 64;
  for (let k = 0; k < n; k++) { const c = rampColor(ramp, 1 - (k + 0.5) / n); box(bx, by + (k * bh) / n, barW, bh / n, c, c, 0.2, 'colour bar'); }
  box(bx, by, barW, bh, null, INK, f.axisWidth * 0.8, 'colour bar');
  for (const t of ticks) {
    const y = by + bh * (1 - (t.v - lo) / (hi - lo));
    items.push({ t: 'path', d: [['M', bx + barW, y], ['L', bx + barW + fs * 0.3, y]], stroke: INK, fill: null, width: f.axisWidth * 0.8, clip: false, group: 'colour bar' });
    text(t.label, bx + barW + fs * 0.35 + pad * 0.6, y + fs * 0.35, fs, 'start', 0, INK, 'colour bar');
  }
  if (barTitle) text(barTitle, W - edge - fs * 0.25, by + bh / 2, fit(barTitle, H * 0.9), 'middle', -90, INK, 'colour bar');
  regions.push({ kind: 'legend', x: bx - 2, y: by, w: W - bx, h: bh });

  if (!values.length) warn('No numbers to draw. Choose columns with numbers.', '没有可以作图的数值，请选择数值列。');
  if (corr && T.n && T.n[0] !== T.n[1]) warn(`Because of missing values the correlations rest on ${T.n[0]} to ${T.n[1]} rows.`, `有缺失值，各相关系数用到的行数不同（${T.n[0]} 到 ${T.n[1]} 行）。`);
  if (corr && h.stars && nc > 2) warn('The stars are not adjusted for the number of correlations tested.', '星号没有按检验次数做校正。');
  return { width: W, height: H, clip: { x: left, y: top, w: pw, h: ph }, items, regions, warnings, fits: [], groups: [], comparison: null };
}
