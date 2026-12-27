// Tags are shared by every note view. Names are encrypted like note titles, so they are
// decrypted here; every change goes through the outbox like any other edit.
import { useEffect, useMemo, useState } from 'react';
import { decryptText, encryptText, getActiveVaultKey } from './crypto';
import { enqueue, useReplica } from './replica';

export const TAG_COLORS = ['blue', 'green', 'amber', 'red', 'violet', 'slate'] as const;

export interface Tag {
  id: string;
  name: string;
  color: string;
}

/** Ciphertext → name, so a card per note doesn't decrypt the same tags again. */
const names = new Map<string, string>();

/** The user's tags, decrypted and sorted by name. */
export function useTags(): Tag[] {
  const rows = useReplica()?.tags;
  const [decrypted, setDecrypted] = useState(0);

  useEffect(() => {
    const key = getActiveVaultKey();
    const missing = rows?.filter((row) => !names.has(row.name)) ?? [];
    if (!key || missing.length === 0) return;
    void Promise.all(
      missing.map(async (row) => {
        try {
          names.set(row.name, await decryptText(row.name, key));
        } catch {
          names.set(row.name, 'Unreadable tag');
        }
      }),
    ).then(() => setDecrypted((n) => n + 1));
  }, [rows]);

  return useMemo(
    () =>
      (rows ?? [])
        .filter((row) => names.has(row.name))
        .map((row) => ({ id: row.id, color: row.color, name: names.get(row.name)! }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    // `decrypted` re-runs this once new names are in the cache.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rows, decrypted],
  );
}

async function sealName(name: string): Promise<string> {
  const key = getActiveVaultKey();
  if (!key) throw new Error('Vault is locked');
  const sealed = await encryptText(name, key);
  names.set(sealed, name);
  return sealed;
}

/** Create a tag and return its id. Colours are handed out in turn. */
export async function createTag(name: string, existing: Tag[]): Promise<string> {
  const id = crypto.randomUUID();
  const color = TAG_COLORS[existing.length % TAG_COLORS.length];
  await enqueue('create_tag', { id, name: await sealName(name), color });
  return id;
}

export async function renameTag(id: string, name: string): Promise<void> {
  await enqueue('update_tag', { id, name: await sealName(name) });
}

export async function recolorTag(id: string, color: string): Promise<void> {
  await enqueue('update_tag', { id, color });
}

export async function deleteTag(id: string): Promise<void> {
  await enqueue('delete_tag', { id });
}
