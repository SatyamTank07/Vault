import { daysBetween, financialYear } from './dates';
import { round6 } from './money';
import type { AssetType, Book, DateStr, Holding, Paise, Trade } from './types';

/** A price older than this many days gets a "stale" warning. */
export const STALE_DAYS = 30;

const buyCost = (trade: Trade): Paise => trade.amount + trade.charges + trade.tax;
const sellProceeds = (trade: Trade): Paise => trade.amount - trade.charges - trade.tax;

/** A holding's trades in date order; on the same day buys come before sells. */
export function tradesOf(book: Book, holdingId: string): Trade[] {
  return [...book.trades.values()]
    .filter((trade) => trade.holding_id === holdingId)
    .sort(
      (a, b) =>
        a.date.localeCompare(b.date) ||
        (a.side === b.side ? 0 : a.side === 'buy' ? -1 : 1) ||
        a.created_at.localeCompare(b.created_at),
    );
}

export interface FifoResult {
  /** Units still held. */
  units: number;
  /** Remaining cost of the open lots (what's shown as "invested"). */
  invested: Paise;
  /** Gains booked by sells. */
  realised: Paise;
}

/**
 * First in, first out over trades dated up to `date`. Each buy is a lot costing
 * amount + charges + tax; a sell uses the oldest lots first (cost pro-rata within a lot) and
 * books (amount − charges − tax) − cost of the units it used. Trades must be in date order.
 */
export function fifo(trades: Trade[], date: DateStr): FifoResult {
  const lots: { units: number; cost: number }[] = [];
  let realised = 0;
  for (const trade of trades) {
    if (trade.date > date || !trade.units) continue;
    if (trade.side === 'buy') {
      lots.push({ units: trade.units, cost: buyCost(trade) });
      continue;
    }
    let remaining = trade.units;
    let cost = 0;
    while (remaining > 1e-9 && lots.length > 0) {
      const lot = lots[0];
      const take = Math.min(lot.units, remaining);
      const part = take === lot.units ? lot.cost : lot.cost * (take / lot.units);
      cost += part;
      lot.cost -= part;
      lot.units = round6(lot.units - take);
      remaining = round6(remaining - take);
      if (lot.units <= 1e-9) lots.shift();
    }
    realised += Math.round(sellProceeds(trade) - cost);
  }
  return {
    units: round6(lots.reduce((sum, lot) => sum + lot.units, 0)),
    invested: Math.round(lots.reduce((sum, lot) => sum + lot.cost, 0)),
    realised,
  };
}

/** Units held at the end of `date`, leaving out one trade (the one being edited). */
export function unitsHeld(book: Book, holdingId: string, date: DateStr, excludeTradeId?: string): number {
  let units = 0;
  for (const trade of book.trades.values()) {
    if (trade.holding_id !== holdingId || trade.id === excludeTradeId || trade.date > date || !trade.units) continue;
    units += trade.side === 'buy' ? trade.units : -trade.units;
  }
  return round6(units);
}

export interface PricePoint {
  date: DateStr;
  /** Rupees per unit. */
  price: number;
}

/**
 * The latest price on or before `date`: price records and the price implied by every trade
 * with units (amount ÷ units). Same date: the later-updated one wins.
 */
export function priceAt(book: Book, holdingId: string, date: DateStr): PricePoint | null {
  const candidates: (PricePoint & { stamp: string })[] = [];
  for (const p of book.prices.values()) {
    if (p.holding_id === holdingId) candidates.push({ date: p.date, price: p.price, stamp: p.updated_at });
  }
  for (const t of book.trades.values()) {
    if (t.holding_id === holdingId && t.units) {
      candidates.push({ date: t.date, price: t.amount / 100 / t.units, stamp: t.updated_at });
    }
  }
  let best = null as (PricePoint & { stamp: string }) | null;
  for (const c of candidates) {
    if (c.date > date || !(c.price > 0)) continue;
    if (!best || c.date > best.date || (c.date === best.date && c.stamp > best.stamp)) best = c;
  }
  return best ? { date: best.date, price: best.price } : null;
}

const PERIODS_PER_YEAR = { monthly: 12, quarterly: 4, yearly: 1 } as const;

