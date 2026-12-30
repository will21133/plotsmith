// A small example project that shows each kind of figure.
import { emptyProject, newId, type Figure, type Project, type Series } from './model.ts';
import { sheetFromColumns } from './table.ts';
import { figureSchema, fitSchema, heatmapSchema, seriesSchema } from './model.ts';

/** Deterministic pseudo-random numbers so the example is the same every time. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}
function gauss(r: () => number) {
  const u = Math.max(r(), 1e-12);
  const v = r();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}
const round = (v: number, d = 3) => Number(v.toFixed(d));

export function figure(partial: Partial<Figure> & { name: string }): Figure {
  return figureSchema.parse({ id: newId('fig'), ...partial });
}
export function series(partial: Partial<Series> & { kind: Series['kind']; sheetId: string; y: string }): Series {
  return seriesSchema.parse({ id: newId('ser'), ...partial });
}

export function exampleProject(lang: 'en' | 'zh' = 'en'): Project {
  const zh = lang === 'zh';
  const p = emptyProject(zh ? '示例项目' : 'Example project');
  const r = rng(42);

  // 1. Calibration line: absorbance vs concentration, mean ± SD of three readings
  const conc = [0, 2, 4, 6, 8, 10, 12];
  const abs = conc.map((c) => round(0.012 + 0.0815 * c + gauss(r) * 0.006, 4));
  const sd = conc.map(() => round(0.012 + r() * 0.014, 4));
  const cal = sheetFromColumns(zh ? '标准曲线' : 'Calibration', [
    { name: zh ? '浓度' : 'Concentration', unit: 'mg/L', values: conc },
    { name: zh ? '吸光度' : 'Absorbance', unit: '', values: abs },
    { name: 'SD', values: sd },
  ]);
  p.sheets.push(cal);
  const [cX, cY, cE] = cal.columns.map((c) => c.id);
  p.figures.push(
    figure({
      name: zh ? '标准曲线' : 'Calibration curve',
      legend: 'top-left',
      series: [series({ kind: 'scatter', sheetId: cal.id, x: cX, y: cY, yErr: cE, label: zh ? '测量值' : 'Measured', fit: fitSchema.parse({ model: 'linear', degree: 2 }) })],
    }),
  );

  // 2. Cooling curves: temperature vs time for two containers, exponential decay
  const t = Array.from({ length: 21 }, (_, i) => i * 3);
  const a = t.map((x) => round(22 + 68 * Math.exp(-0.045 * x) + gauss(r) * 0.6, 2));
  const b = t.map((x) => round(22 + 68 * Math.exp(-0.075 * x) + gauss(r) * 0.6, 2));
  const cool = sheetFromColumns(zh ? '冷却' : 'Cooling', [
    { name: zh ? '时间' : 'Time', unit: 'min', values: t },
    { name: zh ? '保温杯' : 'Insulated', unit: '°C', values: a },
    { name: zh ? '玻璃杯' : 'Glass', unit: '°C', values: b },
  ]);
  p.sheets.push(cool);
  const [tX, tA, tB] = cool.columns.map((c) => c.id);
  p.figures.push(
    figure({
      name: zh ? '冷却曲线' : 'Cooling curves',
      y: { label: zh ? '温度 (°C)' : 'Temperature (°C)', scale: 'linear', min: null, max: null, grid: false, minorTicks: true, step: null },
      series: [
        series({ kind: 'linesymbol', sheetId: cool.id, x: tX, y: tA, marker: 'circle' }),
        series({ kind: 'linesymbol', sheetId: cool.id, x: tX, y: tB, marker: 'square', filled: false }),
      ],
    }),
  );

  // 3. Grouped bars: tensile strength of three materials at two temperatures
  const mats = zh ? ['铝合金', '钢', '钛合金'] : ['Aluminium', 'Steel', 'Titanium'];
  const bar = sheetFromColumns(zh ? '强度' : 'Strength', [
    { name: zh ? '材料' : 'Material', values: mats },
    { name: '20 °C', unit: 'MPa', values: [310, 505, 880] },
    { name: 'SD 20', values: [12, 18, 25] },
    { name: '200 °C', unit: 'MPa', values: [255, 470, 790] },
    { name: 'SD 200', values: [15, 20, 31] },
  ]);
  p.sheets.push(bar);
  const [bM, b20, s20, b200, s200] = bar.columns.map((c) => c.id);
  p.figures.push(
    figure({
      name: zh ? '抗拉强度' : 'Tensile strength',
      legend: 'top-left',
      y: { label: zh ? '抗拉强度 (MPa)' : 'Tensile strength (MPa)', scale: 'linear', min: null, max: null, grid: false, minorTicks: true, step: null },
      series: [
        series({ kind: 'bar', sheetId: bar.id, x: bM, y: b20, yErr: s20, label: '20 °C' }),
        series({ kind: 'bar', sheetId: bar.id, x: bM, y: b200, yErr: s200, label: '200 °C' }),
      ],
    }),
  );

  // 4. Histogram and box plot: repeated length measurements by two instruments
  const caliper = Array.from({ length: 120 }, () => round(50 + gauss(r) * 0.08, 3));
  const micrometer = Array.from({ length: 120 }, () => round(50.02 + gauss(r) * 0.03, 3));
  const meas = sheetFromColumns(zh ? '测量' : 'Measurements', [
    { name: zh ? '游标卡尺' : 'Caliper', unit: 'mm', values: caliper },
    { name: zh ? '千分尺' : 'Micrometer', unit: 'mm', values: micrometer },
  ]);
  p.sheets.push(meas);
  const [mC, mM] = meas.columns.map((c) => c.id);
  p.figures.push(
    figure({
      name: zh ? '测量分布' : 'Measurement spread',
      series: [series({ kind: 'histogram', sheetId: meas.id, y: mC, label: zh ? '游标卡尺' : 'Caliper' })],
    }),
    figure({
      name: zh ? '仪器比较' : 'Instrument comparison',
      y: { label: zh ? '长度 (mm)' : 'Length (mm)', scale: 'linear', min: null, max: null, grid: false, minorTicks: true, step: null },
      series: [series({ kind: 'box', sheetId: meas.id, y: mC }), series({ kind: 'box', sheetId: meas.id, y: mM })],
    }),
  );

  // 5. Two factors: strength of a glued joint for two glues at three curing temperatures
  const temps = ['20 °C', '60 °C', '100 °C'];
  const glues = zh ? ['环氧胶', '丙烯酸胶'] : ['Epoxy', 'Acrylic'];
  const rows = temps.flatMap((t0, i) => glues.flatMap((g, j) => Array.from({ length: 6 }, () => ({ t0, g, v: round(14 + i * (j ? 0.6 : 3.4) + j * 2.2 + gauss(r) * 1.1, 1) }))));
  const glue = sheetFromColumns(zh ? '胶接' : 'Joints', [
    { name: zh ? '固化温度' : 'Curing temperature', values: rows.map((q) => q.t0) },
    { name: zh ? '胶水' : 'Glue', values: rows.map((q) => q.g) },
    { name: zh ? '剪切强度' : 'Shear strength', unit: 'MPa', values: rows.map((q) => q.v) },
  ]);
  p.sheets.push(glue);
  const [gT, gG, gV] = glue.columns.map((c) => c.id);
  p.figures.push(figure({ name: zh ? '双因素比较' : 'Two factors', compare: { test: 'twoway', show: 'stars', which: 'significant' }, series: [series({ kind: 'means', sheetId: glue.id, x: gT, y: gV, split: gG, points: true })] }));

  // 6. Correlations between the marks of 60 students in five subjects
  const subjects = zh ? ['数学', '物理', '化学', '语文', '历史'] : ['Maths', 'Physics', 'Chemistry', 'Literature', 'History'];
  const marks = Array.from({ length: 60 }, () => { const [sci, hum] = [gauss(r), gauss(r)]; return [[0.9, 0.1], [0.8, 0], [0.6, 0.2], [0.1, 0.85], [0, 0.7]].map(([a0, b0]) => Math.max(20, Math.min(100, Math.round(72 + 10 * (a0 * sci + b0 * hum + 0.55 * gauss(r)))))); });
  const grades = sheetFromColumns(zh ? '成绩' : 'Marks', subjects.map((name, i) => ({ name, values: marks.map((m) => m[i]) })));
  p.sheets.push(grades);
  p.figures.push(figure({ name: zh ? '相关系数热图' : 'Correlation map', width: 85, height: 65, heatmap: heatmapSchema.parse({ sheetId: grades.id, columns: grades.columns.map((c) => c.id), mode: 'correlation', half: true }) }));
  return p;
}
