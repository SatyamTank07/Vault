import { describe, expect, it } from 'vitest';
import {
  chargesThisFY,
  fdValue,
  fifo,
  groupHoldings,
  priceAt,
  summarize,
  totalsOf,
  tradesOf,
  unitsHeld,
  xirr,
} from './invest';
import { account, bookWith, entry, holding, price, trade } from './testkit';

describe('fifo', () => {
  const fund = holding();
  const buys = [
    trade({ holding_id: fund.id, date: '2026-01-01', units: 10, amount: 100000, charges: 100 }),
    trade({ holding_id: fund.id, date: '2026-02-01', units: 10, amount: 150000 }),
  ];

  it('sells the oldest units first and books the gain', () => {
    const sell = trade({ holding_id: fund.id, side: 'sell', date: '2026-03-01', units: 5, amount: 90000, charges: 200, tax: 100 });
    const book = bookWith({ trades: [...buys, sell] });
    const result = fifo(tradesOf(book, fund.id), '2026-12-31');
    // 5 of the first lot cost half of 1,00,100 = 50,050; proceeds 90,000 − 300 = 89,700.
    expect(result).toEqual({ units: 15, invested: 50050 + 150000, realised: 39650 });
  });

  it('splits a sell across lots', () => {
    const sell = trade({ holding_id: fund.id, side: 'sell', date: '2026-03-01', units: 15, amount: 225000 });
    const book = bookWith({ trades: [...buys, sell] });
    // Uses all of lot 1 (1,00,100) and half of lot 2 (75,000).
    expect(fifo(tradesOf(book, fund.id), '2026-12-31')).toEqual({ units: 5, invested: 75000, realised: 225000 - 175100 });
  });

  it('only counts trades up to the date', () => {
    const book = bookWith({ trades: buys });
    expect(fifo(tradesOf(book, fund.id), '2026-01-15')).toEqual({ units: 10, invested: 100100, realised: 0 });
    expect(unitsHeld(book, fund.id, '2026-01-15')).toBe(10);
    expect(unitsHeld(book, fund.id, '2026-12-31', buys[0].id)).toBe(10);
  });
});

describe('priceAt', () => {
  const fund = holding();
  const book = bookWith({
    trades: [trade({ holding_id: fund.id, date: '2026-01-10', units: 4, amount: 50000 })],
    prices: [
      price({ holding_id: fund.id, date: '2026-02-01', price: 130 }),
      price({ holding_id: fund.id, date: '2026-02-01', price: 131, updated_at: '2026-02-02T00:00:00.000Z' }),
    ],
  });

  it('uses trade prices and price records, latest first', () => {
    expect(priceAt(book, fund.id, '2026-01-09')).toBeNull();
    expect(priceAt(book, fund.id, '2026-01-20')).toEqual({ date: '2026-01-10', price: 125 });
    expect(priceAt(book, fund.id, '2026-03-01')).toEqual({ date: '2026-02-01', price: 131 });
  });
});

describe('fdValue', () => {
  const fd = (compounding: 'quarterly' | 'simple' | 'yearly') =>
    holding({
      asset_type: 'fd',
      unit_label: null,
      rate: 7,
      compounding,
      start_date: '2026-01-01',
      maturity_date: '2028-01-01',
    });

  it('compounds by period', () => {
    expect(fdValue(fd('quarterly'), 10000000, '2027-01-01')).toBe(10718590);
    expect(fdValue(fd('yearly'), 10000000, '2027-01-01')).toBe(10700000);
  });

  it('grows simply when asked', () => {
    // 73 days is a fifth of a year: 7% / 5 = 1.4%.
    expect(fdValue(fd('simple'), 10000000, '2026-03-15')).toBe(10140000);
  });

  it('stops growing at maturity and is the principal on day one', () => {
    expect(fdValue(fd('yearly'), 10000000, '2030-01-01')).toBe(fdValue(fd('yearly'), 10000000, '2028-01-01'));
    expect(fdValue(fd('yearly'), 10000000, '2026-01-01')).toBe(10000000);
  });
});

describe('xirr', () => {
  it('matches known answers', () => {
    expect(
      xirr([
        { date: '2021-01-01', amount: -10000 },
        { date: '2022-01-01', amount: 11000 },
      ]),
    ).toBeCloseTo(0.1, 6);
    expect(
      xirr([
        { date: '2008-01-01', amount: -10000 },
        { date: '2008-03-01', amount: 2750 },
        { date: '2008-10-30', amount: 4250 },
        { date: '2009-02-15', amount: 3250 },
        { date: '2009-04-01', amount: 2750 },
      ]),
    ).toBeCloseTo(0.373362535, 6);
    expect(
      xirr([
        { date: '2021-01-01', amount: -10000 },
        { date: '2022-01-01', amount: 5000 },
      ]),
    ).toBeCloseTo(-0.5, 6);
  });

  it('is null when there is no answer', () => {
    expect(xirr([{ date: '2021-01-01', amount: -10000 }])).toBeNull();
    expect(
      xirr([
        { date: '2021-01-01', amount: -10000 },
        { date: '2022-01-01', amount: -5000 },
      ]),
    ).toBeNull();
    expect(
      xirr([
        { date: '2021-01-01', amount: -10000 },
        { date: '2021-01-01', amount: 11000 },
      ]),
    ).toBeNull();
  });
});

