import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  CalendarDays,
  ChevronDown,
  CloudOff,
  Eye,
  EyeOff,
  IndianRupee,
  LayoutDashboard,
  LayoutGrid,
  List,
  Lock,
  LogOut,
  MessageSquare,
  Monitor,
  Moon,
  Network,
  NotebookPen,
  PiggyBank,
  Plus,
  RefreshCw,
  Search,
  SquareCheck,
  Sun,
  TrendingUp,
  User,
  Wallet,
  WifiOff,
  UserX,
} from 'lucide-react';
import styles from './App.module.css';
import { CanvasView, type CanvasViewActions } from './components/CanvasView/CanvasView';
import { ConfirmModal } from './components/ConfirmModal/ConfirmModal';
import { FeedbackModal } from './components/FeedbackModal/FeedbackModal';
import { NoteModal } from './components/NoteModal/NoteModal';
import { NoteCard, type Note } from './components/NoteCard/NoteCard';
import { SearchBox } from './components/SearchBox/SearchBox';
import { TimelineView, type TimelineViewActions } from './components/TimelineView/TimelineView';
import { Menu, MenuItem, MenuSeparator } from './components/ui/Menu';
import { SegmentedControl } from './components/ui/SegmentedControl';
import { Toolbar } from './components/ui/Toolbar';
import ui from './components/ui/ui.module.css';
import { apiFetch, referencedUploads, type CurrentUser } from './lib/api';
import { useOnline } from './lib/connectivity';
import { encryptNote, decryptNote } from './lib/crypto';
import { TagManager } from './components/Tags/TagManager';
import tagStyles from './components/Tags/Tags.module.css';
import { useTags } from './lib/tags';
import { enqueue, getView, hasPendingChanges, openReplica, useReplica, useSyncStatus } from './lib/replica';
import { SyncNotice } from './components/SyncNotice/SyncNotice';
import { isTask, plainText } from './lib/noteText';
import { parentSaveOrder, withLiveHierarchy } from './lib/noteTree';
import { setThemePref, useThemePref, type ThemePref } from './lib/theme';
import type { HisabTab } from './components/Hisab/context';
import type { HisabActions } from './components/Hisab/HisabApp';
import { useDueCount } from './components/Hisab/hooks';
import { closeHisab, openHisab } from './lib/hisab/store';
import type { PagesActions } from './components/Pages/PagesApp';
import { closePages, openPages } from './lib/pages/store';

// Hisab and Notes load on first use, so Task doesn't pay for them.
const HisabApp = lazy(() => import('./components/Hisab/HisabApp'));
const PagesApp = lazy(() => import('./components/Pages/PagesApp'));

type ViewMode = 'grid' | 'canvas' | 'schedule';
/** 'notes' is Task: the name was stored on devices before the Notes app ('pages') existed. */
type AppName = 'notes' | 'pages' | 'hisab';
const APP_KEY = 'vault-app';
const APPS: { value: AppName; label: string; icon: ReactNode; mark: ReactNode }[] = [
  { value: 'notes', label: 'Task', icon: <SquareCheck size={15} />, mark: <SquareCheck size={18} /> },
  { value: 'pages', label: 'Notes', icon: <NotebookPen size={15} />, mark: <NotebookPen size={18} /> },
  { value: 'hisab', label: 'Hisab', icon: <IndianRupee size={15} />, mark: <IndianRupee size={18} /> },
];
const SEARCH_KEYS = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘K' : 'Ctrl K';

function readApp(): AppName {
  try {
    const stored = localStorage.getItem(APP_KEY);
    return APPS.find((app) => app.value === stored)?.value ?? 'notes';
  } catch {
    return 'notes';
  }
}

const HISAB_TABS: { value: HisabTab; label: string; icon: ReactNode }[] = [
  { value: 'overview', label: 'Overview', icon: <LayoutDashboard size={16} /> },
  { value: 'entries', label: 'Entries', icon: <List size={16} /> },
  { value: 'accounts', label: 'Accounts', icon: <Wallet size={16} /> },
  { value: 'invest', label: 'Invest', icon: <TrendingUp size={16} /> },
  { value: 'budgets', label: 'Budgets', icon: <PiggyBank size={16} /> },
];
type GridFilter = 'all' | 'tasks' | 'notes';