/** What `principal` in this FD is worth at the end of `date` (growth stops at maturity). */
export function fdValue(holding: Holding, principal: Paise, date: DateStr): Paise {
  if (!holding.start_date || holding.rate === null) return principal;
  const end = holding.maturity_date && holding.maturity_date < date ? holding.maturity_date : date;
  const years = Math.max(0, daysBetween(holding.start_date, end)) / 365;
  const r = holding.rate / 100;
  if (!holding.compounding || holding.compounding === 'simple') return Math.round(principal * (1 + r * years));
  const n = PERIODS_PER_YEAR[holding.compounding];
  return Math.round(principal * Math.pow(1 + r / n, n * years));
}

export interface CashFlow {
  date: DateStr;
  /** Paise; negative = money put in. */
  amount: number;
}

/**
 * Annualised return of dated cash flows (XIRR, days/365). Newton–Raphson from 10%, falling back
 * to bisection on [−99.99%, 1000%]. Null with fewer than two flows, no sign change, or no answer.
 */
export function xirr(flows: CashFlow[]): number | null {
  const list = flows.filter((flow) => flow.amount !== 0);
  if (list.length < 2 || !list.some((f) => f.amount > 0) || !list.some((f) => f.amount < 0)) return null;
  const first = list.reduce((min, flow) => (flow.date < min ? flow.date : min), list[0].date);
  const terms = list.map((flow) => ({ amount: flow.amount, years: daysBetween(first, flow.date) / 365 }));
  if (terms.every((term) => term.years === 0)) return null;
  const npv = (rate: number) => terms.reduce((sum, t) => sum + t.amount / Math.pow(1 + rate, t.years), 0);
  const slope = (rate: number) =>
    terms.reduce((sum, t) => sum - (t.years * t.amount) / Math.pow(1 + rate, t.years + 1), 0);

  let rate = 0.1;
  for (let i = 0; i < 100; i++) {
    const value = npv(rate);
    const derivative = slope(rate);
    if (!Number.isFinite(value) || !Number.isFinite(derivative) || derivative === 0) break;
    const next = rate - value / derivative;
    if (!Number.isFinite(next) || next <= -1) break;
    if (Math.abs(next - rate) < 1e-10) return next;
    rate = next;
  }

  let lo = -0.9999;
  let hi = 10;
  let fLo = npv(lo);
  const fHi = npv(hi);
  if (!Number.isFinite(fLo) || !Number.isFinite(fHi) || fLo * fHi > 0) return null;
  for (let i = 0; i < 300; i++) {
    const mid = (lo + hi) / 2;
    const fMid = npv(mid);
    if (Math.abs(fMid) < 1e-6 || hi - lo < 1e-12) return mid;
    if (fLo * fMid < 0) hi = mid;
    else {
      lo = mid;
      fLo = fMid;
    }
  }
  return (lo + hi) / 2;
}

export interface HoldingSummary {
  holding: Holding;
  units: number;
  /** Remaining cost of what's still held. */
  invested: Paise;
  value: Paise;
  /** value − invested. */
  gain: Paise;
  realised: Paise;
  dividends: Paise;
  price: PricePoint | null;
  /** The price is more than STALE_DAYS old. */
  stale: boolean;
  /** Nothing left: every unit sold, or the FD closed. */
  closed: boolean;
  /** Average cost per unit still held (rupees). */
  avgPrice: number | null;
  /** FD only: value at maturity. */
  maturityAmount: Paise | null;
  flows: CashFlow[];
  xirr: number | null;
}

function dividendFlows(book: Book, holdingId: string, date: DateStr): CashFlow[] {
  const flows: CashFlow[] = [];
  for (const entry of book.entries.values()) {
    if (entry.type === 'income' && entry.holding_id === holdingId && entry.date <= date) {
      flows.push({ date: entry.date, amount: entry.amount });
    }
  }
  return flows;
}