describe('summarize', () => {
  const platform = account({ type: 'investment' });
  const bank = account();

  it('values units at the latest price and flags a stale one', () => {
    const fund = holding({ account_id: platform.id });
    const book = bookWith({
      accounts: [platform],
      holdings: [fund],
      trades: [trade({ holding_id: fund.id, date: '2026-01-01', units: 10, amount: 100000 })],
      prices: [price({ holding_id: fund.id, date: '2026-10-01', price: 150 })],
      entries: [entry({ type: 'income', account_id: bank.id, holding_id: fund.id, amount: 5000, date: '2026-06-01' })],
    });
    const summary = summarize(book, fund, '2026-12-04');
    expect(summary).toMatchObject({
      units: 10,
      invested: 100000,
      value: 150000,
      gain: 50000,
      dividends: 5000,
      stale: true,
      closed: false,
      avgPrice: 100,
    });
    expect(summary.flows).toEqual([
      { date: '2026-01-01', amount: -100000 },
      { date: '2026-06-01', amount: 5000 },
      { date: '2026-12-04', amount: 150000 },
    ]);
    expect(summary.xirr).toBeGreaterThan(0.5);
    expect(summarize(book, fund, '2026-10-15').stale).toBe(false);
  });

  it('falls back to cost when there is no usable price', () => {
    const gold = holding({ asset_type: 'commodity', unit_label: 'g' });
    const book = bookWith({
      holdings: [gold],
      trades: [trade({ holding_id: gold.id, units: 2, amount: 0, date: '2026-01-01' })],
    });
    expect(summarize(book, gold, '2026-12-04')).toMatchObject({ value: 0, invested: 0, price: null });
  });

  it('follows an FD from deposit to closing', () => {
    const fd = holding({
      account_id: bank.id,
      asset_type: 'fd',
      unit_label: null,
      rate: 7,
      compounding: 'yearly',
      start_date: '2026-01-01',
      maturity_date: '2027-01-01',
    });
    const deposit = trade({ holding_id: fd.id, date: '2026-01-01', units: null, amount: 10000000, funding_account_id: bank.id });
    const open = bookWith({ accounts: [bank], holdings: [fd], trades: [deposit] });
    expect(summarize(open, fd, '2027-01-01')).toMatchObject({
      invested: 10000000,
      value: 10700000,
      maturityAmount: 10700000,
      closed: false,
    });

    const close = trade({ holding_id: fd.id, side: 'sell', date: '2027-01-01', units: null, amount: 10700000, tax: 70000, funding_account_id: bank.id });
    const closed = bookWith({ accounts: [bank], holdings: [fd], trades: [deposit, close] });
    expect(summarize(closed, fd, '2027-02-01')).toMatchObject({ invested: 0, value: 0, realised: 630000, closed: true });
  });

  it('groups by type and by platform and totals them', () => {
    const other = account({ type: 'investment' });
    const a = holding({ account_id: platform.id, asset_type: 'mf' });
    const b = holding({ account_id: other.id, asset_type: 'stock', unit_label: 'shares' });
    const c = holding({ account_id: platform.id, asset_type: 'stock', unit_label: 'shares' });
    const book = bookWith({
      holdings: [a, b, c],
      trades: [
        trade({ holding_id: a.id, units: 1, amount: 100000 }),
        trade({ holding_id: b.id, units: 1, amount: 300000 }),
        trade({ holding_id: c.id, units: 1, amount: 200000 }),
      ],
    });
    const summaries = [a, b, c].map((h) => summarize(book, h, '2026-12-04'));
    expect(groupHoldings(summaries, 'type').map((g) => [g.key, g.value])).toEqual([
      ['mf', 100000],
      ['stock', 500000],
    ]);
    expect(groupHoldings(summaries, 'platform').map((g) => [g.key, g.value])).toEqual([
      [platform.id, 300000],
      [other.id, 300000],
    ]);
    expect(totalsOf(summaries)).toMatchObject({ invested: 600000, value: 600000, gain: 0 });
  });
});

describe('chargesThisFY', () => {
  it('adds charges and tax from 1 April', () => {
    const book = bookWith({
      trades: [
        trade({ date: '2026-03-31', charges: 1000, tax: 1000 }),
        trade({ date: '2026-04-01', charges: 500, tax: 200 }),
        trade({ date: '2026-12-01', charges: 100, tax: 0 }),
      ],
    });
    expect(chargesThisFY(book, '2026-12-04')).toBe(800);
  });
});
