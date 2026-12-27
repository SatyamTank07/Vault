import { useSyncExternalStore } from 'react';
import { apiFetch, isServerUnreachable, referencedUploads } from './api';
import { isOnline, subscribeConnectivity } from './connectivity';
import { decryptNote, encryptNote, getActiveVaultKey } from './crypto';
import {
  clearLocalDb,
  deleteLocalImages,
  deleteOutboxOps,
  forgetPage,
  getHisabCursor,
  getLocalImage,
  getPageBody,
  getPagesCursor,
  isQueuedForPage,
  listLocalImages,
  listPageBodies,
  loadOutbox,
  loadPageRows,
  loadSnapshot,
  putHisabConflict,
  putLocalImage,
  putOutboxOp,
  rebasePageBody,
  saveDownloadedBody,
  saveHisabRows,
  savePageBodyAndOp,
  savePageRows,
  saveSnapshot,
  settlePageBody,
  type HeldBody,
  type HisabRow,
  type LocalNote,
  type LocalPageBody,
  type PageRow,
  type Snapshot,
} from './localDb';
import {
  applyOp,
  cloneSnapshot,
  coalesce,
  emptySnapshot,
  mergeTarget,
  type OpPayload,
  type OpType,
  type PageOpNotes,
  type QueuedOp,
} from './ops';
import { buildConflictedCopy, buildRecreated, mergeMetaOps, type NewPage } from './pages/conflicts';

/**
 * The vault as this device sees it: the last snapshot from the server plus the changes made here
 * that the server hasn't confirmed yet (the outbox). Every view reads from it and every change
 * goes into it, so the app works the same with or without the server; sync() pushes the outbox
 * and pulls a fresh snapshot whenever the server is reachable.
 */

const CLIENT_ID_KEY = 'vault_sync_client_id';
const PUSH_BATCH = 100;
/** nginx refuses requests over 25 MB, and the same batch would then fail forever. */
const PUSH_BATCH_BYTES = 8 * 1024 * 1024;
const SYNC_DEBOUNCE_MS = 800;
const SYNC_INTERVAL_MS = 60_000;
const IMAGE_DOWNLOADS_AT_ONCE = 3;
const HISAB_PAGE = 1000;
const PAGES_PAGE = 500;
const BODY_DOWNLOADS_AT_ONCE = 3;
export const SYNC_CONFLICT_EVENT = 'vault:sync-conflict';
export const SYNC_SIGN_IN_EVENT = 'vault:sync-sign-in';
/** Two devices disagreed about a page of the Notes section; see PageConflict. */
export const PAGE_CONFLICT_EVENT = 'vault:page-conflict';

export type PageConflict =
  /** Both versions of the content were kept: `copyId` holds the other device's. */
  | { kind: 'copy'; id: string; copyId: string }
  /** Edited here, deleted for good elsewhere: it lives on as `newId`. */
  | { kind: 'recreated'; id: string; newId: string }
  /** Deleted for good here, but changed elsewhere: it stays. */
  | { kind: 'kept'; id: string };

let activeUserId: string | null = null;
let opening: Promise<void> | null = null;
/** Resolves once the local copy and outbox are loaded, before the first sync finishes. */
let loaded: Promise<void> | null = null;
/** Server state from the last snapshot. */
let base: Snapshot | null = null;
/** Pushed and accepted, but not yet reflected in `base` (cleared by the next snapshot). */
let confirmed: QueuedOp[] = [];
let outbox: QueuedOp[] = [];
let view: Snapshot | null = null;
let channel: BroadcastChannel | null = null;

const viewListeners = new Set<() => void>();

/**
 * What changed for Hisab (lib/hisab/store.ts): its queued ops, the pulled rows, the saved
 * conflicts, or everything (the replica closed).
 */
export type HisabChange = 'ops' | 'records' | 'conflicts' | 'closed';
const hisabListeners = new Set<(change: HisabChange) => void>();

export function onHisabChange(listener: (change: HisabChange) => void): () => void {
  hisabListeners.add(listener);
  return () => hisabListeners.delete(listener);
}

function notifyHisab(change: HisabChange) {
  hisabListeners.forEach((listener) => listener(change));
}

/** Set once this session's first Hisab pull has succeeded; auto-post waits for it while online. */
let hisabPulled = false;

export function hasPulledHisab(): boolean {
  return hisabPulled;
}

const isHisabOp = (op: QueuedOp) => op.type === 'hisab_put' || op.type === 'hisab_delete';

/** Hisab changes the server hasn't sent back in a pull yet: confirmed ones first, then queued, oldest first. */
export function getHisabOps(): QueuedOp[] {
  return [...confirmed, ...outbox].filter(isHisabOp);
}

/**
 * What changed for the Notes section (lib/pages/store.ts): its queued ops, the pulled details,
 * the stored content, or everything (the replica closed).
 */
export type PagesChange = 'ops' | 'records' | 'bodies' | 'closed';
const pagesListeners = new Set<(change: PagesChange) => void>();

export function onPagesChange(listener: (change: PagesChange) => void): () => void {
  pagesListeners.add(listener);
  return () => pagesListeners.delete(listener);
}

function notifyPages(change: PagesChange) {
  pagesListeners.forEach((listener) => listener(change));
}

