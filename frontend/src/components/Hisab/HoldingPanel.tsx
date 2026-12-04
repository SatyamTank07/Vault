import { useState } from 'react';
import { X } from 'lucide-react';
import { formatLongDate, formatShortDate } from '../../lib/hisab/dates';
import { tradesOf, type HoldingSummary } from '../../lib/hisab/invest';
import { ASSET_LABEL, COMPOUNDING_LABEL, accountName } from '../../lib/hisab/labels';
import { formatINR, formatPercent, formatPrice, formatUnits } from '../../lib/hisab/money';
import type { Side, Trade } from '../../lib/hisab/types';
import ui from '../ui/ui.module.css';
import { useHisabContext } from './context';
import h from './hisab.module.css';
import { HoldingForm } from './HoldingForm';
import { PriceForm } from './PriceForm';
import { TradeForm } from './TradeForm';

type Dialog =
  | { kind: 'trade'; side: Side; trade?: Trade; older?: boolean }
  | { kind: 'price' }
  | { kind: 'edit' };

/** Details, actions and trades of one holding (§8 screen 6). */
export function HoldingPanel({ summary, onClose }: { summary: HoldingSummary; onClose: () => void }) {
  const { book } = useHisabContext();
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const { holding } = summary;
  const fd = holding.asset_type === 'fd';
  const trades = tradesOf(book, holding.id).reverse();
  const fdOpen = fd && !summary.closed && trades.length > 0;

  const fact = (label: string, value: string, tone = '') => (
    <div>
      <small>{label}</small>
      <b className={tone}>{value}</b>
    </div>
  );

  return (
    <div className={`${h.card} ${h.panel}`}>
      <div className={h.panelHead}>
        <div className={h.grow}>
          <div className={h.title}>{holding.name}</div>
          <div className={h.sub}>
            {ASSET_LABEL[holding.asset_type]} · {accountName(book, holding.account_id)}
          </div>
        </div>
        <button type="button" className={`${ui.iconBtn} ${ui.iconSm}`} onClick={onClose} aria-label="Close">
          <X size={16} />
        </button>
      </div>

      <div className={h.rowActions} style={{ flexWrap: 'wrap' }}>
        {fd ? (
          <>
            {trades.length === 0 && (
              <button type="button" className={`${ui.btn} ${ui.primary} ${ui.sm}`} onClick={() => setDialog({ kind: 'trade', side: 'buy' })}>
                Deposit
              </button>
            )}
            {fdOpen && (
              <button type="button" className={`${ui.btn} ${ui.primary} ${ui.sm}`} onClick={() => setDialog({ kind: 'trade', side: 'sell' })}>
                Close FD
              </button>
            )}
          </>
        ) : (
          <>
            <button type="button" className={`${ui.btn} ${ui.primary} ${ui.sm}`} onClick={() => setDialog({ kind: 'trade', side: 'buy' })}>
              Buy
            </button>
            <button
              type="button"
              className={`${ui.btn} ${ui.ghost} ${ui.sm}`}
              disabled={summary.units <= 0}
              onClick={() => setDialog({ kind: 'trade', side: 'sell' })}
            >
              Sell
            </button>
            <button type="button" className={`${ui.btn} ${ui.ghost} ${ui.sm}`} onClick={() => setDialog({ kind: 'price' })}>
              Update {holding.asset_type === 'mf' ? 'NAV' : 'price'}
            </button>
          </>
        )}
        <button type="button" className={`${ui.btn} ${ui.ghost} ${ui.sm}`} onClick={() => setDialog({ kind: 'edit' })}>
          Edit
        </button>
      </div>

      <div className={h.facts}>
        {fd ? (
          <>
            {fact('Rate', holding.rate !== null ? `${holding.rate}% · ${COMPOUNDING_LABEL[holding.compounding ?? 'simple']}` : '—')}
            {fact('Matures', holding.maturity_date ? formatLongDate(holding.maturity_date) : '—')}
            {fact('Invested', formatINR(summary.invested))}
            {fact('Value today', formatINR(summary.value))}
            {fact('At maturity', summary.maturityAmount !== null ? formatINR(summary.maturityAmount) : '—')}
            {summary.closed && fact('Interest earned', formatINR(summary.realised, { sign: 'always' }), summary.realised >= 0 ? h.inc : h.neg)}
          </>
        ) : (
          <>
            {fact('Units', formatUnits(summary.units, holding.unit_label))}
            {fact('Avg buy price', summary.avgPrice !== null ? formatPrice(summary.avgPrice) : '—')}
            {fact(
              'Price',
              summary.price ? `${formatPrice(summary.price.price)} · ${formatShortDate(summary.price.date)}` : '—',
              summary.stale ? h.warnText : '',
            )}
            {fact('Invested', formatINR(summary.invested))}
            {fact('Value', formatINR(summary.value))}
            {fact('Gain', formatINR(summary.gain, { sign: 'always' }), summary.gain >= 0 ? h.inc : h.neg)}
            {fact('Realised', formatINR(summary.realised, { sign: 'always' }))}
            {summary.dividends > 0 && fact('Dividends', formatINR(summary.dividends))}
          </>
        )}
        {fact('XIRR', formatPercent(summary.xirr, { sign: false }))}
      </div>

      <div className={h.cardHead} style={{ marginTop: 4 }}>
        <span>Trades</span>
        {!fd && (
          <button type="button" className={h.link} onClick={() => setDialog({ kind: 'trade', side: 'buy', older: true })}>
            Add older trade
          </button>
        )}
      </div>
      {trades.length === 0 && <p className={`${h.muted} ${h.small}`}>No trades yet.</p>}
      {trades.map((trade) => (
        <button
          key={trade.id}
          type="button"
          className={h.tradeRow}
          onClick={() => setDialog({ kind: 'trade', side: trade.side, trade })}
        >
          <span>
            {formatShortDate(trade.date)} · {trade.side === 'buy' ? (fd ? 'Deposit' : 'Buy') : fd ? 'Closed' : 'Sell'}
            {trade.units ? ` ${formatUnits(trade.units, holding.unit_label)}` : ''}
            {trade.rule_id ? ' · SIP' : ''}
          </span>
          <b className="tnum">{formatINR(trade.amount)}</b>
        </button>
      ))}

      {dialog?.kind === 'trade' && (
        <TradeForm
          holding={holding}
          trade={dialog.trade}
          side={dialog.side}
          older={dialog.older}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'price' && <PriceForm holding={holding} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'edit' && <HoldingForm holding={holding} onClose={() => setDialog(null)} />}
    </div>
  );
}
