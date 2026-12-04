import { addDays, addMonths, clampedDate, daysLeftInMonth, monthEnd, monthOf } from './dates';
import { holdingValue } from './invest';
import type { Book, Budget, Category, DateStr, Entry, Flow, MonthStr, Paise } from './types';

const inMonth = (date: DateStr, month: MonthStr) => date.startsWith(month);

// ─── Balances (§7.1) ───

/**
 * Every account's balance at the end of `date`: the opening balance (once its date has come)
 * plus everything dated from the opening date to `date`. Earlier entries are already part of
 * the opening balance, so they're ignored.
 */
export function balances(book: Book, date: DateStr): Map<string, Paise> {
  const result = new Map<string, Paise>();
  for (const account of book.accounts.values()) {
    result.set(account.id, account.opening_date <= date ? account.opening_balance : 0);
  }
  const add = (accountId: string | null, amount: Paise, on: DateStr) => {
    const account = accountId ? book.accounts.get(accountId) : undefined;
    if (!account || on > date || on < account.opening_date) return;
    result.set(account.id, (result.get(account.id) ?? 0) + amount);
  };
  for (const entry of book.entries.values()) {
    if (entry.type === 'expense') add(entry.account_id, -entry.amount, entry.date);
    else if (entry.type === 'income') add(entry.account_id, entry.amount, entry.date);
    else {
      add(entry.account_id, -entry.amount, entry.date);
      add(entry.to_account_id, entry.amount, entry.date);
    }
  }
  for (const trade of book.trades.values()) {
    const cash =
      trade.side === 'buy'
        ? -(trade.amount + trade.charges + trade.tax)
        : trade.amount - trade.charges - trade.tax;
    add(trade.funding_account_id, cash, trade.date);
  }
  return result;
}

export function balance(book: Book, accountId: string, date: DateStr): Paise {
  return balances(book, date).get(accountId) ?? 0;
}

// ─── Credit cards (§7.2) ───

export interface CardStatement {
  /** The last statement date on or before today. */
  close: DateStr;
  owedAtClose: Paise;
  /** Payments and refunds into the card since the statement. */
  paidSince: Paise;
  /** Still to pay from the last statement. */
  statementDue: Paise;
  dueDate: DateStr;
  owedNow: Paise;
  /** Spent since the statement and not yet billed. */
  unbilled: Paise;
}

export function cardStatement(book: Book, cardId: string, today: DateStr): CardStatement | null {
  const card = book.accounts.get(cardId);
  if (!card || card.type !== 'credit_card' || !card.statement_day || !card.due_day) return null;
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  let close = clampedDate(year, month, card.statement_day);
  if (close > today) close = clampedDate(year, month - 1, card.statement_day);

  const owedAtClose = Math.max(0, -balance(book, cardId, close));
  let paidSince = 0;
  for (const entry of book.entries.values()) {
    if (entry.date <= close || entry.date > today) continue;
    const intoCard =
      (entry.type === 'transfer' && entry.to_account_id === cardId) ||
      (entry.type === 'income' && entry.account_id === cardId);
    if (intoCard) paidSince += entry.amount;
  }
  const statementDue = Math.max(0, owedAtClose - paidSince);

  const closeYear = Number(close.slice(0, 4));
  const closeMonth = Number(close.slice(5, 7));
  let dueDate = clampedDate(closeYear, closeMonth, card.due_day);
  if (dueDate <= close) dueDate = clampedDate(closeYear, closeMonth + 1, card.due_day);

  const owedNow = Math.max(0, -balance(book, cardId, today));
  return { close, owedAtClose, paidSince, statementDue, dueDate, owedNow, unbilled: Math.max(0, owedNow - statementDue) };
}

// ─── Months (§7.3) ───

export interface MonthTotals {
  spent: Paise;
  income: Paise;
  /** income − spent */
  saved: Paise;
}

/** Spending and income in `month`. Transfers and trades count as neither. */
export function monthTotals(book: Book, month: MonthStr): MonthTotals {
  let spent = 0;
  let income = 0;
  for (const entry of book.entries.values()) {
    if (!inMonth(entry.date, month)) continue;
    if (entry.type === 'expense') spent += entry.amount;
    else if (entry.type === 'income') income += entry.amount;
  }
  return { spent, income, saved: income - spent };
}