/** Set once this session's first pull of pages has succeeded; emptying the trash waits for it. */
let pagesPulled = false;

export function hasPulledPages(): boolean {
  return pagesPulled;
}

const isPageOp = (op: QueuedOp) => op.type === 'page_meta' || op.type === 'page_body' || op.type === 'page_delete';

/** Page changes the server hasn't sent back in a pull yet, oldest first. */
export function getPageOps(): QueuedOp[] {
  return [...confirmed, ...outbox].filter(isPageOp);
}

export interface SyncStatus {
  pending: number;
  syncing: boolean;
  /** The session expired; changes stay queued until the user signs in again. */
  signInRequired: boolean;
  lastSyncedAt: string | null;
}
let status: SyncStatus = { pending: 0, syncing: false, signInRequired: false, lastSyncedAt: null };
const statusListeners = new Set<() => void>();

function setStatus(patch: Partial<SyncStatus>) {
  status = { ...status, ...patch };
  statusListeners.forEach((listener) => listener());
}

export function getClientId(): string {
  let id = localStorage.getItem(CLIENT_ID_KEY);
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem(CLIENT_ID_KEY, id);
  }
  return id;
}

function rebuild() {
  const next = cloneSnapshot(base ?? emptySnapshot());
  for (const op of [...confirmed, ...outbox]) applyOp(next, op);
  view = next;
  viewListeners.forEach((listener) => listener());
  if (status.pending !== outbox.length) setStatus({ pending: outbox.length });
  notifyHisab('ops');
  notifyPages('ops');
}

async function reloadFromDb(userId: string) {
  const [snapshot, queued] = await Promise.all([loadSnapshot(userId), loadOutbox(userId)]);
  if (activeUserId !== userId) return;
  base = snapshot;
  const storedIds = new Set(queued.map((op) => op.op_id));
  outbox = [...queued, ...outbox.filter((op) => op.seq === undefined && !storedIds.has(op.op_id))];
  if (snapshot) setStatus({ lastSyncedAt: snapshot.server_time });
  rebuild();
}

/** What another tab should refresh: the outbox (always), plus Hisab or page data when it changed. */
type ChannelMessage = 'changed' | 'hisab-records' | 'hisab-conflicts' | 'page-records' | 'page-bodies';

function broadcastChange(message: ChannelMessage = 'changed') {
  channel?.postMessage(message);
}

/** Load this user's local copy and start syncing. Safe to call repeatedly. */
export function openReplica(userId: string): Promise<void> {
  if (activeUserId === userId && opening) return opening;
  closeReplica();
  activeUserId = userId;
  if ('BroadcastChannel' in window) {
    channel = new BroadcastChannel(`vault-store-${userId}`);
    // Another tab changed the outbox, pulled a snapshot, or changed Hisab rows or conflicts.
    channel.onmessage = (event: MessageEvent<ChannelMessage>) => {
      void reloadFromDb(userId);
      if (event.data === 'hisab-records') notifyHisab('records');
      if (event.data === 'hisab-conflicts') notifyHisab('conflicts');
      if (event.data === 'page-records') notifyPages('records');
      if (event.data === 'page-bodies') notifyPages('bodies');
    };
  }
  hisabPulled = false;
  pagesPulled = false;
  loaded = reloadFromDb(userId).catch((error) => {
    console.error('Failed to read the local copy:', error);
    rebuild();
  });
  opening = loaded.then(() => sync());
  return opening;
}

/** Wait until the outbox is loaded, so Hisab sees this device's queued changes. */
export function whenReplicaLoaded(): Promise<void> {
  return loaded ?? Promise.resolve();
}

/** Stop using the in-memory copy (the IndexedDB copy stays). */
export function closeReplica() {
  const wasOpen = activeUserId !== null;
  channel?.close();
  channel = null;
  activeUserId = null;
  opening = null;
  loaded = null;
  hisabPulled = false;
  pagesPulled = false;
  base = null;
  confirmed = [];
  outbox = [];
  view = null;
  setStatus({ pending: 0, syncing: false, signInRequired: false, lastSyncedAt: null });
  viewListeners.forEach((listener) => listener());
  if (wasOpen) {
    notifyHisab('closed');
    notifyPages('closed');
  }
}

export function getView(): Snapshot {
  return view ?? emptySnapshot();
}

function subscribeView(listener: () => void) {
  viewListeners.add(listener);
  return () => viewListeners.delete(listener);
}

/** The current local copy; re-renders on every change. */
export function useReplica(): Snapshot | null {
  return useSyncExternalStore(subscribeView, () => view);
}

export function useSyncStatus(): SyncStatus {
  return useSyncExternalStore(
    (listener) => {
      statusListeners.add(listener);
      return () => statusListeners.delete(listener);
    },
    () => status,
  );
}

export function hasPendingChanges(): boolean {
  return outbox.length > 0;
}

// ─── Changes ───

let inFlight = new Set<string>();

