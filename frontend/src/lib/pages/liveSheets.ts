import type { Cell, Sheet } from '@fortune-sheet/core';
import { formatNumber } from './formatNumber';
import { parseSheets, sameSheets, savedSheet, type SheetContent } from './sheet';
import { readNumber } from './sheetFormat';

interface Typing {
  sheetId: string;
  r: number;
  c: number;
  text: string;
}

/** A cell as it would be after pressing Enter. A formula gets its result when the page is next opened. */
function typedCell(before: Cell | null | undefined, text: string): Cell | null {
  const { ct, ...style } = before ?? {};
  for (const key of ['f', 'v', 'm'] as const) delete style[key];
  if (text.trim() === '') return Object.keys(style).length > 0 ? style : null;
  if (/^=./.test(text)) return { ...style, f: text };
  const number = ct?.fa === '@' ? null : readNumber(text);
  if (number) {
    const fa = number.fa === 'General' && ct?.t === 'n' && ct.fa ? ct.fa : number.fa;
    return { ...style, v: number.v, m: formatNumber(fa, number.v), ct: { fa, t: 'n' } };
  }
  return { ...style, v: text, m: text, ct: { fa: ct?.fa === '@' ? '@' : 'General', t: ct?.fa === '@' ? 's' : 'g' } };
}

/** The sheets on screen, as they would be saved. It goes on working after the grid is gone. */
export class LiveSheets {
  private sheets: readonly Sheet[];
  /** False until the grid has shown the sheets once. */
  private shown = false;
  /** The sheet that is open. */
  private open: string | undefined;
  /** The cell being typed in: the grid only takes it over on Enter. */
  private typing: Typing | null = null;

  constructor(content: unknown) {
    this.sheets = parseSheets(content).sheets;
  }

  /** Take over what the grid holds. True when something was changed, not just selected or looked at. */
  update(sheets: readonly Sheet[]): boolean {
    const changed = this.shown && !sameSheets(this.sheets, sheets);
    this.sheets = sheets;
    this.shown = true;
    if (changed) this.typing = null;
    return changed;
  }

  /** Another device's version, or a repaired one, is about to be put on the grid. */
  replace(content: unknown): SheetContent {
    const parsed = parseSheets(content);
    this.sheets = parsed.sheets;
    this.shown = false;
    this.typing = null;
    return parsed;
  }

  /** FortuneSheet doesn't write down which sheet is open, but a CSV file is made of that one. */
  show(sheetId: string) {
    this.open = sheetId;
  }

  get isTyping() {
    return this.typing !== null;
  }

  /** `cell`: where typing began. It stays there while a formula's cells are being picked. */
  type(cell: { sheetId: string; r: number; c: number }, text: string) {
    this.typing = this.typing ? { ...this.typing, text } : { ...cell, text };
  }

  stopTyping() {
    this.typing = null;
  }

  read(): SheetContent {
    const known = this.sheets.some((sheet) => sheet.id === this.open);
    const sheets = this.sheets.map((sheet) => savedSheet(known ? { ...sheet, status: sheet.id === this.open ? 1 : 0 } : sheet));
    const { typing } = this;
    const sheet = typing && sheets.find((one) => one.id === typing.sheetId);
    if (typing && sheet) {
      const others = sheet.celldata!.filter(({ r, c }) => r !== typing.r || c !== typing.c);
      const before = sheet.celldata!.find(({ r, c }) => r === typing.r && c === typing.c)?.v;
      const cell = typedCell(before, typing.text);
      sheet.celldata = cell ? [...others, { r: typing.r, c: typing.c, v: cell }] : others;
    }
    return { sheets };
  }
}
