import { useSyncExternalStore } from 'react';
import { getActiveVaultKey } from '../crypto';
import { listPageBodies, loadPageRows, type PageBodyInfo, type PageRow } from '../localDb';
import { deletePage, enqueue, getPageOps, hasPulledPages, onPagesChange, whenReplicaLoaded, type PagesChange } from '../replica';
import { openMeta, sealMeta } from './conflicts';
import type { FolderMeta, Meta, PageMeta, PageType } from './types';

/**
 * The Notes section's pages and folders, decrypted, in memory only. The view is the last pulled
 * details (IndexedDB `pages`) with this device's unsynced changes on top, as lib/hisab/store.ts
 * does for Hisab. The content of a page is read and saved through ./body.
 */

export interface Page extends PageMeta {
  id: string;
  /** When the content last changed; for a page never written to, when it was made. */
  edited_at: string;
  /** 'empty': never written to. 'missing': written elsewhere and not downloaded here yet. */
  content: 'empty' | 'missing' | 'stored';
}

export interface Folder extends FolderMeta {
  id: string;
}

export interface PagesState {
  status: 'closed' | 'loading' | 'ready';
  /** Every readable page, trashed ones included. */
  pages: Map<string, Page>;
  folders: Map<string, Folder>;
  /** Pages or folders that couldn't be decrypted. They are never written to or deleted. */
  unreadable: string[];
  /** This session has heard from the server, so what's missing here really doesn't exist. */
  pulled: boolean;
}

const TRASH_DAYS = 30;
const CLOSED: PagesState = { status: 'closed', pages: new Map(), folders: new Map(), unreadable: [], pulled: false };

let userId: string | null = null;
let state: PagesState = CLOSED;
const listeners = new Set<() => void>();
/** Pulled rows by id with their details; reused while the row's seq is unchanged. */
let known = new Map<string, { row: PageRow; meta: Meta | null }>();
let bodies = new Map<string, PageBodyInfo>();
/** Details per ciphertext of a queued op, so ops aren't decrypted on every refresh. */
let plainByCipher = new Map<string, Meta | null>();
let unsubscribe: (() => void) | null = null;
let queue: Promise<void> = Promise.resolve();
/** Bumped on close, so work queued for an earlier session is dropped. */
let generation = 0;
let trashChecked = false;

function setState(next: PagesState) {
  state = next;
  listeners.forEach((listener) => listener());
}

async function loadRows(uid: string, key: CryptoKey) {
  const next: typeof known = new Map();
  await Promise.all(
    (await loadPageRows(uid)).map(async (row) => {
      const previous = known.get(row.id);
      if (previous?.row.seq === row.seq) next.set(row.id, previous);
      else next.set(row.id, { row, meta: row.deleted ? null : await openMeta(row.meta, key) });
    }),
  );
  return next;
}

type Known = typeof known;

async function buildState(key: CryptoKey, rows: Known, stored: typeof bodies, ops: ReturnType<typeof getPageOps>) {
  const metas = new Map<string, Meta>();
  const unreadable = new Set<string>();
  const editedAt = new Map<string, string>();
  const written = new Set<string>();
  for (const { row, meta } of rows.values()) {
    if (row.deleted) continue;
    if (meta) metas.set(row.id, meta);
    else unreadable.add(row.id);
    if (row.edited_at) editedAt.set(row.id, row.edited_at);
    if (row.body_version > 0) written.add(row.id);
  }

  const ciphers: typeof plainByCipher = new Map();
  for (const op of ops) {
    const id: string = op.payload.id;
    if (op.type === 'page_delete') {
      metas.delete(id);
      unreadable.delete(id);
    } else if (op.type === 'page_body') {
      editedAt.set(id, op.payload.edited_at);
    } else {
      let meta = plainByCipher.get(op.payload.meta);
      if (meta === undefined) meta = await openMeta(op.payload.meta, key);
      ciphers.set(op.payload.meta, meta);
      // A change to a page that has since been deleted elsewhere doesn't bring it back.
      const gone = rows.get(id)?.row.deleted;
      if (meta && !gone) {
        metas.set(id, meta);
        unreadable.delete(id);
      }
    }
  }

  const pages = new Map<string, Page>();
  const folders = new Map<string, Folder>();
  for (const [id, meta] of metas) {
    if (meta.kind === 'folder') {
      folders.set(id, { ...meta, id });
    } else {
      const content = stored.has(id) ? 'stored' : written.has(id) ? 'missing' : 'empty';
      pages.set(id, { ...meta, id, edited_at: toIso(editedAt.get(id)) ?? meta.created_at, content });
    }
  }
  return { pages, folders, unreadable: [...unreadable], ciphers };
}

/** One format for times from this device and from the server, so they sort as text. */
function toIso(time: string | undefined): string | null {
  const date = time ? new Date(time) : null;
  return date && !Number.isNaN(date.getTime()) ? date.toISOString() : null;
}

