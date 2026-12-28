import { is_date as isDateFormat, type Cell, type CellWithRowAndCol, type Sheet, type SheetConfig } from '@fortune-sheet/core';
import ExcelJS from 'exceljs';
import { formatNumber } from '../formatNumber';
import { cellText, NEW_COLUMNS, NEW_ROWS, newSheet, TooManyCellsError, type SheetContent } from '../sheet';

/**
 * Excel files, through ExcelJS: values, formulas, number formats, fonts, colours, borders, merged
 * cells, sizes, hidden and frozen rows and columns, and links. Charts, images, comments, drop-downs
 * and conditional colours are left out.
 */

/** 1 January 1970 as Excel counts days. */
const EPOCH = 25_569;
const MAX_CELLS = 500_000;

/** In FortuneSheet's numbering. */
const BORDER_STYLES: (ExcelJS.BorderStyle | undefined)[] = [
  undefined, 'thin', 'hair', 'dotted', 'dashed', 'dashDot', 'dashDotDot', 'double', 'medium', 'mediumDashed', 'mediumDashDot',
  'mediumDashDotDot', 'slantDashDot', 'thick',
];
const SIDES = [['l', 'left'], ['r', 'right'], ['t', 'top'], ['b', 'bottom']] as const;

const widthToPixels = (width: number) => Math.round(width * 7 + 5);
const pixelsToWidth = (pixels: number) => Math.max(0, (pixels - 5) / 7);

type BorderLine = { style: number | string; color: string };
type CellBorder = Partial<Record<'l' | 'r' | 't' | 'b', BorderLine | null>>;
type TextPart = { v?: unknown; bl?: number; it?: number; un?: number; cl?: number; fc?: string; fs?: number; ff?: string | number };

// ---------------------------------------------------------------- reading

type ReadColor = (color: Partial<ExcelJS.Color> | undefined) => string | undefined;

/** Colours are given directly, or as "the theme's 4th, a bit lighter". */
function colorReader(workbook: ExcelJS.Workbook): ReadColor {
  const themes = (workbook.model as unknown as { themes?: Record<string, string> }).themes;
  const scheme = /<a:clrScheme[\s\S]*?<\/a:clrScheme>/.exec(themes?.theme1 ?? '')?.[0] ?? '';
  const [dark1, light1, dark2, light2, ...accents] = [...scheme.matchAll(/(?:srgbClr val|lastClr)="([0-9a-f]{6})"/gi)].map((match) => match[1]);
  const theme = [light1, dark1, light2, dark2, ...accents];
  return (color) => {
    if (!color) return undefined;
    if (typeof color.argb === 'string' && /^([0-9a-f]{2})?[0-9a-f]{6}$/i.test(color.argb)) return `#${color.argb.slice(-6).toLowerCase()}`;
    const base = typeof color.theme === 'number' ? theme[color.theme] : undefined;
    if (!base) return undefined;
    const tint = (color as { tint?: number }).tint ?? 0;
    const channel = (at: number) => {
      const value = parseInt(base.slice(at, at + 2), 16);
      return Math.round(tint < 0 ? value * (1 + tint) : value + (255 - value) * tint).toString(16).padStart(2, '0');
    };
    return `#${channel(0)}${channel(2)}${channel(4)}`;
  };
}

function readFont(font: Partial<ExcelJS.Font> | undefined, color: ReadColor): Partial<Cell> {
  if (!font) return {};
  const fc = color(font.color);
  return {
    ...(font.bold ? { bl: 1 } : {}),
    ...(font.italic ? { it: 1 } : {}),
    ...(font.strike ? { cl: 1 } : {}),
    ...(font.underline && font.underline !== 'none' ? { un: 1 } : {}),
    ...(font.size ? { fs: font.size } : {}),
    ...(fc && fc !== '#000000' ? { fc } : {}),
    ...(font.name && !/^(calibri|aptos|arial)/i.test(font.name) ? { ff: font.name } : {}),
  };
}

function readStyle(cell: ExcelJS.Cell, color: ReadColor): Partial<Cell> {
  const { font, fill, alignment } = cell;
  const horizontal = { left: 1, center: 0, centerContinuous: 0, right: 2 }[alignment?.horizontal as string];
  const vertical = { top: 1, middle: 0, bottom: 2 }[alignment?.vertical as string];
  const bg = fill?.type === 'pattern' && fill.pattern !== 'none' ? color(fill.fgColor) : undefined;
  return {
    ...readFont(font, color),
    ...(bg ? { bg } : {}),
    ...(horizontal !== undefined ? { ht: horizontal } : {}),
    ...(vertical !== undefined ? { vt: vertical } : {}),
    ...(alignment?.wrapText ? { tb: '2' } : {}),
  };
}

