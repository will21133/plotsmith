// Live figure preview. Uses the same renderer as export, so what you see is what you get.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Minus, Plus } from 'lucide-react';
import type { Figure, Project } from '../../core/model.ts';
import { renderFigure } from '../../core/render.ts';
import { sceneToSvg } from '../../core/svg.ts';
import { MM, type Region, type Scene } from '../../core/scene.ts';
import { t, useLang } from './i18n.ts';

export function useScene(project: Project, figure: Figure | null): Scene | null {
  const lang = useLang();
  return useMemo(() => (figure ? renderFigure(project, figure, { lang }) : null), [project, figure, lang]);
}

export function FigureView({ figure, scene, onPick }: { figure: Figure; scene: Scene; onPick: (r: Region | null) => void }) {
  const lang = useLang();
  const box = useRef<HTMLDivElement>(null);
  const [avail, setAvail] = useState({ w: 800, h: 600 });
  const [zoom, setZoom] = useState<number | null>(null); // null = fit
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setAvail({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const svg = useMemo(() => sceneToSvg(scene, { id: figure.id }), [scene, figure.id]);
  // 1 pt on screen at 100 % = 96/72 px
  const base = 96 / 72;
  const fit = Math.max(0.1, Math.min((avail.w - 64) / (scene.width * base), (avail.h - 64) / (scene.height * base), 4));
  const k = zoom ?? fit;
  const w = scene.width * base * k;
  const h = scene.height * base * k;
  const steps = [0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4];
  const step = (dir: 1 | -1) => {
    const cur = k;
    const next = dir > 0 ? steps.find((s) => s > cur + 0.001) : [...steps].reverse().find((s) => s < cur - 0.001);
    setZoom(next ?? cur);
  };
  return (
    <div className="figure-area">
      <div className="canvas" ref={box} onMouseDown={(e) => e.target === e.currentTarget && onPick(null)}>
        <div className="paper" style={{ width: w, height: h }}>
          <div className="paper-svg" dangerouslySetInnerHTML={{ __html: svg }} />
          <svg className="paper-hits" viewBox={`0 0 ${scene.width} ${scene.height}`} width={w} height={h}>
            {[...scene.regions]
              .sort((a, b) => b.w * b.h - a.w * a.h)
              .map((r, i) => (
                <rect key={i} x={r.x} y={r.y} width={Math.max(r.w, 4)} height={Math.max(r.h, 4)} className={`hit hit-${r.kind}`} onMouseDown={() => onPick(r)}>
                  <title>{regionTitle(r)}</title>
                </rect>
              ))}
          </svg>
        </div>
        {figure.series.length === 0 && !figure.panels && !figure.heatmap && <div className="canvas-note">{t('emptyFigure')}</div>}
      </div>
      <footer className="figure-foot">
        <span className="muted">
          {Math.round((scene.width / MM) * 10) / 10} × {Math.round((scene.height / MM) * 10) / 10} mm
        </span>
        {scene.warnings.length > 0 && (
          <span className="warn" title={scene.warnings.map((w) => (lang === 'zh' ? w.zh : w.en)).join('\n')}>
            {lang === 'zh' ? scene.warnings[0].zh : scene.warnings[0].en}
            {scene.warnings.length > 1 ? ` (+${scene.warnings.length - 1})` : ''}
          </span>
        )}
        <span className="spacer" />
        <button type="button" className="icon-btn" onClick={() => step(-1)} aria-label={t('zoomOut')}>
          <Minus size={14} />
        </button>
        <button type="button" className="zoom-label" onClick={() => setZoom(zoom === null ? 1 : null)} title={t('fitWindow')}>
          {zoom === null ? t('fitWindow') : `${Math.round(k * 100)}%`}
        </button>
        <button type="button" className="icon-btn" onClick={() => step(1)} aria-label={t('zoomIn')}>
          <Plus size={14} />
        </button>
      </footer>
    </div>
  );
}

function regionTitle(r: Region): string {
  switch (r.kind) {
    case 'x':
      return t('xAxis');
    case 'y':
      return t('yAxis');
    case 'legend':
      return t('legend');
    case 'panel':
      return t('openFigure');
    case 'title':
      return t('title');
    case 'series':
      return t('series');
    default:
      return t('layout');
  }
}
