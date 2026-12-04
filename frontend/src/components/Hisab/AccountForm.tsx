import { useRef, useState } from 'react';
import { Archive } from 'lucide-react';
import { newId } from '../../lib/hisab/ids';
import { ACCOUNT_TYPE_LABEL } from '../../lib/hisab/labels';
import { amountInputValue, parseAmount } from '../../lib/hisab/money';
import { put, remove } from '../../lib/hisab/store';
import { stamp, type Account, type AccountType } from '../../lib/hisab/types';
import { isReferenced, validateAccount } from '../../lib/hisab/validate';
import ui from '../ui/ui.module.css';
import { useHisabContext } from './context';
import { AmountInput, DeleteButton, Field } from './fields';
import h from './hisab.module.css';
import { Sheet } from './Sheet';

const TYPES = Object.keys(ACCOUNT_TYPE_LABEL) as AccountType[];

function dayOrNull(text: string): number | null {
  const day = Number(text);
  return Number.isInteger(day) && day >= 1 && day <= 31 ? day : null;
}

/** Add or edit an account. Cards ask for the amount owed and store it negated (§4.3). */
export function AccountForm({ account, onClose }: { account?: Account; onClose: () => void }) {
  const { book, today } = useHisabContext();
  const [name, setName] = useState(account?.name ?? '');
  const [type, setType] = useState<AccountType>(account?.type ?? 'bank');
  const card = type === 'credit_card';
  const startBalance = account ? (account.type === 'credit_card' ? -account.opening_balance : account.opening_balance) : 0;
  const [balanceText, setBalanceText] = useState(startBalance ? amountInputValue(startBalance) : '');
  const [openingDate, setOpeningDate] = useState(account?.opening_date ?? today);
  const [statementDay, setStatementDay] = useState(account?.statement_day ? String(account.statement_day) : '');
  const [dueDay, setDueDay] = useState(account?.due_day ? String(account.due_day) : '');
  const [icon, setIcon] = useState(account?.icon ?? '');
  const [error, setError] = useState<string | null>(null);
  const deletable = account ? !isReferenced(book, account.id) : false;
  const saving = useRef(false);

  // A card's balance is typed as the amount owed: keep the same money when switching to or from a card.
  const changeType = (next: AccountType) => {
    if ((next === 'credit_card') !== card) {
      const value = parseAmount(balanceText, { allowZero: true, allowNegative: true });
      if (value) setBalanceText(amountInputValue(-value));
    }
    setType(next);
  };

  const save = async (archived = account?.archived ?? false) => {
    if (saving.current) return;
    const balance = balanceText.trim() ? parseAmount(balanceText, { allowZero: true, allowNegative: !card }) : 0;
    if (balance === null) {
      setError(card ? 'Enter the amount owed (0 if nothing).' : 'Enter the balance (use − for an overdraft).');
      return;
    }
    const record = stamp<Account>({
      id: account?.id ?? newId(),
      created_at: account?.created_at,
      name: name.trim(),
      type,
      opening_balance: card ? -balance : balance,
      opening_date: openingDate,
      statement_day: card ? dayOrNull(statementDay) : null,
      due_day: card ? dayOrNull(dueDay) : null,
      icon: icon.trim() || null,
      archived,
    });
    const problem = validateAccount(record);
    if (problem) {
      setError(problem);
      return;
    }
    saving.current = true;
    try {
      await put('account', record);
    } finally {
      saving.current = false;
    }
    onClose();
  };

  return (
    <Sheet title={account ? 'Edit account' : 'New account'} onClose={onClose}>
      <form
        className={h.form}
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <div className={h.fieldRow}>
          <Field label="Name">
            <input className={h.input} value={name} autoFocus onChange={(event) => setName(event.target.value)} />
          </Field>
          <Field label="Type">
            <select className={h.input} value={type} onChange={(event) => changeType(event.target.value as AccountType)}>
              {TYPES.map((t) => (
                <option key={t} value={t}>
                  {ACCOUNT_TYPE_LABEL[t]}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <div className={h.fieldRow}>
          <Field label={card ? 'Amount owed' : 'Opening balance'}>
            <AmountInput value={balanceText} onChange={setBalanceText} />
          </Field>
          <Field label="As of the start of">
            <input
              className={h.input}
              type="date"
              value={openingDate}
              required
              onChange={(event) => setOpeningDate(event.target.value)}
            />
          </Field>
        </div>
        <p className={h.hint}>Any past date works. Entries before it don’t change this balance.</p>
        {card && (
          <div className={h.fieldRow}>
            <Field label="Statement day">
              <input
                className={h.input}
                inputMode="numeric"
                placeholder="1–31"
                value={statementDay}
                onChange={(event) => setStatementDay(event.target.value)}
              />
            </Field>
            <Field label="Due day">
              <input
                className={h.input}
                inputMode="numeric"
                placeholder="1–31"
                value={dueDay}
                onChange={(event) => setDueDay(event.target.value)}
              />
            </Field>
          </div>
        )}
        <Field label="Icon (emoji, optional)">
          <input className={h.input} value={icon} maxLength={4} onChange={(event) => setIcon(event.target.value)} />
        </Field>
        {error && <p className={h.error}>{error}</p>}
        <button type="submit" className={h.saveBtn}>
          Save
        </button>
        {account && (
          <div className={h.formActions}>
            <button type="button" className={`${ui.btn} ${ui.ghost} ${ui.sm}`} onClick={() => void save(!account.archived)}>
              <Archive size={14} />
              {account.archived ? 'Unarchive' : 'Archive'}
            </button>
            {deletable && (
              <DeleteButton
                onDelete={() => {
                  void remove(account.id);
                  onClose();
                }}
              />
            )}
          </div>
        )}
      </form>
    </Sheet>
  );
}
