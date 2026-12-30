// Project editor: sidebar, data grid or figure, property panel. Autosaves and picks up
// changes made by an AI assistant through MCP.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, Download, FileUp, MoreHorizontal, Plus, Redo2, Table2, Undo2, ChartScatter, Grid3x3, LayoutGrid, Plug } from 'lucide-react';
import { figureSchema, newId, SERIES_KINDS, type Figure, type Project, type SeriesKind, type Sheet } from '../../core/model.ts';
import { quickFigure, quickHeatmap, removeColumn, removeSheet, uniqueName, withStyle } from '../../core/ops.ts';
import { figureSize, members } from '../../core/panels.ts';
import { sheetFromTable } from '../../core/table.ts';
import type { Region } from '../../core/scene.ts';
import { api, ApiError } from './api.ts';
import { errText, getLang, setLang, t, useLang } from './i18n.ts';
import { Confirm, Menu, TextInput, toast } from './ui.tsx';
import { Grid } from './Grid.tsx';
import { FigureView, useScene } from './FigureView.tsx';
import { Inspector } from './Inspector.tsx';
import { SheetPanel } from './SheetPanel.tsx';
import { AIDialog, ExportDialog, ImportDialog, savedToast } from './dialogs.tsx';
import { DesktopLink, ONLINE } from './online.tsx';

type Sel = { kind: 'sheet' | 'figure'; id: string } | null;

function firstSel(p: Project): Sel {
  if (p.figures[0]) return { kind: 'figure', id: p.figures[0].id };
  if (p.sheets[0]) return { kind: 'sheet', id: p.sheets[0].id };
  return null;
}

