import { describe, expect, it } from 'vitest';
import { account, bookWith, budget, category, entry, entryRule, holding, trade, tradeRule } from './testkit';
import {
  isReferenced,
  openedAfter,
  validateAccount,
  validateBudget,
  validateCategory,
  validateEntry,
  validateHolding,
  validateRule,
  validateTrade,
  validateTradeRemoval,
} from './validate';

const bank = account({ name: 'HDFC', opening_date: '2026-06-01' });
const cash = account({ name: 'Cash', type: 'cash' });
const old = account({ name: 'Old', archived: true });
const food = category({ name: 'Food' });
const groceries = category({ name: 'Groceries', parent_id: food.id });
const salary = category({ name: 'Salary', flow: 'income' });
const book = bookWith({ accounts: [bank, cash, old], categories: [food, groceries, salary] });

describe('validateEntry', () => {
  it('accepts a normal expense and transfer', () => {
    expect(validateEntry(book, entry({ account_id: bank.id, category_id: groceries.id }), true)).toBeNull();
    expect(validateEntry(book, entry({ type: 'transfer', account_id: bank.id, to_account_id: cash.id }), true)).toBeNull();
  });

  it('rejects bad amounts, accounts and categories', () => {
    expect(validateEntry(book, entry({ account_id: bank.id, category_id: food.id, amount: 0 }), true)).toBe('Enter an amount.');
    expect(validateEntry(book, entry({ category_id: food.id }), true)).toBe('Pick an account.');
    expect(validateEntry(book, entry({ account_id: old.id, category_id: food.id }), true)).toBe('Old is archived.');
    expect(validateEntry(book, entry({ account_id: old.id, category_id: food.id }), false)).toBeNull();
    expect(validateEntry(book, entry({ account_id: bank.id }), true)).toBe('Pick a category.');
    expect(validateEntry(book, entry({ account_id: bank.id, category_id: salary.id }), true)).toBe(
      'Salary is an income category.',
    );
    expect(validateEntry(book, entry({ type: 'transfer', account_id: bank.id, to_account_id: bank.id }), true)).toBe(
      'From and To must be different accounts.',
    );
  });

  it('needs a date', () => {
    expect(validateEntry(book, entry({ account_id: bank.id, category_id: groceries.id, date: '' }), true)).toBe('Pick a date.');
  });

  it('spots entries dated before an account opened', () => {
    expect(openedAfter(book, { account_id: bank.id, to_account_id: null, date: '2026-05-31' })).toBe(bank);
    expect(openedAfter(book, { account_id: bank.id, to_account_id: null, date: '2026-06-01' })).toBeNull();
  });
});

describe('validateAccount and validateCategory', () => {
  it('needs statement and due days for cards', () => {
    expect(validateAccount(account({ type: 'credit_card' }))).toBe('Credit cards need a statement day and a due day.');
    expect(validateAccount(account({ type: 'credit_card', statement_day: 15, due_day: 5 }))).toBeNull();
    expect(validateAccount(account({ name: '  ' }))).toBe('Give the account a name.');
  });

  it('keeps categories two levels deep, same flow and uniquely named', () => {
    expect(validateCategory(book, category({ name: 'Snacks', parent_id: groceries.id }))).toBe(
      'Categories go at most two levels deep.',
    );
    expect(validateCategory(book, category({ name: 'Bonus', flow: 'income', parent_id: food.id }))).toBe(
      'Food is an expense category.',
    );
    expect(validateCategory(book, { ...food, parent_id: salary.id, flow: 'income' })).toBe(
      'A category with sub-categories can’t move under another one.',
    );
    expect(validateCategory(book, category({ name: 'groceries ', parent_id: food.id }))).toBe(
      "There's already a category called groceries here.",
    );
    expect(validateCategory(book, category({ name: 'Snacks', parent_id: food.id }))).toBeNull();
  });
});

