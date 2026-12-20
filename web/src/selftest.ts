// Automated check used by CI on the installed desktop app (PLOTSMITH_SELFTEST=1).
// Each step is written to selftest.log in the data folder.
import { api } from './api.ts';
import { renderFigure } from '../../core/render.ts';
import { sceneToSvg } from '../../core/svg.ts';

export async function runSelftest() {
  const log = (step: string, ok: boolean, detail?: unknown) => api.selftest({ step, ok, detail: detail === undefined ? undefined : String(detail) }).catch(() => {});
  try {
    await new Promise((r) => setTimeout(r, 800));
    await log('start-page', !!document.querySelector('.home'), document.title);
    const info = await api.info();
    await log('info', true, `${info.version} ${info.platform}`);
    const p = await api.create({ example: true, lang: 'zh' });
    const { project } = await api.get(p.id);
    for (const f of project.figures) {
      const svg = sceneToSvg(renderFigure(project, f, { lang: 'zh' }));
      await log('render', svg.length > 1000, `${f.name}: ${svg.length}`);
    }
    for (const format of ['pdf', 'png', 'svg']) {
      const r = await api.exportFigure(p.id, { figureId: project.figures[0].id, format, dpi: 300, fileName: `selftest-${format}`, lang: 'zh' });
      await log(`export-${format}`, !!r.path, r.path);
    }
    location.hash = `#/p/${p.id}`;
    await new Promise((r) => setTimeout(r, 1500));
    await log('editor', !!document.querySelector('.paper svg'), document.querySelectorAll('.side-item').length);
    await log('done', true);
  } catch (e) {
    await log('error', false, (e as Error)?.message ?? e);
  }
}
