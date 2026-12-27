import type { Cell, CellMatrix, CellWithRowAndCol, Sheet } from '@fortune-sheet/core';
import { isNumber } from './sheetFormat';
import type { Block } from './text';

/** A sheet page's content: FortuneSheet's own sheets, but with only the filled cells. */
export interface SheetContent {
  sheets: Sheet[];
}

/** What is kept of each sheet. Anything else is worked out again, or about what is on screen. */
const CONTENT_KEYS = [
  'name', 'order', 'hide', 'color', 'config', 'frozen', 'hyperlink', 'showGridLines', 'defaultRowHeight', 'defaultColWidth',
  'filter', 'filter_select', 'luckysheet_conditionformat_save', 'luckysheet_alternateformat_save', 'dataVerification',
] as const satisfies readonly (keyof Sheet)[];

export const NEW_ROWS = 100;
export const NEW_COLUMNS = 26;
/** Excel's own limits; a position outside them is damage, and would fill the memory. */
const MAX_ROW = 1_048_576;
const MAX_COLUMN = 16_384;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isPosition = (value: unknown, limit: number): value is number =>
  Number.isInteger(value) && (value as number) >= 0 && (value as number) < limit;

/** Nothing in it and nothing set on it. */
const isBlank = (cell: Cell | null | undefined) => !cell || Object.values(cell).every((value) => value === undefined || value === null || value === '');

/** A file with more cells than a page could hold. */
export class TooManyCellsError extends Error {}

export const newSheet = (name: string, id: string = crypto.randomUUID()): Sheet => ({
  id, name, order: 0, status: 0, row: NEW_ROWS, column: NEW_COLUMNS, config: {}, celldata: [],
});

/** Read a page's content. Whatever can't be read is left out. */
export function parseSheets(content: unknown): SheetContent {
  const raw = isObject(content) && Array.isArray(content.sheets) ? content.sheets.filter(isObject) : [];
  const ids = new Set<string>();
  const sheets = raw.map((sheet, i): Sheet => {
    const id = typeof sheet.id === 'string' && sheet.id && !ids.has(sheet.id) ? sheet.id : `sheet-${i + 1}`;
    ids.add(id);
    const cells = Array.isArray(sheet.celldata) ? sheet.celldata : [];
    const kept = Object.fromEntries(CONTENT_KEYS.filter((key) => sheet[key] !== undefined && sheet[key] !== null).map((key) => [key, sheet[key]]));
    return {
      ...kept,
      id,
      name: typeof sheet.name === 'string' && sheet.name ? sheet.name : `Sheet${i + 1}`,
      order: typeof sheet.order === 'number' ? sheet.order : i,
      status: sheet.status === 1 ? 1 : 0,
      row: isPosition(sheet.row, MAX_ROW) ? sheet.row : NEW_ROWS,
      column: isPosition(sheet.column, MAX_COLUMN) ? sheet.column : NEW_COLUMNS,
      config: isObject(sheet.config) ? sheet.config : {},
      celldata: cells.filter(
        (cell): cell is CellWithRowAndCol =>
          isObject(cell) && isPosition(cell.r, MAX_ROW) && isPosition(cell.c, MAX_COLUMN) && isObject(cell.v),
      ),
    };
  });
  if (sheets.length === 0) sheets.push(newSheet('Sheet1', 'sheet-1'));
  sheets.sort((a, b) => (a.order ?? 0) - (b.order ?? 0)).forEach((sheet, i) => (sheet.order = i));
  const open = sheets.find((sheet) => sheet.status === 1 && !sheet.hide) ?? sheets.find((sheet) => !sheet.hide) ?? sheets[0];
  sheets.forEach((sheet) => (sheet.status = sheet === open ? 1 : 0));
  return { sheets };
}

/** What FortuneSheet needs besides: which cells hold formulas, or they don't follow a change. */
export const forGrid = (sheets: Sheet[]): Sheet[] =>
  sheets.map((sheet) => ({
    ...sheet,
    calcChain: (sheet.celldata ?? []).filter(({ v }) => v?.f).map(({ r, c }) => ({ r, c, id: sheet.id })),
  }));

/** Formulas without a result: from a file, or typed as the page was left. */
export const needsCalculating = ({ sheets }: SheetContent) =>
  sheets.some((sheet) => sheet.celldata?.some(({ v }) => v?.f && (v.v === undefined || v.v === null)));

const filledCells = (grid: CellMatrix): CellWithRowAndCol[] =>
  grid.flatMap((row, r) => row.flatMap((v, c) => (isBlank(v) ? [] : [{ r, c, v }])));

/** A sheet as it is saved, from what is on screen. */
export function savedSheet(sheet: Sheet): Sheet {
  const kept = Object.fromEntries(CONTENT_KEYS.filter((key) => sheet[key] !== undefined && sheet[key] !== null).map((key) => [key, sheet[key]]));
  return {
    ...kept,
    id: sheet.id,
    name: sheet.name,
    status: sheet.status === 1 ? 1 : 0,
    row: sheet.data?.length ?? sheet.row,
    column: sheet.data?.[0]?.length ?? sheet.column,
    celldata: sheet.data ? filledCells(sheet.data) : (sheet.celldata ?? []),
  };
}

const isEmpty = (value: unknown) =>
  value === undefined || value === null || (typeof value === 'object' && Object.keys(value).length === 0);

/** Whether there is anything new to save. FortuneSheet copies on change, so what's the same object is the same. */
export function sameSheets(before: readonly Sheet[], after: readonly Sheet[]): boolean {
  if (before.length !== after.length) return false;
  return after.every((sheet, i) => {
    const old = before[i].id === sheet.id ? before[i] : before.find((one) => one.id === sheet.id);
    return (
      !!old && old.data === sheet.data &&
      CONTENT_KEYS.every((key) => old[key] === sheet[key] || (isEmpty(old[key]) && isEmpty(sheet[key])))
    );
  });
}

/** 0 → A, 26 → AA */
export function columnName(column: number): string {
  let name = '';
  for (let rest = column + 1; rest > 0; rest = Math.floor((rest - 1) / 26)) name = String.fromCharCode(65 + ((rest - 1) % 26)) + name;
  return name;
}

/** What a cell shows. */
export function cellText(cell: Cell | null | undefined): string {
  if (!cell) return '';
  if (Array.isArray(cell.ct?.s)) return cell.ct.s.map((part: { v?: unknown }) => String(part?.v ?? '')).join('');
  return String(cell.m ?? cell.v ?? '');
}

export interface SheetCell {
  /** "A2" */
  at: string;
  /** Its sheet, when there are more. */
  sheet?: string;
  column: number;
  text: string;
  bold: boolean;
  number: boolean;
}

/** The cells of every sheet that isn't hidden, one block for each row. */
export function sheetBlocks(content: unknown): Block[] {
  const visible = parseSheets(content).sheets.filter((sheet) => !sheet.hide);
  return visible.flatMap((sheet) => {
    const rows = new Map<number, SheetCell[]>();
    for (const { r, c, v } of sheet.celldata ?? []) {
      const text = cellText(v).trim();
      if (!text) continue;
      const cell = { at: `${columnName(c)}${r + 1}`, column: c, text, bold: v?.bl === 1, number: isNumber(v), ...(visible.length > 1 ? { sheet: sheet.name } : {}) };
      rows.set(r, [...(rows.get(r) ?? []), cell]);
    }
    return [...rows.entries()]
      .sort(([a], [b]) => a - b)
      .map(([, cells]): Block => ({ kind: 'cells', text: '', cells: cells.sort((a, b) => a.column - b.column) }));
  });
}
