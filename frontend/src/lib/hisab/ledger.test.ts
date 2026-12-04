import { describe, expect, it } from 'vitest';
import {
  balance,
  budgetView,
  cardStatement,
  leftPerDay,
  limitFor,
  monthlySeries,
  monthTotals,
  netWorth,
  netWorthSeries,
  spendingByCategory,
  topCategories,
} from './ledger';
import { account, bookWith, budget, category, entry, holding, price, trade } from './testkit';

describe('balance', () => {
  const bank = account({ opening_balance: 1000000, opening_date: '2026-01-01' });
  const wallet = account({ type: 'wallet', opening_date: '2026-01-01' });
  const book = bookWith({
    accounts: [bank, wallet],
    entries: [
      entry({ type: 'income', account_id: bank.id, amount: 5000000, date: '2026-01-05' }),
      entry({ type: 'expense', account_id: bank.id, amount: 45000, date: '2026-01-06' }),
      entry({ type: 'transfer', account_id: bank.id, to_account_id: wallet.id, amount: 200000, date: '2026-01-07' }),
      entry({ type: 'expense', account_id: bank.id, amount: 99999, date: '2025-12-31' }),
    ],
    trades: [
      trade({ side: 'buy', amount: 100000, charges: 50, tax: 10, funding_account_id: bank.id, date: '2026-01-08' }),
      trade({ side: 'sell', amount: 30000, charges: 20, tax: 0, funding_account_id: bank.id, date: '2026-01-09' }),
      trade({ side: 'buy', amount: 777700, funding_account_id: null, date: '2026-01-08' }),
    ],
  });

  it('adds everything from the opening date to the end of the day', () => {
    expect(balance(book, bank.id, '2026-01-05')).toBe(6000000);
    expect(balance(book, bank.id, '2026-01-09')).toBe(6000000 - 45000 - 200000 - 100060 + 29980);
    expect(balance(book, wallet.id, '2026-01-07')).toBe(200000);
  });

  it('ignores entries before the opening date and is zero before it', () => {
    expect(balance(book, bank.id, '2025-12-31')).toBe(0);
    expect(balance(book, bank.id, '2026-01-01')).toBe(1000000);
  });
});

describe('cardStatement', () => {
  const card = account({
    type: 'credit_card',
    opening_balance: -10000,
    opening_date: '2026-10-01',
    statement_day: 15,
    due_day: 5,
  });
  const bank = account();
  const spends = [
    entry({ account_id: card.id, amount: 200000, date: '2026-11-10' }),
    entry({ account_id: card.id, amount: 50000, date: '2026-11-20' }),
  ];

  it('splits what the last statement asked for from what is unbilled', () => {
    const book = bookWith({ accounts: [card, bank], entries: spends });
    expect(cardStatement(book, card.id, '2026-12-04')).toEqual({
      close: '2026-11-15',
      owedAtClose: 210000,
      paidSince: 0,
      statementDue: 210000,
      dueDate: '2026-12-05',
      owedNow: 260000,
      unbilled: 50000,
    });
  });

  it('counts payments and refunds after the statement', () => {
    const book = bookWith({
      accounts: [card, bank],
      entries: [
        ...spends,
        entry({ type: 'transfer', account_id: bank.id, to_account_id: card.id, amount: 100000, date: '2026-11-25' }),
        entry({ type: 'income', account_id: card.id, amount: 10000, date: '2026-11-26' }),
      ],
    });
    expect(cardStatement(book, card.id, '2026-12-04')).toMatchObject({
      paidSince: 110000,
      statementDue: 100000,
      owedNow: 150000,
      unbilled: 50000,
    });
  });

  it('has nothing due once the statement is paid in full', () => {
    const book = bookWith({
      accounts: [card, bank],
      entries: [
        ...spends,
        entry({ type: 'transfer', account_id: bank.id, to_account_id: card.id, amount: 300000, date: '2026-11-25' }),
      ],
    });
    expect(cardStatement(book, card.id, '2026-12-04')).toMatchObject({ statementDue: 0, owedNow: 0, unbilled: 0 });
  });

  it('has no bill for a card added after its last statement date', () => {
    const fresh = account({ type: 'credit_card', opening_date: '2026-11-20', statement_day: 15, due_day: 5 });
    const book = bookWith({ accounts: [fresh], entries: [entry({ account_id: fresh.id, amount: 40000, date: '2026-11-25' })] });
    expect(cardStatement(book, fresh.id, '2026-12-04')).toMatchObject({ statementDue: 0, owedNow: 40000, unbilled: 40000 });
  });

  it('clamps a statement day of 31 in short months', () => {
    const late = account({ type: 'credit_card', opening_date: '2026-01-01', statement_day: 31, due_day: 20 });
    const book = bookWith({ accounts: [late] });
    expect(cardStatement(book, late.id, '2026-03-10')).toMatchObject({ close: '2026-02-28', dueDate: '2026-03-20' });
  });

  it('is null for accounts that are not cards', () => {
    expect(cardStatement(bookWith({ accounts: [bank] }), bank.id, '2026-12-04')).toBeNull();
  });
});

