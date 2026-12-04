import { describe, expect, it } from 'vitest';
import { occurrenceId } from './ids';
import {
  autoPostCandidates,
  buildOccurrence,
  dueItems,
  nextOccurrence,
  occurrenceDates,
  withSkipped,
} from './recurring';
import { account, bookWith, entry, entryRule, holding, price, trade, tradeRule } from './testkit';

const USER = 'user-1';
const NOW = '2026-12-04T10:00:00.000Z';

describe('occurrenceDates', () => {
  it('keeps the day of month, clamped to shorter months', () => {
    const rule = entryRule({ start_date: '2026-01-31' });
    expect(occurrenceDates(rule, '2026-05-31')).toEqual([
      '2026-01-31',
      '2026-02-28',
      '2026-03-31',
      '2026-04-30',
      '2026-05-31',
    ]);
  });

  it('steps weeks and years by the interval and stops at the end date', () => {
    expect(occurrenceDates(entryRule({ frequency: 'weekly', interval: 2, start_date: '2026-01-01' }), '2026-02-01')).toEqual([
      '2026-01-01',
      '2026-01-15',
      '2026-01-29',
    ]);
    expect(occurrenceDates(entryRule({ frequency: 'yearly', start_date: '2024-02-29' }), '2027-12-31')).toEqual([
      '2024-02-29',
      '2025-02-28',
      '2026-02-28',
      '2027-02-28',
    ]);
    expect(occurrenceDates(entryRule({ start_date: '2026-01-05', end_date: '2026-03-04' }), '2026-12-31')).toEqual([
      '2026-01-05',
      '2026-02-05',
    ]);
  });
});

describe('dueItems', () => {
  const bank = account();
  const rent = entryRule({ name: 'Rent', start_date: '2026-10-05', template: { ...entryRule().template, account_id: bank.id } });

  it('lists pending dates up to three days ahead', () => {
    const book = bookWith({ accounts: [bank], rules: [rent] });
    expect(dueItems(book, USER, '2026-12-02').map((item) => item.date)).toEqual(['2026-10-05', '2026-11-05', '2026-12-05']);
    expect(dueItems(book, USER, '2026-12-01').map((item) => item.date)).toEqual(['2026-10-05', '2026-11-05']);
  });

  it('leaves out posted, skipped and deleted occurrences and paused rules', () => {
    const posted = entry({ id: occurrenceId(USER, rent.id, '2026-10-05') });
    const book = bookWith({
      accounts: [bank],
      rules: [{ ...rent, skipped: ['2026-11-05'] }],
      entries: [posted],
      deleted: [occurrenceId(USER, rent.id, '2026-12-05')],
    });
    expect(dueItems(book, USER, '2026-12-04')).toEqual([]);
    expect(dueItems(bookWith({ accounts: [bank], rules: [{ ...rent, paused: true }] }), USER, '2026-12-04')).toEqual([]);
  });

  it('adds a card bill while its statement is unpaid', () => {
    const card = account({ type: 'credit_card', opening_date: '2026-10-01', statement_day: 15, due_day: 5 });
    const book = bookWith({ accounts: [card], entries: [entry({ account_id: card.id, amount: 100000, date: '2026-11-10' })] });
    const [item] = dueItems(book, USER, '2026-12-04');
    expect(item).toMatchObject({ kind: 'card', date: '2026-12-05', account: card });
  });
});