/** Make a change: show it now, and queue it for the server. */
export async function enqueue(type: OpType, payload: OpPayload, local?: PageOpNotes): Promise<void> {
  const userId = activeUserId;
  if (!userId) return;

  if ((type === 'update_note' || type === 'delete_note') && payload.base_content_version === undefined) {
    // The version this device last got from the server, so the server can spot edits made elsewhere.
    const known = base?.notes.find((note) => note.id === payload.id);
    payload = { ...payload, base_content_version: known ? known.content_version : null };
  }

  let op: QueuedOp = { op_id: crypto.randomUUID(), type, payload, created_at: new Date().toISOString() };
  if (local) op.local = local;
  const index = mergeTarget(outbox, op);
  const target = outbox[index];
  const merged = target && !inFlight.has(target.op_id) ? coalesce(target, op) : null;
  if (merged) {
    op = merged;
    outbox = outbox.map((queued, i) => (i === index ? op : queued));
  } else {
    outbox = [...outbox, op];
  }
  rebuild();

  try {
    op.seq = await putOutboxOp(userId, op);
  } catch (error) {
    console.error('Failed to save a change on this device:', error);
  }
  broadcastChange();
  scheduleSync(SYNC_DEBOUNCE_MS);
}

// ─── Pages of the Notes section ───

/** Save a page's content (already encrypted). Returns its `rev`, for the next save to start from. */
export async function savePageContent(
  id: string,
  body: string,
  details: { held: HeldBody; meta: string; editedAt: string; uploads: string[] },
): Promise<string> {
  const userId = activeUserId;
  if (!userId) throw new Error('Vault is locked.');
  const rev = crypto.randomUUID();
  // One queued body per page: a newer one takes the slot of a queued one that isn't being sent.
  const queued = outbox.find((op) => op.type === 'page_body' && op.payload.id === id && !inFlight.has(op.op_id));
  const op = await savePageBodyAndOp(userId, { id, body, rev }, details.held, {
    seq: queued?.seq,
    op_id: crypto.randomUUID(),
    type: 'page_body',
    payload: { id, edited_at: details.editedAt, referenced_uploads: details.uploads },
    local: { rev, meta: details.meta },
    created_at: details.editedAt,
  });
  if (activeUserId !== userId) return rev;
  outbox = [...outbox.filter((other) => other.seq !== op.seq), op].sort(bySeq);
  rebuild();
  notifyPages('bodies');
  broadcastChange('page-bodies');
  scheduleSync(SYNC_DEBOUNCE_MS);
  return rev;
}

/** Ops still being written to IndexedDB have no seq yet; they are the newest. */
const bySeq = (a: QueuedOp, b: QueuedOp) => (a.seq ?? Infinity) - (b.seq ?? Infinity) || 0;

/** Delete a page or folder for good, along with anything still queued for it. */
export async function deletePage(id: string, known: { meta_version: number; body_version: number } | null): Promise<void> {
  const userId = activeUserId;
  if (!userId) return;
  outbox = outbox.filter((op) => inFlight.has(op.op_id) || !isQueuedForPage(op, id));
  await forgetPage(userId, id);
  await enqueue('page_delete', {
    id,
    base_meta_version: known?.meta_version ?? null,
    base_body_version: known?.body_version ?? null,
  });
}

/** A page's stored content, downloading it if this device doesn't have it. Null if there is none. */
export async function readPageContent(id: string): Promise<LocalPageBody | null> {
  const userId = activeUserId;
  if (!userId) return null;
  const stored = await getPageBody(userId, id);
  if (stored) return stored;
  await downloadBody(userId, id);
  return (await getPageBody(userId, id)) ?? null;
}

// ─── Sync ───

let syncTimer: ReturnType<typeof setTimeout> | null = null;
let syncRunning = false;
let syncAgain = false;

function scheduleSync(delay: number) {
  if (syncTimer) clearTimeout(syncTimer);
  syncTimer = setTimeout(() => {
    syncTimer = null;
    void sync();
  }, delay);
}

async function withSyncLock(userId: string, task: () => Promise<void>) {
  if (navigator.locks) {
    // One tab syncs at a time; the others pick up the result through the BroadcastChannel.
    await navigator.locks.request(`vault-sync-${userId}`, task);
  } else {
    await task();
  }
}

type Outcome = 'ok' | 'offline' | 'signin' | 'failed';

function classify(response: Response): Outcome | null {
  if (response.status === 401) return 'signin';
  if (isServerUnreachable(response)) return 'offline';
  if (!response.ok) return 'failed';
  return null;
}

/** Push queued changes, then pull a fresh snapshot. Runs at most once at a time. */
export async function sync(): Promise<void> {
  const userId = activeUserId;
  if (!userId) return;
  if (syncRunning) {
    syncAgain = true;
    return;
  }
  syncRunning = true;
  setStatus({ syncing: true });

  // Assigned inside the lock callback, which TypeScript's narrowing can't see.
  let outcome = 'ok' as Outcome;
  try {
    await withSyncLock(userId, async () => {
      outcome = await pushOutbox(userId);
      if (outcome === 'ok') outcome = await pullSnapshot(userId);
      if (outcome === 'ok') outcome = await pullHisabChanges(userId);
      if (outcome === 'ok') outcome = await pullPageChanges(userId);
    });
  } catch (error) {
    // fetch rejects when the network is down; anything else is a bug worth seeing.
    if (!(error instanceof TypeError)) console.error('Sync failed:', error);
    outcome = 'offline';
  } finally {
    syncRunning = false;
    inFlight = new Set();
    if (activeUserId === userId) {
      setStatus({ syncing: false, signInRequired: outcome === 'signin' });
      if (outcome === 'signin') window.dispatchEvent(new CustomEvent(SYNC_SIGN_IN_EVENT));
    }
    if (syncAgain && activeUserId === userId) {
      syncAgain = false;
      scheduleSync(0);
    }
  }
}

