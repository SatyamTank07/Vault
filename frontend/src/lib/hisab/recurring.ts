import { addDays, dayOfMonth, shiftMonths } from './dates';
import { occurrenceId } from './ids';
import { priceAt } from './invest';
import { cardStatement, type CardStatement } from './ledger';
import { round3 } from './money';
import type { Account, Book, DateStr, Entry, Rule, Trade } from './types';

/** The Due list also shows occurrences this many days ahead, so they can be confirmed early. */
export const DUE_AHEAD_DAYS = 3;
const MAX_OCCURRENCES = 5000;

/**
 * Occurrence dates of `rule` from its start up to `until` (and its end date). Monthly and yearly
 * rules keep the start's day of month, clamped to shorter months; weekly ones step 7 × interval days.
 */
export function occurrenceDates(rule: Rule, until: DateStr): DateStr[] {
  const last = rule.end_date && rule.end_date < until ? rule.end_date : until;
  const step = Math.max(1, Math.floor(rule.interval));
  const day = dayOfMonth(rule.start_date);
  const dates: DateStr[] = [];
  for (let k = 0; k < MAX_OCCURRENCES; k++) {
    const date =
      rule.frequency === 'weekly'
        ? addDays(rule.start_date, 7 * step * k)
        : shiftMonths(rule.start_date, (rule.frequency === 'yearly' ? 12 : 1) * step * k, day);
    if (date > last) break;
    dates.push(date);
  }
  return dates;
}

export type OccurrenceState = 'posted' | 'skipped' | 'pending';

/**
 * Posted if its record exists; skipped if the date was skipped or the posted record was deleted
 * (so auto-post never brings it back); otherwise pending. `id` is occurrenceId(user, rule, date).
 */
export function occurrenceState(book: Book, rule: Rule, date: DateStr, id: string): OccurrenceState {
  if (book.entries.has(id) || book.trades.has(id)) return 'posted';
  if (book.deleted.has(id) || rule.skipped.includes(date)) return 'skipped';
  return 'pending';
}

export interface RuleDue {
  kind: 'rule';
  date: DateStr;
  rule: Rule;
  /** Id the posted entry or trade gets. */
  id: string;
}
export interface CardDue {
  kind: 'card';
  date: DateStr;
  account: Account;
  statement: CardStatement;
}
export type DueItem = RuleDue | CardDue;

function pendingOccurrences(book: Book, userId: string, rule: Rule, until: DateStr): RuleDue[] {
  const due: RuleDue[] = [];
  for (const date of occurrenceDates(rule, until)) {
    const id = occurrenceId(userId, rule.id, date);
    if (occurrenceState(book, rule, date, id) === 'pending') due.push({ kind: 'rule', date, rule, id });
  }
  return due;
}

/** Pending occurrences up to today + DUE_AHEAD_DAYS of rules that aren't paused, plus card bills still due. */
export function dueItems(book: Book, userId: string, today: DateStr): DueItem[] {
  const items: DueItem[] = [];
  const until = addDays(today, DUE_AHEAD_DAYS);
  for (const rule of book.rules.values()) {
    if (!rule.paused) items.push(...pendingOccurrences(book, userId, rule, until));
  }
  for (const account of book.accounts.values()) {
    if (account.archived || account.type !== 'credit_card') continue;
    const statement = cardStatement(book, account.id, today);
    if (statement && statement.statementDue > 0) items.push({ kind: 'card', date: statement.dueDate, account, statement });
  }
  return items.sort((a, b) => a.date.localeCompare(b.date));
}

/** Pending occurrences up to today of auto-post rules. A SIP waits (stays in Due) until its holding has a price. */
export function autoPostCandidates(book: Book, userId: string, today: DateStr): RuleDue[] {
  const ready: RuleDue[] = [];
  for (const rule of book.rules.values()) {
    if (!rule.auto_post || rule.paused) continue;
    for (const due of pendingOccurrences(book, userId, rule, today)) {
      if (rule.makes === 'trade' && !priceAt(book, rule.template.holding_id, due.date)) continue;
      ready.push(due);
    }
  }
  return ready;
}

export type Occurrence = { kind: 'entry'; record: Entry } | { kind: 'trade'; record: Trade };

/**
 * The entry or trade `rule` makes on `date`, with id `id`. A SIP's units come from `nav` when
 * given, else the holding's last price; returns null when there's no price at all.
 */
export function buildOccurrence(
  book: Book,
  rule: Rule,
  date: DateStr,
  id: string,
  now: string,
  nav: number | null = null,
): Occurrence | null {
  const common = { id, date, rule_id: rule.id, rule_date: date, created_at: now, updated_at: now };
  if (rule.makes === 'entry') {
    const t = rule.template;
    return {
      kind: 'entry',
      record: {
        ...common,
        type: t.type,
        amount: t.amount,
        account_id: t.account_id,
        to_account_id: t.type === 'transfer' ? t.to_account_id : null,
        category_id: t.type === 'transfer' ? null : t.category_id,
        note: t.note || rule.name,
        tags: [...t.tags],
        holding_id: null,
      },
    };
  }
  const t = rule.template;
  const price = nav && nav > 0 ? nav : priceAt(book, t.holding_id, date)?.price;
  if (!price) return null;
  return {
    kind: 'trade',
    record: {
      ...common,
      holding_id: t.holding_id,
      side: 'buy',
      amount: t.amount,
      units: round3(t.amount / 100 / price),
      charges: t.charges,
      tax: 0,
      funding_account_id: t.funding_account_id,
    },
  };
}

/** `rule` with `date` added to its skipped dates. */
export function withSkipped(rule: Rule, date: DateStr, now: string): Rule {
  return { ...rule, skipped: [...new Set([...rule.skipped, date])].sort(), updated_at: now };
}

/** The earliest pending occurrence (overdue ones first), or null when the rule has ended. */
export function nextOccurrence(book: Book, userId: string, rule: Rule, today: DateStr): DateStr | null {
  const daysPerStep = rule.frequency === 'weekly' ? 7 : rule.frequency === 'monthly' ? 31 : 366;
  const span = daysPerStep * Math.max(1, rule.interval);
  // Dates can be posted or skipped ahead of time, so widen the window until a pending one shows up.
  for (let steps = 1; steps <= 64; steps *= 2) {
    const horizon = addDays(today, span * steps);
    const next = pendingOccurrences(book, userId, rule, horizon)[0];
    if (next) return next.date;
    if (rule.end_date && rule.end_date <= horizon) return null;
  }
  return null;
}
