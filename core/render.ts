// Figure → scene. Layout, axes, series, fits and legend.
import { isTextColumn, num, type Column, type Figure, type Project, type Series, type Sheet, type Palette } from './model.ts';
import { categoryScale, makeScale, type AxisScale } from './scale.ts';
import { layoutText, textWidth, type FontFamily } from './text.ts';
import { boxStats, histogram, maxOf, minOf, quantile, type BoxStats } from './stats.ts';
import { renderPanels } from './panels.ts';
import { renderHeatmap } from './heatmap.ts';
import { compareGroups, mean, PER_SUBJECT, pText, spread, stars, type Comparison } from './compare.ts';
import { evalModel, fitModel, MODEL_INFO as MODEL_NAMES, type FitResult } from './fit.ts';
import { MM, type PathCmd, type Prim, type Region, type Scene } from './scene.ts';
import { columnHeader } from './table.ts';

// ---------------- Colours ----------------

const PALETTE_COLORS: Record<Exclude<Palette, 'viridis'>, string[]> = {
  'okabe-ito': ['#0072B2', '#D55E00', '#009E73', '#E69F00', '#56B4E9', '#CC79A7', '#000000', '#F0E442'],
  tab10: ['#1F77B4', '#FF7F0E', '#2CA02C', '#D62728', '#9467BD', '#8C564B', '#E377C2', '#7F7F7F', '#BCBD22', '#17BECF'],
  grayscale: ['#000000', '#595959', '#8C8C8C', '#BFBFBF'],
};
const VIRIDIS = ['#440154', '#482878', '#3E4A89', '#31688E', '#26828E', '#1F9E89', '#35B779', '#6DCD59', '#B4DE2C', '#FDE725'];

function mix(a: string, b: string, t: number): string {
  const pa = [1, 3, 5].map((i) => parseInt(a.slice(i, i + 2), 16));
  const pb = [1, 3, 5].map((i) => parseInt(b.slice(i, i + 2), 16));
  return '#' + pa.map((v, i) => Math.round(v + (pb[i] - v) * t).toString(16).padStart(2, '0')).join('').toUpperCase();
}

export function paletteColors(p: Palette, n: number): string[] {
  if (p === 'viridis') {
    return Array.from({ length: n }, (_, i) => {
      // Stop short of viridis's pale yellow end, which is hard to see on white
      const t = n === 1 ? 0.35 : (i / (n - 1)) * (n <= 4 ? 0.72 : 0.85);
      const f = t * (VIRIDIS.length - 1);
      const k = Math.min(VIRIDIS.length - 2, Math.floor(f));
      return mix(VIRIDIS[k], VIRIDIS[k + 1], f - k);
    });
  }
  const base = PALETTE_COLORS[p];
  return Array.from({ length: n }, (_, i) => base[i % base.length]);
}

const INK = '#1A1A1A';

/** Column names and data are literal text: a bare _ or ^ is not markup (x_{1} still is). */
export function literal(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/([_^])(?!\{)/g, '\\$1');
}
const GRID = '#E3E3E3';

// ---------------- Series data ----------------

interface Pt {
  x: number;
  y: number;
  xe: number | null;
  ye: number | null;
  row: number;
}

interface Resolved {
  s: Series;
  color: string;
  label: string;
  /** Second factor: which of the bars side by side */
  part: string | null;
  sheet: Sheet | null;
  xCol: Column | null;
  yCol: Column | null;
  pts: Pt[];
  /** For categorical x: category label per point */
  cats: (string | null)[];
  hist?: { edges: number[]; counts: number[] };
  box?: BoxStats | null;
  mean?: { m: number; e: number | null } | null;
  fit?: FitResult;
  fitRange?: [number, number];
  fitError?: { en: string; zh: string };
}

export interface RenderOptions {
  /** Fallback language for automatic labels when the figure itself has no Chinese text */
  lang?: 'en' | 'zh';
  /** Internal: the automatic legend found no free corner */
  legendAbove?: boolean;
}

const CJK = /[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef]/;

const DASH: Record<Series['lineStyle'], number[] | undefined> = { solid: undefined, dash: [4, 2], dot: [1, 1.6] };

/** Drawn once per group, not once per row */
export const isGrouped = (k: Series['kind']) => k === 'box' || k === 'means';

function resolveSeries(p: Project, f: Figure, warn: (en: string, zh: string) => void): Resolved[] {
  const colors = paletteColors(f.palette, Math.max(1, f.series.length));
  // Several columns over the same groups stand side by side too
  const isText = (s: Series, id: string | null) => { const c = id ? p.sheets.find((x) => x.id === s.sheetId)?.columns.find((q) => q.id === id) : null; return !!c && isTextColumn(c); };
  const over = f.series.filter((s) => isGrouped(s.kind) && isText(s, s.x));
  const side = over.length > 1;
  return f.series.flatMap((s, i) => {
    const sheet = p.sheets.find((x) => x.id === s.sheetId) ?? null;
    const col = (id: string | null) => (id && sheet ? (sheet.columns.find((c) => c.id === id) ?? null) : null);
    const xCol = col(s.x);
    const yCol = col(s.y);
    const yErr = col(s.yErr);
    const xErr = col(s.xErr);
    const label = s.label || (yCol ? literal(yCol.name) : `Series ${i + 1}`);
    const r: Resolved = { s, color: s.color ?? colors[i], label, part: null, sheet, xCol, yCol, pts: [], cats: [] };
    if (!sheet || !yCol) {
      warn(`Series "${label}" has no data column.`, `数据系列“${label}”没有数据列。`);
      return r;
    }
    const textX = xCol ? isTextColumn(xCol) : false;
    for (let row = 0; row < yCol.values.length; row++) {
      const y = num(yCol.values[row]);
      if (y === null) continue;
      let x: number | null;
      let cat: string | null = null;
      if (!xCol) x = row + 1;
      else if (textX) {
        const v = xCol.values[row];
        cat = v === null || v === undefined || v === '' ? null : String(v);
        x = cat === null ? null : 0;
      } else x = num(xCol.values[row]);
      if (x === null) continue;
      r.pts.push({ x, y, xe: xErr ? num(xErr.values[row]) : null, ye: yErr ? num(yErr.values[row]) : null, row });
      r.cats.push(cat);
    }
    if (s.kind === 'histogram') r.hist = histogram(r.pts.map((q) => q.y), s.bins);
    if (!isGrouped(s.kind)) return r;
    const finish = (g: Resolved) => {
      const v = g.pts.map((q) => q.y);
      if (s.kind === 'box') g.box = boxStats(v);
      else g.mean = v.length ? { m: mean(v), e: spread(v, s.error) } : null;
      return g;
    };
    if (!textX) return finish(r);
    // One column of values and one that names the group: every group gets its own bar or box
    const names = [...new Set(r.cats)];
    const splitCol = col(s.split);
    if (splitCol && splitCol !== xCol) {
      const cell = r.pts.map((q) => { const v = splitCol.values[q.row]; return v === null || v === undefined || v === '' ? null : String(v); });
      const parts = [...new Set(cell)].filter((x): x is string => x !== null);
      const lost = cell.filter((x) => x === null).length;
      if (lost) warn(`${lost} row${lost > 1 ? 's' : ''} without a value in “${splitCol.name}” left out.`, `有 ${lost} 行的“${splitCol.name}”是空的，没有画出来。`);
      const tint = paletteColors(f.palette, Math.max(1, parts.length));
      return names.flatMap((n) => parts.map((b, k) => finish({ ...r, label: literal(n!), part: side ? `${label}, ${literal(b)}` : literal(b), color: tint[k], pts: r.pts.filter((_, j) => r.cats[j] === n && cell[j] === b), cats: [] })));
    }
    if (side) return names.map((n) => finish({ ...r, label: literal(n!), part: label, pts: r.pts.filter((_, j) => r.cats[j] === n), cats: [] }));
    const own = s.color || f.series.length > 1 ? null : paletteColors(f.palette, names.length);
    return names.map((n, k) => finish({ ...r, label: literal(n!), color: own ? own[k] : r.color, pts: r.pts.filter((_, j) => r.cats[j] === n), cats: [] }));
  });
}

