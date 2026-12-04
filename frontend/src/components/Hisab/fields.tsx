import { useState, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight, Trash2 } from 'lucide-react';
import { addMonths, formatMonth } from '../../lib/hisab/dates';
import { pickableAccounts } from '../../lib/hisab/labels';
import type { Account, Book, MonthStr } from '../../lib/hisab/types';
import ui from '../ui/ui.module.css';
import h from './hisab.module.css';

/** Small building blocks shared by the Hisab screens and forms. */

export function MonthNav({ month, onChange, max }: { month: MonthStr; onChange: (month: MonthStr) => void; max: MonthStr }) {
  return (
    <div className={h.monthNav}>
      <button type="button" onClick={() => onChange(addMonths(month, -1))} aria-label="Previous month">
        <ChevronLeft size={18} />
      </button>
      <span className={h.monthLabel}>{formatMonth(month)}</span>
      <button type="button" onClick={() => onChange(addMonths(month, 1))} disabled={month >= max} aria-label="Next month">
        <ChevronRight size={18} />
      </button>
    </div>
  );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label>
      <span className={h.label}>{label}</span>
      {children}
    </label>
  );
}

/** A plain amount box ("1,500.50"); the parent parses it with parseAmount. */
export function AmountInput({
  value,
  onChange,
  placeholder = '0',
  autoFocus,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  autoFocus?: boolean;
}) {
  return (
    <input
      className={h.input}
      inputMode="decimal"
      autoComplete="off"
      value={value}
      placeholder={placeholder}
      autoFocus={autoFocus}
      onChange={(event) => onChange(event.target.value)}
    />
  );
}

export function AccountSelect({
  book,
  value,
  onChange,
  none,
  filter,
}: {
  book: Book;
  value: string | null;
  onChange: (id: string | null) => void;
  /** Label for an empty choice; without it an account must be picked. */
  none?: string;
  filter?: (account: Account) => boolean;
}) {
  return (
    <select className={h.input} value={value ?? ''} onChange={(event) => onChange(event.target.value || null)}>
      {(none || !value) && <option value="">{none ?? 'Pick an account'}</option>}
      {pickableAccounts(book, [value], filter).map((account) => (
        <option key={account.id} value={account.id}>
          {account.name}
          {account.archived ? ' (archived)' : ''}
        </option>
      ))}
    </select>
  );
}

/** Delete that asks for a second tap. */
export function DeleteButton({ onDelete, label = 'Delete' }: { onDelete: () => void; label?: string }) {
  const [armed, setArmed] = useState(false);
  return (
    <button
      type="button"
      className={`${ui.btn} ${ui.sm} ${armed ? ui.danger : ui.ghost}`}
      onClick={() => (armed ? onDelete() : setArmed(true))}
      onBlur={() => setArmed(false)}
    >
      <Trash2 size={14} />
      {armed ? 'Tap again to delete' : label}
    </button>
  );
}
