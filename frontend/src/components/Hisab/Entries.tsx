import ui from '../ui/ui.module.css';
import type { EntriesFilter } from './context';

/** Placeholder until Task 18. */
export function Entries({ filter }: { filter: EntriesFilter; setFilter: (filter: EntriesFilter) => void }) {
  return (
    <div className={ui.empty}>
      <strong>Entries</strong>
      Coming in a later task (filter: {filter.type}).
    </div>
  );
}
