import { createFilledPage, PageTooLargeError } from '../body';
import { parseSheets, TooManyCellsError, type SheetContent } from '../sheet';
import type { PageMeta } from '../types';
import { csvToSheet, sheetToCsv } from './csv';
import type { ExportedFile } from './files';
import { fileName } from './names';

/** Sheets in and out of Vault as files. Everything happens in the browser. */

export type SheetFormat = 'xlsx' | 'csv';

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** All sheets as `.xlsx`, or the open one as `.csv`. */
export async function exportSheetFile(title: string, content: unknown, format: SheetFormat): Promise<ExportedFile> {
  const { sheets } = parseSheets(content);
  if (format === 'csv') {
    const open = sheets.find((sheet) => sheet.status === 1) ?? sheets[0];
    const name = sheets.length > 1 ? `${title.trim() || 'Untitled'} - ${open.name}` : title;
    return { name: `${fileName(name)}.csv`, blob: new Blob([sheetToCsv(open)], { type: 'text/csv;charset=utf-8' }), missing: 0 };
  }
  const { writeXlsx } = await import('./xlsx');
  return { name: `${fileName(title)}.xlsx`, blob: new Blob([await writeXlsx({ sheets })], { type: XLSX }), missing: 0 };
}

function decode(data: ArrayBuffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(data);
  } catch {
    // What older versions of Excel write.
    return new TextDecoder('windows-1252').decode(data);
  }
}

/** Make a sheet from an `.xlsx` or `.csv` file. Throws an Error whose message can be shown to the user. */
export async function importSheet(file: File, details: Partial<PageMeta>): Promise<string> {
  const tooLarge = `“${file.name}” is too large. A page can hold about 10 MB.`;
  const title = file.name.replace(/\.[^.]+$/, '');
  const isCsv = /\.(csv|tsv)$/i.test(file.name);
  let content: SheetContent;
  try {
    const data = await file.arrayBuffer();
    if (isCsv) {
      const text = decode(data);
      if (text.includes('\0')) throw new Error('Not a text file.');
      content = { sheets: [csvToSheet(text, 'Sheet1')] };
    } else {
      const { readXlsx } = await import('./xlsx');
      content = await readXlsx(data);
    }
  } catch (error) {
    console.error('Import failed:', error);
    if (error instanceof TooManyCellsError) throw new Error(tooLarge, { cause: error });
    throw new Error(`“${file.name}” isn't ${isCsv ? 'a CSV' : 'an Excel'} file Vault can read, so nothing was imported.`, { cause: error });
  }
  try {
    return await createFilledPage({ ...details, title }, { type: 'sheet', content });
  } catch (error) {
    if (error instanceof PageTooLargeError) throw new Error(tooLarge, { cause: error });
    throw error;
  }
}
