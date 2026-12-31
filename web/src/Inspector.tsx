// Property panel for a figure: layout, axes, series and fit results.
import { ArrowDown, ArrowUp, Copy, Plus, Trash2, X } from 'lucide-react';
import {
  FIT_MODELS,
  fitSchema,
  LEGEND_POSITIONS,
  MARKERS,
  PALETTES,
  SERIES_KINDS,
  SIZE_PRESETS,
  applyPreset,
  isTextColumn,
  compareSchema,
  HEAT_COLORS,
  type HeatmapSpec,
  type Axis,
  type CompareSpec,
  type PanelSpec,
  type Figure,
  type FitModel,
  type Project,
  type Series,
} from '../../core/model.ts';
import { members, panelLabel } from '../../core/panels.ts';
import { makeSeries } from '../../core/ops.ts';
import { heatTable } from '../../core/heatmap.ts';
import { MODEL_INFO, fmtNum, type FitResult } from '../../core/fit.ts';
import { isGrouped, paletteColors } from '../../core/render.ts';
import { comparisonSentence, factorName, PER_SUBJECT, pText, TEST_NAMES, testsFor, withDefaults } from '../../core/compare.ts';
import { DISTANCES, LINKAGES } from '../../core/cluster.ts';
import type { Scene } from '../../core/scene.ts';
import { columnHeader } from '../../core/table.ts';
import { t, useLang, type Key } from './i18n.ts';
import { Check, ColorInput, NumberInput, Row, Section, Segmented, Select, TextInput, toast } from './ui.tsx';

type Update = (fn: (f: Figure) => Figure, key?: string) => void;

