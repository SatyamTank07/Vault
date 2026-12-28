import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Sheet } from '@fortune-sheet/core';
import { Workbook, type WorkbookInstance } from '@fortune-sheet/react';
import '@fortune-sheet/react/dist/index.css';
import { LiveSheets } from '../../../lib/pages/liveSheets';
import { needsCalculating, NEW_COLUMNS, NEW_ROWS, forGrid } from '../../../lib/pages/sheet';
import { subscribePages } from '../../../lib/pages/store';
import { PageBar } from '../PageBar';
import { useNoOverscroll } from '../useNoOverscroll';
import { useNarrow, usePagesContext } from '../view';
import { SaveProblem } from './SaveProblem';
import styles from './SheetPage.module.css';
import type { EditorPageProps } from './types';

const TOOLS = [
  'undo', 'redo', '|', 'bold', 'italic', 'strike-through', 'font-color', 'background', '|', 'horizontal-align', 'text-wrap', '|',
  'currency-format', 'percentage-format', 'number-decrease', 'number-increase', 'format', '|', 'border', 'merge-cell', '|',
  'freeze', 'filter', 'link', 'quick-formula',
];
/** The rest is a long press away. */
const PHONE_TOOLS = ['undo', 'redo', '|', 'bold', 'background', 'currency-format', 'quick-formula'];
const CELL_MENU = [
  'copy', 'paste', '|', 'insert-row', 'insert-column', 'delete-row', 'delete-column', 'delete-cell', 'hide-row', 'hide-column',
  'set-row-height', 'set-column-width', '|', 'clear', 'sort', 'orderAZ', 'orderZA', 'filter', 'link',
];
/** Where text is typed: in the cell, or in the bar above. */
const TYPING_IN = '.luckysheet-cell-input, .fortune-fx-input';
const RETRY_MS = 2000;

