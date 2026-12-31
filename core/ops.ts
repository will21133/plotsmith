// Project edits shared by the interface and the MCP server.
import {
  axisSchema,
  figureSchema,
  fitSchema,
  findColumn,
  findFigure,
  findSheet,
  isTextColumn,
  newId,
  rowCount,
  seriesSchema,
  UserError,
  type Figure,
  type FitModel,
  type Project,
  type Series,
  type SeriesKind,
  type Sheet,
} from './model.ts';
import { columnHeader } from './table.ts';
import { summarize } from './stats.ts';
import { figureSize, members } from './panels.ts';
import { num } from './model.ts';

export function fitFromSpec(f: NonNullable<SeriesSpec['fit']>) {
  return fitSchema.parse({
    model: f.model,
    degree: f.degree ?? 2,
    showEquation: f.show_equation ?? true,
    color: f.color ?? null,
    lineStyle: f.line_style ?? 'solid',
    xmin: f.x_min ?? null,
    xmax: f.x_max ?? null,
    weighted: f.weighted ?? false,
    absoluteSigma: f.absolute_sigma ?? false,
    showErrors: f.show_errors ?? false,
    label: f.label ?? '',
  });
}

/** Copy the look of one figure (size, fonts, frame, ticks, palette, legend, grid) onto another, keeping its data, labels and limits. */
export const STYLE_ASPECTS = ['size', 'fonts', 'lines', 'palette', 'frame', 'ticks', 'grid', 'legend'] as const;
export type StyleAspect = (typeof STYLE_ASPECTS)[number];
/** Legend position depends on where each figure's data are, so it is not copied unless asked for. */
export const DEFAULT_STYLE_ASPECTS: StyleAspect[] = ['size', 'fonts', 'lines', 'palette', 'frame', 'ticks', 'grid'];

/**
 * Copy the look of one figure to another. Series line widths and marker sizes are set to the
 * source's values (the first series of the source), not scaled, so copying twice changes nothing.
 */
export function withStyle(target: Figure, src: Figure, aspects: readonly StyleAspect[] = DEFAULT_STYLE_ASPECTS): Figure {
  const has = (a: StyleAspect) => aspects.includes(a);
  const out: Figure = { ...target, x: { ...target.x }, y: { ...target.y } };
  if (has('size')) Object.assign(out, { width: src.width, height: src.height });
  if (has('fonts')) Object.assign(out, { fontFamily: src.fontFamily, fontSize: src.fontSize });
  if (has('lines')) {
    out.axisWidth = src.axisWidth;
    const ref = src.series[0];
    if (ref) out.series = target.series.map((s) => ({ ...s, lineWidth: ref.lineWidth, markerSize: ref.markerSize }));
  }
  if (has('palette')) out.palette = src.palette;
  if (has('frame')) out.frame = src.frame;
  if (has('ticks')) Object.assign(out, { ticks: src.ticks, mirrorTicks: src.mirrorTicks });
  if (has('legend')) out.legend = src.legend;
  if (has('grid')) {
    out.x = { ...out.x, grid: src.x.grid, minorTicks: src.x.minorTicks };
    out.y = { ...out.y, grid: src.y.grid, minorTicks: src.y.minorTicks };
  }
  return out;
}

