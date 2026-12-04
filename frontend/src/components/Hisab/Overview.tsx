import { useMemo } from 'react';
import { addDays, addMonths, formatShortDate, monthEnd, monthOf, monthStart } from '../../lib/hisab/dates';
import { summarizeAll, totalsOf } from '../../lib/hisab/invest';
import { categoryIcon, categoryName } from '../../lib/hisab/labels';
import { limitFor, monthlySeries, monthTotals, netWorth, netWorthSeries, spendingByCategory } from '../../lib/hisab/ledger';
import { formatINR, formatPercent } from '../../lib/hisab/money';
import type { Paise } from '../../lib/hisab/types';
import { IncomeSpendChart, NetWorthChart } from './charts';
import { useHisabContext } from './context';
import { DueCard } from './DueCard';
import { MonthNav } from './fields';
import h from './hisab.module.css';

/** ₹18,40,000 on wide screens, ₹18.4L on phones. */
function Amount({ paise }: { paise: Paise }) {
  return (
    <>
      <span className={h.full}>{formatINR(paise)}</span>
      <span className={h.compact}>{formatINR(paise, { compact: true })}</span>
    </>
  );
}

/** §8 screen 2: tiles, Due, income vs spending, where it went, net worth. */
export function Overview() {
  const { book, today, month, setMonth, showEntries } = useHisabContext();
  const thisMonth = monthOf(today);
  // The month's last day, or today for the current month.
  const asOf = month === thisMonth ? today : monthEnd(month);

  const totals = useMemo(() => monthTotals(book, month), [book, month]);
  const lastMonth = useMemo(() => monthTotals(book, addMonths(month, -1)), [book, month]);
  const worth = useMemo(() => netWorth(book, asOf), [book, asOf]);
  const worthBefore = useMemo(() => netWorth(book, addDays(monthStart(month), -1)), [book, month]);
  const invest = useMemo(() => totalsOf(summarizeAll(book, asOf)), [book, asOf]);
  const series = useMemo(() => monthlySeries(book, month, 6), [book, month]);
  const spending = useMemo(() => spendingByCategory(book, month, true), [book, month]);
  const worthSeries = useMemo(() => netWorthSeries(book, today), [book, today]);
  const overallLimit = limitFor(book, null, month);

  const change = worth - worthBefore;
  const top = spending.slice(0, 5);
  const maxSpend = Math.max(1, ...top.map((s) => s.amount));
  const investGainRatio = invest.invested > 0 ? invest.gain / invest.invested : null;

  return (
    <>
      <div className={h.toolbar}>
        <MonthNav month={month} onChange={setMonth} max={thisMonth} />
      </div>

      <div className={h.tiles}>
        <div className={h.card}>
          <div className={h.tileLabel}>Net worth</div>
          <div className={h.tileVal}>
            <Amount paise={worth} />
          </div>
          <div className={h.tileSub}>
            <span className={change >= 0 ? h.inc : h.neg}>{formatINR(change, { sign: 'always' })}</span> since{' '}
            {formatShortDate(monthStart(month))}
          </div>
        </div>
        <div className={h.card}>
          <div className={h.tileLabel}>Spent</div>
          <div className={h.tileVal}>
            <Amount paise={totals.spent} />
          </div>
          <div className={h.tileSub}>
            {overallLimit !== null
              ? `of ${formatINR(overallLimit)} · ${Math.round((totals.spent / Math.max(1, overallLimit)) * 100)}%`
              : `${formatINR(lastMonth.spent)} last month`}
          </div>
        </div>
        <div className={h.card}>
          <div className={h.tileLabel}>Income</div>
          <div className={`${h.tileVal} ${h.inc}`}>
            <Amount paise={totals.income} />
          </div>
          <div className={h.tileSub}>
            {totals.income > 0 ? `Saved ${formatPercent(totals.saved / totals.income, { sign: false })}` : 'No income yet'}
          </div>
        </div>
        <div className={h.card}>
          <div className={h.tileLabel}>Investments</div>
          <div className={h.tileVal}>
            <Amount paise={invest.value} />
          </div>
          <div className={h.tileSub}>
            <span className={invest.gain >= 0 ? h.inc : h.neg}>
              {formatINR(invest.gain, { sign: 'always' })} ({formatPercent(investGainRatio)})
            </span>{' '}
            · XIRR {formatPercent(invest.xirr, { sign: false })}
          </div>
        </div>
      </div>

      <div className={h.grid2}>
        <div className={h.stack}>
          <DueCard />
          <div className={h.card}>
            <div className={h.cardHead}>
              <span>Income vs spending</span>
              <span className={h.legend}>
                <span>
                  <i className={h.barIn} />
                  Income
                </span>
                <span>
                  <i className={h.barOut} />
                  Spent
                </span>
              </span>
            </div>
            <IncomeSpendChart months={series} />
          </div>
        </div>
        <div className={h.stack}>
          <div className={h.card}>
            <div className={h.cardHead}>
              <span>Where it went</span>
              {spending.length > top.length && (
                <button type="button" className={h.link} onClick={() => showEntries({ type: 'expense' })}>
                  {spending.length - top.length} more
                </button>
              )}
            </div>
            {top.length === 0 ? (
              <p className={`${h.muted} ${h.small}`}>No spending this month.</p>
            ) : (
              top.map((item) => (
                <button
                  key={item.categoryId ?? 'none'}
                  type="button"
                  className={h.catRow}
                  style={{ width: '100%', textAlign: 'left' }}
                  onClick={() => showEntries({ type: 'expense', categoryId: item.categoryId })}
                >
                  <span>{categoryIcon(book, item.categoryId)}</span>
                  <span className={h.title}>{categoryName(book, item.categoryId)}</span>
                  <b className="tnum">{formatINR(item.amount)}</b>
                  <div className={h.bar}>
                    <i style={{ width: `${(item.amount / maxSpend) * 100}%` }} />
                  </div>
                </button>
              ))
            )}
          </div>
          <div className={h.card}>
            <div className={h.cardHead}>
              <span>Net worth</span>
              <span className={`${h.muted} ${h.small}`}>12 months</span>
            </div>
            <NetWorthChart points={worthSeries} />
          </div>
        </div>
      </div>
    </>
  );
}