// ---------------- Main ----------------

export function renderFigure(p: Project, f: Figure, opts: RenderOptions = {}): Scene {
  if (f.panels) return renderPanels(p, f, (x) => renderFigure(p, x, { lang: opts.lang }));
  if (f.heatmap) return renderHeatmap(p, f, opts.lang);
  // Automatic text ("Count", "fit") follows the figure's own language, not the interface's
  const texts = [f.title, f.x.label, f.y.label, ...f.series.map((s) => s.label)];
  for (const s of f.series) {
    const sheet = p.sheets.find((x) => x.id === s.sheetId);
    for (const id of [s.x, s.y]) texts.push(sheet?.columns.find((c) => c.id === id)?.name ?? '');
  }
  const lang: 'en' | 'zh' = texts.some((t) => CJK.test(t)) ? 'zh' : 'en';
  const warnings: Scene['warnings'] = [];
  const warn = (en: string, zh: string) => {
    if (!warnings.some((w) => w.en === en)) warnings.push({ en, zh });
  };
  const W = f.width * MM;
  const H = f.height * MM;
  const fs = f.fontSize;
  const fam: FontFamily = f.fontFamily;
  const aw = f.axisWidth;
  const items: Prim[] = [];
  const regions: Region[] = [];
  const series = resolveSeries(p, f, warn);

  // ---- Categorical or numeric x ----
  const categorical = series.some(
    (r) => isGrouped(r.s.kind) || (r.s.kind === 'bar' && (!r.xCol || isTextColumn(r.xCol))) || (r.xCol && isTextColumn(r.xCol)),
  );
  const categories: string[] = [];
  if (categorical) {
    const add = (c: string) => {
      if (!categories.includes(c)) categories.push(c);
    };
    for (const r of series) {
      if (isGrouped(r.s.kind)) add(r.label);
      else if (!r.xCol) r.pts.forEach((q) => add(String(q.row + 1)));
      else if (isTextColumn(r.xCol)) r.cats.forEach((c) => c !== null && add(c));
      else r.pts.forEach((q) => add(String(q.x)));
    }
    for (const r of series) {
      if (isGrouped(r.s.kind)) continue;
      r.pts.forEach((q, k) => {
        const key = !r.xCol ? String(q.row + 1) : isTextColumn(r.xCol) ? r.cats[k]! : String(q.x);
        q.x = categories.indexOf(key) + 1;
      });
    }
  }

  // ---- Groups side by side ----
  const partsAll = [...new Set(series.filter((r) => r.part !== null).map((r) => r.part!))];
  const nParts = Math.max(1, partsAll.length);
  /** Place of a group from left to right, counting every bar of every category */
  const slotOf = (r: Resolved) => categories.indexOf(r.label) * nParts + (r.part === null ? 0 : partsAll.indexOf(r.part));

  // ---- Fits ----
  const fits: Scene['fits'] = [];
  for (const r of series) {
    if (!r.s.fit || r.s.kind === 'histogram' || isGrouped(r.s.kind)) continue;
    try {
      const fs0 = r.s.fit;
      const sel = r.pts.filter((q) => (fs0.xmin === null || q.x >= fs0.xmin) && (fs0.xmax === null || q.x <= fs0.xmax));
      const weighted = fs0.weighted && sel.some((q) => q.ye !== null);
      if (fs0.weighted && !weighted) warn(`Fit for "${r.label}" is not weighted: the series has no Y-error column.`, `“${r.label}”的拟合没有加权：该系列没有 Y 误差列。`);
      r.fit = fitModel(fs0.model, sel.map((q) => q.x), sel.map((q) => q.y), fs0.degree, weighted ? sel.map((q) => q.ye) : undefined, fs0.absoluteSigma);
      for (const w of r.fit.warnings) warn(`Fit for “${r.label}”: ${w.en}`, `“${r.label}”的拟合：${w.zh}`);
      const xsSel = sel.map((q) => q.x);
      r.fitRange = [minOf(xsSel), maxOf(xsSel)];
      fits.push({ seriesId: r.s.id, label: r.label, result: r.fit });
    } catch (e: any) {
      r.fitError = { en: `Fit for "${r.label}": ${e?.message ?? e}`, zh: `“${r.label}”的拟合：${e?.zh ?? e?.message ?? e}` };
      warn(r.fitError.en, r.fitError.zh);
    }
  }

  // ---- Bar geometry (numeric x): width from the smallest gap ----
  const bars = series.filter((r) => r.s.kind === 'bar');
  let barGroup = 0.8;
  if (!categorical && bars.length) {
    const xs = [...new Set(bars.flatMap((r) => r.pts.map((q) => q.x)))].sort((a, b) => a - b);
    let gap = Infinity;
    for (let i = 1; i < xs.length; i++) gap = Math.min(gap, xs[i] - xs[i - 1]);
    barGroup = Number.isFinite(gap) ? gap * 0.8 : 0.8;
  }
  const barW = barGroup / Math.max(1, bars.length);
  const barOffset = (r: Resolved) => -barGroup / 2 + barW * (bars.indexOf(r) + 0.5);

  // ---- Data extents ----
  const xLog = f.x.scale === 'log' && !categorical;
  const yLog = f.y.scale === 'log';
  // A histogram on a log axis counts what the axis can show
  if (xLog)
    for (const r of series) {
      if (r.s.kind !== 'histogram' || !r.pts.some((q) => q.y <= 0)) continue;
      const n = r.pts.filter((q) => q.y <= 0).length;
      r.hist = histogram(r.pts.map((q) => q.y).filter((v) => v > 0), r.s.bins);
      warn(`${n} value${n > 1 ? 's' : ''} ≤ 0 in “${r.label}” left out of the histogram: a log axis cannot show them.`, `“${r.label}”中有 ${n} 个 ≤ 0 的值没有计入直方图：对数坐标无法显示。`);
    }
  let xmin = Infinity;
  let xmax = -Infinity;
  let ymin = Infinity;
  let ymax = -Infinity;
  let xInt = true;
  let yInt = true;
  const ex = (v: number) => {
    if (!Number.isFinite(v) || (xLog && v <= 0)) return;
    if (!Number.isInteger(v)) xInt = false;
    xmin = Math.min(xmin, v);
    xmax = Math.max(xmax, v);
  };
  const ey = (v: number) => {
    if (!Number.isFinite(v) || (yLog && v <= 0)) return;
    if (!Number.isInteger(v)) yInt = false;
    ymin = Math.min(ymin, v);
    ymax = Math.max(ymax, v);
  };
  let anyMarkers = false;
  let includeZero = false;
  // Bars and histograms keep a gap to the frame on x; box plots keep one on y
  let padBarsX = false;
  let padBoxY = false;
  for (const r of series) {
    const k = r.s.kind;
    if (k === 'histogram' && r.hist && r.hist.counts.length) {
      // The first bin may begin at 0: then the axis begins near the smallest value
      if (xLog && r.hist.edges[0] <= 0) for (const q of r.pts) ex(q.y);
      else ex(r.hist.edges[0]);
      ex(r.hist.edges[r.hist.edges.length - 1]);
      r.hist.counts.forEach(ey);
      includeZero = true;
      padBarsX = true;
      continue;
    }
    if (k === 'means') {
      includeZero = true;
      if (r.mean) [r.mean.m, r.mean.m - (r.mean.e ?? 0), r.mean.m + (r.mean.e ?? 0)].forEach(ey);
      if (r.s.points) r.pts.forEach((q) => ey(q.y));
      continue;
    }
    if (k === 'box') {
      if (r.box && yLog) for (const q of r.pts) ey(q.y);
      else if (r.box) [r.box.lo, r.box.hi, ...r.box.outliers].forEach(ey);
      padBoxY = true;
      continue;
    }
    if (k === 'bar') {
      includeZero = true;
      if (!categorical) padBarsX = true;
    }
    if (k === 'scatter' || k === 'linesymbol') anyMarkers = r.s.marker !== 'none' || anyMarkers;
    for (const q of r.pts) {
      if (k === 'bar') {
        if (!categorical) {
          if (xLog && q.x <= 0) continue;
          ex(q.x);
          ex(q.x + barOffset(r) - barW / 2);
          ex(q.x + barOffset(r) + barW / 2);
        }
      } else {
        ex(q.x);
        if (q.xe !== null) {
          ex(q.x - Math.abs(q.xe));
          ex(q.x + Math.abs(q.xe));
        }
      }
      ey(q.y);
      if (q.ye !== null) {
        ey(q.y - Math.abs(q.ye));
        ey(q.y + Math.abs(q.ye));
      }
    }
  }
  const names = (pred: (r: Resolved) => boolean) => series.filter(pred).map((r) => `“${r.label}”`).join(', ');
  const negX = names((r) => r.s.kind !== 'histogram' && r.pts.some((q) => q.x <= 0));
  const negY = names((r) => r.s.kind !== 'histogram' && r.s.kind !== 'box' && r.pts.some((q) => q.y <= 0));
  if (xLog && negX) warn(`Points with x ≤ 0 in ${negX} are not shown on a log axis.`, `对数坐标上不显示 ${negX} 中 x ≤ 0 的点。`);
  if (yLog && negY) warn(`Points with y ≤ 0 in ${negY} are not shown on a log axis.`, `对数坐标上不显示 ${negY} 中 y ≤ 0 的点。`);
  const negBox = names((r) => r.s.kind === 'box' && r.pts.some((q) => q.y <= 0));
  if (yLog && negBox) warn(`${negBox} has values ≤ 0, which a log axis cannot show: the box plot is cut off at the bottom. Quartiles and median still count all values.`, `${negBox} 含有 ≤ 0 的值，对数坐标无法显示：箱线图在底部截断，四分位数和中位数仍按全部数据计算。`);
  // Fit curves count towards the y range only where they stay near the data
  for (const r of series) {
    if (!r.fit || !r.pts.length) continue;
    const span = ymax - ymin || 1;
    for (const [x] of fitSamples(r, xLog, 60)) {
      const y = evalModel(r.fit.model, r.fit.params, x);
      if (Number.isFinite(y) && y >= ymin - span * 0.25 && y <= ymax + span * 0.25) ey(y);
    }
  }
  // ---- Test between groups ----
  const grouped = series.filter((r) => isGrouped(r.s.kind) && r.pts.length);
  // Who a value belongs to: the row, or the name in the column of the subjects
  const subject = f.compare?.subject && PER_SUBJECT.includes(f.compare.test) ? f.compare.subject : null;
  const people = new Map<string, number>();
  const whose = (r: Resolved) => {
    const c = subject ? r.sheet?.columns.find((x) => x.id === subject) : undefined;
    if (!c) return r.pts.map((q) => ({ y: q.y, row: q.row }));
    return r.pts.flatMap((q) => { const v = c.values[q.row]; if (v === null || v === undefined || v === '') return []; const k = String(v); if (!people.has(k)) people.set(k, people.size); return [{ y: q.y, row: people.get(k)! }]; });
  };
  const own = f.compare ? grouped.map(whose) : [];
  const nameless = f.compare ? grouped.reduce((s, r, i) => s + r.pts.length - own[i].length, 0) : 0;
  if (nameless) warn(`${nameless} value${nameless > 1 ? 's' : ''} without a subject left out of the test.`, `有 ${nameless} 个数值没有标明对象，没有纳入检验。`);
  const comparison: Comparison | null = f.compare
    ? compareGroups(grouped.map((r, i) => ({ name: groupName(r), values: own[i].map((q) => q.y), rows: own[i].map((q) => q.row), sheet: r.s.sheetId, ...(r.part !== null ? { cell: { a: r.label, b: r.part } } : {}) })), f.compare.test, f.compare.which === 'first')
    : null;
  for (const w of comparison?.problems ?? []) warn(w.en, w.zh);
  const bracketH = fs * 1.45;
  const shown = (comparison?.pairs ?? []).filter((q) => f.compare!.which === 'all' || f.compare!.which === 'first' || q.p < 0.05).map((q) => ({ ...q, i: slotOf(grouped[q.a]), j: slotOf(grouped[q.b]) }));
  shown.sort((p1, p2) => Math.abs(p1.j - p1.i) - Math.abs(p2.j - p2.i) || p1.i - p2.i);
  /** Heights of the brackets above their groups, the lowest first; tops are pixels from the upper edge of the plot */
  const place = (tops: number[]) => {
    const t = [...tops];
    return shown.map((b) => {
      const [i, j] = [Math.min(b.i, b.j), Math.max(b.i, b.j)];
      const y = Math.min(...t.slice(i, j + 1)) - fs * 0.55;
      t.fill(y - bracketH + fs * 0.55, i, j + 1);
      return y;
    });
  };
  const peak = Array.from({ length: categories.length * nParts }, (_, k) => Math.max(-Infinity, ...grouped.filter((r) => slotOf(r) === k).flatMap((r) => [...(r.s.points || r.box ? r.pts.map((q) => q.y) : []), ...(r.mean ? [r.mean.m, r.mean.m + (r.mean.e ?? 0)] : [])])));
  if (shown.length && Number.isFinite(ymin)) {
    // As much room above the data as the brackets need
    const from = yLog ? Math.log10(ymin) : includeZero ? Math.min(0, ymin) : ymin;
    const to = yLog ? Math.log10(ymax) : Math.max(ymax, from);
    const plot = H * 0.78;
    let share = 0;
    for (; share < 0.6; share += 0.02) {
      const tops = peak.map((v) => plot * (1 - ((yLog ? (v > 0 ? Math.log10(v) : from) : Math.max(v, from)) - from) / ((to - from) / (1 - share) || 1)));
      if (Math.min(...place(tops)) - fs >= 0) break;
    }
    const top = from + (to - from) / (1 - share);
    ymax = yLog ? 10 ** top : top;
    yInt = false;
  }
  const empty = !Number.isFinite(ymin);
  if (!Number.isFinite(xmin)) {
    xmin = xLog ? 1 : 0;
    xmax = xLog ? 10 : 1;
  }
  if (empty) {
    ymin = yLog ? 1 : 0;
    ymax = yLog ? 10 : 1;
  }

  // ---- Labels ----
  const first = series.find((r) => !isGrouped(r.s.kind) || (r.xCol && isTextColumn(r.xCol)));
  const autoX = literal(categorical ? (first?.xCol && isTextColumn(first.xCol) ? first.xCol.name : '') : first?.s.kind === 'histogram' ? (first.yCol ? columnHeader(first.yCol) : '') : first?.xCol ? columnHeader(first.xCol) : '');
  const units = new Set(series.map((r) => r.yCol?.unit ?? ''));
  const sharedUnit = units.size === 1 ? [...units][0] : '';
  const autoY =
    first?.s.kind === 'histogram'
      ? lang === 'zh'
        ? '计数'
        : 'Count'
      : series.length === 1 || new Set(series.map((r) => r.yCol?.name)).size === 1
        ? series[0]?.yCol
          ? literal(columnHeader(series[0].yCol))
          : ''
        : sharedUnit
          ? `${lang === 'zh' ? '数值' : 'Value'} (${literal(sharedUnit)})`
          : '';
  const xLabel = f.x.label || autoX;
  const yLabel = f.y.label || autoY;

  // ---- Layout ----
  const tickLen = fs * 0.4;
  const tickOut = f.ticks === 'out' ? tickLen : 0;
  const pad = fs * 0.35;
  const edge = fs * 0.5;
  const titleH = f.title ? fs * 1.15 * 1.5 : 0;

  const legendEntries = [...buildLegend(series, f, lang), ...partsAll.map((b): LegendEntry => { const r = series.find((x) => x.part === b)!; return { label: b, color: r.color, kind: r.s.kind, line: false, marker: null, markerSize: 0, lineWidth: r.s.lineWidth, filled: true }; })];
  const showLegend = f.legend !== 'none' && legendEntries.length > 0 && (legendEntries.length > 1 || series.some((r) => r.s.label) || legendEntries.some((e) => e.fit));
  // Long labels, such as fit equations with uncertainties, wrap at their commas; the text only shrinks a little
  const aboveMode = f.legend === 'outside-top' || !!opts.legendAbove;
  const legendRoom = aboveMode ? W - fs * 1.2 : f.legend === 'outside-right' ? W * 0.42 : W * 0.6;
  const baseLegendFs = fs * 0.9;
  const labelRoom = legendRoom - baseLegendFs * 2.7;
  for (const e of legendEntries) e.lines = wrapLabel(e.label, labelRoom, (s) => layoutText(s, baseLegendFs, fam).width);
  const widest = (size: number) => Math.max(0, ...legendEntries.flatMap((e) => e.lines!.map((l) => layoutText(l, size, fam).width)));
  const legendFs = baseLegendFs * Math.max(0.8, Math.min(1, labelRoom / Math.max(1, widest(baseLegendFs))));
  const legendSym = legendFs * 2.2;
  const legendRowH = legendFs * 1.35;
  const legendW = showLegend ? legendSym + legendFs * 0.5 + widest(legendFs) : 0;
  const legendRows = legendEntries.reduce((n, e) => n + e.lines!.length, 0);
  const legendH = showLegend ? legendRows * legendRowH : 0;
  const outside = showLegend && f.legend === 'outside-right';
  const above = showLegend && (f.legend === 'outside-top' || !!opts.legendAbove);
  // Legend above the plot: entries flow in rows
  const flow: { e: LegendEntry; x: number; row: number; w: number }[] = [];
  let aboveH = 0;
  if (above) {
    const maxW = W - 2 * edge;
    let x = 0;
    let row = 0;
    let rowSpan = 1;
    for (const e of legendEntries) {
      const n = e.lines!.length;
      const w = legendSym + legendFs * 0.5 + Math.max(...e.lines!.map((l) => layoutText(l, legendFs, fam).width));
      // A wrapped entry gets rows of its own
      if (x > 0 && (x + w > maxW || n > 1 || rowSpan > 1)) {
        row += rowSpan;
        x = 0;
        rowSpan = 1;
      }
      flow.push({ e, x, row, w });
      rowSpan = Math.max(rowSpan, n);
      x += w + legendFs * 1.4;
    }
    aboveH = (row + rowSpan) * legendRowH + fs * 0.3;
  }

  let left = edge + (yLabel ? fs * 1.25 + pad : 0) + tickOut + pad + fs * 2;
  const rightBase = edge + (outside ? legendW + fs : fs * 0.6);
  let right = rightBase;
  const top = edge * 0.6 + titleH + fs * 0.7 + aboveH;
  let bottom = edge + (xLabel ? fs * 1.25 + pad : 0) + tickOut + pad + fs;
  let xs: AxisScale = categorical ? categoryScale(categories) : makeScale({ dataMin: xmin, dataMax: xmax, min: f.x.min, max: f.x.max, log: xLog, pad: anyMarkers || padBarsX, includeZero: false, target: 5, step: f.x.step, integer: xInt });
  let ys: AxisScale = makeScale({ dataMin: ymin, dataMax: ymax, min: f.y.min, max: f.y.max, log: yLog, pad: anyMarkers || padBoxY, includeZero: includeZero && !yLog, target: 5, step: f.y.step, integer: yInt });
  let rotateCats = false;
  for (let pass = 0; pass < 3; pass++) {
    const plotW = Math.max(10, W - left - right);
    const plotH = Math.max(10, H - top - bottom);
    if (!categorical) {
      const labelW = Math.max(fs * 2, ...xs.ticks.map((t) => layoutText(t.label, fs, fam).width));
      xs = makeScale({ dataMin: xmin, dataMax: xmax, min: f.x.min, max: f.x.max, log: xLog, pad: anyMarkers || padBarsX, includeZero: false, target: Math.max(2, Math.min(10, plotW / (labelW + fs * 2))), step: f.x.step, integer: xInt });
    } else {
      const slot = plotW / Math.max(1, categories.length);
      const widest = Math.max(0, ...categories.map((c) => layoutText(c, fs, fam).width));
      rotateCats = widest > slot * 0.95;
    }
    ys = makeScale({ dataMin: ymin, dataMax: ymax, min: f.y.min, max: f.y.max, log: yLog, pad: anyMarkers || padBoxY, includeZero: includeZero && !yLog, target: Math.max(2, Math.min(10, plotH / (fs * 3.2))), step: f.y.step, integer: yInt });
    // The last x tick label must not run off the right edge
    if (!categorical && xs.ticks.length) {
      const lt = xs.ticks[xs.ticks.length - 1];
      const half = layoutText(lt.label, fs, fam).width / 2;
      const tickX = left + xs.norm(lt.v) * plotW;
      const overhang = tickX + half - (W - edge * 0.5);
      right = rightBase + Math.max(0, overhang);
    }
    const yLabelW = Math.max(fs, ...ys.ticks.map((t) => layoutText(t.label, fs, fam).width));
    left = edge + (yLabel ? fs * 1.25 + pad : 0) + tickOut + pad + yLabelW;
    let catH = fs;
    if (categorical && rotateCats) catH = Math.min(H * 0.4, Math.max(...categories.map((c) => layoutText(c, fs, fam).width)) * 0.72 + fs * 0.7);
    bottom = edge + (xLabel ? fs * 1.25 + pad : 0) + tickOut + pad + catH;
  }
  const px = left;
  const py = top;
  const pw = Math.max(10, W - left - right);
  const ph = Math.max(10, H - top - bottom);
  const X = (v: number) => px + xs.norm(v) * pw;
  const Y = (v: number) => py + ph - ys.norm(v) * ph;
  const okX = (v: number) => Number.isFinite(v) && (!xLog || v > 0);
  const okY = (v: number) => Number.isFinite(v) && (!yLog || v > 0);
  /** Middle and half width of a bar or box in points */
  const slotX = (k: number) => { const room = pw / Math.max(1, categories.length); return nParts === 1 ? X(k + 1) : px + room * (Math.floor(k / nParts) + 0.1 + (0.8 * ((k % nParts) + 0.5)) / nParts); };
  const slotHalf = (alone: number) => ((nParts === 1 ? alone : (0.8 / nParts) * (alone > 0.55 ? 0.92 : 0.8)) * pw) / Math.max(1, categories.length) / 2;
  const baseY = yLog ? py + ph : Y(Math.max(ys.min, Math.min(ys.max, 0)));

  // What reaches down to 0 or below begins at the frame of a log axis
  const X0 = (v: number) => (xLog && v <= 0 ? px : X(v));
  const Y0 = (v: number) => (yLog && v <= 0 ? py + ph : Y(v));

  regions.push({ kind: 'plot', x: px, y: py, w: pw, h: ph });
  // Layers for SVG output: everything pushed since the last mark gets this group name
  let markAt = 0;
  const mark = (g: string) => {
    for (let i = markAt; i < items.length; i++) items[i].group ??= g;
    markAt = items.length;
  };

  // ---- Grid ----
  if (f.x.grid) for (const t of xs.ticks) items.push(line([[X(t.v), py], [X(t.v), py + ph]], GRID, aw * 0.6));
  if (f.y.grid) for (const t of ys.ticks) items.push(line([[px, Y(t.v)], [px + pw, Y(t.v)]], GRID, aw * 0.6));

  mark('grid');
  // ---- Series ----
  for (const r of series) {
    const s = r.s;
    const c = r.color;
    const lw = s.lineWidth;
    const dash = DASH[s.lineStyle];
    switch (s.kind) {
      case 'histogram': {
        if (!r.hist) break;
        const { edges, counts } = r.hist;
        counts.forEach((n, i) => {
          if (!n || !okX(edges[i + 1]) || !okY(n)) return;
          items.push(rect(X0(edges[i]), Y(n), X(edges[i + 1]) - X0(edges[i]), baseY - Y(n), c, INK, Math.min(lw, 0.5), 1));
        });
        break;
      }
      case 'bar': {
        for (const q of r.pts) {
          const cx = q.x + barOffset(r);
          if (!okX(q.x) || !okX(cx + barW / 2) || !okY(q.y)) continue;
          const x0 = X0(cx - barW / 2);
          const x1 = X(cx + barW / 2);
          const yv = Y(q.y);
          items.push(rect(x0, Math.min(yv, baseY), x1 - x0, Math.abs(baseY - yv), c, INK, Math.min(lw, 0.6), 1));
          if (q.ye !== null && okX(cx)) items.push(...errorBar(X(cx), q.y, Math.abs(q.ye), Y, okY, (x1 - x0) * 0.2, INK, Math.max(0.5, lw * 0.75), 'v'));
        }
        break;
      }
      case 'means': {
        const g = r.mean;
        if (!g || !okY(g.m)) break;
        const half = slotHalf(0.6);
        const cx = slotX(slotOf(r));
        const yv = Y(g.m);
        items.push(rect(cx - half, Math.min(yv, baseY), 2 * half, Math.abs(baseY - yv), c, INK, Math.min(lw, 0.6), s.points ? 0.55 : 1));
        if (g.e !== null) items.push(...errorBar(cx, g.m, g.e, Y, okY, half * 0.4, INK, Math.max(0.5, lw * 0.75), 'v'));
        if (s.points) items.push(...dots(r, cx, half, Y, okY));
        regions.push({ kind: 'series', id: s.id, x: cx - half, y: Math.min(yv, baseY), w: 2 * half, h: Math.abs(baseY - yv) });
        break;
      }
      case 'box': {
        const b = r.box;
        if (!b || !r.pts.some((q) => okY(q.y))) break;
        const half = slotHalf(0.5);
        const cx = slotX(slotOf(r));
        const yq1 = Y0(b.q1);
        const yq3 = Y0(b.q3);
        if (okY(b.q3)) {
          items.push(rect(cx - half, yq3, 2 * half, yq1 - yq3, c, null, 0, 0.25, false));
          items.push(rect(cx - half, yq3, 2 * half, yq1 - yq3, null, c, lw, 1, false));
        }
        if (okY(b.median)) items.push(line([[cx - half, Y(b.median)], [cx + half, Y(b.median)]], c, lw * 1.5, false));
        if (okY(b.hi)) {
          items.push(line([[cx, yq3], [cx, Y(b.hi)]], c, lw, false));
          if (okY(b.q1)) items.push(line([[cx, yq1], [cx, Y0(b.lo)]], c, lw, false));
          items.push(line([[cx - half / 2, Y(b.hi)], [cx + half / 2, Y(b.hi)]], c, lw, false));
        }
        if (okY(b.lo)) items.push(line([[cx - half / 2, Y(b.lo)], [cx + half / 2, Y(b.lo)]], c, lw, false));
        if (s.points) items.push(...dots(r, cx, half, Y, okY));
        else for (const o of b.outliers) if (okY(o)) items.push({ t: 'circle', cx, cy: Y(o), r: s.markerSize / 2.5, stroke: c, fill: null, width: Math.max(0.4, lw * 0.75), clip: false });
        regions.push({ kind: 'series', id: s.id, x: cx - half, y: Y0(b.hi), w: 2 * half, h: Y0(b.lo) - Y0(b.hi) });
        break;
      }
      default: {
        const within = (v: number, sc: AxisScale) => v >= Math.min(sc.min, sc.max) - 1e-9 * Math.abs(sc.max - sc.min) && v <= Math.max(sc.min, sc.max) + 1e-9 * Math.abs(sc.max - sc.min);
        const visible = r.pts.filter((q) => okX(q.x) && okY(q.y) && within(q.x, xs) && within(q.y, ys));
        // Error bars below lines and markers
        const hasMarker = (s.kind === 'scatter' || s.kind === 'linesymbol') && s.marker !== 'none' && s.filled;
        let barsShown = 0;
        let barsHidden = 0;
        for (const q of visible) {
          if (hasMarker && q.ye !== null && okY(q.y + Math.abs(q.ye))) {
            if (Math.abs(Y(q.y + Math.abs(q.ye)) - Y(q.y)) <= s.markerSize / 2) barsHidden++;
            else barsShown++;
          }
          if (q.ye !== null) items.push(...errorBar(X(q.x), q.y, Math.abs(q.ye), Y, okY, Math.max(1.5, s.markerSize * 0.5), c, Math.max(0.4, lw * 0.75), 'v'));
          if (q.xe !== null) items.push(...errorBar(Y(q.y), q.x, Math.abs(q.xe), X, okX, Math.max(1.5, s.markerSize * 0.5), c, Math.max(0.4, lw * 0.75), 'h'));
        }
        if (barsHidden && !barsShown)
          warn(`Error bars of “${r.label}” are smaller than its markers and cannot be seen; use smaller markers or hollow ones.`, `“${r.label}”的误差棒比标记还小，看不见；可以缩小标记或改用空心标记。`);
        if (s.kind === 'line' || s.kind === 'linesymbol') {
          // Break the line where a row has no value (as matplotlib does with NaN)
          let seg: [number, number][] = [];
          let prevRow = -2;
          const flush = () => {
            if (seg.length > 1) items.push({ ...line(seg, c, lw), dash, join: 'round', cap: dash ? 'butt' : 'round' });
            seg = [];
          };
          for (const q of r.pts) {
            const ok = okX(q.x) && okY(q.y);
            if (!ok || q.row !== prevRow + 1) flush();
            if (ok) seg.push([X(q.x), Y(q.y)]);
            prevRow = q.row;
          }
          flush();
        }
        if ((s.kind === 'scatter' || s.kind === 'linesymbol') && s.marker !== 'none') {
          // Markers inside the axis range are drawn whole, even at the very edge
          for (const q of visible) items.push(...marker(s.marker, X(q.x), Y(q.y), s.markerSize, c, s.filled, Math.max(0.4, lw * 0.75), false));
        }
        if (visible.length) {
          const xs2 = visible.map((q) => X(q.x));
          const ys2 = visible.map((q) => Y(q.y));
          regions.push({ kind: 'series', id: s.id, x: minOf(xs2) - 3, y: minOf(ys2) - 3, w: maxOf(xs2) - minOf(xs2) + 6, h: maxOf(ys2) - minOf(ys2) + 6 });
        }
      }
    }
    mark(`series ${groupName(r)}`);
    if (r.fit) {
      const pts: [number, number][] = [];
      for (const [x] of fitSamples(r, xLog, 240)) {
        const y = evalModel(r.fit.model, r.fit.params, x);
        if (okX(x) && okY(y)) pts.push([X(x), Math.max(py - ph, Math.min(py + 2 * ph, Y(y)))]);
      }
      if (pts.length > 1) items.push({ ...line(pts, s.fit?.color ?? c, Math.max(0.5, lw)), join: 'round', cap: 'round', dash: DASH[s.fit?.lineStyle ?? 'solid'] });
      mark(`fit ${r.label.replace(/\\/g, '')}`);
    }
  }

  mark('series');
  // ---- Brackets of the test ----
  if (shown.length && f.compare) {
    const ys2 = place(peak.map((v) => (Number.isFinite(v) && okY(v) ? Math.min(baseY, Y(v)) : baseY)));
    let hidden = false;
    for (const [k, b] of shown.entries()) {
      const [i, j] = [Math.min(b.i, b.j), Math.max(b.i, b.j)];
      const yb = ys2[k];
      if (yb - bracketH * 0.7 < 0) hidden = true;
      const inset = Math.min(fs * 0.25, (0.08 * pw) / categories.length / nParts);
      const [xa, xb] = [slotX(i) + inset, slotX(j) - inset];
      items.push(line([[xa, yb + fs * 0.25], [xa, yb], [xb, yb], [xb, yb + fs * 0.25]], INK, aw, false));
      const star = f.compare.show === 'stars' && b.p < 0.05;
      const label = f.compare.show === 'stars' ? stars(b.p) : pText(b.p);
      items.push(text(label, (xa + xb) / 2, yb - fs * (star ? -0.02 : 0.25), star ? fs * 1.15 : fs * 0.85, fam, 'middle'));
    }
    if (hidden) warn('Not all brackets fit. Leave the upper end of the Y axis on automatic, or make the figure higher.', '括号放不下。请把 Y 轴上限改为自动，或把图加高。');
  }
  mark('test');
  // ---- Axes ----
  const tickSign = f.ticks === 'out' ? 1 : -1;
  const axis = (pts: [number, number][]) => items.push({ ...line(pts, INK, aw, false), cap: 'square' });
  axis([[px, py + ph], [px + pw, py + ph]]);
  axis([[px, py + ph], [px, py]]);
  if (f.frame === 'box') {
    axis([[px, py], [px + pw, py]]);
    axis([[px + pw, py], [px + pw, py + ph]]);
  }
  const inRange = (v: number, sc: AxisScale) => v >= Math.min(sc.min, sc.max) - 1e-9 * Math.abs(sc.max - sc.min) && v <= Math.max(sc.min, sc.max) + 1e-9 * Math.abs(sc.max - sc.min);
  // x ticks and labels
  for (const t of xs.ticks) {
    if (!inRange(t.v, xs)) continue;
    const x = X(t.v);
    if (!categorical) items.push(line([[x, py + ph], [x, py + ph + tickSign * tickLen]], INK, aw, false));
    const ty = py + ph + tickOut + pad;
    const tl = categorical ? literal(t.label) : t.label;
    if (categorical && rotateCats) items.push(text(tl, x, ty + fs * 0.35, fs, fam, 'end', -45));
    else items.push(text(tl, x, ty + fs * 0.8, fs, fam, 'middle'));
  }
  if (f.x.minorTicks && !categorical) for (const v of xs.minor) if (inRange(v, xs)) items.push(line([[X(v), py + ph], [X(v), py + ph + tickSign * tickLen * 0.55]], INK, aw, false));
  // y ticks and labels
  for (const t of ys.ticks) {
    if (!inRange(t.v, ys)) continue;
    const y = Y(t.v);
    items.push(line([[px, y], [px - tickSign * tickLen, y]], INK, aw, false));
    items.push(text(t.label, px - tickOut - pad, y + fs * 0.35, fs, fam, 'end'));
  }
  if (f.y.minorTicks) for (const v of ys.minor) if (inRange(v, ys)) items.push(line([[px, Y(v)], [px - tickSign * tickLen * 0.55, Y(v)]], INK, aw, false));
  // Mirrored ticks on the top and right axes
  if (f.frame === 'box' && f.mirrorTicks) {
    if (!categorical) {
      for (const t of xs.ticks) if (inRange(t.v, xs)) items.push(line([[X(t.v), py], [X(t.v), py - tickSign * tickLen]], INK, aw, false));
      if (f.x.minorTicks) for (const v of xs.minor) if (inRange(v, xs)) items.push(line([[X(v), py], [X(v), py - tickSign * tickLen * 0.55]], INK, aw, false));
    }
    for (const t of ys.ticks) if (inRange(t.v, ys)) items.push(line([[px + pw, Y(t.v)], [px + pw + tickSign * tickLen, Y(t.v)]], INK, aw, false));
    if (f.y.minorTicks) for (const v of ys.minor) if (inRange(v, ys)) items.push(line([[px + pw, Y(v)], [px + pw + tickSign * tickLen * 0.55, Y(v)]], INK, aw, false));
  }
  mark('axes');
  // Axis titles
  // Over-long axis titles shrink to fit the page instead of being cut off
  const fitSize = (label: string, room: number) => {
    const w = layoutText(label, fs, fam).width;
    const k = Math.min(1, room / Math.max(1, w));
    if (k < 0.6) warn('An axis title is too long and was shrunk to fit.', '坐标轴标题太长，已缩小字号。');
    return fs * k;
  };
  if (xLabel) {
    const y = H - edge;
    const cx = px + pw / 2;
    const size = fitSize(xLabel, 2 * Math.min(cx - edge * 0.5, W - edge * 0.5 - cx));
    items.push(text(xLabel, cx, y - fs * 0.15, size, fam, 'middle'));
  }
  regions.push({ kind: 'x', x: px, y: py + ph, w: pw, h: H - (py + ph) });
  if (yLabel) {
    const cy = py + ph / 2;
    const size = fitSize(yLabel, 2 * Math.min(cy - edge * 0.5, H - edge * 0.5 - cy));
    items.push(text(yLabel, edge + fs * 0.85, cy, size, fam, 'middle', -90));
  }
  regions.push({ kind: 'y', x: 0, y: py, w: px, h: ph });
  if (f.title) {
    items.push(text(f.title, px + pw / 2, edge * 0.6 + fs * 1.15, fs * 1.15, fam, 'middle'));
    regions.push({ kind: 'title', x: px, y: 0, w: pw, h: top });
  }

  mark('labels');
  // ---- Legend ----
  if (showLegend) {
    const m = fs * 0.6;
    let lx: number;
    let ly: number;
    if (above) {
      ly = edge * 0.6 + titleH;
      lx = px;
    } else if (outside) {
      lx = px + pw + fs;
      ly = py;
    } else {
      const place = (pos: string) => {
        let x = pos.endsWith('left') ? px + m : px + pw - m - legendW;
        // Keep it on the page even when wider than the plot
        x = Math.max(edge * 0.5, Math.min(x, W - edge * 0.5 - legendW));
        const y = pos.startsWith('top') ? py + m * 0.6 : py + ph - m - legendH;
        return { x, y };
      };
      let pos: string = f.legend;
      if (f.legend === 'auto') {
        // Like matplotlib's "best": the corner that covers the least data
        const shapes = items.filter((it) => it.t !== 'text' && (it.clip || (partsAll.length > 0 && (it.group === 'test' || it.group?.startsWith('series')))));
        let best = Infinity;
        for (const cand of ['top-right', 'top-left', 'bottom-right', 'bottom-left']) {
          const c = place(cand);
          const cost = coverage(shapes, { x: c.x, y: c.y, w: legendW, h: legendH });
          if (cost < best - 1e-9) {
            best = cost;
            pos = cand;
          }
        }
        // No free corner: put the legend above the plot instead of over the data
        if (best >= 3) return renderFigure(p, f, { ...opts, legendAbove: true });
      }
      ({ x: lx, y: ly } = place(pos));
      if (f.legend !== 'auto') {
        const shapes = items.filter((it) => it.t !== 'text' && (it.clip || (partsAll.length > 0 && (it.group === 'test' || it.group?.startsWith('series')))));
        if (coverage(shapes, { x: lx, y: ly, w: legendW, h: legendH }) >= 3)
          warn('The legend covers some data; choose another corner, "auto", or put it outside the plot.', '图例挡住了部分数据；可以换个角落、选“自动”，或放到图外。');
      }
    }
    // Rows of entries centred over the plot (legend above), or one column
    const rows = above ? Math.max(...flow.map((f0) => f0.row + f0.e.lines!.length)) : 0;
    let rowAt = 0;
    const rowWidth = (r0: number) => {
      const inRow = flow.filter((f0) => f0.row === r0);
      const last = inRow[inRow.length - 1];
      return last ? last.x + last.w : 0;
    };
    legendEntries.forEach((e, i) => {
      const fl = above ? flow[i] : null;
      const cy = fl ? ly + legendRowH * (fl.row + 0.5) : ly + legendRowH * (rowAt + 0.5);
      rowAt += e.lines!.length;
      const sx = fl ? Math.max(edge * 0.5, px + (pw - rowWidth(fl.row)) / 2) + fl.x : lx;
      if (e.kind === 'bar' || e.kind === 'histogram' || isGrouped(e.kind)) {
        items.push(rect(sx + legendSym * 0.2, cy - legendFs * 0.35, legendSym * 0.6, legendFs * 0.7, e.color, e.kind === 'box' ? e.color : INK, 0.5, e.kind === 'box' ? 0.25 : 1, false));
      } else {
        if (e.line) items.push({ ...line([[sx, cy], [sx + legendSym, cy]], e.color, e.lineWidth, false), dash: e.dash, cap: 'butt' });
        if (e.marker && e.marker !== 'none') items.push(...marker(e.marker, sx + legendSym / 2, cy, e.markerSize, e.color, e.filled, Math.max(0.4, e.lineWidth * 0.75), false));
      }
      e.lines!.forEach((l, k) => items.push(text(l, sx + legendSym + legendFs * 0.5, cy + legendFs * 0.35 + k * legendRowH, legendFs, fam, 'start')));
    });
    regions.push(above ? { kind: 'legend', x: edge, y: ly, w: W - 2 * edge, h: rows * legendRowH } : { kind: 'legend', x: lx, y: ly, w: legendW, h: legendH });
  }

  mark('legend');
  if (empty && series.length) warn('No numeric data to plot.', '没有可以作图的数值。');
  return { width: W, height: H, clip: { x: px, y: py, w: pw, h: ph }, items, regions, warnings, fits, comparison, ...(partsAll.length ? { factors: [first?.xCol?.name ?? '', series.find((r) => r.part !== null && r.s.split)?.sheet?.columns.find((c) => c.id === series.find((r) => r.part !== null && r.s.split)!.s.split)?.name ?? ''] as [string, string] } : {}), groups: grouped.map((r) => {
    const v = r.pts.map((q) => q.y);
    return { name: groupName(r), n: v.length, mean: mean(v), sd: spread(v, 'sd'), sem: spread(v, 'sem'), median: quantile([...v].sort((a, b) => a - b), 0.5) };
  }) };

  function text(s: string, x: number, y: number, size: number, family: FontFamily, anchor: 'start' | 'middle' | 'end', rot = 0): Prim {
    const lay = layoutText(s, size, family);
    return { t: 'text', x, y, rot, anchor, width: lay.width, runs: lay.runs, color: INK, family };
  }
}