/** A figure in the same shape (snake_case) as the MCP create/update inputs, so it can be passed back. */
export function figureSpec(p: Project, ref: string) {
  const f = findFigure(p, ref);
  const axis = (a: Figure['x']) => ({ label: a.label, scale: a.scale, min: a.min, max: a.max, grid: a.grid, minor_ticks: a.minorTicks, step: a.step });
  return {
    id: f.id,
    name: f.name,
    title: f.title,
    width_mm: figureSize(p, f)[0],
    height_mm: figureSize(p, f)[1],
    ...(f.heatmap ? { heatmap: heatmapInfo(p, f) } : {}),
    ...(f.panels ? { page_of: members(p, f).map((x) => x.name), columns: f.panels.columns, labels: f.panels.labels } : {}),
    font_family: f.fontFamily,
    font_size: f.fontSize,
    axis_width: f.axisWidth,
    palette: f.palette,
    legend: f.legend,
    frame: f.frame,
    ticks: f.ticks,
    mirror_ticks: f.mirrorTicks,
    compare: f.compare && { test: f.compare.test, show: f.compare.show, pairs: f.compare.which, ...(f.compare.subject ? { subject: p.sheets.flatMap((x) => x.columns).find((c) => c.id === f.compare!.subject)?.name } : {}) },
    x_axis: axis(f.x),
    y_axis: axis(f.y),
    series: f.series.map((s) => {
      const sheet = p.sheets.find((x) => x.id === s.sheetId);
      const col = (id: string | null) => (id ? (sheet?.columns.find((c) => c.id === id)?.name ?? id) : null);
      return {
        id: s.id,
        sheet: sheet?.name,
        kind: s.kind,
        x: col(s.x),
        y: col(s.y),
        y_error: col(s.yErr),
        x_error: col(s.xErr),
        ...(s.split ? { split: col(s.split) } : {}),
        label: s.label,
        color: s.color,
        marker: s.marker,
        marker_size: s.markerSize,
        line_width: s.lineWidth,
        line_style: s.lineStyle,
        filled: s.filled,
        bins: s.bins,
        ...(s.kind === 'means' ? { error_bars: s.error } : {}),
        ...(s.kind === 'means' || s.kind === 'box' ? { show_points: s.points } : {}),
        fit: s.fit && {
          model: s.fit.model,
          degree: s.fit.degree,
          show_equation: s.fit.showEquation,
          show_errors: s.fit.showErrors,
          label: s.fit.label,
          color: s.fit.color,
          line_style: s.fit.lineStyle,
          x_min: s.fit.xmin,
          x_max: s.fit.xmax,
          weighted: s.fit.weighted,
          absolute_sigma: s.fit.absoluteSigma,
        },
      };
    }),
  };
}

export function uniqueName(existing: string[], base: string): string {
  const set = new Set(existing);
  if (!set.has(base)) return base;
  // "Figure 2" → "Figure 3", not "Figure 2 2"
  const m = base.match(/^(.*?)\s+(\d+)$/);
  const stem = m ? m[1] : base;
  for (let i = m ? Number(m[2]) + 1 : 2; ; i++) if (!set.has(`${stem} ${i}`)) return `${stem} ${i}`;
}

export interface SeriesSpec {
  kind: SeriesKind;
  /** Column name or id; omit to use row numbers */
  x?: string | null;
  y: string;
  y_error?: string | null;
  x_error?: string | null;
  split?: string | null;
  label?: string;
  color?: string | null;
  marker?: Series['marker'];
  marker_size?: number;
  line_width?: number;
  line_style?: Series['lineStyle'];
  filled?: boolean;
  bins?: number | null;
  error_bars?: Series['error'];
  show_points?: boolean;
  fit?: { model: FitModel; degree?: number; show_equation?: boolean; color?: string | null; line_style?: 'solid' | 'dash' | 'dot'; x_min?: number | null; x_max?: number | null; weighted?: boolean; absolute_sigma?: boolean; show_errors?: boolean; label?: string } | null;
}

/** Build a series from column names (or ids). */
export function makeSeries(sheet: Sheet, spec: SeriesSpec): Series {
  const col = (ref: string | null | undefined) => (ref === null || ref === undefined || ref === '' ? null : findColumn(sheet, ref).id);
  const y = findColumn(sheet, spec.y);
  const yText = isTextColumn(y);
  if (yText) throw new UserError(`Column "${y.name}" contains text, not numbers.`, `列“${y.name}”是文字，不是数值。`);
  return seriesSchema.parse({
    id: newId('ser'),
    kind: spec.kind,
    sheetId: sheet.id,
    x: col(spec.x),
    y: y.id,
    yErr: col(spec.y_error),
    xErr: col(spec.x_error),
    split: col(spec.split),
    label: spec.label ?? '',
    color: spec.color ?? null,
    marker: spec.marker ?? (spec.kind === 'line' ? 'none' : 'circle'),
    markerSize: spec.marker_size ?? 4,
    lineWidth: spec.line_width ?? 1,
    lineStyle: spec.line_style ?? 'solid',
    filled: spec.filled ?? true,
    bins: spec.bins ?? null,
    error: spec.error_bars ?? 'sd',
    points: spec.show_points ?? spec.kind === 'means',
    fit: spec.fit ? fitFromSpec(spec.fit) : null,
  });
}

