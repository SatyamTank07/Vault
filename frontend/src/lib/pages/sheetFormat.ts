/** Number formats FortuneSheet can't show, written the way Excel writes them. */

/** Lakhs and crores: 12,34,567. */
const INDIAN = /[#0]+(?:,[#0]{2})+,[#0]{3}/;
export const RUPEES = '"₹"#,##,##0.00';

/** Numbers and dates stand on the right. FortuneSheet keeps some numbers as text. */
export const isNumber = (cell: { v?: unknown; ct?: { t?: string } } | null | undefined): boolean =>
  typeof cell?.v === 'number' || ((cell?.ct?.t === 'n' || cell?.ct?.t === 'd') && Number.isFinite(Number(cell.v ?? NaN)));

/** The first and last row of the table around a row: up and down until a row without anything in these columns. */
export function tableRows(data: readonly (readonly ({ v?: unknown; f?: string } | null)[])[], row: number, from: number, to: number): [number, number] {
  const used = (r: number) => data[r]?.slice(from, to + 1).some((cell) => cell?.f || (cell?.v ?? '') !== '') ?? false;
  let first = row;
  let last = row;
  while (used(first - 1)) first -= 1;
  while (used(last + 1)) last += 1;
  return [first, last];
}

type Format = (format: string, value: unknown) => string;

/** 1,234,567 → 12,34,567 */
const regroup = (text: string) =>
  text.replace(/\d{1,3}(?:,\d{3})+/, (digits) => {
    const plain = digits.replace(/,/g, '');
    return `${plain.slice(0, -3).replace(/\B(?=(\d{2})+$)/g, ',')},${plain.slice(-3)}`;
  });

/** Format a value, with Indian grouping when the format asks for it. An unknown format shows the plain value. */
export function formatWith(format: Format, code: string, value: unknown): string {
  try {
    // The library also uses numbers for some built-in formats.
    if (typeof code !== 'string') return format(code, value);
    // A format has parts for positive and negative numbers, so there can be several.
    const western = code.replace(new RegExp(INDIAN, 'g'), '#,##0').replace(/(^|[^#0,])#{2,},##0/g, '$1#,##0');
    const text = format(western, value);
    return INDIAN.test(code) ? regroup(text) : text;
  } catch {
    return value === undefined || value === null ? '' : String(value);
  }
}

export interface ReadNumber {
  v: number;
  /** The number format it was written in. */
  fa: string;
}

/** What FortuneSheet's own reading of typed text misses: 1,25,000 and ₹1,250 would stay text. */
export function readAmount(format: Format, typed: unknown): [string, { fa: string; t: string }, number] | null {
  const number = typeof typed === 'string' && /[₹,]/.test(typed) ? readNumber(typed) : null;
  return number && [formatWith(format, number.fa, number.v), { fa: number.fa, t: 'n' }, number.v];
}

/** A number as people write it: 1250, 1,250.50, 1,25,000, ₹1,250, 45%. Null for anything else, like 007. */
export function readNumber(text: string): ReadNumber | null {
  const match = /^(-?)(₹ ?)?(-?)(\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})*,\d{3}|0|[1-9]\d*)(\.\d+)?(%?)$/.exec(text.trim());
  if (!match) return null;
  const [, sign, rupee, innerSign, whole, decimals = '', percent] = match;
  if ((sign && innerSign) || (rupee && percent)) return null;
  const digits = whole.replace(/,/g, '');
  // More digits than a number holds exactly, such as an account number, stay text.
  if ((digits + decimals).replace('.', '').length > 15) return null;
  const value = Number(`${sign || innerSign}${digits}${decimals}`);
  const zeros = decimals ? `.${'0'.repeat(decimals.length - 1)}` : '';
  if (percent) return { v: Number((value / 100).toPrecision(15)), fa: `0${zeros}%` };
  if (rupee) return { v: value, fa: `"₹"#,##,##0${zeros}` };
  if (!whole.includes(',')) return { v: value, fa: 'General' };
  return { v: value, fa: `${/,\d{2},/.test(whole) ? '#,##,##0' : '#,##0'}${zeros}` };
}
