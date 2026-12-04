import { useMemo, useState } from 'react';
import { Pencil, Plus } from 'lucide-react';
import { formatShortDate } from '../../lib/hisab/dates';
import { summarizeAll } from '../../lib/hisab/invest';
import { ACCOUNT_TYPE_LABEL, accountIcon } from '../../lib/hisab/labels';
import { balances, cardStatement } from '../../lib/hisab/ledger';
import { formatINR } from '../../lib/hisab/money';
import type { Account, AccountType, Paise } from '../../lib/hisab/types';
import ui from '../ui/ui.module.css';
import { AccountForm } from './AccountForm';
import { useHisabContext } from './context';
import h from './hisab.module.css';

const GROUPS: { title: string; types: AccountType[] }[] = [
  { title: 'Bank · Cash · Wallets', types: ['bank', 'cash', 'wallet'] },
  { title: 'Credit cards', types: ['credit_card'] },
  { title: 'Investment platforms', types: ['investment'] },
];

/** §8 screen 5: accounts by group, card statements, archived accounts. */
export function Accounts() {
  const { book, today, showEntries, openEntryForm } = useHisabContext();
  const [form, setForm] = useState<{ account?: Account } | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const balance = useMemo(() => balances(book, today), [book, today]);
  const holdingsByPlatform = useMemo(() => {
    const totals = new Map<string, Paise>();
    for (const s of summarizeAll(book, today)) {
      totals.set(s.holding.account_id, (totals.get(s.holding.account_id) ?? 0) + s.value);
    }
    return totals;
  }, [book, today]);

  const all = [...book.accounts.values()].sort((a, b) => a.name.localeCompare(b.name));
  const archived = all.filter((a) => a.archived);

  const tile = (account: Account) => {
    const amount = balance.get(account.id) ?? 0;
    const statement = account.type === 'credit_card' ? cardStatement(book, account.id, today) : null;
    const holdings = holdingsByPlatform.get(account.id) ?? 0;
    return (
      <div
        key={account.id}
        className={`${h.card} ${h.acct} ${statement ? h.cc : ''}`}
        role="button"
        tabIndex={0}
        onClick={() => showEntries({ accountId: account.id })}
        onKeyDown={(event) => {
          if (event.key === 'Enter') showEntries({ accountId: account.id });
        }}
      >
        <div className={h.acctTop}>
          <span className={h.icon}>{accountIcon(book, account.id)}</span>
          <div className={h.grow}>
            <div className={h.title}>{account.name}</div>
            <div className={h.sub}>{ACCOUNT_TYPE_LABEL[account.type]}</div>
          </div>
          <button
            type="button"
            className={`${ui.iconBtn} ${ui.iconSm}`}
            aria-label={`Edit ${account.name}`}
            onClick={(event) => {
              event.stopPropagation();
              setForm({ account });
            }}
          >
            <Pencil size={14} />
          </button>
        </div>
        {statement ? (
          <>
            <div className={h.ccSplit}>
              <div>
                <small>Statement due</small>
                <b>{formatINR(statement.statementDue)}</b>
              </div>
              <div>
                <small>Unbilled</small>
                <b>{formatINR(statement.unbilled)}</b>
              </div>
            </div>
            <div className={h.formActions} style={{ marginTop: 8 }}>
              <span className={h.sub}>
                {statement.statementDue > 0 ? `Due ${formatShortDate(statement.dueDate)}` : 'Statement paid'}
              </span>
              {statement.statementDue > 0 && (
                <button
                  type="button"
                  className={`${ui.btn} ${ui.primary} ${ui.sm}`}
                  onClick={(event) => {
                    event.stopPropagation();
                    openEntryForm({
                      draft: { type: 'transfer', to_account_id: account.id, amount: statement.statementDue },
                    });
                  }}
                >
                  Pay
                </button>
              )}
            </div>
          </>
        ) : (
          <>
            <div className={`${h.acctBal} ${amount < 0 ? h.neg : ''}`}>{formatINR(amount)}</div>
            {account.type === 'investment' && (
              <div className={h.sub}>Cash · holdings {formatINR(holdings)}</div>
            )}
          </>
        )}
      </div>
    );
  };

  return (
    <>
      <div className={h.toolbar}>
        <span className={ui.tbTitle}>Accounts</span>
        <div className={h.toolbarEnd}>
          <button type="button" className={`${ui.btn} ${ui.primary} ${ui.sm}`} onClick={() => setForm({})}>
            <Plus size={14} />
            Account
          </button>
        </div>
      </div>

      {all.length === 0 && (
        <div className={ui.empty}>
          <strong>No accounts yet</strong>
          Add your cash, bank accounts, wallets, cards and investment platforms.
        </div>
      )}

      {GROUPS.map((group) => {
        const accounts = all.filter((a) => !a.archived && group.types.includes(a.type));
        if (accounts.length === 0) return null;
        const total = accounts.reduce((sum, a) => sum + (balance.get(a.id) ?? 0), 0);
        return (
          <div key={group.title} className={h.group}>
            <div className={h.groupHead}>
              <span>{group.title}</span>
              <span className="tnum">{formatINR(total)}</span>
            </div>
            <div className={h.acctGrid}>{accounts.map(tile)}</div>
          </div>
        );
      })}

      {archived.length > 0 && (
        <div className={h.group}>
          <button type="button" className={h.link} onClick={() => setShowArchived(!showArchived)}>
            {showArchived ? 'Hide' : 'Show'} archived accounts ({archived.length})
          </button>
          {showArchived && (
            <div className={h.acctGrid} style={{ marginTop: 8 }}>
              {archived.map(tile)}
            </div>
          )}
        </div>
      )}

      {form && <AccountForm account={form.account} onClose={() => setForm(null)} />}
    </>
  );
}
