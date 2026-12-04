import { useMemo, useState } from 'react';
import { Repeat, Tags } from 'lucide-react';
import { formatDay, monthOf } from '../../lib/hisab/dates';
import { accountName, categoryIcon, categoryName, pickableAccounts } from '../../lib/hisab/labels';
import { entriesIn } from '../../lib/hisab/ledger';
import { amountInputValue, formatINR } from '../../lib/hisab/money';
import type { Book, Entry, EntryType } from '../../lib/hisab/types';
import ui from '../ui/ui.module.css';
import { NO_FILTER, useHisabContext, type EntriesFilter } from './context';
import { MonthNav } from './fields';
import h from './hisab.module.css';

const TYPE_CHIPS: { value: EntryType | 'all'; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'expense', label: 'Expenses' },
  { value: 'income', label: 'Income' },
  { value: 'transfer', label: 'Transfers' },
];

function matches(book: Book, entry: Entry, filter: EntriesFilter): boolean {
  if (filter.type !== 'all' && entry.type !== filter.type) return false;
  if (filter.accountId && entry.account_id !== filter.accountId && entry.to_account_id !== filter.accountId) return false;
  if (filter.categoryId) {
    const parent = entry.category_id ? book.categories.get(entry.category_id)?.parent_id : null;
    if (entry.category_id !== filter.categoryId && parent !== filter.categoryId) return false;
  }
  if (filter.tag && !entry.tags.includes(filter.tag)) return false;
  return true;
}

function searchText(book: Book, entry: Entry): string {
  return [
    entry.note,
    entry.tags.join(' '),
    categoryName(book, entry.category_id, true),
    amountInputValue(entry.amount),
    formatINR(entry.amount),
  ]
    .join(' ')
    .toLowerCase();
}

