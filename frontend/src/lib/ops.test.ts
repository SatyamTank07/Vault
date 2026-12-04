import { describe, expect, it } from 'vitest';
import { coalesce, type QueuedOp } from './ops';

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
    expect(coalesce(first, second)?.op_id).toBe(first.op_id);
  });

  it('keeps puts of different records and deletes separate', () => {
    const put = op('hisab_put', { id: 'r1', kind: 'entry', data: 'v1:a', base_version: null });
    expect(coalesce(put, op('hisab_put', { id: 'r2', kind: 'entry', data: 'v1:b', base_version: null }))).toBeNull();
    expect(coalesce(put, op('hisab_delete', { id: 'r1', base_version: null }))).toBeNull();
  });
});
