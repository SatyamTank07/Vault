import h from './hisab.module.css';
import { Sheet } from './Sheet';

/** Placeholder until Task 20. */
export function RulesList({ onClose }: { onClose: () => void }) {
  return (
    <Sheet title="Recurring" onClose={onClose}>
      <p className={h.hint}>Recurring rules arrive in a later task.</p>
    </Sheet>
  );
}
