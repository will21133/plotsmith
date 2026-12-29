// Import, export and "connect AI" dialogs.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Copy, FileUp } from 'lucide-react';
import type { Figure } from '../../core/model.ts';
import { readable } from '../../core/numbers.ts';
import { parseTable, type ParsedTable } from '../../core/table.ts';
import { decodeText } from '../../core/numbers.ts';
import { api, type Info, type Saved } from './api.ts';
import { errText, getLang, t } from './i18n.ts';
import { Check, Modal, Row, Segmented, TextInput, toast } from './ui.tsx';

/** Read a text file, whatever encoding Excel or an instrument gave it. */
export async function readTextFile(file: File): Promise<string> {
  return decodeText(new Uint8Array(await file.arrayBuffer()));
}

/** Longer texts are not put into the text box: the browser would need many seconds to lay them out */
const BOX_LIMIT = 200_000;

export function ImportDialog({ onClose, onImport, initialText, initialName }: { onClose: () => void; onImport: (name: string, t: ParsedTable) => void; initialText?: string; initialName?: string }) {
  const [text, setText] = useState(initialText ?? '');
  const [name, setName] = useState(initialName ?? '');
  const [header, setHeader] = useState<boolean | null>(null);
  const [error, setError] = useState('');
  const [book, setBook] = useState<{ name: string; text: string }[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);
  const parsed = useMemo(() => {
    if (!text.trim()) return null;
    try {
      setError('');
      return parseTable(text, { ...(header === null ? {} : { header }), ...(book.length ? { delimiter: '\t' } : {}) });
    } catch (e) {
      setError(errText(e));
      return null;
    }
  }, [text, header, book]);
  const long = text.length > BOX_LIMIT;
  const shown = useMemo(() => (book.length ? readable(text) : text), [text, book]);
  const pick = async (f: File) => {
    if (/\.numbers$/i.test(f.name)) {
      setError(t('xlsxNotSupported'));
      return;
    }
    if (f.size > 50 * 1024 * 1024) {
      setError(getLang() === 'zh' ? '文件超过 50 MB。' : 'The file is larger than 50 MB.');
      return;
    }
    const base = f.name.replace(/\.[^.]+$/, '');
    if (/\.(xlsx|xlsm|xls)$/i.test(f.name)) {
      try {
        const all = await api.workbook(f);
        setBook(all);
        setText(all[0].text);
        setName(all.length > 1 ? all[0].name : base);
        setError('');
      } catch (e) {
        setError(errText(e));
      }
      return;
    }
    setBook([]);
    setText(await readTextFile(f));
    setName(base);
  };
  return (
    <Modal
      title={t('importTitle')}
      onClose={onClose}
      width={720}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            {t('cancel')}
          </button>
          <button type="button" className="btn primary" disabled={!parsed} onClick={() => parsed && (onImport(name.trim() || (getLang() === 'zh' ? '数据' : 'Data'), parsed), onClose())}>
            {t('import')}
          </button>
        </>
      }
    >
      <div className="import-top">
        <button type="button" className="btn" onClick={() => fileRef.current?.click()}>
          <FileUp size={14} />
          {t('chooseFile')}
        </button>
        <input ref={fileRef} type="file" hidden accept=".xlsx,.xlsm,.xls,.csv,.tsv,.txt,.dat,.tab" onChange={(e) => e.target.files?.[0] && pick(e.target.files[0])} />
        <span className="muted small">{t('importHint')}</span>
      </div>
      {book.length > 1 && (
        <Row label={t('worksheet')}>
          <select
            className="select"
            value={book.find((x) => x.text === text)?.name}
            onChange={(e) => {
              const s = book.find((x) => x.name === e.target.value);
              if (s) setText(s.text), setName(s.name), setHeader(null);
            }}
          >
            {book.map((s) => (
              <option key={s.name}>{s.name}</option>
            ))}
          </select>
        </Row>
      )}
      <textarea
        className="paste"
        placeholder={t('pasteHere')}
        value={long ? `${shown.slice(0, 2000)}\n…` : shown}
        readOnly={long}
        spellCheck={false}
        onChange={(e) => (setBook([]), setText(e.target.value))}
        onPaste={(e) => {
          const s = e.clipboardData.getData('text/plain');
          if (!long && s.length + text.length <= BOX_LIMIT) return;
          e.preventDefault();
          setBook([]);
          setText(s);
        }}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          const f = e.dataTransfer.files?.[0];
          if (f) pick(f);
        }}
      />
      {long && (
        <p className="muted small">
          {t('longText')}{' '}
          <button type="button" className="btn" onClick={() => setText('')}>
            {t('clearText')}
          </button>
        </p>
      )}
      {error && <p className="error">{error}</p>}
      {parsed && (
        <>
          <div className="import-opts">
            <Row label={t('name')}>
              <TextInput value={name} placeholder={getLang() === 'zh' ? '数据' : 'Data'} onChange={setName} />
            </Row>
            <Check label={t('firstRowHeader')} checked={parsed.hasHeader} onChange={(v) => setHeader(v)} />
            <span className="muted small">
              {t('rowsCount', { n: parsed.rows })} · {parsed.columns.length} {t('columns')}
            </span>
          </div>
          {parsed.notes.length > 0 && <p className="muted small import-notes">{parsed.notes.map((n) => n[getLang()]).join(' ')}</p>}
          <div className="preview-table">
            <table>
              <thead>
                <tr>
                  {parsed.columns.map((c, i) => (
                    <th key={i}>
                      {c.name}
                      {c.unit && <span className="muted"> ({c.unit})</span>}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {Array.from({ length: Math.min(8, parsed.rows) }, (_, r) => (
                  <tr key={r}>
                    {parsed.columns.map((c, i) => (
                      <td key={i} className={typeof c.values[r] === 'number' ? 'n' : ''}>
                        {c.values[r] === null ? '' : String(c.values[r])}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </Modal>
  );
}

export function savedToast(s: Saved) {
  // File name only: the full path is one click away
  toast(t('savedTo', { path: s.name }), 'info', { label: t('showInFolder'), run: () => api.reveal(s.path).catch(() => {}) });
}

export function ExportDialog({ projectId, figure, size, figures, flush, onClose }: { projectId: string; figure: Figure; size: [number, number]; figures: Figure[]; flush: () => Promise<void>; onClose: () => void }) {
  const [scope, setScope] = useState<'one' | 'all'>('one');
  const [format, setFormat] = useState<'pdf' | 'svg' | 'png'>(() => (localStorage.getItem('plotsmith.format') as any) || 'pdf');
  const [dpi, setDpi] = useState<number>(() => Number(localStorage.getItem('plotsmith.dpi')) || 600);
  const [name, setName] = useState(figure.name);
  const [busy, setBusy] = useState(false);
  const px = (mm: number) => Math.round((mm / 25.4) * dpi);
  const run = async () => {
    setBusy(true);
    try {
      localStorage.setItem('plotsmith.format', format);
      localStorage.setItem('plotsmith.dpi', String(dpi));
      await flush();
      if (scope === 'all') {
        let last: Saved | null = null;
        for (const f of figures) last = await api.exportFigure(projectId, { figureId: f.id, format, dpi, fileName: f.name, lang: getLang() });
        if (last) toast(t('exportedAll', { n: figures.length }), 'info', { label: t('showInFolder'), run: () => api.reveal(last!.path).catch(() => {}) });
      } else {
        const r = await api.exportFigure(projectId, { figureId: figure.id, format, dpi, fileName: name.trim() || figure.name, lang: getLang() });
        savedToast(r);
      }
      onClose();
    } catch (e) {
      toast(errText(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title={t('exportTitle')}
      onClose={onClose}
      width={440}
      bodyClass="fixed"
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            {t('cancel')}
          </button>
          <button type="button" className="btn primary" disabled={busy} onClick={run}>
            {t('export')}
          </button>
        </>
      }
    >
      {figures.length > 1 && (
        <Row label={t('figures')}>
          <Segmented value={scope} options={[{ value: 'one', label: t('thisFigure') }, { value: 'all', label: t('allFigures', { n: figures.length }) }]} onChange={setScope} />
        </Row>
      )}
      <Row label={t('format')}>
        <Segmented value={format} options={[{ value: 'pdf', label: 'PDF' }, { value: 'svg', label: 'SVG' }, { value: 'png', label: 'PNG' }]} onChange={setFormat} />
      </Row>
      <p className="muted small indent">{format === 'pdf' ? t('pdfNote') : format === 'svg' ? t('svgNote') : t('pngNote')}</p>
      {format === 'png' && (
        <>
          <Row label={t('resolution')}>
            <Segmented value={String(dpi)} options={['300', '600', '1200'].map((v) => ({ value: v, label: `${v} dpi` }))} onChange={(v) => setDpi(Number(v))} />
          </Row>
          <p className="muted small indent">
            {px(size[0])} × {px(size[1])} px
          </p>
        </>
      )}
      {scope === 'one' ? (
        <Row label={t('fileName')}>
          <TextInput value={name} onChange={setName} />
        </Row>
      ) : (
        <p className="muted small indent">{t('allFiguresNote')}</p>
      )}
    </Modal>
  );
}

function CopyBlock({ text }: { text: string }) {
  return (
    <div className="code">
      <pre>{text}</pre>
      <button type="button" className="icon-btn" title={t('copy')} aria-label={t('copy')} onClick={() => navigator.clipboard?.writeText(text).then(() => toast(t('copied')), () => {})}>
        <Copy size={13} />
      </button>
    </div>
  );
}

export function AIDialog({ onClose }: { onClose: () => void }) {
  const [info, setInfo] = useState<Info | null>(null);
  useEffect(() => {
    api.info().then(setInfo, (e) => toast(errText(e), 'error'));
  }, []);
  const json = info ? JSON.stringify({ mcpServers: { plotsmith: { command: info.mcp.command, args: info.mcp.args, env: info.mcp.env } } }, null, 2) : '';
  const q = (s: string) => (/[\s"'\\]/.test(s) ? `"${s.replace(/(["\\])/g, '\\$1')}"` : s);
  const cli = info ? `claude mcp add plotsmith ${Object.entries(info.mcp.env).map(([k, v]) => `-e ${k}=${q(v)}`).join(' ')} -- ${[info.mcp.command, ...info.mcp.args].map(q).join(' ')}` : '';
  return (
    <Modal title={t('aiTitle')} onClose={onClose} width={640}>
      <p>{t('aiIntro')}</p>
      {info && (
        <>
          <h3>{t('claudeDesktop')}</h3>
          <p className="muted small">{t('claudeDesktopHint')}</p>
          <CopyBlock text={json} />
          <p className="muted small">{t('aiMerge')}</p>
          <h3>{t('claudeCode')}</h3>
          <CopyBlock text={cli} />
          <h3>{t('tryAsking')}</h3>
          <p className="quote">{t('aiExample')}</p>
        </>
      )}
    </Modal>
  );
}
