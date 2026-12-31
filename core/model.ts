// Project data model and validation. Everything the app, the MCP server and the
// file format share lives here.
import { z } from 'zod';
import { TESTS } from './compare.ts';
import { DISTANCES, LINKAGES } from './cluster.ts';

export const APP_VERSION = '0.4.0';
export const FILE_EXT = '.plotsmith';

/** An error whose message is safe to show to the user. */
export class UserError extends Error {
  zh: string;
  constructor(en: string, zh?: string) {
    super(en);
    this.name = 'UserError';
    this.zh = zh ?? en;
  }
}

const id = z.string().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/);
const color = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Use a colour like #D55E00 (#RRGGBB)');
const text = (max: number) => z.string().max(max);

export const cellSchema = z.union([z.number().refine(Number.isFinite), z.string().max(2000), z.null()]);

export const columnSchema = z.object({
  id,
  name: text(200),
  unit: text(100).default(''),
  values: z.array(cellSchema).max(1_000_000),
});

export const sheetSchema = z.object({
  id,
  name: text(200),
  columns: z.array(columnSchema).max(500),
});

export const axisSchema = z.object({
  label: text(300).default(''),
  scale: z.enum(['linear', 'log']).default('linear'),
  min: z.number().finite().nullable().default(null),
  max: z.number().finite().nullable().default(null),
  grid: z.boolean().default(false),
  minorTicks: z.boolean().default(true),
  /** Major tick spacing (linear axes); null = automatic */
  step: z.number().positive().finite().nullable().default(null),
});

export const SERIES_KINDS = ['scatter', 'line', 'linesymbol', 'bar', 'histogram', 'box', 'means'] as const;
export const MARKERS = ['circle', 'square', 'triangle', 'diamond', 'cross', 'plus', 'none'] as const;
export const FIT_MODELS = ['linear', 'polynomial', 'exponential', 'exp_offset', 'power', 'logarithmic', 'gaussian'] as const;
export const PALETTES = ['okabe-ito', 'tab10', 'viridis', 'grayscale'] as const;
export const LEGEND_POSITIONS = ['auto', 'top-right', 'top-left', 'bottom-right', 'bottom-left', 'outside-top', 'outside-right', 'none'] as const;

export const fitSchema = z.object({
  model: z.enum(FIT_MODELS),
  degree: z.number().int().min(2).max(6).default(2),
  showEquation: z.boolean().default(true),
  /** Fit-line colour; null = same as the series */
  color: color.nullable().default(null),
  lineStyle: z.enum(['solid', 'dash', 'dot']).default('solid'),
  /** Only fit points with x in this range */
  xmin: z.number().finite().nullable().default(null),
  xmax: z.number().finite().nullable().default(null),
  /** Weight points by 1/σ² using the series' Y-error column */
  weighted: z.boolean().default(false),
  /** With weights: treat σ as absolute (do not scale errors by reduced χ²) */
  absoluteSigma: z.boolean().default(false),
  /** Show parameter uncertainties in the legend equation */
  showErrors: z.boolean().default(false),
  /** Custom legend text for the fit (empty = automatic) */
  label: z.string().max(300).default(''),
});

export const seriesSchema = z.object({
  id,
  kind: z.enum(SERIES_KINDS),
  sheetId: id,
  x: id.nullable().default(null),
  y: id,
  /** Mean and box plot: a second text column that splits every group (drawn side by side, in colours) */
  split: id.nullable().default(null),
  yErr: id.nullable().default(null),
  xErr: id.nullable().default(null),
  label: text(300).default(''),
  color: color.nullable().default(null),
  marker: z.enum(MARKERS).default('circle'),
  markerSize: z.number().min(0.5).max(30).default(4),
  lineWidth: z.number().min(0.1).max(10).default(1),
  lineStyle: z.enum(['solid', 'dash', 'dot']).default('solid'),
  filled: z.boolean().default(true),
  bins: z.number().int().min(1).max(500).nullable().default(null),
  /** Mean of repeated values: what the error bar shows */
  error: z.enum(['sd', 'sem', 'ci95']).default('sd'),
  /** Mean and box plot: every value as a point */
  points: z.boolean().default(false),
  fit: fitSchema.nullable().default(null),
});

