import 'fake-indexeddb/auto';
import { openDB } from 'idb';
import { expect, it } from 'vitest';
import { clearLocalDb, listPageBodies, loadHisabRows, loadOutbox, loadPageRows, loadSnapshot } from './localDb';

it('adds the pages stores to a device that already has data, keeping that data', async () => {
  // As version 5 left it.
  const old = await openDB('vault-u1', 5, {
    upgrade(db) {
      db.createObjectStore('meta');
      for (const store of ['notes', 'canvases', 'canvasNodes', 'occurrences', 'tags', 'hisabRecords']) {
        db.createObjectStore(store, { keyPath: 'id' });
      }
      db.createObjectStore('outbox', { keyPath: 'seq', autoIncrement: true });
      db.createObjectStore('images', { keyPath: 'path' });
      db.createObjectStore('hisabConflicts', { keyPath: 'op_id' });
    },
  });
  await old.put('meta', '2026-12-26T00:00:00Z', 'server_time');
  await old.put('notes', { id: 'n1', title: 'v1:x' });
  await old.put('hisabRecords', { id: 'h1' });
  await old.put('outbox', { op_id: 'o1', type: 'update_note', payload: { id: 'n1' }, created_at: '' });
  old.close();

  expect((await loadSnapshot('u1'))?.notes).toMatchObject([{ id: 'n1' }]);
  expect(await loadHisabRows('u1')).toMatchObject([{ id: 'h1' }]);
  expect(await loadOutbox('u1')).toMatchObject([{ op_id: 'o1' }]);
  expect(await loadPageRows('u1')).toEqual([]);
  expect((await listPageBodies('u1')).size).toBe(0);
  await clearLocalDb('u1');
});