const groupName = (r: Resolved) => (r.part === null ? r.label : `${r.label}, ${r.part}`).replace(/\\/g, '');

function fitSamples(r: Resolved, xLog: boolean, n: number): [number][] {
  const xs = r.pts.map((q) => q.x).filter((v) => Number.isFinite(v) && (!xLog || v > 0));
  if (!xs.length) return [];
  let lo = r.fitRange ? r.fitRange[0] : minOf(xs);
  let hi = r.fitRange ? r.fitRange[1] : maxOf(xs);
  if (r.fit && (r.fit.model === 'power' || r.fit.model === 'logarithmic')) lo = Math.max(lo, minOf(xs.filter((v) => v > 0)));
  if (lo === hi) return [[lo]];
  const out: [number][] = [];
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    out.push([xLog && lo > 0 ? lo * (hi / lo) ** t : lo + (hi - lo) * t]);
  }
  return out;
}

interface LegendEntry {
  label: string;
  color: string;
  kind: Series['kind'];
  line: boolean;
  marker: Series['marker'] | null;
  markerSize: number;
  lineWidth: number;
  filled: boolean;
  dash?: number[];
  fit?: boolean;
  /** Label split into lines when too long */
  lines?: string[];
}

/** Break a label at top-level ", " so each line fits; parts too long on their own stay whole. */
export function wrapLabel(label: string, room: number, width: (s: string) => number): string[] {
  if (width(label) <= room) return [label];
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < label.length; i++) {
    const ch = label[i];
    if (ch === '{' || ch === '(') depth++;
    else if (ch === '}' || ch === ')') depth = Math.max(0, depth - 1);
    else if (ch === ',' && depth === 0 && label[i + 1] === ' ') {
      parts.push(label.slice(start, i + 1));
      start = i + 2;
    }
  }
  parts.push(label.slice(start));
  const lines: string[] = [];
  for (const p of parts) {
    const cur = lines.length ? lines[lines.length - 1] : null;
    if (cur !== null && width(cur + ' ' + p) <= room) lines[lines.length - 1] = cur + ' ' + p;
    else lines.push(p);
  }
  return lines.map((l) => l.replace(/,$/, ''));
}

