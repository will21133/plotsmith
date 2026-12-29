import { test } from 'node:test';
import assert from 'node:assert/strict';
import { figureSchema, parseProject, type Project } from '../core/model.ts';
import { exampleProject } from '../core/examples.ts';
import { figureSize, panelLabel } from '../core/panels.ts';
import { renderFigure } from '../core/render.ts';
import { sceneToSvg } from '../core/svg.ts';
import { exportFigure } from '../app/export.ts';

const page = (more: object = {}): [Project, string] => {
  const p = exampleProject('en');
  const f = figureSchema.parse({ id: 'page1', name: 'Page', panels: { figures: p.figures.slice(0, 3).map((x) => x.id), ...more } });
  p.figures.push(f);
  return [parseProject(JSON.parse(JSON.stringify(p))), 'page1'];
};
test('a page is as large as its parts, and each part looks the same as alone', () => {
  const [p, id] = page({ gap: 5, labels: 'none' });
  const f = p.figures.find((x) => x.id === id)!;
  const [a, b, c] = p.figures;
  assert.deepEqual(figureSize(p, f), [Math.max(a.width, c.width) + 5 + b.width, Math.max(a.height, b.height) + 5 + c.height]);
  const scene = renderFigure(p, f);
  const alone = [a, b, c].map((x) => renderFigure(p, x));
  assert.equal(scene.items.length, alone.reduce((n, s) => n + s.items.length, 0));
  const sizes = (l: typeof scene.items) => l.flatMap((i) => (i.t === 'text' ? i.runs.map((r) => r.size) : []));
  assert.deepEqual(sizes(scene.items), alone.flatMap((s) => sizes(s.items)));
});
test('every part keeps its own clipping; letters are drawn; exports work', () => {
  const [p, id] = page();
  const f = p.figures.find((x) => x.id === id)!;
  const svg = sceneToSvg(renderFigure(p, f), { id: 'x' });
  assert.equal((svg.match(/<clipPath/g) ?? []).length, 4);
  assert.ok(['>A<', '>B<', '>C<'].every((s) => svg.includes(s)));
  assert.equal((svg.match(/<g[ >]/g) ?? []).length, (svg.match(/<\/g>/g) ?? []).length);
  const ids = [...svg.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(new Set(ids).size, ids.length);
  const pdf = exportFigure(p, id, 'pdf').data as Buffer;
  const [w, h] = figureSize(p, f);
  const box = pdf.toString('latin1').match(/MediaBox ?\[ ?0 0 ([\d.]+) ([\d.]+)/)!;
  assert.ok(Math.abs(Number(box[1]) - (w * 72) / 25.4) < 0.1 && Math.abs(Number(box[2]) - (h * 72) / 25.4) < 0.1);
  const png = exportFigure(p, id, 'png', { dpi: 100 }).data as Buffer;
  assert.ok(Math.abs(png.readUInt32BE(16) - (w / 25.4) * 100) <= 1.5);
});
test('missing parts, pages on pages and empty pages do no harm', () => {
  const [p] = page({ figures: ['gone', 'page1'] });
  const s = renderFigure(p, p.figures.find((x) => x.id === 'page1')!);
  assert.equal(s.items.length, 0);
  assert.match(s.warnings[0].en, /Choose the figures/);
  assert.deepEqual(['A', 'a', '(a)', 'none'].map((l) => panelLabel(1, l as 'A')), ['B', 'b', '(b)', '']);
});