export function Inspector({ project, figure, scene, update }: { project: Project; figure: Figure; scene: Scene | null; update: Update }) {
  const lang = useLang();
  const set = <K extends keyof Figure>(k: K, v: Figure[K]) => update((f) => ({ ...f, [k]: v }), `fig.${String(k)}`);
  const preset = SIZE_PRESETS.find((p) => p.width === figure.width && p.height === figure.height)?.id ?? 'custom';
  const colors = paletteColors(figure.palette, Math.max(1, figure.series.length));

  if (figure.panels) return <PagePanel project={project} figure={figure} panels={figure.panels} onChange={(v) => update((f) => ({ ...f, panels: v }), 'page')} />;
  return (
    <div className="inspector" key={figure.id}>
      <Section title={t('layout')} id="sec-layout">
        <Row label={t('size')}>
          <Select
            value={preset}
            options={[...SIZE_PRESETS.map((p) => ({ value: p.id as string, label: `${lang === 'zh' ? p.zh : p.en} · ${p.width}×${p.height}` })), { value: 'custom', label: t('custom') }]}
            onChange={(v) => {
              const p = SIZE_PRESETS.find((x) => x.id === v);
              // Presets also set type and line weights that suit the size (slides, posters)
              if (p) update((f) => applyPreset(f, p));
            }}
          />
        </Row>
        <Row label={t('widthHeight')}>
          <span className="range">
            <NumberInput value={figure.width} min={20} max={600} step={1} suffix="mm" onChange={(v) => set('width', v ?? figure.width)} />
            <span className="muted">×</span>
            <NumberInput value={figure.height} min={20} max={600} step={1} suffix="mm" onChange={(v) => set('height', v ?? figure.height)} />
          </span>
        </Row>
        <Row label={t('font')}>
          <Segmented value={figure.fontFamily} options={[{ value: 'sans', label: 'Arial' }, { value: 'serif', label: 'Times' }]} onChange={(v) => set('fontFamily', v)} />
        </Row>
        <Row label={t('fontSize')}>
          <NumberInput value={figure.fontSize} min={4} max={36} step={0.5} suffix="pt" onChange={(v) => set('fontSize', v ?? figure.fontSize)} />
        </Row>
        <Row label={t('axisWidth')}>
          <NumberInput value={figure.axisWidth} min={0.1} max={5} step={0.25} suffix="pt" onChange={(v) => set('axisWidth', v ?? figure.axisWidth)} />
        </Row>
        {!figure.heatmap && (
        <Row label={t('palette')}>
          <Select value={figure.palette} options={PALETTES.map((p) => ({ value: p, label: t(`palette.${p}` as Key) }))} onChange={(v) => set('palette', v)} />
        </Row>
        )}
        {!figure.heatmap && (
        <Row label={t('legend')}>
          <Select value={figure.legend} options={LEGEND_POSITIONS.map((p) => ({ value: p, label: t(`legend.${p}` as Key) }))} onChange={(v) => set('legend', v)} />
        </Row>
        )}
        <Row label={t('frame')}>
          <Segmented value={figure.frame} options={[{ value: 'open', label: t('frameOpen') }, { value: 'box', label: t('frameBox') }]} onChange={(v) => set('frame', v)} />
        </Row>
        {!figure.heatmap && (
        <Row label={t('ticks')}>
          <Segmented value={figure.ticks} options={[{ value: 'out', label: t('ticksOut') }, { value: 'in', label: t('ticksIn') }]} onChange={(v) => set('ticks', v)} />
        </Row>
        )}
        {figure.frame === 'box' && !figure.heatmap && (
          <div className="checks indent">
            <Check label={t('mirrorTicks')} checked={figure.mirrorTicks} onChange={(v) => set('mirrorTicks', v)} />
          </div>
        )}
        <Row label={t('title')}>
          <TextInput value={figure.title} onChange={(v) => set('title', v)} />
        </Row>
      </Section>

      {figure.heatmap ? (
        <>
          <HeatPanel project={project} h={figure.heatmap} onChange={(v, key) => update((f) => ({ ...f, heatmap: v }), key)} />
          {(['x', 'y'] as const).map((k) => (
            <Section key={k} title={t(k === 'x' ? 'xAxis' : 'yAxis')} id={`sec-${k}`}>
              <Row label={t('label')}>
                <TextInput value={figure[k].label} onChange={(v) => update((f) => ({ ...f, [k]: { ...f[k], label: v } }), `sec-${k}.label`)} />
              </Row>
            </Section>
          ))}
        </>
      ) : (
        <>
      <AxisSection id="sec-x" title={t('xAxis')} axis={figure.x} onChange={(a, key) => update((f) => ({ ...f, x: a }), key)} />
      <AxisSection id="sec-y" title={t('yAxis')} axis={figure.y} onChange={(a, key) => update((f) => ({ ...f, y: a }), key)} />

      <Section
        title={t('series')}
        id="sec-series"
        extra={
          <button
            type="button"
            className="icon-btn"
            title={t('addSeries')}
            aria-label={t('addSeries')}
            onClick={() => {
              const sheet = project.sheets.find((s) => s.id === figure.series[figure.series.length - 1]?.sheetId) ?? project.sheets[0];
              const y = sheet?.columns.find((c, i) => i > 0 && !isTextColumn(c) && !figure.series.some((s) => s.y === c.id)) ?? sheet?.columns.find((c) => !isTextColumn(c));
              if (!sheet || !y) return toast(t('noNumeric'), 'error');
              const prev = figure.series[figure.series.length - 1];
              const s = makeSeries(sheet, { kind: prev?.kind ?? 'scatter', x: prev?.sheetId === sheet.id ? prev.x : sheet.columns[0]?.id !== y.id ? sheet.columns[0]?.id : null, y: y.id });
              update((f) => ({ ...f, series: [...f.series, s] }));
            }}
          >
            <Plus size={14} />
          </button>
        }
      >
        {figure.series.map((s, i) => (
          <SeriesCard
            key={s.id}
            project={project}
            series={s}
            index={i}
            count={figure.series.length}
            autoColor={colors[i]}
            onChange={(ns) =>
              update((f) => {
                // Bars of one figure must not mean different things: error bars and points are set for all groups together
                const all = isGrouped(ns.kind) && ns.kind === s.kind && (ns.error !== s.error || ns.points !== s.points);
                return { ...f, series: f.series.map((x) => (x.id === s.id ? ns : all && x.kind === s.kind ? { ...x, error: ns.error, points: ns.points } : x)) };
              }, `ser.${s.id}`)
            }
            onMove={(d) =>
              update((f) => {
                // Pin automatic colours first, so each series keeps its colour when reordered
                const arr = f.series.map((x, k) => (x.color ? x : { ...x, color: colors[k] }));
                const j = i + d;
                if (j < 0 || j >= arr.length) return f;
                [arr[i], arr[j]] = [arr[j], arr[i]];
                return { ...f, series: arr };
              })
            }
            onRemove={() => update((f) => ({ ...f, series: f.series.filter((x) => x.id !== s.id) }))}
          />
        ))}
        {figure.series.length === 0 && <p className="muted small">{t('emptyFigure')}</p>}
      </Section>

        </>
      )}
      {figure.series.some((s) => isGrouped(s.kind)) && <CompareSection project={project} figure={figure} scene={scene} onChange={(c) => update((f) => ({ ...f, compare: c }))} />}

      {scene && scene.fits.length > 0 && (
        <Section title={t('fitResults')} id="sec-fits">
          {scene.fits.map((f) => (
            <FitTable key={f.seriesId} label={f.label} r={f.result} />
          ))}
        </Section>
      )}
    </div>
  );
}