describe('months and categories', () => {
  const bank = account();
  const food = category({ name: 'Food' });
  const groceries = category({ name: 'Groceries', parent_id: food.id });
  const rent = category({ name: 'Rent' });
  const salary = category({ name: 'Salary', flow: 'income' });
  const book = bookWith({
    accounts: [bank],
    categories: [food, groceries, rent, salary],
    entries: [
      entry({ account_id: bank.id, category_id: groceries.id, amount: 30000, date: '2026-12-01' }),
      entry({ account_id: bank.id, category_id: food.id, amount: 20000, date: '2026-12-02' }),
      entry({ account_id: bank.id, category_id: rent.id, amount: 2000000, date: '2026-12-03' }),
      entry({ type: 'income', account_id: bank.id, category_id: salary.id, amount: 8000000, date: '2026-12-01' }),
      entry({ type: 'transfer', account_id: bank.id, to_account_id: 'x', amount: 999, date: '2026-12-01' }),
      entry({ account_id: bank.id, category_id: rent.id, amount: 1900000, date: '2026-11-03' }),
    ],
  });

  it('totals a month without transfers', () => {
    expect(monthTotals(book, '2026-12')).toEqual({ spent: 2050000, income: 8000000, saved: 5950000 });
  });

  it('builds a series of months, oldest first', () => {
    expect(monthlySeries(book, '2026-12', 2)).toEqual([
      { month: '2026-11', spent: 1900000, income: 0, saved: -1900000 },
      { month: '2026-12', spent: 2050000, income: 8000000, saved: 5950000 },
    ]);
  });

  it('rolls children up into their parent when asked', () => {
    expect(spendingByCategory(book, '2026-12', true)).toEqual([
      { categoryId: rent.id, amount: 2000000 },
      { categoryId: food.id, amount: 50000 },
    ]);
    expect(spendingByCategory(book, '2026-12', false)).toContainEqual({ categoryId: groceries.id, amount: 30000 });
  });

  it('suggests the most used categories, then by rank', () => {
    const rank = new Map([
      [food.id, 0],
      [groceries.id, 1],
    ]);
    expect(topCategories(book, 'expense', '2026-12-04', rank, 3).map((c) => c.name)).toEqual([
      'Rent',
      'Food',
      'Groceries',
    ]);
    expect(topCategories(book, 'income', '2026-12-04', rank).map((c) => c.name)).toEqual(['Salary']);
  });
});

describe('budgets', () => {
  const bank = account();
  const food = category({ name: 'Food' });
  const groceries = category({ name: 'Groceries', parent_id: food.id });
  const dining = category({ name: 'Dining out', parent_id: food.id });
  const fuel = category({ name: 'Fuel' });
  const spend = (categoryId: string, amount: number) =>
    entry({ account_id: bank.id, category_id: categoryId, amount, date: '2026-12-02' });

  it('uses the latest limit that started on or before the month', () => {
    const book = bookWith({
      budgets: [
        budget({ category_id: food.id, monthly_limit: 500000, from_month: '2026-01' }),
        budget({ category_id: food.id, monthly_limit: 800000, from_month: '2026-06' }),
        budget({ category_id: food.id, monthly_limit: null, from_month: '2026-11' }),
      ],
    });
    expect(limitFor(book, food.id, '2025-12')).toBeNull();
    expect(limitFor(book, food.id, '2026-05')).toBe(500000);
    expect(limitFor(book, food.id, '2026-06')).toBe(800000);
    expect(limitFor(book, food.id, '2026-12')).toBeNull();
  });

  it('counts children towards a parent limit and colours by how much is used', () => {
    const book = bookWith({
      accounts: [bank],
      categories: [food, groceries, dining, fuel],
      entries: [spend(groceries.id, 300000), spend(dining.id, 150000), spend(fuel.id, 70000)],
      budgets: [
        budget({ category_id: food.id, monthly_limit: 500000, from_month: '2026-01' }),
        budget({ category_id: dining.id, monthly_limit: 100000, from_month: '2026-01' }),
        budget({ category_id: null, monthly_limit: 1000000, from_month: '2026-01' }),
      ],
    });
    const view = budgetView(book, '2026-12');
    expect(view.overall).toEqual({ categoryId: null, limit: 1000000, spent: 520000, level: 'ok', depth: 0 });
    expect(view.categories).toEqual([
      { categoryId: food.id, limit: 500000, spent: 450000, level: 'warn', depth: 0 },
      { categoryId: dining.id, limit: 100000, spent: 150000, level: 'over', depth: 1 },
    ]);
    expect(view.notBudgeted).toBe(70000);
  });

  it('works out what is left per day', () => {
    expect(leftPerDay(1000000, 440000, '2026-12-04')).toBe(20000);
    expect(leftPerDay(1000000, 1200000, '2026-12-04')).toBe(0);
  });
});

describe('net worth', () => {
  const bank = account({ opening_balance: 1000000, opening_date: '2026-01-01' });
  const card = account({ type: 'credit_card', opening_balance: -200000, opening_date: '2026-01-01', statement_day: 1, due_day: 20 });
  const platform = account({ type: 'investment', opening_date: '2026-01-01' });
  const fund = holding({ account_id: platform.id });
  const book = bookWith({
    accounts: [bank, card, platform],
    holdings: [fund],
    trades: [trade({ holding_id: fund.id, amount: 100000, units: 10, funding_account_id: bank.id, date: '2026-06-10' })],
    prices: [price({ holding_id: fund.id, price: 120, date: '2026-11-30' })],
  });

  it('adds balances (cards negative) and holding values', () => {
    expect(netWorth(book, '2026-12-04')).toBe(1000000 - 100000 - 200000 + 120000);
  });

  it('gives 11 month-ends and today', () => {
    const series = netWorthSeries(book, '2026-12-04');
    expect(series).toHaveLength(12);
    expect(series[0]).toMatchObject({ month: '2026-01', date: '2026-01-31', value: 800000 });
    expect(series[11]).toMatchObject({ month: '2026-12', date: '2026-12-04', value: 820000 });
  });
});