function buildLegend(series: Resolved[], f: Figure, lang: 'en' | 'zh'): LegendEntry[] {
  const out: LegendEntry[] = [];
  for (const r of series) {
    const s = r.s;
    if (isGrouped(s.kind)) continue;
    out.push({
      label: r.label,
      color: r.color,
      kind: s.kind,
      line: s.kind === 'line' || s.kind === 'linesymbol',
      marker: s.kind === 'scatter' || s.kind === 'linesymbol' ? s.marker : null,
      markerSize: Math.min(s.markerSize, f.fontSize * 0.8),
      lineWidth: s.lineWidth,
      filled: s.filled,
      dash: DASH[s.lineStyle],
    });
    if (r.fit && s.fit) {
      out.push({
        label: s.fit.label
          ? s.fit.label
          : s.fit.showEquation
          ? `${s.fit.showErrors ? r.fit.equationWithErrors : r.fit.equation}, R^{2} = ${r.fit.r2 >= 0.99995 ? r.fit.r2.toFixed(5) : r.fit.r2.toFixed(4)}`
          : lang === 'zh'
            ? `${r.label}（${MODEL_NAMES[s.fit.model].zh}拟合）`
            : `${r.label} (${MODEL_NAMES[s.fit.model].en.toLowerCase()} fit)`,
        color: s.fit.color ?? r.color,
        kind: 'line',
        line: true,
        marker: null,
        markerSize: 0,
        lineWidth: Math.max(0.5, s.lineWidth),
        filled: false,
        dash: DASH[s.fit.lineStyle],
        fit: true,
      });
    }
  }
  return out;
}

