import { useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { newId } from '../../lib/hisab/ids';
import { pickableAccounts } from '../../lib/hisab/labels';
import { cardStatement, topCategories } from '../../lib/hisab/ledger';
import { amountInputValue, formatINR, parseAmount } from '../../lib/hisab/money';
import { seedRank } from '../../lib/hisab/seed';
import { put, remove } from '../../lib/hisab/store';
import { stamp, type Book, type Category, type Entry, type EntryType, type Flow } from '../../lib/hisab/types';
import { openedAfter, validateEntry } from '../../lib/hisab/validate';
import { formatLongDate } from '../../lib/hisab/dates';
import ui from '../ui/ui.module.css';
import { useHisabContext, type EntryFormRequest } from './context';
import { AccountSelect, DeleteButton, Field } from './fields';
import h from './hisab.module.css';
import { lastAccountId, rememberAccount } from './hooks';
import { Sheet } from './Sheet';

const TYPES: { value: EntryType; label: string }[] = [
  { value: 'expense', label: 'Expense' },
  { value: 'income', label: 'Income' },
  { value: 'transfer', label: 'Transfer' },
];

/** "Food, #Trip  goa" → ["food", "trip", "goa"] */
function parseTags(text: string): string[] {
  const tags = text
    .split(/[,\s]+/)
    .map((tag) => tag.replace(/^#+/, '').trim().toLowerCase())
    .filter(Boolean);
  return [...new Set(tags)];
}

function startAccount(book: Book): string | null {
  const accounts = pickableAccounts(book);
  const last = lastAccountId();
  return accounts.find((a) => a.id === last)?.id ?? accounts.find((a) => a.type !== 'investment')?.id ?? null;
}

/** Quick add (new entry) and the edit form for an existing one (§8 screen 3). */
export function EntryForm({ request, onClose }: { request: EntryFormRequest; onClose: () => void }) {
  const { book, userId, today, openCategories, goTo } = useHisabContext();
  const editing = request.entry ?? null;
  const start: Partial<Entry> = editing ?? request.draft ?? {};
  const canAddAnother = !editing && !request.draft?.id;

  const [type, setType] = useState<EntryType>(start.type ?? 'expense');
  const [amountText, setAmountText] = useState(start.amount ? amountInputValue(start.amount) : '');
  const [categoryId, setCategoryId] = useState<string | null>(start.category_id ?? null);
  const [accountId, setAccountId] = useState<string | null>(start.account_id ?? startAccount(book));
  const [toAccountId, setToAccountId] = useState<string | null>(start.to_account_id ?? null);
  const [date, setDate] = useState(start.date ?? today);
  const [note, setNote] = useState(start.note ?? '');
  const [tagsText, setTagsText] = useState((start.tags ?? []).join(', '));
  const [holdingId, setHoldingId] = useState<string | null>(start.holding_id ?? null);
  const [showMore, setShowMore] = useState(!!(start.tags?.length || start.holding_id));
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const amountRef = useRef<HTMLInputElement>(null);
  const saving = useRef(false);

  const rank = useMemo(() => seedRank(userId), [userId]);
  const flow: Flow | null = type === 'transfer' ? null : type;
  const chips = useMemo(() => {
    if (!flow) return [];
    const top = topCategories(book, flow, today, rank);
    const current = categoryId ? book.categories.get(categoryId) : undefined;
    return current && current.flow === flow && !top.some((c) => c.id === current.id) ? [current, ...top.slice(0, 5)] : top;
  }, [book, flow, today, rank, categoryId]);
  const toCard = type === 'transfer' && toAccountId ? cardStatement(book, toAccountId, today) : null;
  const before = accountId ? openedAfter(book, { account_id: accountId, to_account_id: type === 'transfer' ? toAccountId : null, date }) : null;
  const holdings = [...book.holdings.values()].filter((holding) => !holding.archived || holding.id === holdingId);

  if (pickableAccounts(book).length === 0 && !editing) {
    return (
      <Sheet title="Add" onClose={onClose}>
        <p className={h.hint}>Add an account first: cash, a bank account, a wallet or a card.</p>
        <button
          type="button"
          className={h.saveBtn}
          onClick={() => {
            onClose();
            goTo('accounts');
          }}
        >
          Go to Accounts
        </button>
      </Sheet>
    );
  }

  const switchType = (next: EntryType) => {
    setType(next);
    setError(null);
    const current = categoryId ? book.categories.get(categoryId) : undefined;
    if (!current || current.flow !== next) setCategoryId(null);
  };

  const save = async (another: boolean) => {
    if (saving.current) return;
    const amount = parseAmount(amountText);
    if (amount === null) {
      setError('Enter an amount above zero (at most 2 decimals).');
      return;
    }
    const record = stamp<Entry>({
      id: editing?.id ?? request.draft?.id ?? newId(),
      created_at: editing?.created_at,
      type,
      date,
      amount,
      account_id: accountId ?? '',
      to_account_id: type === 'transfer' ? toAccountId : null,
      category_id: type === 'transfer' ? null : categoryId,
      note: note.trim(),
      tags: parseTags(tagsText),
      holding_id: type === 'income' ? holdingId : null,
      rule_id: editing?.rule_id ?? request.draft?.rule_id ?? null,
      rule_date: editing?.rule_date ?? request.draft?.rule_date ?? null,
    });
    const problem = validateEntry(book, record, !editing);
    if (problem) {
      setError(problem);
      return;
    }
    saving.current = true;
    try {
      await put('entry', record, { deterministic: request.deterministic });
    } finally {
      saving.current = false;
    }
    if (accountId) rememberAccount(accountId);
    if (another && canAddAnother) {
      setAmountText('');
      setNote('');
      setError(null);
      amountRef.current?.focus();
    } else {
      onClose();
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLFormElement>) => {
    if (event.key === 'Enter' && event.shiftKey) {
      event.preventDefault();
      void save(true);
    }
  };

  return (
    <Sheet title={editing ? 'Edit entry' : 'Add'} onClose={onClose}>
      <form
        className={h.form}
        onKeyDown={onKeyDown}
        onSubmit={(event) => {
          event.preventDefault();
          void save(false);
        }}
      >
        <div className={h.typeSeg} role="group" aria-label="Type">
          {TYPES.map((option) => (
            <button
              key={option.value}
              type="button"
              className={type === option.value ? h.on : undefined}
              aria-pressed={type === option.value}
              onClick={() => switchType(option.value)}
            >
              {option.label}
            </button>
          ))}
        </div>

        <div className={h.amountBox}>
          <span>₹</span>
          <input
            ref={amountRef}
            className={h.amountInput}
            inputMode="decimal"
            autoComplete="off"
            autoFocus
            placeholder="0"
            aria-label="Amount"
            value={amountText}
            onChange={(event) => setAmountText(event.target.value)}
          />
        </div>

        {flow && (
          <>
            <span className={h.label}>Category</span>
            <div className={h.chips}>
              {chips.map((category) => (
                <button
                  key={category.id}
                  type="button"
                  className={`${h.chip} ${category.id === categoryId ? h.chipOn : ''}`}
                  onClick={() => setCategoryId(category.id)}
                >
                  {category.icon ?? (category.parent_id ? book.categories.get(category.parent_id)?.icon : null) ?? '•'}{' '}
                  {category.name}
                </button>
              ))}
              <button type="button" className={`${h.chip} ${picking ? h.chipOn : ''}`} onClick={() => setPicking(!picking)}>
                More…
              </button>
            </div>
            {picking && (
              <CategoryList
                book={book}
                flow={flow}
                selected={categoryId}
                onPick={(id) => {
                  setCategoryId(id);
                  setPicking(false);
                }}
                onManage={() => {
                  onClose();
                  openCategories();
                }}
              />
            )}
          </>
        )}

        {type === 'transfer' ? (
          <div className={h.fieldRow}>
            <Field label="From">
              <AccountSelect book={book} value={accountId} onChange={setAccountId} />
            </Field>
            <Field label="To">
              <AccountSelect book={book} value={toAccountId} onChange={setToAccountId} />
            </Field>
          </div>
        ) : (
          <Field label={type === 'income' ? 'Into' : 'From'}>
            <AccountSelect book={book} value={accountId} onChange={setAccountId} />
          </Field>
        )}
        {toCard && toCard.statementDue > 0 && (
          <p className={h.hint}>
            Statement due <b>{formatINR(toCard.statementDue)}</b> by {formatLongDate(toCard.dueDate)}.{' '}
            <button type="button" className={h.link} onClick={() => setAmountText(amountInputValue(toCard.statementDue))}>
              Fill amount
            </button>
          </p>
        )}

        <div className={h.fieldRow}>
          <Field label="Date">
            <input className={h.input} type="date" value={date} required onChange={(event) => setDate(event.target.value)} />
          </Field>
          <Field label="Note">
            <input className={h.input} value={note} placeholder="Optional" onChange={(event) => setNote(event.target.value)} />
          </Field>
        </div>
        {before && (
          <p className={h.hint}>
            This is before {before.name}’s opening date, so it won’t change that balance (the opening balance already
            includes it).
          </p>
        )}

        {showMore ? (
          <>
            <Field label="Tags">
              <input
                className={h.input}
                value={tagsText}
                placeholder="trip, office"
                onChange={(event) => setTagsText(event.target.value)}
              />
            </Field>
            {type === 'income' && holdings.length > 0 && (
              <Field label="Dividend from">
                <select className={h.input} value={holdingId ?? ''} onChange={(event) => setHoldingId(event.target.value || null)}>
                  <option value="">Not a dividend</option>
                  {holdings.map((holding) => (
                    <option key={holding.id} value={holding.id}>
                      {holding.name}
                    </option>
                  ))}
                </select>
              </Field>
            )}
          </>
        ) : (
          <button type="button" className={h.toggleLink} onClick={() => setShowMore(true)}>
            + Tags{type === 'income' ? ' and dividend' : ''}
          </button>
        )}

        {error && <p className={h.error}>{error}</p>}
        <button type="submit" className={h.saveBtn}>
          Save
        </button>
        <div className={h.formActions}>
          <span className={h.hint}>{canAddAnother ? 'Enter saves · Shift+Enter saves and adds another' : ''}</span>
          {editing && (
            <DeleteButton
              onDelete={() => {
                void remove(editing.id);
                onClose();
              }}
            />
          )}
        </div>
      </form>
    </Sheet>
  );
}

/** Every category of one flow, parents with their children, with a search box. */
function CategoryList({
  book,
  flow,
  selected,
  onPick,
  onManage,
}: {
  book: Book;
  flow: Flow;
  selected: string | null;
  onPick: (id: string) => void;
  onManage: () => void;
}) {
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const all = [...book.categories.values()].filter((c) => c.flow === flow && (!c.archived || c.id === selected));
  const parents = all.filter((c) => !c.parent_id).sort((a, b) => a.name.localeCompare(b.name));
  const childrenOf = (id: string) => all.filter((c) => c.parent_id === id).sort((a, b) => a.name.localeCompare(b.name));
  const matches = (c: Category) => !q || c.name.toLowerCase().includes(q);

  return (
    <div>
      <input
        className={h.input}
        style={{ marginTop: 8 }}
        placeholder="Search categories"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      <div className={h.pickList}>
        {parents.map((parent) => {
          const children = childrenOf(parent.id).filter(matches);
          if (!matches(parent) && children.length === 0) return null;
          return (
            <div key={parent.id}>
              <button type="button" className={h.pickItem} onClick={() => onPick(parent.id)}>
                {parent.icon ?? '•'} <b>{parent.name}</b>
              </button>
              {children.map((child) => (
                <button key={child.id} type="button" className={`${h.pickItem} ${h.pickChild}`} onClick={() => onPick(child.id)}>
                  {child.name}
                </button>
              ))}
            </div>
          );
        })}
      </div>
      <button type="button" className={`${ui.btn} ${ui.ghost} ${ui.sm}`} style={{ marginTop: 8 }} onClick={onManage}>
        Manage categories
      </button>
    </div>
  );
}
