import { update, type Cell, type Sheet } from '@fortune-sheet/core';
import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { csvToSheet, parseCsv, sheetToCsv } from './convert/csv';
import { readXlsx, writeXlsx } from './convert/xlsx';
import { LiveSheets } from './liveSheets';
import { columnName, newSheet, parseSheets, savedSheet, sheetBlocks, forGrid } from './sheet';
import { formatWith, readNumber, RUPEES, tableRows } from './sheetFormat';
import type { Page } from './store';
import { searchPages } from './text';

const text = (v: string): Cell => ({ v, m: v, ct: { fa: 'General', t: 'g' } });
const number = (v: number, fa = 'General'): Cell => ({ v, m: String(v), ct: { fa, t: 'n' } });
const at = (sheet: Sheet, r: number, c: number) => sheet.celldata!.find((cell) => cell.r === r && cell.c === c)?.v;

describe('number formats', () => {
  it.each([
    [RUPEES, 1234567.5, '₹12,34,567.50'],
    [RUPEES, 1250, '₹1,250.00'],
    [RUPEES, -123456, '-₹1,23,456.00'],
    ['#,##,##0', 123456789, '12,34,56,789'],
    ['[$₹-4009]\\ #,##,##0.00;[Red]-[$₹-4009]\\ #,##,##0.00', 100000, '₹ 1,00,000.00'],
    ['[>=10000000]##\\,##\\,##\\,##0;[>=100000]##\\,##\\,##0;##,##0', 1234567, '12,34,567'],
    ['[>=10000000]##\\,##\\,##\\,##0;[>=100000]##\\,##\\,##0;##,##0', 1234, '1,234'],
    ['#,##0', 1234567, '1,234,567'],
    ['0.0%', 0.256, '25.6%'],
    ['dd/mm/yyyy', 46358, '02/12/2026'],
  ])('%s shows %d as %s', (format, value, shown) => expect(formatWith(update, format, value)).toBe(shown));

  it('shows the plain value for a format it does not know', () => expect(formatWith(update, '?#,?', 12)).toBe('12'));

  it.each([
    ['1250', 1250, 'General'], ['-12.5', -12.5, 'General'], ['1,250.50', 1250.5, '#,##0.00'], ['1,25,000', 125000, '#,##,##0'],
    ['₹1,250', 1250, '"₹"#,##,##0'], ['-₹50', -50, '"₹"#,##,##0'], ['45%', 0.45, '0%'], ['7.5%', 0.075, '0.0%'],
  ])('reads %s', (typed, v, fa) => expect(readNumber(typed)).toEqual({ v, fa }));

  it.each(['007', '1,2,3', '12,34', '98765432101234567', '1-2', '', 'Asha', '--5', '1.'])('leaves %s as text', (typed) =>
    expect(readNumber(typed)).toBeNull());
});

describe('the table around a cell', () => {
  const data = [[null, { v: 'Note' }], [null, null], [{ v: 'Item' }, null], [{ v: 0 }, null], [{ f: '=A4' }, null], [{ v: '' }, { v: 1 }]];

  it('goes to the next empty row', () => {
    expect(tableRows(data, 3, 0, 0)).toEqual([2, 4]);
    expect(tableRows(data, 5, 1, 1)).toEqual([5, 5]);
  });
});

describe('CSV', () => {
  it('reads quotes, line breaks inside them, and other separators', () => {
    expect(parseCsv('\uFEFFa,"b, ""c""",d\r\n"two\nlines",,x')).toEqual([['a', 'b, "c"', 'd'], ['two\nlines', '', 'x']]);
    expect(parseCsv('a;b\n1,5;2')).toEqual([['a', 'b'], ['1,5', '2']]);
  });

  it('keeps codes as text and never makes a formula', () => {
    const sheet = csvToSheet('007,1250,"1,25,000",2026-12-05,2026-13-05,=1+1', 'x');
    expect([0, 1, 2, 3, 4, 5].map((c) => at(sheet, 0, c)?.v)).toEqual(['007', 1250, 125000, 46361, '2026-13-05', '=1+1']);
    expect(at(sheet, 0, 5)?.f).toBeUndefined();
  });

  it('writes what it reads', () => {
    const csv = '\uFEFFItem,Qty,Note\r\n"Stay, 4 nights",4,"say ""hi"""\r\n,,\r\nTotal,2026-12-05,\r\n';
    expect(sheetToCsv(csvToSheet(csv, 'x'))).toBe(csv);
  });
});