const THEME_OPTIONS: { value: ThemePref; label: string; icon: ReactNode }[] = [
  { value: 'light', label: 'Light', icon: <Sun size={15} /> },
  { value: 'dark', label: 'Dark', icon: <Moon size={15} /> },
  { value: 'system', label: 'System', icon: <Monitor size={15} /> },
];

interface AppProps {
  currentUser: CurrentUser;
  onLogout: () => void;
  /** The session expired: sign in again, keeping this device's unsynced changes. */
  onSignInAgain: () => void;
  cryptoKey: CryptoKey;
}

interface DecryptedText {
  title: string;
  content: string;
  failed: boolean;
}

function App({ currentUser, onLogout, onSignInAgain, cryptoKey }: AppProps) {
  const [notes, setNotes] = useState<Note[]>([]);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingNote, setEditingNote] = useState<Note | null>(null);
  const [modalPopover, setModalPopover] = useState<'schedule' | null>(null);
  const [newNoteDate, setNewNoteDate] = useState<string | null>(null);
  const [enlargedImageUrl, setEnlargedImageUrl] = useState<string | null>(null);
  const [activeView, setActiveView] = useState<ViewMode>('grid');
  const [app, setApp] = useState<AppName>(readApp);
  const [hisabTab, setHisabTab] = useState<HisabTab>('overview');
  const [appMenuAnchor, setAppMenuAnchor] = useState<HTMLElement | null>(null);
  const hisabActionsRef = useRef<HisabActions>(null);
  const pagesActionsRef = useRef<PagesActions>(null);
  const [pageOpen, setPageOpen] = useState(false);
  const [wrongSecret, setWrongSecret] = useState(false);
  const [showCompleted, setShowCompleted] = useState(false);
  const [userMenuAnchor, setUserMenuAnchor] = useState<HTMLElement | null>(null);
  const [isFeedbackModalOpen, setIsFeedbackModalOpen] = useState(false);
  const [gridFilter, setGridFilter] = useState<GridFilter>('all');
  const [query, setQuery] = useState('');
  const [childParentId, setChildParentId] = useState<string | null>(null);
  const [confirmModalConfig, setConfirmModalConfig] = useState<{
    isOpen: boolean;
    title: string;
    message: string;
    confirmText?: string;
    isDestructive?: boolean;
    onConfirm: () => void;
  }>({
    isOpen: false,
    title: '',
    message: '',
    confirmText: 'Delete',
    isDestructive: true,
    onConfirm: () => {},
  });
  const canvasActionsRef = useRef<CanvasViewActions>(null);
  const timelineActionsRef = useRef<TimelineViewActions>(null);
  const themePref = useThemePref();
  const online = useOnline();
  const syncStatus = useSyncStatus();
  const replica = useReplica();
  // Decrypted title/content per ciphertext, so a change to one note doesn't decrypt them all again.
  const decryptedText = useRef(new Map<string, DecryptedText>());
  const notesRequest = useRef(0);
  const tags = useTags();
  const [tagFilter, setTagFilter] = useState<string | null>(null);
  const [isTagManagerOpen, setIsTagManagerOpen] = useState(false);
  const closeTagManager = useCallback(() => setIsTagManagerOpen(false), []);
  const closeUserMenu = useCallback(() => setUserMenuAnchor(null), []);
  const closeAppMenu = useCallback(() => setAppMenuAnchor(null), []);
  const openTagManager = useCallback(() => setIsTagManagerOpen(true), []);
  const dueCount = useDueCount(currentUser.id, app === 'hisab');

  useEffect(() => {
    const handleGlobalClick = (event: MouseEvent) => {
      const target = event.target as HTMLElement;
      if (target.tagName === 'IMG') {
        const image = target as HTMLImageElement;
        // In the editor a click selects the image (e.g. to delete it); it shouldn't open the lightbox.
        if (image.closest('.ProseMirror[contenteditable="true"]')) return;
        if (!image.closest('[class*="lightboxContent"]')) {
          setEnlargedImageUrl(image.src);
          event.preventDefault();
          event.stopPropagation();
        }
      }
    };

    document.addEventListener('click', handleGlobalClick, true);
    return () => document.removeEventListener('click', handleGlobalClick, true);
  }, []);

  useEffect(() => {
    void openReplica(currentUser.id);
  }, [currentUser.id]);

  // Hisab decrypts on first use; after openReplica so it sees this device's queued changes.
  useEffect(() => {
    if (app === 'hisab' && !wrongSecret) void openHisab(currentUser.id);
  }, [app, currentUser.id, wrongSecret]);

  useEffect(() => {
    if (app === 'pages' && !wrongSecret) void openPages(currentUser.id);
  }, [app, currentUser.id, wrongSecret]);

  // Don't keep decrypted Hisab records and pages in memory once the vault is closed.
  useEffect(
    () => () => {
      closeHisab();
      closePages();
    },
    [],
  );

  // Orange accent while Hisab is open, purple for Notes (index.css); remembered per device.
  useEffect(() => {
    const root = document.documentElement;
    if (app === 'notes') delete root.dataset.app;
    else root.dataset.app = app;
    try {
      localStorage.setItem(APP_KEY, app);
    } catch {
      // Private mode: it just opens on Task next time.
    }
    return () => {
      delete root.dataset.app;
    };
  }, [app]);

  useEffect(() => {
    decryptedText.current.clear();
  }, [cryptoKey]);

  /** Re-read the notes from this device's copy (which already includes unsynced changes). */
  const fetchNotes = useCallback(async () => {
    const request = ++notesRequest.current;
    try {
      const data = getView().notes;
      const cache = decryptedText.current;
      const decryptedNotes = await Promise.all(
        data.map(async (raw) => {
          const cacheKey = `${raw.title}\u0000${raw.content ?? ''}`;
          let text = cache.get(cacheKey);
          if (!text) {
            const { note, failed } = await decryptNote(raw, cryptoKey);
            text = { title: note.title, content: note.content, failed };
            cache.set(cacheKey, text);
          }
          return { ...raw, title: text.title, content: text.content } as unknown as Note;
        }),
      );
      if (request !== notesRequest.current) return;

      // If ALL notes failed and there were notes to decrypt, it's a wrong secret
      const failedCount = data.filter((raw) => cache.get(`${raw.title}\u0000${raw.content ?? ''}`)?.failed).length;
      setWrongSecret(failedCount > 0 && failedCount === data.length);

      decryptedNotes.sort(
        (a, b) =>
          new Date(b.updated_at || b.created_at).getTime() - new Date(a.updated_at || a.created_at).getTime(),
      );
      setNotes(decryptedNotes);
    } catch (error) {
      console.error('Failed to read notes:', error);
    }
  }, [cryptoKey]);

  useEffect(() => {
    fetchNotes();
  }, [fetchNotes, replica]);

  useEffect(() => {
    // Ask the browser not to evict the offline copy under storage pressure.
    navigator.storage?.persist?.().catch(() => {});
  }, []);

  const handleCreateNote = async (noteData: Omit<Note, 'created_at' | 'updated_at'>) => {
    try {
      const payload = {
        ...noteData,
        status: noteData.status !== undefined ? noteData.status : null,
        scheduled_date: noteData.scheduled_date || null,
        scheduled_time: noteData.scheduled_time || null,
        end_date: noteData.end_date || null,
        recurrence_rule: noteData.recurrence_rule || null,
        recurrence_interval: noteData.recurrence_interval || 1,
        recurrence_end_date: noteData.recurrence_end_date || null,
        parent_note_id: noteData.parent_note_id || null,
        ...(noteData.canvas_only !== undefined ? { canvas_only: noteData.canvas_only } : {}),
        referenced_uploads: referencedUploads(noteData.content, noteData.id),
      };
      const encrypted = await encryptNote(payload, cryptoKey);
      await enqueue('create_note', encrypted);
    } catch (error) {
      console.error('Failed to create note:', error);
    }
  };

  const handleSetParent = useCallback(
    async (noteId: string, parentId: string | null) => {
      await enqueue('set_parent', { id: noteId, parent_note_id: parentId });
    },
    [],
  );

  const handleUpdateNote = async (noteData: Omit<Note, 'created_at' | 'updated_at'>) => {
    const previousParent = notes.find((n) => n.id === noteData.id)?.parent_note_id ?? null;
    const parentOrder = parentSaveOrder(previousParent, noteData.parent_note_id);
    try {
      if (parentOrder === 'before') {
        await enqueue('set_parent', { id: noteData.id, parent_note_id: noteData.parent_note_id ?? null });
      }
      const payload = {
        ...noteData,
        status: noteData.status !== undefined ? noteData.status : null,
        scheduled_date: noteData.scheduled_date || null,
        scheduled_time: noteData.scheduled_time || null,
        end_date: noteData.end_date || null,
        recurrence_rule: noteData.recurrence_rule || null,
        recurrence_interval: noteData.recurrence_interval || 1,
        recurrence_end_date: noteData.recurrence_end_date || null,
        parent_note_id: noteData.parent_note_id || null,
        ...(noteData.canvas_only !== undefined ? { canvas_only: noteData.canvas_only } : {}),
        referenced_uploads: referencedUploads(noteData.content, noteData.id),
      };
      const encrypted = await encryptNote(payload, cryptoKey);
      await enqueue('update_note', encrypted);
      if (parentOrder === 'after') {
        await enqueue('set_parent', { id: noteData.id, parent_note_id: null });
      }
    } catch (error) {
      console.error('Failed to update note:', error);
    }
  };

  const handleUpdateSchedule = async (noteId: string, date: string | null, time: string | null, status: string) => {
    try {
      const note = notes.find((n) => n.id === noteId);
      let finalEndDate = note?.end_date || null;
      if (!date) {
        finalEndDate = null;
      } else if (finalEndDate && date > finalEndDate) {
        finalEndDate = date;
      }

      await enqueue('set_schedule', {
        id: noteId,
        scheduled_date: date,
        scheduled_time: time,
        end_date: finalEndDate,
        clear_date: !date,
        clear_time: !time,
        clear_end_date: !finalEndDate,
        status,
      });
    } catch (error) {
      console.error('Failed to update schedule:', error);
    }
  };

  const handleTogglePin = async (note: Note) => {
    try {
      await enqueue('update_note', { id: note.id, pinned: !note.pinned });
    } catch (error) {
      console.error('Failed to pin note:', error);
    }
  };

  const handleDeleteNote = (id: string) => {
    setConfirmModalConfig({
      isOpen: true,
      title: 'Delete note',
      message: 'This note will be deleted for good. This cannot be undone.',
      confirmText: 'Delete note',
      isDestructive: true,
      onConfirm: async () => {
        setConfirmModalConfig((prev) => ({ ...prev, isOpen: false }));
        try {
          await enqueue('delete_note', { id });
        } catch (error) {
          console.error('Failed to delete note:', error);
        }
      },
    });
  };

  const handleDeleteAccount = () => {
    setConfirmModalConfig({
      isOpen: true,
      title: 'Delete account',
      message: 'All your notes, canvases and uploaded files will be erased for good. This cannot be undone.',
      confirmText: 'Delete account',
      isDestructive: true,
      onConfirm: async () => {
        setConfirmModalConfig((prev) => ({ ...prev, isOpen: false }));
        try {
          const response = await apiFetch('/api/auth/me', { method: 'DELETE' });
          if (response.ok) {
            onLogout();
          } else {
            alert('Failed to delete account. Please try again.');
          }
        } catch (error) {
          console.error('Failed to delete account:', error);
          alert('Network error while deleting account.');
        }
      },
    });
  };

  const handleLogout = () => {
    if (!hasPendingChanges()) {
      onLogout();
      return;
    }
    setConfirmModalConfig({
      isOpen: true,
      title: 'Log out with unsynced changes?',
      message: "Some changes on this device haven't reached Vault yet. Logging out deletes them from this device.",
      confirmText: 'Log out anyway',
      isDestructive: true,
      onConfirm: () => {
        setConfirmModalConfig((prev) => ({ ...prev, isOpen: false }));
        onLogout();
      },
    });
  };

  const newLabel = { notes: 'New note', pages: 'New page', hisab: 'Add' }[app];

  const notesById = useMemo(() => new Map(notes.map((note) => [note.id, note])), [notes]);

  const openModal = (
    note: Note | null,
    options: { parentId?: string | null; date?: string | null; popover?: 'schedule' | null } = {},
  ) => {
    // Views like the schedule cache their own note copies; never let a stale parent/visibility reach the modal.
    const live = note ? notesById.get(note.id) ?? note : null;
    setEditingNote(live ? withLiveHierarchy(live, notesById) : null);
    setChildParentId(options.parentId ?? null);
    setNewNoteDate(options.date ?? null);
    setModalPopover(options.popover ?? null);
    setIsModalOpen(true);
  };

  const openNote = (note: Note) => openModal(note);
  const openScheduleEditor = (note: Note) => openModal(note, { popover: 'schedule' });
  const openCreateChildModal = (parentId: string) => openModal(null, { parentId });

  // New note fills in context: the open canvas, or the day the schedule is showing.
  const handleNewNote = () => {
    if (activeView === 'canvas' && canvasActionsRef.current?.createNote()) return;
    if (activeView === 'schedule') {
      openModal(null, { date: timelineActionsRef.current?.getContextDate() ?? null });
      return;
    }
    openModal(null);
  };

  const gridBase = useMemo(
    () => notes.filter((note) => !note.canvas_only && (showCompleted || note.status !== 'done')),
    [notes, showCompleted],
  );
  const gridCounts = useMemo(() => {
    const tasks = gridBase.filter(isTask).length;
    return { all: gridBase.length, tasks, notes: gridBase.length - tasks };
  }, [gridBase]);
  const gridNotes = useMemo(() => {
    let list = gridBase;
    if (gridFilter === 'tasks') list = list.filter(isTask);
    if (gridFilter === 'notes') list = list.filter((note) => !isTask(note));
    // A deleted tag must not leave the grid filtered by something no longer on screen.
    if (tagFilter && tags.some((tag) => tag.id === tagFilter)) list = list.filter((note) => note.tag_ids?.includes(tagFilter));
    const q = query.trim().toLowerCase();
    if (q) list = list.filter((note) => `${note.title} ${plainText(note.content || '')}`.toLowerCase().includes(q));
    // Pinned first; the sort is stable, so each group stays newest first.
    return [...list].sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)));
  }, [gridBase, gridFilter, query, tagFilter, tags]);

  // Null-key guard (defense in depth — Root.tsx should prevent this)
  if (!cryptoKey) {
    return (
      <div className={styles.app}>
        <div className={styles.lockedState}>
          <Lock size={48} />
          <p>Vault is locked. Please enter your Vault Secret.</p>
        </div>
      </div>
    );
  }

  const renderGrid = () => (
    <>
      <Toolbar
        left={
          <>
            <span className={ui.tbTitle}>All notes</span>
            <span className={ui.tbSub}>{gridNotes.length} shown</span>
          </>
        }
        right={
          <SegmentedControl<GridFilter>
            size="sm"
            ariaLabel="Filter notes"
            value={gridFilter}
            onChange={setGridFilter}
            options={[
              { value: 'all', label: 'All', count: gridCounts.all },
              { value: 'tasks', label: 'Tasks', count: gridCounts.tasks },
              { value: 'notes', label: 'Notes', count: gridCounts.notes },
            ]}
          />
        }
      />
      <div className={tagStyles.filterBar}>
        {tags.map((tag) => (
          <button
            key={tag.id}
            type="button"
            className={`${tagStyles.tag} ${tagStyles[tag.color] ?? tagStyles.slate} ${tagFilter === tag.id ? tagStyles.on : ''}`}
            onClick={() => setTagFilter(tagFilter === tag.id ? null : tag.id)}
            aria-pressed={tagFilter === tag.id}
          >
            <span>{tag.name}</span>
          </button>
        ))}
        <button type="button" className={`${ui.btn} ${ui.ghost} ${ui.sm}`} onClick={() => setIsTagManagerOpen(true)}>
          Manage tags
        </button>
      </div>
      <div className={styles.scroll}>
        {gridNotes.length === 0 ? (
          <div className={ui.empty}>
            {query.trim() ? (
              <>
                <strong>No notes match “{query.trim()}”</strong>
                Try a shorter word.
              </>
            ) : notes.length === 0 ? (
              <>
                <strong>Nothing here yet</strong>
                Use New note to write your first one.
              </>
            ) : (
              <>
                <strong>Nothing to show</strong>
                {showCompleted ? 'Try another filter.' : 'Completed notes are hidden. Use Show done to see them.'}
              </>
            )}
          </div>
        ) : (
          <div className={styles.cards}>
            {gridNotes.map((note) => (
              <NoteCard
                key={note.id}
                note={note}
                onOpen={openNote}
                onDelete={handleDeleteNote}
                onTogglePin={handleTogglePin}
                onUpdateSchedule={handleUpdateSchedule}
                onEditSchedule={openScheduleEditor}
                cryptoKey={cryptoKey}
                parentNote={note.parent_note_id ? notesById.get(note.parent_note_id) : undefined}
              />
            ))}
          </div>
        )}
      </div>
    </>
  );

  return (
    <div className={styles.app}>
      <header className={`${styles.hdr} ${pageOpen ? styles.pageOpen : ''}`}>
        <div className={`${styles.brand} ${syncStatus.signInRequired || !online || syncStatus.pending > 0 ? styles.brandBusy : ''}`}>
          <button
            type="button"
            className={styles.brandBtn}
            onClick={(event) => {
              const target = event.currentTarget;
              setAppMenuAnchor((prev) => (prev ? null : target));
            }}
            aria-label="Switch app"
            aria-haspopup="menu"
            aria-expanded={appMenuAnchor !== null}
          >
            <span className={styles.brandMark}>{APPS.find((other) => other.value === app)?.mark}</span>
            <span className={styles.brandName}>{APPS.find((other) => other.value === app)?.label}</span>
            <ChevronDown size={14} className={styles.caret} />
          </button>
          <Menu anchor={appMenuAnchor} open={appMenuAnchor !== null} onClose={closeAppMenu} label="Switch app" minWidth={200}>
            {APPS.map((other) => (
              <MenuItem
                key={other.value}
                icon={other.icon}
                selected={app === other.value}
                onSelect={() => {
                  closeAppMenu();
                  if (other.value !== 'pages') pagesActionsRef.current?.closePage();
                  setApp(other.value);
                }}
              >
                {other.label}
              </MenuItem>
            ))}
          </Menu>
          {syncStatus.signInRequired ? (
            <button
              type="button"
              className={`${styles.syncPill} ${styles.syncPillAction}`}
              onClick={onSignInAgain}
              title="Your session expired. Sign in again to sync the changes saved on this device."
            >
              <CloudOff size={13} />
              Sign in<span className={styles.pillText}> to sync</span>
            </button>
          ) : !online ? (
            <span
              className={styles.syncPill}
              role="status"
              title="Vault can't be reached. Changes are saved on this device and sync when it's back."
            >
              <WifiOff size={13} />
              {/* Phones show just the icon and count, so the view switcher keeps its room. */}
              <span className={styles.pillText}>Offline</span>
              {syncStatus.pending > 0 && (
                <>
                  <span className={styles.pillText}> · </span>
                  {syncStatus.pending}
                  <span className={styles.pillText}> to sync</span>
                </>
              )}
            </span>
          ) : syncStatus.pending > 0 ? (
            <span className={styles.syncPill} role="status" title="Sending changes made on this device.">
              <RefreshCw size={13} className={styles.spin} />
              <span className={styles.pillText}>Syncing </span>
              {syncStatus.pending}
            </span>
          ) : null}
        </div>

        {app === 'hisab' ? (
          <SegmentedControl<HisabTab>
            ariaLabel="Hisab"
            className={styles.viewSeg}
            value={hisabTab}
            onChange={setHisabTab}
            options={HISAB_TABS.map((tab) => ({ ...tab, title: tab.label, labelClassName: styles.tabLabel }))}
          />
        ) : app === 'pages' ? null : (
          <SegmentedControl<ViewMode>
            ariaLabel="Views"
            className={styles.viewSeg}
            value={activeView}
            onChange={setActiveView}
            options={[
              { value: 'grid', label: 'Grid', icon: <LayoutGrid size={16} />, title: 'Grid', labelClassName: styles.segLabel },
              { value: 'canvas', label: 'Canvas', icon: <Network size={16} />, title: 'Canvas', labelClassName: styles.segLabel },
              { value: 'schedule', label: 'Schedule', icon: <CalendarDays size={16} />, title: 'Schedule', labelClassName: styles.segLabel },
            ]}
          />
        )}

        <div className={styles.hdrActions}>
          {app === 'hisab' ? (
            <>
              {dueCount > 0 && (
                <button
                  type="button"
                  className={styles.duePill}
                  onClick={() => setHisabTab('overview')}
                  title="Recurring payments and card bills to confirm"
                >
                  {dueCount} due
                </button>
              )}
              <button
                type="button"
                className={`${ui.btn} ${ui.primary} ${styles.hdrBtn} ${styles.hdrNew}`}
                onClick={() => hisabActionsRef.current?.openQuickAdd()}
                title="Add an expense, income or transfer"
              >
                <Plus size={16} />
                <span className={styles.btnLabel}>Add</span>
              </button>
            </>
          ) : app === 'pages' ? (
            <>
              <button
                type="button"
                className={styles.pageSearch}
                onClick={() => pagesActionsRef.current?.openSearch()}
                aria-label="Search all pages"
              >
                <Search size={16} />
                <span>Search all pages</span>
                <kbd>{SEARCH_KEYS}</kbd>
              </button>
              <button
                type="button"
                className={`${ui.btn} ${ui.primary} ${styles.hdrBtn} ${styles.hdrNew}`}
                onClick={(event) => pagesActionsRef.current?.openNewMenu(event.currentTarget)}
                title="New page"
                aria-haspopup="menu"
              >
                <Plus size={16} />
                <span className={styles.btnLabel}>New page</span>
              </button>
            </>
          ) : (
            <>
          <SearchBox
            notes={notes}
            query={query}
            onQueryChange={setQuery}
            onOpen={(note) => {
              setQuery('');
              openNote(note);
            }}
          />
          <span className={styles.hdrSep} aria-hidden="true" />
          <button
            type="button"
            className={`${ui.btn} ${ui.ghost} ${showCompleted ? ui.on : ''} ${styles.hdrBtn}`}
            onClick={() => setShowCompleted(!showCompleted)}
            title={showCompleted ? 'Hide completed notes' : 'Show completed notes'}
            aria-pressed={showCompleted}
          >
            {showCompleted ? <EyeOff size={16} /> : <Eye size={16} />}
            <span className={styles.btnLabel}>{showCompleted ? 'Hide done' : 'Show done'}</span>
          </button>
          <button
            type="button"
            className={`${ui.btn} ${ui.primary} ${styles.hdrBtn} ${styles.hdrNew}`}
            onClick={handleNewNote}
            title="New note"
          >
            <Plus size={16} />
            <span className={styles.btnLabel}>New note</span>
          </button>
            </>
          )}
          <button
            type="button"
            className={styles.avatar}
            onClick={(event) => {
              const target = event.currentTarget;
              setUserMenuAnchor((prev) => (prev ? null : target));
            }}
            aria-label="Account menu"
            aria-haspopup="menu"
            aria-expanded={userMenuAnchor !== null}
          >
            <User size={17} />
          </button>
          <Menu anchor={userMenuAnchor} open={userMenuAnchor !== null} onClose={closeUserMenu} align="end" label="Account" minWidth={220}>
            <div className={ui.menuHead}>
              <User size={15} />
              <span className="tnum">{currentUser.mobile_number}</span>
            </div>
            <MenuSeparator />
            <div className={ui.menuLabel}>Theme</div>
            {THEME_OPTIONS.map((option) => (
              <MenuItem
                key={option.value}
                icon={option.icon}
                selected={themePref === option.value}
                onSelect={() => setThemePref(option.value)}
              >
                {option.label}
              </MenuItem>
            ))}
            <MenuSeparator />
            <MenuItem
              icon={<MessageSquare size={15} />}
              disabled={!online}
              onSelect={() => {
                closeUserMenu();
                setIsFeedbackModalOpen(true);
              }}
            >
              Feedback
            </MenuItem>
            <MenuItem
              icon={<LogOut size={15} />}
              onSelect={() => {
                closeUserMenu();
                handleLogout();
              }}
            >
              Log out
            </MenuItem>
            <MenuItem
              danger
              disabled={!online}
              icon={<UserX size={15} />}
              onSelect={() => {
                closeUserMenu();
                handleDeleteAccount();
              }}
            >
              Delete account
            </MenuItem>
          </Menu>
        </div>
      </header>

      <main className={styles.view}>
        {wrongSecret ? (
          <div className={styles.wrongSecretBanner}>
            <span>Wrong vault secret. Log out and try again.</span>
            <button type="button" className={`${ui.btn} ${ui.danger} ${ui.sm}`} onClick={handleLogout}>
              Log out
            </button>
          </div>
        ) : app === 'hisab' ? (
          <Suspense fallback={null}>
            <HisabApp userId={currentUser.id} tab={hisabTab} onTabChange={setHisabTab} actionsRef={hisabActionsRef} />
          </Suspense>
        ) : app === 'pages' ? (
          <Suspense fallback={null}>
            <PagesApp
              userId={currentUser.id}
              actionsRef={pagesActionsRef}
              onPageOpen={setPageOpen}
              onManageTags={openTagManager}
            />
          </Suspense>
        ) : activeView === 'grid' ? (
          renderGrid()
        ) : activeView === 'canvas' ? (
          <CanvasView
            actionsRef={canvasActionsRef}
            currentUserId={currentUser.id}
            onOpenNote={openNote}
            onRecurrenceClick={openScheduleEditor}
            notes={showCompleted ? notes : notes.filter((n) => n.status !== 'done')}
            cryptoKey={cryptoKey}
          />
        ) : (
          <TimelineView
            actionsRef={timelineActionsRef}
            onOpenNote={openNote}
            notes={notes}
            cryptoKey={cryptoKey}
            showCompleted={showCompleted}
            onCreateChild={openCreateChildModal}
            onSetParent={handleSetParent}
          />
        )}
      </main>

      {/* Phones: New note moves out of the crowded header to the thumb-reachable corner. */}
      {!wrongSecret && (
        <button
          type="button"
          className={`${styles.fab} ${pageOpen ? styles.pageOpen : ''}`}
          onClick={(event) => {
            if (app === 'hisab') hisabActionsRef.current?.openQuickAdd();
            else if (app === 'pages') pagesActionsRef.current?.openNewMenu(event.currentTarget);
            else handleNewNote();
          }}
          aria-label={newLabel}
          title={newLabel}
        >
          <Plus size={24} />
        </button>
      )}

      <NoteModal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        onSave={editingNote ? handleUpdateNote : handleCreateNote}
        initialData={editingNote}
        cryptoKey={cryptoKey}
        allNotes={notes}
        defaultParentId={childParentId}
        defaultCanvasOnly={childParentId !== null}
        defaultScheduledDate={newNoteDate}
        initialPopover={modalPopover}
      />

      {enlargedImageUrl && (
        <div className={styles.lightboxOverlay} onClick={() => setEnlargedImageUrl(null)} title="Click anywhere to close">
          <div className={styles.lightboxContent}>
            <img src={enlargedImageUrl} alt="Enlarged" />
          </div>
        </div>
      )}

      <ConfirmModal
        isOpen={confirmModalConfig.isOpen}
        title={confirmModalConfig.title}
        message={confirmModalConfig.message}
        onConfirm={confirmModalConfig.onConfirm}
        onCancel={() => setConfirmModalConfig((prev) => ({ ...prev, isOpen: false }))}
        confirmText={confirmModalConfig.confirmText || 'Delete'}
        isDestructive={confirmModalConfig.isDestructive ?? true}
      />

      <FeedbackModal isOpen={isFeedbackModalOpen} onClose={() => setIsFeedbackModalOpen(false)} />

      {isTagManagerOpen && <TagManager onClose={closeTagManager} />}

      <SyncNotice />
    </div>
  );
}

export default App;
