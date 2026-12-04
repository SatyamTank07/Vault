import { useRef, useState } from 'react';
import { newId } from '../../lib/hisab/ids';
import { amountInputValue, formatPrice, parseAmount } from '../../lib/hisab/money';
import { put, remove } from '../../lib/hisab/store';
import { stamp, type Holding, type Side, type Trade } from '../../lib/hisab/types';
import { validateTrade, validateTradeRemoval } from '../../lib/hisab/validate';
import { useHisabContext } from './context';
import { AccountSelect, AmountInput, DeleteButton, Field } from './fields';
import h from './hisab.module.css';
import { Sheet } from './Sheet';

/** A buy or sell (an FD's deposit or closing). Funding "none" = an opening position touching no account. */
export function TradeForm({
  holding,
  trade,
  side: startSide = 'buy',
  older = false,
  onClose,
}: {
  holding: Holding;
  trade?: Trade;
  side?: Side;
  /** "Add older trade": no account by default. */
  older?: boolean;
  onClose: () => void;
}) {
  const { book, today } = useHisabContext();
  const fd = holding.asset_type === 'fd';
  const [side, setSide] = useState<Side>(trade?.side ?? startSide);
  const [date, setDate] = useState(trade?.date ?? (fd && side === 'buy' ? holding.start_date ?? today : today));
  const [amountText, setAmountText] = useState(trade ? amountInputValue(trade.amount) : '');
  const [unitsText, setUnitsText] = useState(trade?.units ? String(trade.units) : '');
  const [chargesText, setChargesText] = useState(trade?.charges ? amountInputValue(trade.charges) : '');
  const [taxText, setTaxText] = useState(trade?.tax ? amountInputValue(trade.tax) : '');
  const [fundingId, setFundingId] = useState<string | null>(
    trade ? trade.funding_account_id : older ? null : holding.account_id,
  );
  const [error, setError] = useState<string | null>(null);
  const saving = useRef(false);

  const amount = parseAmount(amountText);
  const units = Number(unitsText);
  const impliedPrice = !fd && amount && units > 0 ? amount / 100 / units : null;
  const labels = fd
    ? { buy: 'Deposit', sell: 'Close FD', amount: side === 'buy' ? 'Principal' : 'Amount received', tax: 'TDS' }
    : { buy: 'Buy', sell: 'Sell', amount: side === 'buy' ? 'Amount paid' : 'Amount received', tax: 'Tax' };

  const save = async () => {
    if (saving.current) return;
    const charges = chargesText.trim() ? parseAmount(chargesText, { allowZero: true }) : 0;
    const tax = taxText.trim() ? parseAmount(taxText, { allowZero: true }) : 0;
    if (amount === null || charges === null || tax === null) {
      setError('Check the amounts.');
      return;
    }
    const record = stamp<Trade>({
      id: trade?.id ?? newId(),
      created_at: trade?.created_at,
      holding_id: holding.id,
      side,
      date,
      amount,
      units: fd ? null : units,
      charges,
      tax,
      funding_account_id: fundingId,
      rule_id: trade?.rule_id ?? null,
      rule_date: trade?.rule_date ?? null,
    });
    if (!date || date > today) {
      setError('Pick a date up to today.');
      return;
    }
    const problem = validateTrade(book, record);
    if (problem) {
      setError(problem);
      return;
    }
    saving.current = true;
    try {
      await put('trade', record);
    } finally {
      saving.current = false;
    }
    onClose();
  };

  return (
    <Sheet title={`${trade ? 'Edit' : labels[side]} · ${holding.name}`} onClose={onClose}>
      <form
        className={h.form}
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        {!trade && (
          <div className={`${h.typeSeg} ${h.two}`}>
            {(['buy', 'sell'] as Side[]).map((value) => (
              <button key={value} type="button" className={side === value ? h.on : undefined} onClick={() => setSide(value)}>
                {labels[value]}
              </button>
            ))}
          </div>
        )}
        <div className={h.fieldRow}>
          <Field label="Date">
            <input
              className={h.input}
              type="date"
              value={date}
              required
              max={today}
              onChange={(event) => setDate(event.target.value)}
            />
          </Field>
          <Field label={labels.amount}>
            <AmountInput value={amountText} onChange={setAmountText} autoFocus />
          </Field>
        </div>
        {!fd && (
          <>
            <Field label={holding.unit_label === 'g' ? 'Grams' : holding.unit_label === 'shares' ? 'Shares' : 'Units'}>
              <input
                className={h.input}
                inputMode="decimal"
                value={unitsText}
                onChange={(event) => setUnitsText(event.target.value)}
              />
            </Field>
            {impliedPrice && <p className={h.hint}>Price per unit: {formatPrice(impliedPrice)}</p>}
          </>
        )}
        <div className={h.fieldRow}>
          <Field label="Charges">
            <AmountInput value={chargesText} onChange={setChargesText} />
          </Field>
          <Field label={labels.tax}>
            <AmountInput value={taxText} onChange={setTaxText} />
          </Field>
        </div>
        <Field label={side === 'buy' ? 'Paid from' : 'Received into'}>
          <AccountSelect
            book={book}
            value={fundingId}
            onChange={setFundingId}
            none={side === 'buy' ? 'No account (already held)' : 'No account'}
          />
        </Field>
        {error && <p className={h.error}>{error}</p>}
        <button type="submit" className={h.saveBtn}>
          Save
        </button>
        {trade && (
          <div className={h.formActions}>
            <span />
            <DeleteButton
              onDelete={() => {
                const problem = validateTradeRemoval(book, trade);
                if (problem) {
                  setError(problem);
                  return;
                }
                void remove(trade.id);
                onClose();
              }}
            />
          </div>
        )}
      </form>
    </Sheet>
  );
}