describe('Excel', () => {
  const workbook = async () => {
    const book = new ExcelJS.Workbook();
    const sheet = book.addWorksheet('Trip costs', { views: [{ state: 'frozen', ySplit: 1 }] });
    sheet.getColumn(1).width = 18;
    sheet.getColumn(6).hidden = true;
    sheet.addRow(['Item', 'Qty', 'Rate', 'Total', 'Date']);
    const head = sheet.getCell('A1');
    head.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 12 };
    head.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF7C3AED' } };
    head.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    head.border = { bottom: { style: 'medium', color: { argb: 'FF112233' } }, left: { style: 'thin' } };
    sheet.addRow(['Stay', 2, 125000.5, { formula: 'B2*C2', result: 250001 }, new Date(Date.UTC(2026, 11, 2))]);
    sheet.addRow(['Food', 3, 900, { sharedFormula: 'D2', result: 2700 }, new Date(Date.UTC(2026, 11, 3, 14, 30))]);
    for (const row of [2, 3]) {
      sheet.getCell(`C${row}`).numFmt = '"₹"#,##,##0.00';
      sheet.getCell(`E${row}`).numFmt = 'dd-mmm-yyyy h:mm AM/PM';
    }
    sheet.getCell('A5').value = 'Merged';
    sheet.mergeCells('A5:C6');
    sheet.getCell('A7').value = 0.256;
    sheet.getCell('A7').numFmt = '0.0%';
    sheet.getCell('B7').value = true;
    sheet.getCell('C7').value = { formula: '1/0', result: { error: '#DIV/0!' } };
    sheet.getCell('D7').value = { formula: "'More things'!A1+1", result: 43 };
    sheet.getCell('E7').value = '007';
    sheet.getCell('A8').value = { richText: [{ font: { bold: true }, text: 'Bold ' }, { text: 'plain' }] };
    sheet.getCell('B8').value = { text: 'Site', hyperlink: 'https://example.com/a' };
    sheet.getCell('C8').value = { text: 'Bad', hyperlink: 'javascript:alert(1)' };
    sheet.getCell('D8').value = 'one\ntwo';
    book.addWorksheet('More things').getCell('A1').value = 42;
    book.addWorksheet('Hidden', { state: 'hidden' });
    return (await book.xlsx.writeBuffer()) as ArrayBuffer;
  };

  const check = ({ sheets }: { sheets: Sheet[] }) => {
    expect(sheets.map((sheet) => [sheet.name, sheet.hide ?? 0, sheet.status])).toEqual([['Trip costs', 0, 1], ['More things', 0, 0], ['Hidden', 1, 0]]);
    const [sheet] = sheets;
    expect(at(sheet, 0, 0)).toMatchObject({ v: 'Item', bl: 1, fc: '#ffffff', bg: '#7c3aed', fs: 12, ht: 0, vt: 0, tb: '2' });
    expect(at(sheet, 1, 1)).toMatchObject({ v: 2, ct: { t: 'n' } });
    expect(at(sheet, 1, 2)).toMatchObject({ v: 125000.5, m: '₹1,25,000.50' });
    expect(at(sheet, 1, 3)).toMatchObject({ v: 250001, f: '=B2*C2' });
    expect(at(sheet, 2, 3)).toMatchObject({ v: 2700, f: '=B3*C3' });
    expect(at(sheet, 2, 4)).toMatchObject({ m: '03-Dec-2026 2:30 PM', ct: { t: 'd' } });
    expect(sheet.config!.merge).toEqual({ '4_0': { r: 4, c: 0, rs: 2, cs: 3 } });
    expect(at(sheet, 5, 2)).toEqual({ mc: { r: 4, c: 0 } });
    expect(at(sheet, 6, 0)).toMatchObject({ v: 0.256, m: '25.6%' });
    expect(at(sheet, 6, 1)).toMatchObject({ v: true, m: 'TRUE' });
    expect(at(sheet, 6, 2)).toMatchObject({ v: '#DIV/0!', f: '=1/0' });
    expect(at(sheet, 6, 3)).toMatchObject({ v: 43, f: "='More things'!A1+1" });
    expect(at(sheet, 6, 4)).toMatchObject({ v: '007' });
    expect(at(sheet, 7, 0)!.ct!.s.map((part: Cell) => [part.v, part.bl ?? 0])).toEqual([['Bold ', 1], ['plain', 0]]);
    expect(sheet.hyperlink).toEqual({ '7_1': { linkType: 'webpage', linkAddress: 'https://example.com/a' } });
    expect(at(sheet, 7, 3)!.ct!.s[0].v).toBe('one\ntwo');
    expect(sheet.frozen).toEqual({ type: 'rangeRow', range: { row_focus: 0, column_focus: 0 } });
    expect(sheet.config!.columnlen![0]).toBe(131);
    expect(sheet.config!.colhidden).toEqual({ 5: 0 });
    expect(sheet.config!.borderInfo).toContainEqual({
      rangeType: 'cell',
      value: { row_index: 0, col_index: 0, l: { style: 1, color: '#000000' }, b: { style: 8, color: '#112233' } },
    });
  };

  it('reads a workbook', async () => check(await readXlsx(await workbook())));

  it('writes back what it read', async () => check(await readXlsx(await writeXlsx(parseSheets(await readXlsx(await workbook()))))));

  it('writes borders drawn in the grid, and names Excel accepts', async () => {
    const range = [{ row: [0, 1], column: [0, 1] }];
    const borderInfo = [
      { rangeType: 'range', borderType: 'border-outside', style: '1', color: '#000', range },
      { rangeType: 'range', borderType: 'border-none', style: '1', color: '#000', range: [{ row: [1, 1], column: [1, 1] }] },
    ];
    const name = 'A/very:long*name?that[Excel]does\\not accept at all';
    const sheets = [{ ...newSheet(name), config: { borderInfo } }, { ...newSheet(name), order: 1 }];
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(await writeXlsx({ sheets }));
    const [first, second] = book.worksheets;
    expect(Object.keys(first.getCell('A1').border)).toEqual(['left', 'top']);
    expect(first.getCell('B2').border ?? {}).toEqual({});
    expect(first.name.length).toBeLessThanOrEqual(31);
    expect(second.name).not.toBe(first.name);
  });
});