/** Excel shows its standard short date the way the country writes it. */
const readFormat = (format: string | undefined) => (!format ? 'General' : /^mm-dd-yy$/i.test(format) ? 'dd/mm/yyyy' : format);

function readValue(value: ExcelJS.CellValue, numFmt: string | undefined, color: ReadColor): Partial<Cell> | null {
  if (value === null || value === undefined) return null;
  const fa = readFormat(numFmt);
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    // Whole seconds: Excel's fractions of a day don't come out exactly.
    const v = Math.round(value.getTime() / 1000) / 86_400 + EPOCH;
    const format = isDateFormat(fa) ? fa : 'dd/mm/yyyy';
    return { v, m: formatNumber(format, v), ct: { fa: format, t: 'd' } };
  }
  if (typeof value === 'number') return { v: value, m: formatNumber(fa, value), ct: { fa, t: isDateFormat(fa) ? 'd' : 'n' } };
  if (typeof value === 'boolean') return { v: value, m: value ? 'TRUE' : 'FALSE', ct: { fa: 'General', t: 'b' } };
  if (typeof value === 'string') {
    // Only this kind of cell can show line breaks.
    if (value.includes('\n')) return { ct: { fa: 'General', t: 'inlineStr', s: [{ v: value }] }, tb: '2' };
    const isText = fa === '@' || value.startsWith('=');
    return value === '' ? null : { v: value, m: value, ct: isText ? { fa: '@', t: 's' } : { fa: 'General', t: 'g' } };
  }
  if ('error' in value) return { v: value.error, m: value.error, ct: { fa: 'General', t: 'e' } };
  if ('richText' in value) {
    return { ct: { fa: 'General', t: 'inlineStr', s: value.richText.map((part) => ({ ...readFont(part.font, color), v: part.text })) } };
  }
  if ('hyperlink' in value) return readValue(value.text as ExcelJS.CellValue, numFmt, color);
  if ('formula' in value || 'sharedFormula' in value) return readValue((value.result ?? null) as ExcelJS.CellValue, numFmt, color) ?? {};
  return null;
}

function readBorder(border: Partial<ExcelJS.Borders> | undefined, color: ReadColor): CellBorder | null {
  const lines = SIDES.flatMap(([side, name]) => {
    const style = BORDER_STYLES.indexOf(border?.[name]?.style);
    return style > 0 ? [[side, { style, color: color(border?.[name]?.color) ?? '#000000' }]] : [];
  });
  return lines.length > 0 ? Object.fromEntries(lines) : null;
}

function readFrozen(view: Partial<ExcelJS.WorksheetView> | undefined): Sheet['frozen'] {
  if (view?.state !== 'frozen') return undefined;
  const { xSplit = 0, ySplit = 0 } = view;
  const range = { row_focus: Math.max(0, ySplit - 1), column_focus: Math.max(0, xSplit - 1) };
  if (xSplit > 0 && ySplit > 0) return { type: 'rangeBoth', range };
  if (ySplit > 0) return { type: 'rangeRow', range };
  return xSplit > 0 ? { type: 'rangeColumn', range } : undefined;
}

