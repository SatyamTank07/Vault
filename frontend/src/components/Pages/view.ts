import { createContext, useCallback, useContext, useEffect, useState, useSyncExternalStore } from 'react';
import { getRecentPages, putRecentPages } from '../../lib/localDb';
import type { Folder, Page, PagesState } from '../../lib/pages/store';
import type { PageType } from '../../lib/pages/types';

/** Types a new page can have. */
export const NEW_PAGE_TYPES: PageType[] = ['doc', 'drawing', 'sheet'];

export type ExportFormat = 'md' | 'excalidraw' | 'png' | 'svg' | 'xlsx' | 'csv';

/** The files each type of page can be exported as. */
export const EXPORTS: Record<PageType, { format: ExportFormat; label: string; hint: string }[]> = {
  doc: [{ format: 'md', label: 'Markdown', hint: 'Opens in any text editor' }],
  drawing: [
    { format: 'png', label: 'Picture (.png)', hint: 'To share or print' },
    { format: 'svg', label: 'Sharp picture (.svg)', hint: 'Stays sharp at any size' },
    { format: 'excalidraw', label: 'Excalidraw file', hint: 'Can be edited and imported again' },
  ],
  sheet: [
    { format: 'xlsx', label: 'Excel file (.xlsx)', hint: 'All sheets, with formulas' },
    { format: 'csv', label: 'CSV file', hint: 'The open sheet, values only' },
  ],
};

/** The content on screen, for a page that is open. */
export type GetContent = () => unknown;

/** Which pages Home is showing. */
export type Place = { kind: 'all' | 'pinned' | 'recent' | 'trash' } | { kind: 'folder'; id: string };

export type SortBy = 'edited' | 'title' | 'created';
export const SORT_LABELS: Record<SortBy, string> = { edited: 'Last edited', title: 'Name', created: 'Date created' };

export interface Confirmation {
  title: string;
  message: string;
  confirmText: string;
  run: () => void;
}

export interface PagesContextValue {
  state: PagesState;
  /** Pages that aren't in the trash. */
  live: Page[];
  /** By name. */
  folders: Folder[];
  /** Undefined for a page in no folder, or in one that was deleted. */
  folderOf: (page: Page) => Folder | undefined;
  openPage: (id: string) => void;
  notify: (message: string, action?: { label: string; run: () => void }) => void;
  confirm: (confirmation: Confirmation) => void;
  duplicate: (page: Page) => void;
  exportPage: (page: Page, format: ExportFormat, getContent?: GetContent) => void;
  trash: (page: Page) => void;
  deleteForever: (page: Page) => void;
  /** Show both versions of a page that was changed on two devices. */
  compare: (copyId: string) => void;
}

export const PagesContext = createContext<PagesContextValue | null>(null);

export function usePagesContext(): PagesContextValue {
  const value = useContext(PagesContext);
  if (!value) throw new Error('Used outside Notes.');
  return value;
}

export const titleOf = (page: { title: string }) => page.title.trim() || 'Untitled';

/** Pinned pages first, then in the chosen order. */
export function sortPages(pages: Page[], by: SortBy): Page[] {
  return [...pages].sort(
    (a, b) =>
      Number(b.pinned) - Number(a.pinned) ||
      (by === 'title' ? titleOf(a).localeCompare(titleOf(b), undefined, { numeric: true, sensitivity: 'base' })
      : by === 'created' ? b.created_at.localeCompare(a.created_at)
      : b.edited_at.localeCompare(a.edited_at)),
  );
}

/** The page a conflicted copy is the other version of, while there is still something to settle. */
export function otherVersion(copy: Page, pages: PagesState['pages']): Page | null {
  const original = copy.conflict_of && !copy.trashed_at ? pages.get(copy.conflict_of) : undefined;
  return original && !original.trashed_at ? original : null;
}

/** A choice remembered on this device. */
export function useSetting<T extends string>(name: string, options: readonly T[]): [T, (value: T) => void] {
  const key = `vault-pages-${name}`;
  const [value, setValue] = useState<T>(() => {
    try {
      const stored = localStorage.getItem(key) as T | null;
      return stored && options.includes(stored) ? stored : options[0];
    } catch {
      return options[0];
    }
  });
  const change = useCallback(
    (next: T) => {
      setValue(next);
      try {
        localStorage.setItem(key, next);
      } catch {
        // Private mode: it lasts until the app closes.
      }
    },
    [key],
  );
  return [value, change];
}

const narrow = window.matchMedia('(max-width: 700px)');
const subscribeNarrow = (listener: () => void) => {
  narrow.addEventListener('change', listener);
  return () => narrow.removeEventListener('change', listener);
};
/** Phone width, as in the style sheets. */
export const useNarrow = () => useSyncExternalStore(subscribeNarrow, () => narrow.matches);

const openIdInHistory = () => (window.history.state as { vaultPage?: string } | null)?.vaultPage ?? null;

/**
 * The open page, kept in the browser's history: Back closes it instead of leaving Vault, and a
 * reload comes back to it.
 */
export function useOpenPage() {
  const [id, setId] = useState(openIdInHistory);

  useEffect(() => {
    const onBack = () => setId(openIdInHistory());
    window.addEventListener('popstate', onBack);
    return () => window.removeEventListener('popstate', onBack);
  }, []);

  const open = useCallback((next: string) => {
    const state = { ...(window.history.state as object | null), vaultPage: next };
    // From page to page, Back still goes to Home rather than through all of them.
    if (openIdInHistory()) window.history.replaceState(state, '');
    else window.history.pushState(state, '');
    setId(next);
  }, []);

  const close = useCallback(() => {
    if (openIdInHistory()) window.history.back();
    setId(null);
  }, []);

  return { id, open, close };
}

const MAX_RECENT = 20;

/** Ids of the pages last opened on this device, newest first. */
export function useRecentPages(userId: string) {
  const [ids, setIds] = useState<string[]>([]);

  useEffect(() => {
    let current = true;
    getRecentPages(userId)
      .then((stored) => {
        // A page may have been opened before the list was read.
        if (current) setIds((opened) => [...new Set([...opened, ...stored])].slice(0, MAX_RECENT));
      })
      .catch((error) => console.error('Recent pages could not be read:', error));
    return () => {
      current = false;
    };
  }, [userId]);

  const remember = useCallback(
    (id: string) => {
      setIds((previous) => [id, ...previous.filter((other) => other !== id)].slice(0, MAX_RECENT));
      getRecentPages(userId)
        .then((stored) => putRecentPages(userId, [id, ...stored.filter((other) => other !== id)].slice(0, MAX_RECENT)))
        .catch((error) => console.error('Recent pages could not be saved:', error));
    },
    [userId],
  );

  return { ids, remember };
}
