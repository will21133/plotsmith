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
  });
}

export function uniqueName(existing: string[], base: string): string {
  const set = new Set(existing);
  if (!set.has(base)) return base;
  for (let i = 2; ; i++) if (!set.has(`${base} ${i}`)) return `${base} ${i}`;
}

export interface SeriesSpec {
  kind: SeriesKind;
  /** Column name or id; omit to use row numbers */
  x?: string | null;
  y: string;
  y_error?: string | null;
  x_error?: string | null;
  label?: string;
  color?: string | null;
  marker?: Series['marker'];
  marker_size?: number;
  line_width?: number;
  line_style?: Series['lineStyle'];
  filled?: boolean;
  bins?: number | null;
  fit?: { model: FitModel; degree?: number; show_equation?: boolean; color?: string | null; line_style?: 'solid' | 'dash' | 'dot'; x_min?: number | null; x_max?: number | null; weighted?: boolean } | null;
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
    label: spec.label ?? '',
    color: spec.color ?? null,
    marker: spec.marker ?? (spec.kind === 'line' ? 'none' : 'circle'),
    markerSize: spec.marker_size ?? 4,
    lineWidth: spec.line_width ?? 1,
    lineStyle: spec.line_style ?? 'solid',
    filled: spec.filled ?? true,
    bins: spec.bins ?? null,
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
  let rest = cols;
  if (kind === 'histogram' || kind === 'box') {
    rest = cols.filter((c) => !isTextColumn(c) && !isErr(c.name));
  } else if (cols.length > 1) {
    x = cols[0].id;
    rest = cols.slice(1);
  } else if (isTextColumn(cols[0])) {
    throw new UserError('Choose at least one numeric column.', '请至少选择一列数值。');
  }
  const series: Series[] = [];
  for (let i = 0; i < rest.length; i++) {
    const c = rest[i];
    if (isTextColumn(c)) continue;
    if (kind !== 'histogram' && kind !== 'box' && isErr(c.name) && series.length) continue;
    const next = rest[i + 1];
    const err = next && kind !== 'histogram' && kind !== 'box' && isErr(next.name) ? next.id : null;
    series.push(makeSeries(sheet, { kind, x, y: c.id, y_error: err }));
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
    figures: p.figures.map((f) => ({ ...f, series: f.series.filter((x) => x.sheetId !== s.id) })),
  };
}

/** Remove a column and the series or error bars that use it. */
export function removeColumn(p: Project, sheetId: string, colId: string): Project {
  return {
    ...p,
    sheets: p.sheets.map((s) => (s.id === sheetId ? { ...s, columns: s.columns.filter((c) => c.id !== colId) } : s)),
    figures: p.figures.map((f) => ({
      ...f,
      series: f.series
        .filter((x) => !(x.sheetId === sheetId && x.y === colId))
        .map((x) =>
          x.sheetId !== sheetId ? x : { ...x, x: x.x === colId ? null : x.x, yErr: x.yErr === colId ? null : x.yErr, xErr: x.xErr === colId ? null : x.xErr },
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
    figures: p.figures.map((f) => ({ id: f.id, name: f.name, size_mm: [f.width, f.height], series: f.series.map((s) => `${s.kind}: ${s.label || describeCol(p, s)}`) })),
  };
}

function describeCol(p: Project, s: Series) {
  const sheet = p.sheets.find((x) => x.id === s.sheetId);
  return sheet?.columns.find((c) => c.id === s.y)?.name ?? s.y;
}