/** Spending and income for the `count` months ending with `lastMonth`, oldest first. */
export function monthlySeries(book: Book, lastMonth: MonthStr, count: number): (MonthTotals & { month: MonthStr })[] {
  const months = Array.from({ length: count }, (_, i) => addMonths(lastMonth, i - count + 1));
  const totals = new Map(months.map((month) => [month, { spent: 0, income: 0 }]));
  for (const entry of book.entries.values()) {
    const bucket = totals.get(monthOf(entry.date));
    if (!bucket) continue;
    if (entry.type === 'expense') bucket.spent += entry.amount;
    else if (entry.type === 'income') bucket.income += entry.amount;
  }
  return months.map((month) => {
    const { spent, income } = totals.get(month)!;
    return { month, spent, income, saved: income - spent };
  });
}

export interface CategoryAmount {
  /** Null = expenses without a category. */
  categoryId: string | null;
  amount: Paise;
}

/** Expenses in `month` by category, biggest first. With `rollup`, children count towards their parent. */
export function spendingByCategory(book: Book, month: MonthStr, rollup: boolean): CategoryAmount[] {
  const sums = new Map<string | null, Paise>();
  for (const entry of book.entries.values()) {
    if (entry.type !== 'expense' || !inMonth(entry.date, month)) continue;
    let key = entry.category_id;
    if (rollup && key) key = book.categories.get(key)?.parent_id ?? key;
    sums.set(key, (sums.get(key) ?? 0) + entry.amount);
  }
  return [...sums].map(([categoryId, amount]) => ({ categoryId, amount })).sort((a, b) => b.amount - a.amount);
}

/**
 * Up to `limit` categories for the quick-add chips: the ones used most for `flow` in the 90 days
 * up to `today`, then by `rank` (default chips and seed order), then by name.
 */
export function topCategories(
  book: Book,
  flow: Flow,
  today: DateStr,
  rank: Map<string, number>,
  limit = 6,
): Category[] {
  const since = addDays(today, -90);
  const uses = new Map<string, number>();
  for (const entry of book.entries.values()) {
    if (entry.type === flow && entry.category_id && entry.date >= since && entry.date <= today) {
      uses.set(entry.category_id, (uses.get(entry.category_id) ?? 0) + 1);
    }
  }
  const rankOf = (id: string) => rank.get(id) ?? Number.MAX_SAFE_INTEGER;
  return [...book.categories.values()]
    .filter((category) => category.flow === flow && !category.archived)
    .sort(
      (a, b) =>
        (uses.get(b.id) ?? 0) - (uses.get(a.id) ?? 0) || rankOf(a.id) - rankOf(b.id) || a.name.localeCompare(b.name),
    )
    .slice(0, limit);
}

// ─── Budgets (§7.4) ───

/** The limit for a category (null = overall) in `month`: the record with the latest from_month ≤ month. */
export function limitFor(book: Book, categoryId: string | null, month: MonthStr): Paise | null {
  let best = null as Budget | null;
  for (const budget of book.budgets.values()) {
    if (budget.category_id !== categoryId || budget.from_month > month) continue;
    if (
      !best ||
      budget.from_month > best.from_month ||
      (budget.from_month === best.from_month && budget.updated_at > best.updated_at)
    ) {
      best = budget;
    }
  }
  return best ? best.monthly_limit : null;
}

export type BudgetLevel = 'ok' | 'warn' | 'over';

/** Green under 80 %, amber from 80 % to 100 %, red over 100 %. */
export function budgetLevel(spent: Paise, limit: Paise): BudgetLevel {
  if (spent > limit) return 'over';
  return spent >= limit * 0.8 ? 'warn' : 'ok';
}

export interface BudgetRow {
  /** Null = the overall limit. */
  categoryId: string | null;
  limit: Paise;
  spent: Paise;
  level: BudgetLevel;
  /** 1 = a child shown under its budgeted parent. */
  depth: 0 | 1;
}

