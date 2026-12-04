import { useMemo, useRef, useState } from 'react';
import { daysBetween, formatShortDate } from '../../lib/hisab/dates';
import { accountName, categoryIcon } from '../../lib/hisab/labels';
import { formatINR } from '../../lib/hisab/money';
import { buildOccurrence, dueItems, withSkipped, type DueItem, type RuleDue } from '../../lib/hisab/recurring';
import { put } from '../../lib/hisab/store';
import { validateEntry, validateTrade } from '../../lib/hisab/validate';
import type { DateStr, Rule } from '../../lib/hisab/types';
import ui from '../ui/ui.module.css';
import { ConfirmSip } from './ConfirmSip';
import { useHisabContext } from './context';
import h from './hisab.module.css';

function whenLabel(date: DateStr, today: DateStr): { text: string; tone: string } {
  const days = daysBetween(today, date);
  if (days < 0) return { text: 'Overdue', tone: h.tagNeg };
  if (days === 0) return { text: 'Today', tone: h.tagAcc };
  return { text: days === 1 ? 'Tomorrow' : `In ${days} days`, tone: '' };
}

/** Recurring occurrences to confirm and card bills to pay (§7.7). */
export function DueCard() {
  const { book, userId, today, openEntryForm, openRules } = useHisabContext();
  const items = useMemo(() => dueItems(book, userId, today), [book, userId, today]);
  const [sip, setSip] = useState<RuleDue | null>(null);

  const post = async (item: RuleDue) => {
    if (item.rule.makes === 'trade') {
      setSip(item);
      return;
    }
    const occurrence = buildOccurrence(book, item.rule, item.date, item.id, new Date().toISOString());
    if (!occurrence) return;
    // A record that wouldn't pass the form goes to the form, so the user can fix it.
    const problem =
      occurrence.kind === 'entry'
        ? validateEntry(book, occurrence.record, true)
        : validateTrade(book, occurrence.record);
    if (problem) {
      if (occurrence.kind === 'entry') openEntryForm({ draft: occurrence.record });
      else setSip(item);
      return;
    }
    await put(occurrence.kind, occurrence.record, { deterministic: true });
  };

  const edit = (item: RuleDue) => {
    if (item.rule.makes === 'trade') {
      setSip(item);
      return;
    }
    const occurrence = buildOccurrence(book, item.rule, item.date, item.id, new Date().toISOString());
    if (occurrence?.kind === 'entry') openEntryForm({ draft: occurrence.record });
  };

  // Quick skips of the same rule: build on the copy this card last wrote, not the one it rendered.
  const written = useRef(new Map<string, Rule>());
  const skip = (item: RuleDue) => {
    const mine = written.current.get(item.rule.id);
    const base = mine && mine.updated_at >= item.rule.updated_at ? mine : item.rule;
    const next = withSkipped(base, item.date, new Date().toISOString());
    written.current.set(next.id, next);
    return put('rule', next);
  };

  const row = (item: DueItem) => {
    const when = whenLabel(item.date, today);
    if (item.kind === 'card') {
      return (
        <div key={`card-${item.account.id}`} className={h.dueRow}>
          <span className={h.icon}>💳</span>
          <div className={h.grow}>
            <div className={h.title}>Pay {item.account.name}</div>
            <div className={h.sub}>
              Due {formatShortDate(item.statement.dueDate)} <span className={`${h.tag} ${when.tone}`}>{when.text}</span>
            </div>
          </div>
          <span className={h.amt}>{formatINR(item.statement.statementDue)}</span>
          <div className={h.rowActions}>
            <button
              type="button"
              className={`${ui.btn} ${ui.primary} ${ui.sm}`}
              onClick={() =>
                openEntryForm({
                  draft: { type: 'transfer', to_account_id: item.account.id, amount: item.statement.statementDue },
                })
              }
            >
              Pay
            </button>
          </div>
        </div>
      );
    }
    const { rule } = item;
    const icon = rule.makes === 'trade' ? '📈' : categoryIcon(book, rule.template.category_id);
    const from = rule.makes === 'trade' ? rule.template.funding_account_id : rule.template.account_id;
    return (
      <div key={item.id} className={h.dueRow}>
        <span className={h.icon}>{icon}</span>
        <div className={h.grow}>
          <div className={h.title}>{rule.name}</div>
          <div className={h.sub}>
            {formatShortDate(item.date)} · {accountName(book, from)}{' '}
            <span className={`${h.tag} ${when.tone}`}>{when.text}</span>
          </div>
        </div>
        <span className={h.amt}>{formatINR(rule.template.amount)}</span>
        <div className={h.rowActions}>
          <button type="button" className={`${ui.btn} ${ui.primary} ${ui.sm}`} onClick={() => void post(item)}>
            Post
          </button>
          <button type="button" className={`${ui.btn} ${ui.ghost} ${ui.sm}`} onClick={() => edit(item)}>
            Edit
          </button>
          <button type="button" className={`${ui.btn} ${ui.ghost} ${ui.sm}`} onClick={() => void skip(item)}>
            Skip
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className={h.card}>
      <div className={h.cardHead}>
        <span>Due{items.length > 0 ? ` · ${items.length}` : ''}</span>
        <button type="button" className={h.link} onClick={openRules}>
          Recurring
        </button>
      </div>
      {items.length === 0 ? (
        <p className={`${h.muted} ${h.small}`}>Nothing due. Rent, bills and SIPs you set up as recurring show up here.</p>
      ) : (
        items.map(row)
      )}
      {sip && <ConfirmSip due={sip} onClose={() => setSip(null)} />}
    </div>
  );
}
