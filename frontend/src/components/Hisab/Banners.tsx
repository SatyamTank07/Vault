import { TriangleAlert } from 'lucide-react';
import { resolveConflict, type HisabState } from '../../lib/hisab/store';
import ui from '../ui/ui.module.css';
import h from './hisab.module.css';

/** Changes that clashed with another device (Use mine / Keep theirs), and records that couldn't be read. */
export function Banners({ state }: { state: HisabState }) {
  return (
    <>
      {state.conflicts.length > 0 && (
        <div className={h.banner} role="status">
          <TriangleAlert size={15} />
          {state.conflicts.length === 1
            ? '1 change conflicted with another device.'
            : `${state.conflicts.length} changes conflicted with another device.`}
          <div className={h.bannerList}>
            {state.conflicts.map((conflict) => (
              <div key={conflict.opId} className={h.bannerItem}>
                <span className={h.grow}>
                  {conflict.deleted ? 'Deleted here: ' : 'Changed here: '}
                  {conflict.label}
                </span>
                <button
                  type="button"
                  className={`${ui.btn} ${ui.primary} ${ui.sm}`}
                  onClick={() => void resolveConflict(conflict.opId, 'mine')}
                >
                  Use mine
                </button>
                <button
                  type="button"
                  className={`${ui.btn} ${ui.ghost} ${ui.sm}`}
                  onClick={() => void resolveConflict(conflict.opId, 'theirs')}
                >
                  Keep theirs
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
      {state.unreadable > 0 && (
        <div className={h.banner} role="status">
          <TriangleAlert size={15} />
          {state.unreadable === 1 ? '1 Hisab record couldn’t be read' : `${state.unreadable} Hisab records couldn’t be read`}{' '}
          (wrong vault secret, or written by a newer version of Vault).
        </div>
      )}
    </>
  );
}
