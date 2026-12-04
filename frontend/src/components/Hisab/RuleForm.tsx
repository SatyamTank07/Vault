import { useRef, useState } from 'react';
import { addDays } from '../../lib/hisab/dates';
import { newId, occurrenceId } from '../../lib/hisab/ids';
import { categoryName } from '../../lib/hisab/labels';
import { amountInputValue, parseAmount } from '../../lib/hisab/money';
import { occurrenceDates, occurrenceState } from '../../lib/hisab/recurring';
import { put, remove } from '../../lib/hisab/store';
import { stamp, type EntryType, type Frequency, type Rule } from '../../lib/hisab/types';
import { validateRule } from '../../lib/hisab/validate';
import { useHisabContext } from './context';
import { AccountSelect, AmountInput, DeleteButton, Field } from './fields';
import h from './hisab.module.css';
import { Sheet } from './Sheet';

const FREQUENCIES: { value: Frequency; label: string }[] = [
  { value: 'weekly', label: 'Week(s)' },
  { value: 'monthly', label: 'Month(s)' },
  { value: 'yearly', label: 'Year(s)' },
];

/** Add or edit a recurring rule (§8 screen 8). Editing never changes occurrences already posted. */
export function RuleForm({ rule, onClose }: { rule?: Rule; onClose: () => void }) {
  const { book, userId, today } = useHisabContext();
  const entry = rule?.makes === 'entry' ? rule.template : null;
  const sip = rule?.makes === 'trade' ? rule.template : null;
  const [name, setName] = useState(rule?.name ?? '');
  const [makes, setMakes] = useState<'entry' | 'trade'>(rule?.makes ?? 'entry');
  const [type, setType] = useState<EntryType>(entry?.type ?? 'expense');
  const [amountText, setAmountText] = useState(rule ? amountInputValue(rule.template.amount) : '');
  const [accountId, setAccountId] = useState<string | null>(entry?.account_id ?? sip?.funding_account_id ?? null);
  const [toAccountId, setToAccountId] = useState<string | null>(entry?.to_account_id ?? null);
  const [categoryId, setCategoryId] = useState<string | null>(entry?.category_id ?? null);
  const [note, setNote] = useState(entry?.note ?? '');
  const [holdingId, setHoldingId] = useState<string | null>(sip?.holding_id ?? null);
  const [chargesText, setChargesText] = useState(sip?.charges ? amountInputValue(sip.charges) : '');
  const [frequency, setFrequency] = useState<Frequency>(rule?.frequency ?? 'monthly');
  const [intervalText, setIntervalText] = useState(String(rule?.interval ?? 1));
  const [startDate, setStartDate] = useState(rule?.start_date ?? today);
  const [endDate, setEndDate] = useState(rule?.end_date ?? '');
  const [autoPost, setAutoPost] = useState(rule?.auto_post ?? false);
  const [error, setError] = useState<string | null>(null);
  const saving = useRef(false);

  const funds = [...book.holdings.values()].filter((x) => x.asset_type !== 'fd' && (!x.archived || x.id === holdingId));
  const categories = [...book.categories.values()]
    .filter((c) => type !== 'transfer' && c.flow === type && (!c.archived || c.id === categoryId))
    .sort((a, b) => categoryName(book, a.id, true).localeCompare(categoryName(book, b.id, true)));

  const build = (): Rule | string => {
    const amount = parseAmount(amountText);
    if (amount === null) return 'Enter an amount.';
    const charges = chargesText.trim() ? parseAmount(chargesText, { allowZero: true }) : 0;
    if (charges === null) return 'Check the charges.';
    const common = {
      id: rule?.id ?? newId(),
      created_at: rule?.created_at,
      name: name.trim(),
      frequency,
      interval: Number(intervalText),
      start_date: startDate,
      end_date: endDate || null,
      auto_post: autoPost,
      skipped: rule?.skipped ?? [],
      paused: rule?.paused ?? false,
    };
    if (makes === 'entry') {
      return stamp<Rule>({
        ...common,
        makes: 'entry',
        template: {
          type,
          amount,
          account_id: accountId ?? '',
          to_account_id: type === 'transfer' ? toAccountId : null,
          category_id: type === 'transfer' ? null : categoryId,
          note: note.trim(),
          tags: entry?.tags ?? [],
        },
      });
    }
    return stamp<Rule>({
      ...common,
      makes: 'trade',
      template: { holding_id: holdingId ?? '', amount, funding_account_id: accountId, charges },
    });
  };

  const draft = build();
  // Past dates that are neither posted nor skipped: what Due, or auto-post, will pick up. Counted on edits
  // too, since a new start date or frequency can make dates that don't line up with ones already posted.
  const pastDates =
    typeof draft === 'string'
      ? 0
      : occurrenceDates(draft, addDays(today, -1)).filter(
          (date) => occurrenceState(book, draft, date, occurrenceId(userId, draft.id, date)) === 'pending',
        ).length;

  const save = async () => {
    if (saving.current) return;
    if (typeof draft === 'string') {
      setError(draft);
      return;
    }
    const problem = validateRule(book, draft);
    if (problem) {
      setError(problem);
      return;
    }
    saving.current = true;
    try {
      await put('rule', draft);
    } finally {
      saving.current = false;
    }
    onClose();
  };

  return (
    <Sheet title={rule ? 'Edit recurring' : 'New recurring'} onClose={onClose}>
      <form
        className={h.form}
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <Field label="Name">
          <input
            className={h.input}
            value={name}
            autoFocus
            placeholder="Rent, Netflix, Index fund SIP"
            onChange={(event) => setName(event.target.value)}
          />
        </Field>
        <span className={h.label}>Makes</span>
        <div className={`${h.typeSeg} ${h.two}`}>
          <button type="button" className={makes === 'entry' ? h.on : undefined} disabled={!!rule} onClick={() => setMakes('entry')}>
            An entry
          </button>
          <button type="button" className={makes === 'trade' ? h.on : undefined} disabled={!!rule} onClick={() => setMakes('trade')}>
            A SIP
          </button>
        </div>

        {makes === 'entry' ? (
          <>
            <div className={h.fieldRow}>
              <Field label="Type">
                <select className={h.input} value={type} onChange={(event) => setType(event.target.value as EntryType)}>
                  <option value="expense">Expense</option>
                  <option value="income">Income</option>
                  <option value="transfer">Transfer</option>
                </select>
              </Field>
              <Field label="Amount">
                <AmountInput value={amountText} onChange={setAmountText} />
              </Field>
            </div>
            <div className={h.fieldRow}>
              <Field label={type === 'income' ? 'Into' : 'From'}>
                <AccountSelect book={book} value={accountId} onChange={setAccountId} />
              </Field>
              {type === 'transfer' ? (
                <Field label="To">
                  <AccountSelect book={book} value={toAccountId} onChange={setToAccountId} />
                </Field>
              ) : (
                <Field label="Category">
                  <select className={h.input} value={categoryId ?? ''} onChange={(event) => setCategoryId(event.target.value || null)}>
                    <option value="">Pick a category</option>
                    {categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {categoryName(book, c.id, true)}
                      </option>
                    ))}
                  </select>
                </Field>
              )}
            </div>
            <Field label="Note">
              <input className={h.input} value={note} placeholder="Optional" onChange={(event) => setNote(event.target.value)} />
            </Field>
          </>
        ) : (
          <>
            <Field label="Fund or stock">
              <select className={h.input} value={holdingId ?? ''} onChange={(event) => setHoldingId(event.target.value || null)}>
                <option value="">Pick a holding</option>
                {funds.map((fund) => (
                  <option key={fund.id} value={fund.id}>
                    {fund.name}
                  </option>
                ))}
              </select>
            </Field>
            <div className={h.fieldRow}>
              <Field label="Amount">
                <AmountInput value={amountText} onChange={setAmountText} />
              </Field>
              <Field label="Charges">
                <AmountInput value={chargesText} onChange={setChargesText} />
              </Field>
            </div>
            <Field label="Paid from">
              <AccountSelect book={book} value={accountId} onChange={setAccountId} none="Not from an account" />
            </Field>
          </>
        )}

        <div className={h.fieldRow}>
          <Field label="Every">
            <input
              className={h.input}
              inputMode="numeric"
              value={intervalText}
              onChange={(event) => setIntervalText(event.target.value)}
            />
          </Field>
          <Field label=" ">
            <select className={h.input} value={frequency} onChange={(event) => setFrequency(event.target.value as Frequency)}>
              {FREQUENCIES.map((f) => (
                <option key={f.value} value={f.value}>
                  {f.label}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <div className={h.fieldRow}>
          <Field label="Starts">
            <input className={h.input} type="date" value={startDate} required onChange={(event) => setStartDate(event.target.value)} />
          </Field>
          <Field label="Ends (optional)">
            <input className={h.input} type="date" value={endDate} onChange={(event) => setEndDate(event.target.value)} />
          </Field>
        </div>
        {pastDates > 0 && (
          <p className={h.hint}>
            <b>{pastDates}</b> past date{pastDates === 1 ? '' : 's'}{' '}
            {autoPost ? 'will be posted automatically.' : 'will show in Due to post or skip.'}
          </p>
        )}

        <span className={h.label}>Each time</span>
        <label className={h.check}>
          <input type="radio" checked={!autoPost} onChange={() => setAutoPost(false)} />
          Ask me first (shows in Due)
        </label>
        <label className={h.check}>
          <input type="radio" checked={autoPost} onChange={() => setAutoPost(true)} />
          Post automatically
        </label>

        {error && <p className={h.error}>{error}</p>}
        <button type="submit" className={h.saveBtn}>
          Save
        </button>
        {rule && (
          <div className={h.formActions}>
            <span className={h.hint}>Deleting keeps what it already posted.</span>
            <DeleteButton
              onDelete={() => {
                void remove(rule.id);
                onClose();
              }}
            />
          </div>
        )}
      </form>
    </Sheet>
  );
}