/**
 * Re-read the outbox (another tab may have queued changes), keeping changes made here whose
 * IndexedDB write hasn't finished yet.
 */
async function refreshOutbox(userId: string, drop: Set<string> = new Set()) {
  const stored = (await loadOutbox(userId)).filter((op) => !drop.has(op.op_id));
  const storedIds = new Set(stored.map((op) => op.op_id));
  const unsaved = outbox.filter((op) => op.seq === undefined && !storedIds.has(op.op_id) && !drop.has(op.op_id));
  outbox = [...stored, ...unsaved];
}

async function pushOutbox(userId: string): Promise<Outcome> {
  await refreshOutbox(userId);
  if (activeUserId !== userId) return 'failed';

  for (let round = 0; outbox.length > 0 && round < 500; round++) {
    if (isImageOp(outbox[0])) {
      const op = outbox[0];
      inFlight = new Set([op.op_id]);
      const problem = await pushImageOp(userId, op);
      inFlight = new Set();
      if (problem) return problem;
      await deleteOutboxOps(userId, [op]);
      await refreshOutbox(userId, new Set([op.op_id]));
      if (activeUserId !== userId) return 'failed';
      setStatus({ pending: outbox.length });
      broadcastChange();
      continue;
    }

    // JSON ops up to the next image op, so the server sees changes in the order they were made.
    const firstImage = outbox.findIndex(isImageOp);
    const ready = outbox.slice(0, Math.min(PUSH_BATCH, firstImage === -1 ? outbox.length : firstImage));
    inFlight = new Set(ready.map((op) => op.op_id));
    const { batch, ops, superseded } = await buildBatch(userId, ready);
    inFlight = new Set(batch.map((op) => op.op_id));
    if (superseded.length > 0) {
      await deleteOutboxOps(userId, superseded);
      await refreshOutbox(userId, new Set(superseded.map((op) => op.op_id)));
      if (activeUserId !== userId) return 'failed';
      if (batch.length === 0) continue;
    }
    const response = await apiFetch(
      '/api/sync/push',
      { method: 'POST', body: `{"client_id":${JSON.stringify(getClientId())},"ops":[${ops.join(',')}]}` },
      { suppressUnauthorizedEvent: true },
    );
    const problem = classify(response);
    if (problem) return problem;

    const { results } = (await response.json()) as { results: SyncResult[] };
    if (activeUserId !== userId) return 'failed';
    const done: QueuedOp[] = await settlePageResults(userId, batch, results);
    for (const result of results) {
      const op = batch.find((candidate) => candidate.op_id === result.op_id);
      if (!op || isPageOp(op)) continue;
      if (result.result === 'conflict' && isHisabOp(op)) {
        await keepHisabConflict(userId, op, result.record);
      } else if (result.result === 'conflict') {
        const resolved = await resolveConflict(op, result.note);
        if (!resolved) continue; // vault locked: leave it queued and try again later
      } else if (result.result === 'error') {
        console.error(`Sync dropped a change the server rejected (${op.type}):`, result.detail);
      }
      done.push(op);
    }

    await deleteOutboxOps(userId, done);
    const doneIds = new Set(done.map((op) => op.op_id));
    confirmed = [...confirmed, ...done.filter((op) => results.find((r) => r.op_id === op.op_id)?.result === 'applied')];
    await refreshOutbox(userId, doneIds);
    inFlight = new Set();
    if (activeUserId !== userId) return 'failed';
    setStatus({ pending: outbox.length });
    broadcastChange();
    if (done.length === 0) break;
  }
  return 'ok';
}

/**
 * The ops to send now, as JSON: from the front of the queue up to PUSH_BATCH_BYTES, always at least
 * one. A page_body gets its content here; one whose content was saved again since is superseded.
 */
async function buildBatch(userId: string, ready: QueuedOp[]) {
  const batch: QueuedOp[] = [];
  const ops: string[] = [];
  const superseded: QueuedOp[] = [];
  let bytes = 0;
  for (const op of ready) {
    let payload = op.payload;
    if (op.type === 'page_body') {
      const stored = await getPageBody(userId, op.payload.id);
      if (!stored || stored.rev !== op.local?.rev) {
        superseded.push(op);
        continue;
      }
      payload = { ...payload, body: stored.body };
    }
    // Close enough to its size in bytes: the bulky parts are base64.
    const json = JSON.stringify({ op_id: op.op_id, type: op.type, payload });
    if (batch.length > 0 && bytes + json.length > PUSH_BATCH_BYTES) break;
    bytes += json.length;
    batch.push(op);
    ops.push(json);
  }
  return { batch, ops, superseded };
}

const isImageOp = (op: QueuedOp) => op.type === 'upload' || op.type === 'delete_upload';
const uploadPath = (noteId: string, filename: string) => `/api/uploads/${noteId}/${filename}`;

