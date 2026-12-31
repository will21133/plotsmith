// Plotsmith MCP server. Lets AI assistants (Claude, Cursor, …) import data, make
// figures, fit curves and export publication-ready files. It works on the same
// project folder as the desktop app, so the user sees every change live and can
// keep editing by hand.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { readFileSync, statSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { resolve, extname, basename, dirname, isAbsolute, join } from 'node:path';
import { homedir } from 'node:os';
import {
  APP_VERSION,
  FIT_MODELS,
  HEAT_COLORS,
  heatmapSchema,
  isTextColumn,
  LEGEND_POSITIONS,
  MARKERS,
  PALETTES,
  SERIES_KINDS,
  panelSchema,
  SIZE_PRESETS,
  UserError,
  emptyProject,
  findColumn,
  findFigure,
  findSheet,
  newId,
  num,
  type Project,
} from '../core/model.ts';
import { parseTable, sheetFromColumns, sheetFromTable } from '../core/table.ts';
import { workbook } from '../app/xlsx.ts';
import { figureSize } from '../core/panels.ts';
import { comparisonReport, TESTS } from '../core/compare.ts';
import { heatTable } from '../core/heatmap.ts';
import { DISTANCES, LINKAGES } from '../core/cluster.ts';
import { decodeText } from '../core/numbers.ts';
import { DEFAULT_STYLE_ASPECTS, describeSheet, figureSpec, fitFromSpec, makeSeries, patchFigure, patchSeries, projectOutline, quickFigure,
  quickHeatmap, removeSheet, STYLE_ASPECTS, uniqueName, withStyle, type SeriesSpec, type StyleAspect } from '../core/ops.ts';
import { fitModel, MODEL_INFO } from '../core/fit.ts';
import { exampleProject } from '../core/examples.ts';
import { applyPreset, figureSchema, type Figure } from '../core/model.ts';
import { renderFigure } from '../core/render.ts';
import { Store } from '../app/store.ts';
import { exportFigure, type ExportFormat } from '../app/export.ts';

const MAX_IMPORT = 50 * 1024 * 1024;
const DELIMITER_NAMES: Record<string, string> = { ',': 'comma', '\t': 'tab', ';': 'semicolon', ' ': 'whitespace', '|': 'pipe' };

