import { beforeAll, describe, expect, it, vi } from 'vitest';
import { decryptCompressed, encryptCompressed, encryptText } from '../crypto';
import { coalesce, mergeTarget, type QueuedOp } from '../ops';
import { referencedUploads } from '../api';
import { mergeMeta } from './conflicts';
import { parseBody, parseMeta, type PageMeta } from './types';

const page: PageMeta = {
  kind: 'page', type: 'doc', title: 'Plan', folder_id: null, tag_ids: [], pinned: false, trashed_at: null,
  created_at: '2026-12-27T00:00:00.000Z', conflict_of: null,
};
const op = (type: QueuedOp['type'], payload: QueuedOp['payload'], local?: QueuedOp['local']): QueuedOp => ({
  op_id: crypto.randomUUID(), type, payload, created_at: '2026-12-27T00:00:00.000Z', local,
});

describe('compressed encryption', () => {
  let key: CryptoKey;
  const newKey = () => crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  beforeAll(async () => {
    vi.stubGlobal('window', globalThis);
    key = await newKey();
  });

  it('gives back exactly what went in', async () => {
    for (const text of ['', 'plain', 'नमस्ते ₹1,200 🎉', '<p>row</p>'.repeat(50_000)]) {
      const sealed = await encryptCompressed(text, key);
      expect(sealed.startsWith('v1z:')).toBe(true);
      expect(await decryptCompressed(sealed, key)).toBe(text);
    }
  });

  it('makes repetitive content much smaller', async () => {
    const text = '{"r":1,"c":2,"v":{"v":100,"m":"100"}}'.repeat(10_000);
    expect((await encryptCompressed(text, key)).length).toBeLessThan(text.length / 20);
  });

  it('refuses the wrong key, damaged text and other formats', async () => {
    const sealed = await encryptCompressed('secret', key);
    await expect(decryptCompressed(sealed, await newKey())).rejects.toThrow();
    await expect(decryptCompressed(`${sealed.slice(0, -8)}AAAAAAA=`, key)).rejects.toThrow();
    await expect(decryptCompressed('plain text', key)).rejects.toThrow();
    await expect(decryptCompressed(await encryptText('x', key), key)).rejects.toThrow();
  });
});

describe('page details', () => {
  it('fills in what is missing and rejects what it does not know', () => {
    expect(parseMeta({ kind: 'page', type: 'doc', title: 'Plan', created_at: page.created_at })).toEqual(page);
    expect(parseMeta({ kind: 'folder', name: 'Work', created_at: '' })).toEqual({ kind: 'folder', name: 'Work', created_at: '' });
    for (const bad of [null, 'x', [], {}, { kind: 'page' }, { kind: 'page', type: 'video' }]) expect(parseMeta(bad)).toBeNull();
    for (const bad of [null, {}, { v: 2, type: 'doc', content: '' }, { v: 1, type: 'doc' }]) expect(parseBody(bad)).toBeNull();
  });

  it('keeps fields a newer version of Vault may add', () => {
    expect(parseMeta({ ...page, icon: 'star' })).toMatchObject({ icon: 'star' });
  });

  it('re-applies only the changed fields, in order', () => {
    const theirs = { ...page, title: 'Theirs', pinned: true, tag_ids: ['t1'] };
    expect(
      mergeMeta(theirs, [
        { meta: { ...page, title: 'First' }, fields: ['title'] },
        { meta: { ...page, title: 'Second', folder_id: 'f1' }, fields: ['title', 'folder_id'] },
      ]),
    ).toEqual({ ...theirs, title: 'Second', folder_id: 'f1' });
    expect(mergeMeta(theirs, [{ meta: page, fields: null }])).toEqual(page);
  });
});

describe('queueing page changes', () => {
  const meta = (id: string, value: string, base: number | null, fields: string[] | null) =>
    op('page_meta', { id, meta: value, base_version: base }, { fields });

  it('finds the page\'s own queued change, past its content and images', () => {
    const queue = [meta('p1', 'v1:a', 1, ['title']), op('page_body', { id: 'p1' }), op('upload', { note_id: 'p1' }), meta('p2', 'v1:x', 1, null)];
    expect(mergeTarget(queue, meta('p1', 'v1:b', 1, ['pinned']))).toBe(0);
    expect(mergeTarget([...queue, op('page_delete', { id: 'p1' })], meta('p1', 'v1:b', 1, null))).toBe(-1);
    expect(mergeTarget(queue, op('update_note', { id: 'n1' }))).toBe(3);
  });

  it('merges two changes, keeping the base version and both field names', () => {
    const next = meta('p1', 'v1:b', 4, ['pinned', 'title']);
    const merged = coalesce({ ...meta('p1', 'v1:a', 3, ['title']), seq: 7 }, next)!;
    expect(merged).toMatchObject({ seq: 7, op_id: next.op_id, payload: { meta: 'v1:b', base_version: 3 }, local: { fields: ['title', 'pinned'] } });
    expect(coalesce(meta('p1', 'v1:a', null, null), next)?.local?.fields).toBeNull();
  });
});

it('finds image links in HTML and in JSON holding HTML', () => {
  const html = '<img src="/api/uploads/p1/a.enc"><img src="/api/uploads/p2/b.enc">';
  expect(referencedUploads(html, 'p1')).toEqual(['a.enc']);
  expect(referencedUploads(JSON.stringify({ content: html }), 'p1')).toEqual(['a.enc']);
});
