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
}

const V1_STORES = ['notes', 'canvases', 'canvasNodes', 'occurrences'] as const;
const DATA_STORES = [...V1_STORES, 'tags'] as const;
const CACHED_USER_KEY = 'vault_cached_user';
const HISAB_CURSOR_KEY = 'hisab_cursor';

const dbName = (userId: string) => `vault-${userId}`;
const openConnections = new Map<string, Promise<IDBPDatabase<VaultDB>>>();

function openLocalDb(userId: string): Promise<IDBPDatabase<VaultDB>> {
  let connection = openConnections.get(userId);
  if (!connection) {
    connection = openDB<VaultDB>(dbName(userId), 5, {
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

export async function deleteOutboxOps(userId: string, seqs: number[]): Promise<void> {
  if (seqs.length === 0) return;
  const db = await openLocalDb(userId);
  const tx = db.transaction('outbox', 'readwrite');
  seqs.forEach((seq) => void tx.store.delete(seq));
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
