import { deleteDB, openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { CurrentUser } from './api';
import type { QueuedOp } from './ops';

/**
 * The on-device copy of a user's vault, as the server stores it: note titles and content stay
 * ciphertext, so nothing here is readable without the vault secret.
 */

export interface LocalNote {
  id: string;
  title: string;
  content: string | null;
  created_at: string | null;
  updated_at: string | null;
  scheduled_date: string | null;
  scheduled_time: string | null;
  status: string | null;
  canvas_name: string | null;
  recurrence_rule: string | null;
  recurrence_interval: number | null;
  recurrence_end_date: string | null;
  end_date: string | null;
  parent_note_id: string | null;
  canvas_only: boolean;
  content_version: number;
  /** Missing on rows saved before tags existed. */
  tag_ids?: string[];
  pinned?: boolean;
}

export interface LocalTag {
  id: string;
  /** Ciphertext, like note titles. */
  name: string;
  color: string;
}

export interface LocalCanvas {
  id: string;
  name: string;
  created_at: string | null;
  updated_at: string | null;
}

export interface LocalCanvasNode {
  id: string;
  canvas_id: string;
  note_id: string;
  position_x: number;
  position_y: number;
  mirrored: boolean;
}

export interface LocalOccurrence {
  id: string;
  note_id: string;
  occurrence_date: string;
  status: string;
  skipped: boolean;
}

export interface Snapshot {
  server_time: string;
  notes: LocalNote[];
  canvases: LocalCanvas[];
  canvas_nodes: LocalCanvasNode[];
  occurrences: LocalOccurrence[];
  /** Missing from a server that predates tags. */
  tags?: LocalTag[];
  /** URLs of the user's uploaded images (see LocalImage). */
  uploads?: string[];
}

/** An uploaded image's encrypted bytes, keyed by its URL path (/api/uploads/<note id>/<file>). */
export interface LocalImage {
  path: string;
  data: ArrayBuffer;
  /** Added on this device and not uploaded yet. */
  pending: boolean;
}

/** One hisab_records row as the server sends it (GET /api/hisab/changes); `data` stays encrypted. */
export interface HisabRow {
  id: string;
  kind: string;
  data: string;
  version: number;
  deleted: boolean;
  seq: number;
}

/** A Hisab change the server refused because another device changed the record first. */
export interface HisabConflict {
  op_id: string;
  op: QueuedOp;
  /** The record as the server had it. */
  server: HisabRow;
  at: string;
}

/** A page or folder of the Notes section as GET /api/pages/changes sends it; `meta` stays encrypted. */
export interface PageRow {
  id: string;
  meta: string;
  meta_version: number;
  /** 0 until the page's content is first saved. */
  body_version: number;
  edited_at: string | null;
  deleted: boolean;
  seq: number;
}

/** What this device knows about a page's content, without the content itself. */
export interface PageBodyInfo {
  id: string;
  /** The server version `body` is, or for unsynced changes the version they started from. */
  body_version: number;
  /**
   * 1: changed here and not confirmed by the server yet. 2: the server refused it, so it only
   * exists here until the next save. (A number, so it can be indexed.)
   */
  pending: 0 | 1 | 2;
  /** New for every change of content, whether saved here or downloaded. */
  rev: string;
}

export interface LocalPageBody extends PageBodyInfo {
  /** Compressed ciphertext ('v1z:...'). */
  body: string;
}

interface VaultDB extends DBSchema {
  meta: { key: string; value: unknown };
  notes: { key: string; value: LocalNote };
  canvases: { key: string; value: LocalCanvas };
  canvasNodes: { key: string; value: LocalCanvasNode };
  occurrences: { key: string; value: LocalOccurrence };
  tags: { key: string; value: LocalTag };
  outbox: { key: number; value: QueuedOp };
  images: { key: string; value: LocalImage };
  hisabRecords: { key: string; value: HisabRow };
  hisabConflicts: { key: string; value: HisabConflict };
  pages: { key: string; value: PageRow };
  pageBodies: { key: string; value: LocalPageBody; indexes: { info: [string, number, number, string] } };
}

const V1_STORES = ['notes', 'canvases', 'canvasNodes', 'occurrences'] as const;
const DATA_STORES = [...V1_STORES, 'tags'] as const;
const CACHED_USER_KEY = 'vault_cached_user';
const HISAB_CURSOR_KEY = 'hisab_cursor';
const PAGES_CURSOR_KEY = 'pages_cursor';
const PAGES_RECENT_KEY = 'pages_recent';

const dbName = (userId: string) => `vault-${userId}`;
const openConnections = new Map<string, Promise<IDBPDatabase<VaultDB>>>();

function openLocalDb(userId: string): Promise<IDBPDatabase<VaultDB>> {
  let connection = openConnections.get(userId);
  if (!connection) {
    connection = openDB<VaultDB>(dbName(userId), 6, {
      upgrade(db, oldVersion) {
        if (oldVersion < 1) {
          db.createObjectStore('meta');
          for (const store of V1_STORES) {
            db.createObjectStore(store, { keyPath: 'id' });
          }
        }
        if (oldVersion < 2) {
          db.createObjectStore('outbox', { keyPath: 'seq', autoIncrement: true });
        }
        if (oldVersion < 3) {
          db.createObjectStore('images', { keyPath: 'path' });
        }
        if (oldVersion < 4) {
          db.createObjectStore('hisabRecords', { keyPath: 'id' });
          db.createObjectStore('hisabConflicts', { keyPath: 'op_id' });
        }
        if (oldVersion < 5) {
          db.createObjectStore('tags', { keyPath: 'id' });
        }
        if (oldVersion < 6) {
          db.createObjectStore('pages', { keyPath: 'id' });
          const bodies = db.createObjectStore('pageBodies', { keyPath: 'id' });
          // Lets listPageBodies read everything but the bodies themselves.
          bodies.createIndex('info', ['id', 'body_version', 'pending', 'rev']);
        }
      },
      blocked() {
        console.warn('Another Vault tab is still on an older version; close it to finish updating.');
      },
      blocking() {
        // A newer version of Vault opened in another tab: step aside so it can upgrade.
        openConnections.delete(userId);
        void connection?.then((db) => db.close());
      },
    });
    openConnections.set(userId, connection);
  }
  return connection;
}

/** Replace the whole local copy with a snapshot from the server, in one transaction. */
export async function saveSnapshot(userId: string, snapshot: Snapshot): Promise<void> {
  const db = await openLocalDb(userId);
  const tx = db.transaction(['meta', ...DATA_STORES], 'readwrite');
  const notes = tx.objectStore('notes');
  const canvases = tx.objectStore('canvases');
  const canvasNodes = tx.objectStore('canvasNodes');
  const occurrences = tx.objectStore('occurrences');
  const tags = tx.objectStore('tags');
  // Queue every request synchronously so the transaction stays open; tx.done reports any failure.
  void Promise.all(DATA_STORES.map((store) => tx.objectStore(store).clear()));
  snapshot.notes.forEach((row) => void notes.put(row));
  snapshot.canvases.forEach((row) => void canvases.put(row));
  snapshot.canvas_nodes.forEach((row) => void canvasNodes.put(row));
  snapshot.occurrences.forEach((row) => void occurrences.put(row));
  snapshot.tags?.forEach((row) => void tags.put(row));
  void tx.objectStore('meta').put(snapshot.server_time, 'server_time');
  await tx.done;
}

/** The local copy, or null if this device has never synced for this user. */
export async function loadSnapshot(userId: string): Promise<Snapshot | null> {
  const db = await openLocalDb(userId);
  const serverTime = (await db.get('meta', 'server_time')) as string | undefined;
  if (!serverTime) return null;
  const [notes, canvases, canvasNodes, occurrences, tags] = await Promise.all([
    db.getAll('notes'),
    db.getAll('canvases'),
    db.getAll('canvasNodes'),
    db.getAll('occurrences'),
    db.getAll('tags'),
  ]);
  return { server_time: serverTime, notes, canvases, canvas_nodes: canvasNodes, occurrences, tags };
}

/** Changes made on this device that the server hasn't confirmed yet, oldest first. */
export async function loadOutbox(userId: string): Promise<QueuedOp[]> {
  const db = await openLocalDb(userId);
  return db.getAll('outbox');
}

/** Add a change to the outbox, or replace an existing one (same `seq`). Returns its `seq`. */
export async function putOutboxOp(userId: string, op: QueuedOp): Promise<number> {
  const db = await openLocalDb(userId);
  return db.put('outbox', op);
}

/** Remove settled ops. One replaced by a newer change since (same `seq`, new op_id) stays queued. */
export async function deleteOutboxOps(userId: string, ops: QueuedOp[]): Promise<void> {
  const stored = ops.filter((op) => op.seq !== undefined);
  if (stored.length === 0) return;
  const db = await openLocalDb(userId);
  const tx = db.transaction('outbox', 'readwrite');
  await Promise.all(
    stored.map(async (op) => {
      if ((await tx.store.get(op.seq!))?.op_id === op.op_id) await tx.store.delete(op.seq!);
    }),
  );
  await tx.done;
}

export async function getLocalImage(userId: string, path: string): Promise<LocalImage | undefined> {
  const db = await openLocalDb(userId);
  return db.get('images', path);
}

export async function putLocalImage(userId: string, image: LocalImage): Promise<void> {
  const db = await openLocalDb(userId);
  await db.put('images', image);
}

export async function deleteLocalImages(userId: string, paths: string[]): Promise<void> {
  if (paths.length === 0) return;
  const db = await openLocalDb(userId);
  const tx = db.transaction('images', 'readwrite');
  paths.forEach((path) => void tx.store.delete(path));
  await tx.done;
}

/** Path → pending flag for every stored image, without loading the bytes. */
export async function listLocalImages(userId: string): Promise<Map<string, boolean>> {
  const db = await openLocalDb(userId);
  const result = new Map<string, boolean>();
  let cursor = await db.transaction('images').store.openCursor();
  while (cursor) {
    result.set(cursor.key, cursor.value.pending);
    cursor = await cursor.continue();
  }
  return result;
}

/** Every Hisab row this device has pulled, tombstones included. */
export async function loadHisabRows(userId: string): Promise<HisabRow[]> {
  const db = await openLocalDb(userId);
  return db.getAll('hisabRecords');
}

/** The seq to pull Hisab changes after, or null if this device has never pulled them. */
export async function getHisabCursor(userId: string): Promise<number | null> {
  const db = await openLocalDb(userId);
  const cursor = await db.get('meta', HISAB_CURSOR_KEY);
  return typeof cursor === 'number' ? cursor : null;
}

/** Store a page of pulled Hisab rows and the cursor after them, in one transaction. */
export async function saveHisabRows(userId: string, rows: HisabRow[], cursor: number): Promise<void> {
  const db = await openLocalDb(userId);
  const tx = db.transaction(['meta', 'hisabRecords'], 'readwrite');
  rows.forEach((row) => void tx.objectStore('hisabRecords').put(row));
  void tx.objectStore('meta').put(cursor, HISAB_CURSOR_KEY);
  await tx.done;
}

export async function loadHisabConflicts(userId: string): Promise<HisabConflict[]> {
  const db = await openLocalDb(userId);
  return db.getAll('hisabConflicts');
}

export async function putHisabConflict(userId: string, conflict: HisabConflict): Promise<void> {
  const db = await openLocalDb(userId);
  await db.put('hisabConflicts', conflict);
}

export async function deleteHisabConflict(userId: string, opId: string): Promise<void> {
  const db = await openLocalDb(userId);
  await db.delete('hisabConflicts', opId);
}

/** Every page and folder this device has pulled, tombstones included. */
export async function loadPageRows(userId: string): Promise<PageRow[]> {
  const db = await openLocalDb(userId);
  return db.getAll('pages');
}

/** The seq to pull page changes after, or null if this device has never pulled them. */
export async function getPagesCursor(userId: string): Promise<number | null> {
  const db = await openLocalDb(userId);
  const cursor = await db.get('meta', PAGES_CURSOR_KEY);
  return typeof cursor === 'number' ? cursor : null;
}

/**
 * Store page rows from the server, skipping any older than what's here. Content of deleted pages
 * goes too, unless it has changes the server hasn't seen. Pass the cursor after a pull.
 */
export async function savePageRows(userId: string, rows: PageRow[], cursor?: number): Promise<void> {
  const db = await openLocalDb(userId);
  const tx = db.transaction(['meta', 'pages', 'pageBodies'], 'readwrite');
  const pages = tx.objectStore('pages');
  const bodies = tx.objectStore('pageBodies');
  for (const row of rows) {
    const known = await pages.get(row.id);
    if (known && known.seq > row.seq) continue;
    await pages.put(row);
    if (row.deleted && (await bodies.get(row.id))?.pending === 0) await bodies.delete(row.id);
  }
  if (cursor !== undefined) await tx.objectStore('meta').put(cursor, PAGES_CURSOR_KEY);
  await tx.done;
}

/** Ids of the pages last opened on this device, newest first. */
export async function getRecentPages(userId: string): Promise<string[]> {
  const db = await openLocalDb(userId);
  const ids = await db.get('meta', PAGES_RECENT_KEY);
  return Array.isArray(ids) ? (ids as string[]) : [];
}

export async function putRecentPages(userId: string, ids: string[]): Promise<void> {
  const db = await openLocalDb(userId);
  await db.put('meta', ids, PAGES_RECENT_KEY);
}

export async function getPageBody(userId: string, id: string): Promise<LocalPageBody | undefined> {
  const db = await openLocalDb(userId);
  return db.get('pageBodies', id);
}

/** Every stored body's version and state, without loading the bodies. */
export async function listPageBodies(userId: string): Promise<Map<string, PageBodyInfo>> {
  const db = await openLocalDb(userId);
  const result = new Map<string, PageBodyInfo>();
  let cursor = await db.transaction('pageBodies').store.index('info').openKeyCursor();
  while (cursor) {
    const [id, body_version, pending, rev] = cursor.key;
    result.set(id, { id, body_version, pending: pending as PageBodyInfo['pending'], rev });
    cursor = await cursor.continue();
  }
  return result;
}

/** Keep a downloaded body, unless this device has unsynced changes or something newer. */
export async function saveDownloadedBody(userId: string, id: string, body: string, version: number): Promise<boolean> {
  const db = await openLocalDb(userId);
  const tx = db.transaction('pageBodies', 'readwrite');
  const known = await tx.store.get(id);
  const wanted = !known || (known.pending === 0 && known.body_version < version);
  if (wanted) await tx.store.put({ id, body, body_version: version, pending: 0, rev: crypto.randomUUID() });
  await tx.done;
  return wanted;
}

/** The content an edit started from. */
export interface HeldBody {
  rev: string | null;
  version: number;
}

/**
 * Save changed content and queue its op in one transaction. The base version is the one the editor
 * started from, not the newest known: anything newer must come back as a conflict.
 * Fills in the op's `seq` and `base_version`.
 */
export async function savePageBodyAndOp(
  userId: string,
  body: Pick<LocalPageBody, 'id' | 'body' | 'rev'>,
  held: HeldBody,
  op: QueuedOp,
): Promise<QueuedOp> {
  const db = await openLocalDb(userId);
  const tx = db.transaction(['pageBodies', 'outbox'], 'readwrite');
  const bodies = tx.objectStore('pageBodies');
  const known = await bodies.get(body.id);
  // Same content as the editor's: its version may have moved on since, when our own save was confirmed.
  const base = known && known.rev === held.rev ? known.body_version : held.version;
  await bodies.put({ ...body, body_version: base, pending: 1 });
  const saved: QueuedOp = { ...op, payload: { ...op.payload, base_version: base } };
  if (saved.seq === undefined) delete saved.seq;
  saved.seq = await tx.objectStore('outbox').put(saved);
  await tx.done;
  return saved;
}

/** The server answered for the content `rev`: confirmed (as `version`, if it said) or refused. */
export async function settlePageBody(
  userId: string,
  id: string,
  rev: string | undefined,
  outcome: { version?: number } | 'rejected',
): Promise<void> {
  const db = await openLocalDb(userId);
  const tx = db.transaction('pageBodies', 'readwrite');
  const known = await tx.store.get(id);
  if (known && known.rev === rev) {
    if (outcome === 'rejected') await tx.store.put({ ...known, pending: 2 });
    else await tx.store.put({ ...known, pending: 0, body_version: outcome.version ?? known.body_version });
  }
  await tx.done;
}

/**
 * Settle a content conflict in this device's favour: its newest content is now based on `version`,
 * and is queued again under a new op_id (so the refused op can be dropped).
 */
export async function rebasePageBody(userId: string, op: QueuedOp, version: number): Promise<void> {
  const db = await openLocalDb(userId);
  const tx = db.transaction(['pageBodies', 'outbox'], 'readwrite');
  const bodies = tx.objectStore('pageBodies');
  const outbox = tx.objectStore('outbox');
  const known = await bodies.get(op.payload.id);
  if (known) {
    await bodies.put({ ...known, body_version: version, pending: 1 });
    const queued = (await outbox.getAll()).filter((o) => o.type === 'page_body' && o.payload.id === known.id);
    const current = queued.find((o) => o.local?.rev === known.rev) ?? op;
    await outbox.put({
      ...current,
      op_id: crypto.randomUUID(),
      payload: { ...current.payload, base_version: version },
    });
  }
  await tx.done;
}

/** Drop a page's content and everything still queued for it, images included. */
export async function forgetPage(userId: string, id: string): Promise<void> {
  const db = await openLocalDb(userId);
  const tx = db.transaction(['pageBodies', 'outbox', 'images'], 'readwrite');
  await tx.objectStore('pageBodies').delete(id);
  const outbox = tx.objectStore('outbox');
  for (const op of await outbox.getAll()) {
    if (!isQueuedForPage(op, id)) continue;
    await outbox.delete(op.seq!);
    if (op.type === 'upload') await tx.objectStore('images').delete(`/api/uploads/${id}/${op.payload.filename}`);
  }
  await tx.done;
}

/** A queued change that is pointless once the page is gone (so not its page_delete). */
export function isQueuedForPage(op: QueuedOp, id: string): boolean {
  if (op.type === 'upload') return op.payload.note_id === id;
  return (op.type === 'page_meta' || op.type === 'page_body') && op.payload.id === id;
}

/** Forget everything this device holds for a user (logout, expired session, deleted account). */
export async function clearLocalDb(userId: string): Promise<void> {
  const connection = openConnections.get(userId);
  openConnections.delete(userId);
  if (connection) {
    (await connection).close();
  }
  await deleteDB(dbName(userId));
}

/** The signed-in user's profile, kept so the vault can be unlocked while the server is unreachable. */
export function getCachedUser(): CurrentUser | null {
  try {
    const raw = localStorage.getItem(CACHED_USER_KEY);
    return raw ? (JSON.parse(raw) as CurrentUser) : null;
  } catch {
    return null;
  }
}

export function setCachedUser(user: CurrentUser) {
  localStorage.setItem(CACHED_USER_KEY, JSON.stringify(user));
}

export function clearCachedUser() {
  localStorage.removeItem(CACHED_USER_KEY);
}