/**
 * A sensible first figure from selected columns: the first numeric column is x
 * (or a text column for bars), and each remaining numeric column becomes a series.
 * A column named like "SD", "SE", "error" right after a y column becomes its error bar.
 */
export function quickFigure(p: Project, sheet: Sheet, kind: SeriesKind, columnIds: string[], name?: string): Figure {
  const cols = (columnIds.length ? columnIds : sheet.columns.map((c) => c.id)).map((id) => findColumn(sheet, id));
  if (!cols.length) throw new UserError('The sheet has no columns.', '数据表没有列。');
  // English names need word boundaries; Chinese names do not have them
  const isErr = (n: string) => {
    const t = n.trim();
    return /^(sd|se|sem|std|stdev|err|error|±|uncertainty|ci)\b/i.test(t) || /\b(sd|se|sem|error)$/i.test(t) || /^(误差|标准差|标准误|不确定度|偏差|±)|(误差|标准差|标准误|不确定度)$/.test(t);
  };
  let x: string | null = null;
  let split: string | null = null;
  let rest = cols;
  if (kind === 'means' || kind === 'box') {
    rest = cols.filter((c) => !isTextColumn(c) && !isErr(c.name));
    // One column that names the group of every row: groups come from it
    const cat = cols.find((c) => isTextColumn(c) && new Set(c.values.filter((v) => v !== null)).size < c.values.filter((v) => v !== null).length);
    if (cat && rest.length) {
      x = cat.id;
      // Several columns chosen on purpose stand side by side over the same groups: before and after, for example
      const several = columnIds.length > 0 && rest.length > 1;
      if (!several) rest = rest.slice(0, 1);
      // A second such column with a few names: two factors, drawn side by side
      const levels = (c: (typeof cols)[number]) => new Set(c.values.filter((v) => v !== null && v !== '')).size;
      if (!several) split = cols.find((c) => c !== cat && isTextColumn(c) && levels(c) >= 2 && levels(c) <= 8 && levels(c) * levels(cat) * 2 <= rest[0].values.filter((v) => num(v) !== null).length)?.id ?? null;
    }
  } else if (kind === 'histogram') {
    rest = cols.filter((c) => !isTextColumn(c) && !isErr(c.name));
  } else if (kind === 'bar' && !columnIds.length && cols.some(isTextColumn)) {
    // Nothing selected: bars go over the first text column (the categories)
    const cat = cols.find(isTextColumn)!;
    x = cat.id;
    rest = cols.filter((c) => c.id !== cat.id);
  } else if (cols.length > 1) {
    x = cols[0].id;
    rest = cols.slice(1);
  } else if (isTextColumn(cols[0])) {
    throw new UserError('Choose at least one numeric column.', '请至少选择一列数值。');
  }
  const series: Series[] = [];
  const markers: Series['marker'][] = ['circle', 'square', 'triangle', 'diamond', 'cross', 'plus'];
  const errs = rest.filter((c) => isErr(c.name));
  const used = new Set<string>();
  // An error column belongs to the series whose name it starts with ("Control SD" → "Control"); otherwise the next column
  const errorFor = (c: (typeof rest)[number], i: number) => {
    const byName = errs.find((e) => !used.has(e.id) && e.name.trim().toLowerCase().startsWith(c.name.trim().toLowerCase()) && e.name.length > c.name.length);
    if (byName) return byName;
    const next = rest[i + 1];
    return next && isErr(next.name) && !used.has(next.id) && !errs.some((e) => e.id === next.id && rest.some((o) => o !== c && !isErr(o.name) && e.name.toLowerCase().startsWith(o.name.toLowerCase()) && e.name.length > o.name.length)) ? next : null;
  };
  for (let i = 0; i < rest.length; i++) {
    const c = rest[i];
    if (isTextColumn(c)) continue;
    if (kind !== 'histogram' && kind !== 'box' && kind !== 'means' && isErr(c.name) && (series.length || used.has(c.id))) continue;
    const err = kind !== 'histogram' && kind !== 'box' && kind !== 'means' ? errorFor(c, i) : null;
    if (err) used.add(err.id);
    const spec: SeriesSpec = { kind, x, y: c.id, y_error: err?.id ?? null, split };
    if (kind === 'scatter' || kind === 'linesymbol') spec.marker = markers[series.length % markers.length];
    series.push(makeSeries(sheet, spec));
  }
  if (!series.length) throw new UserError('Choose at least one numeric column.', '请至少选择一列数值。');
  return figureSchema.parse({
    id: newId('fig'),
    name: name ?? uniqueName(p.figures.map((f) => f.name), sheet.name),
    series,
  });
}