function PagePanel({ project, figure, panels: v, onChange }: { project: Project; figure: Figure; panels: PanelSpec; onChange: (v: PanelSpec) => void }) {
  const set = <K extends keyof PanelSpec>(k: K, x: PanelSpec[K]) => onChange({ ...v, [k]: x });
  const on = members(project, figure);
  const rest = project.figures.filter((f) => !f.panels && !on.includes(f));
  const move = (i: number, d: number) => {
    const l = on.map((f) => f.id);
    [l[i], l[i + d]] = [l[i + d], l[i]];
    set('figures', l);
  };
  return (
    <div className="inspector" key={figure.id}>
      <Section title={t('pageFigures')} id="sec-page">
        {on.map((f, i) => (
          <div key={f.id} className="card-head">
            <span className="page-letter">{panelLabel(i, v.labels) || i + 1}</span>
            <span className="card-title">{f.name}</span>
            <span className="spacer" />
            <button type="button" className="icon-btn" disabled={i === 0} onClick={() => move(i, -1)} title={t('moveUp')} aria-label={`${t('moveUp')}: ${f.name}`}>
              <ArrowUp size={13} />
            </button>
            <button type="button" className="icon-btn" disabled={i === on.length - 1} onClick={() => move(i, 1)} title={t('moveDown')} aria-label={`${t('moveDown')}: ${f.name}`}>
              <ArrowDown size={13} />
            </button>
            <button type="button" className="icon-btn" onClick={() => set('figures', on.filter((x) => x !== f).map((x) => x.id))} title={t('remove')} aria-label={`${t('remove')}: ${f.name}`}>
              <X size={13} />
            </button>
          </div>
        ))}
        {rest.map((f) => (
          <button key={f.id} type="button" className="btn page-add" disabled={on.length >= 24} onClick={() => set('figures', [...on.map((x) => x.id), f.id])}>
            <Plus size={13} />
            {f.name}
          </button>
        ))}
        <p className="muted small">{t('pageHint')}</p>
      </Section>
      <Section title={t('layout')} id="sec-layout">
        <Row label={t('perRow')}>
          <NumberInput value={v.columns} min={1} max={8} step={1} onChange={(x) => set('columns', Math.round(x ?? 2))} />
        </Row>
        <Row label={t('panelLabels')}>
          <Segmented value={v.labels} options={[{ value: 'A', label: 'A' }, { value: 'a', label: 'a' }, { value: '(a)', label: '(a)' }, { value: 'none', label: t('none') }]} onChange={(x) => set('labels', x)} />
        </Row>
        {v.labels !== 'none' && (
          <Row label={t('letterSize')}>
            <NumberInput value={v.labelSize} min={4} max={48} step={1} suffix="pt" onChange={(x) => set('labelSize', x ?? 12)} />
          </Row>
        )}
        <Row label={t('gap')}>
          <NumberInput value={v.gap} min={0} max={50} step={1} suffix="mm" onChange={(x) => set('gap', x ?? 4)} />
        </Row>
      </Section>
    </div>
  );
}

