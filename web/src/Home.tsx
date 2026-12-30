// Start page: project list.
import { UpdateNote } from './UpdateNote.tsx';
import { useEffect, useRef, useState } from 'react';
import { FileUp, FolderOpen, Plus, MoreHorizontal, BookOpen, Plug } from 'lucide-react';
import { api, type ProjectInfo } from './api.ts';
import { errText, getLang, setLang, t, useLang } from './i18n.ts';
import { Confirm, Menu, toast } from './ui.tsx';
import { AIDialog, readTextFile } from './dialogs.tsx';
import { parseTable, sheetFromTable } from '../../core/table.ts';
import { emptyProject, type Sheet } from '../../core/model.ts';
import exampleEn from './images/example-en.png';
import exampleZh from './images/example-zh.png';
import { DesktopLink, ONLINE } from './online.tsx';

export function Home({ onOpen }: { onOpen: (id: string) => void }) {
  const lang = useLang();
  const [list, setList] = useState<ProjectInfo[] | null>(null);
  const [confirm, setConfirm] = useState<ProjectInfo | null>(null);
  const [ai, setAi] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const load = () => api.list().then(setList, (e) => toast(errText(e), 'error'));
  useEffect(() => {
    const ai = () => setAi(true);
    window.addEventListener('plotsmith:ai', ai);
    return () => window.removeEventListener('plotsmith:ai', ai);
  }, []);
  useEffect(() => {
    load();
  }, []);

  const create = async (example: boolean) => {
    try {
      const r = await api.create({ example, lang: getLang(), name: example ? undefined : t('untitled') });
      onOpen(r.id);
    } catch (e) {
      toast(errText(e), 'error');
    }
  };

  const openFile = async (f: File) => {
    try {
      const name = f.name.replace(/\.[^.]+$/, '');
      const make = async (sheets: Sheet[]) => {
        const p = emptyProject(name);
        p.sheets.push(...sheets);
        const r = await api.create({ lang: getLang(), name });
        const got = await api.get(r.id);
        await api.put(r.id, p, got.rev);
        onOpen(r.id);
      };
      if (/\.(xlsx|xlsm|xls)$/i.test(f.name)) {
        // Every worksheet with a table becomes a sheet
        const all = await api.workbook(f);
        return void (await make(all.map((s) => sheetFromTable(all.length > 1 ? s.name : name, parseTable(s.text, { delimiter: '\t' })))));
      }
      if (/\.numbers$/i.test(f.name)) throw new Error(t('xlsxNotSupported'));
      const text = await readTextFile(f);
      if (/\.plotsmith$/i.test(f.name) || text.trimStart().startsWith('{')) {
        const r = await api.importProject(text);
        onOpen(r.id);
        return;
      }
      // A data file: new project with one sheet
      await make([sheetFromTable(name, parseTable(text))]);
    } catch (e) {
      toast(errText(e), 'error');
    }
  };

  const fmt = (ms: number) => new Date(ms).toLocaleString(lang === 'zh' ? 'zh-CN' : 'en', { dateStyle: 'medium', timeStyle: 'short' });

  return (
    <div
      className="home"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        const f = e.dataTransfer.files[0];
        if (f) void openFile(f);
      }}
    >
      <header className="home-bar">
        <span className="brand">
          <Logo /> Plotsmith
        </span>
        <span className="spacer" />
        {ONLINE ? <DesktopLink app="plotsmith" className="tb-btn" size={15} /> : (<button type="button" className="tb-btn" onClick={() => setAi(true)}>
          <Plug size={15} />
          {t('connectAI')}
        </button>)}
        {!ONLINE && (<button type="button" className="tb-btn" onClick={() => api.openDataFolder().catch((e) => toast(errText(e), 'error'))}>
          <FolderOpen size={15} />
          {t('dataFolder')}
        </button>)}
        <button type="button" className="tb-btn lang" onClick={() => setLang(getLang() === 'zh' ? 'en' : 'zh')}>
          {lang === 'zh' ? 'EN' : '中文'}
        </button>
      </header>
      <main className="home-main">
        <div className="home-actions">
          <h1>{t('projects')}</h1>
          <span className="spacer" />
          <button type="button" className="btn" onClick={() => file.current?.click()}>
            <FileUp size={14} />
            {t('openFile')}
          </button>
          <input ref={file} type="file" hidden accept=".plotsmith,.json,.xlsx,.xlsm,.csv,.tsv,.txt,.dat" onChange={(e) => (e.target.files?.[0] && openFile(e.target.files[0]), (e.target.value = ''))} />
          <button type="button" className="btn" onClick={() => create(true)}>
            <BookOpen size={14} />
            {t('openExample')}
          </button>
          <button type="button" className="btn primary" onClick={() => create(false)}>
            <Plus size={14} />
            {t('newProject')}
          </button>
        </div>
        {list && list.length === 0 && (
          <div className="home-empty">
            <p>{t('emptyHome')}</p>
            <figure className="home-example">
              <button type="button" onClick={() => void create(true)}>
                <img src={getLang() === 'zh' ? exampleZh : exampleEn} width={1161} height={888} alt="" />
                <span>{getLang() === 'zh' ? '示例：带误差棒和线性拟合的标准曲线。点图片打开。' : 'Example: a calibration curve with error bars and a linear fit. Click to open it.'}</span>
              </button>
            </figure>
          </div>
        )}
        {list && list.length > 0 && (
          <table className="projects">
            <thead>
              <tr>
                <th>{t('name')}</th>
                <th className="num-col">{t('sheets')}</th>
                <th className="num-col">{t('figures')}</th>
                <th>{t('modified')}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {list.map((p) => (
                <tr key={p.id} onClick={() => onOpen(p.id)} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && e.target === e.currentTarget && onOpen(p.id)}>
                  <td className="pname">{p.name}</td>
                  <td className="num-col">{p.sheets}</td>
                  <td className="num-col">{p.figures}</td>
                  <td className="muted">{fmt(p.modified)}</td>
                  <td className="row-actions" onClick={(e) => e.stopPropagation()}>
                    <Menu
                      trigger={(open) => (
                        <button type="button" className="icon-btn" onClick={open} aria-label={t('more')}>
                          <MoreHorizontal size={15} />
                        </button>
                      )}
                      items={[
                        { label: t('open'), run: () => onOpen(p.id) },
                        { label: t('duplicate'), run: () => api.duplicate(p.id, getLang()).then(load, (e) => toast(errText(e), 'error')) },
                        { label: t('delete'), danger: true, run: () => setConfirm(p) },
                      ]}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </main>
      <footer className="home-foot muted small">
        <UpdateNote app="Plotsmith" /> · GPL-3.0 ·{' '}
        <a href="https://github.com/will21133/plotsmith" target="_blank" rel="noreferrer">
          GitHub
        </a>
      </footer>
      {confirm && (
        <Confirm
          title={t('deleteProjectQ', { name: confirm.name })}
          body={t('deleteProjectBody')}
          danger
          onConfirm={() => api.remove(confirm.id).then(load, (e) => toast(errText(e), 'error'))}
          onClose={() => setConfirm(null)}
        />
      )}
      {ai && <AIDialog onClose={() => setAi(false)} />}
    </div>
  );
}

export function Logo({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden>
      <rect x="1" y="1" width="22" height="22" rx="5" fill="#1F3A5F" />
      <path d="M5.5 5.5v13h13" stroke="#fff" strokeWidth="1.6" fill="none" strokeLinecap="round" />
      <path d="M7.5 16c3-0.5 4.5-6 10-9" stroke="#7FB3E6" strokeWidth="1.6" fill="none" strokeLinecap="round" />
      <circle cx="9.5" cy="14.2" r="1.2" fill="#fff" />
      <circle cx="13" cy="10.6" r="1.2" fill="#fff" />
      <circle cx="16.4" cy="8" r="1.2" fill="#fff" />
    </svg>
  );
}