/** Deep-merge a partial figure (axes merged field by field) and validate. */
export function patchFigure(f: Figure, patch: Record<string, unknown>): Figure {
  const next: Record<string, unknown> = { ...f };
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) continue;
    if ((k === 'x' || k === 'y') && v && typeof v === 'object') next[k] = axisSchema.parse({ ...f[k], ...(v as object) });
    else if (k === 'compare' && v && typeof v === 'object') next[k] = { ...f.compare, ...v };
    else if (k === 'id' || k === 'series') continue;
    else next[k] = v;
  }
  const r = figureSchema.safeParse(next);
  if (!r.success) {
    const i = r.error.issues[0];
    throw new UserError(`Invalid value for ${i.path.join('.')}: ${i.message}`, `“${i.path.join('.')}”的值不正确：${i.message}`);
  }
  return r.data;
}

export function patchSeries(s: Series, patch: Record<string, unknown>): Series {
  const r = seriesSchema.safeParse({ ...s, ...patch, id: s.id, sheetId: s.sheetId });
  if (!r.success) {
    const i = r.error.issues[0];
    throw new UserError(`Invalid value for ${i.path.join('.')}: ${i.message}`, `“${i.path.join('.')}”的值不正确：${i.message}`);
  }
  return r.data;
}

/** Remove a sheet and any series that use it. */
export function removeSheet(p: Project, sheetRef: string): Project {
  const s = findSheet(p, sheetRef);
  return {
    ...p,
    sheets: p.sheets.filter((x) => x.id !== s.id),
    figures: p.figures.filter((f) => f.heatmap?.sheetId !== s.id).map((f) => ({ ...f, ...(f.compare?.subject && s.columns.some((c) => c.id === f.compare!.subject) ? { compare: { ...f.compare, subject: null } } : {}), series: f.series.filter((x) => x.sheetId !== s.id) })),
  };
}

/** Remove a column and the series or error bars that use it. */
export function removeColumn(p: Project, sheetId: string, colId: string): Project {
  return {
    ...p,
    sheets: p.sheets.map((s) => (s.id === sheetId ? { ...s, columns: s.columns.filter((c) => c.id !== colId) } : s)),
    figures: p.figures.map((f) => ({
      ...f,
      ...(f.compare?.subject === colId ? { compare: { ...f.compare, subject: null } } : {}),
      ...(f.heatmap?.sheetId === sheetId ? { heatmap: { ...f.heatmap, columns: f.heatmap.columns.filter((c) => c !== colId), rowNames: f.heatmap.rowNames === colId ? null : f.heatmap.rowNames } } : {}),
      series: f.series
        .filter((x) => !(x.sheetId === sheetId && x.y === colId))
        .map((x) =>
          x.sheetId !== sheetId ? x : { ...x, x: x.x === colId ? null : x.x, yErr: x.yErr === colId ? null : x.yErr, xErr: x.xErr === colId ? null : x.xErr, split: x.split === colId ? null : x.split },
        ),
    })),
  };
}

export function describeSheet(s: Sheet) {
  return {
    id: s.id,
    name: s.name,
    rows: rowCount(s),
    columns: s.columns.map((c) => {
      const text = isTextColumn(c);
      const nums: number[] = [];
      let missing = 0;
      for (const v of c.values) {
        const x = num(v);
        if (x === null) missing++;
        else nums.push(x);
      }
      const st = summarize(nums, missing);
      const r = (v: number) => (Number.isFinite(v) ? Number(v.toPrecision(6)) : null);
      return text
        ? { id: c.id, name: c.name, header: columnHeader(c), type: 'text', values: [...new Set(c.values.filter((v) => v !== null && v !== ''))].slice(0, 30) }
        : { id: c.id, name: c.name, header: columnHeader(c), unit: c.unit, type: 'number', n: st.n, missing: st.missing, mean: r(st.mean), sd: r(st.sd), min: r(st.min), median: r(st.median), max: r(st.max) };
    }),
  };
}

