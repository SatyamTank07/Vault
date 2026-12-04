import { useSyncExternalStore } from 'react';
import { isOnline } from '../connectivity';
import { decryptText, encryptText, getActiveVaultKey } from '../crypto';
import { deleteHisabConflict, getHisabCursor, loadHisabConflicts, loadHisabRows, type HisabRow } from '../localDb';
import { enqueue, getHisabOps, hasPulledHisab, onHisabChange, whenReplicaLoaded, type HisabChange } from '../replica';
import { todayStr } from './dates';
import { describeRecord } from './labels';
import { autoPostCandidates, buildOccurrence } from './recurring';
import { seedCategories } from './seed';
import { validateEntry, validateTrade } from './validate';
import { KINDS, emptyBook, mapOf, parseRecord, type AnyRecord, type Book, type Kind, type RecordByKind } from './types';

/**
 * Hisab's records, decrypted, in memory only (never stored as plain text). The view is the
 * last pulled rows (IndexedDB hisabRecords) with this device's unsynced changes on top, the same
 * layering lib/replica.ts uses for notes. Writes go through the shared outbox as hisab_put and
 * hisab_delete ops.
 */

export interface ConflictView {
  opId: string;
  kind: Kind;
  /** This device deleted the record. */
  deleted: boolean;
  label: string;
}

export interface HisabState {
  status: 'closed' | 'loading' | 'ready';
  book: Book;
  /** Records that couldn't be decrypted or aren't a valid shape. */
  unreadable: number;
  conflicts: ConflictView[];
}

interface Known {
  row: HisabRow;
  record: AnyRecord | null;
  readable: boolean;
}

const CLOSED: HisabState = { status: 'closed', book: emptyBook(), unreadable: 0, conflicts: [] };

let userId: string | null = null;
let state: HisabState = CLOSED;
const listeners = new Set<() => void>();
/** Pulled rows by id, decrypted; reused while the row's seq is unchanged. */
let known = new Map<string, Known>();
/** Plain record per ciphertext of a queued op, so ops aren't decrypted on every refresh. */
let plainByCipher = new Map<string, AnyRecord | null>();
let conflicts: ConflictView[] = [];
let unsubscribe: (() => void) | null = null;
let queue: Promise<void> = Promise.resolve();
/** Bumped on close, so work queued for an earlier session is dropped. */
let generation = 0;

function setState(next: HisabState) {
  state = next;
  listeners.forEach((listener) => listener());
}

async function decryptRecord(kind: string, id: string, data: string, key: CryptoKey): Promise<AnyRecord | null> {
  if (!(KINDS as readonly string[]).includes(kind)) return null;
  try {
    return parseRecord(kind as Kind, id, JSON.parse(await decryptText(data, key)));
  } catch {
    return null;
  }
}

async function loadRows(uid: string, key: CryptoKey): Promise<Map<string, Known>> {
  const rows = await loadHisabRows(uid);
  const next = new Map<string, Known>();
  await Promise.all(
    rows.map(async (row) => {
      const previous = known.get(row.id);
      if (previous && previous.row.seq === row.seq) {
        next.set(row.id, previous);
        return;
      }
      const record = row.deleted ? null : await decryptRecord(row.kind, row.id, row.data, key);
      next.set(row.id, { row, record, readable: row.deleted || record !== null });
    }),
  );
  return next;
}

async function loadConflicts(uid: string, key: CryptoKey): Promise<ConflictView[]> {
  const saved = await loadHisabConflicts(uid);
  return Promise.all(
    saved.map(async (conflict) => {
      const p = conflict.op.payload;
      const kind = (KINDS as readonly string[]).includes(conflict.server.kind) ? (conflict.server.kind as Kind) : 'entry';
      const mine = conflict.op.type === 'hisab_put' ? await decryptRecord(p.kind, p.id, p.data, key) : null;
      const theirs = conflict.server.deleted
        ? null
        : await decryptRecord(conflict.server.kind, conflict.server.id, conflict.server.data, key);
      return { opId: conflict.op_id, kind, deleted: conflict.op.type === 'hisab_delete', label: describeRecord(kind, mine ?? theirs) };
    }),
  );
}

type HisabOps = ReturnType<typeof getHisabOps>;

async function buildBook(
  key: CryptoKey,
  rows: Map<string, Known>,
  ops: HisabOps,
): Promise<{ book: Book; unreadable: number; ciphers: Map<string, AnyRecord | null> }> {
  const book = emptyBook();
  let unreadable = 0;
  const drop = (id: string) => KINDS.forEach((kind) => mapOf(book, kind).delete(id));

  for (const { row, record, readable } of rows.values()) {
    if (!readable) unreadable++;
    if (row.deleted) book.deleted.add(row.id);
    else if (record) mapOf(book, row.kind as Kind).set(row.id, record);
  }

  const ciphers = new Map<string, AnyRecord | null>();
  for (const op of ops) {
    const p = op.payload;
    if (op.type === 'hisab_delete') {
      drop(p.id);
      book.deleted.add(p.id);
      continue;
    }
    let record = plainByCipher.get(p.data);
    if (record === undefined) record = await decryptRecord(p.kind, p.id, p.data, key);
    ciphers.set(p.data, record);
    if (!record) continue;
    drop(p.id);
    book.deleted.delete(p.id);
    mapOf(book, p.kind as Kind).set(p.id, record);
  }
  return { book, unreadable, ciphers };
}