/** §8 screen 4: a month of entries (or a search across all of them), grouped by day. */
export function Entries({ filter, setFilter }: { filter: EntriesFilter; setFilter: (filter: EntriesFilter) => void }) {
  const { book, today, month, setMonth, openEntryForm, openCategories } = useHisabContext();
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();

  const list = useMemo(
    () =>
      entriesIn(book, q ? null : month).filter(
        (entry) => matches(book, entry, filter) && (!q || searchText(book, entry).includes(q)),
      ),
    [book, month, filter, q],
  );
  const totals = useMemo(() => {
    let spent = 0;
    let income = 0;
    for (const entry of list) {
      if (entry.type === 'expense') spent += entry.amount;
      if (entry.type === 'income') income += entry.amount;
    }
    return { spent, income };
  }, [list]);
  const days = useMemo(() => {
    const byDay = new Map<string, Entry[]>();
    for (const entry of list) byDay.set(entry.date, [...(byDay.get(entry.date) ?? []), entry]);
    return [...byDay];
  }, [list]);
  const tags = useMemo(() => [...new Set([...book.entries.values()].flatMap((e) => e.tags))].sort(), [book]);
  const categories = [...book.categories.values()].sort((a, b) =>
    categoryName(book, a.id, true).localeCompare(categoryName(book, b.id, true)),
  );
  const filtered = filter.type !== 'all' || filter.accountId || filter.categoryId || filter.tag;

  return (
    <>
      <div className={h.toolbar}>
        {!q && <MonthNav month={month} onChange={setMonth} max={monthOf(today)} />}
        <div className={h.toolbarEnd}>
          <input
            className={h.search}
            type="search"
            placeholder="Search all months"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <button type="button" className={`${ui.btn} ${ui.ghost} ${ui.sm}`} onClick={openCategories}>
            <Tags size={14} />
            Categories
          </button>
        </div>
      </div>

      <div className={h.toolbar}>
        <div className={h.chips}>
          {TYPE_CHIPS.map((chip) => (
            <button
              key={chip.value}
              type="button"
              className={`${h.chip} ${filter.type === chip.value ? h.chipOn : ''}`}
              onClick={() => setFilter({ ...filter, type: chip.value })}
            >
              {chip.label}
            </button>
          ))}
          <select
            className={`${h.chip} ${filter.accountId ? h.chipOn : ''}`}
            value={filter.accountId ?? ''}
            onChange={(event) => setFilter({ ...filter, accountId: event.target.value || null })}
            aria-label="Account"
          >
            <option value="">All accounts</option>
            {pickableAccounts(book, [filter.accountId]).map((account) => (
              <option key={account.id} value={account.id}>
                {account.name}
              </option>
            ))}
          </select>
          <select
            className={`${h.chip} ${filter.categoryId ? h.chipOn : ''}`}
            value={filter.categoryId ?? ''}
            onChange={(event) => setFilter({ ...filter, categoryId: event.target.value || null })}
            aria-label="Category"
          >
            <option value="">All categories</option>
            {categories.map((category) => (
              <option key={category.id} value={category.id}>
                {categoryName(book, category.id, true)}
              </option>
            ))}
          </select>
          {tags.length > 0 && (
            <select
              className={`${h.chip} ${filter.tag ? h.chipOn : ''}`}
              value={filter.tag ?? ''}
              onChange={(event) => setFilter({ ...filter, tag: event.target.value || null })}
              aria-label="Tag"
            >
              <option value="">All tags</option>
              {tags.map((tag) => (
                <option key={tag} value={tag}>
                  #{tag}
                </option>
              ))}
            </select>
          )}
          {filtered && (
            <button type="button" className={h.link} onClick={() => setFilter(NO_FILTER)}>
              Clear
            </button>
          )}
        </div>
      </div>

      <div className={`${h.card} ${h.sumBar}`}>
        <div>
          Spent<b>{formatINR(totals.spent)}</b>
        </div>
        <div>
          Income<b className={h.inc}>{formatINR(totals.income)}</b>
        </div>
        <div>
          Net<b>{formatINR(totals.income - totals.spent, { sign: 'always' })}</b>
        </div>
        <div>
          Entries<b>{list.length}</b>
        </div>
      </div>

      {days.length === 0 ? (
        <div className={ui.empty}>
          <strong>{q ? `Nothing matches “${query.trim()}”` : 'No entries'}</strong>
          {q ? 'Search looks at notes, tags, categories and amounts.' : 'Use + Add to record spending or income.'}
        </div>
      ) : (
        days.map(([date, entries]) => {
          const net = entries.reduce(
            (sum, e) => sum + (e.type === 'income' ? e.amount : e.type === 'expense' ? -e.amount : 0),
            0,
          );
          return (
            <div key={date} className={h.day}>
              <div className={h.dayHead}>
                <span>{formatDay(date)}</span>
                <span className="tnum">{net === 0 ? '' : formatINR(net, { sign: 'always' })}</span>
              </div>
              <div className={h.list}>
                {entries.map((entry) => (
                  <EntryRow key={entry.id} book={book} entry={entry} onOpen={() => openEntryForm({ entry })} />
                ))}
              </div>
            </div>
          );
        })
      )}
    </>
  );
}

function EntryRow({ book, entry, onOpen }: { book: Book; entry: Entry; onOpen: () => void }) {
  const transfer = entry.type === 'transfer';
  const title = entry.note || (transfer ? 'Transfer' : categoryName(book, entry.category_id));
  const where = transfer
    ? `${accountName(book, entry.account_id)} → ${accountName(book, entry.to_account_id)}`
    : `${entry.note ? `${categoryName(book, entry.category_id)} · ` : ''}${accountName(book, entry.account_id)}`;
  return (
    <button type="button" className={h.row} onClick={onOpen}>
      <span className={h.icon}>{transfer ? '⇄' : categoryIcon(book, entry.category_id)}</span>
      <span className={h.grow}>
        <span className={h.title} style={{ display: 'block' }}>
          {title}
        </span>
        <span className={h.sub} style={{ display: 'block' }}>
          {where}
          {entry.tags.map((tag) => ` #${tag}`).join('')}
          {entry.rule_id && (
            <>
              {' '}
              <span className={h.tag} title="Posted by a recurring rule">
                <Repeat size={10} /> recurring
              </span>
            </>
          )}
        </span>
      </span>
      <span className={`${h.amt} ${transfer ? h.amtXfer : entry.type === 'income' ? h.inc : ''}`}>
        {formatINR(transfer ? entry.amount : entry.type === 'income' ? entry.amount : -entry.amount, {
          sign: transfer ? 'never' : 'always',
        })}
      </span>
    </button>
  );
}