export function createMcpServer(store: Store): McpServer {
  const server = new McpServer(
    { name: 'plotsmith', version: APP_VERSION },
    {
      instructions:
        'Plotsmith makes publication-quality scientific figures. Typical flow: create_project → import_data (CSV/TSV file or inline columns) → create_figure → render_figure to look at it → adjust with update_figure / update_series → fit_curve if needed → export_figure (PDF/SVG for journals, PNG at 300–600 dpi). Sizes are in millimetres, fonts in points. Labels support x^2, x^{-1}, H_2O markup. The user sees every change in the Plotsmith app.',
    },
  );

  const ok = (data: unknown) => ({ content: [{ type: 'text' as const, text: typeof data === 'string' ? data : JSON.stringify(data, null, 2) }] });
  const fail = (e: unknown) => ({
    isError: true,
    content: [
      {
        type: 'text' as const,
        text: e instanceof UserError ? (e.message === 'Project not found.' ? 'Project not found. Call list_projects to see project ids.' : e.message) : `Unexpected error: ${(e as Error)?.message ?? e}`,
      },
    ],
  });
  const wrap =
    <A,>(fn: (a: A) => Promise<unknown> | unknown) =>
    async (a: A) => {
      try {
        const r = await fn(a);
        if (r && typeof r === 'object' && 'content' in (r as any)) return r as any;
        return ok(r);
      } catch (e) {
        return fail(e);
      }
    };

  /** Read, change and save a project in one step. */
  const edit = <T,>(id: string, fn: (p: Project) => { project: Project; result: T }): T => {
    const p = store.read(id);
    const { project, result } = fn(p);
    store.write(id, project);
    return result;
  };

  const exportRoot = () => process.env.PLOTSMITH_EXPORT_DIR || join(homedir(), 'Downloads');

  // ---------- Shared schemas ----------
  const pid = z.string().describe('Project id from list_projects or create_project');
  const sheetRef = z.string().describe('Sheet name or id');
  const figRef = z.string().describe('Figure name or id');
  const fitSpec = z
    .object({
      model: z.enum(FIT_MODELS).describe(Object.entries(MODEL_INFO).map(([k, v]) => `${k}: ${v.formula(2)}`).join('; ')),
      degree: z.number().int().min(2).max(6).optional().describe('Polynomial degree (2–6)'),
      show_equation: z.boolean().optional().describe('Show the fitted equation and R² in the legend (default true)'),
      color: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Use a colour like #D55E00 (#RRGGBB)').nullable().optional().describe('Fit-line colour; omit to use the series colour'),
      line_style: z.enum(['solid', 'dash', 'dot']).optional(),
      x_min: z.number().nullable().optional().describe('Only fit points with x ≥ x_min'),
      x_max: z.number().nullable().optional().describe('Only fit points with x ≤ x_max'),
      weighted: z.boolean().optional().describe('Weight points by 1/σ² from the series y_error column'),
      absolute_sigma: z.boolean().optional().describe('With weighted: errors from σ alone instead of scaled by √(reduced χ²)'),
      show_errors: z.boolean().optional().describe('Legend equation with uncertainties, e.g. y = (23.17 ± 0.15)x + (0.04 ± 0.03)'),
      label: z.string().max(300).optional().describe('Custom legend text for the fit line (replaces the equation)'),
    })
    .describe('Curve fit drawn over the series');
  const seriesSpec = z.object({
    kind: z.enum(SERIES_KINDS).describe('scatter, line, linesymbol (line with markers), bar, histogram (of y values), box (box plot of y values) or means (bar of the mean of repeated values, with error bar; use this for replicates instead of calculating means yourself)'),
    x: z.string().nullable().optional().describe('X column name. Text columns give category axes (bars). Omit for row numbers and histograms. For means and box: a text column that names the group of every row, or omit it when every column is a group of its own.'),
    y: z.string().describe('Y column name'),
    y_error: z.string().nullable().optional().describe('Column with ± error (SD, SEM …) drawn as error bars'),
    x_error: z.string().nullable().optional().describe('Column with horizontal ± error'),
    split: z.string().nullable().optional().describe('For means and box with x: a second text column (second factor) that splits every group into bars side by side, one colour per value. Several series over the same x stand side by side too, one per series.'),
    label: z.string().optional().describe('Legend label (default: the y column name)'),
    color: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Use a colour like #D55E00 (#RRGGBB)').nullable().optional().describe('Colour as #RRGGBB; omit to use the palette'),
    marker: z.enum(MARKERS).optional(),
    marker_size: z.number().min(0.5).max(30).optional().describe('Marker size in points (default 4)'),
    line_width: z.number().min(0.1).max(10).optional().describe('Line width in points (default 1)'),
    line_style: z.enum(['solid', 'dash', 'dot']).optional(),
    filled: z.boolean().optional().describe('Filled (true) or hollow (false) markers'),
    bins: z.number().int().min(1).max(500).nullable().optional().describe('Histogram bin count; omit for automatic'),
    error_bars: z.enum(['sd', 'sem', 'ci95']).optional().describe('For means: what the error bar shows (default sd). Say which one in the caption.'),
    show_points: z.boolean().optional().describe('For means and box: draw every value as a point (default true for means)'),
    fit: fitSpec.nullable().optional(),
  });
  const axisSpec = z
    .object({
      label: z.string().optional().describe('Axis title; markup like "Time (s)", "Area (m^2)", "k_{on}"'),
      scale: z.enum(['linear', 'log']).optional(),
      min: z.number().nullable().optional().describe('Lower bound; null for automatic'),
      max: z.number().nullable().optional().describe('Upper bound; null for automatic'),
      grid: z.boolean().optional().describe('Light grid lines at major ticks'),
      minor_ticks: z.boolean().optional(),
      step: z.number().positive().nullable().optional().describe('Major tick spacing (linear axes); null for automatic'),
    })
    .optional();
  const style = {
    name: z.string().optional().describe('Figure name (shown in the app and used as the file name)'),
    title: z.string().optional().describe('Title above the plot; usually left empty for journal figures'),
    preset: z
      .enum(SIZE_PRESETS.map((p) => p.id) as [string, ...string[]])
      .optional()
      .describe(
        'Size preset; sets page size, font size, axis width and every series line width and marker size to fixed values for that size (applying it again changes nothing). width_mm, height_mm, font_size and axis_width given in the same call win over it. ' +
          SIZE_PRESETS.map((p) => `${p.id}: ${p.width}×${p.height} mm, ${p.fontSize} pt`).join('; '),
      ),
    width_mm: z.number().min(20).max(600).optional(),
    height_mm: z.number().min(20).max(600).optional(),
    font_family: z.enum(['sans', 'serif']).optional().describe('sans = Arial/Helvetica, serif = Times'),
    font_size: z.number().min(4).max(36).optional().describe('Base font size in points (journals: 7–9)'),
    axis_width: z.number().min(0.1).max(5).optional().describe('Axis line width in points'),
    palette: z.enum(PALETTES).optional().describe('okabe-ito (colour-blind safe, default), tab10, viridis, grayscale'),
    legend: z.enum(LEGEND_POSITIONS).optional(),
    frame: z.enum(['box', 'open']).optional().describe('open = left and bottom axes only; box = closed frame'),
    ticks: z.enum(['out', 'in']).optional(),
    mirror_ticks: z.boolean().optional().describe('Ticks also on top and right (with frame "box")'),
    compare: z
      .object({
        test: z.enum(TESTS).optional().describe('welch = t test without assuming equal variances (default); paired = paired t test, pairs in the same row; mannwhitney = rank test; tukey = one-way analysis of variance with Tukey-Kramer comparisons; repeated = repeated-measures analysis of variance, one row per subject and one column per condition, with Greenhouse-Geisser correction and paired comparisons; twoway = two-way analysis of variance (Type III) for groups side by side, then comparisons at each place on the axis; mixed = one factor between subjects and one within (for example treatment and control, each measured before and after): the figure needs two factors, either split, or one column per condition over the same groups. welch, paired and mannwhitney are adjusted by Holm when there are several pairs.'),
        show: z.enum(['stars', 'p']).optional(),
        pairs: z.enum(['significant', 'all', 'first']).optional().describe('Which brackets to draw; first = every group against the first one'),
        subject: z.string().nullable().optional().describe('For paired, repeated and mixed in a long table (one value per row): column that names the subject. Subjects of different groups need different names. Without it every row is one subject'),
      })
      .nullable()
      .optional()
      .describe('Significance test between the groups of a means or box plot, drawn as brackets. Choose the test for the design of the experiment before looking at p values, and tell the user which one you used; do not try several until one is significant. null removes it.'),
    x_axis: axisSpec,
    y_axis: axisSpec,
  };
  type Style = { [K in keyof typeof style]?: any };
  const stylePatch = (s: Style) => {
    const patch: Record<string, unknown> = {};
    if (s.title !== undefined) patch.title = s.title;
    if (s.width_mm !== undefined) patch.width = s.width_mm;
    if (s.height_mm !== undefined) patch.height = s.height_mm;
    if (s.font_family !== undefined) patch.fontFamily = s.font_family;
    if (s.font_size !== undefined) patch.fontSize = s.font_size;
    if (s.axis_width !== undefined) patch.axisWidth = s.axis_width;
    if (s.palette !== undefined) patch.palette = s.palette;
    if (s.legend !== undefined) patch.legend = s.legend;
    if (s.frame !== undefined) patch.frame = s.frame;
    if (s.ticks !== undefined) patch.ticks = s.ticks;
    if (s.mirror_ticks !== undefined) patch.mirrorTicks = s.mirror_ticks;
    if (s.compare !== undefined) patch.compare = s.compare && { ...(s.compare.subject !== undefined ? { subject: s.compare.subject } : {}), ...(s.compare.test ? { test: s.compare.test } : {}), ...(s.compare.show ? { show: s.compare.show } : {}), ...(s.compare.pairs ? { which: s.compare.pairs } : {}) };
    for (const [k, a] of [['x', s.x_axis], ['y', s.y_axis]] as const) {
      if (!a) continue;
      const ax: Record<string, unknown> = {};
      if (a.label !== undefined) ax.label = a.label;
      if (a.scale !== undefined) ax.scale = a.scale;
      if (a.min !== undefined) ax.min = a.min;
      if (a.max !== undefined) ax.max = a.max;
      if (a.grid !== undefined) ax.grid = a.grid;
      if (a.minor_ticks !== undefined) ax.minorTicks = a.minor_ticks;
      if (a.step !== undefined) ax.step = a.step;
      patch[k] = ax;
    }
    return patch;
  };
  const seriesPatch = (s: Partial<SeriesSpec>) => {
    const out: Record<string, unknown> = {};
    if (s.label !== undefined) out.label = s.label;
    if (s.color !== undefined) out.color = s.color;
    if (s.marker !== undefined) out.marker = s.marker;
    if (s.marker_size !== undefined) out.markerSize = s.marker_size;
    if (s.line_width !== undefined) out.lineWidth = s.line_width;
    if (s.line_style !== undefined) out.lineStyle = s.line_style;
    if (s.filled !== undefined) out.filled = s.filled;
    if (s.bins !== undefined) out.bins = s.bins;
    if (s.error_bars !== undefined) out.error = s.error_bars;
    if (s.show_points !== undefined) out.points = s.show_points;
    if (s.kind !== undefined) out.kind = s.kind;
    if (s.fit !== undefined) out.fit = s.fit ? fitFromSpec(s.fit) : null;
    return out;
  };
  /** Style edits, size preset (with matching type scale) and a unique name. */
  const restyle = (p: Project, f: Figure, a: Style): Figure => {
    const patch = stylePatch(a);
    const cmp = patch.compare as { subject?: string | null } | null | undefined;
    if (cmp?.subject) {
      const sheet = p.sheets.find((x) => x.id === f.series[0]?.sheetId);
      if (!sheet) throw new UserError('subject needs a figure with data.');
      cmp.subject = findColumn(sheet, cmp.subject).id;
    }
    let nf = patchFigure(f, patch);
    if (a.preset) nf = applyPreset(nf, SIZE_PRESETS.find((x) => x.id === a.preset)!);
    if (a.name !== undefined && a.name !== f.name) nf = { ...nf, name: uniqueName(p.figures.filter((x) => x.id !== f.id).map((x) => x.name), a.name) };
    // Explicit sizes win over the preset
    if (a.width_mm !== undefined) nf.width = a.width_mm;
    if (a.height_mm !== undefined) nf.height = a.height_mm;
    if (a.font_size !== undefined) nf.fontSize = a.font_size;
    if (a.axis_width !== undefined) nf.axisWidth = a.axis_width;
    return nf;
  };
  const figureResult = (p: Project, ref: string, requestedName?: string) => {
    const f = findFigure(p, ref);
    const scene = renderFigure(p, f);
    const colName = (s: Figure['series'][number]) => p.sheets.find((x) => x.id === s.sheetId)?.columns.find((c) => c.id === s.y)?.name ?? '';
    return {
      figure: { id: f.id, name: f.name, size_mm: figureSize(p, f), series: f.series.map((s) => ({ id: s.id, kind: s.kind, label: s.label || colName(s) })) },
      ...(requestedName && requestedName !== f.name ? { note: `A figure named "${requestedName}" already exists, so this one is "${f.name}".` } : {}),
      fits: scene.fits.map((x) => fitSummary(x.result, x.label)),
      ...(scene.groups.length ? { groups: scene.groups } : {}),
      ...(scene.comparison ? { comparison: comparisonReport(scene.comparison, scene.groups.map((g) => g.name), scene.factors) } : {}),
      warnings: scene.warnings.map((w) => w.en),
      next: 'Call render_figure to look at it, or export_figure to save it.',
    };
  };

  // ---------- Tools ----------

  server.registerTool(
    'list_projects',
    { title: 'List projects', description: 'List Plotsmith projects, most recently changed first.', inputSchema: {}, annotations: { readOnlyHint: true } },
    wrap(() => store.list().map((p) => ({ id: p.id, name: p.name, sheets: p.sheets, figures: p.figures, modified: new Date(p.modified).toISOString() }))),
  );

  server.registerTool(
    'create_project',
    {
      title: 'Create project',
      description: 'Create a new project. Set example=true to get a project with sample data and five finished figures (scatter with linear fit, line plot, grouped bars, histogram, box plot).',
      inputSchema: { name: z.string().max(200).describe('Project name'), example: z.boolean().optional() },
    },
    wrap(({ name, example }: { name: string; example?: boolean }) => {
      const p = example ? { ...exampleProject('en'), name } : emptyProject(name);
      const id = store.create(p);
      return { id, ...projectOutline(p) };
    }),
  );

  server.registerTool(
    'get_project',
    { title: 'Get project', description: 'Sheets (with column names) and figures in a project.', inputSchema: { project_id: pid }, annotations: { readOnlyHint: true } },
    wrap(({ project_id }: { project_id: string }) => ({ id: project_id, ...projectOutline(store.read(project_id)) })),
  );

  server.registerTool(
    'import_data',
    {
      title: 'Import data',
      description:
        'Add a sheet from an Excel workbook (.xlsx), a CSV, TSV or whitespace-separated text file (give an absolute path) or from text you pass directly. The delimiter, header row and units in headers like "Time (s)" are detected automatically.',
      inputSchema: {
        project_id: pid,
        path: z.string().optional().describe('Absolute path to an Excel .xlsx, .csv, .tsv, .txt or .dat file'),
        worksheet: z.string().optional().describe('For Excel: which worksheet (default: the first that is not empty)'),
        text: z.string().optional().describe('The table as text, if not reading a file'),
        sheet_name: z.string().optional().describe('Name for the new sheet (default: file name)'),
        has_header: z.boolean().optional().describe('Override header detection'),
      },
    },
    wrap(({ project_id, path, worksheet, text, sheet_name, has_header }: { project_id: string; path?: string; worksheet?: string; text?: string; sheet_name?: string; has_header?: boolean }) => {
      let src = text;
      let others: string[] = [];
      let name = sheet_name;
      if (path) {
        if (!isAbsolute(path) && !/^~[\\/]/.test(path)) throw new UserError(`Give an absolute path (for example /Users/me/data/${basename(path)}); "${path}" is relative and Plotsmith cannot tell which folder you mean.`);
        const p = path.startsWith('~') ? join(homedir(), path.slice(2)) : resolve(path);
        const excel = ['.xlsx', '.xlsm'].includes(extname(p).toLowerCase());
        if (!excel && !['.csv', '.tsv', '.txt', '.dat', '.tab'].includes(extname(p).toLowerCase())) throw new UserError('Only .xlsx, .csv, .tsv, .txt, .dat and .tab files can be imported.');
        let st;
        try {
          st = statSync(p);
        } catch {
          throw new UserError(`File not found: ${p}`);
        }
        if (st.size > MAX_IMPORT) throw new UserError('The file is larger than 50 MB.');
        if (excel) {
          const all = workbook(readFileSync(p), worksheet);
          if (all.length > 1) others = all.slice(1).map((x) => x.name);
          src = all[0].text;
          name ??= all.length > 1 || worksheet ? all[0].name : basename(p, extname(p));
        } else {
          src = decodeText(readFileSync(p));
          name ??= basename(p, extname(p));
        }
      }
      if (src === undefined) throw new UserError('Give either path or text.');
      const t = parseTable(src, { header: has_header });
      return edit(project_id, (p) => {
        const sheet = sheetFromTable(uniqueName(p.sheets.map((s) => s.name), (name || 'Data').slice(0, 200)), t);
        return { project: { ...p, sheets: [...p.sheets, sheet] }, result: { ...describeSheet(sheet), detected: { delimiter: DELIMITER_NAMES[t.delimiter] ?? t.delimiter, header: t.hasHeader, ...(t.notes.length ? { notes: t.notes.map((n) => n.en) } : {}) }, ...(others.length ? { other_worksheets: others } : {}) } };
      });
    }),
  );

  server.registerTool(
    'add_sheet',
    {
      title: 'Add sheet from columns',
      description: 'Add a sheet from column arrays, e.g. data you computed or read from a paper. Columns may differ in length.',
      inputSchema: {
        project_id: pid,
        name: z.string().max(200),
        columns: z
          .array(z.object({ name: z.string().max(200), unit: z.string().max(100).optional(), values: z.array(z.union([z.number(), z.string(), z.null()])).max(200000) }))
          .min(1)
          .max(500),
      },
    },
    wrap(({ project_id, name, columns }: { project_id: string; name: string; columns: { name: string; unit?: string; values: (number | string | null)[] }[] }) =>
      edit(project_id, (p) => {
        const sheet = sheetFromColumns(uniqueName(p.sheets.map((s) => s.name), name), columns);
        return { project: { ...p, sheets: [...p.sheets, sheet] }, result: describeSheet(sheet) };
      }),
    ),
  );

  server.registerTool(
    'describe_sheet',
    {
      title: 'Describe sheet',
      description: 'Column names, units, types and summary statistics (n, mean, SD, min, median, max). Optionally returns rows.',
      inputSchema: { project_id: pid, sheet: sheetRef, rows: z.number().int().min(0).max(2000).optional().describe('Also return the first N rows') },
      annotations: { readOnlyHint: true },
    },
    wrap(({ project_id, sheet, rows }: { project_id: string; sheet: string; rows?: number }) => {
      const s = findSheet(store.read(project_id), sheet);
      const d: any = describeSheet(s);
      if (rows) {
        d.data = [];
        for (let i = 0; i < Math.min(rows, d.rows); i++) d.data.push(Object.fromEntries(s.columns.map((c) => [c.name, c.values[i] ?? null])));
      }
      return d;
    }),
  );

  server.registerTool(
    'create_figure',
    {
      title: 'Create figure',
      description:
        'Create a figure from one sheet. Give series explicitly, or give columns + kind for a quick plot (first column = x, the rest = y; a column named SD/SE/error after a y column becomes its error bars). Defaults are journal-ready: 85×65 mm single column, Arial 8 pt, colour-blind-safe palette.',
      inputSchema: {
        project_id: pid,
        sheet: sheetRef,
        series: z.array(seriesSpec).max(50).optional(),
        kind: z.enum(SERIES_KINDS).optional().describe('For a quick plot from columns'),
        columns: z.array(z.string()).optional().describe('For a quick plot: column names, x first'),
        ...style,
      },
    },
    wrap((a: { project_id: string; sheet: string; series?: SeriesSpec[]; kind?: any; columns?: string[] } & Style) =>
      edit(a.project_id, (p) => {
        const sheet = findSheet(p, a.sheet);
        let fig;
        if (a.series?.length) {
          fig = figureSchema.parse({ id: newId('fig'), name: uniqueName(p.figures.map((f) => f.name), a.name || sheet.name), series: a.series.map((s) => makeSeries(sheet, s)) });
        } else if (a.kind) {
          fig = quickFigure(p, sheet, a.kind, (a.columns ?? []).map((c) => findColumn(sheet, c).id), a.name ? uniqueName(p.figures.map((f) => f.name), a.name) : undefined);
        } else throw new UserError('Give series, or kind (and optionally columns) for a quick plot.');
        fig = restyle(p, fig, { ...a, name: undefined });
        const next = { ...p, figures: [...p.figures, fig] };
        return { project: next, result: figureResult(next, fig.id, a.name) };
      }),
    ),
  );

  server.registerTool(
    'heat_map',
    {
      title: 'Heat map',
      description: 'Draw a table as coloured cells (mode values: every row of the sheet is a row of cells, every column a column), or the correlations between columns (mode correlation). Give figure to change an existing heat map; only the fields you give change. The result lists the correlations with n and unadjusted p. Style fields of update_figure (size, font, title, axis labels) work on it as well.',
      inputSchema: {
        project_id: pid,
        sheet: sheetRef.optional().describe('Needed for a new heat map'),
        figure: figRef.optional().describe('An existing heat map to change'),
        columns: z.array(z.string()).max(200).optional().describe('Columns with numbers (default: all)'),
        row_names: z.string().nullable().optional().describe('Column that names the rows'),
        mode: z.enum(['values', 'correlation']).optional(),
        method: z.enum(['pearson', 'spearman']).optional(),
        half: z.boolean().optional().describe('Correlations only below the diagonal'),
        numbers: z.boolean().optional().describe('Write the numbers into the cells'),
        stars: z.boolean().optional().describe('Stars for correlations with p < 0.05 (not adjusted for many tests; say so in the caption)'),
        colors: z.enum(HEAT_COLORS).optional().describe('auto: blue-white-red around 0 for correlations and data with both signs, otherwise viridis'),
        min: z.number().nullable().optional(),
        max: z.number().nullable().optional(),
        label: z.string().optional().describe('Title of the colour bar, e.g. "Concentration (mg/L)"'),
        scale: z.enum(['none', 'rows', 'columns']).optional().describe('Values only: standardise every row or column (z scores), usual for gene expression by rows'),
        cluster: z.enum(['none', 'rows', 'columns', 'both']).optional().describe('Hierarchical clustering: puts rows or columns that are alike next to each other and draws the tree. For correlations any choice but none clusters the columns by 1 - r'),
        linkage: z.enum(LINKAGES).optional().describe('Default average (UPGMA)'),
        distance: z.enum(DISTANCES).optional().describe('Values only: euclidean (default) or 1 - correlation'),
        tree: z.boolean().optional().describe('Draw the tree (default true)'),
        ...(({ compare: _c, x_axis: _x, y_axis: _y, palette: _p, legend: _l, ticks: _t, mirror_ticks: _m, ...rest }) => rest)(style),
      },
    },
    wrap((a: { project_id: string; sheet?: string; figure?: string; columns?: string[]; row_names?: string | null; mode?: 'values' | 'correlation'; method?: 'pearson' | 'spearman'; half?: boolean; numbers?: boolean; stars?: boolean; colors?: (typeof HEAT_COLORS)[number]; min?: number | null; max?: number | null; label?: string; scale?: string; cluster?: string; linkage?: string; distance?: string; tree?: boolean } & Style) =>
      edit(a.project_id, (p) => {
        const old = a.figure ? findFigure(p, a.figure) : null;
        if (old && !old.heatmap) throw new UserError(`"${old.name}" is not a heat map.`);
        if (!old && !a.sheet) throw new UserError('Give the sheet for the new heat map.');
        const sheet = a.sheet ? findSheet(p, a.sheet) : findSheet(p, old!.heatmap!.sheetId);
        const ids = a.columns?.map((c) => findColumn(sheet, c));
        const text = ids?.find((c) => isTextColumn(c));
        if (text) throw new UserError(`Column "${text.name}" contains text, not numbers. Use it as row_names.`);
        const base = old && !a.sheet ? old : quickHeatmap(p, sheet, a.mode ?? old?.heatmap?.mode ?? 'values', ids?.map((c) => c.id) ?? [], a.name ? uniqueName(p.figures.map((f) => f.name), a.name) : undefined);
        const given = Object.fromEntries((['mode', 'method', 'half', 'numbers', 'stars', 'colors', 'min', 'max', 'label', 'scale', 'cluster', 'linkage', 'distance', 'tree'] as const).flatMap((k) => (a[k] !== undefined ? [[k, a[k]]] : [])));
        const heatmap = heatmapSchema.parse({ ...base.heatmap, ...given, ...(ids ? { columns: ids.map((c) => c.id) } : {}), ...(a.row_names !== undefined ? { rowNames: a.row_names === null ? null : findColumn(sheet, a.row_names).id } : {}) });
        const fig = restyle(p, { ...(old ?? base), heatmap }, { ...a, name: old ? a.name : undefined });
        const next = { ...p, figures: old ? p.figures.map((f) => (f.id === fig.id ? fig : f)) : [...p.figures, fig] };
        const x = heatTable(next, heatmap);
        const r3 = (v: number | null) => (v === null ? null : Number(v.toPrecision(3)));
        return { project: next, result: { ...figureResult(next, fig.id, a.name), ...(heatmap.mode === 'correlation' && x.columns.length <= 30 ? { correlations: x.rows.flatMap((row, i) => x.columns.flatMap((col, j) => (row !== col && x.cells[i][j] !== null && (heatmap.half || j < i) ? [{ a: row, b: col, r: r3(x.cells[i][j]), p: r3(x.p![i][j]) }] : []))), rows_used: x.n } : { rows: x.rows.length, columns: x.columns.length }), ...(x.rowTree && x.rows.length <= 100 ? { row_order: x.rows } : {}), ...(x.columnTree && x.columns.length <= 100 ? { column_order: x.columns } : {}) } };
      }),
    ),
  );

  server.registerTool(
    'combine_figures',
    {
      title: 'Several figures on one page',
      description: 'Put figures of the project side by side on one page with letters A, B, C, as journals ask for. The page is a figure of its own: render_figure and export_figure work on it, and it follows every change of its parts. Figures keep their size and font size; for a double column of about 180 mm use two figures of 85 to 88 mm. Give page to change an existing page.',
      inputSchema: {
        project_id: pid,
        figures: z.array(z.string()).min(1).max(24).optional().describe('Figure ids or names in reading order (needed for a new page)'),
        page: z.string().optional().describe('Id or name of an existing page to change'),
        name: z.string().max(200).optional(),
        columns: z.number().int().min(1).max(8).optional().describe('Figures per row (default 2)'),
        labels: z.enum(['A', 'a', '(a)', 'none']).optional(),
        label_size: z.number().min(4).max(48).optional().describe('In points (default 12)'),
        gap_mm: z.number().min(0).max(50).optional(),
      },
    },
    wrap((a: { project_id: string; figures?: string[]; page?: string; name?: string; columns?: number; labels?: 'A' | 'a' | '(a)' | 'none'; label_size?: number; gap_mm?: number }) =>
      edit(a.project_id, (p) => {
        const old = a.page ? findFigure(p, a.page) : null;
        if (old && !old.panels) throw new UserError(`"${old.name}" is a single figure, not a page.`);
        const parts = a.figures?.map((r) => findFigure(p, r));
        const nested = parts?.find((f) => f.panels);
        if (nested) throw new UserError(`"${nested.name}" is a page itself and cannot be put on another page.`);
        if (!old && !parts) throw new UserError('Give the figures for the new page.');
        const panels = panelSchema.parse({ ...(old?.panels ?? {}), ...(parts ? { figures: [...new Set(parts.map((f) => f.id))] } : {}), ...(a.columns ? { columns: a.columns } : {}), ...(a.labels ? { labels: a.labels } : {}), ...(a.label_size ? { labelSize: a.label_size } : {}), ...(a.gap_mm !== undefined ? { gap: a.gap_mm } : {}) });
        const others = p.figures.filter((f) => f.id !== old?.id).map((f) => f.name);
        const fig = figureSchema.parse({ ...(old ?? { id: newId('fig') }), name: a.name ? uniqueName(others, a.name) : old?.name ?? uniqueName(others, 'Page'), panels });
        const next = { ...p, figures: old ? p.figures.map((f) => (f.id === fig.id ? fig : f)) : [...p.figures, fig] };
        return { project: next, result: figureResult(next, fig.id, a.name) };
      }),
    ),
  );

  server.registerTool(
    'update_figure',
    {
      title: 'Update figure',
      description: 'Change size, fonts, axes (labels, log scale, limits, grid), legend, palette, frame or title. Only the fields you give change.',
      inputSchema: { project_id: pid, figure: figRef, ...style },
    },
    wrap((a: { project_id: string; figure: string } & Style) =>
      edit(a.project_id, (p) => {
        const f = findFigure(p, a.figure);
        const nf = restyle(p, f, a);
        const next = { ...p, figures: p.figures.map((x) => (x.id === f.id ? nf : x)) };
        return { project: next, result: figureResult(next, f.id, a.name) };
      }),
    ),
  );

  server.registerTool(
    'add_series',
    {
      title: 'Add series',
      description: 'Add a data series to a figure. The sheet can differ from the other series.',
      inputSchema: { project_id: pid, figure: figRef, sheet: sheetRef, series: seriesSpec },
    },
    wrap(({ project_id, figure, sheet, series }: { project_id: string; figure: string; sheet: string; series: SeriesSpec }) =>
      edit(project_id, (p) => {
        const f = findFigure(p, figure);
        const s = makeSeries(findSheet(p, sheet), series);
        const next = { ...p, figures: p.figures.map((x) => (x.id === f.id ? { ...x, series: [...x.series, s] } : x)) };
        return { project: next, result: figureResult(next, f.id) };
      }),
    ),
  );

  const findSeries = (p: Project, figure: string, ref: string) => {
    const f = findFigure(p, figure);
    const i = /^\d+$/.test(ref) ? Number(ref) - 1 : f.series.findIndex((s) => s.id === ref || s.label === ref);
    const colOf = (s: Figure['series'][number]) => {
      const sh = p.sheets.find((x) => x.id === s.sheetId);
      if (!sh) return null;
      try {
        return findColumn(sh, ref).id;
      } catch {
        return null;
      }
    };
    const byCol = i >= 0 ? i : f.series.findIndex((s) => colOf(s) === s.y);
    if (byCol < 0 || !f.series[byCol]) {
      const list = f.series.map((s, i) => `${i + 1}: ${s.label || p.sheets.find((x) => x.id === s.sheetId)?.columns.find((c) => c.id === s.y)?.name} (${s.id})`).join('; ');
      throw new UserError(`No series "${ref}" in figure "${f.name}". Series: ${list || '(none)'}. Use a 1-based index, an id, a label or the y column name.`);
    }
    return { f, s: f.series[byCol] };
  };

  server.registerTool(
    'update_series',
    {
      title: 'Update series',
      description:
        'Change a series: its columns (x, y, y_error, x_error, split; null clears an optional one), its sheet, how it looks (kind, colour, marker, line, label, bins), or its curve fit (fit: null removes it). Only the fields you give change; unknown fields are rejected.',
      inputSchema: {
        project_id: pid,
        figure: figRef,
        series: z.string().describe('1-based index, series id, label or y column name'),
        changes: seriesSpec
          .partial()
          .extend({ sheet: z.string().optional().describe('Move the series to another sheet; columns with the same names are kept') })
          .strict(),
      },
    },
    wrap(({ project_id, figure, series, changes }: { project_id: string; figure: string; series: string; changes: Partial<SeriesSpec> & { sheet?: string } }) =>
      edit(project_id, (p) => {
        const { f, s } = findSeries(p, figure, series);
        let ns = patchSeries(s, seriesPatch(changes));
        const dataKeys = ['x', 'y', 'y_error', 'x_error', 'split'] as const;
        if (changes.sheet !== undefined || dataKeys.some((k) => changes[k] !== undefined)) {
          const from = p.sheets.find((x) => x.id === s.sheetId);
          const to = changes.sheet !== undefined ? findSheet(p, changes.sheet) : from;
          if (!to) throw new UserError('The series has no sheet; give sheet.');
          const nameOf = (id: string | null) => (id && from ? from.columns.find((c) => c.id === id)?.name ?? null : null);
          // Keep a column by name when the series moves to another sheet
          const carry = (id: string | null) => {
            const n = nameOf(id);
            return n !== null && to.columns.some((c) => c.name === n) ? n : null;
          };
          const pick = (k: (typeof dataKeys)[number], cur: string | null) => (changes[k] !== undefined ? changes[k] : to === from ? nameOf(cur) : carry(cur));
          const y = pick('y', s.y);
          if (!y) throw new UserError(`Sheet "${to.name}" has no column "${nameOf(s.y)}"; give y.`);
          const made = makeSeries(to, { kind: ns.kind, x: pick('x', s.x), y, y_error: pick('y_error', s.yErr), x_error: pick('x_error', s.xErr), split: pick('split', s.split) });
          ns = { ...ns, sheetId: to.id, x: made.x, y: made.y, yErr: made.yErr, xErr: made.xErr, split: made.split };
        }
        const next = { ...p, figures: p.figures.map((x) => (x.id === f.id ? { ...x, series: x.series.map((y) => (y.id === s.id ? ns : y)) } : x)) };
        return { project: next, result: figureResult(next, f.id) };
      }),
    ),
  );

  server.registerTool(
    'remove_series',
    {
      title: 'Remove series',
      description: 'Remove a series from a figure.',
      inputSchema: { project_id: pid, figure: figRef, series: z.string().describe('1-based index, series id, label or y column name') },
      annotations: { destructiveHint: true },
    },
    wrap(({ project_id, figure, series }: { project_id: string; figure: string; series: string }) =>
      edit(project_id, (p) => {
        const { f, s } = findSeries(p, figure, series);
        const next = { ...p, figures: p.figures.map((x) => (x.id === f.id ? { ...x, series: x.series.filter((y) => y.id !== s.id) } : x)) };
        return { project: next, result: figureResult(next, f.id) };
      }),
    ),
  );

  server.registerTool(
    'delete_figure',
    { title: 'Delete figure', description: 'Delete a figure (its data stays in the sheet).', inputSchema: { project_id: pid, figure: figRef }, annotations: { destructiveHint: true } },
    wrap(({ project_id, figure }: { project_id: string; figure: string }) =>
      edit(project_id, (p) => {
        const f = findFigure(p, figure);
        return { project: { ...p, figures: p.figures.filter((x) => x.id !== f.id) }, result: { deleted: f.name } };
      }),
    ),
  );

  server.registerTool(
    'get_figure',
    { title: 'Get figure settings', description: 'All settings of a figure, including series and the columns they use.', inputSchema: { project_id: pid, figure: figRef }, annotations: { readOnlyHint: true } },
    wrap(({ project_id, figure }: { project_id: string; figure: string }) => figureSpec(store.read(project_id), figure)),
  );

  server.registerTool(
    'copy_style',
    {
      title: 'Copy style',
      description:
        'Make other figures look like one figure. By default copies size, fonts, lines (axis width, series line widths and marker sizes), palette, frame, ticks and grid; the legend position is kept per figure unless you include "legend". Data, labels and axis limits stay.',
      inputSchema: {
        project_id: pid,
        from_figure: figRef,
        to_figures: z.array(z.string()).optional().describe('Figure names or ids; omit for all other figures'),
        include: z.array(z.enum(STYLE_ASPECTS)).min(1).optional().describe(`What to copy; default ${DEFAULT_STYLE_ASPECTS.join(', ')}`),
        exclude: z.array(z.enum(STYLE_ASPECTS)).optional().describe('What not to copy'),
      },
    },
    wrap(({ project_id, from_figure, to_figures, include, exclude }: { project_id: string; from_figure: string; to_figures?: string[]; include?: StyleAspect[]; exclude?: StyleAspect[] }) =>
      edit(project_id, (p) => {
        const src = findFigure(p, from_figure);
        if (src.panels) throw new UserError(`"${src.name}" is a page; copy the style of one of its figures instead.`);
        const targets = new Set((to_figures ?? p.figures.filter((f) => f.id !== src.id).map((f) => f.id)).map((r) => findFigure(p, r).id));
        targets.delete(src.id);
        const aspects = (include ?? DEFAULT_STYLE_ASPECTS).filter((x) => !exclude?.includes(x));
        if (!aspects.length) throw new UserError('Nothing left to copy: include and exclude cancel out.');
        const next = { ...p, figures: p.figures.map((f) => (targets.has(f.id) ? withStyle(f, src, aspects) : f)) };
        return { project: next, result: { updated: [...targets].map((id) => next.figures.find((f) => f.id === id)!.name), copied: aspects } };
      }),
    ),
  );

  server.registerTool(
    'delete_sheet',
    {
      title: 'Delete sheet',
      description: 'Delete a sheet. Series that use it are removed from their figures. The user can undo this in the app only while it is open; ask before deleting data the user made.',
      inputSchema: { project_id: pid, sheet: sheetRef },
      annotations: { destructiveHint: true },
    },
    wrap(({ project_id, sheet }: { project_id: string; sheet: string }) =>
      edit(project_id, (p) => {
        const s = findSheet(p, sheet);
        const affected = p.figures.filter((f) => f.series.some((x) => x.sheetId === s.id)).map((f) => f.name);
        return { project: removeSheet(p, s.id), result: { deleted: s.name, series_removed_from: affected } };
      }),
    ),
  );

  server.registerTool(
    'delete_project',
    {
      title: 'Delete project',
      description: 'Move a project to the trash folder inside the data folder (it can be restored from there by the user). Ask the user before deleting projects you did not create.',
      inputSchema: { project_id: pid },
      annotations: { destructiveHint: true },
    },
    wrap(({ project_id }: { project_id: string }) => {
      const name = store.read(project_id).name;
      store.remove(project_id);
      return { deleted: name, moved_to: join(store.root, '.trash') };
    }),
  );

  server.registerTool(
    'fit_curve',
    {
      title: 'Fit curve',
      description:
        'Least-squares fit of y against x: linear, polynomial (degree 2–6), exponential, exponential + offset, power, logarithmic or Gaussian. Returns parameters with standard errors and covariance, derived values (FWHM and area for Gaussian, time constant for exponentials), R², reduced χ², how many points were used, and warnings. Accuracy is verified against NIST StRD reference datasets. To draw the fit on a figure, use update_series with fit.',
      inputSchema: {
        project_id: pid,
        sheet: sheetRef,
        x: z.string().describe('X column'),
        y: z.string().describe('Y column'),
        model: z.enum(FIT_MODELS),
        degree: z.number().int().min(2).max(6).optional(),
        y_error: z.string().optional().describe('Column of σ for a weighted fit (weights 1/σ²)'),
        absolute_sigma: z.boolean().optional().describe('With y_error: treat σ as absolute errors. Default false: standard errors are scaled by √(reduced χ²), as most fitting programs do.'),
        x_min: z.number().optional(),
        x_max: z.number().optional(),
      },
      annotations: { readOnlyHint: true },
    },
    wrap(({ project_id, sheet, x, y, model, degree, y_error, absolute_sigma, x_min, x_max }: { project_id: string; sheet: string; x: string; y: string; model: any; degree?: number; y_error?: string; absolute_sigma?: boolean; x_min?: number; x_max?: number }) => {
      if (absolute_sigma && !y_error) throw new UserError('absolute_sigma only applies to a weighted fit; give y_error (the column of σ) too.');
      if (x_min !== undefined && x_max !== undefined && x_min >= x_max) throw new UserError(`x_min (${x_min}) must be less than x_max (${x_max}).`);
      const s = findSheet(store.read(project_id), sheet);
      const cx = findColumn(s, x);
      const cy = findColumn(s, y);
      const ce = y_error ? findColumn(s, y_error) : null;
      const xs: number[] = [];
      const ys: number[] = [];
      const es: (number | null)[] = [];
      for (let i = 0; i < Math.max(cx.values.length, cy.values.length); i++) {
        const a = num(cx.values[i]);
        const b = num(cy.values[i]);
        if (a === null || b === null) continue;
        if ((x_min !== undefined && a < x_min) || (x_max !== undefined && a > x_max)) continue;
        xs.push(a);
        ys.push(b);
        es.push(ce ? num(ce.values[i]) : null);
      }
      return fitSummary(fitModel(model, xs, ys, degree ?? 2, ce ? es : undefined, !!absolute_sigma), `${cy.name} vs ${cx.name}`);
    }),
  );

  server.registerTool(
    'render_figure',
    {
      title: 'Look at figure',
      description: 'Render a figure as a PNG image so you can check it visually, with any warnings (e.g. points hidden on a log axis).',
      inputSchema: {
        project_id: pid,
        figure: figRef.optional(),
        figures: z.array(z.string()).max(8).optional().describe('Several figures at once (names or ids)'),
        dpi: z.number().min(50).max(300).optional().describe('Default 150'),
      },
      annotations: { readOnlyHint: true },
    },
    wrap(({ project_id, figure, figures, dpi }: { project_id: string; figure?: string; figures?: string[]; dpi?: number }) => {
      const p = store.read(project_id);
      const refs = figures?.length ? figures : figure ? [figure] : [];
      if (!refs.length) throw new UserError('Give figure (or figures).');
      const content: any[] = [];
      for (const ref of refs) {
        const f = findFigure(p, ref);
        const r = exportFigure(p, f.id, 'png', { dpi: dpi ?? 150 });
        content.push({ type: 'image' as const, data: (r.data as Buffer).toString('base64'), mimeType: 'image/png' });
        content.push({ type: 'text' as const, text: JSON.stringify({ figure: f.name, size_mm: figureSize(p, f), warnings: r.warnings.map((w) => w.en) }) });
      }
      return { content };
    }),
  );

  server.registerTool(
    'export_figure',
    {
      title: 'Export figure',
      description: 'Save a figure as PDF (vector, best for journals), SVG (vector, editable in Illustrator/Inkscape) or PNG (raster). Relative paths go to the Downloads folder.',
      inputSchema: {
        project_id: pid,
        figure: figRef,
        path: z.string().describe('Output file, e.g. /Users/me/paper/fig1.pdf. The extension picks the format unless format is given.'),
        format: z.enum(['pdf', 'svg', 'png']).optional(),
        formats: z.array(z.enum(['pdf', 'svg', 'png'])).max(3).optional().describe('Save several formats at once; path is then used without its extension'),
        dpi: z.number().min(72).max(1200).optional().describe('PNG resolution (default 300)'),
        overwrite: z.boolean().optional(),
      },
    },
    wrap(({ project_id, figure, path, format, formats, dpi, overwrite }: { project_id: string; figure: string; path: string; format?: ExportFormat; formats?: ExportFormat[]; dpi?: number; overwrite?: boolean }) => {
      const p = store.read(project_id);
      const full = isAbsolute(path) ? resolve(path) : resolve(exportRoot(), path);
      const ext = extname(full).slice(1).toLowerCase();
      const known = ['pdf', 'svg', 'png'];
      if (ext && !known.includes(ext) && /^[a-z0-9]{2,4}$/.test(ext)) throw new UserError(`".${ext}" is not supported. Use .pdf, .svg or .png.`);
      const list = formats?.length ? formats : [(format ?? (known.includes(ext) ? ext : 'pdf')) as ExportFormat];
      if (!formats?.length && format && known.includes(ext) && ext !== format) throw new UserError(`The path ends in .${ext} but format is ${format}. Make them match.`);
      const stem = known.includes(ext) ? full.slice(0, -ext.length - 1) : full;
      const saved: { path: string; format: string; bytes: number }[] = [];
      let warnings: string[] = [];
      for (const fmt of list) {
        const out = `${stem}.${fmt}`;
        if (existsSync(out) && !overwrite) throw new UserError(`File exists: ${out}. Set overwrite=true to replace it.`);
        const r = exportFigure(p, figure, fmt, { dpi });
        warnings = r.warnings.map((w) => w.en);
        try {
          mkdirSync(dirname(out), { recursive: true });
          writeFileSync(out, r.data);
        } catch (e: any) {
          throw new UserError(`Cannot write ${out} (${e?.code ?? e?.message}).`);
        }
        saved.push({ path: out, format: fmt, bytes: statSync(out).size });
      }
      return { saved, warnings };
    }),
  );

  return server;
}

