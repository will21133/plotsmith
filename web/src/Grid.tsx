// Spreadsheet-style data editor. Virtualised rows; keyboard editing; copy and paste with Excel.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Plus } from 'lucide-react';
import { isTextColumn, newId, rowCount, type Cell, type Sheet } from '../../core/model.ts';
import { columnLetter, splitDelimited } from '../../core/table.ts';
import { t } from './i18n.ts';
import { createPortal } from 'react-dom';

const ROW_H = 24;
const COL_W = 118;
const NUM_W = 48;
const HEAD_H = 42;

interface Pos {
  r: number;
  c: number;
}

function parseCell(s: string): Cell {
  let v = s.trim();
  if (v === '') return null;
  // Decimal comma ("1,5"); "1,500" stays text because it may be a thousands separator
  if (/^[+\-−]?\d+,(\d{1,2}|\d{4,})$/.test(v)) v = v.replace(',', '.');
  const n = Number(v.replace('−', '-'));
  if (/^[+\-−]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(v) && Number.isFinite(n)) return n;
  return v;
}

function show(v: Cell | undefined): string {
  if (v === null || v === undefined) return '';
  return typeof v === 'number' ? String(v) : v;
}

/** Copy of the sheet with cells set; grows columns and rows as needed; trims trailing empty cells. */
export function setCells(sheet: Sheet, r0: number, c0: number, block: Cell[][]): Sheet {
  const columns = sheet.columns.map((c) => ({ ...c, values: c.values.slice() }));
  const width = Math.max(0, ...block.map((row) => row.length));
  while (columns.length < c0 + width) columns.push({ id: newId('col'), name: columnLetter(columns.length), unit: '', values: [] });
  block.forEach((row, i) => {
    row.forEach((v, j) => {
      const col = columns[c0 + j];
      while (col.values.length < r0 + i) col.values.push(null);
      col.values[r0 + i] = v;
    });
  });
  for (const col of columns) while (col.values.length && (col.values[col.values.length - 1] === null || col.values[col.values.length - 1] === '')) col.values.pop();
  return { ...sheet, columns };
}

