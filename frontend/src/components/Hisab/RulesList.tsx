import { useState } from 'react';
import { Pencil, Plus } from 'lucide-react';
import { formatShortDate } from '../../lib/hisab/dates';
import { formatINR } from '../../lib/hisab/money';
import { nextOccurrence } from '../../lib/hisab/recurring';
import { put } from '../../lib/hisab/store';
import { stamp, type Rule } from '../../lib/hisab/types';
import ui from '../ui/ui.module.css';
import { useHisabContext } from './context';
import h from './hisab.module.css';
import { RuleForm } from './RuleForm';
import { Sheet } from './Sheet';

const EVERY = { weekly: 'week', monthly: 'month', yearly: 'year' };

/** Every recurring rule: next date, amount, auto badge, pause and edit. */
export function RulesList({ onClose }: { onClose: () => void }) {
  const { book, userId, today } = useHisabContext();
  const [form, setForm] = useState<{ rule?: Rule } | null>(null);
  const rules = [...book.rules.values()].sort((a, b) => a.name.localeCompare(b.name));

  const togglePause = (rule: Rule) => put('rule', stamp<Rule>({ ...rule, paused: !rule.paused }));

  return (
    <Sheet title="Recurring" onClose={onClose} wide>
      <div className={h.toolbar}>
        <span className={`${h.muted} ${h.small}`}>Rent, bills, salary, EMIs and SIPs.</span>
        <div className={h.toolbarEnd}>
          <button type="button" className={`${ui.btn} ${ui.primary} ${ui.sm}`} onClick={() => setForm({})}>
            <Plus size={14} />
            Recurring
          </button>
        </div>
      </div>
      {rules.length === 0 && <p className={`${h.muted} ${h.small}`}>Nothing recurring yet.</p>}
      {rules.map((rule) => {
        const next = rule.paused ? null : nextOccurrence(book, userId, rule, today);
        return (
          <div key={rule.id} className={h.dueRow}>
            <span className={h.icon}>{rule.makes === 'trade' ? '📈' : '↻'}</span>
            <div className={h.grow}>
              <div className={h.title}>
                {rule.name} {rule.auto_post && <span className={`${h.tag} ${h.tagAcc}`}>Auto</span>}{' '}
                {rule.paused && <span className={h.tag}>Paused</span>}
              </div>
              <div className={h.sub}>
                Every {rule.interval > 1 ? `${rule.interval} ${EVERY[rule.frequency]}s` : EVERY[rule.frequency]}
                {next ? ` · next ${formatShortDate(next)}` : rule.paused ? '' : ' · ended'}
              </div>
            </div>
            <span className={h.amt}>{formatINR(rule.template.amount)}</span>
            <div className={h.rowActions}>
              <button type="button" className={`${ui.btn} ${ui.ghost} ${ui.sm}`} onClick={() => void togglePause(rule)}>
                {rule.paused ? 'Resume' : 'Pause'}
              </button>
              <button
                type="button"
                className={`${ui.iconBtn} ${ui.iconSm}`}
                aria-label={`Edit ${rule.name}`}
                onClick={() => setForm({ rule })}
              >
                <Pencil size={14} />
              </button>
            </div>
          </div>
        );
      })}
      {form && <RuleForm rule={form.rule} onClose={() => setForm(null)} />}
    </Sheet>
  );
}
