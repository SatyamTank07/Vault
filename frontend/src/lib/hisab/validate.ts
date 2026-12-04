import { tradesOf } from './invest';
import { MAX_PAISE } from './types';
import type { Account, Book, Budget, Category, Entry, Holding, Price, Rule, Trade } from './types';

/**
 * Checks run before a record is saved (§8.2). Each returns a message to show, or null when the
 * record is fine.
 */

const validAmount = (paise: number) => Number.isSafeInteger(paise) && paise > 0 && paise <= MAX_PAISE;

export function validateEntry(book: Book, entry: Entry, isNew: boolean): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(entry.date)) return 'Pick a date.';
  if (!validAmount(entry.amount)) return 'Enter an amount.';
  const account = book.accounts.get(entry.account_id);
  if (!account) return 'Pick an account.';
  if (isNew && account.archived) return `${account.name} is archived.`;
  if (entry.type === 'transfer') {
    const to = entry.to_account_id ? book.accounts.get(entry.to_account_id) : undefined;
    if (!to) return 'Pick the account to transfer to.';
    if (to.id === account.id) return 'From and To must be different accounts.';
    if (isNew && to.archived) return `${to.name} is archived.`;
    return null;
  }
  const category = entry.category_id ? book.categories.get(entry.category_id) : undefined;
  if (!category) return 'Pick a category.';
  if (category.flow !== entry.type) return `${category.name} is an ${category.flow} category.`;
  if (entry.holding_id && entry.type !== 'income') return 'Only income can come from a holding.';
  return null;
}

/** The account (or to-account) whose opening date is after the entry, if any: the entry won't change its balance. */
export function openedAfter(book: Book, entry: Pick<Entry, 'account_id' | 'to_account_id' | 'date'>): Account | null {
  for (const id of [entry.account_id, entry.to_account_id]) {
    const account = id ? book.accounts.get(id) : undefined;
    if (account && entry.date < account.opening_date) return account;
  }
  return null;
}

export function validateAccount(account: Account): string | null {
  if (!account.name.trim()) return 'Give the account a name.';
  if (account.type === 'credit_card' && (!account.statement_day || !account.due_day)) {
    return 'Credit cards need a statement day and a due day.';
  }
  return null;
}

export function validateCategory(book: Book, category: Category): string | null {
  const name = category.name.trim();
  if (!name) return 'Give the category a name.';
  if (category.parent_id) {
    const parent = book.categories.get(category.parent_id);
    if (!parent || parent.id === category.id) return 'Pick a valid parent.';
    if (parent.parent_id) return 'Categories go at most two levels deep.';
    if (parent.flow !== category.flow) return `${parent.name} is an ${parent.flow} category.`;
    const hasChildren = [...book.categories.values()].some((c) => c.parent_id === category.id);
    if (hasChildren) return 'A category with sub-categories can’t move under another one.';
  }
  const clash = [...book.categories.values()].some(
    (c) =>
      c.id !== category.id &&
      c.flow === category.flow &&
      c.parent_id === category.parent_id &&
      c.name.trim().toLowerCase() === name.toLowerCase(),
  );
  return clash ? `There's already a category called ${name} here.` : null;
}

export function validateHolding(book: Book, holding: Holding): string | null {
  if (!holding.name.trim()) return 'Give the holding a name.';
  const account = book.accounts.get(holding.account_id);
  if (!account || (account.type !== 'investment' && account.type !== 'bank')) {
    return 'Pick the platform or bank it sits in.';
  }
  if (holding.asset_type === 'fd') {
    if (!(holding.rate !== null && holding.rate > 0)) return 'Enter the interest rate.';
    if (!holding.compounding) return 'Pick how interest compounds.';
    if (!holding.start_date || !holding.maturity_date) return 'Enter the start and maturity dates.';
    if (holding.maturity_date <= holding.start_date) return 'Maturity must be after the start date.';
  }
  return null;
}

/** True when units never go below zero, walking the trades in date order (buys first on a day). */
function unitsNeverNegative(trades: Trade[]): boolean {
  let units = 0;
  for (const trade of trades) {
    units += trade.side === 'buy' ? trade.units ?? 0 : -(trade.units ?? 0);
    if (units < -1e-6) return false;
  }
  return true;
}

