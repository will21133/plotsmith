// End-to-end: an MCP client drives Plotsmith over stdio, as Claude would.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
let dir: string;
let client: Client;

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'plotsmith-mcp-'));
  client = new Client({ name: 'test', version: '1.0.0' });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [join(ROOT, 'mcp', 'main.ts')],
      env: { ...process.env, PLOTSMITH_DATA_DIR: join(dir, 'data'), PLOTSMITH_EXPORT_DIR: join(dir, 'exports') } as Record<string, string>,
      stderr: 'pipe',
    }),
  );
});
after(async () => {
  await client.close();
  rmSync(dir, { recursive: true, force: true });
});

async function call(name: string, args: Record<string, unknown>) {
  const r: any = await client.callTool({ name, arguments: args });
  const text = r.content?.find((c: any) => c.type === 'text')?.text ?? '';
  let data: any = text;
  try {
    data = JSON.parse(text);
  } catch {
    /* plain text */
  }
  return { isError: !!r.isError, data, text, content: r.content };
}

test('tools are listed with descriptions and input schemas', async () => {
  const { tools } = await client.listTools();
  const names = tools.map((t) => t.name);
  for (const n of ['list_projects', 'create_project', 'import_data', 'add_sheet', 'describe_sheet', 'create_figure', 'update_figure', 'add_series', 'update_series', 'remove_series', 'fit_curve', 'render_figure', 'export_figure', 'get_figure', 'delete_figure', 'copy_style', 'delete_sheet', 'delete_project']) {
    assert.ok(names.includes(n), n);
  }
  for (const t of tools) {
    assert.ok((t.description ?? '').length > 20, t.name);
    assert.equal(t.inputSchema.type, 'object');
  }
});

test('an assistant makes a journal figure from a CSV file', async () => {
  const csv = join(dir, 'spring.csv');
  writeFileSync(csv, 'Mass (g),Extension (mm),SD\n0,0.1,0.2\n50,4.9,0.3\n100,10.2,0.3\n150,14.8,0.4\n200,20.3,0.4\n250,24.9,0.5\n');
  const c = await call('create_project', { name: 'Hooke' });
  assert.ok(!c.isError, c.text);
  const id = c.data.id;

  const imp = await call('import_data', { project_id: id, path: csv });
  assert.ok(!imp.isError, imp.text);
  assert.equal(imp.data.name, 'spring');
  assert.deepEqual(imp.data.columns.map((x: any) => x.header), ['Mass (g)', 'Extension (mm)', 'SD']);

  const fig = await call('create_figure', {
    project_id: id,
    sheet: 'spring',
    name: 'Figure 1',
    series: [{ kind: 'scatter', x: 'Mass', y: 'Extension', y_error: 'SD', fit: { model: 'linear' } }],
    y_axis: { label: 'Extension (mm)' },
    preset: 'single',
  });
  assert.ok(!fig.isError, fig.text);
  assert.equal(fig.data.fits[0].model, 'linear');
  assert.ok(fig.data.fits[0].r_squared > 0.99);
  assert.ok(Math.abs(fig.data.fits[0].parameters.b.value - 0.1) < 0.005);

  const upd = await call('update_figure', { project_id: id, figure: 'Figure 1', font_size: 9, x_axis: { label: 'Mass (g)', grid: true }, frame: 'box' });
  assert.ok(!upd.isError, upd.text);
  const got = await call('get_figure', { project_id: id, figure: 'Figure 1' });
  assert.equal(got.data.font_size, 9);
  assert.equal(got.data.x_axis.grid, true);
  assert.equal(got.data.y_axis.label, 'Extension (mm)');
  assert.equal(got.data.series[0].x, 'Mass');

  const look = await call('render_figure', { project_id: id, figure: 'Figure 1', dpi: 100 });
  assert.ok(!look.isError, look.text);
  const img = look.content.find((c: any) => c.type === 'image');
  assert.equal(img.mimeType, 'image/png');
  assert.ok(Buffer.from(img.data, 'base64').subarray(1, 4).toString() === 'PNG');

  for (const f of ['fig1.pdf', 'fig1.svg', 'fig1.png']) {
    const out = join(dir, 'paper', f);
    const e = await call('export_figure', { project_id: id, figure: 'Figure 1', path: out, dpi: 300 });
    assert.ok(!e.isError, e.text);
    assert.ok(existsSync(out));
  }
  assert.ok(readFileSync(join(dir, 'paper', 'fig1.pdf')).subarray(0, 5).toString() === '%PDF-');
  // No silent overwrite
  const again = await call('export_figure', { project_id: id, figure: 'Figure 1', path: join(dir, 'paper', 'fig1.pdf') });
  assert.ok(again.isError);
  assert.match(again.text, /overwrite/);
});