function HeatPanel({ project, h, onChange }: { project: Project; h: HeatmapSpec; onChange: (v: HeatmapSpec, key: string) => void }) {
  const sheet = project.sheets.find((x) => x.id === h.sheetId);
  const set = <K extends keyof HeatmapSpec>(k: K, v: HeatmapSpec[K]) => onChange({ ...h, [k]: v }, `heat.${String(k)}`);
  const numeric = (sheet?.columns ?? []).filter((c) => !isTextColumn(c));
  const corr = h.mode === 'correlation';
  const copy = () => {
    const x = heatTable(project, h);
    const tsv = [['', ...x.columns], ...x.rows.map((r, i) => [r, ...x.cells[i].map((v) => (v === null ? '' : corr ? v.toFixed(3) : String(v)))])].map((r) => r.join('\t')).join('\n');
    navigator.clipboard?.writeText(tsv).then(() => toast(t('copied')), () => {});
  };
  return (
    <Section title={t('heatCells')} id="sec-heat" extra={<button type="button" className="icon-btn" title={t('copy')} aria-label={t('copy')} onClick={copy}><Copy size={13} /></button>}>
      {project.sheets.length > 1 && (
        <Row label={t('sheet')}>
          <Select value={h.sheetId} options={project.sheets.map((x) => ({ value: x.id, label: x.name }))} onChange={(id) => { const s = project.sheets.find((x) => x.id === id)!; onChange({ ...h, sheetId: id, columns: s.columns.filter((c) => !isTextColumn(c)).slice(0, 200).map((c) => c.id), rowNames: s.columns.find(isTextColumn)?.id ?? null }, 'heat.sheet'); }} />
        </Row>
      )}
      <Row label={t('heatShow')}>
        <Segmented value={h.mode} options={[{ value: 'values', label: t('heatValues') }, { value: 'correlation', label: t('heatCorr') }]} onChange={(v) => set('mode', v)} />
      </Row>
      {corr ? (
        <Row label={t('method')}>
          <Segmented value={h.method} options={[{ value: 'pearson', label: 'Pearson' }, { value: 'spearman', label: 'Spearman' }]} onChange={(v) => set('method', v)} />
        </Row>
      ) : (
        <Row label={t('rowNames')}>
          <Select value={h.rowNames ?? ''} options={[{ value: '', label: t('rowNumber') }, ...(sheet?.columns ?? []).map((c) => ({ value: c.id, label: columnHeader(c) }))]} onChange={(v) => set('rowNames', v || null)} />
        </Row>
      )}
      {!corr && (
        <Row label={t('standardise')}>
          <Select value={h.scale} options={(['none', 'rows', 'columns'] as const).map((k) => ({ value: k, label: t(`scale.${k}`) }))} onChange={(v) => set('scale', v)} />
        </Row>
      )}
      <Row label={t('cluster')}>
        <Select value={corr && h.cluster !== 'none' ? 'both' : h.cluster} options={(corr ? (['none', 'both'] as const) : (['none', 'rows', 'columns', 'both'] as const)).map((k) => ({ value: k, label: corr && k === 'both' ? t('cluster.on') : t(`cluster.${k}`) }))} onChange={(v) => set('cluster', v)} />
      </Row>
      {h.cluster !== 'none' && (
        <>
          <Row label={t('linkage')}>
            <Select value={h.linkage} options={LINKAGES.map((k) => ({ value: k, label: t(`linkage.${k}`) }))} onChange={(v) => set('linkage', v)} />
          </Row>
          {!corr && (
            <Row label={t('distance')}>
              <Select value={h.distance} options={DISTANCES.map((k) => ({ value: k, label: t(`distance.${k}`) }))} onChange={(v) => set('distance', v)} />
            </Row>
          )}
        </>
      )}
      <Row label={t('palette')}>
        <Select value={h.colors} options={HEAT_COLORS.map((k) => ({ value: k, label: t(`heat.${k}` as Key) }))} onChange={(v) => set('colors', v)} />
      </Row>
      <Row label={t('colorRange')}>
        <span className="range">
          <NumberInput value={h.min} nullable placeholder={t('auto')} onChange={(v) => set('min', v)} />
          <span className="muted">–</span>
          <NumberInput value={h.max} nullable placeholder={t('auto')} onChange={(v) => set('max', v)} />
        </span>
      </Row>
      <Row label={t('barTitle')}>
        <TextInput value={h.label} placeholder={corr ? t('auto') : ''} onChange={(v) => set('label', v)} />
      </Row>
      <div className="checks indent column">
        <Check label={t('numbersIn')} checked={h.numbers} onChange={(v) => set('numbers', v)} />
        {corr && <Check label={t('starsIn')} checked={h.stars} onChange={(v) => set('stars', v)} />}
        {h.cluster !== 'none' && !(corr && h.half) && <Check label={t('showTree')} checked={h.tree} onChange={(v) => set('tree', v)} />}
        {corr && <Check label={t('halfOnly')} checked={h.half} onChange={(v) => set('half', v)} />}
      </div>
      <Row label={t('heatColumns')}>
        <span className="muted small">{h.columns.length} / {numeric.length}</span>
      </Row>
      <div className="checks indent column heat-columns">
        {numeric.slice(0, 200).map((c) => (
          <Check key={c.id} label={columnHeader(c)} checked={h.columns.includes(c.id)} onChange={(v) => set('columns', v ? numeric.filter((x) => x.id === c.id || h.columns.includes(x.id)).map((x) => x.id) : h.columns.filter((x) => x !== c.id))} />
        ))}
      </div>
    </Section>
  );
}

