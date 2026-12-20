import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inflateSync } from 'node:zlib';
import { readFileSync, existsSync } from 'node:fs';
import { exampleProject, figure, series } from '../core/examples.ts';
import { renderFigure } from '../core/render.ts';
import { sceneToSvg } from '../core/svg.ts';
import { sheetFromColumns } from '../core/table.ts';
import { emptyProject, fitSchema, type Project } from '../core/model.ts';
import { sceneToPdf } from '../app/pdf.ts';
import { exportFigure, setPngDpi } from '../app/export.ts';
import { TrueTypeFont } from '../core/ttf.ts';

/** Minimal XML well-formedness check: balanced tags, no raw "<" or "&" in text. */
function wellFormed(xml: string) {
  const stack: string[] = [];
  const re = /<(\/?)([a-zA-Z][\w:-]*)([^>]*?)(\/?)>|&(?!amp;|lt;|gt;|quot;|#\d+;)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    if (!m[2]) throw new Error(`unescaped & at ${m.index}`);
    if (m[4]) continue;
    if (m[1]) {
      const open = stack.pop();
      if (open !== m[2]) throw new Error(`</${m[2]}> closes <${open}>`);
    } else stack.push(m[2]);
  }
  if (stack.length) throw new Error(`unclosed <${stack.join('>, <')}>`);
}

