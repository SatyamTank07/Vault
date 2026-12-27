import type { Cell, Sheet } from '@fortune-sheet/core';
import { formatNumber } from '../formatNumber';
import { cellText, NEW_COLUMNS, NEW_ROWS, newSheet } from '../sheet';
import { isNumber, readNumber } from '../sheetFormat';

/** Comma-separated files. */

/** The rows of a CSV file. Text in quotes may hold separators and line breaks. */
export function parseCsv(text: string): string[][] {
  const source = text.replace(/^\uFEFF/, '');
  const separator = separatorOf(source);
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < source.length; i++) {
    const char = source[i];
    if (quoted) {
      if (char !== '"') field += char;
      else if (source[i + 1] === '"') field += source[++i];
      else quoted = false;
    } else if (char === '"' && field === '') quoted = true;
    else if (char === separator) {
      row.push(field);
      field = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && source[i + 1] === '\n') i++;
      rows.push([...row, field]);
      row = [];
      field = '';
    } else field += char;
  }
  if (field !== '' || row.length > 0) rows.push([...row, field]);
  return rows;
}

/** Excel writes semicolons in some countries. The first line says which it is. */
function separatorOf(source: string): string {
  const line = source.slice(0, source.search(/[\r\n]|$/)).replace(/"[^"]*"/g, '');
  const count = (separator: string) => line.split(separator).length;
  return [',', ';', '\t'].reduce((best, one) => (count(one) > count(best) ? one : best));
}

const DAY = 86_400_000;

function csvCell(text: string): Cell | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const number = readNumber(trimmed);
  if (number) return { v: number.v, m: formatNumber(number.fa, number.v), ct: { fa: number.fa, t: 'n' } };
  const date = /^(\d{4})-(\d\d)-(\d\d)$/.exec(trimmed);
  if (date) {
    const time = Date.UTC(Number(date[1]), Number(date[2]) - 1, Number(date[3]));
    if (time > Date.UTC(1900, 2, 1) && new Date(time).toISOString().startsWith(trimmed)) {
      return { v: time / DAY + 25_569, m: trimmed, ct: { fa: 'yyyy-mm-dd', t: 'd' } };
    }
  }
  // A formula in a CSV file is only text, so opening a stranger's file can't calculate anything.
  return { v: text, m: text, ct: text.startsWith('=') ? { fa: '@', t: 's' } : { fa: 'General', t: 'g' } };
}

export function csvToSheet(text: string, name: string): Sheet {
  const rows = parseCsv(text);
  return {
    ...newSheet(name),
    status: 1,
    row: Math.max(NEW_ROWS, rows.length),
    column: rows.reduce((most, row) => Math.max(most, row.length), NEW_COLUMNS),
    celldata: rows.flatMap((row, r) =>
      row.flatMap((field, c) => {
        const v = csvCell(field);
        return v ? [{ r, c, v }] : [];
      }),
    ),
  };
}

/** Numbers are written plainly, so other programs can read them; dates and the rest as shown. */
export function sheetToCsv(sheet: Sheet): string {
  const rows: string[][] = [];
  for (const { r, c, v } of sheet.celldata ?? []) {
    const text = isNumber(v) && v?.ct?.t !== 'd' ? String(v?.v) : cellText(v);
    if (text) (rows[r] ??= [])[c] = /[",\r\n]|^\s|\s$/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  }
  const width = rows.reduce((most, row) => Math.max(most, row?.length ?? 0), 0);
  // The mark at the start tells Excel the file is UTF-8, or ₹ comes out wrong.
  return `\uFEFF${Array.from(rows, (row) => Array.from({ length: width }, (_, c) => row?.[c] ?? '').join(',')).join('\r\n')}\r\n`;
}