/** Send one queued image upload or delete. Returns a problem, or null when the op is done. */
async function pushImageOp(userId: string, op: QueuedOp): Promise<Outcome | null> {
  const { note_id: noteId, filename } = op.payload as { note_id: string; filename: string };
  const path = uploadPath(noteId, filename);

  if (op.type === 'delete_upload') {
    const response = await apiFetch(path, { method: 'DELETE' }, { suppressUnauthorizedEvent: true });
    // 404: already gone, which is the goal.
    return response.status === 404 ? null : classify(response);
  }

  const image = await getLocalImage(userId, path);
  if (!image) {
    console.error('Sync dropped an image upload whose bytes are missing:', path);
    return null;
  }
  const form = new FormData();
  form.append('file', new Blob([image.data], { type: 'application/octet-stream' }), filename);
  const query = `note_id=${encodeURIComponent(noteId)}&filename=${encodeURIComponent(filename)}`;
  const response = await apiFetch(`/api/upload?${query}`, { method: 'POST', body: form }, { suppressUnauthorizedEvent: true });
  const problem = classify(response);
  if (problem === 'failed') {
    console.error('Sync dropped an image upload the server rejected:', path, response.status);
    return null;
  }
  if (problem) return problem;
  await putLocalImage(userId, { ...image, pending: false });
  return null;
}

// ─── Images ───

/** Encrypted bytes of an uploaded image, from this device if it has them. */
export async function readLocalImage(path: string): Promise<ArrayBuffer | null> {
  if (!activeUserId) return null;
  try {
    return (await getLocalImage(activeUserId, path))?.data ?? null;
  } catch {
    return null;
  }
}

/** Keep a downloaded image's encrypted bytes for offline use. */
export async function rememberImage(path: string, data: ArrayBuffer): Promise<void> {
  if (!activeUserId) return;
  try {
    await putLocalImage(activeUserId, { path, data, pending: false });
  } catch (error) {
    console.error('Failed to keep an image on this device:', error);
  }
}

/**
 * Add an image (already encrypted) to a note. It gets its final URL at once and is uploaded by
 * the next sync, so this works offline. Returns the URL path to put in the note.
 */
export async function queueImageUpload(noteId: string, encrypted: Blob): Promise<string> {
  const userId = activeUserId;
  if (!userId) throw new Error('Vault is locked.');
  const filename = `${crypto.randomUUID()}.enc`;
  const path = uploadPath(noteId, filename);
  await putLocalImage(userId, { path, data: await encrypted.arrayBuffer(), pending: true });
  await enqueue('upload', { note_id: noteId, filename });
  return path;
}

/** Drop an image added during an edit that was then discarded. */
export async function discardUpload(path: string): Promise<void> {
  const userId = activeUserId;
  const match = /^\/api\/uploads\/([^/]+)\/([^/]+)$/.exec(path);
  if (!userId || !match) return;
  const [, noteId, filename] = match;

  const queued = outbox.find(
    (op) => op.type === 'upload' && op.payload.note_id === noteId && op.payload.filename === filename,
  );
  if (queued && !inFlight.has(queued.op_id)) {
    // Never reached the server: forget it here and nothing needs sending.
    outbox = outbox.filter((op) => op !== queued);
    await deleteOutboxOps(userId, [queued]);
    setStatus({ pending: outbox.length });
    broadcastChange();
  } else {
    await enqueue('delete_upload', { note_id: noteId, filename });
  }
  await deleteLocalImages(userId, [path]);
}

let imageSyncRunning = false;

/** Download images this device doesn't have yet, and drop ones that were deleted on the server. */
async function syncImages(userId: string, uploads: string[]) {
  if (imageSyncRunning) return;
  imageSyncRunning = true;
  try {
    const local = await listLocalImages(userId);
    const wanted = new Set(uploads);
    const stale = [...local].filter(([path, pending]) => !pending && !wanted.has(path)).map(([path]) => path);
    await deleteLocalImages(userId, stale);

    const missing = uploads.filter((path) => !local.has(path));
    const worker = async () => {
      for (let path = missing.shift(); path; path = missing.shift()) {
        if (activeUserId !== userId) return;
        try {
          const response = await apiFetch(path, {}, { suppressUnauthorizedEvent: true });
          if (!response.ok) {
            if (isServerUnreachable(response) || response.status === 401) return;
            continue;
          }
          await putLocalImage(userId, { path, data: await response.arrayBuffer(), pending: false });
        } catch {
          return; // offline again; the next sync carries on
        }
      }
    };
    await Promise.all(Array.from({ length: IMAGE_DOWNLOADS_AT_ONCE }, worker));
  } catch (error) {
    console.error('Failed to keep images offline:', error);
  } finally {
    imageSyncRunning = false;
  }
}

async function pullSnapshot(userId: string): Promise<Outcome> {
  const response = await apiFetch('/api/sync/snapshot', {}, { suppressUnauthorizedEvent: true });
  const problem = classify(response);
  if (problem) return problem;

  const fresh: Snapshot = await response.json();
  if (activeUserId !== userId) return 'failed';
  await saveSnapshot(userId, fresh);
  base = fresh;
  // Hisab and page ops stay until their own pulls bring the rows back.
  confirmed = confirmed.filter((op) => isHisabOp(op) || isPageOp(op));
  await refreshOutbox(userId);
  setStatus({ lastSyncedAt: fresh.server_time });
  rebuild();
  broadcastChange();
  void syncImages(userId, fresh.uploads ?? []);
  return 'ok';
}