/** How much drawn data a rectangle would cover (sampled), used to place the legend. */
function coverage(shapes: Prim[], r: { x: number; y: number; w: number; h: number }): number {
  let cost = 0;
  const nx = 10;
  const ny = 5;
  const samples: [number, number][] = [];
  for (let i = 0; i <= nx; i++) for (let j = 0; j <= ny; j++) samples.push([r.x + (r.w * i) / nx, r.y + (r.h * j) / ny]);
  for (const s of shapes) {
    if (s.t === 'circle') {
      if (s.cx >= r.x - s.r && s.cx <= r.x + r.w + s.r && s.cy >= r.y - s.r && s.cy <= r.y + r.h + s.r) cost += 3;
      continue;
    }
    if (s.t !== 'path') continue;
    const pts = s.d.filter((c) => c[0] !== 'Z') as (['M', number, number] | ['L', number, number])[];
    if (s.fill && s.d.length === 5) {
      // Filled rectangle (bar): count covered samples
      const xs = pts.map((p) => p[1]);
      const ys = pts.map((p) => p[2]);
      const x0 = minOf(xs), x1 = maxOf(xs), y0 = minOf(ys), y1 = maxOf(ys);
      for (const [sx, sy] of samples) if (sx >= x0 && sx <= x1 && sy >= y0 && sy <= y1) cost += 1;
      continue;
    }
    for (let k = 1; k < pts.length; k++) {
      const [, ax, ay] = pts[k - 1];
      const [, bx, by] = pts[k];
      // Segment passes through the box: count it (sampled along its length)
      const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / 3));
      for (let t = 0; t <= steps; t++) {
        const x = ax + ((bx - ax) * t) / steps;
        const y = ay + ((by - ay) * t) / steps;
        if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) cost += 0.5;
      }
    }
  }
  return cost;
}