export const compareSchema = z.object({
  test: z.enum(TESTS).default('welch'),
  show: z.enum(['stars', 'p']).default('stars'),
  /** first: every group against the first one */
  which: z.enum(['significant', 'all', 'first']).default('significant'),
  /** Column that names the subject, for paired and repeated measurements in long tables; without it every row is a subject */
  subject: id.nullable().optional(),
});

/** A page that shows other figures of the project side by side */
export const panelSchema = z.object({
  figures: z.array(id).max(24).default([]),
  columns: z.number().int().min(1).max(8).default(2),
  labels: z.enum(['A', 'a', '(a)', 'none']).default('A'),
  labelSize: z.number().min(4).max(48).default(12),
  /** Space between the figures in mm */
  gap: z.number().min(0).max(50).default(4),
});

/** Coloured cells: the numbers of a table, or how strongly its columns go together */
export const HEAT_COLORS = ['auto', 'viridis', 'blues', 'redblue'] as const;
export const heatmapSchema = z.object({
  sheetId: id,
  columns: z.array(id).max(200).default([]),
  /** Column with the names of the rows */
  rowNames: id.nullable().default(null),
  mode: z.enum(['values', 'correlation']).default('values'),
  method: z.enum(['pearson', 'spearman']).default('pearson'),
  /** Correlations only once, below the diagonal */
  half: z.boolean().default(false),
  numbers: z.boolean().default(true),
  /** Stars for correlations that differ from 0 */
  stars: z.boolean().default(false),
  /** auto: red–blue around 0 for data with both signs, otherwise viridis */
  colors: z.enum(HEAT_COLORS).default('auto'),
  min: z.number().finite().nullable().default(null),
  max: z.number().finite().nullable().default(null),
  /** Title of the colour bar */
  label: text(300).default(''),
  /** Values only: every row or column as standard deviations from its own mean */
  scale: z.enum(['none', 'rows', 'columns']).default('none'),
  /** Put rows or columns that are alike next to each other, with a tree at the side */
  cluster: z.enum(['none', 'rows', 'columns', 'both']).default('none'),
  linkage: z.enum(LINKAGES).default('average'),
  distance: z.enum(DISTANCES).default('euclidean'),
  tree: z.boolean().default(true),
});

export const figureSchema = z.object({
  id,
  name: text(200),
  width: z.number().min(20).max(600).default(85),
  height: z.number().min(20).max(600).default(65),
  fontFamily: z.enum(['sans', 'serif']).default('sans'),
  fontSize: z.number().min(4).max(36).default(8),
  axisWidth: z.number().min(0.1).max(5).default(0.75),
  palette: z.enum(PALETTES).default('okabe-ito'),
  title: text(300).default(''),
  frame: z.enum(['box', 'open']).default('open'),
  ticks: z.enum(['out', 'in']).default('out'),
  legend: z.enum(LEGEND_POSITIONS).default('auto'),
  /** Ticks also on the top and right axes (box frame) */
  mirrorTicks: z.boolean().default(false),
  x: axisSchema.default(() => axisSchema.parse({})),
  y: axisSchema.default(() => axisSchema.parse({})),
  /** Test between the groups of a mean or box plot, drawn as brackets; calculated anew whenever the data change */
  compare: compareSchema.nullable().default(null),
  panels: panelSchema.nullable().default(null),
  heatmap: heatmapSchema.nullable().default(null),
  series: z.array(seriesSchema).max(100).default([]),
});

export const projectSchema = z.object({
  format: z.literal('plotsmith'),
  version: z.literal(1),
  name: text(200),
  sheets: z.array(sheetSchema).max(200),
  figures: z.array(figureSchema).max(500),
});