describe('validateHolding and validateTrade', () => {
  const platform = account({ type: 'investment' });
  const fund = holding({ account_id: platform.id });
  const fd = holding({
    account_id: bank.id,
    asset_type: 'fd',
    unit_label: null,
    rate: 7,
    compounding: 'quarterly',
    start_date: '2026-01-01',
    maturity_date: '2027-01-01',
  });
  const buy = trade({ holding_id: fund.id, units: 10, date: '2026-02-01' });
  const deposit = trade({ holding_id: fd.id, units: null, date: '2026-01-01' });
  const invest = bookWith({ accounts: [platform, bank], holdings: [fund, fd], trades: [buy, deposit] });

  it('checks FD terms and the platform', () => {
    expect(validateHolding(invest, fund)).toBeNull();
    expect(validateHolding(invest, { ...fd, maturity_date: '2026-01-01' })).toBe('Maturity must be after the start date.');
    expect(validateHolding(invest, { ...fund, account_id: cash.id })).toBe('Pick the platform or bank it sits in.');
  });

  it('never lets units go below zero, including when a buy is edited later', () => {
    const sell = trade({ holding_id: fund.id, side: 'sell', units: 4, date: '2026-03-01' });
    expect(validateTrade(invest, sell)).toBeNull();
    expect(validateTrade(invest, { ...sell, units: 11 })).toBe('You can’t sell more units than you hold on that date.');
    expect(validateTrade(invest, { ...sell, date: '2026-01-15' })).toBe(
      'You can’t sell more units than you hold on that date.',
    );
    const withSell = bookWith({ accounts: [platform], holdings: [fund], trades: [buy, sell] });
    expect(validateTrade(withSell, { ...buy, units: 3 })).toBe('You can’t sell more units than you hold on that date.');
  });

  it('allows selling on the same day as the buy', () => {
    const sameDay = trade({ holding_id: fund.id, side: 'sell', units: 10, date: '2026-02-01' });
    expect(validateTrade(invest, sameDay)).toBeNull();
  });

  it('allows one deposit and one closing per FD', () => {
    expect(validateTrade(invest, trade({ holding_id: fd.id, units: null }))).toBe('This FD already has its deposit.');
    const close = trade({ holding_id: fd.id, side: 'sell', units: null, date: '2027-01-01' });
    expect(validateTrade(invest, close)).toBeNull();
    expect(validateTrade(invest, { ...close, date: '2025-12-31' })).toBe('An FD can’t close before it opens.');
    expect(validateTrade(invest, { ...close, units: 1 })).toBe('FDs have no units.');
  });

  it('blocks deleting a buy that leaves a later sell short, or a deposit with a closing', () => {
    const stockBuy = trade({ holding_id: fund.id, units: 100, date: '2026-02-01' });
    const stockSell = trade({ holding_id: fund.id, side: 'sell', units: 60, date: '2026-03-01' });
    const stock = bookWith({ accounts: [platform], holdings: [fund], trades: [stockBuy, stockSell] });
    expect(validateTradeRemoval(stock, stockBuy)).toBe('Deleting this would leave a later sell without units.');
    expect(validateTradeRemoval(stock, stockSell)).toBeNull();

    const closing = trade({ holding_id: fd.id, side: 'sell', units: null, date: '2027-01-01' });
    const closed = bookWith({ accounts: [bank], holdings: [fd], trades: [deposit, closing] });
    expect(validateTradeRemoval(closed, deposit)).toBe('Delete the closing entry first.');
    expect(validateTradeRemoval(closed, closing)).toBeNull();
  });
});

describe('validateRule and validateBudget', () => {
  it('checks the template like the record it makes', () => {
    const rent = entryRule({ template: { ...entryRule().template, account_id: bank.id, category_id: food.id } });
    expect(validateRule(book, rent)).toBeNull();
    expect(validateRule(book, { ...rent, end_date: '2025-01-01' })).toBe('The end date is before the start date.');
    expect(validateRule(book, tradeRule())).toBe('Pick a fund or stock for the SIP.');
  });

  it('only budgets expense categories', () => {
    expect(validateBudget(book, budget({ category_id: salary.id }))).toBe('Pick an expense category.');
    expect(validateBudget(book, budget({ category_id: food.id, monthly_limit: null }))).toBeNull();
  });
});

describe('isReferenced', () => {
  it('finds anything pointing at a record', () => {
    const used = bookWith({
      accounts: [bank, cash],
      categories: [food, groceries],
      entries: [entry({ account_id: bank.id, category_id: groceries.id })],
      rules: [entryRule({ template: { ...entryRule().template, account_id: cash.id } })],
    });
    expect(isReferenced(used, bank.id)).toBe(true);
    expect(isReferenced(used, cash.id)).toBe(true);
    expect(isReferenced(used, food.id)).toBe(true);
    expect(isReferenced(used, groceries.id)).toBe(true);
    expect(isReferenced(used, salary.id)).toBe(false);
  });
});