describe('sheet pages', () => {
  const content = { sheets: [{ ...newSheet('Costs', 'a'), celldata: [{ r: 1, c: 0, v: text('Stay in Palolem') }, { r: 1, c: 27, v: number(4) }] }] };

  it('turns anything unreadable into one empty sheet', () => {
    for (const raw of [undefined, 'x', { sheets: [] }, { sheets: 'x' }]) expect(parseSheets(raw).sheets).toHaveLength(1);
    const far = { sheets: [{ celldata: [{ r: 1e9, c: 0, v: { v: 1 } }, { r: 'x' }] }] };
    expect(parseSheets(far).sheets[0].celldata).toEqual([]);
  });

  it('saves only filled cells', () => {
    const data = [[text('a'), null, { v: undefined, m: '' }], [null, null, { bg: '#fff' }]] as Sheet['data'];
    const saved = savedSheet({ ...newSheet('x', 'x'), data, calcChain: [{}], luckysheet_select_save: [] });
    expect(saved.celldata).toEqual([{ r: 0, c: 0, v: text('a') }, { r: 1, c: 2, v: { bg: '#fff' } }]);
    expect(saved).toMatchObject({ row: 2, column: 3 });
    expect(saved).not.toHaveProperty('calcChain');
    expect(saved).not.toHaveProperty('data');
  });

  it('lists the formulas again', () => {
    const sheet = { ...newSheet('x', 'x'), celldata: [{ r: 0, c: 1, v: { f: '=A1' } }, { r: 0, c: 0, v: number(1) }] };
    expect(forGrid([sheet])[0].calcChain).toEqual([{ r: 0, c: 1, id: 'x' }]);
  });

  it('names the cell a word was found in', () => {
    const page = { id: 'p', title: 'Trip', edited_at: '' } as Page;
    const [hit] = searchPages([page], () => sheetBlocks(content), 'palolem');
    expect(hit).toMatchObject({ line: 'Stay in Palolem', where: 'Cell A2' });
    expect(sheetBlocks(content)[0].cells![1].at).toBe('AB2');
    expect(['A', 'Z', 'AA', 'AZ', 'BA', 'ZZ', 'AAA'].map((_, i) => columnName([0, 25, 26, 51, 52, 701, 702][i]))).toEqual(['A', 'Z', 'AA', 'AZ', 'BA', 'ZZ', 'AAA']);
  });

  it('tells a change from looking around', () => {
    const live = new LiveSheets(content);
    const shown = { ...content.sheets[0], data: [[text('a')]] };
    expect(live.update([shown])).toBe(false);
    expect(live.update([{ ...shown, status: 0, luckysheet_select_save: [], calcChain: [] }])).toBe(false);
    expect(live.update([{ ...shown, data: [[text('b')]] }])).toBe(true);
    expect(live.update([{ ...shown, data: shown.data, config: { rowlen: { 0: 40 } } }])).toBe(true);
  });

  it('includes a cell that is still being typed', () => {
    const live = new LiveSheets(undefined);
    live.update([{ ...newSheet('x', 'x'), data: [[{ ...number(5, '0.00'), bl: 1 }, null]] }]);
    live.type({ sheetId: 'x', r: 0, c: 0 }, '1');
    live.type({ sheetId: 'x', r: 9, c: 9 }, '12');
    expect(live.read().sheets[0].celldata).toEqual([{ r: 0, c: 0, v: { bl: 1, v: 12, m: '12.00', ct: { fa: '0.00', t: 'n' } } }]);
    live.type({ sheetId: 'x', r: 0, c: 0 }, '=A2+1');
    expect(live.read().sheets[0].celldata![0].v).toEqual({ bl: 1, f: '=A2+1' });
    live.stopTyping();
    expect(live.read().sheets[0].celldata![0].v).toMatchObject({ v: 5 });
  });
});