export function Editor({ id, onBack }: { id: string; onBack: () => void }) {
  const lang = useLang();
  const [project, setProject] = useState<Project | null>(null);
  const [status, setStatus] = useState<'saved' | 'saving' | 'error'>('saved');
  const [sel, setSel] = useState<Sel>(null);
  const [cols, setCols] = useState<Record<string, string[]>>({});
  const [dialog, setDialog] = useState<null | { kind: 'import'; text?: string } | { kind: 'export' } | { kind: 'ai' } | { kind: 'confirm'; title: string; body?: string; run: () => void }>(null);
  const [, force] = useState(0);

  const ref = useRef({ project: null as Project | null, rev: 0, dirty: false, saving: null as Promise<void> | null, past: [] as Project[], future: [] as Project[], key: '', at: 0 });

  // ---------- Load ----------
  useEffect(() => {
    let live = true;
    api.get(id).then(
      (r) => {
        if (!live) return;
        ref.current = { ...ref.current, project: r.project, rev: r.rev, dirty: false, past: [], future: [] };
        setProject(r.project);
        setSel(firstSel(r.project));
      },
      (e) => {
        toast(errText(e), 'error');
        onBack();
      },
    );
    return () => {
      live = false;
    };
  }, [id, onBack]);

  // ---------- Save ----------
  const save = useCallback(async () => {
    const st = ref.current;
    if (!st.project || !st.dirty) return;
    if (st.saving) {
      await st.saving;
      return save();
    }
    const snapshot = st.project;
    st.dirty = false;
    setStatus('saving');
    st.saving = (async () => {
      try {
        const r = await api.put(id, snapshot, st.rev);
        st.rev = r.rev;
        if (!st.dirty) setStatus('saved');
      } catch (e) {
        if (e instanceof ApiError && e.status === 409) {
          const r = await api.get(id);
          st.project = r.project;
          st.rev = r.rev;
          st.dirty = false;
          setProject(r.project);
          setStatus('saved');
          toast(t('conflict'));
        } else {
          st.dirty = true;
          setStatus('error');
          toast(errText(e), 'error');
        }
      } finally {
        st.saving = null;
      }
    })();
    await st.saving;
  }, [id]);

  const flush = useCallback(async () => {
    await save();
    if (ref.current.saving) await ref.current.saving;
  }, [save]);

  useEffect(() => {
    if (!project || !ref.current.dirty) return;
    const h = setTimeout(save, 350);
    return () => clearTimeout(h);
  }, [project, save]);

  // Pick up changes from the AI assistant (MCP writes the same file)
  useEffect(() => {
    const h = setInterval(async () => {
      const st = ref.current;
      if (!st.project || st.dirty || st.saving || document.hidden) return;
      try {
        const { rev } = await api.rev(id);
        if (rev !== st.rev && !st.dirty && !st.saving) {
          const r = await api.get(id);
          if (st.dirty || st.saving) return;
          st.past = [...st.past, st.project].slice(-100);
          st.future = [];
          st.project = r.project;
          st.rev = r.rev;
          setProject(r.project);
          setSel((s) => {
            const exists = s && (s.kind === 'sheet' ? r.project.sheets : r.project.figures).some((x) => x.id === s.id);
            if (exists) return s;
            // Show what the assistant just made
            const lastFig = r.project.figures[r.project.figures.length - 1];
            return lastFig ? { kind: 'figure', id: lastFig.id } : firstSel(r.project);
          });
          toast(t('changedElsewhere'));
        }
      } catch {
        /* service restarting; try again next time */
      }
    }, 1500);
    return () => clearInterval(h);
  }, [id]);

  useEffect(() => {
    const before = (e: BeforeUnloadEvent) => {
      if (ref.current.dirty) {
        save();
        e.preventDefault();
      }
    };
    window.addEventListener('beforeunload', before);
    return () => window.removeEventListener('beforeunload', before);
  }, [save]);

  // ---------- Edit with undo ----------
  const update = useCallback((fn: (p: Project) => Project, key = '') => {
    const st = ref.current;
    if (!st.project) return;
    let next: Project;
    try {
      next = fn(st.project);
    } catch (e) {
      toast(errText(e), 'error');
      return;
    }
    if (next === st.project) return;
    const now = Date.now();
    if (!(key && key === st.key && now - st.at < 1200)) st.past = [...st.past, st.project].slice(-100);
    st.key = key;
    st.at = now;
    st.future = [];
    st.project = next;
    st.dirty = true;
    setProject(next);
  }, []);

  const undo = useCallback(() => {
    const st = ref.current;
    const prev = st.past.pop();
    if (!prev || !st.project) return;
    st.future.push(st.project);
    st.project = prev;
    st.dirty = true;
    st.key = '';
    setProject(prev);
    force((x) => x + 1);
  }, []);
  const redo = useCallback(() => {
    const st = ref.current;
    const next = st.future.pop();
    if (!next || !st.project) return;
    st.past.push(st.project);
    st.project = next;
    st.dirty = true;
    st.key = '';
    setProject(next);
    force((x) => x + 1);
  }, []);

  const figure = project && sel?.kind === 'figure' ? (project.figures.find((f) => f.id === sel.id) ?? null) : null;
  const sheet = project && sel?.kind === 'sheet' ? (project.sheets.find((s) => s.id === sel.id) ?? null) : null;
  const scene = useScene(project ?? { format: 'plotsmith', version: 1, name: '', sheets: [], figures: [] }, figure);

  // Keep the selection valid after undo or outside changes
  useEffect(() => {
    if (!project) return;
    if (sel && !(sel.kind === 'sheet' ? project.sheets : project.figures).some((x) => x.id === sel.id)) setSel(firstSel(project));
    if (!sel && (project.sheets.length || project.figures.length)) setSel(firstSel(project));
  }, [project, sel]);

  // ---------- Actions ----------
  const updateFigure = (fn: (f: Figure) => Figure, key?: string) =>
    figure && update((p) => ({ ...p, figures: p.figures.map((f) => (f.id === figure.id ? fn(f) : f)) }), key);
  const updateSheet = (sid: string, fn: (s: Sheet) => Sheet, key?: string) => update((p) => ({ ...p, sheets: p.sheets.map((s) => (s.id === sid ? fn(s) : s)) }), key);

  const importTable = (name: string, table: Parameters<typeof sheetFromTable>[1]) => {
    if (!project) return;
    const s = sheetFromTable(uniqueName(project.sheets.map((x) => x.name), name), table);
    update((p) => ({ ...p, sheets: [...p.sheets, s] }));
    setSel({ kind: 'sheet', id: s.id });
  };

  const newSheet = () => {
    if (!project) return;
    const s: Sheet = { id: newId('sheet'), name: uniqueName(project.sheets.map((x) => x.name), lang === 'zh' ? '数据' : 'Data'), columns: ['A', 'B'].map((n) => ({ id: newId('col'), name: n, unit: '', values: [] })) };
    update((p) => ({ ...p, sheets: [...p.sheets, s] }));
    setSel({ kind: 'sheet', id: s.id });
  };

  const plot = (kind: SeriesKind | 'heatmap' | 'corrmap', from?: Sheet) => {
    if (!project) return;
    const s = from ?? sheet ?? project.sheets.find((x) => x.id === (figure?.heatmap?.sheetId ?? figure?.series[0]?.sheetId)) ?? project.sheets[0];
    if (!s) {
      setDialog({ kind: 'import' });
      return;
    }
    try {
      const heat = kind === 'heatmap' || kind === 'corrmap';
      let f = heat ? quickHeatmap(project, s, kind === 'heatmap' ? 'values' : 'correlation', cols[s.id] ?? []) : quickFigure(project, s, kind, cols[s.id] ?? []);
      // New figures take the look of the figure you were working on
      const single = project.figures.filter((x) => !x.panels);
      const styleFrom = figure && !figure.panels ? figure : single[single.length - 1];
      if (styleFrom) f = withStyle(f, styleFrom, heat ? ['fonts', 'lines'] : undefined);
      update((p) => ({ ...p, figures: [...p.figures, f] }));
      setSel({ kind: 'figure', id: f.id });
    } catch (e) {
      toast(errText(e), 'error');
    }
  };

  const applyStyleToAll = (f: Figure) => {
    update((p) => ({ ...p, figures: p.figures.map((x) => (x.id === f.id ? x : withStyle(x, f))) }));
    toast(t('styleApplied', { n: project!.figures.length - 1 }));
  };

  const duplicateFigure = (f: Figure) => {
    const copy: Figure = { ...structuredClone(f), id: newId('fig'), name: uniqueName(project!.figures.map((x) => x.name), f.name), series: f.series.map((s) => ({ ...s, id: newId('ser') })) };
    update((p) => ({ ...p, figures: [...p.figures, copy] }));
    setSel({ kind: 'figure', id: copy.id });
  };

  /** A page with the figures there are, to be rearranged in the panel on the right */
  const newPage = () => {
    const l = project!.figures.filter((f) => !f.panels).slice(0, 24);
    const f = figureSchema.parse({ id: newId('fig'), name: uniqueName(project!.figures.map((x) => x.name), t('page')), panels: { figures: l.map((x) => x.id), columns: l.length > 4 ? 3 : 2 } });
    update((p) => ({ ...p, figures: [...p.figures, f] }));
    setSel({ kind: 'figure', id: f.id });
  };

  const pick = (r: Region | null) => {
    if (!r) return;
    if (r.kind === 'panel' && r.id) return setSel({ kind: 'figure', id: r.id });
    const target = r.kind === 'x' ? 'sec-x' : r.kind === 'y' ? 'sec-y' : r.kind === 'series' ? (r.id ? `card-${r.id}` : 'sec-series') : r.kind === 'legend' || r.kind === 'title' ? 'sec-layout' : null;
    const el = target ? document.getElementById(target) : null;
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      el.classList.remove('flash');
      void el.offsetWidth;
      el.classList.add('flash');
    }
  };

  // ---------- Keyboard and menu commands ----------
  const commands = useRef<Record<string, () => void>>({});
  commands.current = {
    undo,
    redo,
    import: () => setDialog({ kind: 'import' }),
    newSheet,
    exportFigure: () => figure && setDialog({ kind: 'export' }),
    saveProject: async () => {
      await flush();
      api.saveProjectFile(id).then(savedToast, (e) => toast(errText(e), 'error'));
    },
    home: onBack,
    connectAI: () => setDialog({ kind: 'ai' }),
    ...Object.fromEntries(SERIES_KINDS.map((k) => [`plot_${k}`, () => plot(k)])),
  };
  useEffect(() => {
    (window as any).__plotsmithEditor = (cmd: string) => commands.current[cmd]?.();
    const key = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (!mod) return;
      const target = e.target as HTMLElement;
      // The idle grid input is not "typing": undo there means undo the last change
      const idleGrid = target?.classList?.contains('grid-input') && !target.classList.contains('active');
      const typing = target && !idleGrid && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT');
      const k = e.key.toLowerCase();
      if (k === 'z' && !typing) {
        e.preventDefault();
        (e.shiftKey ? redo : undo)();
      } else if (k === 'y' && !typing) {
        e.preventDefault();
        redo();
      } else if (k === 'e') {
        e.preventDefault();
        commands.current.exportFigure();
      } else if (k === 'i') {
        e.preventDefault();
        commands.current.import();
      } else if (k === 's') {
        e.preventDefault();
        flush();
      }
    };
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('keydown', key);
      (window as any).__plotsmithEditor = null;
    };
  }, [undo, redo, flush]);

  // Paste a table anywhere (outside inputs and the grid) to import it
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement;
      if (target.closest('input, textarea, .grid, .modal')) return;
      // With a sheet open, the grid takes the paste at its selection
      if (document.querySelector('.grid')) return;
      const text = e.clipboardData?.getData('text/plain') ?? '';
      if (text.includes('\n') && (text.includes('\t') || text.includes(','))) {
        e.preventDefault();
        setDialog({ kind: 'import', text });
      }
    };
    document.addEventListener('paste', onPaste);
    return () => document.removeEventListener('paste', onPaste);
  }, []);

  const sortedSheets = project?.sheets ?? [];
  const canUndo = ref.current.past.length > 0;
  const canRedo = ref.current.future.length > 0;
  const kindItems = useMemo(() => [...SERIES_KINDS, 'heatmap' as const, 'corrmap' as const].map((k) => ({ label: t(k), run: () => plot(k) })), [lang, project, sheet, figure, cols]);

  if (!project)
    return (
      <div className="loading">
        <span className="spinner" />
        {t('loadingProject')}
      </div>
    );

  return (
    <div className="editor">
      <header className="toolbar">
        <button type="button" className="icon-btn" onClick={onBack} title={t('back')} aria-label={t('back')}>
          <ChevronLeft size={18} />
        </button>
        <TextInput className="project-name" value={project.name} onChange={(v) => v.trim() && update((p) => ({ ...p, name: v.trim() }))} />
        <span className="tb-sep" />
        <button type="button" className="icon-btn" disabled={!canUndo} onClick={undo} title={`${t('undo')} (⌘Z)`} aria-label={t('undo')}>
          <Undo2 size={16} />
        </button>
        <button type="button" className="icon-btn" disabled={!canRedo} onClick={redo} title={`${t('redo')} (⇧⌘Z)`} aria-label={t('redo')}>
          <Redo2 size={16} />
        </button>
        <span className="tb-sep" />
        <button type="button" className="tb-btn" onClick={() => setDialog({ kind: 'import' })}>
          <FileUp size={15} />
          {t('importData')}
        </button>
        <Menu
          trigger={(open) => (
            <button type="button" className="tb-btn" onClick={open} disabled={!project.sheets.length}>
              <ChartScatter size={15} />
              {t('newFigure')}
            </button>
          )}
          items={kindItems}
        />
        <button type="button" className="tb-btn" disabled={!figure || (figure.panels ? !members(project, figure).length : !figure.heatmap && figure.series.length === 0)} onClick={() => setDialog({ kind: 'export' })}>
          <Download size={15} />
          {t('export')}
        </button>
        <span className="spacer" />
        <span className={`save-status ${status}`}>{status === 'saving' ? t('saving') : status === 'error' ? t('saveFailed') : t('saved')}</span>
        {ONLINE ? <DesktopLink app="plotsmith" className="tb-btn" size={15} /> : (<button type="button" className="tb-btn" onClick={() => setDialog({ kind: 'ai' })}>
          <Plug size={15} />
          {t('connectAI')}
        </button>)}
        <button type="button" className="tb-btn lang" onClick={() => setLang(getLang() === 'zh' ? 'en' : 'zh')} title={t('language')}>
          {lang === 'zh' ? 'EN' : '中文'}
        </button>
      </header>

      <div className="workspace">
        <nav className="sidebar">
          <div className="side-head">
            <span>{t('data')}</span>
            <Menu
              trigger={(open) => (
                <button type="button" className="icon-btn" onClick={open} aria-label={t('importData')}>
                  <Plus size={14} />
                </button>
              )}
              items={[
                { label: t('importData'), run: () => setDialog({ kind: 'import' }) },
                { label: t('newSheet'), run: newSheet },
              ]}
            />
          </div>
          {sortedSheets.map((s) => (
            <SideItem
              key={s.id}
              icon={<Table2 size={14} />}
              name={s.name}
              active={sel?.kind === 'sheet' && sel.id === s.id}
              onClick={() => setSel({ kind: 'sheet', id: s.id })}
              onRename={(v) => updateSheet(s.id, (x) => ({ ...x, name: v }))}
              actions={[
                { label: t('exportCsv'), run: async () => (await flush(), api.exportSheet(id, s.id).then(savedToast, (e) => toast(errText(e), 'error'))) },
                {
                  label: t('delete'),
                  danger: true,
                  run: () => {
                    const affected = project.figures.filter((f) => f.heatmap?.sheetId === s.id || f.series.some((x) => x.sheetId === s.id)).map((f) => `“${f.name}”`);
                    setDialog({ kind: 'confirm', title: t('deleteSheetQ', { name: s.name }), body: affected.length ? t('deleteSheetBody', { names: affected.join(', ') }) : undefined, run: () => update((p) => removeSheet(p, s.id)) });
                  },
                },
              ]}
            />
          ))}
          <div className="side-head">
            <span>{t('figures')}</span>
            <Menu
              trigger={(open) => (
                <button type="button" className="icon-btn" onClick={open} disabled={!project.sheets.length} aria-label={t('newFigure')}>
                  <Plus size={14} />
                </button>
              )}
              items={[...kindItems, ...(project.figures.some((f) => !f.panels) ? [{ label: t('newPage'), icon: <LayoutGrid size={14} />, run: newPage }] : [])]}
            />
          </div>
          {project.figures.map((f) => (
            <SideItem
              key={f.id}
              icon={f.panels ? <LayoutGrid size={14} /> : f.heatmap ? <Grid3x3 size={14} /> : <ChartScatter size={14} />}
              name={f.name}
              active={sel?.kind === 'figure' && sel.id === f.id}
              onClick={() => setSel({ kind: 'figure', id: f.id })}
              onRename={(v) => update((p) => ({ ...p, figures: p.figures.map((x) => (x.id === f.id ? { ...x, name: v } : x)) }))}
              actions={[
                { label: t('duplicate'), run: () => duplicateFigure(f) },
                ...(f.panels ? [] : [{ label: t('applyStyleAll'), run: () => applyStyleToAll(f) }]),
                { label: t('delete'), danger: true, run: () => setDialog({ kind: 'confirm', title: t('deleteFigureQ', { name: f.name }), run: () => update((p) => ({ ...p, figures: p.figures.filter((x) => x.id !== f.id) })) }) },
              ]}
            />
          ))}
        </nav>

        <main className="main">
          {sheet ? (
            <Grid
              sheet={sheet}
              onChange={(s) => updateSheet(sheet.id, () => s)}
              selectedCols={cols[sheet.id] ?? []}
              onSelectCols={(ids) => setCols((c) => ({ ...c, [sheet.id]: ids }))}
            />
          ) : figure && scene ? (
            <FigureView figure={figure} scene={scene} onPick={pick} />
          ) : (
            <div className="empty">
              <p>{t('emptyProject')}</p>
              <button type="button" className="btn primary" onClick={() => setDialog({ kind: 'import' })}>
                <FileUp size={14} />
                {t('importData')}
              </button>
            </div>
          )}
        </main>

        {(figure || sheet) && (
        <aside className="panel">
          {figure ? (
            <Inspector project={project} figure={figure} scene={scene} update={(fn, key) => updateFigure(fn, key)} />
          ) : sheet ? (
            <SheetPanel
              project={project}
              sheet={sheet}
              selected={cols[sheet.id] ?? []}
              onRename={(v) => updateSheet(sheet.id, (s) => ({ ...s, name: v }))}
              onColumn={(cid, patch) => updateSheet(sheet.id, (s) => ({ ...s, columns: s.columns.map((c) => (c.id === cid ? { ...c, ...patch } : c)) }))}
              onDeleteColumn={(cid) => {
                const del = () => {
                  update((p) => removeColumn(p, sheet.id, cid));
                  setCols((c) => ({ ...c, [sheet.id]: (c[sheet.id] ?? []).filter((x) => x !== cid) }));
                };
                const mine = project.figures.flatMap((f) => f.series.filter((x) => x.sheetId === sheet.id));
                const removed = mine.filter((x) => x.y === cid).length;
                const unlinked = mine.filter((x) => x.y !== cid && [x.x, x.yErr, x.xErr].includes(cid)).length;
                const name = sheet.columns.find((c) => c.id === cid)?.name ?? '';
                const body = [removed ? t('deleteColumnRemoves', { n: removed }) : '', unlinked ? t('deleteColumnUnlinks', { n: unlinked }) : ''].filter(Boolean).join(' ');
                if (removed || unlinked) setDialog({ kind: 'confirm', title: t('deleteColumnQ', { name }), body, run: del });
                else del();
              }}
              onPlot={(k) => plot(k, sheet)}
            />
          ) : null}
        </aside>
        )}
      </div>

      {dialog?.kind === 'import' && <ImportDialog initialText={dialog.text} onClose={() => setDialog(null)} onImport={importTable} />}
      {dialog?.kind === 'export' && figure && <ExportDialog projectId={id} figure={figure} size={figureSize(project, figure)} figures={project.figures} flush={flush} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'ai' && <AIDialog onClose={() => setDialog(null)} />}
      {dialog?.kind === 'confirm' && <Confirm title={dialog.title} body={dialog.body} danger onConfirm={dialog.run} onClose={() => setDialog(null)} />}
    </div>
  );
}

