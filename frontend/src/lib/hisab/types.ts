/**
 * Hisab record shapes. Each record is stored as encrypted JSON in one `hisab_records` row
 * (backend/models.py HisabRecord); the row's `kind` says which shape it has.
 * Money is integer paise, dates are local "YYYY-MM-DD" strings, months "YYYY-MM".
 */

export const KINDS = ['account', 'category', 'entry', 'holding', 'trade', 'price', 'rule', 'budget'] as const;
export type Kind = (typeof KINDS)[number];

export type Paise = number;
export type DateStr = string;
export type MonthStr = string;

/** Highest amount a form accepts: ₹99,99,99,999.99. */
export const MAX_PAISE = 99_999_999_999;

export interface RecordBase {
  id: string;
  created_at: string;
  updated_at: string;
}

export type AccountType = 'cash' | 'bank' | 'wallet' | 'credit_card' | 'investment';
export interface Account extends RecordBase {
  name: string;
  type: AccountType;
  /** Signed: negative means owed (credit cards). */
  opening_balance: Paise;
  /** The opening balance is as of the start of this day. */
  opening_date: DateStr;
  statement_day: number | null;
  due_day: number | null;
  icon: string | null;
  archived: boolean;
}

export type Flow = 'expense' | 'income';
export interface Category extends RecordBase {
  name: string;
  flow: Flow;
  parent_id: string | null;
  icon: string | null;
  archived: boolean;
}

export type EntryType = 'expense' | 'income' | 'transfer';
export interface Entry extends RecordBase {
  type: EntryType;
  date: DateStr;
  amount: Paise;
  /** Expense and transfer: the account money leaves. Income: the account it arrives in. */
  account_id: string;
  to_account_id: string | null;
  category_id: string | null;
  note: string;
  tags: string[];
  /** Income only: a dividend paid by this holding. */
  holding_id: string | null;
  rule_id: string | null;
  rule_date: DateStr | null;
}

export type AssetType = 'stock' | 'mf' | 'commodity' | 'fd';
export type UnitLabel = 'units' | 'shares' | 'g';
export type Compounding = 'monthly' | 'quarterly' | 'yearly' | 'simple';
export interface Holding extends RecordBase {
  account_id: string;
  asset_type: AssetType;
  name: string;
  unit_label: UnitLabel | null;
  /** FD only: annual interest rate in percent. */
  rate: number | null;
  compounding: Compounding | null;
  start_date: DateStr | null;
  maturity_date: DateStr | null;
  archived: boolean;
}

export type Side = 'buy' | 'sell';
export interface Trade extends RecordBase {
  holding_id: string;
  side: Side;
  date: DateStr;
  /** Paid (buy) or received (sell), before charges and tax. */
  amount: Paise;
  /** Null for FDs. */
  units: number | null;
  charges: Paise;
  tax: Paise;
  /** Cash account debited (buy) or credited (sell). Null = opening position, touches no account. */
  funding_account_id: string | null;
  rule_id: string | null;
  rule_date: DateStr | null;
}

export interface Price extends RecordBase {
  holding_id: string;
  date: DateStr;
  /** Rupees per unit. */
  price: number;
}

export interface EntryTemplate {
  type: EntryType;
  amount: Paise;
  account_id: string;
  to_account_id: string | null;
  category_id: string | null;
  note: string;
  tags: string[];
}
export interface TradeTemplate {
  holding_id: string;
  amount: Paise;
  funding_account_id: string | null;
  charges: Paise;
}
export type Frequency = 'weekly' | 'monthly' | 'yearly';
interface RuleBase extends RecordBase {
  name: string;
  frequency: Frequency;
  interval: number;
  start_date: DateStr;
  end_date: DateStr | null;
  auto_post: boolean;
  skipped: DateStr[];
  paused: boolean;
}
export interface EntryRule extends RuleBase {
  makes: 'entry';
  template: EntryTemplate;
}
/** A SIP: always a buy. */
export interface TradeRule extends RuleBase {
  makes: 'trade';
  template: TradeTemplate;
}
export type Rule = EntryRule | TradeRule;