function fitSummary(r: import('../core/fit.ts').FitResult, label: string) {
  const sig = (v: number) => Number(v.toPrecision(8));
  return {
    series: label,
    model: r.model,
    formula: r.formula,
    equation: r.equation.replace(/\^\{?(−?[\d.]+)\}?/g, '^$1'),
    parameters: Object.fromEntries(r.names.map((n, i) => [n, { value: sig(r.params[i]), std_error: sig(r.stderr[i]) }])),
    derived: Object.fromEntries(r.derived.map((d) => [d.name, { value: sig(d.value), std_error: sig(d.stderr) }])),
    equation_with_errors: r.equationWithErrors.replace(/\^\{?(−?[\d.]+)\}?/g, '^$1'),
    r_squared: sig(r.r2),
    adj_r_squared: sig(r.adjR2),
    ...(r.weighted ? { sqrt_reduced_chi_square: sig(Math.sqrt(r.chi2red)) } : { residual_sd: sig(r.sigma) }),
    reduced_chi_square: sig(r.chi2red),
    error_mode: r.errorMode,
    error_mode_note:
      r.errorMode === 'scaled'
        ? 'Weighted by 1/σ²; standard errors scaled by √(reduced χ²). Use absolute_sigma for errors from σ alone.'
        : r.errorMode === 'absolute'
          ? 'Weighted by 1/σ²; standard errors from σ alone (not scaled).'
          : 'Unweighted least squares; standard errors from the residual scatter.',
    correlation: r.cov.map((row, i) => row.map((v, j) => Number((v / Math.sqrt(r.cov[i][i] * r.cov[j][j])).toFixed(4)))),
    points_used: r.n,
    warnings: r.warnings.map((w) => w.en),
    n: r.n,
    dof: r.dof,
  };
}
