import type { EntryFormRequest } from './context';
import h from './hisab.module.css';
import { Sheet } from './Sheet';

/** Placeholder until Task 17. */
export function EntryForm({ onClose }: { request: EntryFormRequest; onClose: () => void }) {
  return (
    <Sheet title="Add" onClose={onClose}>
      <p className={h.hint}>Quick add arrives in the next task.</p>
    </Sheet>
  );
}