function CompareSection({ project, figure, scene, onChange }: { project: Project; figure: Figure; scene: Scene | null; onChange: (c: CompareSpec | null) => void }) {
  const lang = useLang();
  const c = figure.compare;
  const r = scene?.comparison;
  const first = figure.series.find((s) => isGrouped(s.kind))!;
  const names = scene?.groups.map((g) => g.name) ?? [];
  const two = !!scene?.factors;
  const tests = testsFor(two);
  // Columns that can name the subject: those the figure does not draw
  const sheet = project.sheets.find((x) => x.id === first.sheetId);
  const drawn = new Set(figure.series.flatMap((s) => [s.x, s.y, s.split]));
  const subjects = (sheet?.columns ?? []).filter((q) => q.id === c?.subject || !drawn.has(q.id));
  const factors = withDefaults(r, scene?.factors, lang);
  const caption = c && r && r.pairs.length ? comparisonSentence(r, scene!.groups, { lang, bars: first.kind === 'box' ? 'box' : first.error, points: first.points, show: c.show, which: c.which, factors: scene!.factors }) : '';
  return (
    <Section title={t('compareGroups')} id="sec-compare">
      <Row label={t('test')}>
        <Select value={c?.test ?? ''} options={[{ value: '', label: t('noTest') }, ...[...tests, ...(c && !tests.includes(c.test) ? [c.test] : [])].map((k) => ({ value: k, label: TEST_NAMES[k][lang] }))]} onChange={(v) => onChange(v ? compareSchema.parse({ ...(c ?? {}), test: v, ...(v === 'twoway' && !c ? { which: 'significant' } : {}) }) : null)} />
      </Row>
      {!c && <p className="muted small">{t('testHint')}</p>}
      {c && (
        <>
          {PER_SUBJECT.includes(c.test) && (
            <Row label={t('subject')}>
              <Select value={c.subject ?? ''} options={[{ value: '', label: t('subjectRow') }, ...subjects.map((q) => ({ value: q.id, label: columnHeader(q) }))]} onChange={(v) => onChange({ ...c, subject: v || null })} />
            </Row>
          )}
          <Row label={t('brackets')}>
            <Select value={c.which} options={(['significant', 'all', 'first'] as const).map((k) => ({ value: k, label: t(`which.${k}`) }))} onChange={(v) => onChange({ ...c, which: v })} />
          </Row>
          <Row label={t('label')}>
            <Segmented value={c.show} options={[{ value: 'stars', label: t('asStars') }, { value: 'p', label: t('asP') }]} onChange={(v) => onChange({ ...c, show: v })} />
          </Row>
          {r?.problems.map((x) => (
            <p key={x.en} className="muted small">
              {x[lang]}
            </p>
          ))}
          {!!r?.pairs.length && (
            <div className="fit">
              {r.table && (
                <table className="fit-table anova">
                  <thead>
                    <tr>
                      <th>{t('source')}</th>
                      <th>df</th>
                      <th>F</th>
                      <th>p</th>
                    </tr>
                  </thead>
                  <tbody>
                    {r.table.map((q) => (
                      <tr key={q.key}>
                        <td>{factorName(q.key, factors, lang)}</td>
                        <td>{r.mixed && q.df2 !== undefined ? `${fmtNum(q.df1!, 3)}, ${fmtNum(q.df2, 3)}` : q.df}</td>
                        <td>{q.F === null ? '' : fmtNum(q.F, 4)}</td>
                        <td>{q.p === null ? '' : q.p < 0.0001 ? '< 0.0001' : q.p.toPrecision(2)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              {r.mixed && <p className="muted small">{t('mixedNote').replace('{n}', String(r.mixed.n)).replace('{e}', r.mixed.eps.toFixed(3))}</p>}
              {r.anova && <div className="fit-formula">{`F(${fmtNum(r.anova.df1, 3)}, ${fmtNum(r.anova.df2, 4)}) = ${r.anova.F.toPrecision(4)}, ${pText(r.anova.p)}`}</div>}
              <table className="fit-table">
                <thead>
                  <tr>
                    <th>{t('pair')}</th>
                    <th>{t('difference')}</th>
                    <th>p</th>
                  </tr>
                </thead>
                <tbody>
                  {r.pairs.map((q) => (
                    <tr key={`${q.a}-${q.b}`}>
                      <td>{`${names[q.b]} − ${names[q.a]}`}</td>
                      <td>{fmtNum(q.difference, 3)}</td>
                      <td>{q.p < 0.0001 ? '< 0.0001' : q.p.toPrecision(2)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="fit-head">
                <span className="card-title">{t('captionText')}</span>
                <span className="spacer" />
                <button type="button" className="icon-btn" title={t('copy')} aria-label={t('copy')} onClick={() => navigator.clipboard?.writeText(caption).then(() => toast(t('copied')), () => {})}>
                  <Copy size={13} />
                </button>
              </div>
              <p className="small">{caption}</p>
            </div>
          )}
        </>
      )}
    </Section>
  );
}

function AxisSection({ title, axis, onChange, id }: { title: string; axis: Axis; onChange: (a: Axis, key: string) => void; id: string }) {
  const set = <K extends keyof Axis>(k: K, v: Axis[K]) => onChange({ ...axis, [k]: v }, `${id}.${String(k)}`);
  return (
    <Section title={title} id={id}>
      <Row label={t('label')}>
        <TextInput value={axis.label} placeholder={t('auto')} onChange={(v) => set('label', v)} />
      </Row>
      <Row label={t('scale')}>
        <Segmented value={axis.scale} options={[{ value: 'linear', label: t('linear') }, { value: 'log', label: t('log') }]} onChange={(v) => set('scale', v)} />
      </Row>
      <Row label={t('range')}>
        <span className="range">
          <NumberInput value={axis.min} nullable placeholder={t('min')} onChange={(v) => set('min', v)} />
          <span className="muted">–</span>
          <NumberInput value={axis.max} nullable placeholder={t('max')} onChange={(v) => set('max', v)} />
        </span>
      </Row>
      {axis.scale === 'linear' && (
        <Row label={t('tickStep')}>
          <NumberInput value={axis.step} nullable min={0} placeholder={t('auto')} onChange={(v) => set('step', v && v > 0 ? v : null)} />
        </Row>
      )}
      <div className="checks indent">
        <Check label={t('grid')} checked={axis.grid} onChange={(v) => set('grid', v)} />
        <Check label={t('minorTicks')} checked={axis.minorTicks} onChange={(v) => set('minorTicks', v)} />
      </div>
    </Section>
  );
}

function SeriesCard({
  project,
  series: s,
  index,
  count,
  autoColor,
  onChange,
  onMove,
  onRemove,
}: {
  project: Project;
  series: Series;
  index: number;
  count: number;
  autoColor: string;
  onChange: (s: Series) => void;
  onMove: (d: 1 | -1) => void;
  onRemove: () => void;
}) {
  const lang = useLang();
  const sheet = project.sheets.find((x) => x.id === s.sheetId);
  const set = <K extends keyof Series>(k: K, v: Series[K]) => onChange({ ...s, [k]: v });
  const cols = sheet?.columns ?? [];
  const numeric = cols.filter((c) => !isTextColumn(c));
  const colOpts = (list: typeof cols) => list.map((c) => ({ value: c.id, label: columnHeader(c) }));
  const yName = cols.find((c) => c.id === s.y)?.name ?? '';
  const grouped = isGrouped(s.kind);
  const hasX = s.kind !== 'histogram' && !grouped;
  const hasMarker = s.kind === 'scatter' || s.kind === 'linesymbol';
  const hasLine = s.kind === 'line' || s.kind === 'linesymbol';
  const canFit = s.kind !== 'histogram' && !grouped;
  return (
    <div className="card" id={`card-${s.id}`}>
      <div className="card-head">
        <span className="swatch" style={{ background: s.color ?? autoColor }} />
        <span className="card-title">{s.label || yName || `${t('series')} ${index + 1}`}</span>
        <span className="spacer" />
        <button type="button" className="icon-btn" disabled={index === 0} onClick={() => onMove(-1)} title={t('moveUp')} aria-label={t('moveUp')}>
          <ArrowUp size={13} />
        </button>
        <button type="button" className="icon-btn" disabled={index === count - 1} onClick={() => onMove(1)} title={t('moveDown')} aria-label={t('moveDown')}>
          <ArrowDown size={13} />
        </button>
        <button type="button" className="icon-btn" onClick={onRemove} title={t('remove')} aria-label={t('remove')}>
          <Trash2 size={13} />
        </button>
      </div>
      <Row label={t('type')}>
        <Select value={s.kind} options={SERIES_KINDS.map((k) => ({ value: k, label: t(k) }))} onChange={(v) => set('kind', v)} />
      </Row>
      {project.sheets.length > 1 && (
        <Row label={t('sheet')}>
          <Select
            value={s.sheetId}
            options={project.sheets.map((x) => ({ value: x.id, label: x.name }))}
            onChange={(id) => {
              const sh = project.sheets.find((x) => x.id === id)!;
              // Same column name in the new sheet, else the column in the same position
              const byName = (cid: string | null) => {
                if (!cid) return null;
                const i = cols.findIndex((c) => c.id === cid);
                if (i < 0) return null;
                return sh.columns.find((c) => c.name === cols[i].name)?.id ?? sh.columns[i]?.id ?? null;
              };
              const yc = byName(s.y);
              const y = (yc && !isTextColumn(sh.columns.find((c) => c.id === yc)!) ? yc : null) ?? sh.columns.find((c) => !isTextColumn(c) && c.id !== byName(s.x))?.id;
              if (!y) return toast(t('noNumeric'), 'error');
              onChange({ ...s, sheetId: id, x: byName(s.x), y, yErr: byName(s.yErr), xErr: byName(s.xErr), split: byName(s.split) });
            }}
          />
        </Row>
      )}
      {hasX && (
        <Row label={t('xColumn')}>
          <Select value={s.x ?? ''} options={[{ value: '', label: t('rowNumber') }, ...colOpts(cols)]} onChange={(v) => set('x', v || null)} />
        </Row>
      )}
      {grouped && cols.some(isTextColumn) && (
        <Row label={t('groupColumn')}>
          <Select value={s.x && isTextColumn(cols.find((c) => c.id === s.x) ?? cols[0]) ? s.x : ''} options={[{ value: '', label: t('everyColumn') }, ...colOpts(cols.filter(isTextColumn))]} onChange={(v) => set('x', v || null)} />
        </Row>
      )}
      {grouped && !!s.x && cols.filter(isTextColumn).length > 1 && (
        <Row label={t('splitColumn')}>
          <Select value={s.split ?? ''} options={[{ value: '', label: t('noSplit') }, ...colOpts(cols.filter((c) => isTextColumn(c) && c.id !== s.x))]} onChange={(v) => set('split', v || null)} />
        </Row>
      )}
      <Row label={t('yColumn')}>
        <Select value={s.y} options={colOpts(numeric.length ? numeric : cols)} onChange={(v) => set('y', v)} />
      </Row>
      {hasX && (
        <Row label={t('yError')}>
          <Select value={s.yErr ?? ''} options={[{ value: '', label: t('none') }, ...colOpts(numeric)]} onChange={(v) => set('yErr', v || null)} />
        </Row>
      )}
      {hasMarker && (
        <Row label={t('xError')}>
          <Select value={s.xErr ?? ''} options={[{ value: '', label: t('none') }, ...colOpts(numeric)]} onChange={(v) => set('xErr', v || null)} />
        </Row>
      )}
      <Row label={t('label')}>
        <TextInput value={s.label} placeholder={yName} onChange={(v) => set('label', v)} />
      </Row>
      <Row label={t('color')}>
        <ColorInput value={s.color} auto={autoColor} onChange={(v) => set('color', v)} />
      </Row>
      {hasMarker && (
        <Row label={t('marker')}>
          <span className="range wide2">
            <Select value={s.marker} options={MARKERS.map((m) => ({ value: m, label: t(`marker.${m}` as Key) }))} onChange={(v) => set('marker', v)} />
            <NumberInput value={s.markerSize} min={0.5} max={30} step={0.5} suffix="pt" onChange={(v) => set('markerSize', v ?? s.markerSize)} />
          </span>
        </Row>
      )}
      {hasMarker && (
        <div className="checks indent">
          <Check label={t('filled')} checked={s.filled} onChange={(v) => set('filled', v)} />
        </div>
      )}
      {s.kind === 'means' && (
        <Row label={t('errorBars')}>
          <Segmented value={s.error} options={[{ value: 'sd', label: 'SD' }, { value: 'sem', label: 'SEM' }, { value: 'ci95', label: '95% CI' }]} onChange={(v) => set('error', v)} />
        </Row>
      )}
      {grouped && (
        <div className="checks indent">
          <Check label={t('showPoints')} checked={s.points} onChange={(v) => set('points', v)} />
        </div>
      )}
      <Row label={t('lineRow')}>
        {hasLine ? (
          <span className="range wide2">
            <Select value={s.lineStyle} options={(['solid', 'dash', 'dot'] as const).map((v) => ({ value: v, label: t(v) }))} onChange={(v) => set('lineStyle', v)} />
            <NumberInput value={s.lineWidth} min={0.1} max={10} step={0.25} suffix="pt" onChange={(v) => set('lineWidth', v ?? s.lineWidth)} />
          </span>
        ) : (
          <NumberInput value={s.lineWidth} min={0.1} max={10} step={0.25} suffix="pt" onChange={(v) => set('lineWidth', v ?? s.lineWidth)} />
        )}
      </Row>
      {s.kind === 'histogram' && (
        <Row label={t('bins')}>
          <NumberInput value={s.bins} nullable min={1} max={500} step={1} placeholder={t('auto')} onChange={(v) => set('bins', v === null ? null : Math.round(v))} />
        </Row>
      )}
      {canFit && (
        <>
          <Row label={t('fit')}>
            <Select
              value={s.fit?.model ?? ''}
              options={[{ value: '', label: t('none') }, ...FIT_MODELS.map((m) => ({ value: m, label: MODEL_INFO[m][lang] }))]}
              onChange={(v) => set('fit', v ? fitSchema.parse({ ...(s.fit ?? {}), model: v as FitModel }) : null)}
            />
          </Row>
          {s.fit?.model === 'polynomial' && (
            <Row label={t('degree')}>
              <NumberInput value={s.fit.degree} min={2} max={6} step={1} onChange={(v) => set('fit', { ...s.fit!, degree: Math.round(v ?? 2) })} />
            </Row>
          )}
          {s.fit && (
            <>
              <Row label={t('fitColor')}>
                <span className="range wide2">
                  <ColorInput value={s.fit.color} auto={s.color ?? autoColor} onChange={(v) => set('fit', { ...s.fit!, color: v })} />
                  <Select value={s.fit.lineStyle} options={(['solid', 'dash', 'dot'] as const).map((v) => ({ value: v, label: t(v) }))} onChange={(v) => set('fit', { ...s.fit!, lineStyle: v })} />
                </span>
              </Row>
              <Row label={t('fitRange')}>
                <span className="range">
                  <NumberInput value={s.fit.xmin} nullable placeholder={t('auto')} onChange={(v) => set('fit', { ...s.fit!, xmin: v })} />
                  <span className="muted">–</span>
                  <NumberInput value={s.fit.xmax} nullable placeholder={t('auto')} onChange={(v) => set('fit', { ...s.fit!, xmax: v })} />
                </span>
              </Row>
              <Row label={t('fitLabel')}>
                <TextInput value={s.fit.label} placeholder={t('auto')} onChange={(v) => set('fit', { ...s.fit!, label: v })} />
              </Row>
              <div className="checks indent column">
                <Check label={t('showEquation')} checked={s.fit.showEquation} onChange={(v) => set('fit', { ...s.fit!, showEquation: v })} />
                {s.fit.showEquation && <Check label={t('showErrors')} checked={s.fit.showErrors} onChange={(v) => set('fit', { ...s.fit!, showErrors: v })} />}
                <Check label={t('weighted')} checked={s.fit.weighted} onChange={(v) => set('fit', { ...s.fit!, weighted: v })} />
                {s.fit.weighted && <Check label={t('absoluteSigma')} checked={s.fit.absoluteSigma} onChange={(v) => set('fit', { ...s.fit!, absoluteSigma: v })} />}
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}

const SUP: Record<string, string> = { '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹', '−': '⁻', '-': '⁻' };
/** "1.2×10^-5" → "1.2×10⁻⁵" for display. */
export const sup = (s: string) => s.replace(/\^\{?([−-]?\d+)\}?/g, (_, e: string) => [...e].map((c) => SUP[c] ?? c).join(''));

function FitTable({ label, r }: { label: string; r: FitResult }) {
  const lang = useLang();
  const text = [
    `${label} — ${MODEL_INFO[r.model][lang]}: ${r.formula}`,
    ...r.names.map((n, i) => `${n}\t${r.params[i]}\t± ${r.stderr[i]}`),
    ...r.derived.map((d) => `${d.name}\t${d.value}\t± ${d.stderr}`),
    `R²\t${r.r2}`,
    `Adj. R²\t${r.adjR2}`,
    `Reduced χ²\t${r.chi2red}`,
    `n\t${r.n}`,
    r.weighted ? 'Weighted by 1/σ²' : 'Unweighted',
  ].join('\n');
  return (
    <div className="fit">
      <div className="fit-head">
        <span className="card-title">{label}</span>
        <span className="spacer" />
        <button
          type="button"
          className="icon-btn"
          title={t('copy')}
          aria-label={t('copy')}
          onClick={() => navigator.clipboard?.writeText(text).then(() => toast(t('copied')), () => {})}
        >
          <Copy size={13} />
        </button>
      </div>
      <div className="fit-formula">{r.formula}</div>
      <table className="fit-table">
        <thead>
          <tr>
            <th>{t('parameter')}</th>
            <th>{t('value')}</th>
            <th>{t('stdError')}</th>
          </tr>
        </thead>
        <tbody>
          {r.names.map((n, i) => (
            <tr key={n}>
              <td>{n}</td>
              <td>{sup(fmtNum(r.params[i], 6))}</td>
              <td>{sup(fmtNum(r.stderr[i], 3))}</td>
            </tr>
          ))}
          {r.derived.map((d, i) => (
            <tr key={d.name} className={i === 0 ? 'sep' : ''}>
              <td>{d.name}</td>
              <td>{sup(fmtNum(d.value, 6))}</td>
              <td>{sup(fmtNum(d.stderr, 3))}</td>
            </tr>
          ))}
          <tr className="sep">
            <td>R²</td>
            <td colSpan={2}>{r.r2.toFixed(6)}</td>
          </tr>
          <tr>
            <td>Adj. R²</td>
            <td colSpan={2}>{r.adjR2.toFixed(6)}</td>
          </tr>
          <tr>
            <td>{t('chi2red')}</td>
            <td colSpan={2}>{sup(fmtNum(r.chi2red, 5))}</td>
          </tr>
          <tr>
            <td>n</td>
            <td colSpan={2}>
              {r.n} · {r.weighted ? t('weightedNote') : t('unweightedNote')}
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}