function SideItem({
  icon,
  name,
  active,
  onClick,
  onRename,
  actions,
}: {
  icon: React.ReactNode;
  name: string;
  active: boolean;
  onClick: () => void;
  onRename: (v: string) => void;
  actions: { label: string; run: () => void; danger?: boolean }[];
}) {
  const [editing, setEditing] = useState(false);
  return (
    <div
      className={`side-item${active ? ' active' : ''}`}
      role="button"
      tabIndex={0}
      aria-current={active || undefined}
      onClick={onClick}
      onDoubleClick={() => setEditing(true)}
      onKeyDown={(e) => {
        if (editing || e.target !== e.currentTarget) return;
        if (e.key === 'Enter' || e.key === ' ') (e.preventDefault(), onClick());
        if (e.key === 'F2') (e.preventDefault(), setEditing(true));
      }}
    >
      {icon}
      {editing ? (
        <input
          className="side-rename"
          autoFocus
          onFocus={(e) => e.target.select()}
          defaultValue={name}
          onClick={(e) => e.stopPropagation()}
          onBlur={(e) => {
            const v = e.target.value.trim();
            if (v && v !== name) onRename(v);
            setEditing(false);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
            if (e.key === 'Escape') setEditing(false);
          }}
        />
      ) : (
        <span className="side-name" title={name}>
          {name}
        </span>
      )}
      <span className="side-actions" onClick={(e) => e.stopPropagation()}>
        <Menu
          trigger={(open) => (
            <button type="button" className="icon-btn" onClick={open} aria-label={t('more')}>
              <MoreHorizontal size={14} />
            </button>
          )}
          items={[{ label: t('rename'), run: () => setEditing(true) }, ...actions]}
        />
      </span>
    </div>
  );
}
