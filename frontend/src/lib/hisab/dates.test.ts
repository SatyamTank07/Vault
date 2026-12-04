import { describe, expect, it } from 'vitest';
import {
  addDays,
  addMonths,
  clampedDate,
  daysBetween,
  daysLeftInMonth,
  financialYear,
  formatDay,
  formatMonth,
  formatShortDate,
  monthEnd,
  shiftMonths,
} from './dates';

describe('date arithmetic', () => {
  it('adds days across months and leap years', () => {
    expect(addDays('2026-02-28', 1)).toBe('2026-03-01');
    expect(addDays('2024-02-28', 1)).toBe('2024-02-29');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
  });

  it('counts days between dates', () => {
    expect(daysBetween('2026-01-01', '2027-01-01')).toBe(365);
    expect(daysBetween('2024-01-01', '2025-01-01')).toBe(366);
    expect(daysBetween('2026-03-10', '2026-03-01')).toBe(-9);
  });

  it('clamps the day to the end of shorter months', () => {
    expect(shiftMonths('2026-01-31', 1, 31)).toBe('2026-02-28');
    expect(shiftMonths('2024-01-31', 1, 31)).toBe('2024-02-29');
    expect(shiftMonths('2026-01-31', 2, 31)).toBe('2026-03-31');
    expect(shiftMonths('2026-11-15', 3, 15)).toBe('2027-02-15');
    expect(shiftMonths('2024-02-29', 12, 29)).toBe('2025-02-28');
  });

  it('rolls months outside 1–12 into other years', () => {
    expect(clampedDate(2026, 13, 5)).toBe('2027-01-05');
    expect(clampedDate(2026, 0, 31)).toBe('2025-12-31');
  });

  it('works with months', () => {
    expect(monthEnd('2026-02')).toBe('2026-02-28');
    expect(monthEnd('2024-02')).toBe('2024-02-29');
    expect(addMonths('2026-01', -1)).toBe('2025-12');
    expect(addMonths('2026-12', 1)).toBe('2027-01');
    expect(addMonths('2026-05', -17)).toBe('2024-12');
    expect(daysLeftInMonth('2026-12-04')).toBe(28);
  });

  it('finds the Indian financial year', () => {
    expect(financialYear('2026-03-31')).toEqual({ start: '2025-04-01', end: '2026-03-31' });
    expect(financialYear('2026-04-01')).toEqual({ start: '2026-04-01', end: '2027-03-31' });
  });
});

describe('date display', () => {
  it('formats in en-IN without shifting the day', () => {
    expect(formatDay('2026-12-04')).toBe('Fri, 4 Dec');
    expect(formatShortDate('2026-01-01')).toBe('1 Jan');
    expect(formatMonth('2026-12')).toBe('December 2026');
  });
});