/** Pull Hisab rows changed since the last pull, a page at a time. */
async function pullHisabChanges(userId: string): Promise<Outcome> {
  if (activeUserId !== userId) return 'failed';
  const cursor = await getHisabCursor(userId);
  let since = cursor ?? 0;
  // The first pull always tells Hisab, so a new user's default categories get created.
  let changed = cursor === null;
  for (let page = 0; page < 1000; page++) {
    const response = await apiFetch(
      `/api/hisab/changes?since=${since}&limit=${HISAB_PAGE}`,
      {},
      { suppressUnauthorizedEvent: true },
    );
    const problem = classify(response);
    if (problem) return problem;
    const body = (await response.json()) as { records: HisabRow[]; next_since: number; more: boolean };
    if (activeUserId !== userId) return 'failed';
    await saveHisabRows(userId, body.records, body.next_since);
    changed ||= body.records.length > 0;
    since = body.next_since;
    if (!body.more) break;
  }
  const hadConfirmed = confirmed.some(isHisabOp);
  confirmed = confirmed.filter((op) => !isHisabOp(op));
  const first = !hisabPulled;
  hisabPulled = true;
  // The first pull of a session always tells Hisab, so auto-post (held until now) runs again.
  if (changed || hadConfirmed || first) {
    notifyHisab('records');
    broadcastChange('hisab-records');
  }
  return 'ok';
}

/** Pull the details of pages changed since the last pull, then their content in the background. */
async function pullPageChanges(userId: string): Promise<Outcome> {
  if (activeUserId !== userId) return 'failed';
  let since = (await getPagesCursor(userId)) ?? 0;
  let changed = !pagesPulled;
  for (let page = 0; page < 1000; page++) {
    const response = await apiFetch(
      `/api/pages/changes?since=${since}&limit=${PAGES_PAGE}`,
      {},
      { suppressUnauthorizedEvent: true },
    );
    const problem = classify(response);
    if (problem) return problem;
    const body = (await response.json()) as { pages: PageRow[]; next_since: number; more: boolean };
    if (activeUserId !== userId) return 'failed';
    await savePageRows(userId, body.pages, body.next_since);
    changed ||= body.pages.length > 0;
    since = body.next_since;
    if (!body.more) break;
  }
  changed ||= confirmed.some(isPageOp);
  confirmed = confirmed.filter((op) => !isPageOp(op));
  pagesPulled = true;
  if (changed) {
    notifyPages('records');
    broadcastChange('page-records');
  }
  void syncPageBodies(userId);
  return 'ok';
}

/** Fetch one page's content and keep it. False when the server can't be reached right now. */
async function downloadBody(userId: string, id: string): Promise<boolean> {
  try {
    const response = await apiFetch(`/api/pages/${id}/body`, {}, { suppressUnauthorizedEvent: true });
    if (!response.ok) return !isServerUnreachable(response) && response.status !== 401;
    const { body, body_version } = (await response.json()) as { body: string | null; body_version: number };
    if (activeUserId !== userId) return false;
    if (body && (await saveDownloadedBody(userId, id, body, body_version))) {
      notifyPages('bodies');
      broadcastChange('page-bodies');
    }
    return true;
  } catch {
    return false;
  }
}

let bodySyncRunning = false;

/** Download content this device lacks or has an older version of, most recently edited first. */
async function syncPageBodies(userId: string) {
  if (bodySyncRunning) return;
  bodySyncRunning = true;
  try {
    const [rows, stored] = await Promise.all([loadPageRows(userId), listPageBodies(userId)]);
    const missing = rows
      .filter((row) => {
        const have = stored.get(row.id);
        return !row.deleted && row.body_version > 0 && !(have && (have.pending || have.body_version >= row.body_version));
      })
      .sort((a, b) => (b.edited_at ?? '').localeCompare(a.edited_at ?? ''));
    const worker = async () => {
      for (let row = missing.shift(); row; row = missing.shift()) {
        if (activeUserId !== userId) return;
        // Offline again: the next sync carries on.
        if (!(await downloadBody(userId, row.id))) return;
      }
    };
    await Promise.all(Array.from({ length: BODY_DOWNLOADS_AT_ONCE }, worker));
  } catch (error) {
    console.error('Failed to keep pages offline:', error);
  } finally {
    bodySyncRunning = false;
  }
}

function announcePageConflict(detail: PageConflict) {
  window.dispatchEvent(new CustomEvent(PAGE_CONFLICT_EVENT, { detail }));
}

/**
 * Deal with the server's answers for the page ops of a batch. Returns the ops that are done;
 * conflicts that can't be settled yet (vault locked, server out of reach) stay queued.
 */