// ---------------- Primitive helpers ----------------

function line(pts: [number, number][], stroke: string, width: number, clip = true): Prim & { t: 'path' } {
  const d: PathCmd[] = pts.map(([x, y], i) => (i === 0 ? ['M', x, y] : ['L', x, y]));
  return { t: 'path', d, stroke, fill: null, width, clip };
}

function rect(x: number, y: number, w: number, h: number, fill: string | null, stroke: string | null, width: number, fillOpacity = 1, clip = true): Prim {
  return {
    t: 'path',
    d: [['M', x, y], ['L', x + w, y], ['L', x + w, y + h], ['L', x, y + h], ['Z']],
    fill,
    fillOpacity: fillOpacity < 1 ? fillOpacity : undefined,
    stroke,
    width,
    join: 'miter',
    clip,
  };
}

/** Every value beside its bar or box, spread sideways in a fixed pattern so that equal values stay visible */
function dots(r: Resolved, cx: number, half: number, Y: (v: number) => number, ok: (v: number) => boolean): Prim[] {
  return r.pts.flatMap((q, k): Prim[] => (ok(q.y) ? [{ t: 'circle', cx: cx + (r.pts.length > 1 ? ((((k + 1) * 0.618034) % 1) - 0.5) * half * 1.1 : 0), cy: Y(q.y), r: r.s.markerSize / 2.6, stroke: INK, fill: '#ffffff', width: 0.5, clip: false }] : []));
}