export type Cell = z.infer<typeof cellSchema>;
export type Column = z.infer<typeof columnSchema>;
export type Sheet = z.infer<typeof sheetSchema>;
export type PanelSpec = z.infer<typeof panelSchema>;
export type HeatmapSpec = z.infer<typeof heatmapSchema>;
export type CompareSpec = z.infer<typeof compareSchema>;
export type Axis = z.infer<typeof axisSchema>;
export type Series = z.infer<typeof seriesSchema>;
export type SeriesKind = Series['kind'];
export type Marker = Series['marker'];
export type FitSpec = z.infer<typeof fitSchema>;
export type FitModel = FitSpec['model'];
export type Figure = z.infer<typeof figureSchema>;
export type Project = z.infer<typeof projectSchema>;
export type Palette = Figure['palette'];
export type LegendPosition = Figure['legend'];

let counter = 0;
/** Short random id, unique enough within one project. */
export function newId(prefix: string): string {
  counter = (counter + 1) % 1296;
  const rnd = Math.floor(Math.random() * 36 ** 6).toString(36).padStart(6, '0');
  return `${prefix}_${Date.now().toString(36).slice(-4)}${counter.toString(36).padStart(2, '0')}${rnd}`;
}

export function emptyProject(name = 'Untitled'): Project {
  return { format: 'plotsmith', version: 1, name, sheets: [], figures: [] };
}

/** Validates and fills defaults. Throws a UserError that names the first problem. */
export function parseProject(value: unknown): Project {
  const r = projectSchema.safeParse(value);
  if (!r.success) {
    const issue = r.error.issues[0];
    const where = issue.path.join('.');
    throw new UserError(`Invalid project file at ${where || 'root'}: ${issue.message}`, `项目文件格式不正确（${where || '根'}）：${issue.message}`);
  }
  checkReferences(r.data);
  return r.data;
}

/** Every series must point at a sheet and columns that exist. */
export function checkReferences(p: Project) {
  const ids = new Set<string>();
  const unique = (x: string) => {
    if (ids.has(x)) throw new UserError(`Duplicate id: ${x}`, `编号重复：${x}`);
    ids.add(x);
  };
  for (const s of p.sheets) {
    unique(s.id);
    for (const c of s.columns) unique(c.id);
  }
  for (const f of p.figures) {
    unique(f.id);
    if (f.heatmap) {
      const sheet = p.sheets.find((x) => x.id === f.heatmap!.sheetId);
      if (!sheet) throw new UserError(`Heat map "${f.name}" uses a sheet that does not exist.`, `热图“${f.name}”引用的数据表不存在。`);
      for (const col of [...f.heatmap.columns, f.heatmap.rowNames]) if (col && !sheet.columns.some((c) => c.id === col)) throw new UserError(`Heat map "${f.name}" uses a column that does not exist in sheet "${sheet.name}".`, `热图“${f.name}”引用的列在数据表“${sheet.name}”中不存在。`);
    }
    if (f.compare?.subject && !p.sheets.some((x) => x.columns.some((c) => c.id === f.compare!.subject))) throw new UserError(`The test in "${f.name}" uses a column that does not exist.`, `“${f.name}”的检验引用的列不存在。`);
    for (const s of f.series) {
      unique(s.id);
      const sheet = p.sheets.find((x) => x.id === s.sheetId);
      if (!sheet) throw new UserError(`Series "${s.label || s.id}" uses a sheet that does not exist.`, `数据系列“${s.label || s.id}”引用的数据表不存在。`);
      for (const col of [s.x, s.y, s.yErr, s.xErr, s.split]) {
        if (col && !sheet.columns.some((c) => c.id === col)) {
          throw new UserError(`Series "${s.label || s.id}" uses a column that does not exist in sheet "${sheet.name}".`, `数据系列“${s.label || s.id}”引用的列在数据表“${sheet.name}”中不存在。`);
        }
      }
    }
  }
}

