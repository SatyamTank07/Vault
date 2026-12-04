import { MAX_PAISE, type Paise, type UnitLabel } from './types';

/** Money is integer paise everywhere; these helpers turn it into text and back. */

const MINUS = '−';
const PAISE_PER_LAKH = 1_00_000_00;
const PAISE_PER_CRORE = 1_00_00_000_00;

const withPaise = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const wholeRupees = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });
const oneDecimal = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 1 });

export interface FormatOptions {
  /** 'auto': − on negatives only. 'always': + on positives too. 'never': no sign. */
  sign?: 'auto' | 'always' | 'never';
  /** Whole rupees, and ₹18.4L / ₹1.2Cr for big amounts (small tiles on phones). */
  compact?: boolean;
}

/** ₹1,24,500.50 (paise hidden when zero), −₹450, +₹450. */
export function formatINR(paise: Paise, { sign = 'auto', compact = false }: FormatOptions = {}): string {
  const abs = Math.abs(paise);
  let body: string;
  if (compact && abs >= PAISE_PER_CRORE) body = `${oneDecimal.format(abs / PAISE_PER_CRORE)}Cr`;
  else if (compact && abs >= PAISE_PER_LAKH) body = `${oneDecimal.format(abs / PAISE_PER_LAKH)}L`;
  else if (compact) body = wholeRupees.format(Math.round(abs / 100));
  else if (abs % 100 === 0) body = wholeRupees.format(abs / 100);
  else body = withPaise.format(abs / 100);
  const prefix = paise < 0 && sign !== 'never' ? MINUS : paise > 0 && sign === 'always' ? '+' : '';
  return `${prefix}₹${body}`;
}

const AMOUNT_RE = /^(\d*)(?:\.(\d{0,2}))?$/;

/**
 * Parse a typed amount ("1,24,500.50", "₹ 450", ".5"). Returns paise, or null when the text
 * isn't an amount, has more than 2 decimals, or is out of range (> 0 and ≤ ₹99,99,99,999.99
 * unless zero or negative amounts are allowed).
 */
export function parseAmount(text: string, { allowZero = false, allowNegative = false } = {}): Paise | null {
  let cleaned = text.replace(/[₹,\s]/g, '');
  let negative = false;
  if (allowNegative && (cleaned.startsWith('-') || cleaned.startsWith(MINUS))) {
    negative = true;
    cleaned = cleaned.slice(1);
  }
  const match = AMOUNT_RE.exec(cleaned);
  if (!match || cleaned === '' || cleaned === '.') return null;
  const paise = Number(match[1] || '0') * 100 + Number((match[2] ?? '').padEnd(2, '0'));
  if (!Number.isSafeInteger(paise) || paise > MAX_PAISE) return null;
  if (paise === 0) return allowZero ? 0 : null;
  return negative ? -paise : paise;
}

/** Paise as text for an input box: "450", "450.50", "-1500". */
export function amountInputValue(paise: Paise): string {
  const abs = Math.abs(paise);
  const rupees = Math.floor(abs / 100);
  const rest = abs % 100;
  const text = rest === 0 ? String(rupees) : `${rupees}.${String(rest).padStart(2, '0')}`;
  return paise < 0 ? `-${text}` : text;
}

/** Round away float noise in unit counts. */
export const round6 = (value: number) => Math.round(value * 1e6) / 1e6;
/** Units bought by a SIP instalment are kept to 3 decimals, as fund houses do. */
export const round3 = (value: number) => Math.round(value * 1e3) / 1e3;

const unitFormats = {
  units: new Intl.NumberFormat('en-IN', { minimumFractionDigits: 3, maximumFractionDigits: 3 }),
  other: new Intl.NumberFormat('en-IN', { maximumFractionDigits: 4 }),
};
const priceFormat = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 4 });

/** Mutual fund units to 3 decimals; shares and grams up to 4. */
export function formatUnits(units: number, label: UnitLabel | null): string {
  return (label === 'units' ? unitFormats.units : unitFormats.other).format(units);
}

/** A per-unit price in rupees: ₹52.3412. */
export function formatPrice(price: number): string {
  return `₹${priceFormat.format(price)}`;
}

/** 0.1234 → "+12.3%"; null → "—". */
export function formatPercent(ratio: number | null, { sign = true } = {}): string {
  if (ratio === null || !Number.isFinite(ratio)) return '—';
  const prefix = ratio < 0 ? MINUS : sign && ratio > 0 ? '+' : '';
  return `${prefix}${Math.abs(ratio * 100).toFixed(1)}%`;
}
