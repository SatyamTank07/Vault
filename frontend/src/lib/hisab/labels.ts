import { formatShortDate } from './dates';
import { formatINR, formatPrice } from './money';
import type { Account, AccountType, AnyRecord, AssetType, Book, Compounding, Kind, UnitLabel } from './types';

/** Names and icons shown in the Hisab UI. */

export const ACCOUNT_TYPE_LABEL: Record<AccountType, string> = {
  cash: 'Cash',
  bank: 'Bank',
  wallet: 'Wallet / UPI',
  credit_card: 'Credit card',
  investment: 'Investment platform',
};

export const ACCOUNT_TYPE_ICON: Record<AccountType, string> = {
  cash: '💵',
  bank: '🏦',
  wallet: '📱',
  credit_card: '💳',
  investment: '📈',
};

export const ASSET_LABEL: Record<AssetType, string> = {
  mf: 'Mutual funds',
  stock: 'Stocks',
  commodity: 'Commodities',
  fd: 'Fixed deposits',
};

export const DEFAULT_UNIT: Record<Exclude<AssetType, 'fd'>, UnitLabel> = { mf: 'units', stock: 'shares', commodity: 'g' };

export const COMPOUNDING_LABEL: Record<Compounding, string> = {
  monthly: 'Monthly',
  quarterly: 'Quarterly',
  yearly: 'Yearly',
  simple: 'Simple interest',
};

export const KIND_LABEL: Record<Kind, string> = {
  account: 'Account',
  category: 'Category',
  entry: 'Entry',
  holding: 'Holding',
  trade: 'Trade',
  price: 'Price',
  rule: 'Recurring rule',
  budget: 'Budget',
};

export function accountName(book: Book, id: string | null): string {
  if (!id) return '—';
  return book.accounts.get(id)?.name ?? 'Deleted account';
}

export function accountIcon(book: Book, id: string): string {
  const account = book.accounts.get(id);
  return account ? account.icon || ACCOUNT_TYPE_ICON[account.type] : '•';
}

/** "Groceries", or "Food › Groceries" with `withParent`. */
export function categoryName(book: Book, id: string | null, withParent = false): string {
  if (!id) return 'Uncategorised';
  const category = book.categories.get(id);
  if (!category) return 'Deleted category';
  const parent = category.parent_id ? book.categories.get(category.parent_id) : undefined;
  return withParent && parent ? `${parent.name} › ${category.name}` : category.name;
}

/** The category's emoji, or its parent's. */
export function categoryIcon(book: Book, id: string | null): string {
  const category = id ? book.categories.get(id) : undefined;
  if (!category) return '•';
  const parent = category.parent_id ? book.categories.get(category.parent_id) : undefined;
  return category.icon || parent?.icon || '•';
}

/** Accounts for a picker, by name: active ones, plus those in `keep` (current choices) even if archived. */
export function pickableAccounts(
  book: Book,
  keep: (string | null)[] = [],
  filter?: (account: Account) => boolean,
): Account[] {
  return [...book.accounts.values()]
    .filter((account) => (!account.archived || keep.includes(account.id)) && (!filter || filter(account)))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** One line naming a record, for the conflicts banner. */
export function describeRecord(kind: Kind, record: AnyRecord | null): string {
  if (!record) return KIND_LABEL[kind];
  const r = record as unknown as Record<string, unknown>;
  switch (kind) {
    case 'entry':
      return `${formatINR(r.amount as number)} · ${(r.note as string) || r.type} · ${formatShortDate(r.date as string)}`;
    case 'trade':
      return `${r.side === 'buy' ? 'Buy' : 'Sell'} ${formatINR(r.amount as number)} · ${formatShortDate(r.date as string)}`;
    case 'price':
      return `Price ${formatPrice(r.price as number)} · ${formatShortDate(r.date as string)}`;
    case 'budget':
      return `Budget from ${r.from_month as string}`;
    default:
      return `${KIND_LABEL[kind]}: ${r.name as string}`;
  }
}