export interface Budget extends RecordBase {
  /** Null = the overall monthly limit. */
  category_id: string | null;
  /** Null = no budget from this month on. */
  monthly_limit: Paise | null;
  from_month: MonthStr;
}

export interface RecordByKind {
  account: Account;
  category: Category;
  entry: Entry;
  holding: Holding;
  trade: Trade;
  price: Price;
  rule: Rule;
  budget: Budget;
}
export type AnyRecord = RecordByKind[Kind];

/** Everything the calculations read: live records by id, plus the ids that were deleted. */
export interface Book {
  accounts: Map<string, Account>;
  categories: Map<string, Category>;
  entries: Map<string, Entry>;
  holdings: Map<string, Holding>;
  trades: Map<string, Trade>;
  prices: Map<string, Price>;
  rules: Map<string, Rule>;
  budgets: Map<string, Budget>;
  /** Tombstoned ids, deleted on this device or another. */
  deleted: Set<string>;
}

export const BOOK_KEY = {
  account: 'accounts',
  category: 'categories',
  entry: 'entries',
  holding: 'holdings',
  trade: 'trades',
  price: 'prices',
  rule: 'rules',
  budget: 'budgets',
} as const satisfies Record<Kind, Exclude<keyof Book, 'deleted'>>;

export function emptyBook(): Book {
  return {
    accounts: new Map(),
    categories: new Map(),
    entries: new Map(),
    holdings: new Map(),
    trades: new Map(),
    prices: new Map(),
    rules: new Map(),
    budgets: new Map(),
    deleted: new Set(),
  };
}

/** The map in `book` that holds records of `kind`. */
export function mapOf(book: Book, kind: Kind): Map<string, AnyRecord> {
  return book[BOOK_KEY[kind]] as Map<string, AnyRecord>;
}

/** Set updated_at to now, and created_at too for a new record. */
export function stamp<T extends RecordBase>(
  record: Omit<T, 'created_at' | 'updated_at'> & Partial<RecordBase>,
  now: string = new Date().toISOString(),
): T {
  return { ...record, created_at: record.created_at || now, updated_at: now } as T;
}

// ─── Reading decrypted JSON ───

