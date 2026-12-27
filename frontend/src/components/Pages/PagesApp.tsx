import { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type Ref } from 'react';
import { duplicatePage, loadBody } from '../../lib/pages/body';
import {
  createFolder,
  createPage,
  deleteFolder,
  deleteForever,
  renameFolder,
  restorePage,
  trashPage,
  usePages,
  type Folder,
  type Page,
} from '../../lib/pages/store';
import type { ExportedFile } from '../../lib/pages/convert/files';
import { startTextIndex, useTextIndex } from '../../lib/pages/textIndex';
import type { PageMeta, PageType } from '../../lib/pages/types';
import { PAGE_CONFLICT_EVENT, type PageConflict } from '../../lib/replica';
import { ConfirmModal } from '../ConfirmModal/ConfirmModal';
import { Toast } from '../ui/Toast';
import ui from '../ui/ui.module.css';
import { CompareView } from './CompareView';
import { Library } from './Library';
import { NameDialog } from './NameDialog';
import { NewPageMenu } from './NewPageMenu';
import p from './pages.module.css';
import { PageView } from './PageView';
import { SearchPalette } from './SearchPalette';
import { Sidebar, type PlacesProps } from './Sidebar';
import {
  otherVersion,
  PagesContext,
  titleOf,
  useOpenPage,
  useRecentPages,
  type Confirmation,
  type ExportFormat,
  type GetContent,
  type PagesContextValue,
  type Place,
} from './view';

export interface PagesActions {
  openSearch: () => void;
  openNewMenu: (anchor: HTMLElement) => void;
  /** Leave the open page, before switching to another app. */
  closePage: () => void;
}

interface PagesAppProps {
  userId: string;
  actionsRef: Ref<PagesActions>;
  /** A phone gives the open page the whole screen. */
  onPageOpen: (open: boolean) => void;
  onManageTags: () => void;
}

interface Notice {
  message: string;
  action?: { label: string; run: () => void };
}

const ALL: Place = { kind: 'all' };

/** Make a page from a file. Throws an Error whose message can be shown to the user. */
async function importFile(file: File, details: Partial<PageMeta>): Promise<string> {
  // iPhones can't pick files of a type they don't know when a list is given, so all can be picked.
  if (/\.(excalidraw|excalidraw\.json)$/i.test(file.name)) {
    const { importDrawing } = await import('../../lib/pages/convert/drawing');
    return importDrawing(file, details);
  }
  if (/\.(md|markdown|txt)$/i.test(file.name)) {
    const { importMarkdown } = await import('../../lib/pages/convert/files');
    return importMarkdown(file, details);
  }
  if (/\.(xlsx|xlsm|csv|tsv)$/i.test(file.name)) {
    const { importSheet } = await import('../../lib/pages/convert/sheet');
    return importSheet(file, details);
  }
  if (/\.xls$/i.test(file.name)) {
    throw new Error(`“${file.name}” is in Excel’s old format. Save it as .xlsx in Excel first, then import that.`);
  }
  throw new Error(`“${file.name}” can’t be imported. Notes takes Markdown, Excalidraw, Excel (.xlsx) and CSV files.`);
}

