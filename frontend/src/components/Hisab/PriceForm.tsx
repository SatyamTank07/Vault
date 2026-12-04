import { useRef, useState } from 'react';
import { formatShortDate } from '../../lib/hisab/dates';
import { newId } from '../../lib/hisab/ids';
import { priceAt } from '../../lib/hisab/invest';
import { formatPrice } from '../../lib/hisab/money';
import { put } from '../../lib/hisab/store';
import { stamp, type Holding, type Price } from '../../lib/hisab/types';
import { validatePrice } from '../../lib/hisab/validate';
import { useHisabContext } from './context';
import { Field } from './fields';
import h from './hisab.module.css';
import { Sheet } from './Sheet';

/** Record today's NAV or price by hand (there are no live prices). */
export function PriceForm({ holding, onClose }: { holding: Holding; onClose: () => void }) {
  const { book, today } = useHisabContext();
  const last = priceAt(book, holding.id, today);
  const [date, setDate] = useState(today);
  const [priceText, setPriceText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const saving = useRef(false);

  const save = async () => {
    if (saving.current) return;
    const record = stamp<Price>({ id: newId(), holding_id: holding.id, date, price: Number(priceText) });
    if (!date || date > today) {
      setError('Pick a date up to today.');
      return;
    }
    const problem = validatePrice(record);
    if (problem) {
      setError(problem);
      return;
    }
    saving.current = true;
    try {
      await put('price', record);
    } finally {
      saving.current = false;
    }
    onClose();
  };

  return (
    <Sheet title={`Update price · ${holding.name}`} onClose={onClose}>
      <form
        className={h.form}
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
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
          <Field label={holding.asset_type === 'mf' ? 'NAV' : 'Price per unit'}>
            <input
              className={h.input}
              inputMode="decimal"
              autoFocus
              value={priceText}
              onChange={(event) => setPriceText(event.target.value)}
            />
          </Field>
        </div>
        {last && (
          <p className={h.hint}>
            Last: {formatPrice(last.price)} on {formatShortDate(last.date)}
          </p>
        )}
        {error && <p className={h.error}>{error}</p>}
        <button type="submit" className={h.saveBtn}>
          Save
        </button>
      </form>
    </Sheet>
  );
}