export function validateTrade(book: Book, trade: Trade): string | null {
  if (!validAmount(trade.amount)) return 'Enter an amount.';
  if (trade.charges < 0 || trade.tax < 0) return 'Charges and tax can’t be negative.';
  const holding = book.holdings.get(trade.holding_id);
  if (!holding) return 'This holding no longer exists.';
  if (trade.funding_account_id && !book.accounts.has(trade.funding_account_id)) return 'Pick an account.';
  const others = tradesOf(book, holding.id).filter((t) => t.id !== trade.id);
  if (holding.asset_type === 'fd') {
    if (trade.units !== null) return 'FDs have no units.';
    const buy = others.find((t) => t.side === 'buy');
    if (trade.side === 'buy' && buy) return 'This FD already has its deposit.';
    if (trade.side === 'sell') {
      if (!buy) return 'Add the deposit first.';
      if (others.some((t) => t.side === 'sell')) return 'This FD is already closed.';
      if (trade.date < buy.date) return 'An FD can’t close before it opens.';
    }
    return null;
  }
  if (!(trade.units !== null && trade.units > 0)) return 'Enter the units.';
  const all = tradesOf({ ...book, trades: new Map([...others, trade].map((t) => [t.id, t])) }, holding.id);
  return unitsNeverNegative(all) ? null : 'You can’t sell more units than you hold on that date.';
}

/** Checks before deleting a trade: an FD keeps its deposit while it has a closing entry, and units never go below zero. */
export function validateTradeRemoval(book: Book, trade: Trade): string | null {
  const holding = book.holdings.get(trade.holding_id);
  if (!holding) return null;
  const others = tradesOf(book, holding.id).filter((t) => t.id !== trade.id);
  if (holding.asset_type === 'fd') {
    return trade.side === 'buy' && others.some((t) => t.side === 'sell') ? 'Delete the closing entry first.' : null;
  }
  return unitsNeverNegative(others) ? null : 'Deleting this would leave a later sell without units.';
}

export function validatePrice(price: Price): string | null {
  return price.price > 0 && Number.isFinite(price.price) ? null : 'Enter a price above zero.';
}

export function validateRule(book: Book, rule: Rule): string | null {
  if (!rule.name.trim()) return 'Give the rule a name.';
  if (!Number.isInteger(rule.interval) || rule.interval < 1) return 'Repeat every 1 or more.';
  if (rule.end_date && rule.end_date < rule.start_date) return 'The end date is before the start date.';
  if (rule.makes === 'entry') {
    const t = rule.template;
    const probe: Entry = {
      ...t,
      id: rule.id,
      date: rule.start_date,
      holding_id: null,
      rule_id: null,
      rule_date: null,
      created_at: '',
      updated_at: '',
    };
    return validateEntry(book, probe, true);
  }
  const holding = book.holdings.get(rule.template.holding_id);
  if (!holding || holding.asset_type === 'fd') return 'Pick a fund or stock for the SIP.';
  if (!validAmount(rule.template.amount)) return 'Enter an amount.';
  return null;
}

export function validateBudget(book: Book, budget: Budget): string | null {
  if (budget.monthly_limit !== null && !validAmount(budget.monthly_limit)) return 'Enter a limit.';
  if (budget.category_id) {
    const category = book.categories.get(budget.category_id);
    if (!category || category.flow !== 'expense') return 'Pick an expense category.';
  }
  return null;
}

/** True when any other record points at `id`; such records can only be archived, not deleted. */
export function isReferenced(book: Book, id: string): boolean {
  for (const e of book.entries.values()) {
    if (e.account_id === id || e.to_account_id === id || e.category_id === id || e.holding_id === id) return true;
  }
  for (const c of book.categories.values()) if (c.parent_id === id) return true;
  for (const h of book.holdings.values()) if (h.account_id === id) return true;
  for (const t of book.trades.values()) if (t.holding_id === id || t.funding_account_id === id) return true;
  for (const p of book.prices.values()) if (p.holding_id === id) return true;
  for (const b of book.budgets.values()) if (b.category_id === id) return true;
  for (const r of book.rules.values()) {
    const t = r.template as unknown as Record<string, unknown>;
    if ([t.account_id, t.to_account_id, t.category_id, t.holding_id, t.funding_account_id].includes(id)) return true;
  }
  return false;
}