type Check = (value: unknown) => boolean;
interface Field {
  check: Check;
  /** Used when the field is missing (records written before the field existed). */
  fallback?: unknown;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_RE = /^\d{4}-\d{2}$/;
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isStr: Check = (v) => typeof v === 'string';
const isDate: Check = (v) => typeof v === 'string' && DATE_RE.test(v);
const isMonth: Check = (v) => typeof v === 'string' && MONTH_RE.test(v);
const isInt: Check = (v) => Number.isSafeInteger(v);
const isPaise: Check = (v) => Number.isSafeInteger(v) && (v as number) >= 0;
const isNum: Check = (v) => typeof v === 'number' && Number.isFinite(v);
const isBool: Check = (v) => typeof v === 'boolean';
const isDay: Check = (v) => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 31;
const oneOf =
  (...values: unknown[]): Check =>
  (v) =>
    values.includes(v);
const listOf =
  (check: Check): Check =>
  (v) =>
    Array.isArray(v) && v.every(check);

const req = (check: Check): Field => ({ check });
const opt = (check: Check, fallback: unknown): Field => ({ check, fallback });
const orNull = (check: Check): Field => ({ check: (v) => v === null || check(v), fallback: null });

const BASE: Record<string, Field> = { created_at: opt(isStr, ''), updated_at: opt(isStr, '') };

const SHAPES: Record<Kind, Record<string, Field>> = {
  account: {
    name: req(isStr),
    type: req(oneOf('cash', 'bank', 'wallet', 'credit_card', 'investment')),
    opening_balance: req(isInt),
    opening_date: req(isDate),
    statement_day: orNull(isDay),
    due_day: orNull(isDay),
    icon: orNull(isStr),
    archived: opt(isBool, false),
  },
  category: {
    name: req(isStr),
    flow: req(oneOf('expense', 'income')),
    parent_id: orNull(isStr),
    icon: orNull(isStr),
    archived: opt(isBool, false),
  },
  entry: {
    type: req(oneOf('expense', 'income', 'transfer')),
    date: req(isDate),
    amount: req(isPaise),
    account_id: req(isStr),
    to_account_id: orNull(isStr),
    category_id: orNull(isStr),
    note: opt(isStr, ''),
    tags: opt(listOf(isStr), []),
    holding_id: orNull(isStr),
    rule_id: orNull(isStr),
    rule_date: orNull(isDate),
  },
  holding: {
    account_id: req(isStr),
    asset_type: req(oneOf('stock', 'mf', 'commodity', 'fd')),
    name: req(isStr),
    unit_label: orNull(oneOf('units', 'shares', 'g')),
    rate: orNull(isNum),
    compounding: orNull(oneOf('monthly', 'quarterly', 'yearly', 'simple')),
    start_date: orNull(isDate),
    maturity_date: orNull(isDate),
    archived: opt(isBool, false),
  },
  trade: {
    holding_id: req(isStr),
    side: req(oneOf('buy', 'sell')),
    date: req(isDate),
    amount: req(isPaise),
    units: orNull(isNum),
    charges: opt(isPaise, 0),
    tax: opt(isPaise, 0),
    funding_account_id: orNull(isStr),
    rule_id: orNull(isStr),
    rule_date: orNull(isDate),
  },
  price: {
    holding_id: req(isStr),
    date: req(isDate),
    price: req(isNum),
  },
  rule: {
    name: req(isStr),
    makes: req(oneOf('entry', 'trade')),
    template: req(isObject),
    frequency: req(oneOf('weekly', 'monthly', 'yearly')),
    interval: req((v) => Number.isInteger(v) && (v as number) >= 1),
    start_date: req(isDate),
    end_date: orNull(isDate),
    auto_post: opt(isBool, false),
    skipped: opt(listOf(isDate), []),
    paused: opt(isBool, false),
  },
  budget: {
    category_id: orNull(isStr),
    monthly_limit: orNull(isPaise),
    from_month: req(isMonth),
  },
};

const TEMPLATES: Record<'entry' | 'trade', Record<string, Field>> = {
  entry: {
    type: req(oneOf('expense', 'income', 'transfer')),
    amount: req(isPaise),
    account_id: req(isStr),
    to_account_id: orNull(isStr),
    category_id: orNull(isStr),
    note: opt(isStr, ''),
    tags: opt(listOf(isStr), []),
  },
  trade: {
    holding_id: req(isStr),
    amount: req(isPaise),
    funding_account_id: orNull(isStr),
    charges: opt(isPaise, 0),
  },
};

function conform(shape: Record<string, Field>, raw: Record<string, unknown>): Record<string, unknown> | null {
  const out: Record<string, unknown> = { ...raw };
  for (const [name, field] of Object.entries(shape)) {
    let value = raw[name];
    if (value === undefined && 'fallback' in field) {
      value = Array.isArray(field.fallback) ? [] : field.fallback;
    }
    if (!field.check(value)) return null;
    out[name] = value;
  }
  return out;
}

/** Check a decrypted record's shape. Returns null when it isn't a valid `kind` record. */
export function parseRecord<K extends Kind>(kind: K, id: string, raw: unknown): RecordByKind[K] | null {
  if (!isObject(raw)) return null;
  const fields = conform({ ...BASE, ...SHAPES[kind] }, raw);
  if (!fields) return null;
  if (kind === 'rule') {
    const template = conform(TEMPLATES[fields.makes as 'entry' | 'trade'], fields.template as Record<string, unknown>);
    if (!template) return null;
    fields.template = template;
  }
  return { ...fields, id } as unknown as RecordByKind[K];
}
