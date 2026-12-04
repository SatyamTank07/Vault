import { formatMonthShort } from '../../lib/hisab/dates';
import { formatINR } from '../../lib/hisab/money';
import type { MonthStr, Paise } from '../../lib/hisab/types';
import h from './hisab.module.css';

/** Income (green) and spending (accent) bars per month. */
export function IncomeSpendChart({ months }: { months: { month: MonthStr; income: Paise; spent: Paise }[] }) {
  const max = Math.max(1, ...months.flatMap((m) => [m.income, m.spent]));
  const pct = (value: Paise) => `${Math.round((value / max) * 100)}%`;
  return (
    <>
      <div className={h.chart}>
        {months.map((m) => (
          <div key={m.month} className={h.chartCol}>
            <i className={h.barIn} style={{ height: pct(m.income) }} title={`Income ${formatINR(m.income)}`} />
            <i className={h.barOut} style={{ height: pct(m.spent) }} title={`Spent ${formatINR(m.spent)}`} />
          </div>
        ))}
      </div>
      <div className={h.chartLabels}>
        {months.map((m) => (
          <span key={m.month}>{formatMonthShort(m.month)}</span>
        ))}
      </div>
    </>
  );
}

/** A filled line of values, oldest on the left. */
export function NetWorthChart({ points }: { points: { month: MonthStr; value: Paise }[] }) {
  if (points.length < 2) return null;
  const values = points.map((p) => p.value);
  const min = Math.min(...values);
  const span = Math.max(1, Math.max(...values) - min);
  const xy = points.map((p, i) => [(i / (points.length - 1)) * 300, 80 - ((p.value - min) / span) * 70] as const);
  const line = xy.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  return (
    <>
      <svg className={h.spark} viewBox="0 0 300 90" preserveAspectRatio="none" role="img" aria-label="Net worth trend">
        <polygon points={`0,90 ${line} 300,90`} fill="var(--accent-soft)" />
        <polyline points={line} fill="none" stroke="var(--accent)" strokeWidth="2.5" vectorEffect="non-scaling-stroke" />
      </svg>
      <div className={h.chartLabels}>
        <span>{formatMonthShort(points[0].month)}</span>
        <span>{formatMonthShort(points[Math.floor(points.length / 2)].month)}</span>
        <span>Now</span>
      </div>
    </>
  );
}
