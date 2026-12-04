import { useRef, useState } from 'react';
import { Archive } from 'lucide-react';
import { newId } from '../../lib/hisab/ids';
import { ASSET_LABEL, COMPOUNDING_LABEL, DEFAULT_UNIT, pickableAccounts } from '../../lib/hisab/labels';
import { parseAmount } from '../../lib/hisab/money';
import { put, remove } from '../../lib/hisab/store';
import { stamp, type AssetType, type Compounding, type Holding, type Trade, type UnitLabel } from '../../lib/hisab/types';
import { isReferenced, validateHolding, validateTrade } from '../../lib/hisab/validate';
import ui from '../ui/ui.module.css';
import { useHisabContext } from './context';
import { AccountSelect, AmountInput, DeleteButton, Field } from './fields';
import h from './hisab.module.css';
import { Sheet } from './Sheet';

const ASSETS = Object.keys(ASSET_LABEL) as AssetType[];
const UNITS: UnitLabel[] = ['units', 'shares', 'g'];
const COMPOUNDINGS = Object.keys(COMPOUNDING_LABEL) as Compounding[];
const isPlatform = (type: string) => type === 'investment' || type === 'bank';

/**
 * Add a holding with what you already hold (opening units and average price, or an FD's
 * principal and terms), or edit one's details. Older trades are added from the holding panel.
 */
