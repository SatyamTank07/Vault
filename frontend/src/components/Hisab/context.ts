import { createContext, useContext } from 'react';
import type { Book, DateStr, Entry, EntryType, MonthStr } from '../../lib/hisab/types';

export type HisabTab = 'overview' | 'entries' | 'accounts' | 'invest' | 'budgets';

export interface EntriesFilter {
  type: EntryType | 'all';
  accountId: string | null;
  categoryId: string | null;
  tag: string | null;
}

export const NO_FILTER: EntriesFilter = { type: 'all', accountId: null, categoryId: null, tag: null };

/** What the entry form opens with: an entry to edit, or a draft for a new one. */
export interface EntryFormRequest {
  entry?: Entry;
  draft?: Partial<Entry>;
  /** The draft's id is a recurring occurrence's; keep the other device's copy if it posted first. */
  deterministic?: boolean;
}

export interface HisabContextValue {
  book: Book;
  userId: string;
  today: DateStr;
  /** The month the Overview, Entries and Budgets tabs show. */
  month: MonthStr;
  setMonth: (month: MonthStr) => void;
  openEntryForm: (request: EntryFormRequest) => void;
  /** Switch to Entries with these filters. */
  showEntries: (filter: Partial<EntriesFilter>) => void;
  openRules: () => void;
  openCategories: () => void;
  goTo: (tab: HisabTab) => void;
}

export const HisabContext = createContext<HisabContextValue | null>(null);

export function useHisabContext(): HisabContextValue {
  const value = useContext(HisabContext);
  if (!value) throw new Error('Hisab components must be inside HisabApp.');
  return value;
}