async function settlePageResults(userId: string, batch: QueuedOp[], results: SyncResult[]): Promise<QueuedOp[]> {
  const byId = new Map(results.map((result) => [result.op_id, result]));
  const answered = batch.filter((op) => isPageOp(op) && byId.has(op.op_id));
  if (answered.length === 0) return [];
  const done: QueuedOp[] = [];
  const conflicts = new Map<string, QueuedOp[]>();
  const rows: PageRow[] = [];

  for (const op of answered) {
    const { result, detail, page } = byId.get(op.op_id)!;
    const id: string = op.payload.id;
    if (result === 'conflict') {
      if (page) conflicts.set(id, [...(conflicts.get(id) ?? []), op]);
      else done.push(op);
      continue;
    }
    if (page) rows.push(page);
    if (op.type === 'page_body') {
      await settlePageBody(userId, id, op.local?.rev, result === 'applied' ? { version: page?.body_version } : 'rejected');
    }
    if (result !== 'applied') console.error(`Sync: the server rejected a change (${op.type}):`, detail ?? result);
    done.push(op);
  }

  for (const [id, ops] of conflicts) {
    const server = byId.get(ops[ops.length - 1].op_id)!.page!;
    try {
      if (!(await settlePageConflict(userId, server, ops))) continue;
    } catch (error) {
      if (!(error instanceof TypeError)) console.error('Failed to settle a page conflict:', id, error);
      continue;
    }
    rows.push(server);
    done.push(...ops);
  }

  if (activeUserId !== userId) return done;
  await savePageRows(userId, rows);
  notifyPages('records');
  notifyPages('bodies');
  broadcastChange('page-records');
  broadcastChange('page-bodies');
  return done;
}

/** Another device changed the page first. Returns false to try again later. */
async function settlePageConflict(userId: string, server: PageRow, ops: QueuedOp[]): Promise<boolean> {
  const key = getActiveVaultKey();
  if (!key) return false;
  const id = server.id;
  const metaOps = ops.filter((op) => op.type === 'page_meta');
  const bodyOp = ops.find((op) => op.type === 'page_body');
  const later = (type: OpType) =>
    outbox.find((op) => op.type === type && op.payload.id === id && !ops.some((sent) => sent.op_id === op.op_id));

  if (server.deleted) {
    const stored = await getPageBody(userId, id);
    const edited = bodyOp ?? later('page_body');
    if (edited && stored) {
      const page = await buildRecreated({ id, meta: edited.local?.meta, ours: stored.body }, key, copyImageTo);
      await addPage(page);
      await forgetPage(userId, id);
      outbox = outbox.filter((op) => inFlight.has(op.op_id) || !isQueuedForPage(op, id));
      announcePageConflict({ kind: 'recreated', id, newId: page.id });
    }
    return true;
  }

  if (metaOps.length > 0) {
    for (;;) {
      const newer = later('page_meta');
      const merged = await mergeMetaOps(server, newer ? [...metaOps, newer] : metaOps, key);
      if (!merged) break;
      // Renamed again while this was being worked out: start over with that included.
      if (later('page_meta')?.op_id !== newer?.op_id) continue;
      const replaced = newer ?? metaOps[metaOps.length - 1];
      await requeue(userId, replaced, {
        ...replaced,
        op_id: crypto.randomUUID(),
        payload: { id, meta: merged.meta, base_version: server.meta_version },
        local: { fields: merged.fields },
      });
      break;
    }
  }

  if (bodyOp) {
    const response = await apiFetch(`/api/pages/${id}/body`, {}, { suppressUnauthorizedEvent: true });
    // 404: deleted a moment ago. The next push says so, and the page is brought back then.
    if (!response.ok) return false;
    const theirs = (await response.json()) as { body: string | null; body_version: number };
    const ours = await getPageBody(userId, id);
    const copy =
      theirs.body && (await buildConflictedCopy({ id, meta: server.meta, theirs: theirs.body, ours: ours?.body }, key, copyImageTo));
    if (copy) await addPage(copy);
    // The other device's save may have removed images that only this version still uses.
    for (const filename of (bodyOp.payload.referenced_uploads as string[] | undefined) ?? []) {
      await uploadAgain(userId, id, filename);
    }
    await rebasePageBody(userId, bodyOp, theirs.body_version);
    if (copy) announcePageConflict({ kind: 'copy', id, copyId: copy.id });
  }

  if (ops.some((op) => op.type === 'page_delete')) announcePageConflict({ kind: 'kept', id });
  return true;
}

/** Put a reworked op in the queue slot of the one it replaces. */
async function requeue(userId: string, replaced: QueuedOp, op: QueuedOp) {
  outbox = outbox.map((queued) => (queued.op_id === replaced.op_id ? op : queued));
  op.seq = await putOutboxOp(userId, op);
}

/** Store a page built from another one (a copy, or one brought back) and queue it. */
export async function addPage(page: NewPage) {
  await enqueue('page_meta', { id: page.id, meta: page.meta, base_version: null }, { fields: null });
  await savePageContent(page.id, page.body, {
    held: { rev: null, version: 0 },
    meta: page.meta,
    editedAt: new Date().toISOString(),
    uploads: page.uploads,
  });
}

/** Copy an image into another page. Null if neither this device nor the server has it. */
export async function copyImageTo(path: string, pageId: string): Promise<string | null> {
  let data = await readLocalImage(path);
  if (!data) {
    const response = await apiFetch(path, {}, { suppressUnauthorizedEvent: true });
    if (isServerUnreachable(response)) throw new TypeError('Server out of reach');
    if (!response.ok) return null;
    data = await response.arrayBuffer();
  }
  return queueImageUpload(pageId, new Blob([data]));
}