export function HoldingForm({ holding, onClose }: { holding?: Holding; onClose: () => void }) {
  const { book, today } = useHisabContext();
  const [assetType, setAssetType] = useState<AssetType>(holding?.asset_type ?? 'mf');
  const fd = assetType === 'fd';
  const [accountId, setAccountId] = useState<string | null>(
    holding?.account_id ?? pickableAccounts(book, [], (a) => isPlatform(a.type))[0]?.id ?? null,
  );
  const [name, setName] = useState(holding?.name ?? '');
  const [unitLabel, setUnitLabel] = useState<UnitLabel>(holding?.unit_label ?? 'units');
  const [rateText, setRateText] = useState(holding?.rate ? String(holding.rate) : '');
  const [compounding, setCompounding] = useState<Compounding>(holding?.compounding ?? 'quarterly');
  const [startDate, setStartDate] = useState(holding?.start_date ?? today);
  const [maturityDate, setMaturityDate] = useState(holding?.maturity_date ?? '');
  // New holdings only: what's held already.
  const [unitsText, setUnitsText] = useState('');
  const [avgPriceText, setAvgPriceText] = useState('');
  const [principalText, setPrincipalText] = useState('');
  const [asOf, setAsOf] = useState(today);
  const [fundingId, setFundingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const saving = useRef(false);

  if (pickableAccounts(book, [], (a) => isPlatform(a.type)).length === 0 && !holding) {
    return (
      <Sheet title="New holding" onClose={onClose}>
        <p className={h.hint}>Add an investment platform (Zerodha, Groww…) or a bank account for FDs in Accounts first.</p>
      </Sheet>
    );
  }

  const changeType = (next: AssetType) => {
    setAssetType(next);
    if (next !== 'fd') setUnitLabel(DEFAULT_UNIT[next]);
  };

  const save = async (archived = holding?.archived ?? false) => {
    if (saving.current) return;
    const record = stamp<Holding>({
      id: holding?.id ?? newId(),
      created_at: holding?.created_at,
      account_id: accountId ?? '',
      asset_type: assetType,
      name: name.trim(),
      unit_label: fd ? null : unitLabel,
      rate: fd ? Number(rateText) || null : null,
      compounding: fd ? compounding : null,
      start_date: fd ? startDate : null,
      maturity_date: fd ? maturityDate || null : null,
      archived,
    });
    const problem = validateHolding(book, record);
    if (problem) {
      setError(problem);
      return;
    }

    let opening: Trade | null = null;
    if (!holding) {
      const base = {
        id: newId(),
        holding_id: record.id,
        side: 'buy' as const,
        charges: 0,
        tax: 0,
        funding_account_id: fundingId,
        rule_id: null,
        rule_date: null,
      };
      if (fd) {
        const principal = parseAmount(principalText);
        if (principal === null) {
          setError('Enter the amount deposited.');
          return;
        }
        opening = stamp<Trade>({ ...base, date: startDate, amount: principal, units: null });
      } else if (unitsText.trim()) {
        const units = Number(unitsText);
        const avg = Number(avgPriceText);
        if (!(units > 0) || !(avg > 0)) {
          setError('Enter the units and the average price, or leave units empty.');
          return;
        }
        if (!asOf || asOf > today) {
          setError('Pick a date up to today.');
          return;
        }
        opening = stamp<Trade>({ ...base, date: asOf, amount: Math.round(units * avg * 100), units });
      }
      if (opening) {
        const withHolding = { ...book, holdings: new Map(book.holdings).set(record.id, record) };
        const tradeProblem = validateTrade(withHolding, opening);
        if (tradeProblem) {
          setError(tradeProblem);
          return;
        }
      }
    }

    saving.current = true;
    try {
      await put('holding', record);
      if (opening) await put('trade', opening);
    } finally {
      saving.current = false;
    }
    onClose();
  };

  return (
    <Sheet title={holding ? 'Edit holding' : 'New holding'} onClose={onClose}>
      <form
        className={h.form}
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <div className={h.fieldRow}>
          <Field label="Type">
            <select
              className={h.input}
              value={assetType}
              disabled={!!holding}
              onChange={(event) => changeType(event.target.value as AssetType)}
            >
              {ASSETS.map((asset) => (
                <option key={asset} value={asset}>
                  {ASSET_LABEL[asset]}
                </option>
              ))}
            </select>
          </Field>
          <Field label={fd ? 'Bank' : 'Platform'}>
            <AccountSelect book={book} value={accountId} onChange={setAccountId} filter={(a) => isPlatform(a.type)} />
          </Field>
        </div>
        <Field label="Name">
          <input
            className={h.input}
            value={name}
            autoFocus
            placeholder={fd ? 'SBI FD 2026' : 'Parag Parikh Flexi Cap'}
            onChange={(event) => setName(event.target.value)}
          />
        </Field>

        {fd ? (
          <>
            <div className={h.fieldRow}>
              <Field label="Rate (% a year)">
                <input
                  className={h.input}
                  inputMode="decimal"
                  value={rateText}
                  onChange={(event) => setRateText(event.target.value)}
                />
              </Field>
              <Field label="Compounding">
                <select
                  className={h.input}
                  value={compounding}
                  onChange={(event) => setCompounding(event.target.value as Compounding)}
                >
                  {COMPOUNDINGS.map((c) => (
                    <option key={c} value={c}>
                      {COMPOUNDING_LABEL[c]}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            <div className={h.fieldRow}>
              <Field label="Start">
                <input className={h.input} type="date" value={startDate} onChange={(event) => setStartDate(event.target.value)} />
              </Field>
              <Field label="Maturity">
                <input
                  className={h.input}
                  type="date"
                  value={maturityDate}
                  onChange={(event) => setMaturityDate(event.target.value)}
                />
              </Field>
            </div>
            {!holding && (
              <div className={h.fieldRow}>
                <Field label="Principal">
                  <AmountInput value={principalText} onChange={setPrincipalText} />
                </Field>
                <Field label="Paid from">
                  <AccountSelect book={book} value={fundingId} onChange={setFundingId} none="Already open (no account)" />
                </Field>
              </div>
            )}
          </>
        ) : (
          <>
            <Field label="Counted in">
              <select className={h.input} value={unitLabel} onChange={(event) => setUnitLabel(event.target.value as UnitLabel)}>
                {UNITS.map((unit) => (
                  <option key={unit} value={unit}>
                    {unit === 'g' ? 'grams' : unit}
                  </option>
                ))}
              </select>
            </Field>
            {!holding && (
              <>
                <div className={h.fieldRow}>
                  <Field label="Units held now (optional)">
                    <input
                      className={h.input}
                      inputMode="decimal"
                      value={unitsText}
                      onChange={(event) => setUnitsText(event.target.value)}
                    />
                  </Field>
                  <Field label="Average buy price">
                    <input
                      className={h.input}
                      inputMode="decimal"
                      value={avgPriceText}
                      onChange={(event) => setAvgPriceText(event.target.value)}
                    />
                  </Field>
                </div>
                <div className={h.fieldRow}>
                  <Field label="As of">
                    <input
                      className={h.input}
                      type="date"
                      value={asOf}
                      required
                      max={today}
                      onChange={(event) => setAsOf(event.target.value)}
                    />
                  </Field>
                  <Field label="Paid from">
                    <AccountSelect book={book} value={fundingId} onChange={setFundingId} none="Already held (no account)" />
                  </Field>
                </div>
              </>
            )}
          </>
        )}

        {error && <p className={h.error}>{error}</p>}
        <button type="submit" className={h.saveBtn}>
          Save
        </button>
        {holding && (
          <div className={h.formActions}>
            <button type="button" className={`${ui.btn} ${ui.ghost} ${ui.sm}`} onClick={() => void save(!holding.archived)}>
              <Archive size={14} />
              {holding.archived ? 'Unarchive' : 'Archive'}
            </button>
            {!isReferenced(book, holding.id) && (
              <DeleteButton
                onDelete={() => {
                  void remove(holding.id);
                  onClose();
                }}
              />
            )}
          </div>
        )}
      </form>
    </Sheet>
  );
}
