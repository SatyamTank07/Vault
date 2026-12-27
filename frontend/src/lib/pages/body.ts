import { decryptCompressed, encryptCompressed, getActiveVaultKey } from '../crypto';
import type { HeldBody } from '../localDb';
import { readPageContent, savePageContent } from '../replica';
import { sealMeta } from './conflicts';
import { PAGE_MAX_BODY, parseBody, type PageBody, type PageMeta } from './types';

/** The content is over the server's limit, so it was not saved. */
export class PageTooLargeError extends Error {
  readonly size: number;
  constructor(size: number) {
    super('Page is too large to save.');
    this.size = size;
  }
}

export interface OpenedBody {
  /** Null for a page never written to. */
  body: PageBody | null;
  /** Pass to saveBody, so a change made elsewhere since then is noticed. */
  held: HeldBody;
  /** Length of the ciphertext, which is what the limit counts. */
  size: number;
}

export const NOT_WRITTEN: OpenedBody = { body: null, held: { rev: null, version: 0 }, size: 0 };

/** Read a page's content. Null when it isn't on this device and can't be downloaded now. */
export async function loadBody(id: string): Promise<OpenedBody | null> {
  const key = getActiveVaultKey();
  if (!key) throw new Error('Vault is locked.');
  const stored = await readPageContent(id);
  if (!stored) return null;
  const body = parseBody(JSON.parse(await decryptCompressed(stored.body, key)));
  if (!body) throw new Error('Unknown page format.');
  return { body, held: { rev: stored.rev, version: stored.body_version }, size: stored.body.length };
}

/**
 * Save a page's content on this device and queue it for the server.
 * `uploads`: the page's image files to keep (see referencedUploads).
 */
export async function saveBody(
  id: string,
  meta: PageMeta,
  body: PageBody,
  held: HeldBody,
  uploads: string[],
): Promise<{ held: HeldBody; size: number }> {
  const key = getActiveVaultKey();
  if (!key) throw new Error('Vault is locked.');
  const [sealed, sealedMeta] = await Promise.all([encryptCompressed(JSON.stringify(body), key), sealMeta(meta, key)]);
  if (sealed.length > PAGE_MAX_BODY) throw new PageTooLargeError(sealed.length);
  const rev = await savePageContent(id, sealed, {
    held,
    meta: sealedMeta,
    editedAt: new Date().toISOString(),
    uploads,
  });
  return { held: { rev, version: held.version }, size: sealed.length };
}