/** Uploading a name the server still has does nothing, so this is safe to repeat. */
async function uploadAgain(userId: string, pageId: string, filename: string) {
  const image = await getLocalImage(userId, uploadPath(pageId, filename));
  if (!image || image.pending) return;
  await putLocalImage(userId, { ...image, pending: true });
  await enqueue('upload', { note_id: pageId, filename });
}

/**
 * Another device changed a Hisab record first. A deterministic op (default categories, auto-posted
 * occurrences) made the same record, so the server copy is fine; otherwise keep this device's
 * version for the conflicts banner to offer.
 */
async function keepHisabConflict(userId: string, op: QueuedOp, server: HisabRow | null | undefined) {
  if (op.payload.deterministic || !server) return;
  await putHisabConflict(userId, { op_id: op.op_id, op, server, at: new Date().toISOString() });
  notifyHisab('conflicts');
  broadcastChange('hisab-conflicts');
}

interface SyncResult {
  op_id: string;
  result: 'applied' | 'conflict' | 'not_found' | 'error';
  detail?: string | null;
  note?: LocalNote | null;
  record?: HisabRow | null;
  page?: PageRow | null;
}

function today(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

/**
 * The same note was changed on another device since this one last synced. Keep both: this
 * device's text wins, and the other version becomes a new "conflicted copy" note.
 * Returns false when the vault is locked, so the change stays queued.
 */
async function resolveConflict(op: QueuedOp, serverNote: LocalNote | null | undefined): Promise<boolean> {
  if (op.type === 'delete_note') {
    // Deleted here, edited elsewhere: the server kept the edited note.
    window.dispatchEvent(new CustomEvent(SYNC_CONFLICT_EVENT, { detail: { kind: 'kept' } }));
    return true;
  }
  if (op.type !== 'update_note' || !serverNote) return true;

  const key = getActiveVaultKey();
  if (!key) return false;

  const { note: theirs } = await decryptNote(serverNote, key);
  const copyId = crypto.randomUUID();
  // The copy gets its own image files, so later edits or deletes of the original can't break it.
  let copyContent: string = theirs.content || '';
  for (const filename of referencedUploads(copyContent, serverNote.id)) {
    const source = uploadPath(serverNote.id, filename);
    let data = await readLocalImage(source);
    if (!data) {
      const response = await apiFetch(source, {}, { suppressUnauthorizedEvent: true });
      if (!response.ok) continue;
      data = await response.arrayBuffer();
    }
    const copiedPath = await queueImageUpload(copyId, new Blob([data]));
    copyContent = copyContent.split(source).join(copiedPath);
  }
  const copy = await encryptNote(
    { title: `${theirs.title || 'Untitled'} (conflicted copy ${today()})`, content: copyContent },
    key,
  );
  await enqueue('create_note', {
    id: copyId,
    title: copy.title,
    content: copy.content,
    canvas_only: false,
    tag_ids: serverNote.tag_ids ?? [],
    referenced_uploads: referencedUploads(copyContent, copyId),
  });

  const ours = op.payload;
  if ('title' in ours || 'content' in ours) {
    await enqueue('update_note', {
      id: ours.id,
      base_content_version: serverNote.content_version,
      ...('title' in ours ? { title: ours.title } : {}),
      ...('content' in ours ? { content: ours.content } : {}),
      ...('referenced_uploads' in ours ? { referenced_uploads: ours.referenced_uploads } : {}),
    });
  }
  window.dispatchEvent(new CustomEvent(SYNC_CONFLICT_EVENT, { detail: { kind: 'copy', noteId: copyId } }));
  return true;
}

// Sync when the server comes back, when the tab is shown again, and now and then.
subscribeConnectivity(() => {
  if (isOnline()) scheduleSync(0);
});
window.addEventListener('online', () => scheduleSync(0));
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') scheduleSync(0);
});
setInterval(() => {
  if (activeUserId && document.visibilityState === 'visible') void sync();
}, SYNC_INTERVAL_MS);

// ─── Read helpers ───

export function buildCanvasList(local: Snapshot) {
  return [...local.canvases].sort((a, b) => (b.created_at ?? '').localeCompare(a.created_at ?? ''));
}

export function buildCanvas(local: Snapshot, canvasId: string) {
  const canvas = local.canvases.find((c) => c.id === canvasId);
  if (!canvas) return undefined;
  const notesById = new Map(local.notes.map((note) => [note.id, note]));
  return {
    ...canvas,
    nodes: local.canvas_nodes
      .filter((node) => node.canvas_id === canvasId && notesById.has(node.note_id))
      .map((node) => ({
        id: node.id,
        canvas_id: node.canvas_id,
        note: notesById.get(node.note_id)!,
        position_x: node.position_x,
        position_y: node.position_y,
      })),
  };
}

/** Drop the local copy for a user who logged out. */
export async function forgetLocalCopy(userId: string): Promise<void> {
  if (activeUserId === userId) closeReplica();
  try {
    await clearLocalDb(userId);
  } catch (error) {
    console.error('Failed to clear the local copy:', error);
  }
}