test('inline data, series edits and fits', async () => {
  const c = await call('create_project', { name: 'Inline' });
  const id = c.data.id;
  const s = await call('add_sheet', {
    project_id: id,
    name: 'Decay',
    columns: [
      { name: 't', unit: 's', values: [0, 1, 2, 3, 4, 5, 6, 7, 8] },
      { name: 'A', values: [100, 60.6, 36.8, 22.3, 13.5, 8.2, 5.0, 3.0, 1.8] },
      { name: 'group', values: ['a', 'a', 'b', 'b', 'b', 'c', 'c', 'c', 'c'] },
    ],
  });
  assert.ok(!s.isError, s.text);
  const d = await call('describe_sheet', { project_id: id, sheet: 'Decay', rows: 3 });
  assert.equal(d.data.columns[1].n, 9);
  assert.equal(d.data.columns[2].type, 'text');
  assert.equal(d.data.data.length, 3);

  const fit = await call('fit_curve', { project_id: id, sheet: 'Decay', x: 't', y: 'A', model: 'exponential' });
  assert.ok(!fit.isError, fit.text);
  assert.ok(Math.abs(fit.data.parameters.b.value + 0.5) < 0.01);
  assert.ok(fit.data.parameters.a.std_error > 0);

  const q = await call('create_figure', { project_id: id, sheet: 'Decay', kind: 'line', columns: ['t', 'A'] });
  assert.ok(!q.isError, q.text);
  const figId = q.data.figure.id;
  const u = await call('update_series', { project_id: id, figure: figId, series: '1', changes: { kind: 'scatter', color: '#D55E00', marker: 'square', fit: { model: 'exponential' } } });
  assert.ok(!u.isError, u.text);
  assert.equal(u.data.fits.length, 1);
  const log = await call('update_figure', { project_id: id, figure: figId, y_axis: { scale: 'log' } });
  assert.deepEqual(log.data.warnings, []);
  const add = await call('add_series', { project_id: id, figure: figId, sheet: 'Decay', series: { kind: 'line', x: 't', y: 'A', label: 'raw' } });
  assert.equal(add.data.figure.series.length, 2);
  const rm = await call('remove_series', { project_id: id, figure: figId, series: 'raw' });
  assert.equal(rm.data.figure.series.length, 1);
  const del = await call('delete_figure', { project_id: id, figure: figId });
  assert.ok(!del.isError);
});

test('mistakes return clear errors, not crashes', async () => {
  const c = await call('create_project', { name: 'Errors' });
  const id = c.data.id;
  let r = await call('get_project', { project_id: 'nope' });
  assert.ok(r.isError);
  assert.match(r.text, /not found/);
  r = await call('import_data', { project_id: id, path: '/definitely/missing.csv' });
  assert.ok(r.isError);
  r = await call('import_data', { project_id: id, path: '/etc/passwd' });
  assert.ok(r.isError);
  assert.match(r.text, /Only \.xlsx, \.csv/);
  await call('add_sheet', { project_id: id, name: 'S', columns: [{ name: 'x', values: [1, 2] }] });
  r = await call('create_figure', { project_id: id, sheet: 'S', series: [{ kind: 'scatter', x: 'x', y: 'missing' }] });
  assert.ok(r.isError);
  assert.match(r.text, /No column "missing"/);
  r = await call('update_figure', { project_id: id, figure: 'none', font_size: 8 });
  assert.ok(r.isError);
  r = await call('fit_curve', { project_id: id, sheet: 'S', x: 'x', y: 'x', model: 'gaussian' });
  assert.ok(r.isError);
  assert.match(r.text, /At least 5/);
  const list = await call('list_projects', {});
  assert.ok(list.data.length >= 3);
});

