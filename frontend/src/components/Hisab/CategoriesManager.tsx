import h from './hisab.module.css';
import { Sheet } from './Sheet';

/** Placeholder until Task 18. */
export function CategoriesManager({ onClose }: { onClose: () => void }) {
  return (
    <Sheet title="Categories" onClose={onClose}>
      <p className={h.hint}>Category management arrives in a later task.</p>
    </Sheet>
  );
}