export interface BudgetView {
  overall: BudgetRow | null;
  categories: BudgetRow[];
  /** Spending in categories with no limit of their own or from their parent. */
  notBudgeted: Paise;
}

export function budgetView(book: Book, month: MonthStr): BudgetView {
  const byCategory = new Map<string | null, Paise>();
  let total = 0;
  for (const entry of book.entries.values()) {
    if (entry.type !== 'expense' || !inMonth(entry.date, month)) continue;
    total += entry.amount;
    byCategory.set(entry.category_id, (byCategory.get(entry.category_id) ?? 0) + entry.amount);
  }
  const children = (parentId: string) =>
    [...book.categories.values()].filter((category) => category.parent_id === parentId);
  const spentIn = (id: string) =>
    (byCategory.get(id) ?? 0) + children(id).reduce((sum, child) => sum + (byCategory.get(child.id) ?? 0), 0);

  const limits = new Map<string, Paise>();
  for (const id of new Set([...book.budgets.values()].map((b) => b.category_id))) {
    if (id === null || !book.categories.has(id)) continue;
    const limit = limitFor(book, id, month);
    if (limit !== null) limits.set(id, limit);
  }
  const row = (categoryId: string, depth: 0 | 1): BudgetRow => {
    const spent = spentIn(categoryId);
    const limit = limits.get(categoryId)!;
    return { categoryId, limit, spent, level: budgetLevel(spent, limit), depth };
  };

  const name = (id: string) => book.categories.get(id)!.name;
  const tops = [...limits.keys()]
    .filter((id) => {
      const parentId = book.categories.get(id)!.parent_id;
      return !parentId || !limits.has(parentId);
    })
    .sort((a, b) => name(a).localeCompare(name(b)));
  const categories: BudgetRow[] = [];
  for (const id of tops) {
    categories.push(row(id, 0));
    for (const child of children(id).sort((a, b) => a.name.localeCompare(b.name))) {
      if (limits.has(child.id)) categories.push(row(child.id, 1));
    }
  }

  let notBudgeted = 0;
  for (const [categoryId, amount] of byCategory) {
    const parentId = categoryId ? book.categories.get(categoryId)?.parent_id : null;
    const covered = (categoryId && limits.has(categoryId)) || (parentId && limits.has(parentId));
    if (!covered) notBudgeted += amount;
  }

  const overallLimit = limitFor(book, null, month);
  const overall =
    overallLimit === null
      ? null
      : { categoryId: null, limit: overallLimit, spent: total, level: budgetLevel(total, overallLimit), depth: 0 as const };
  return { overall, categories, notBudgeted };
}

/** What's left of a limit per remaining day of the month, today included (0 when nothing is left). */
export function leftPerDay(limit: Paise, spent: Paise, today: DateStr): Paise {
  return Math.max(0, Math.floor((limit - spent) / daysLeftInMonth(today)));
}

// ─── Net worth (§7.6) ───

/** All account balances (cards count negative) plus the value of every holding, at the end of `date`. */
export function netWorth(book: Book, date: DateStr): Paise {
  let total = 0;
  for (const amount of balances(book, date).values()) total += amount;
  for (const holding of book.holdings.values()) total += holdingValue(book, holding, date);
  return total;
}

/** Net worth at the end of each of the previous 11 months, then today. */
export function netWorthSeries(book: Book, today: DateStr): { month: MonthStr; date: DateStr; value: Paise }[] {
  const points: { month: MonthStr; date: DateStr; value: Paise }[] = [];
  for (let back = 11; back >= 1; back--) {
    const month = addMonths(monthOf(today), -back);
    const date = monthEnd(month);
    points.push({ month, date, value: netWorth(book, date) });
  }
  points.push({ month: monthOf(today), date: today, value: netWorth(book, today) });
  return points;
}

/** Entries in `month` (or all months when null), newest first. */
export function entriesIn(book: Book, month: MonthStr | null): Entry[] {
  return [...book.entries.values()]
    .filter((entry) => month === null || inMonth(entry.date, month))
    .sort((a, b) => b.date.localeCompare(a.date) || b.created_at.localeCompare(a.created_at));
}