export function findSheet(p: Project, sheetRef: string): Sheet {
  const s = p.sheets.find((x) => x.id === sheetRef) ?? p.sheets.find((x) => x.name === sheetRef);
  if (!s) throw new UserError(`No sheet "${sheetRef}". Sheets: ${p.sheets.map((x) => x.name).join(', ') || '(none)'}`, `找不到数据表“${sheetRef}”。`);
  return s;
}

/** Find a column by id, exact name, or case-insensitive name. */
export function findColumn(sheet: Sheet, ref: string): Column {
  const header = (x: Column) => (x.unit ? `${x.name} (${x.unit})` : x.name);
  const c =
    sheet.columns.find((x) => x.id === ref) ??
    sheet.columns.find((x) => x.name === ref) ??
    sheet.columns.find((x) => header(x) === ref) ??
    sheet.columns.find((x) => x.name.toLowerCase() === ref.toLowerCase() || header(x).toLowerCase() === ref.toLowerCase());
  if (!c) throw new UserError(`No column "${ref}" in sheet "${sheet.name}". Columns: ${sheet.columns.map((x) => x.name).join(', ')}`, `数据表“${sheet.name}”中没有列“${ref}”。`);
  return c;
}

export function findFigure(p: Project, ref: string): Figure {
  const f = p.figures.find((x) => x.id === ref) ?? p.figures.find((x) => x.name === ref);
  if (!f) throw new UserError(`No figure "${ref}". Figures: ${p.figures.map((x) => `${x.name} (${x.id})`).join(', ') || '(none)'}`, `找不到图“${ref}”。`);
  return f;
}

/** Numeric value of a cell, or null if it is empty or not a number. */
export function num(v: Cell | undefined): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string') {
    const t = v.trim();
    if (!t) return null;
    const n = Number(t);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/** True if most non-empty cells are text rather than numbers. */
export function isTextColumn(c: Column): boolean {
  let n = 0;
  let t = 0;
  for (const v of c.values) {
    if (v === null || v === '') continue;
    if (num(v) === null) t++;
    else n++;
  }
  return t > 0 && t >= n;
}

export function rowCount(s: Sheet): number {
  return s.columns.reduce((m, c) => Math.max(m, c.values.length), 0);
}

/** Size presets in millimetres. */
/** Size presets in millimetres, each with type and line weights that read well at that size. */
export const SIZE_PRESETS = [
  { id: 'single', en: 'Single column', zh: '单栏', width: 85, height: 65, fontSize: 8, axisWidth: 0.75, lineWidth: 1, markerSize: 4 },
  { id: 'onehalf', en: '1.5 column', zh: '1.5 栏', width: 120, height: 85, fontSize: 8, axisWidth: 0.75, lineWidth: 1, markerSize: 4 },
  { id: 'double', en: 'Double column', zh: '双栏', width: 175, height: 110, fontSize: 9, axisWidth: 0.8, lineWidth: 1.2, markerSize: 4.5 },
  { id: 'square', en: 'Square', zh: '正方形', width: 80, height: 80, fontSize: 8, axisWidth: 0.75, lineWidth: 1, markerSize: 4 },
  { id: 'slide', en: 'Slide 16:9', zh: '幻灯片 16:9', width: 240, height: 135, fontSize: 18, axisWidth: 1.5, lineWidth: 2.5, markerSize: 8 },
  { id: 'poster', en: 'Poster panel', zh: '海报', width: 400, height: 300, fontSize: 28, axisWidth: 2.5, lineWidth: 4, markerSize: 12 },
] as const;

export type SizePreset = (typeof SIZE_PRESETS)[number];

/**
 * Apply a size preset: page size, type and line weights. Series lines and markers are set from the preset
 * itself, never scaled from their current values, so applying presets in any order gives the same result.
 */
export function applyPreset(f: Figure, pr: SizePreset): Figure {
  return {
    ...f,
    width: pr.width,
    height: pr.height,
    fontSize: pr.fontSize,
    axisWidth: pr.axisWidth,
    series: f.series.map((s) => ({ ...s, lineWidth: pr.lineWidth, markerSize: pr.markerSize })),
  };
}
