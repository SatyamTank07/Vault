import { describe, expect, it } from 'vitest';
import { applyOp, coalesce, emptySnapshot, type QueuedOp } from './ops';

const op = (type: QueuedOp['type'], payload: QueuedOp['payload']): QueuedOp => ({
  op_id: crypto.randomUUID(),
  type,
  payload,
  created_at: '2026-12-04T00:00:00.000Z',
});

describe('coalesce for Hisab ops', () => {
  it('merges two puts of the same record, keeping the first base version', () => {
    const first = op('hisab_put', { id: 'r1', kind: 'entry', data: 'v1:a', base_version: 3 });
    const second = op('hisab_put', { id: 'r1', kind: 'entry', data: 'v1:b', base_version: 4 });
    expect(coalesce(first, second)?.payload).toEqual({ id: 'r1', kind: 'entry', data: 'v1:b', base_version: 3 });
  });

  it('gives the merged put the newer op id and time, keeping the first seq and base version', () => {
    const first = { ...op('hisab_put', { id: 'r1', kind: 'entry', data: 'v1:a', base_version: 3 }), seq: 7 };
    const second = {
      ...op('hisab_put', { id: 'r1', kind: 'entry', data: 'v1:b', base_version: 4 }),
      seq: 9,
      created_at: '2026-12-04T01:00:00.000Z',
    };
    const merged = coalesce(first, second);
    expect(merged?.op_id).toBe(second.op_id);
    expect(merged?.created_at).toBe(second.created_at);
    expect(merged?.seq).toBe(7);
    expect(merged?.payload.base_version).toBe(3);
    expect(merged?.payload.data).toBe('v1:b');
  });

  it('keeps puts of different records and deletes separate', () => {
    const put = op('hisab_put', { id: 'r1', kind: 'entry', data: 'v1:a', base_version: null });
    expect(coalesce(put, op('hisab_put', { id: 'r2', kind: 'entry', data: 'v1:b', base_version: null }))).toBeNull();
    expect(coalesce(put, op('hisab_delete', { id: 'r1', base_version: null }))).toBeNull();
  });
});

describe('applyOp for tags', () => {
  it('creates a tag and takes it off notes when deleted', () => {
    const view = emptySnapshot();
    applyOp(view, op('create_tag', { id: 't1', name: 'v1:a', color: 'green' }));
    applyOp(view, op('create_note', { id: 'n1', title: 'v1:t', tag_ids: ['t1'] }));
    applyOp(view, op('update_note', { id: 'n1', status: 'skipped' }));
    expect(view.notes[0]).toMatchObject({ tag_ids: ['t1'], status: 'skipped' });
    applyOp(view, op('delete_tag', { id: 't1' }));
    expect(view.tags).toEqual([]);
    expect(view.notes[0].tag_ids).toEqual([]);
  });
});

describe('applyOp for pinning', () => {
  it('pins a note without counting as an edit', () => {
    const view = emptySnapshot();
    applyOp(view, op('create_note', { id: 'n1', title: 'v1:t' }));
    applyOp(view, { ...op('update_note', { id: 'n1', pinned: true }), created_at: '2026-12-05T00:00:00.000Z' });
    expect(view.notes[0]).toMatchObject({ pinned: true, updated_at: '2026-12-04T00:00:00.000Z' });
  });
});
