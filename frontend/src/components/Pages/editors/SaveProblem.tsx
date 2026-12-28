import { useSyncExternalStore } from 'react';
import type { PageSession } from '../../../lib/pages/session';
import ui from '../../ui/ui.module.css';
import p from '../pages.module.css';

/** Says so when the page can't be saved, or soon won't be, and offers a way to keep the work. */
export function SaveProblem({ session, onExport }: { session: PageSession; onExport: () => void }) {
  const { save, large } = useSyncExternalStore(session.subscribe, session.getState);
  if (save !== 'too-large' && save !== 'failed' && !large) return null;
  return (
    <div className={`${p.banner} ${p.bannerFlat}`} role="alert">
      <div>
        <b>
          {save === 'too-large' ? 'This page is too large to save'
          : save === 'failed' ? 'Your latest changes aren’t saved'
          : 'This page is almost full'}
        </b>
        <p>
          {save === 'too-large' ? 'A page holds about 10 MB. Remove something, or export it so nothing is lost.'
          : save === 'failed' ? 'This device may be out of storage. Vault keeps trying; export the page to be safe.'
          : 'A page holds about 10 MB. Consider starting a new one.'}
        </p>
      </div>
      <button type="button" className={`${ui.btn} ${ui.primary} ${ui.sm}`} onClick={onExport}>
        Export this page
      </button>
    </div>
  );
}