test('example project through MCP', async () => {
  const c = await call('create_project', { name: 'Demo', example: true });
  assert.equal(c.data.figures.length, 7);
  const r = await call('render_figure', { project_id: c.data.id, figure: c.data.figures[2].id });
  assert.ok(!r.isError, r.text);
});

test('round 2: names, header lookup, absolute σ, copy_style, export checks', async () => {
  const c = await call('create_project', { name: 'R2' });
  const id = c.data.id;
  await call('add_sheet', {
    project_id: id,
    name: 'hall',
    columns: [
      { name: 'B', unit: 'T', values: [0.05, 0.1, 0.15, 0.2, 0.25, 0.3] },
      { name: 'V', unit: 'mV', values: [1.12, 2.31, 3.38, 4.62, 5.71, 6.95] },
      { name: 'sigma', values: [0.05, 0.05, 0.06, 0.06, 0.07, 0.08] },
    ],
  });
  // Column headers as get_project shows them are accepted
  const fit = await call('fit_curve', { project_id: id, sheet: 'hall', x: 'B (T)', y: 'V (mV)', model: 'linear', y_error: 'sigma' });
  assert.ok(!fit.isError, fit.text);
  assert.equal(fit.data.error_mode, 'scaled');
  const abs = await call('fit_curve', { project_id: id, sheet: 'hall', x: 'B (T)', y: 'V (mV)', model: 'linear', y_error: 'sigma', absolute_sigma: true });
  assert.equal(abs.data.error_mode, 'absolute');
  const ratio = abs.data.parameters.b.std_error / fit.data.parameters.b.std_error;
  assert.ok(Math.abs(ratio - 1 / Math.sqrt(fit.data.reduced_chi_square)) < 1e-6);
  assert.match(fit.data.equation_with_errors, /±/);
  // Duplicate names are made unique and reported
  const a = await call('create_figure', { project_id: id, sheet: 'hall', name: 'Fig 1', kind: 'scatter', columns: ['B', 'V'] });
  const b = await call('create_figure', { project_id: id, sheet: 'hall', name: 'Fig 1', kind: 'scatter', columns: ['B', 'V'], preset: 'slide' });
  assert.equal(b.data.figure.name, 'Fig 2');
  assert.match(b.data.note, /already exists/);
  const spec = await call('get_figure', { project_id: id, figure: 'Fig 2' });
  assert.equal(spec.data.font_size, 18, 'slide preset scales the type');
  const cs = await call('copy_style', { project_id: id, from_figure: 'Fig 2', to_figures: ['Fig 1'] });
  assert.deepEqual(cs.data.updated, ['Fig 1']);
  assert.equal((await call('get_figure', { project_id: id, figure: 'Fig 1' })).data.width_mm, 240);
  // Export: unsupported extension and format mismatch are errors; several formats at once
  let e = await call('export_figure', { project_id: id, figure: a.data.figure.id, path: join(dir, 'x.jpg') });
  assert.ok(e.isError && /not supported/.test(e.text));
  e = await call('export_figure', { project_id: id, figure: a.data.figure.id, path: join(dir, 'x.pdf'), format: 'png' });
  assert.ok(e.isError && /Make them match/.test(e.text));
  e = await call('export_figure', { project_id: id, figure: a.data.figure.id, path: join(dir, 'multi', 'fig'), formats: ['pdf', 'png'] });
  assert.equal(e.data.saved.length, 2);
  // Several figures in one render call
  const r = await call('render_figure', { project_id: id, figures: ['Fig 1', 'Fig 2'], dpi: 60 });
  assert.equal(r.content.filter((x: any) => x.type === 'image').length, 2);
  // Unknown series lists the valid ones
  const u = await call('update_series', { project_id: id, figure: 'Fig 1', series: '9', changes: { color: '#000000' } });
  assert.ok(u.isError && /Series: 1:/.test(u.text));
  // Invalid colours are rejected with an example of the right format (as a tool error or a validation error)
  let msg = '';
  try {
    const bad = await call('update_series', { project_id: id, figure: 'Fig 1', series: '1', changes: { color: 'red' } });
    msg = bad.isError ? bad.text : '';
  } catch (err) {
    msg = String((err as Error).message);
  }
  assert.match(msg, /#D55E00/);
  // Deletes
  const ds = await call('delete_sheet', { project_id: id, sheet: 'hall' });
  assert.deepEqual(ds.data.series_removed_from.sort(), ['Fig 1', 'Fig 2']);
  const dp = await call('delete_project', { project_id: id });
  assert.equal(dp.data.deleted, 'R2');
  const gone = await call('get_project', { project_id: id });
  assert.match(gone.text, /list_projects/);
});

test('round 3: presets do not drift, strict series edits, fit argument checks', async () => {
  const c = await call('create_project', { name: 'R3' });
  const id = c.data.id;
  await call('add_sheet', {
    project_id: id,
    name: 'decay',
    columns: [
      { name: 't', unit: 's', values: [0, 1, 2, 3, 4, 5] },
      { name: 'A', unit: 'mV', values: [9, 6.1, 4.2, 2.9, 2, 1.4] },
      { name: 'B', unit: 'mV', values: [8, 5.5, 3.9, 2.6, 1.8, 1.2] },
      { name: 'err', values: [0.3, 0.3, 0.2, 0.2, 0.1, 0.1] },
    ],
  });
  await call('create_figure', { project_id: id, sheet: 'decay', name: 'F', kind: 'scatter', columns: ['t', 'A'] });
  // Any order of presets, explicit sizes and copies ends at the preset's own values
  for (const step of [{ preset: 'poster' }, { width_mm: 380 }, { preset: 'slide' }, { preset: 'poster' }, { preset: 'single' }]) {
    const r = await call('update_figure', { project_id: id, figure: 'F', ...step });
    assert.ok(!r.isError, r.text);
  }
  const fig = (await call('get_figure', { project_id: id, figure: 'F' })).data;
  assert.equal(fig.font_size, 8);
  assert.equal(fig.series[0].line_width, 1);
  assert.equal(fig.series[0].marker_size, 4);
  // Explicit values in the same call win over the preset
  const both = await call('update_figure', { project_id: id, figure: 'F', preset: 'slide', font_size: 14, axis_width: 1 });
  assert.ok(!both.isError, both.text);
  const fb = (await call('get_figure', { project_id: id, figure: 'F' })).data;
  assert.equal(fb.font_size, 14);
  assert.equal(fb.axis_width, 1);
  assert.equal(fb.width_mm, 240);
  // update_series can change data columns; unknown keys are rejected, not ignored
  const sw = await call('update_series', { project_id: id, figure: 'F', series: 'A (mV)', changes: { y: 'B', y_error: 'err' } });
  assert.ok(!sw.isError, sw.text);
  const fs2 = (await call('get_figure', { project_id: id, figure: 'F' })).data;
  assert.equal(fs2.series[0].y, 'B');
  assert.equal(fs2.series[0].y_error, 'err');
  let rejected = false;
  try {
    const bad = await call('update_series', { project_id: id, figure: 'F', series: '1', changes: { colour: '#000000' } });
    rejected = bad.isError;
  } catch {
    rejected = true;
  }
  assert.ok(rejected, 'unknown key is an error');
  // copy_style keeps each figure's legend unless asked
  await call('create_figure', { project_id: id, sheet: 'decay', name: 'G', kind: 'scatter', columns: ['t', 'B'], legend: 'bottom-left' });
  const cs = await call('copy_style', { project_id: id, from_figure: 'F', to_figures: ['G'] });
  assert.ok(!cs.data.copied.includes('legend'));
  assert.equal((await call('get_figure', { project_id: id, figure: 'G' })).data.legend, 'bottom-left');
  const cs2 = await call('copy_style', { project_id: id, from_figure: 'F', to_figures: ['G'], include: ['legend'] });
  assert.deepEqual(cs2.data.copied, ['legend']);
  // Fit argument checks and warnings
  let f = await call('fit_curve', { project_id: id, sheet: 'decay', x: 't', y: 'A', model: 'linear', absolute_sigma: true });
  assert.ok(f.isError && /y_error/.test(f.text), f.text);
  f = await call('fit_curve', { project_id: id, sheet: 'decay', x: 't', y: 'A', model: 'linear', x_min: 4, x_max: 1 });
  assert.ok(f.isError && /less than x_max/.test(f.text), f.text);
  f = await call('fit_curve', { project_id: id, sheet: 'decay', x: 't', y: 'A', model: 'power' });
  assert.ok(!f.isError, f.text);
  assert.ok(f.data.warnings.some((w: string) => /x ≤ 0 left out/.test(w)), JSON.stringify(f.data.warnings));
  assert.doesNotMatch(f.data.equation_with_errors, /\^\{\(/);
  // Relative import paths are refused with a clear message; delimiter is a plain word
  const rel = await call('import_data', { project_id: id, path: 'data.csv' });
  assert.ok(rel.isError && /absolute path/.test(rel.text), rel.text);
  const csv = join(dir, 'tabbed.tsv');
  writeFileSync(csv, 'x\ty\n1\t2\n2\t4\n3\t6\n');
  const imp = await call('import_data', { project_id: id, path: csv });
  assert.equal(imp.data.detected.delimiter, 'tab');
});

test('heat maps, two factors and repeated measurements through the assistant', async () => {
  const c = await call('create_project', { name: 'More', example: true });
  const id = c.data.id;
  let r = await call('heat_map', { project_id: id, sheet: 'Marks', mode: 'correlation', columns: ['Maths', 'Physics', 'History'], stars: true, name: 'Map', width_mm: 90 });
  assert.ok(!r.isError, r.text);
  assert.equal(r.data.correlations.length, 3);
  assert.equal(r.data.figure.size_mm[0], 90);
  assert.match(r.data.warnings.join(), /not adjusted/);
  r = await call('heat_map', { project_id: id, figure: 'Map', half: true, colors: 'viridis' });
  assert.equal(r.data.correlations.length, 3);
  assert.deepEqual((await call('get_figure', { project_id: id, figure: 'Map' })).data.heatmap.columns, ['Maths', 'Physics', 'History']);
  assert.match((await call('heat_map', { project_id: id, sheet: 'Joints', columns: ['Glue'] })).text, /row_names/);
  assert.match((await call('heat_map', { project_id: id, figure: 'Two factors' })).text, /not a heat map/);
  r = await call('create_figure', { project_id: id, sheet: 'Joints', series: [{ kind: 'means', x: 'Curing temperature', y: 'Shear strength', split: 'Glue' }], compare: { test: 'twoway' } });
  assert.equal(r.data.comparison.anova_table[2].source, 'interaction (Curing temperature × Glue)');
  assert.equal(r.data.comparison.pairs.length, 3);
  r = await call('update_series', { project_id: id, figure: r.data.figure.id, series: '1', changes: { split: null } });
  assert.match(r.data.warnings.join(), /second factor/);
  r = await call('create_figure', { project_id: id, sheet: 'Marks', kind: 'means', compare: { test: 'repeated' } });
  assert.ok(r.data.comparison.greenhouse_geisser_epsilon <= 1 && r.data.comparison.subjects === 60);
});