/** Rebuild the view after `change`; refreshes run one at a time, in order. */
function refresh(change: HisabChange | 'open'): Promise<void> {
  const session = generation;
  queue = queue
    .then(async () => {
      const uid = userId;
      const key = getActiveVaultKey();
      if (session !== generation || !uid || !key) return;
      if (change === 'open') await whenReplicaLoaded();
      // Take the queued ops before reading the rows: the replica stores pulled rows before it forgets
      // the ops they confirm, so the two always cover each other.
      const ops = getHisabOps();
      const rows = change === 'open' || change === 'records' ? await loadRows(uid, key) : known;
      const nextConflicts = change === 'open' || change === 'conflicts' ? await loadConflicts(uid, key) : conflicts;
      const { book, unreadable, ciphers } = await buildBook(key, rows, ops);
      if (session !== generation) return;
      known = rows;
      conflicts = nextConflicts;
      plainByCipher = ciphers;
      setState({ status: 'ready', book, unreadable, conflicts });
      if (change === 'open' || change === 'records') await afterLoad(uid, session);
    })
    .catch((error) => console.error('Hisab failed to refresh:', error));
  return queue;
}

/** Create the default categories on first use, then post due occurrences of auto-post rules. */
async function afterLoad(uid: string, session: number) {
  const now = new Date().toISOString();
  const book = state.book;
  const hasCategories =
    [...known.values()].some((k) => k.row.kind === 'category') ||
    getHisabOps().some((op) => op.payload.kind === 'category');
  // A device that has never pulled waits for the first pull, unless it's offline.
  const pulledOnce = (await getHisabCursor(uid)) !== null;
  if (session !== generation) return;
  if (!hasCategories && (pulledOnce || !isOnline())) {
    for (const category of seedCategories(uid, now)) {
      if (session !== generation) return;
      await put('category', category, { deterministic: true });
    }
  }
  // Online, wait for this session's first pull: another device may already have posted these.
  if (isOnline() && !hasPulledHisab()) return;
  for (const due of autoPostCandidates(book, uid, todayStr())) {
    if (session !== generation) return;
    const occurrence = buildOccurrence(book, due.rule, due.date, due.id, now);
    if (!occurrence) continue;
    // A record that wouldn't pass the form stays in Due for the user to fix.
    const problem =
      occurrence.kind === 'entry'
        ? validateEntry(book, occurrence.record, true)
        : validateTrade(book, occurrence.record);
    if (problem) continue;
    await put(occurrence.kind, occurrence.record, { deterministic: true });
  }
}

/** Start Hisab for a user: decrypt what this device has and keep it up to date. */
export function openHisab(uid: string): Promise<void> {
  if (userId === uid && state.status !== 'closed') return queue;
  closeHisab();
  userId = uid;
  setState({ ...CLOSED, status: 'loading' });
  unsubscribe = onHisabChange((change) => {
    if (change === 'closed') closeHisab();
    else void refresh(change);
  });
  return refresh('open');
}

/** Forget the decrypted records (logout, lock, or another user). */
export function closeHisab() {
  generation++;
  unsubscribe?.();
  unsubscribe = null;
  userId = null;
  known = new Map();
  plainByCipher = new Map();
  conflicts = [];
  if (state.status !== 'closed') setState(CLOSED);
}

/** Re-run the day's checks (auto-post, Due) — e.g. after midnight, when nothing else changed. */
export function refreshHisab(): void {
  if (userId) void refresh('records');
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useHisab(): HisabState {
  return useSyncExternalStore(subscribe, () => state);
}

export function getBook(): Book {
  return state.book;
}

export interface PutOptions {
  /** The id is derived (seed category, recurring occurrence): if another device made it first, keep theirs. */
  deterministic?: boolean;
}

/** Save a new or changed record. The caller validates it first (lib/hisab/validate.ts). */
export async function put<K extends Kind>(kind: K, record: RecordByKind[K], options: PutOptions = {}): Promise<void> {
  const session = generation;
  const key = getActiveVaultKey();
  if (!key || !userId) throw new Error('Vault is locked.');
  const data = await encryptText(JSON.stringify(record), key);
  if (session !== generation) throw new Error('Hisab was closed.');
  plainByCipher.set(data, record);
  await enqueue('hisab_put', {
    id: record.id,
    kind,
    data,
    base_version: known.get(record.id)?.row.version ?? null,
    ...(options.deterministic ? { deterministic: true } : {}),
  });
}

export async function remove(id: string): Promise<void> {
  if (!userId) throw new Error('Vault is locked.');
  await enqueue('hisab_delete', { id, base_version: known.get(id)?.row.version ?? null });
}

/** Settle a conflict: send this device's version again ("mine"), or drop it ("theirs"). */
export async function resolveConflict(opId: string, choice: 'mine' | 'theirs'): Promise<void> {
  const uid = userId;
  if (!uid) return;
  const conflict = (await loadHisabConflicts(uid)).find((c) => c.op_id === opId);
  if (!conflict) return;
  if (choice === 'mine') {
    await enqueue(conflict.op.type, { ...conflict.op.payload, base_version: conflict.server.version });
  }
  await deleteHisabConflict(uid, opId);
  await refresh('conflicts');
}