function readWorksheet(worksheet: ExcelJS.Worksheet, index: number, color: ReadColor, count: (cells: number) => void): Sheet {
  const sheet = newSheet(worksheet.name);
  const celldata: CellWithRowAndCol[] = [];
  const config: Required<Pick<SheetConfig, 'merge' | 'rowlen' | 'columnlen' | 'rowhidden' | 'colhidden' | 'borderInfo' | 'customHeight' | 'customWidth'>> = {
    merge: {}, rowlen: {}, columnlen: {}, rowhidden: {}, colhidden: {}, borderInfo: [], customHeight: {}, customWidth: {},
  };
  const hyperlink: NonNullable<Sheet['hyperlink']> = {};
  const covered = new Map<string, { r: number; c: number }>();

  for (const range of (worksheet.model as unknown as { merges?: string[] }).merges ?? []) {
    const [from, to = from] = range.split(':');
    const start = worksheet.getCell(from);
    const end = worksheet.getCell(to);
    const [r, c] = [start.fullAddress.row - 1, start.fullAddress.col - 1];
    const [rs, cs] = [end.fullAddress.row - r, end.fullAddress.col - c];
    count(rs * cs);
    config.merge[`${r}_${c}`] = { r, c, rs, cs };
    for (let row = r; row < r + rs; row++) for (let column = c; column < c + cs; column++) covered.set(`${row}_${column}`, { r, c });
  }

  let rows = 0;
  let columns = 0;
  worksheet.eachRow((row, rowNumber) => {
    const r = rowNumber - 1;
    if (row.height) {
      config.rowlen[r] = Math.round((row.height * 4) / 3);
      config.customHeight[r] = 1;
    }
    if (row.hidden) config.rowhidden[r] = 0;
    row.eachCell((cell, columnNumber) => {
      const c = columnNumber - 1;
      count(1);
      const border = readBorder(cell.border, color);
      if (border) config.borderInfo.push({ rangeType: 'cell', value: { row_index: r, col_index: c, ...border } });
      const main = covered.get(`${r}_${c}`);
      if (main && (main.r !== r || main.c !== c)) {
        celldata.push({ r, c, v: { mc: main } });
        return;
      }
      const v = { ...readStyle(cell, color), ...readValue(cell.value, cell.numFmt, color) } as Cell;
      if (cell.formula) v.f = `=${cell.formula}`;
      if (main) v.mc = config.merge[`${r}_${c}`];
      if (cell.hyperlink && /^https?:\/\//i.test(cell.hyperlink)) {
        hyperlink[`${r}_${c}`] = { linkType: 'webpage', linkAddress: cell.hyperlink };
        Object.assign(v, { hl: { r, c, id: sheet.id }, fc: v.fc ?? '#0000ff', un: 1 });
      }
      if (Object.keys(v).length === 0) return;
      celldata.push({ r, c, v });
      rows = Math.max(rows, rowNumber);
      columns = Math.max(columns, columnNumber);
    });
  });
  (worksheet.columns ?? []).forEach((column, c) => {
    if (column.width && c < Math.max(columns, NEW_COLUMNS)) {
      config.columnlen[c] = widthToPixels(column.width);
      config.customWidth[c] = 1;
    }
    if (column.hidden) config.colhidden[c] = 0;
  });

  const view = worksheet.views?.[0];
  const frozen = readFrozen(view);
  const tab = color((worksheet.properties as { tabColor?: Partial<ExcelJS.Color> }).tabColor);
  return {
    ...sheet,
    order: index,
    row: Math.max(NEW_ROWS, rows),
    column: Math.max(NEW_COLUMNS, columns),
    config,
    celldata,
    ...(worksheet.state && worksheet.state !== 'visible' ? { hide: 1 } : {}),
    ...(tab ? { color: tab } : {}),
    ...(frozen ? { frozen } : {}),
    ...(view?.showGridLines === false ? { showGridLines: false } : {}),
    ...(Object.keys(hyperlink).length > 0 ? { hyperlink } : {}),
  };
}

export async function readXlsx(data: ArrayBuffer): Promise<SheetContent> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(data);
  const color = colorReader(workbook);
  let total = 0;
  const count = (cells: number) => {
    total += cells;
    if (total > MAX_CELLS) throw new TooManyCellsError();
  };
  const sheets = workbook.worksheets.map((worksheet, i) => readWorksheet(worksheet, i, color, count));
  if (sheets.length === 0) throw new Error('There are no sheets in this file.');
  const open = sheets[workbook.views?.[0]?.activeTab ?? 0];
  (open && !open.hide ? open : (sheets.find((sheet) => !sheet.hide) ?? sheets[0])).status = 1;
  return { sheets };
}

// ---------------------------------------------------------------- writing

function writeColor(color: unknown): { argb: string } | undefined {
  if (typeof color !== 'string') return undefined;
  const hex = /^#([0-9a-f]{6})$/i.exec(color)?.[1] ?? /^#([0-9a-f]{3})$/i.exec(color)?.[1].replace(/./g, '$&$&');
  if (hex) return { argb: `FF${hex.toUpperCase()}` };
  const rgb = /^rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(color);
  return rgb ? { argb: `FF${rgb.slice(1).map((part) => Math.min(255, Number(part)).toString(16).padStart(2, '0')).join('').toUpperCase()}` } : undefined;
}

/** FortuneSheet's own font numbers mean fonts Excel may not have. */
const writeFont = (style: TextPart): Partial<ExcelJS.Font> => {
  const color = writeColor(style.fc);
  return {
    name: typeof style.ff === 'string' && !/^\d*$/.test(style.ff) ? style.ff : 'Arial',
    size: Number(style.fs) || 10,
    ...(style.bl ? { bold: true } : {}),
    ...(style.it ? { italic: true } : {}),
    ...(style.un ? { underline: true } : {}),
    ...(style.cl ? { strike: true } : {}),
    ...(color ? { color } : {}),
  };
};