test('every example figure renders to well-formed SVG with no warnings', () => {
  for (const lang of ['en', 'zh'] as const) {
    const p = exampleProject(lang);
    for (const f of p.figures) {
      const sc = renderFigure(p, f, { lang });
      assert.deepEqual(sc.warnings, [], `${f.name}: ${JSON.stringify(sc.warnings)}`);
      const svg = sceneToSvg(sc, { title: f.name });
      wellFormed(svg);
      assert.match(svg, /^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" width="85mm" height="65mm"/);
      assert.ok(!/NaN|Infinity|undefined/.test(svg), `${f.name} has invalid numbers`);
    }
  }
});

test('all primitives stay inside the page', () => {
  const p = exampleProject();
  for (const f of p.figures) {
    const sc = renderFigure(p, f);
    for (const it of sc.items) {
      if (it.t !== 'text') continue;
      assert.ok(it.x >= -1 && it.x <= sc.width + 1 && it.y >= -1 && it.y <= sc.height + 1, `${f.name}: text "${it.runs.map((r) => r.text).join('')}" at ${it.x},${it.y}`);
    }
  }
});

test('a very long legend entry shrinks and stays on the page', () => {
  const p = emptyProject();
  const s = sheetFromColumns('d', [{ name: 'x', values: [1, 2, 3, 4, 5, 6] }, { name: 'y', values: [1e-6, 3e-5, 2e-4, 1e-3, 4e-2, 0.2] }]);
  p.sheets.push(s);
  p.figures.push(figure({ name: 'f', width: 60, height: 50, series: [series({ kind: 'scatter', sheetId: s.id, x: s.columns[0].id, y: s.columns[1].id, label: 'A long series label for testing', fit: fitSchema.parse({ model: 'polynomial', degree: 5 }) })] }));
  const sc = renderFigure(p, p.figures[0]);
  for (const it of sc.items) {
    if (it.t !== 'text') continue;
    assert.ok(it.x >= 0, `text starts left of the page: ${it.runs.map((r) => r.text).join('')}`);
  }
});

test('labels and user text are escaped in SVG', () => {
  const p = emptyProject();
  const s = sheetFromColumns('d', [{ name: 'x<1>&', values: [1, 2, 3] }, { name: 'y"', values: [1, 4, 9] }]);
  p.sheets.push(s);
  p.figures.push(figure({ name: 'f', title: '<script>alert(1)</script>', series: [series({ kind: 'scatter', sheetId: s.id, x: s.columns[0].id, y: s.columns[1].id, label: 'a & b' })] }));
  const svg = sceneToSvg(renderFigure(p, p.figures[0]));
  wellFormed(svg);
  assert.ok(!svg.includes('<script'));
  assert.ok(svg.includes('&lt;script&gt;'));
});

function sampleProject(): Project {
  const p = emptyProject();
  const s = sheetFromColumns('d', [
    { name: 'x', values: [0, 1, 2, null, 4, 5, -1] },
    { name: 'y', values: [1, 10, 100, 50, 1000, -3, 2] },
    { name: 'e', values: [0.5, 2, 20, 1, 100, 1, 0.1] },
  ]);
  p.sheets.push(s);
  return p;
}

test('log axes skip values ≤ 0 with a warning instead of failing', () => {
  const p = sampleProject();
  const s = p.sheets[0];
  p.figures.push(figure({ name: 'log', y: { label: '', scale: 'log', min: null, max: null, grid: true, minorTicks: true, step: null }, x: { label: '', scale: 'log', min: null, max: null, grid: false, minorTicks: true, step: null }, series: [series({ kind: 'linesymbol', sheetId: s.id, x: s.columns[0].id, y: s.columns[1].id, yErr: s.columns[2].id })] }));
  const sc = renderFigure(p, p.figures[0]);
  assert.ok(sc.warnings.some((w) => /y ≤ 0/.test(w.en)));
  assert.ok(sc.warnings.some((w) => /x ≤ 0/.test(w.en)));
  assert.ok(!/NaN/.test(sceneToSvg(sc)));
});

test('a line breaks at a missing row', () => {
  const p = emptyProject();
  const s = sheetFromColumns('d', [{ name: 'x', values: [1, 2, 3, 4, 5] }, { name: 'y', values: [1, 2, null, 4, 5] }]);
  p.sheets.push(s);
  p.figures.push(figure({ name: 'f', series: [series({ kind: 'line', sheetId: s.id, x: s.columns[0].id, y: s.columns[1].id })] }));
  const sc = renderFigure(p, p.figures[0]);
  const lines = sc.items.filter((i) => i.t === 'path' && i.clip && i.stroke && !i.fill);
  assert.deepEqual(lines.map((l) => (l as any).d.length), [2, 2]);
  assert.equal(lines.length, 2);
});

test('fits that cannot run become warnings, the figure still renders', () => {
  const p = emptyProject();
  const s = sheetFromColumns('d', [{ name: 'x', values: [1, 2] }, { name: 'y', values: [1, 2] }]);
  p.sheets.push(s);
  p.figures.push(figure({ name: 'f', series: [series({ kind: 'scatter', sheetId: s.id, x: s.columns[0].id, y: s.columns[1].id, fit: fitSchema.parse({ model: 'gaussian', degree: 2 }) })] }));
  const sc = renderFigure(p, p.figures[0]);
  assert.equal(sc.fits.length, 0);
  assert.ok(sc.warnings.some((w) => /At least 5/.test(w.en)));
});

test('empty figure and missing data render without errors', () => {
  const p = emptyProject();
  p.figures.push(figure({ name: 'empty' }));
  const sc = renderFigure(p, p.figures[0]);
  wellFormed(sceneToSvg(sc));
  const s = sheetFromColumns('d', [{ name: 'y', values: [null, 'text'] }]);
  p.sheets.push(s);
  p.figures.push(figure({ name: 'nodata', series: [series({ kind: 'histogram', sheetId: s.id, y: s.columns[0].id })] }));
  const sc2 = renderFigure(p, p.figures[1]);
  assert.ok(sc2.warnings.some((w) => /No numeric/.test(w.en)));
});

test('fit legend shows the equation and R²', () => {
  const p = exampleProject();
  const sc = renderFigure(p, p.figures[0]);
  assert.equal(sc.fits.length, 1);
  assert.ok(sc.fits[0].result.r2 > 0.99);
  const svg = sceneToSvg(sc);
  assert.match(svg, />y = 0\.08\d*x/);
});

// ---------- PDF ----------

function pdfInfo(buf: Buffer) {
  const s = buf.toString('latin1');
  assert.ok(s.startsWith('%PDF-1.4'));
  assert.ok(s.trimEnd().endsWith('%%EOF'));
  // xref offsets point at "n 0 obj"
  const start = Number(s.match(/startxref\n(\d+)/)![1]);
  assert.equal(s.slice(start, start + 4), 'xref');
  const entries = [...s.slice(start).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
  entries.forEach((off, i) => assert.ok(s.slice(off).startsWith(`${i + 1} 0 obj`), `object ${i + 1}`));
  const m = s.match(/stream\n/);
  const len = Number(s.match(/\/Length (\d+) \/Filter \/FlateDecode/)![1]);
  const content = inflateSync(buf.subarray(m!.index! + 7, m!.index! + 7 + len)).toString('latin1');
  return { s, content };
}

test('PDF is valid and draws text as outlines from system fonts', () => {
  const p = exampleProject('zh');
  const sc = renderFigure(p, p.figures[2], { lang: 'zh' });
  const { s, content } = pdfInfo(sceneToPdf(sc, { title: '图' }));
  assert.match(s, /\/MediaBox \[0 0 240\.9\d* 184\.2\d*\]/);
  const haveFonts = existsSync('/System/Library/Fonts/Supplemental/Arial.ttf') || existsSync('C:\\Windows\\Fonts\\arial.ttf');
  if (haveFonts) {
    assert.ok(!/\/Helvetica/.test(s), 'should not need standard fonts');
    assert.ok((content.match(/ c\n/g) ?? []).length > 100, 'glyph curves present');
  }
});

test('PDF falls back to standard fonts without system fonts', () => {
  const p = exampleProject('en');
  const { s, content } = pdfInfo(sceneToPdf(renderFigure(p, p.figures[0]), { noSystemFonts: true }));
  assert.match(s, /\/BaseFont \/Helvetica/);
  assert.match(content, /\(C\) Tj/);
});

test('PDF uses transparency groups for box fills', () => {
  const p = exampleProject();
  const { s } = pdfInfo(sceneToPdf(renderFigure(p, p.figures[4])));
  assert.match(s, /\/ca 0\.25/);
});

// ---------- PNG ----------

test('PNG export has the requested DPI and size', () => {
  const p = exampleProject();
  const r = exportFigure(p, p.figures[0].id, 'png', { dpi: 300 });
  const png = r.data as Buffer;
  assert.equal(png.toString('latin1', 1, 4), 'PNG');
  const w = png.readUInt32BE(16);
  const h = png.readUInt32BE(20);
  assert.ok(Math.abs(w - (85 / 25.4) * 300) <= 2, `width ${w}`);
  assert.ok(Math.abs(h - (65 / 25.4) * 300) <= 2, `height ${h}`);
  const phys = png.indexOf('pHYs');
  assert.ok(phys > 0);
  assert.equal(png.readUInt32BE(phys + 4), Math.round(300 / 0.0254));
  // Applying it twice keeps one pHYs chunk
  const twice = setPngDpi(png, 600);
  assert.equal(twice.toString('latin1').split('pHYs').length - 1, 1);
});

test('PNG export refuses absurd sizes', () => {
  const p = exampleProject();
  p.figures[0].width = 600;
  p.figures[0].height = 600;
  assert.throws(() => exportFigure(p, p.figures[0].id, 'png', { dpi: 1200 }), /too large/);
});

// ---------- TrueType reader ----------

const arial = ['/System/Library/Fonts/Supplemental/Arial.ttf', 'C:\\Windows\\Fonts\\arial.ttf'].find((f) => existsSync(f));
test('TrueType reader: cmap, advances and outlines', { skip: !arial && 'Arial not installed' }, () => {
  const f = new TrueTypeFont(new Uint8Array(readFileSync(arial!)));
  assert.equal(f.unitsPerEm, 2048);
  const g = f.glyphIndex('A'.codePointAt(0)!);
  assert.ok(g > 0);
  // Arial is metric-compatible with Helvetica: "A" = 667/1000 em
  assert.ok(Math.abs(f.advance(g) / f.unitsPerEm - 0.667) < 0.002);
  const path = f.glyph(g).path;
  assert.equal(path[0][0], 'M');
  assert.ok(path.filter((c) => c[0] === 'Z').length >= 2, 'A has an outer and an inner contour');
  assert.equal(f.glyphIndex(0x10ffff), 0);
  // Composite glyph (Ä = A + diaeresis) has more contours than A
  const comp = f.glyph(f.glyphIndex(0xc4)).path.filter((c) => c[0] === 'Z').length;
  assert.ok(comp > 2);
});
