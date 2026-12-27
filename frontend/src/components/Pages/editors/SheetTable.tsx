import { useMemo } from 'react';
import { cellText, columnName, parseSheets } from '../../../lib/pages/sheet';
import { isNumber } from '../../../lib/pages/sheetFormat';
import p from '../pages.module.css';

const MAX_ROWS = 200;
const MAX_COLUMNS = 26;

/** The sheets of a page to look at, not to edit. */
export function SheetTable({ content }: { content: unknown }) {
  const sheets = useMemo(
    () =>
      parseSheets(content).sheets.filter((sheet) => !sheet.hide).map((sheet) => {
        const cells = new Map((sheet.celldata ?? []).map(({ r, c, v }) => [`${r}_${c}`, v]));
        const used = (sheet.celldata ?? []).filter(({ v }) => cellText(v));
        const last = (of: 'r' | 'c') => used.reduce((most, cell) => Math.max(most, cell[of] + 1), 0);
        return { id: sheet.id, name: sheet.name, cells, rows: last('r'), columns: Math.min(last('c'), MAX_COLUMNS) };
      }),
    [content],
  );
  const range = (length: number) => Array.from({ length }, (_, i) => i);

  return (
    <div className={p.tables}>
      {sheets.map(({ id, name, cells, rows, columns }) => (
        <section key={id}>
          {sheets.length > 1 && <h3>{name}</h3>}
          {rows === 0 ? <p className={p.pvNote}>Nothing written yet</p> : (
            <table>
              <thead>
                <tr><th />{range(columns).map((c) => <th key={c}>{columnName(c)}</th>)}</tr>
              </thead>
              <tbody>
                {range(Math.min(rows, MAX_ROWS)).map((r) => (
                  <tr key={r}>
                    <th>{r + 1}</th>
                    {range(columns).map((c) => {
                      const cell = cells.get(`${r}_${c}`);
                      return <td key={c} className={`${isNumber(cell) ? p.pvNumber : ''} ${cell?.bl === 1 ? p.pvBold : ''}`}>{cellText(cell)}</td>;
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {rows > MAX_ROWS && <p className={p.pvNote}>And {rows - MAX_ROWS} more rows</p>}
        </section>
      ))}
    </div>
  );
}