export function Grid({
  sheet,
  onChange,
  selectedCols,
  onSelectCols,
}: {
  sheet: Sheet;
  onChange: (s: Sheet) => void;
  selectedCols: string[];
  onSelectCols: (ids: string[]) => void;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const [scroll, setScroll] = useState({ top: 0, height: 600 });
  const [anchor, setAnchor] = useState<Pos>({ r: 0, c: 0 });
  const [focus, setFocus] = useState<Pos>({ r: 0, c: 0 });
  const [edit, setEdit] = useState<{ r: number; c: number; value: string } | null>(null);
  const [renaming, setRenaming] = useState<number | null>(null);
  const [rowMenu, setRowMenu] = useState<{ x: number; y: number; r0: number; r1: number } | null>(null);
  /** Column where a run of Tab presses started: Enter returns there on the next row, as in Excel. */
  const tabStart = useRef<number | null>(null);
  const renameCancelled = useRef(false);
  const dragging = useRef(false);
  /** One input follows the active cell. It is invisible until typing starts, so IME and
   *  dictation work the same as plain keys, and it becomes the cell editor in place. */
  const input = useRef<HTMLInputElement>(null);
  const editRef = useRef(edit);
  editRef.current = edit;
  const focusInput = () => input.current?.focus({ preventScroll: true });

  const nRows = rowCount(sheet);
  const shownRows = Math.max(nRows + 30, Math.ceil(scroll.height / ROW_H) + 5);
  const nCols = sheet.columns.length;
  const shownCols = Math.max(nCols, 1);

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setScroll((s) => ({ ...s, height: el.clientHeight })));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Reset selection when switching sheets, and put the keyboard in the grid so typing goes into A1
  useEffect(() => {
    setAnchor({ r: 0, c: 0 });
    setFocus({ r: 0, c: 0 });
    setEdit(null);
    const id = requestAnimationFrame(() => {
      const a = document.activeElement;
      // Leave focus alone if the user is typing somewhere else (a rename field, a dialog)
      if (!a || a === document.body || a.closest('.side, .sidebar, nav')) focusInput();
    });
    return () => cancelAnimationFrame(id);
  }, [sheet.id]);

  const sel = useMemo(
    () => ({ r0: Math.min(anchor.r, focus.r), r1: Math.max(anchor.r, focus.r), c0: Math.min(anchor.c, focus.c), c1: Math.max(anchor.c, focus.c) }),
    [anchor, focus],
  );

  const ensureVisible = useCallback((p: Pos) => {
    const el = wrap.current;
    if (!el) return;
    const top = HEAD_H + p.r * ROW_H;
    if (top < el.scrollTop + HEAD_H) el.scrollTop = top - HEAD_H;
    else if (top + ROW_H > el.scrollTop + el.clientHeight) el.scrollTop = top + ROW_H - el.clientHeight;
    const left = NUM_W + p.c * COL_W;
    if (left < el.scrollLeft + NUM_W) el.scrollLeft = left - NUM_W;
    else if (left + COL_W > el.scrollLeft + el.clientWidth) el.scrollLeft = left + COL_W - el.clientWidth;
  }, []);

  const move = (p: Pos, extend = false) => {
    const q = { r: Math.max(0, p.r), c: Math.max(0, Math.min(shownCols, p.c)) };
    if (q.c >= shownCols) q.c = shownCols - 1;
    setFocus(q);
    if (!extend) setAnchor(q);
    ensureVisible(q);
  };

  const commitEdit = (next?: Pos) => {
    const ed = editRef.current;
    if (!ed) return;
    editRef.current = null;
    const v = parseCell(ed.value);
    const old = sheet.columns[ed.c]?.values[ed.r] ?? null;
    if (v !== old && !(v === null && old === undefined)) onChange(setCells(sheet, ed.r, ed.c, [[v]]));
    setEdit(null);
    if (next) move(next);
    focusInput();
  };

  const clearSelection = () => {
    const block: Cell[][] = [];
    for (let r = sel.r0; r <= sel.r1; r++) block.push(Array.from({ length: Math.min(sel.c1, nCols - 1) - sel.c0 + 1 }, () => null));
    if (sel.c0 < nCols) onChange(setCells(sheet, sel.r0, sel.c0, block));
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (renaming !== null) return;
    if (editRef.current) {
      const ed = editRef.current;
      if (e.nativeEvent.isComposing) return;
      if (e.key === 'Enter') {
        e.preventDefault();
        const back = tabStart.current;
        tabStart.current = null;
        commitEdit({ r: ed.r + (e.shiftKey ? -1 : 1), c: back ?? ed.c });
      } else if (e.key === 'Tab') {
        e.preventDefault();
        if (tabStart.current === null) tabStart.current = ed.c;
        commitEdit({ r: ed.r, c: ed.c + (e.shiftKey ? -1 : 1) });
      } else if (e.key === 'Escape') {
        editRef.current = null;
        setEdit(null);
      }
      return;
    }
    const mod = e.metaKey || e.ctrlKey;
    const k = e.key;
    if (k === 'ArrowDown') return e.preventDefault(), move({ r: focus.r + 1, c: focus.c }, e.shiftKey);
    if (k === 'ArrowUp') return e.preventDefault(), move({ r: focus.r - 1, c: focus.c }, e.shiftKey);
    if (k === 'ArrowLeft') return e.preventDefault(), move({ r: focus.r, c: focus.c - 1 }, e.shiftKey);
    if (k === 'ArrowRight') return e.preventDefault(), move({ r: focus.r, c: focus.c + 1 }, e.shiftKey);
    if (k === 'Tab') {
      e.preventDefault();
      if (tabStart.current === null) tabStart.current = focus.c;
      return move({ r: focus.r, c: focus.c + (e.shiftKey ? -1 : 1) });
    }
    if (k.startsWith('Arrow')) tabStart.current = null;
    if (k === 'Enter' || k === 'F2') {
      e.preventDefault();
      if (nCols === 0) return;
      setEdit({ r: focus.r, c: focus.c, value: show(sheet.columns[focus.c]?.values[focus.r]) });
      return;
    }
    if (k === 'Delete' || k === 'Backspace') return e.preventDefault(), clearSelection();
    if (mod && k.toLowerCase() === 'a') {
      e.preventDefault();
      setAnchor({ r: 0, c: 0 });
      setFocus({ r: Math.max(0, nRows - 1), c: Math.max(0, nCols - 1) });
      return;
    }
    // Printable keys fall through to the input, whose change event starts editing
  };

  // Copy and paste with the system clipboard (works with Excel, Numbers, Google Sheets)
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const onCopy = (e: ClipboardEvent) => {
      if (edit || document.activeElement !== input.current) return;
      const lines: string[] = [];
      for (let r = sel.r0; r <= Math.min(sel.r1, Math.max(nRows - 1, sel.r0)); r++) {
        const row: string[] = [];
        for (let c = sel.c0; c <= Math.min(sel.c1, nCols - 1); c++) row.push(show(sheet.columns[c]?.values[r]).replace(/[\t\n\r]/g, ' '));
        lines.push(row.join('\t'));
      }
      e.clipboardData?.setData('text/plain', lines.join('\n'));
      e.preventDefault();
    };
    const onCut = (e: ClipboardEvent) => {
      if (edit || document.activeElement !== input.current) return;
      onCopy(e);
      clearSelection();
    };
    const onPaste = (e: ClipboardEvent) => {
      const idle = !document.activeElement || document.activeElement === document.body;
      if (edit || (document.activeElement !== input.current && !idle)) return;
      const text = e.clipboardData?.getData('text/plain') ?? '';
      if (!text) return;
      e.preventDefault();
      const rows = splitDelimited(text, text.includes('\t') ? '\t' : ',');
      let block: Cell[][] = rows.map((r) => r.map(parseCell));
      let s = sheet;
      // Pasting a table with a header row into an empty area: use it for column names
      const targetEmpty = sheet.columns.slice(sel.c0, sel.c0 + (block[0]?.length ?? 0)).every((c) => c.values.every((v) => v === null));
      if (sel.r0 === 0 && targetEmpty && block.length > 1 && block[0].some((v) => typeof v === 'string') && block[1].some((v) => typeof v === 'number')) {
        const head = block[0];
        block = block.slice(1);
        s = setCells(sheet, 0, sel.c0, block);
        s = {
          ...s,
          columns: s.columns.map((c, i) => {
            const h = head[i - sel.c0];
            if (i < sel.c0 || h === undefined || h === null) return c;
            const m = String(h).match(/^(.*?)\s*[([]([^()[\]]{1,40})[)\]]\s*$/);
            return { ...c, name: (m ? m[1] : String(h)).trim() || c.name, unit: m ? m[2].trim() : c.unit };
          }),
        };
      } else s = setCells(sheet, sel.r0, sel.c0, block);
      onChange(s);
      setAnchor({ r: sel.r0, c: sel.c0 });
      setFocus({ r: sel.r0 + Math.max(0, block.length - 1), c: sel.c0 + Math.max(0, (block[0]?.length ?? 1) - 1) });
    };
    document.addEventListener('copy', onCopy);
    document.addEventListener('cut', onCut);
    document.addEventListener('paste', onPaste);
    return () => {
      document.removeEventListener('copy', onCopy);
      document.removeEventListener('cut', onCut);
      document.removeEventListener('paste', onPaste);
    };
  });

  useEffect(() => {
    const up = () => (dragging.current = false);
    window.addEventListener('mouseup', up);
    return () => window.removeEventListener('mouseup', up);
  }, []);

  const textCols = useMemo(() => sheet.columns.map((c) => isTextColumn(c)), [sheet.columns]);
  const first = Math.max(0, Math.floor(scroll.top / ROW_H) - 5);
  const last = Math.min(shownRows, first + Math.ceil(scroll.height / ROW_H) + 12);
  const colIds = sheet.columns.map((c) => c.id);

  const headerClick = (i: number, e: React.MouseEvent) => {
    const id = colIds[i];
    if (!id) return;
    if (e.shiftKey && selectedCols.length) {
      const lastIdx = colIds.indexOf(selectedCols[selectedCols.length - 1]);
      const [a, b] = [Math.min(lastIdx, i), Math.max(lastIdx, i)];
      onSelectCols([...new Set([...selectedCols, ...colIds.slice(a, b + 1)])]);
      setAnchor({ r: 0, c: a });
      setFocus({ r: Math.max(0, nRows - 1), c: b });
      focusInput();
      return;
    } else if (e.metaKey || e.ctrlKey) {
      onSelectCols(selectedCols.includes(id) ? selectedCols.filter((x) => x !== id) : [...selectedCols, id]);
    } else onSelectCols([id]);
    setAnchor({ r: 0, c: i });
    setFocus({ r: Math.max(0, nRows - 1), c: i });
    focusInput();
  };

  const deleteRows = (r0: number, r1: number) => {
    onChange({ ...sheet, columns: sheet.columns.map((c) => ({ ...c, values: c.values.filter((_, i) => i < r0 || i > r1) })) });
  };
  const insertRow = (r: number) => {
    onChange({ ...sheet, columns: sheet.columns.map((c) => (c.values.length > r ? { ...c, values: [...c.values.slice(0, r), null, ...c.values.slice(r)] } : c)) });
  };

  const addColumn = () => {
    onChange({ ...sheet, columns: [...sheet.columns, { id: newId('col'), name: columnLetter(sheet.columns.length), unit: '', values: [] }] });
  };

  return (
    <div
      className="grid"
      ref={wrap}
      tabIndex={-1}
      onFocus={(e) => e.target === wrap.current && focusInput()}
      onScroll={(e) => setScroll({ top: (e.target as HTMLDivElement).scrollTop, height: (e.target as HTMLDivElement).clientHeight })}
      aria-label={sheet.name}
      role="grid"
    >
      <div className="grid-inner" style={{ width: NUM_W + (shownCols + 1) * COL_W, height: HEAD_H + shownRows * ROW_H }}>
        <div className="grid-head" style={{ width: NUM_W + (shownCols + 1) * COL_W }}>
          <div className="grid-corner" style={{ width: NUM_W }} />
          {sheet.columns.map((c, i) => {
            const isText = isTextColumn(c);
            return (
              <div
                key={c.id}
                className={`grid-colhead${selectedCols.includes(c.id) ? ' selected' : ''}`}
                style={{ left: NUM_W + i * COL_W, width: COL_W }}
                onMouseDown={(e) => {
                  if (renaming !== i) {
                    e.preventDefault();
                    headerClick(i, e);
                  }
                }}
                onDoubleClick={() => setRenaming(i)}
                title={c.unit ? `${c.name} (${c.unit})` : c.name}
              >
                {renaming === i ? (
                  <input
                    className="grid-rename"
                    autoFocus
                    defaultValue={c.unit ? `${c.name} (${c.unit})` : c.name}
                    onFocus={(e) => e.target.select()}
                    onBlur={(e) => {
                      if (renameCancelled.current) {
                        renameCancelled.current = false;
                      } else {
                        // "Time (s)" sets the name and the unit
                        const v = e.target.value.trim();
                        const m = v.match(/^(.*?)\s*[([]([^()[\]]{1,40})[)\]]\s*$/);
                        const name = (m ? m[1] : v).trim();
                        const unit = m ? m[2].trim() : '';
                        if (name && (name !== c.name || unit !== c.unit)) onChange({ ...sheet, columns: sheet.columns.map((x) => (x.id === c.id ? { ...x, name, unit } : x)) });
                      }
                      setRenaming(null);
                      focusInput();
                    }}
                    onKeyDown={(e) => {
                      e.stopPropagation();
                      if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                      if (e.key === 'Escape') {
                        renameCancelled.current = true;
                        (e.target as HTMLInputElement).blur();
                      }
                    }}
                  />
                ) : (
                  <>
                    <span className="grid-colname">{c.name}</span>
                    <span className="grid-colmeta">
                      {c.unit || ' '}
                      {isText && <span className="tag">abc</span>}
                    </span>
                  </>
                )}
              </div>
            );
          })}
          <button type="button" className="grid-add" style={{ left: NUM_W + nCols * COL_W }} onClick={addColumn} title={t('addColumn')} aria-label={t('addColumn')}>
            <Plus size={14} />
          </button>
        </div>
        {Array.from({ length: last - first }, (_, k) => {
          const r = first + k;
          return (
            <div key={r} className="grid-row" style={{ top: HEAD_H + r * ROW_H, height: ROW_H }}>
              <div
                className={`grid-num${r >= sel.r0 && r <= sel.r1 ? ' hl' : ''}`}
                style={{ width: NUM_W }}
                onMouseDown={(e) => {
                  e.preventDefault();
                  focusInput();
                  // Click selects the row; Shift-click extends; right-click opens the row menu
                  if (e.button === 2) return;
                  const a = e.shiftKey ? anchor.r : r;
                  setAnchor({ r: a, c: 0 });
                  setFocus({ r, c: Math.max(0, nCols - 1) });
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  const inSel = r >= sel.r0 && r <= sel.r1 && sel.c0 === 0;
                  setRowMenu({ x: e.clientX, y: e.clientY, r0: inSel ? sel.r0 : r, r1: inSel ? sel.r1 : r });
                }}
              >
                {r + 1}
              </div>
              {sheet.columns.map((c, i) => {
                const v = c.values[r];
                const inSel = r >= sel.r0 && r <= sel.r1 && i >= sel.c0 && i <= sel.c1;
                const isFocus = focus.r === r && focus.c === i;
                const editing = edit && edit.r === r && edit.c === i;
                const bad = typeof v === 'string' && !textCols[i];
                return (
                  <div
                    key={c.id}
                    className={`grid-cell${typeof v === 'number' ? ' n' : ''}${inSel ? ' sel' : ''}${isFocus ? ' focus' : ''}${bad ? ' bad' : ''}`}
                    title={bad ? t('notNumber') : undefined}
                    style={{ left: NUM_W + i * COL_W, width: COL_W }}
                    onMouseDown={(e) => {
                      if (editing) return;
                      if (editRef.current) commitEdit();
                      e.preventDefault();
                      focusInput();
                      dragging.current = true;
                      if (e.shiftKey) setFocus({ r, c: i });
                      else {
                        setAnchor({ r, c: i });
                        setFocus({ r, c: i });
                      }
                    }}
                    onMouseEnter={() => dragging.current && setFocus({ r, c: i })}
                    onDoubleClick={() => {
                      setEdit({ r, c: i, value: show(v) });
                      focusInput();
                    }}
                  >
                    {editing ? '' : show(v)}
                  </div>
                );
              })}
            </div>
          );
        })}
        {rowMenu &&
          createPortal(
            <span className="menu row-menu" style={{ left: Math.min(rowMenu.x, window.innerWidth - 200), top: Math.min(rowMenu.y, window.innerHeight - 90) }} onMouseLeave={() => setRowMenu(null)}>
              <button type="button" className="menu-item" onClick={() => (insertRow(rowMenu.r0), setRowMenu(null))}>
                {t('insertRow')}
              </button>
              <button type="button" className="menu-item danger" onClick={() => (deleteRows(rowMenu.r0, rowMenu.r1), setRowMenu(null))}>
                {t('deleteRows')} {rowMenu.r0 + 1}{rowMenu.r1 > rowMenu.r0 ? `–${rowMenu.r1 + 1}` : ''}
              </button>
            </span>,
            document.body,
          )}
        {nCols > 0 && (
          <input
            ref={input}
            className={`grid-input${edit ? ' active' : ''}${edit && typeof sheet.columns[edit.c]?.values[edit.r] === 'number' ? ' n' : ''}`}
            style={{ top: HEAD_H + (edit ?? focus).r * ROW_H, left: NUM_W + Math.min((edit ?? focus).c, nCols - 1) * COL_W, width: COL_W, height: ROW_H }}
            value={edit ? edit.value : ''}
            aria-label={sheet.columns[focus.c]?.name}
            spellCheck={false}
            autoComplete="off"
            onKeyDown={onKeyDown}
            onChange={(e) => {
              const value = e.target.value;
              if (editRef.current) setEdit({ ...editRef.current, value });
              else if (value) {
                setAnchor(focus);
                setEdit({ r: focus.r, c: Math.min(focus.c, nCols - 1), value });
              }
            }}
            onCompositionStart={() => {
              if (!editRef.current) {
                setAnchor(focus);
                setEdit({ r: focus.r, c: Math.min(focus.c, nCols - 1), value: '' });
              }
            }}
            onBlur={(e) => {
              // Leaving the grid commits the edit (but not when focus moves within the grid)
              if (!wrap.current?.contains(e.relatedTarget as Node)) commitEdit();
            }}
          />
        )}
      </div>
    </div>
  );
}
