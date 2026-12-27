import type { Page } from '../../lib/pages/store';
import ui from '../ui/ui.module.css';
import p from './pages.module.css';
import { otherVersion, titleOf, usePagesContext } from './view';

/** Shown while two versions of a page are waiting to be settled. `copy` is the other device's. */
export function ConflictBanner({ copy }: { copy: Page }) {
  const { state, compare } = usePagesContext();
  const original = otherVersion(copy, state.pages);
  if (!original) return null;
  return (
    <div className={p.banner} role="status">
      <div>
        <b>Two versions of “{titleOf(original)}”</b>
        <p>Two of your devices changed this page at the same time. Both versions are saved.</p>
      </div>
      <button type="button" className={`${ui.btn} ${ui.primary} ${ui.sm}`} onClick={() => compare(copy.id)}>
        Open both
      </button>
    </div>
  );
}