function errorBar(pos: number, v: number, e: number, map: (v: number) => number, ok: (v: number) => boolean, cap: number, color: string, width: number, dir: 'v' | 'h'): Prim[] {
  const lo = v - e;
  const hi = v + e;
  const a = ok(lo) ? map(lo) : null;
  const b = ok(hi) ? map(hi) : null;
  const c = map(v);
  const out: Prim[] = [];
  const seg = (p: number, q: number, r: number, s: number) => line(dir === 'v' ? [[p, q], [r, s]] : [[q, p], [s, r]], color, width);
  if (b !== null) out.push(seg(pos, c, pos, b), seg(pos - cap, b, pos + cap, b));
  if (a !== null) out.push(seg(pos, c, pos, a), seg(pos - cap, a, pos + cap, a));
  return out;
}

export function marker(kind: Series['marker'], x: number, y: number, size: number, color: string, filled: boolean, width: number, clip = true): Prim[] {
  const r = size / 2;
  const fill = filled ? color : '#FFFFFF';
  const poly = (pts: [number, number][]): Prim => ({ t: 'path', d: [...pts.map(([a, b], i): PathCmd => (i === 0 ? ['M', a, b] : ['L', a, b])), ['Z']], fill, stroke: color, width, join: 'miter', clip });
  switch (kind) {
    case 'circle':
      return [{ t: 'circle', cx: x, cy: y, r, fill, stroke: color, width, clip }];
    case 'square': {
      const a = r * 0.88;
      return [poly([[x - a, y - a], [x + a, y - a], [x + a, y + a], [x - a, y + a]])];
    }
    case 'triangle': {
      const a = r * 1.15;
      return [poly([[x, y - a], [x + a * 0.866, y + a * 0.5], [x - a * 0.866, y + a * 0.5]])];
    }
    case 'diamond': {
      const a = r * 1.2;
      return [poly([[x, y - a], [x + a * 0.75, y], [x, y + a], [x - a * 0.75, y]])];
    }
    case 'cross': {
      const a = r * 0.8;
      return [line([[x - a, y - a], [x + a, y + a]], color, Math.max(width, 0.6), clip), line([[x - a, y + a], [x + a, y - a]], color, Math.max(width, 0.6), clip)];
    }
    case 'plus':
      return [line([[x - r, y], [x + r, y]], color, Math.max(width, 0.6), clip), line([[x, y - r], [x, y + r]], color, Math.max(width, 0.6), clip)];
    case 'none':
      return [];
  }
}

export { textWidth };
