// Right panel for a sheet: selected column properties, statistics and quick plots.
import { BarChart3, BoxSelect, ChartColumn, ChartLine, ChartScatter, ChartSpline, Trash2, Rows3 } from 'lucide-react';
import { num, rowCount, type Project, type Sheet, type SeriesKind } from '../../core/model.ts';
import { summarize } from '../../core/stats.ts';
import { fmtNum } from '../../core/fit.ts';
import { t } from './i18n.ts';
import { Row, Section, TextInput } from './ui.tsx';
import { sup } from './Inspector.tsx';

const KINDS: { kind: SeriesKind; icon: React.ReactNode }[] = [
  { kind: 'scatter', icon: <ChartScatter size={15} /> },
  { kind: 'line', icon: <ChartLine size={15} /> },
  { kind: 'linesymbol', icon: <ChartSpline size={15} /> },
  { kind: 'bar', icon: <BarChart3 size={15} /> },
  { kind: 'means', icon: <ChartColumn size={15} /> },
  { kind: 'histogram', icon: <Rows3 size={15} /> },
  { kind: 'box', icon: <BoxSelect size={15} /> },
];

export function SheetPanel({
  sheet,
  selected,
  onRename,
  onColumn,
  onDeleteColumn,
  onPlot,
}: {
  project: Project;
  sheet: Sheet;
  selected: string[];
  onRename: (name: string) => void;
  onColumn: (id: string, patch: { name?: string; unit?: string }) => void;
  onDeleteColumn: (id: string) => void;
  onPlot: (kind: SeriesKind) => void;
}) {
  const cols = sheet.columns.filter((c) => selected.includes(c.id));
  return (
    <div className="inspector">
      <Section title={t('sheet')}>
        <Row label={t('name')}>
          <TextInput value={sheet.name} onChange={(v) => v.trim() && onRename(v.trim())} />
        </Row>
        <p className="muted small">
          {t('rowsCount', { n: rowCount(sheet) })} · {sheet.columns.length} {sheet.columns.length === 1 && t('columns') === 'columns' ? 'column' : t('columns')}
        </p>
      </Section>
      <Section title={t('plotSelected')}>
        {cols.length === 0 && <p className="muted small">{t('selectColumnsHint')} {t('plotAllHint')}</p>}
        {(
          <div className="plot-buttons">
            {KINDS.map((k) => (
              <button key={k.kind} type="button" className="btn plot-btn" onClick={() => onPlot(k.kind)}>
                {k.icon}
                <span>{t(k.kind)}</span>
              </button>
            ))}
          </div>
        )}
      </Section>
      {cols.map((c) => {
        const nums: number[] = [];
        let missing = 0;
        for (const v of c.values) {
          const x = num(v);
          if (x === null) missing++;
          else nums.push(x);
        }
        const st = summarize(nums, missing);
        const f = (v: number) => (Number.isFinite(v) ? sup(fmtNum(v, 5)) : '—');
        return (
          <Section
            key={c.id}
            title={`${t('column')}: ${c.name}`}
            extra={
              <button type="button" className="icon-btn" title={t('deleteColumn')} aria-label={t('deleteColumn')} onClick={() => onDeleteColumn(c.id)}>
                <Trash2 size={13} />
              </button>
            }
          >
            <Row label={t('name')}>
              <TextInput value={c.name} onChange={(v) => v.trim() && onColumn(c.id, { name: v.trim() })} />
            </Row>
            <Row label={t('unit')}>
              <TextInput value={c.unit} onChange={(v) => onColumn(c.id, { unit: v.trim() })} />
            </Row>
            {st.n > 0 && (
              <table className="stats">
                <tbody>
                  <tr>
                    <td>n</td>
                    <td>{st.n}</td>
                    <td>{t('missing')}</td>
                    <td>{Math.max(0, rowCount(sheet) - st.n)}</td>
                  </tr>
                  <tr>
                    <td>{t('means')}</td>
                    <td>{f(st.mean)}</td>
                    <td>{t('sd')}</td>
                    <td>{f(st.sd)}</td>
                  </tr>
                  <tr>
                    <td>{t('min')}</td>
                    <td>{f(st.min)}</td>
                    <td>{t('max')}</td>
                    <td>{f(st.max)}</td>
                  </tr>
                  <tr>
                    <td>{t('median')}</td>
                    <td>{f(st.median)}</td>
                    <td>SEM</td>
                    <td>{f(st.sem)}</td>
                  </tr>
                </tbody>
              </table>
            )}
          </Section>
        );
      })}
    </div>
  );
}