/** Notes, the app for longer pages inside Vault. App.tsx owns the header (search, New page). */
export default function PagesApp({ userId, actionsRef, onPageOpen, onManageTags }: PagesAppProps) {
  const state = usePages();
  const text = useTextIndex();
  const { id: openId, open, close: closePage } = useOpenPage();
  const recent = useRecentPages(userId);
  const [place, setPlace] = useState<Place>(ALL);
  const [tagId, setTagId] = useState<string | null>(null);
  const [newId, setNewId] = useState<string | null>(null);
  /** Docs start with the folders beside them; a canvas starts with the full width. */
  const [sidebarFor, setSidebarFor] = useState({ doc: true, canvas: false });
  const [searching, setSearching] = useState(false);
  const [newAnchor, setNewAnchor] = useState<HTMLElement | null>(null);
  const [comparing, setComparing] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [naming, setNaming] = useState<{ folder: Folder | null } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const closeNotice = useCallback(() => setNotice(null), []);
  const closeSearch = useCallback(() => setSearching(false), []);
  const closeNew = useCallback(() => setNewAnchor(null), []);
  const closeNaming = useCallback(() => setNaming(null), []);
  const closeCompare = useCallback(() => setComparing(null), []);
  const cancelConfirm = useCallback(() => setConfirmation(null), []);
  const notify = useCallback((message: string, action?: Notice['action']) => setNotice({ message, action }), []);

  const { remember } = recent;
  const openPage = useCallback(
    (id: string) => {
      open(id);
      // Only the first time does a new page start with its title.
      setNewId(null);
      remember(id);
    },
    [open, remember],
  );

  useEffect(() => startTextIndex(), []);

  useEffect(() => {
    onPageOpen(openId !== null);
    return () => onPageOpen(false);
  }, [onPageOpen, openId]);

  // The open page was deleted elsewhere while it had changes here: go on with the page that holds them.
  useEffect(() => {
    const onConflict = (event: Event) => {
      const conflict = (event as CustomEvent<PageConflict>).detail;
      if (conflict.kind === 'recreated' && conflict.id === openId) openPage(conflict.newId);
    };
    window.addEventListener(PAGE_CONFLICT_EVENT, onConflict);
    return () => window.removeEventListener(PAGE_CONFLICT_EVENT, onConflict);
  }, [openId, openPage]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'k') return;
      if (document.querySelector('[aria-modal="true"]')) return;
      event.preventDefault();
      setSearching(true);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const ready = state.status === 'ready';
  useImperativeHandle(
    actionsRef,
    () => ({
      openSearch: () => ready && setSearching(true),
      openNewMenu: (anchor) => ready && setNewAnchor((previous) => (previous ? null : anchor)),
      closePage,
    }),
    [closePage, ready],
  );

  const context = useMemo<PagesContextValue>(() => {
    const live = [...state.pages.values()].filter((page) => !page.trashed_at);
    const folders = [...state.folders.values()].sort((a, b) =>
      a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }),
    );
    const failed = (what: string) => (error: unknown) => {
      console.error(what, error);
      notify(what);
    };

    const exportPage = async (page: Page, format: ExportFormat, getContent?: GetContent) => {
      let content = await getContent?.();
      if (!getContent && page.content !== 'empty') {
        const opened = await loadBody(page.id);
        if (!opened) return notify('This page hasn’t reached this device yet, so it can’t be exported.');
        content = opened.body?.content;
      }
      const { exportDoc, saveFile } = await import('../../lib/pages/convert/files');
      let file: ExportedFile;
      if (format === 'md') {
        file = await exportDoc(page.id, page.title, typeof content === 'string' ? content : '');
      } else if (format === 'xlsx' || format === 'csv') {
        const { exportSheetFile } = await import('../../lib/pages/convert/sheet');
        file = await exportSheetFile(page.title, content, format);
      } else {
        const { exportDrawingFile } = await import('../../lib/pages/convert/drawing');
        file = await exportDrawingFile(page.title, content, format);
      }
      saveFile(file);
      if (file.missing > 0) {
        notify(`Exported without ${file.missing === 1 ? '1 image' : `${file.missing} images`} that couldn’t be read.`);
      }
    };

    return {
      state,
      live,
      folders,
      folderOf: (page) => (page.folder_id ? state.folders.get(page.folder_id) : undefined),
      openPage,
      notify,
      confirm: setConfirmation,
      duplicate: (page) => {
        duplicatePage(page)
          .then((id) => (openId ? openPage(id) : notify(`Copied “${titleOf(page)}”.`)))
          .catch(failed('This page couldn’t be copied. Try again when you’re online.'));
      },
      exportPage: (page, format, getContent) => {
        exportPage(page, format, getContent).catch(failed('This page couldn’t be exported.'));
      },
      trash: (page) => {
        if (page.id === openId) closePage();
        trashPage(page.id)
          .then(() => notify(`Moved “${titleOf(page)}” to the trash.`, { label: 'Undo', run: () => void restorePage(page.id) }))
          .catch(failed('This page couldn’t be moved to the trash.'));
      },
      deleteForever: (page) =>
        setConfirmation({
          title: 'Delete for good',
          message: `“${titleOf(page)}” will be deleted on all your devices. This cannot be undone.`,
          confirmText: 'Delete page',
          run: () => {
            if (page.id === openId) closePage();
            void deleteForever(page.id);
          },
        }),
      compare: setComparing,
    };
  }, [closePage, notify, openId, openPage, state]);

  if (!ready) return <div className={ui.empty}>Opening Notes…</div>;

  const openedPage = openId ? state.pages.get(openId) : undefined;
  const kind = openedPage && openedPage.type !== 'doc' ? 'canvas' : 'doc';
  const sidebarOpen = sidebarFor[kind];
  // Deleting a folder leaves its view.
  const shown = place.kind === 'folder' && !state.folders.has(place.id) ? ALL : place;
  /** New pages go into the folder on screen. */
  const folderId = openedPage ? (context.folderOf(openedPage)?.id ?? null) : shown.kind === 'folder' ? shown.id : null;

  const go = (next: Place) => {
    if (openId) closePage();
    // All pages means all of them, whatever tag was picked before.
    if (next.kind === 'all') setTagId(null);
    setPlace(next);
  };

  const newPage = (type: PageType, title = '') => {
    createPage(type, { title, folder_id: folderId })
      .then((id) => {
        openPage(id);
        setNewId(id);
      })
      .catch((error) => {
        console.error('A page could not be made:', error);
        notify('The page couldn’t be made. This device may be out of storage.');
      });
  };

  const importFiles = async (files: File[]) => {
    const made: string[] = [];
    for (const file of files) {
      try {
        made.push(await importFile(file, { folder_id: folderId }));
      } catch (error) {
        console.error('Import failed:', error);
        notify(error instanceof Error ? error.message : `“${file.name}” couldn’t be imported.`);
        return;
      }
    }
    if (made.length === 1) openPage(made[0]);
    else if (made.length > 1) notify(`Imported ${made.length} pages.`);
  };

  const places: PlacesProps = {
    place: openId ? null : shown,
    onGo: go,
    tagId,
    onTag: (id) => {
      if (openId) closePage();
      setTagId(id);
      // Trash has no tag filter.
      if (shown.kind === 'trash') setPlace(ALL);
    },
    onNewFolder: () => setNaming({ folder: null }),
    onRenameFolder: (folder) => setNaming({ folder }),
    onDeleteFolder: (folder) =>
      setConfirmation({
        title: `Delete “${folder.name}”`,
        message: 'The folder goes away. Its pages stay, without a folder.',
        confirmText: 'Delete folder',
        run: () => void deleteFolder(folder.id),
      }),
  };

  const copy = comparing ? state.pages.get(comparing) : undefined;
  const original = copy && otherVersion(copy, state.pages);

  return (
    <PagesContext.Provider value={context}>
      <div className={p.app}>
        {sidebarOpen || !openId ? <Sidebar {...places} openPage={openedPage ?? null} onManageTags={onManageTags} /> : null}
        <div className={p.main}>
          {openedPage ? (
            <PageView
              key={openedPage.id}
              page={openedPage}
              focusTitle={newId === openedPage.id}
              sidebarOpen={sidebarOpen}
              onToggleSidebar={() => setSidebarFor({ ...sidebarFor, [kind]: !sidebarOpen })}
              onBack={closePage}
              onFolder={() => go(folderId ? { kind: 'folder', id: folderId } : ALL)}
            />
          ) : openId ? (
            <div className={ui.empty}>
              <strong>This page is gone</strong>
              It was deleted, here or on another device.
              <div className={p.emptyAction}>
                <button type="button" className={`${ui.btn} ${ui.primary}`} onClick={closePage}>
                  Back to pages
                </button>
              </div>
            </div>
          ) : (
            <Library {...places} place={shown} recent={recent.ids} text={text} />
          )}
        </div>
      </div>

      {searching && <SearchPalette text={text} recent={recent.ids} onNewDoc={(title) => newPage('doc', title)} onClose={closeSearch} />}
      {newAnchor && (
        <NewPageMenu
          anchor={newAnchor}
          onClose={closeNew}
          onNew={newPage}
          onImport={() => fileRef.current?.click()}
        />
      )}
      <input
        ref={fileRef}
        type="file"
        multiple
        hidden
        onChange={(event) => {
          const files = [...(event.target.files ?? [])];
          event.target.value = '';
          void importFiles(files);
        }}
      />
      {naming && (
        <NameDialog
          title={naming.folder ? 'Rename folder' : 'New folder'}
          initial={naming.folder?.name ?? ''}
          confirmText={naming.folder ? 'Rename' : 'Create folder'}
          onClose={closeNaming}
          onSave={(name) => {
            if (naming.folder) void renameFolder(naming.folder.id, name);
            else void createFolder(name).then((id) => go({ kind: 'folder', id }));
          }}
        />
      )}
      {copy && original && <CompareView original={original} copy={copy} onClose={closeCompare} />}
      <ConfirmModal
        isOpen={confirmation !== null}
        title={confirmation?.title ?? ''}
        message={confirmation?.message ?? ''}
        confirmText={confirmation?.confirmText}
        onCancel={cancelConfirm}
        onConfirm={() => {
          setConfirmation(null);
          // An Undo from before may no longer be possible.
          setNotice(null);
          confirmation?.run();
        }}
      />
      {notice && <Toast message={notice.message} action={notice.action} onClose={closeNotice} />}
    </PagesContext.Provider>
  );
}