/** A spreadsheet: the page bar and FortuneSheet's grid. */
export default function SheetPage(props: EditorPageProps) {
  const { page, session, content, readOnly, focusTitle, sidebarOpen, onToggleSidebar, onBack, onFolder, notice } = props;
  const { exportPage } = usePagesContext();
  const narrow = useNarrow();
  const areaRef = useRef<HTMLDivElement>(null);
  const bookRef = useRef<WorkbookInstance>(null);
  const [live] = useState(() => new LiveSheets(content));
  /** What the grid starts from. A new `key` makes a new grid. */
  const [start, setStart] = useState(() => ({ key: 0, sheets: forGrid(live.read().sheets) }));
  useNoOverscroll();

  useEffect(() => {
    if (!readOnly) session.attach({ read: () => live.read() });
  }, [live, readOnly, session]);

  const onChange = useCallback(
    (sheets: Sheet[]) => {
      if (live.update(sheets) && !readOnly) session.changed();
    },
    [live, readOnly, session],
  );

  // The library scrolls the grid itself, but a drag would also pull the page down and reload it.
  // React's touch handlers can't stop that. Text and lists keep their own scrolling.
  useEffect(() => {
    const area = areaRef.current;
    if (!area) return;
    const onTouchMove = (event: TouchEvent) => {
      const target = event.target as Element;
      if (!target.closest('.fortune-sheet-overlay')) return;
      if (target.closest('.luckysheet-cell-input, .fortune-sheet-list, .fortune-context-menu, input, textarea')) return;
      if (event.cancelable) event.preventDefault();
    };
    area.addEventListener('touchmove', onTouchMove, { passive: false });
    return () => area.removeEventListener('touchmove', onTouchMove);
  }, []);

  // The grid only takes a cell over on Enter. Keep what's typed until then, or leaving the page loses it.
  useEffect(() => {
    const area = areaRef.current;
    if (!area || readOnly) return;
    const onInput = (event: Event) => {
      const field = (event.target as Element).closest<HTMLElement>(TYPING_IN);
      const sheet = bookRef.current?.getSheet();
      const cell = bookRef.current?.getSelection()?.[0];
      if (!field || !sheet?.id || !cell) return;
      live.type({ sheetId: sheet.id, r: cell.row[0], c: cell.column[0] }, field.innerText.replace(/\n$/, ''));
      session.changed();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !live.isTyping) return;
      live.stopTyping();
      session.changed();
    };
    // The formula bar would keep the look of copied text.
    const onPaste = (event: ClipboardEvent) => {
      if (!(event.target as Element).closest('.fortune-fx-input')) return;
      event.preventDefault();
      event.stopPropagation();
      document.execCommand('insertText', false, event.clipboardData?.getData('text/plain').replace(/\s*[\r\n]+\s*/g, ' ') ?? '');
    };
    area.addEventListener('input', onInput);
    area.addEventListener('paste', onPaste, true);
    area.addEventListener('keydown', onKeyDown, true);
    return () => {
      area.removeEventListener('input', onInput);
      area.removeEventListener('paste', onPaste, true);
      area.removeEventListener('keydown', onKeyDown, true);
    };
  }, [live, readOnly, session]);

  // Another device or tab saved this page: show it, unless there are changes here to keep.
  useEffect(() => {
    let retry: ReturnType<typeof setTimeout> | undefined;
    const check = () => {
      clearTimeout(retry);
      if (live.isTyping) {
        retry = setTimeout(check, RETRY_MS);
        return;
      }
      void session
        .takeRemoteChange()
        .then((change) => {
          if (!change) return;
          const open = bookRef.current?.getSheet().id;
          const { sheets } = live.replace(change.content);
          // Stay on the sheet that is open here.
          const stay = sheets.some((sheet) => sheet.id === open && !sheet.hide);
          const shown = stay ? sheets.map((sheet) => ({ ...sheet, status: sheet.id === open ? 1 : 0 })) : sheets;
          setStart(({ key }) => ({ key: key + 1, sheets: forGrid(shown) }));
        })
        .catch((error) => console.error('A change from another device could not be shown:', error));
    };
    const unsubscribe = subscribePages(check);
    return () => {
      clearTimeout(retry);
      unsubscribe();
    };
  }, [live, session]);

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      // Files may come without results for their formulas.
      if (!readOnly && needsCalculating(start)) bookRef.current?.calculateFormula();
      // Ready to type, but not on a phone, where this would bring up the keyboard.
      if (!narrow && document.activeElement === document.body) {
        areaRef.current?.querySelector<HTMLElement>('.luckysheet-cell-input')?.focus({ preventScroll: true });
      }
    });
    return () => cancelAnimationFrame(frame);
    // Only for a new grid.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [start]);

  const settings = useMemo(
    () => ({
      lang: 'en',
      row: NEW_ROWS,
      column: NEW_COLUMNS,
      currency: '₹',
      allowEdit: !readOnly,
      showToolbar: !readOnly,
      toolbarItems: narrow ? PHONE_TOOLS : TOOLS,
      cellContextMenu: CELL_MENU,
      defaultRowHeight: narrow ? 30 : 26,
      defaultColWidth: 96,
      columnHeaderHeight: 26,
      rowHeaderWidth: narrow ? 38 : 46,
      hooks: { afterSelectionChange: (sheetId: string) => live.show(sheetId) },
    }),
    [live, narrow, readOnly],
  );

  return (
    <>
      <PageBar
        page={page}
        session={readOnly ? null : session}
        sidebarOpen={sidebarOpen}
        onToggleSidebar={onToggleSidebar}
        onBack={onBack}
        onFolder={onFolder}
        focusTitle={focusTitle && !narrow}
        getContent={() => live.read()}
      />
      {notice}
      <SaveProblem session={session} onExport={() => exportPage(page, 'xlsx', () => live.read())} />
      <div
        className={styles.sheet}
        ref={areaRef}
        onClick={(event) => {
          // The list of sheets stays open after a choice; a press elsewhere is how it closes.
          if ((event.target as Element).closest('.fortune-sheet-list-item')) {
            setTimeout(() => document.dispatchEvent(new MouseEvent('mousedown')), 0);
          }
        }}
      >
        <Workbook key={start.key} ref={bookRef} data={start.sheets} onChange={onChange} {...settings} />
      </div>
    </>
  );
}