/** Units, cost, value, gains and XIRR of one holding at the end of `date` (§7.5). */
export function summarize(book: Book, holding: Holding, date: DateStr): HoldingSummary {
  const trades = tradesOf(book, holding.id).filter((trade) => trade.date <= date);
  const dividends = dividendFlows(book, holding.id, date);
  const tradeFlows: CashFlow[] = trades.map((trade) => ({
    date: trade.date,
    amount: trade.side === 'buy' ? -buyCost(trade) : sellProceeds(trade),
  }));
  const dividendTotal = dividends.reduce((sum, flow) => sum + flow.amount, 0);

  let summary: Omit<HoldingSummary, 'flows' | 'xirr' | 'gain'>;
  if (holding.asset_type === 'fd') {
    const buy = trades.find((trade) => trade.side === 'buy');
    const sell = trades.find((trade) => trade.side === 'sell');
    const closed = !!buy && !!sell;
    summary = {
      holding,
      units: 0,
      invested: buy && !closed ? buyCost(buy) : 0,
      value: buy && !closed ? fdValue(holding, buy.amount, date) : 0,
      realised: buy && sell ? sellProceeds(sell) - buyCost(buy) : 0,
      dividends: dividendTotal,
      price: null,
      stale: false,
      closed,
      avgPrice: null,
      maturityAmount: buy && holding.maturity_date ? fdValue(holding, buy.amount, holding.maturity_date) : null,
    };
  } else {
    const result = fifo(trades, date);
    const price = priceAt(book, holding.id, date);
    const held = result.units > 0;
    summary = {
      holding,
      units: result.units,
      invested: result.invested,
      value: !held ? 0 : price ? Math.round(result.units * price.price * 100) : result.invested,
      realised: result.realised,
      dividends: dividendTotal,
      price,
      stale: held && price !== null && daysBetween(price.date, date) > STALE_DAYS,
      closed: !held && trades.length > 0,
      avgPrice: held ? result.invested / 100 / result.units : null,
      maturityAmount: null,
    };
  }
  const flows = [...tradeFlows, ...dividends];
  if (summary.value > 0) flows.push({ date, amount: summary.value });
  return { ...summary, gain: summary.value - summary.invested, flows, xirr: xirr(flows) };
}

/** Current value of a holding at the end of `date` (used by net worth). */
export function holdingValue(book: Book, holding: Holding, date: DateStr): Paise {
  return summarize(book, holding, date).value;
}

export interface Totals {
  invested: Paise;
  value: Paise;
  gain: Paise;
  realised: Paise;
  dividends: Paise;
  xirr: number | null;
}

export function totalsOf(summaries: HoldingSummary[]): Totals {
  const sum = (pick: (s: HoldingSummary) => number) => summaries.reduce((total, s) => total + pick(s), 0);
  return {
    invested: sum((s) => s.invested),
    value: sum((s) => s.value),
    gain: sum((s) => s.gain),
    realised: sum((s) => s.realised),
    dividends: sum((s) => s.dividends),
    xirr: xirr(summaries.flatMap((s) => s.flows)),
  };
}

export interface HoldingGroup extends Totals {
  /** Asset type, or the platform account's id. */
  key: string;
  holdings: HoldingSummary[];
}

export const ASSET_ORDER: AssetType[] = ['mf', 'stock', 'commodity', 'fd'];

/** Open holdings grouped by asset type or by platform account, biggest value first within a group. */
export function groupHoldings(summaries: HoldingSummary[], by: 'type' | 'platform'): HoldingGroup[] {
  const groups = new Map<string, HoldingSummary[]>();
  for (const summary of summaries) {
    const key = by === 'type' ? summary.holding.asset_type : summary.holding.account_id;
    groups.set(key, [...(groups.get(key) ?? []), summary]);
  }
  const list = [...groups].map(([key, holdings]) => ({
    key,
    ...totalsOf(holdings),
    holdings: [...holdings].sort((a, b) => b.value - a.value),
  }));
  return by === 'type'
    ? list.sort((a, b) => ASSET_ORDER.indexOf(a.key as AssetType) - ASSET_ORDER.indexOf(b.key as AssetType))
    : list.sort((a, b) => b.value - a.value);
}

/** Every holding summarised at `date`, in name order. */
export function summarizeAll(book: Book, date: DateStr): HoldingSummary[] {
  return [...book.holdings.values()]
    .map((holding) => summarize(book, holding, date))
    .sort((a, b) => a.holding.name.localeCompare(b.holding.name));
}

/** Charges and tax on trades in the financial year containing `today`, up to today. */
export function chargesThisFY(book: Book, today: DateStr): Paise {
  const { start } = financialYear(today);
  let total = 0;
  for (const trade of book.trades.values()) {
    if (trade.date >= start && trade.date <= today) total += trade.charges + trade.tax;
  }
  return total;
}