export function describeFigure(p: Project, ref: string) {
  const f = findFigure(p, ref);
  return {
    ...f,
    series: f.series.map((s) => {
      const sheet = p.sheets.find((x) => x.id === s.sheetId);
      const name = (id: string | null) => (id ? (sheet?.columns.find((c) => c.id === id)?.name ?? id) : null);
      return { ...s, sheet: sheet?.name, xColumn: name(s.x), yColumn: name(s.y), yErrColumn: name(s.yErr), xErrColumn: name(s.xErr) };
    }),
  };
}

export function projectOutline(p: Project) {
  return {
    name: p.name,
    sheets: p.sheets.map((s) => ({ id: s.id, name: s.name, rows: rowCount(s), columns: s.columns.map((c) => columnHeader(c)) })),
    figures: p.figures.map((f) => ({ id: f.id, name: f.name, size_mm: figureSize(p, f), ...(f.panels ? { page_of: members(p, f).map((x) => x.name) } : {}), ...(f.heatmap ? { heatmap: heatmapInfo(p, f) } : {}), series: f.series.map((s) => `${s.kind}: ${s.label || describeCol(p, s)}`) })),
  };
}

/** A heat map in the words of the MCP inputs */
export function heatmapInfo(p: Project, f: Figure) {
  const h = f.heatmap!;
  const sheet = p.sheets.find((x) => x.id === h.sheetId);
  const col = (id: string) => sheet?.columns.find((c) => c.id === id)?.name ?? id;
  return { sheet: sheet?.name, columns: h.columns.map(col), row_names: h.rowNames && col(h.rowNames), mode: h.mode, ...(h.mode === 'correlation' ? { method: h.method, half: h.half, stars: h.stars } : {}), numbers: h.numbers, colors: h.colors, min: h.min, max: h.max, label: h.label, ...(h.mode === 'values' && h.scale !== 'none' ? { scale: h.scale } : {}), ...(h.cluster !== 'none' ? { cluster: h.cluster, linkage: h.linkage, ...(h.mode === 'values' ? { distance: h.distance } : {}), tree: h.tree } : {}) };
}

/** A heat map of the chosen columns, or of all columns with numbers */
export function quickHeatmap(p: Project, sheet: Sheet, mode: 'values' | 'correlation', columnIds: string[], name?: string): Figure {
  const cols = (columnIds.length ? columnIds : sheet.columns.map((c) => c.id)).map((id) => findColumn(sheet, id));
  const numeric = cols.filter((c) => !isTextColumn(c) && c.values.some((v) => num(v) !== null)).slice(0, 200);
  if (numeric.length < (mode === 'correlation' ? 2 : 1)) throw new UserError('Choose at least two columns with numbers.', '请至少选择两列数值。');
  // Names of the rows: the first text column, also when it was not selected
  const names = cols.find(isTextColumn) ?? sheet.columns.find(isTextColumn);
  const side = Math.min(150, Math.max(70, 28 + numeric.length * 11));
  const rows = mode === 'correlation' ? numeric.length : rowCount(sheet);
  return figureSchema.parse({
    id: newId('fig'),
    name: name ?? uniqueName(p.figures.map((f) => f.name), sheet.name),
    width: side,
    height: mode === 'correlation' ? Math.max(55, side - 14) : Math.min(200, Math.max(45, 20 + rows * 6)),
    heatmap: { sheetId: sheet.id, columns: numeric.map((c) => c.id), rowNames: mode === 'values' ? names?.id ?? null : null, mode, numbers: numeric.length <= 12 && rows <= 25 },
  });
}

function describeCol(p: Project, s: Series) {
  const sheet = p.sheets.find((x) => x.id === s.sheetId);
  return sheet?.columns.find((c) => c.id === s.y)?.name ?? s.y;
}
