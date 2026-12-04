import { useState } from 'react';
import { formatShortDate } from '../../lib/hisab/dates';
import { priceAt } from '../../lib/hisab/invest';
import { amountInputValue, formatPrice, formatUnits, parseAmount, round3 } from '../../lib/hisab/money';
import { withSkipped, type RuleDue } from '../../lib/hisab/recurring';
import { put } from '../../lib/hisab/store';
import type { Trade, TradeRule } from '../../lib/hisab/types';
import { validateTrade } from '../../lib/hisab/validate';
import ui from '../ui/ui.module.css';
import { useHisabContext } from './context';
import { AccountSelect, AmountInput, Field } from './fields';
import h from './hisab.module.css';
import { Sheet } from './Sheet';

/** Confirm one SIP instalment: amount, optional NAV (else the last price), account and charges (§8 screen 8). */
export function ConfirmSip({ due, onClose }: { due: RuleDue; onClose: () => void }) {
  const { book } = useHisabContext();
  const rule = due.rule as TradeRule;
  const t = rule.template;
  const holding = book.holdings.get(t.holding_id);
  const [amountText, setAmountText] = useState(amountInputValue(t.amount));
  const [navText, setNavText] = useState('');
  const [fundingId, setFundingId] = useState<string | null>(t.funding_account_id);
  const [chargesText, setChargesText] = useState(t.charges ? amountInputValue(t.charges) : '');
  const [error, setError] = useState<string | null>(null);

  const last = priceAt(book, t.holding_id, due.date);
  const navBlank = navText.trim() === '';
  const nav = Number(navText.replace(/,/g, '').trim());
  // Blank means the last known price; anything typed must be a real NAV.
  const usingNav = !navBlank && Number.isFinite(nav) && nav > 0;
  const price = usingNav ? nav : navBlank ? last?.price ?? null : null;
  const amount = parseAmount(amountText);
  const units = amount && price ? round3(amount / 100 / price) : null;

  const post = async () => {
    if (!navBlank && !usingNav) {
      setError('Enter the NAV as a number above zero, or leave it blank for the last price.');
      return;
    }
    const charges = chargesText.trim() ? parseAmount(chargesText, { allowZero: true }) : 0;
    if (amount === null || charges === null) {
      setError('Check the amount and charges.');
      return;
    }
    if (!units) {
      setError('Enter the NAV: this fund has no price yet.');
      return;
    }
    const now = new Date().toISOString();
    const trade: Trade = {
      id: due.id,
      holding_id: t.holding_id,
      side: 'buy',
      date: due.date,
      amount,
      units,
      charges,
      tax: 0,
      funding_account_id: fundingId,
      rule_id: rule.id,
      rule_date: due.date,
      created_at: now,
      updated_at: now,
    };
    const problem = validateTrade(book, trade);
    if (problem) {
      setError(problem);
      return;
    }
    await put('trade', trade);
    onClose();
  };

  const skip = async () => {
    await put('rule', withSkipped(rule, due.date, new Date().toISOString()));
    onClose();
  };

  return (
    <Sheet title={`${rule.name} · ${formatShortDate(due.date)}`} onClose={onClose}>
      <p className={h.hint}>{holding ? holding.name : 'This fund was deleted.'}</p>
      <div className={h.fieldRow}>
        <Field label="Amount">
          <AmountInput value={amountText} onChange={setAmountText} autoFocus />
        </Field>
        <Field label="NAV (optional)">
          <input
            className={h.input}
            inputMode="decimal"
            placeholder={last ? String(last.price) : 'Price per unit'}
            value={navText}
            onChange={(event) => setNavText(event.target.value)}
          />
        </Field>
      </div>
      <p className={h.hint}>
        {units
          ? `≈ ${formatUnits(units, 'units')} units at ${formatPrice(price!)}${usingNav ? '' : ` (last price, ${formatShortDate(last!.date)})`}`
          : 'No price yet: enter the NAV.'}
      </p>
      <div className={h.fieldRow}>
        <Field label="From">
          <AccountSelect book={book} value={fundingId} onChange={setFundingId} none="Not from an account" />
        </Field>
        <Field label="Charges">
          <AmountInput value={chargesText} onChange={setChargesText} />
        </Field>
      </div>
      {error && <p className={h.error}>{error}</p>}
      <button type="button" className={h.saveBtn} onClick={() => void post()}>
        Post
      </button>
      <div className={h.formActions}>
        <span />
        <button type="button" className={`${ui.btn} ${ui.ghost} ${ui.sm}`} onClick={() => void skip()}>
          Skip this one
        </button>
      </div>
    </Sheet>
  );
}
