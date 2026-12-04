import { useEffect, useImperativeHandle, useMemo, useState, type Ref } from 'react';
import { monthOf, todayStr } from '../../lib/hisab/dates';
import { refreshHisab, useHisab } from '../../lib/hisab/store';
import type { MonthStr } from '../../lib/hisab/types';
import { Accounts } from './Accounts';
import { Banners } from './Banners';
import { Budgets } from './Budgets';
import { CategoriesManager } from './CategoriesManager';
import {
  HisabContext,
  NO_FILTER,
  type EntriesFilter,
  type EntryFormRequest,
  type HisabContextValue,
  type HisabTab,
} from './context';
import { Entries } from './Entries';
import { EntryForm } from './EntryForm';
import h from './hisab.module.css';
import { useToday } from './hooks';
import { Invest } from './Invest';
import { Overview } from './Overview';
import { RulesList } from './RulesList';

export interface HisabActions {
  openQuickAdd: () => void;
}

interface HisabAppProps {
  userId: string;
  tab: HisabTab;
  onTabChange: (tab: HisabTab) => void;
  actionsRef: Ref<HisabActions>;
}

/** Hisab, the personal-finance app inside Vault. App.tsx owns the header (tabs, Due pill, + Add). */
export default function HisabApp({ userId, tab, onTabChange, actionsRef }: HisabAppProps) {
  const hisab = useHisab();
  const today = useToday();
  const [month, setMonth] = useState<MonthStr>(() => monthOf(todayStr()));
  const [entryRequest, setEntryRequest] = useState<EntryFormRequest | null>(null);
  const [filter, setFilter] = useState<EntriesFilter>(NO_FILTER);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [categoriesOpen, setCategoriesOpen] = useState(false);

  // A new day can make recurring occurrences due or ready to auto-post.
  useEffect(() => {
    refreshHisab();
  }, [today]);

  const ready = hisab.status === 'ready';
  useImperativeHandle(actionsRef, () => ({ openQuickAdd: () => ready && setEntryRequest({}) }), [ready]);

  const context = useMemo<HisabContextValue>(
    () => ({
      book: hisab.book,
      userId,
      today,
      month,
      setMonth,
      openEntryForm: setEntryRequest,
      showEntries: (next) => {
        setFilter({ ...NO_FILTER, ...next });
        onTabChange('entries');
      },
      openRules: () => setRulesOpen(true),
      openCategories: () => setCategoriesOpen(true),
      goTo: onTabChange,
    }),
    [hisab.book, userId, today, month, onTabChange],
  );

  if (hisab.status !== 'ready') {
    return (
      <div className={h.app}>
        <div className={h.loading}>Opening Hisab…</div>
      </div>
    );
  }

  return (
    <HisabContext.Provider value={context}>
      <div className={h.app}>
        <Banners state={hisab} />
        <div className={h.page}>
          {tab === 'overview' && <Overview />}
          {tab === 'entries' && <Entries filter={filter} setFilter={setFilter} />}
          {tab === 'accounts' && <Accounts />}
          {tab === 'invest' && <Invest />}
          {tab === 'budgets' && <Budgets />}
        </div>
      </div>
      {entryRequest && <EntryForm request={entryRequest} onClose={() => setEntryRequest(null)} />}
      {rulesOpen && <RulesList onClose={() => setRulesOpen(false)} />}
      {categoriesOpen && <CategoriesManager onClose={() => setCategoriesOpen(false)} />}
    </HisabContext.Provider>
  );
}
