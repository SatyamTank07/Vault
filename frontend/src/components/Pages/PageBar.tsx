import { useCallback, useState, useSyncExternalStore, type ReactNode } from 'react';
import { ArrowLeft, ChevronRight, Cloud, CloudAlert, CloudUpload, MoreHorizontal, PanelLeft, Pin } from 'lucide-react';
import { useOnline } from '../../lib/connectivity';
import type { PageSession } from '../../lib/pages/session';
import { getBodyInfo, updatePage, type Page } from '../../lib/pages/store';
import ui from '../ui/ui.module.css';
import { BarTitle } from './BarTitle';
import { PageMenu } from './PageMenu';
import p from './pages.module.css';
import { titleOf, usePagesContext, type GetContent } from './view';

function SaveState({ session }: { session: PageSession }) {
  const { save } = useSyncExternalStore(session.subscribe, session.getState);
  const online = useOnline();
  const pending = getBodyInfo(session.id)?.pending;
  const [icon, label, title] =
    save === 'too-large' || save === 'failed' ? [<CloudAlert size={15} />, 'Not saved', 'The latest changes are only on this screen.']
    : save !== 'saved' ? [<CloudUpload size={15} />, 'Saving…', 'Saving on this device.']
    : pending === 2 ? [<CloudAlert size={15} />, 'Not synced', 'Saved on this device, but the server refused it. Your next change is sent again.']
    : pending === 1 && !online ? [<Cloud size={15} />, 'Saved on this device', 'It syncs when Vault can be reached.']
    : [<Cloud size={15} />, 'Saved', 'Changes save by themselves.'];
  return (
    <span className={p.saved} role="status" title={title} aria-label={label}>
      {icon}
      <span>{label}</span>
    </span>
  );
}

interface PageBarProps {
  page: Page;
  /** Null for a page that can't be edited. */
  session: PageSession | null;
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  /** Close the page: back to where it was opened from, or to its folder. */
  onBack: () => void;
  onFolder: () => void;
  /** Go to the title on the page. Without it, the title is renamed here in the bar. */
  onTitle?: () => void;
  /** Start by renaming, here in the bar. */
  focusTitle?: boolean;
  /** What's on screen, for exporting. */
  getContent?: GetContent;
  /** Controls of this page type, such as Text / Markdown. */
  children?: ReactNode;
  /** The same, for the menu; the bar has no room for them on a phone. */
  menuItems?: (close: () => void) => ReactNode;
}

export function PageBar(props: PageBarProps) {
  const { page, session, sidebarOpen, onToggleSidebar, onBack, onFolder, onTitle, focusTitle, getContent, children, menuItems } = props;
  const { folderOf } = usePagesContext();
  const [menuAnchor, setMenuAnchor] = useState<HTMLElement | null>(null);
  const closeMenu = useCallback(() => setMenuAnchor(null), []);

  return (
    <div className={p.pageBar}>
      <button type="button" className={`${ui.iconBtn} ${p.backBtn}`} onClick={onBack} aria-label="Back to pages">
        <ArrowLeft size={20} />
      </button>
      <button
        type="button"
        className={`${ui.iconBtn} ${p.wideOnly}`}
        onClick={onToggleSidebar}
        aria-label={sidebarOpen ? 'Hide folders' : 'Show folders'}
        title={sidebarOpen ? 'Hide folders' : 'Show folders'}
        aria-pressed={sidebarOpen}
      >
        <PanelLeft size={17} />
      </button>
      <button type="button" className={`${p.crumb} ${p.wideOnly}`} onClick={onFolder}>
        {folderOf(page)?.name ?? 'All pages'}
      </button>
      <ChevronRight size={14} className={p.wideOnly} aria-hidden="true" />
      {onTitle ? (
        <button type="button" className={p.barTitle} onClick={onTitle} title={session ? 'Rename' : undefined}>
          {titleOf(page)}
        </button>
      ) : (
        <BarTitle page={page} readOnly={!session} autoFocus={focusTitle ?? false} />
      )}
      {session && <SaveState session={session} />}
      <div className={p.grow} />
      <div className={p.wideOnly}>{children}</div>
      {session && (
        <>
          <button
            type="button"
            className={`${ui.iconBtn} ${p.wideOnly} ${page.pinned ? `${ui.on} ${p.filled}` : ''}`}
            onClick={() => void updatePage(page.id, { pinned: !page.pinned })}
            aria-label={page.pinned ? 'Unpin' : 'Pin'}
            title={page.pinned ? 'Unpin' : 'Pin'}
            aria-pressed={page.pinned}
          >
            <Pin size={17} />
          </button>
          <button
            type="button"
            className={ui.iconBtn}
            aria-label="Page options"
            aria-haspopup="menu"
            aria-expanded={menuAnchor !== null}
            onClick={(event) => {
              const target = event.currentTarget;
              setMenuAnchor((previous) => (previous ? null : target));
            }}
          >
            <MoreHorizontal size={19} />
          </button>
        </>
      )}
      {menuAnchor && (
        <PageMenu page={page} anchor={menuAnchor} onClose={closeMenu} getContent={getContent}>
          {menuItems?.(closeMenu)}
        </PageMenu>
      )}
    </div>
  );
}