/** Rebuild the view after `change`; refreshes run one at a time, in order. */
function refresh(change: PagesChange | 'open'): Promise<void> {
  const session = generation;
  queue = queue
    .then(async () => {
      const uid = userId;
      const key = getActiveVaultKey();
      if (session !== generation || !uid || !key) return;
      if (change === 'open') await whenReplicaLoaded();
      // Take the queued ops before reading the rows: the replica stores pulled rows before it forgets
      // the ops they confirm, so the two always cover each other.
      const ops = getPageOps();
      const rows = change === 'open' || change === 'records' ? await loadRows(uid, key) : known;
      const stored = change === 'open' || change === 'bodies' ? await listPageBodies(uid) : bodies;
      const { ciphers, ...view } = await buildState(key, rows, stored, ops);
      if (session !== generation) return;
      known = rows;
      bodies = stored;
      plainByCipher = ciphers;
      setState({ status: 'ready', ...view, pulled: hasPulledPages() });
      if (state.pulled && !trashChecked) {
        trashChecked = true;
        await emptyOldTrash();
      }
    })
    .catch((error) => console.error('Notes failed to refresh:', error));
  return queue;
}

/** Only a device can read when a page was trashed, so a device clears it out, once per session. */
async function emptyOldTrash() {
  const cutoff = Date.now() - TRASH_DAYS * 24 * 60 * 60 * 1000;
  for (const page of state.pages.values()) {
    if (page.trashed_at && new Date(page.trashed_at).getTime() < cutoff) await deleteForever(page.id);
  }
}

/** Start Notes for a user: decrypt the details this device has and keep them up to date. */
export function openPages(uid: string): Promise<void> {
  if (userId === uid && state.status !== 'closed') return queue;
  closePages();
  userId = uid;
  setState({ ...CLOSED, status: 'loading' });
  unsubscribe = onPagesChange((change) => {
    if (change === 'closed') closePages();
    else void refresh(change);
  });
  return refresh('open');
}

/** Forget everything decrypted (logout, lock, or another user). */
export function closePages() {
  generation++;
  unsubscribe?.();
  unsubscribe = null;
  userId = null;
  known = new Map();
  bodies = new Map();
  plainByCipher = new Map();
  trashChecked = false;
  if (state.status !== 'closed') setState(CLOSED);
}

export function subscribePages(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function usePages(): PagesState {
  return useSyncExternalStore(subscribePages, () => state);
}

export function getPages(): PagesState {
  return state;
}

/** Which stored content a page has now; its `rev` changes whenever the content does. */
export function getBodyInfo(id: string): PageBodyInfo | undefined {
  return bodies.get(id);
}

/** A page's details without what the view adds to them. */
export function metaOf(page: Page): PageMeta {
  const meta: Partial<Page> = { ...page };
  delete meta.id;
  delete meta.edited_at;
  delete meta.content;
  return meta as PageMeta;
}

async function writeMeta(id: string, meta: Meta, fields: string[] | null) {
  const session = generation;
  const key = getActiveVaultKey();
  if (!key || !userId) throw new Error('Vault is locked.');
  const sealed = await sealMeta(meta, key);
  if (session !== generation) throw new Error('Notes was closed.');
  plainByCipher.set(sealed, meta);
  await enqueue('page_meta', { id, meta: sealed, base_version: known.get(id)?.row.meta_version ?? null }, { fields });
  await queue;
}

/** Resolves once changes made so far show in the view. */
export const pagesSettled = () => queue;

export function newPageMeta(type: PageType, details: Partial<PageMeta> = {}): PageMeta {
  return {
    title: '',
    folder_id: null,
    tag_ids: [],
    pinned: false,
    trashed_at: null,
    conflict_of: null,
    created_at: new Date().toISOString(),
    ...details,
    kind: 'page',
    type,
  };
}

export async function createPage(type: PageType, details: Partial<PageMeta> = {}): Promise<string> {
  const id = crypto.randomUUID();
  await writeMeta(id, newPageMeta(type, details), null);
  return id;
}

/** Changes to one page are worked out one after another, so each builds on the one before. */
let writes: Promise<unknown> = Promise.resolve();

function inTurn<T>(task: () => Promise<T>): Promise<T> {
  const result = writes.then(task);
  writes = result.catch(() => undefined);
  return result;
}

export type PagePatch = Partial<Omit<PageMeta, 'kind' | 'type' | 'created_at'>>;

/** Change some of a page's details. Does nothing if the page is gone. */
export function updatePage(id: string, patch: PagePatch): Promise<void> {
  return inTurn(async () => {
    const page = state.pages.get(id);
    if (!page) return;
    const meta = metaOf(page);
    const fields = (Object.keys(patch) as (keyof PagePatch)[]).filter(
      (name) => JSON.stringify(meta[name]) !== JSON.stringify(patch[name]),
    );
    if (fields.length > 0) await writeMeta(id, { ...meta, ...patch }, fields);
  });
}

export const trashPage = (id: string) => updatePage(id, { trashed_at: new Date().toISOString() });
export const restorePage = (id: string) => updatePage(id, { trashed_at: null });

export async function deleteForever(id: string): Promise<void> {
  await deletePage(id, known.get(id)?.row ?? null);
}

export async function createFolder(name: string): Promise<string> {
  const id = crypto.randomUUID();
  await writeMeta(id, { kind: 'folder', name, created_at: new Date().toISOString() }, null);
  return id;
}

export function renameFolder(id: string, name: string): Promise<void> {
  return inTurn(async () => {
    const folder = state.folders.get(id);
    if (!folder || folder.name === name) return;
    const meta: Partial<Folder> = { ...folder, name };
    delete meta.id;
    await writeMeta(id, meta as FolderMeta, ['name']);
  });
}

/** Delete a folder. Its pages stay, with no folder. */
export const deleteFolder = (id: string) => deleteForever(id);
