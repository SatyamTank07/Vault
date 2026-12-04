import { emptyBook } from './types';
import type {
  Account,
  Book,
  Budget,
  Category,
  Entry,
  EntryRule,
  Holding,
  Price,
  RecordBase,
  Trade,
  TradeRule,
} from './types';

/** Builders for the Hisab unit tests. Only *.test.ts files import this. */

let counter = 0;
const nextId = (prefix: string) => `${prefix}-${++counter}`;
const STAMP = '2026-01-01T00:00:00.000Z';
const base = (prefix: string) => ({ id: nextId(prefix), created_at: STAMP, updated_at: STAMP });

export const account = (f: Partial<Account> = {}): Account => ({
  ...base('acc'),
  name: 'Bank',
  type: 'bank',
  opening_balance: 0,
  opening_date: '2026-01-01',
  statement_day: null,
  due_day: null,
  icon: null,
  archived: false,
  ...f,
});

export const category = (f: Partial<Category> = {}): Category => ({
  ...base('cat'),
  name: 'Food',
  flow: 'expense',
  parent_id: null,
  icon: null,
  archived: false,
  ...f,
});

export const entry = (f: Partial<Entry> = {}): Entry => ({
  ...base('ent'),
  type: 'expense',
  date: '2026-01-10',
  amount: 10000,
  account_id: 'missing',
  to_account_id: null,
  category_id: null,
  note: '',
  tags: [],
  holding_id: null,
  rule_id: null,
  rule_date: null,
  ...f,
});

export const holding = (f: Partial<Holding> = {}): Holding => ({
  ...base('hold'),
  account_id: 'missing',
  asset_type: 'mf',
  name: 'Index fund',
  unit_label: 'units',
  rate: null,
  compounding: null,
  start_date: null,
  maturity_date: null,
  archived: false,
  ...f,
});

export const trade = (f: Partial<Trade> = {}): Trade => ({
  ...base('trade'),
  holding_id: 'missing',
  side: 'buy',
  date: '2026-01-10',
  amount: 100000,
  units: 10,
  charges: 0,
  tax: 0,
  funding_account_id: null,
  rule_id: null,
  rule_date: null,
  ...f,
});

export const price = (f: Partial<Price> = {}): Price => ({
  ...base('price'),
  holding_id: 'missing',
  date: '2026-01-10',
  price: 100,
  ...f,
});

const ruleBase = {
  name: 'Rule',
  frequency: 'monthly' as const,
  interval: 1,
  start_date: '2026-01-05',
  end_date: null,
  auto_post: false,
  skipped: [],
  paused: false,
};

export const entryRule = (f: Partial<EntryRule> = {}): EntryRule => ({
  ...base('rule'),
  ...ruleBase,
  makes: 'entry',
  template: {
    type: 'expense',
    amount: 2000000,
    account_id: 'missing',
    to_account_id: null,
    category_id: null,
    note: '',
    tags: [],
  },
  ...f,
});

export const tradeRule = (f: Partial<TradeRule> = {}): TradeRule => ({
  ...base('rule'),
  ...ruleBase,
  makes: 'trade',
  template: { holding_id: 'missing', amount: 500000, funding_account_id: null, charges: 0 },
  ...f,
});

export const budget = (f: Partial<Budget> = {}): Budget => ({
  ...base('budget'),
  category_id: null,
  monthly_limit: 1000000,
  from_month: '2026-01',
  ...f,
});

export interface BookParts {
  accounts?: Account[];
  categories?: Category[];
  entries?: Entry[];
  holdings?: Holding[];
  trades?: Trade[];
  prices?: Price[];
  rules?: (EntryRule | TradeRule)[];
  budgets?: Budget[];
  deleted?: string[];
}

export function bookWith(parts: BookParts): Book {
  const book = emptyBook();
  const fill = <T extends RecordBase>(map: Map<string, T>, list: T[] = []) => list.forEach((r) => map.set(r.id, r));
  fill(book.accounts, parts.accounts);
  fill(book.categories, parts.categories);
  fill(book.entries, parts.entries);
  fill(book.holdings, parts.holdings);
  fill(book.trades, parts.trades);
  fill(book.prices, parts.prices);
  fill(book.rules, parts.rules);
  fill(book.budgets, parts.budgets);
  (parts.deleted ?? []).forEach((id) => book.deleted.add(id));
  return book;
}
