import { Fragment, useMemo, useState } from 'react';
import { Plus } from 'lucide-react';
import { daysBetween, formatShortDate } from '../../lib/hisab/dates';
import { chargesThisFY, groupHoldings, summarizeAll, totalsOf, type HoldingSummary } from '../../lib/hisab/invest';
import { ASSET_LABEL, accountName } from '../../lib/hisab/labels';
import { formatINR, formatPercent, formatPrice, formatUnits } from '../../lib/hisab/money';
import type { AssetType } from '../../lib/hisab/types';
import ui from '../ui/ui.module.css';
import { useHisabContext } from './context';
import h from './hisab.module.css';
import { HoldingForm } from './HoldingForm';
import { HoldingPanel } from './HoldingPanel';

/** §8 screen 6: totals, holdings grouped by type or platform, and a detail panel. */
export function Invest() {
  const { book, today } = useHisabContext();
  const [by, setBy] = useState<'type' | 'platform'>('type');
  const [showClosed, setShowClosed] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  const summaries = useMemo(() => summarizeAll(book, today), [book, today]);
  const totals = useMemo(() => totalsOf(summaries), [summaries]);
  const charges = useMemo(() => chargesThisFY(book, today), [book, today]);
  // Closed and archived holdings stay hidden until asked for; the tiles still count them (the money is still held).
  const visible = summaries.filter((s) => showClosed || (!s.closed && !s.holding.archived));
  const closedCount = summaries.filter((s) => s.closed || s.holding.archived).length;
  const groups = groupHoldings(visible, by);
  const selected = summaries.find((s) => s.holding.id === selectedId) ?? null;
  const groupName = (key: string) => (by === 'type' ? ASSET_LABEL[key as AssetType] : accountName(book, key));

  const gainCell = (gain: number, invested: number) => (
    <span className={gain >= 0 ? h.inc : h.neg}>
      {formatINR(gain, { sign: 'always' })}
      <span className={h.sub}> {formatPercent(invested > 0 ? gain / invested : null)}</span>
    </span>
  );

  const priceCell = (s: HoldingSummary) => {
    if (s.holding.asset_type === 'fd') {
      return (
        <span className={h.sub}>
          {s.holding.rate}% · {s.holding.maturity_date ? `matures ${formatShortDate(s.holding.maturity_date)}` : ''}
        </span>
      );
    }
    if (!s.price) return '—';
    return (
      <>
        {formatPrice(s.price.price)}
        {s.stale && <span className={h.stale}>⚠ {daysBetween(s.price.date, today)} days old</span>}
      </>
    );
  };

  return (
    <>
      <div className={h.tiles}>
        <div className={h.card}>
          <div className={h.tileLabel}>Invested</div>
          <div className={h.tileVal}>{formatINR(totals.invested)}</div>
        </div>
        <div className={h.card}>
          <div className={h.tileLabel}>Current value</div>
          <div className={h.tileVal}>{formatINR(totals.value)}</div>
        </div>
        <div className={h.card}>
          <div className={h.tileLabel}>Gain</div>
          <div className={`${h.tileVal} ${totals.gain >= 0 ? h.inc : h.neg}`}>{formatINR(totals.gain, { sign: 'always' })}</div>
          <div className={h.tileSub}>
            {formatPercent(totals.invested > 0 ? totals.gain / totals.invested : null)} · XIRR{' '}
            {formatPercent(totals.xirr, { sign: false })}
          </div>
        </div>
        <div className={h.card}>
          <div className={h.tileLabel}>Charges & tax this FY</div>
          <div className={h.tileVal}>{formatINR(charges)}</div>
          <div className={h.tileSub}>Realised {formatINR(totals.realised, { sign: 'always' })}</div>
        </div>
      </div>

      <div className={h.toolbar}>
        <div className={`${h.typeSeg} ${h.two}`} style={{ width: 240 }}>
          <button type="button" className={by === 'type' ? h.on : undefined} onClick={() => setBy('type')}>
            By type
          </button>
          <button type="button" className={by === 'platform' ? h.on : undefined} onClick={() => setBy('platform')}>
            By platform
          </button>
        </div>
        <div className={h.toolbarEnd}>
          {closedCount > 0 && (
            <button type="button" className={h.link} onClick={() => setShowClosed(!showClosed)}>
              {showClosed ? 'Hide' : 'Show'} closed and archived ({closedCount})
            </button>
          )}
          <button type="button" className={`${ui.btn} ${ui.primary} ${ui.sm}`} onClick={() => setAdding(true)}>
            <Plus size={14} />
            Holding
          </button>
        </div>
      </div>

      {visible.length === 0 ? (
        <div className={ui.empty}>
          <strong>No holdings yet</strong>
          Add a mutual fund, stock, gold or an FD with what you hold today.
        </div>
      ) : (
        <div className={h.split}>
          <div className={`${h.card} ${h.tableCard}`}>
            <div className={h.tableWrap}>
              <table className={h.tbl}>
                <thead>
                  <tr>
                    <th>Holding</th>
                    <th>Units</th>
                    <th>Price</th>
                    <th>Invested</th>
                    <th>Value</th>
                    <th>Gain</th>
                  </tr>
                </thead>
                <tbody>
                  {groups.map((group) => (
                    <Fragment key={group.key}>
                      <tr className={h.grpRow}>
                        <td colSpan={3}>{groupName(group.key)}</td>
                        <td>{formatINR(group.invested)}</td>
                        <td>{formatINR(group.value)}</td>
                        <td>{gainCell(group.gain, group.invested)}</td>
                      </tr>
                      {group.holdings.map((s) => (
                        <tr
                          key={s.holding.id}
                          className={`${h.holdingRow} ${s.holding.id === selectedId ? h.selected : ''}`}
                          onClick={() => setSelectedId(s.holding.id)}
                        >
                          <td>
                            {s.holding.name}
                            <span className={h.sub} style={{ display: 'block' }}>
                              {by === 'type' ? accountName(book, s.holding.account_id) : ASSET_LABEL[s.holding.asset_type]}
                            </span>
                          </td>
                          <td>{s.holding.asset_type === 'fd' ? '—' : formatUnits(s.units, s.holding.unit_label)}</td>
                          <td>{priceCell(s)}</td>
                          <td>{formatINR(s.invested)}</td>
                          <td>{formatINR(s.value)}</td>
                          <td>{gainCell(s.gain, s.invested)}</td>
                        </tr>
                      ))}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          {selected && <HoldingPanel key={selected.holding.id} summary={selected} onClose={() => setSelectedId(null)} />}
        </div>
      )}

      {adding && <HoldingForm onClose={() => setAdding(false)} />}
    </>
  );
}