/** Excel writes months small; there, a capital M is only part of AM/PM. */
const writeFormat = (format: string) =>
  format.replace(/"[^"]*"|\[[^\]]*\]|AM\/PM|A\/P|M/g, (part) => (part === 'M' ? 'm' : part));

type PlainValue = string | number | boolean | ExcelJS.CellErrorValue | ExcelJS.CellRichTextValue | null;

function plainValue(cell: Cell): PlainValue {
  if (Array.isArray(cell.ct?.s)) {
    const parts = cell.ct.s as TextPart[];
    if (parts.length === 1) return String(parts[0].v ?? '');
    return { richText: parts.map((part) => ({ text: String(part.v ?? ''), font: writeFont({ ...cell, ...part }) })) };
  }
  const { v } = cell;
  if (v === undefined || v === null || v === '') return null;
  if (cell.ct?.t === 'e' && /^#(N\/A|REF!|NAME\?|DIV\/0!|NULL!|VALUE!|NUM!)$/.test(String(v))) return { error: v } as ExcelJS.CellErrorValue;
  if ((cell.ct?.t === 'n' || cell.ct?.t === 'd') && typeof v === 'string' && Number.isFinite(Number(v))) return Number(v);
  return v;
}

function writeCell(target: ExcelJS.Cell, cell: Cell, link: string | undefined) {
  const value = plainValue(cell);
  if (cell.f) {
    target.value = { formula: cell.f.replace(/^=/, ''), ...(value === null ? {} : { result: value }) } as ExcelJS.CellFormulaValue;
  } else if (link) {
    target.value = { text: cellText(cell) || link, hyperlink: link };
  } else if (value !== null) {
    target.value = value;
  }
  const format = cell.ct?.fa;
  if (format && format !== 'General') target.numFmt = writeFormat(format);
  target.font = writeFont(cell);
  const bg = writeColor(cell.bg);
  if (bg) target.fill = { type: 'pattern', pattern: 'solid', fgColor: bg };
  const horizontal = ({ 0: 'center', 1: 'left', 2: 'right' } as const)[Number(cell.ht ?? NaN)];
  const vertical = ({ 0: 'middle', 1: 'top', 2: 'bottom' } as const)[Number(cell.vt ?? NaN)];
  const wrap = String(cell.tb) === '2' || cellText(cell).includes('\n');
  if (horizontal || vertical || wrap) {
    target.alignment = { ...(horizontal ? { horizontal } : {}), ...(vertical ? { vertical } : {}), ...(wrap ? { wrapText: true } : {}) };
  }
}

interface BorderRange {
  rangeType: 'range';
  borderType: string;
  style: number | string;
  color: string;
  range: { row: number[]; column: number[] }[];
}
type BorderInfo = BorderRange | { rangeType: 'cell'; value: CellBorder & { row_index: number; col_index: number } };

/** Borders are kept as the steps they were drawn in. This gives what each cell ends up with. */
function cellBorders(steps: BorderInfo[]): Map<string, CellBorder> {
  const borders = new Map<string, CellBorder>();
  const set = (r: number, c: number, lines: CellBorder) => borders.set(`${r}_${c}`, { ...borders.get(`${r}_${c}`), ...lines });
  for (const step of steps) {
    if (step.rangeType === 'cell') {
      const { row_index: r, col_index: c, l, r: right, t, b } = step.value;
      set(r, c, { ...(l ? { l } : {}), ...(right ? { r: right } : {}), ...(t ? { t } : {}), ...(b ? { b } : {}) });
      continue;
    }
    if (step.rangeType !== 'range') continue;
    const line = step.borderType === 'border-none' ? null : { style: step.style, color: step.color };
    for (const { row: [top, bottom], column: [left, right] } of step.range) {
      for (let r = top; r <= bottom; r++) {
        for (let c = left; c <= right; c++) {
          const edges = { l: c === left, r: c === right, t: r === top, b: r === bottom };
          const has = (side: keyof typeof edges): boolean => {
            const across = side === 't' || side === 'b';
            switch (step.borderType) {
              case 'border-all': case 'border-none': return true;
              case 'border-outside': return edges[side];
              case 'border-inside': return !edges[side];
              case 'border-horizontal': return across && !edges[side];
              case 'border-vertical': return !across && !edges[side];
              case 'border-left': return side === 'l' && edges.l;
              case 'border-right': return side === 'r' && edges.r;
              case 'border-top': return side === 't' && edges.t;
              case 'border-bottom': return side === 'b' && edges.b;
              default: return false;
            }
          };
          set(r, c, Object.fromEntries((['l', 'r', 't', 'b'] as const).filter(has).map((side) => [side, line])));
        }
      }
    }
  }
  return borders;
}

function writeFrozen(frozen: Sheet['frozen']): { xSplit?: number; ySplit?: number } | null {
  if (!frozen) return null;
  const rows = (frozen.range?.row_focus ?? 0) + 1;
  const columns = (frozen.range?.column_focus ?? 0) + 1;
  switch (frozen.type) {
    case 'row': return { ySplit: 1 };
    case 'column': return { xSplit: 1 };
    case 'both': return { xSplit: 1, ySplit: 1 };
    case 'rangeRow': return { ySplit: rows };
    case 'rangeColumn': return { xSplit: columns };
    case 'rangeBoth': return { xSplit: columns, ySplit: rows };
    default: return null;
  }
}

/** Excel allows 31 characters, some not at all, and no name twice. */
function sheetName(name: string, taken: Set<string>): string {
  const base = name.replace(/[[\]:*?/\\]/g, ' ').replace(/^'+|'+$/g, '').trim() || 'Sheet';
  let result = base.slice(0, 31);
  for (let i = 2; taken.has(result.toLowerCase()); i++) result = `${base.slice(0, 31 - ` (${i})`.length)} (${i})`;
  taken.add(result.toLowerCase());
  return result;
}

export async function writeXlsx({ sheets }: SheetContent): Promise<ArrayBuffer> {
  const workbook = new ExcelJS.Workbook();
  const taken = new Set<string>();
  for (const sheet of sheets) {
    const frozen = writeFrozen(sheet.frozen);
    const worksheet = workbook.addWorksheet(sheetName(sheet.name, taken), {
      state: sheet.hide ? 'hidden' : 'visible',
      views: [{ showGridLines: sheet.showGridLines !== false && sheet.showGridLines !== 0, ...(frozen ? { state: 'frozen', ...frozen } : { state: 'normal' }) }],
      ...(writeColor(sheet.color) ? { properties: { tabColor: writeColor(sheet.color) as ExcelJS.Color } } : {}),
    });
    const { merge = {}, rowlen = {}, columnlen = {}, rowhidden = {}, colhidden = {}, borderInfo = [] } = sheet.config ?? {};
    Object.entries(columnlen).forEach(([c, pixels]) => (worksheet.getColumn(Number(c) + 1).width = pixelsToWidth(Number(pixels))));
    Object.entries(rowlen).forEach(([r, pixels]) => (worksheet.getRow(Number(r) + 1).height = Number(pixels) * 0.75));
    Object.keys(colhidden).forEach((c) => (worksheet.getColumn(Number(c) + 1).hidden = true));
    Object.keys(rowhidden).forEach((r) => (worksheet.getRow(Number(r) + 1).hidden = true));
    for (const { r, c, v } of sheet.celldata ?? []) {
      // The other cells of a merged one hold nothing.
      if (!v || (v.mc && v.mc.rs === undefined)) continue;
      const link = sheet.hyperlink?.[`${r}_${c}`];
      const address = link?.linkType === 'webpage' ? (/^https?:\/\//i.test(link.linkAddress) ? link.linkAddress : `https://${link.linkAddress}`) : undefined;
      writeCell(worksheet.getCell(r + 1, c + 1), v, address);
    }
    for (const { r, c, rs, cs } of Object.values(merge)) worksheet.mergeCells(r + 1, c + 1, r + rs, c + cs);
    for (const [key, lines] of cellBorders(borderInfo as BorderInfo[])) {
      const [r, c] = key.split('_').map(Number);
      const border = Object.fromEntries(
        SIDES.flatMap(([side, name]) => {
          const style = BORDER_STYLES[Number(lines[side]?.style)];
          return style ? [[name, { style, color: writeColor(lines[side]?.color) ?? { argb: 'FF000000' } }]] : [];
        }),
      );
      if (Object.keys(border).length > 0) worksheet.getCell(r + 1, c + 1).border = border;
    }
  }
  const open = sheets.findIndex((sheet) => sheet.status === 1);
  workbook.views = [{ x: 0, y: 0, width: 20_000, height: 12_000, firstSheet: 0, activeTab: Math.max(0, open), visibility: 'visible' }];
  return (await workbook.xlsx.writeBuffer()) as ArrayBuffer;
}
