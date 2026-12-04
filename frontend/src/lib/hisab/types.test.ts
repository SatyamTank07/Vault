import { describe, expect, it } from 'vitest';
import { parseRecord, stamp, type Account } from './types';

describe('parseRecord', () => {
  const account = {
    name: 'HDFC',
    type: 'bank',
    opening_balance: 5000000,
    opening_date: '2026-01-01',
    statement_day: null,
    due_day: null,
    icon: null,
    archived: false,
    created_at: 'x',
    updated_at: 'y',
  };

  it('accepts a valid record and takes the id from the row', () => {
    expect(parseRecord('account', 'row-id', { ...account, id: 'other' })).toEqual({ ...account, id: 'row-id' });
  });

  it('fills fields missing from older records', () => {
    const older: Record<string, unknown> = { ...account };
    delete older.archived;
    delete older.icon;
    expect(parseRecord('account', 'a', older)).toMatchObject({ archived: false, icon: null });
  });

  it('rejects wrong types and values', () => {
    expect(parseRecord('account', 'a', { ...account, type: 'loan' })).toBeNull();
    expect(parseRecord('account', 'a', { ...account, opening_balance: 10.5 })).toBeNull();
    expect(parseRecord('account', 'a', { ...account, opening_date: '1/1/2026' })).toBeNull();
    expect(parseRecord('account', 'a', { ...account, statement_day: 32 })).toBeNull();
    expect(parseRecord('account', 'a', 'not an object')).toBeNull();
  });

  it('rejects negative entry amounts', () => {
    const entry = { type: 'expense', date: '2026-01-02', amount: -5, account_id: 'a', category_id: 'c' };
    expect(parseRecord('entry', 'e', entry)).toBeNull();
    expect(parseRecord('entry', 'e', { ...entry, amount: 5 })).toMatchObject({ tags: [], note: '', holding_id: null });
  });

  it('checks a rule template against what the rule makes', () => {
    const rule = {
      name: 'SIP',
      makes: 'trade',
      template: { holding_id: 'h', amount: 500000, funding_account_id: 'a' },
      frequency: 'monthly',
      interval: 1,
      start_date: '2026-01-05',
    };
    expect(parseRecord('rule', 'r', rule)).toMatchObject({ template: { charges: 0 }, skipped: [], auto_post: false });
    expect(parseRecord('rule', 'r', { ...rule, makes: 'entry' })).toBeNull();
    expect(parseRecord('rule', 'r', { ...rule, interval: 0 })).toBeNull();
  });
});

describe('stamp', () => {
  it('sets both timestamps on a new record and keeps created_at on an edit', () => {
    const fresh = stamp<Account>({ id: 'a' } as Account, '2026-12-04T00:00:00.000Z');
    expect(fresh.created_at).toBe('2026-12-04T00:00:00.000Z');
    const edited = stamp<Account>(fresh, '2026-12-05T00:00:00.000Z');
    expect(edited).toMatchObject({ created_at: '2026-12-04T00:00:00.000Z', updated_at: '2026-12-05T00:00:00.000Z' });
  });
});
