import { useRef, useState } from 'react';
import { formatMonth } from '../../lib/hisab/dates';
import { newId } from '../../lib/hisab/ids';
import { categoryName } from '../../lib/hisab/labels';
import { limitFor } from '../../lib/hisab/ledger';
import { amountInputValue, parseAmount } from '../../lib/hisab/money';
import { put } from '../../lib/hisab/store';
import { stamp, type Budget } from '../../lib/hisab/types';
import { validateBudget } from '../../lib/hisab/validate';
import ui from '../ui/ui.module.css';
import { useHisabContext } from './context';
import { AmountInput, Field } from './fields';
import h from './hisab.module.css';
import { Sheet } from './Sheet';

/**
 * Set a monthly limit from the month on screen onwards (§4.3 budget). `categoryId` undefined =
 * pick one; null = the overall limit. Earlier months keep their old limits.
 */
export function BudgetForm({ categoryId, onClose }: { categoryId?: string | null; onClose: () => void }) {
  const { book, month } = useHisabContext();
  const [target, setTarget] = useState<string | null>(categoryId ?? null);
  const choosing = categoryId === undefined;
  const current = limitFor(book, target, month);
  const [limitText, setLimitText] = useState(current ? amountInputValue(current) : '');
  const [error, setError] = useState<string | null>(null);
  const saving = useRef(false);
  const categories = [...book.categories.values()]
    .filter((c) => c.flow === 'expense' && !c.archived)
    .sort((a, b) => categoryName(book, a.id, true).localeCompare(categoryName(book, b.id, true)));

  const save = async (limit: number | null) => {
    if (saving.current) return;
    // One record per category and month: change it rather than stacking another.
    const same = [...book.budgets.values()].find((b) => b.category_id === target && b.from_month === month);
    const record = stamp<Budget>({
      id: same?.id ?? newId(),
      created_at: same?.created_at,
      category_id: target,
      monthly_limit: limit,
      from_month: month,
    });
    const problem = validateBudget(book, record);
    if (problem) {
      setError(problem);
      return;
    }
    saving.current = true;
    try {
      await put('budget', record);
    } finally {
      saving.current = false;
    }
    onClose();
  };

  const submit = () => {
    const limit = parseAmount(limitText);
    if (limit === null) {
      setError('Enter a monthly limit.');
      return;
    }
    void save(limit);
  };

  return (
    <Sheet title={target === null && !choosing ? 'Overall monthly limit' : 'Budget'} onClose={onClose}>
      <form
        className={h.form}
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        {choosing ? (
          <Field label="Category">
            <select className={h.input} value={target ?? ''} onChange={(event) => setTarget(event.target.value || null)}>
              <option value="">Everything (overall limit)</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {categoryName(book, c.id, true)}
                </option>
              ))}
            </select>
          </Field>
        ) : (
          <p className={h.hint}>{target ? categoryName(book, target, true) : 'All spending'}</p>
        )}
        <Field label="Monthly limit">
          <AmountInput value={limitText} onChange={setLimitText} autoFocus />
        </Field>
        <p className={h.hint}>Applies from {formatMonth(month)} on. A parent’s limit covers its sub-categories.</p>
        {error && <p className={h.error}>{error}</p>}
        <button type="submit" className={h.saveBtn}>
          Save
        </button>
        {current !== null && (
          <div className={h.formActions}>
            <span />
            <button type="button" className={`${ui.btn} ${ui.ghost} ${ui.sm}`} onClick={() => void save(null)}>
              Remove from {formatMonth(month)} on
            </button>
          </div>
        )}
      </form>
    </Sheet>
  );
}
