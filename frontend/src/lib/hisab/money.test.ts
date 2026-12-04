import { describe, expect, it } from 'vitest';
import { amountInputValue, formatINR, formatPercent, formatUnits, parseAmount } from './money';

describe('formatINR', () => {
  it('groups the Indian way and hides zero paise', () => {
    expect(formatINR(12450050)).toBe('₹1,24,500.50');
    expect(formatINR(45000)).toBe('₹450');
    expect(formatINR(5)).toBe('₹0.05');
    expect(formatINR(0)).toBe('₹0');
  });

  it('signs amounts', () => {
    expect(formatINR(-45000)).toBe('−₹450');
    expect(formatINR(45000, { sign: 'always' })).toBe('+₹450');
    expect(formatINR(-45000, { sign: 'never' })).toBe('₹450');
  });

  it('compacts lakhs and crores', () => {
    expect(formatINR(18_40_000_00, { compact: true })).toBe('₹18.4L');
    expect(formatINR(1_00_000_00, { compact: true })).toBe('₹1L');
    expect(formatINR(1_20_00_000_00, { compact: true })).toBe('₹1.2Cr');
    expect(formatINR(45050, { compact: true })).toBe('₹451');
    expect(formatINR(-18_40_000_00, { compact: true })).toBe('−₹18.4L');
  });
});

describe('parseAmount', () => {
  it('reads plain, grouped and decimal amounts', () => {
    expect(parseAmount('450')).toBe(45000);
    expect(parseAmount('450.5')).toBe(45050);
    expect(parseAmount('1,24,500.50')).toBe(12450050);
    expect(parseAmount('₹ 99')).toBe(9900);
    expect(parseAmount('.5')).toBe(50);
    expect(parseAmount('0.05')).toBe(5);
    expect(parseAmount('999999999.99')).toBe(99999999999);
  });

  it('rejects anything that is not a valid amount', () => {
    for (const text of ['', '.', 'abc', '1.234', '1.2.3', '0', '-5', '1000000000', '12a']) {
      expect(parseAmount(text), text).toBeNull();
    }
  });

  it('allows zero and negatives when asked', () => {
    expect(parseAmount('0', { allowZero: true })).toBe(0);
    expect(parseAmount('-1,500', { allowNegative: true })).toBe(-150000);
    expect(parseAmount('−20', { allowNegative: true })).toBe(-2000);
  });
});

describe('amountInputValue', () => {
  it('round-trips with parseAmount', () => {
    expect(amountInputValue(45000)).toBe('450');
    expect(amountInputValue(45050)).toBe('450.50');
    expect(amountInputValue(5)).toBe('0.05');
    expect(amountInputValue(-150000)).toBe('-1500');
    for (const paise of [1, 99, 100, 45050, 12450050]) expect(parseAmount(amountInputValue(paise))).toBe(paise);
  });
});

describe('number formats', () => {
  it('shows MF units to 3 decimals and others up to 4', () => {
    expect(formatUnits(1234.5, 'units')).toBe('1,234.500');
    expect(formatUnits(10, 'shares')).toBe('10');
    expect(formatUnits(2.12345, 'g')).toBe('2.1235');
  });

  it('formats ratios as percentages', () => {
    expect(formatPercent(0.1234)).toBe('+12.3%');
    expect(formatPercent(-0.05)).toBe('−5.0%');
    expect(formatPercent(null)).toBe('—');
  });
});
