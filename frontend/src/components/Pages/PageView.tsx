import { createElement, useEffect, useState, type ComponentType, type ReactNode } from 'react';
import { ArrowLeft, RotateCcw } from 'lucide-react';
import { PageSession } from '../../lib/pages/session';
import { getPages, restorePage, subscribePages, type Page } from '../../lib/pages/store';
import type { PageType } from '../../lib/pages/types';
import ui from '../ui/ui.module.css';
import { ConflictBanner } from './ConflictBanner';
import { EditorBoundary } from './EditorBoundary';
import { DocPage } from './editors/DocPage';
import type { EditorPageProps } from './editors/types';
import p from './pages.module.css';
import { otherVersion, titleOf, usePagesContext } from './view';

interface PageViewProps {
  page: Page;
  focusTitle: boolean;
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  onBack: () => void;
  onFolder: () => void;
}

type Opened =
  | { status: 'loading' | 'missing' | 'failed' }
  | { status: 'ready'; session: PageSession; content: unknown };

type EditorComponent = ComponentType<EditorPageProps>;

/** Editors that are large, so they are only loaded for a page that needs them. */
const EDITORS: Partial<Record<PageType, () => Promise<{ default: EditorComponent }>>> = {
  drawing: () => import('./editors/DrawingPage'),
  sheet: () => import('./editors/SheetPage'),
};

type LoadedEditor = { status: 'loading' | 'failed' | 'none' } | { status: 'ready'; component: EditorComponent };

const DOC: LoadedEditor = { status: 'ready', component: DocPage };

/** The editor for a type of page: 'none' when this version of Vault doesn't have one. */
function useEditor(type: PageType, attempt: number): LoadedEditor {
  const load = EDITORS[type];
  const [loaded, setLoaded] = useState<LoadedEditor>({ status: 'loading' });

  useEffect(() => {
    if (!load) return;
    let current = true;
    load().then(
      (module) => current && setLoaded({ status: 'ready', component: module.default }),
      (error) => {
        console.error('An editor could not be loaded:', error);
        if (current) setLoaded({ status: 'failed' });
      },
    );
    return () => {
      current = false;
    };
  }, [load, attempt]);

  if (type === 'doc') return DOC;
  return load ? loaded : { status: 'none' };
}

/** Opens a page's content and keeps it saved until the page is left. */
function useSession(id: string, attempt: number): Opened {
  const [opened, setOpened] = useState<Opened>({ status: 'loading' });

  useEffect(() => {
    let session: PageSession | null = null;
    let opening = false;
    let left = false;
    let unsubscribe = () => {};

    const open = async () => {
      if (opening || session || left) return;
      opening = true;
      try {
        const result = await PageSession.open(id);
        if (left) return;
        if (result) {
          session = result.session;
          unsubscribe();
          setOpened({ status: 'ready', ...result });
        } else {
          setOpened({ status: 'missing' });
        }
      } catch (error) {
        console.error('A page could not be opened:', error);
        if (!left) setOpened({ status: 'failed' });
      } finally {
        opening = false;
      }
    };
    // Not downloaded yet: open it once it is.
    unsubscribe = subscribePages(() => {
      if (getPages().pages.get(id)?.content === 'stored') void open();
    });
    void open();

    // The app may be closed for good while it is in the background.
    const onHide = () => {
      if (document.visibilityState === 'hidden') void session?.flush();
    };
    document.addEventListener('visibilitychange', onHide);
    return () => {
      left = true;
      unsubscribe();
      document.removeEventListener('visibilitychange', onHide);
      void session?.close();
    };
  }, [id, attempt]);

  return opened;
}

/** Room for the on-screen keyboard, which covers the page instead of making it shorter. */
function useKeyboardSpace() {
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const root = document.documentElement;
    const update = () => {
      // Zooming in also shrinks the visible part.
      const covered = viewport.scale > 1.05 ? 0 : window.innerHeight - viewport.height - viewport.offsetTop;
      root.style.setProperty('--keyboard', `${Math.max(0, Math.round(covered))}px`);
    };
    update();
    viewport.addEventListener('resize', update);
    viewport.addEventListener('scroll', update);
    return () => {
      viewport.removeEventListener('resize', update);
      viewport.removeEventListener('scroll', update);
      root.style.removeProperty('--keyboard');
    };
  }, []);
}

export function PageView({ page, focusTitle, sidebarOpen, onToggleSidebar, onBack, onFolder }: PageViewProps) {
  const { state, live, deleteForever } = usePagesContext();
  const [attempt, setAttempt] = useState(0);
  const opened = useSession(page.id, attempt);
  const editor = useEditor(page.type, attempt);
  useKeyboardSpace();

  const copy = otherVersion(page, state.pages)
    ? page
    : live.find((other) => other.conflict_of === page.id && otherVersion(other, state.pages));

  let notice: ReactNode = null;
  if (page.trashed_at) {
    notice = (
      <div className={`${p.banner} ${p.bannerFlat}`}>
        <div>
          <b>This page is in the trash</b>
          <p>Restore it to make changes.</p>
        </div>
        <button type="button" className={`${ui.btn} ${ui.primary} ${ui.sm}`} onClick={() => void restorePage(page.id)}>
          <RotateCcw size={14} />
          Restore
        </button>
        <button type="button" className={`${ui.btn} ${ui.ghost} ${ui.sm}`} onClick={() => deleteForever(page)}>
          Delete for good
        </button>
      </div>
    );
  } else if (copy) {
    notice = (
      <div className={p.bannerWrap}>
        <ConflictBanner copy={copy} />
      </div>
    );
  }

  if (opened.status === 'ready' && editor.status === 'ready') {
    const { session, content } = opened;
    const readOnly = page.trashed_at !== null;
    return (
      <div className={p.pageView}>
        <EditorBoundary onClose={onBack}>
          {createElement(editor.component, {
            page, session, content, readOnly, focusTitle, sidebarOpen, onToggleSidebar, onBack, onFolder, notice,
          })}
        </EditorBoundary>
      </div>
    );
  }

  return (
    <div className={p.pageView}>
      <div className={p.pageBar}>
        <button type="button" className={ui.iconBtn} onClick={onBack} aria-label="Back to pages">
          <ArrowLeft size={20} />
        </button>
        <span className={p.barTitle}>{titleOf(page)}</span>
      </div>
      <div className={ui.empty}>
        {opened.status === 'loading' || (opened.status === 'ready' && editor.status === 'loading') ? (
          'Opening…'
        ) : opened.status === 'missing' ? (
          <>
            <strong>This page hasn’t reached this device yet</strong>
            It will open once you’re online.
          </>
        ) : opened.status === 'failed' ? (
          <>
            <strong>This page couldn’t be opened</strong>
            Nothing was changed.
            <div className={p.emptyAction}>
              <button type="button" className={`${ui.btn} ${ui.primary}`} onClick={() => setAttempt(attempt + 1)}>
                Try again
              </button>
            </div>
          </>
        ) : editor.status === 'failed' ? (
          <>
            <strong>The editor couldn’t be loaded</strong>
            Your page is safe. Check your connection and try again.
            <div className={p.emptyAction}>
              <button type="button" className={`${ui.btn} ${ui.primary}`} onClick={() => setAttempt(attempt + 1)}>
                Try again
              </button>
            </div>
          </>
        ) : (
          <>
            <strong>This version of Vault can’t open {page.type}s yet</strong>
            Update Vault on this device to see it.
          </>
        )}
      </div>
    </div>
  );
}