describe('auto-post', () => {
  const bank = account();
  const fund = holding();

  it('posts pending dates up to today, and a SIP only once its fund has a price', () => {
    const rent = entryRule({ auto_post: true, start_date: '2026-11-05' });
    const sip = tradeRule({ auto_post: true, start_date: '2026-11-10', template: { ...tradeRule().template, holding_id: fund.id } });
    const asked = entryRule({ auto_post: false, start_date: '2026-11-05' });
    const noPrice = bookWith({ accounts: [bank], holdings: [fund], rules: [rent, sip, asked] });
    expect(autoPostCandidates(noPrice, USER, '2026-12-04').map((c) => [c.rule.id, c.date])).toEqual([
      [rent.id, '2026-11-05'],
    ]);

    const pricedLater = bookWith({
      accounts: [bank],
      holdings: [fund],
      rules: [rent, sip],
      prices: [price({ holding_id: fund.id, date: '2026-11-20', price: 50 })],
    });
    expect(autoPostCandidates(pricedLater, USER, '2026-12-04').map((c) => c.rule.id)).toEqual([rent.id]);

    const priced = bookWith({
      accounts: [bank],
      holdings: [fund],
      rules: [rent, sip],
      prices: [price({ holding_id: fund.id, date: '2026-11-01', price: 50 })],
    });
    expect(autoPostCandidates(priced, USER, '2026-12-04').map((c) => [c.rule.id, c.date])).toEqual([
      [rent.id, '2026-11-05'],
      [sip.id, '2026-11-10'],
    ]);
  });

  it('never posts again an occurrence that was posted and then deleted', () => {
    const rent = entryRule({ auto_post: true, start_date: '2026-11-05' });
    const book = bookWith({ accounts: [bank], rules: [rent], deleted: [occurrenceId(USER, rent.id, '2026-11-05')] });
    expect(autoPostCandidates(book, USER, '2026-12-04')).toEqual([]);
  });
});

describe('buildOccurrence', () => {
  it('copies an entry template onto the date', () => {
    const rule = entryRule({ name: 'Rent' });
    const occurrence = buildOccurrence(bookWith({}), rule, '2026-12-05', 'occ-1', NOW);
    expect(occurrence).toEqual({
      kind: 'entry',
      record: {
        ...rule.template,
        id: 'occ-1',
        date: '2026-12-05',
        note: 'Rent',
        holding_id: null,
        rule_id: rule.id,
        rule_date: '2026-12-05',
        created_at: NOW,
        updated_at: NOW,
      },
    });
  });

  it('buys SIP units at the NAV given, else the last price, to 3 decimals', () => {
    const fund = holding();
    const rule = tradeRule({ template: { holding_id: fund.id, amount: 500000, funding_account_id: 'bank', charges: 0 } });
    const book = bookWith({ holdings: [fund], trades: [trade({ holding_id: fund.id, units: 3, amount: 10000, date: '2026-01-01' })] });
    expect(buildOccurrence(book, rule, '2026-12-05', 'o', NOW, 52.3412)?.record).toMatchObject({ side: 'buy', units: 95.527 });
    expect(buildOccurrence(book, rule, '2026-12-05', 'o', NOW)?.record).toMatchObject({ units: 150 });
    expect(buildOccurrence(bookWith({ holdings: [fund] }), rule, '2026-12-05', 'o', NOW)).toBeNull();
  });
});

describe('rule helpers', () => {
  it('records skipped dates once, in order', () => {
    const rule = entryRule({ skipped: ['2026-11-05'] });
    expect(withSkipped(withSkipped(rule, '2026-10-05', NOW), '2026-10-05', NOW).skipped).toEqual(['2026-10-05', '2026-11-05']);
  });

  it('finds the next pending date, overdue ones first', () => {
    const rule = entryRule({ start_date: '2026-11-05' });
    expect(nextOccurrence(bookWith({}), USER, rule, '2026-12-04')).toBe('2026-11-05');
    expect(nextOccurrence(bookWith({}), USER, { ...rule, skipped: ['2026-11-05'] }, '2026-12-04')).toBe('2026-12-05');
    expect(nextOccurrence(bookWith({}), USER, { ...rule, end_date: '2026-11-30', skipped: ['2026-11-05'] }, '2026-12-04')).toBeNull();
    expect(nextOccurrence(bookWith({}), USER, { ...rule, skipped: ['2026-11-05', '2026-12-05'] }, '2026-12-04')).toBe('2027-01-05');
  });
});
