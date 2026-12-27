import { referencedUploads } from '../api';
import { decryptCompressed, decryptText, encryptCompressed, encryptText } from '../crypto';
import type { PageRow } from '../localDb';
import type { QueuedOp } from '../ops';
import { parseMeta, type Meta, type PageMeta } from './types';

/**
 * How pages changed on two devices are put back together. Nothing here writes: lib/replica.ts
 * passes in what it has and stores what comes back.
 */

/** Copies an image into another page and returns its new URL path, or null if it can't be found. */
export type CopyImage = (path: string, toPageId: string) => Promise<string | null>;

export interface NewPage {
  id: string;
  meta: string;
  body: string;
  uploads: string[];
}

export interface MetaChange {
  meta: Meta;
  /** The fields that were changed, or null for all of them. */
  fields: string[] | null;
}

/** Re-apply this device's changes, oldest first, on top of the other device's version. */
export function mergeMeta(theirs: Meta, changes: MetaChange[]): Meta {
  return changes.reduce<Meta>((merged, { meta, fields }) => {
    if (!fields) return meta;
    const changed = Object.fromEntries(Object.entries(meta).filter(([name]) => fields.includes(name)));
    return { ...merged, ...changed } as Meta;
  }, theirs);
}

export async function openMeta(sealed: string, key: CryptoKey): Promise<Meta | null> {
  try {
    return parseMeta(JSON.parse(await decryptText(sealed, key)));
  } catch {
    return null;
  }
}

export const sealMeta = (meta: Meta, key: CryptoKey) => encryptText(JSON.stringify(meta), key);

/** The merged details to send for a page whose page_meta ops the server refused. */
export async function mergeMetaOps(server: PageRow, ops: QueuedOp[], key: CryptoKey) {
  const changes: MetaChange[] = [];
  for (const op of ops) {
    const meta = await openMeta(op.payload.meta, key);
    if (meta) changes.push({ meta, fields: op.local?.fields ?? null });
  }
  if (changes.length === 0) return null;
  // Unreadable on the server: this device's own details are the best there is.
  const theirs = (await openMeta(server.meta, key)) ?? changes[changes.length - 1].meta;
  const fields = changes.some((change) => !change.fields) ? null : [...new Set(changes.flatMap((c) => c.fields!))];
  return { meta: await sealMeta(mergeMeta(theirs, changes), key), fields };
}

/** Move content to another page id, giving that page its own image files. */
async function moveContent(plain: string, fromId: string, toId: string, copyImage: CopyImage) {
  let moved = plain;
  for (const filename of referencedUploads(plain, fromId)) {
    const source = `/api/uploads/${fromId}/${filename}`;
    const copied = await copyImage(source, toId);
    if (copied) moved = moved.split(source).join(copied);
  }
  return moved;
}

/** A new page holding `body`, the content of page `fromId`, with its own copies of the images. */
export async function buildPage(meta: PageMeta, body: string, fromId: string, key: CryptoKey, copyImage: CopyImage): Promise<NewPage> {
  const id = crypto.randomUUID();
  const sealedMeta = await sealMeta(meta, key);
  let plain: string;
  try {
    plain = await decryptCompressed(body, key);
  } catch {
    // Unreadable content is still someone's work: carry it over untouched.
    return { id, meta: sealedMeta, body, uploads: [] };
  }
  const moved = await moveContent(plain, fromId, id, copyImage);
  return { id, meta: sealedMeta, body: await encryptCompressed(moved, key), uploads: referencedUploads(moved, id) };
}

const fallbackMeta = (now: Date): PageMeta => ({
  kind: 'page',
  type: 'doc',
  title: '',
  folder_id: null,
  tag_ids: [],
  pinned: false,
  trashed_at: null,
  created_at: now.toISOString(),
  conflict_of: null,
});

function localDate(now: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** The other device's version as a page of its own, or null when both saved the same content. */
export async function buildConflictedCopy(
  page: { id: string; meta: string; theirs: string; ours: string | undefined },
  key: CryptoKey,
  copyImage: CopyImage,
  now = new Date(),
): Promise<NewPage | null> {
  if (page.ours) {
    try {
      const [ours, theirs] = await Promise.all([decryptCompressed(page.ours, key), decryptCompressed(page.theirs, key)]);
      if (ours === theirs) return null;
    } catch {
      // Can't compare: keep both.
    }
  }
  const opened = await openMeta(page.meta, key);
  const meta = opened?.kind === 'page' ? opened : fallbackMeta(now);
  return buildPage(
    {
      ...meta,
      title: `${meta.title || 'Untitled'} (conflicted copy ${localDate(now)})`,
      pinned: false,
      trashed_at: null,
      created_at: now.toISOString(),
      conflict_of: page.id,
    },
    page.theirs,
    page.id,
    key,
    copyImage,
  );
}

/** This device's version of a page that was deleted elsewhere, as a new page with the same title. */
export async function buildRecreated(
  page: { id: string; meta: string | undefined; ours: string },
  key: CryptoKey,
  copyImage: CopyImage,
  now = new Date(),
): Promise<NewPage> {
  const opened = page.meta ? await openMeta(page.meta, key) : null;
  const meta = opened?.kind === 'page' ? opened : fallbackMeta(now);
  return buildPage({ ...meta, trashed_at: null }, page.ours, page.id, key, copyImage);
}
