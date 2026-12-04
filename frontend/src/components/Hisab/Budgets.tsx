import { useMemo, useState } from 'react';
import { Plus } from 'lucide-react';
import { monthOf } from '../../lib/hisab/dates';
import { categoryIcon, categoryName } from '../../lib/hisab/labels';
import { budgetView, leftPerDay, type BudgetRow } from '../../lib/hisab/ledger';
import { formatINR } from '../../lib/hisab/money';
import ui from '../ui/ui.module.css';
import { BudgetForm } from './BudgetForm';
import { useHisabContext } from './context';
import { MonthNav } from './fields';
import h from './hisab.module.css';

const LEVEL_CLASS = { ok: '', warn: h.warn, over: h.over };

function Bar({ row }: { row: BudgetRow }) {
  const width = Math.min(100, (row.spent / Math.max(1, row.limit)) * 100);
  return (
    <div className={`${h.bar} ${LEVEL_CLASS[row.level]}`}>
      <i style={{ width: `${width}%` }} />
    </div>
  );
}

/** §8 screen 7: the overall limit, category limits, and spending nothing covers. */
export function Budgets() {
  const { book, today, month, setMonth } = useHisabContext();
  const [form, setForm] = useState<{ categoryId?: string | null } | null>(null);
  const view = useMemo(() => budgetView(book, month), [book, month]);
  const current = month === monthOf(today);

  const overall = view.overall;
  const left = overall ? overall.limit - overall.spent : 0;

  return (
    <>
      <div className={h.toolbar}>
        <MonthNav month={month} onChange={setMonth} max={monthOf(today)} />
        <div className={h.toolbarEnd}>
          <button type="button" className={`${ui.btn} ${ui.primary} ${ui.sm}`} onClick={() => setForm({})}>
            <Plus size={14} />
            Budget
          </button>
        </div>
      </div>

      <button
        type="button"
        className={h.card}
        style={{ width: '100%', textAlign: 'left', marginBottom: 12 }}
        onClick={() => setForm({ categoryId: null })}
      >
        <div className={h.cardHead}>
          <span>Overall</span>
          <span className={`${h.small} ${h.muted}`}>{overall ? `${formatINR(overall.spent)} of ${formatINR(overall.limit)}` : 'No overall limit · tap to set'}</span>
        </div>
        {overall && (
          <>
            <Bar row={overall} />
            <p className={h.hint}>
              {left >= 0
                ? `${formatINR(left)} left${current ? ` · about ${formatINR(leftPerDay(overall.limit, overall.spent, today))} a day` : ''}`
                : `Over by ${formatINR(-left)}`}
            </p>
          </>
        )}
      </button>

      {view.categories.length === 0 ? (
        <div className={ui.empty}>
          <strong>No category budgets</strong>
          Use + Budget to set a monthly limit for a category.
        </div>
      ) : (
        <div className={h.list}>
          {view.categories.map((row) => (
            <button
              key={row.categoryId}
              type="button"
              className={`${h.budRow} ${row.depth === 1 ? h.budChild : ''}`}
              onClick={() => setForm({ categoryId: row.categoryId })}
            >
              <span className={h.budName}>
                {categoryIcon(book, row.categoryId)} {categoryName(book, row.categoryId, row.depth === 0)}
              </span>
              <Bar row={row} />
              <span className={h.budNums}>
                {formatINR(row.spent)} of {formatINR(row.limit)}
                {row.level === 'over' && <span className={h.neg}> · over</span>}
              </span>
            </button>
          ))}
        </div>
      )}
      <p className={h.hint} style={{ marginTop: 12 }}>
        Not budgeted this month: <b>{formatINR(view.notBudgeted)}</b>
      </p>

      {form && <BudgetForm categoryId={form.categoryId} onClose={() => setForm(null)} />}
    </>
  );
}
