import { RotateCcw, Trash2 } from 'lucide-react';
import { deleteForever, restorePage } from '../../lib/pages/store';
import { formatWhenInline } from '../../lib/pages/text';
import ui from '../ui/ui.module.css';
import { PageIcon } from './PageIcon';
import p from './pages.module.css';
import { titleOf, usePagesContext } from './view';

export function TrashView() {
  const { state, openPage, confirm, deleteForever: askToDelete } = usePagesContext();
  const pages = [...state.pages.values()]
    .filter((page) => page.trashed_at)
    .sort((a, b) => b.trashed_at!.localeCompare(a.trashed_at!));

  if (pages.length === 0) {
    return (
      <div className={ui.empty}>
        <strong>The trash is empty</strong>
        Pages you delete stay here for 30 days.
      </div>
    );
  }

  const emptyTrash = () =>
    confirm({
      title: 'Empty trash',
      message: `${pages.length === 1 ? '1 page' : `${pages.length} pages`} will be deleted for good, on all your devices.`,
      confirmText: 'Empty trash',
      run: () => {
        for (const page of pages) void deleteForever(page.id);
      },
    });

  return (
    <div className={p.trash}>
      <div className={p.trashHead}>
        <h2>Trash</h2>
        <button type="button" className={`${ui.btn} ${ui.ghost} ${ui.sm}`} onClick={emptyTrash}>
          Empty trash
        </button>
      </div>
      {pages.map((page) => (
        <div key={page.id} className={p.trashRow}>
          <PageIcon type={page.type} />
          <div className={p.cardText}>
            <button type="button" className={p.openLink} onClick={() => openPage(page.id)}>
              {titleOf(page)}
            </button>
            <span>Deleted {formatWhenInline(page.trashed_at!)}</span>
          </div>
          <button type="button" className={`${ui.btn} ${ui.ghost} ${ui.sm} ${p.above}`} onClick={() => void restorePage(page.id)}>
            <RotateCcw size={14} />
            Restore
          </button>
          <button
            type="button"
            className={`${ui.iconBtn} ${ui.iconDanger} ${p.above}`}
            aria-label={`Delete ${titleOf(page)} for good`}
            title="Delete for good"
            onClick={() => askToDelete(page)}
          >
            <Trash2 size={16} />
          </button>
        </div>
      ))}
      <p className={p.footNote}>Pages are removed for good after 30 days.</p>
    </div>
  );
}
