import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeWorld, usesRealServer, type Device, type World } from './pages/testkit';

/**
 * Task and Hisab syncing between two devices. Only against a real local backend (see
 * pages/testkit.ts): the fake server knows nothing but pages.
 */
describe.skipIf(!usesRealServer)('Task and Hisab on two devices', () => {
  let world: World;
  let a: Device;
  let b: Device;

  beforeEach(async () => {
    world = await makeWorld();
    a = await world.device('A');
    b = await world.device('B');
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const addNote = async (device: Device, title: string, content: string) => {
    device.switchTo();
    const id = crypto.randomUUID();
    const sealed = await device.app.cryptoLib.encryptNote({ title, content }, world.key);
    await device.app.replica.enqueue('create_note', { id, ...sealed, canvas_only: false, tag_ids: [] });
    return id;
  };
  const editNote = async (device: Device, id: string, content: string) => {
    device.switchTo();
    const sealed = await device.app.cryptoLib.encryptNote({ title: 'Note', content }, world.key);
    await device.app.replica.enqueue('update_note', { id, content: sealed.content, referenced_uploads: [] });
  };
  const notes = async (device: Device) => {
    device.switchTo();
    const rows = device.app.replica.getView().notes;
    const opened = await Promise.all(rows.map((row) => device.app.cryptoLib.decryptNote(row, world.key)));
    return opened.map(({ note }) => `${note.title}: ${note.content}`).sort();
  };

  it('sends notes, edits and deletes across', async () => {
    const id = await addNote(a, 'Note', 'one');
    const gone = await addNote(a, 'Gone', 'x');
    await a.sync();
    await b.sync();
    await editNote(b, id, 'two');
    await b.app.replica.enqueue('delete_note', { id: gone });
    await b.sync();
    await a.sync();
    expect(await notes(a)).toEqual(['Note: two']);
    expect(await a.queue()).toEqual([]);
  });

  it('keeps both versions of a note edited on two devices', async () => {
    const id = await addNote(a, 'Note', 'one');
    await a.sync();
    await b.sync();
    await editNote(b, id, 'from B');
    await b.sync();
    await editNote(a, id, 'from A');
    await a.sync();
    await a.sync();
    await b.sync();
    for (const device of [a, b]) {
      const [first, copy, ...rest] = await notes(device);
      expect(rest).toEqual([]);
      expect(first).toMatch(/^Note \(conflicted copy .*\): from B$/);
      expect(copy).toBe('Note: from A');
    }
  });

  it('sends more notes than fit in one push, in order', async () => {
    for (let i = 0; i < 130; i++) await addNote(a, `Note ${String(i).padStart(3, '0')}`, 'x');
    await a.sync();
    await b.sync();
    expect((await notes(b)).length).toBe(130);
    expect(world.pushes.map((push) => push.types.length)).toEqual([100, 30]);
  });

  it('sends Hisab records across and keeps a conflict for the banner', async () => {
    a.switchTo();
    const id = crypto.randomUUID();
    const seal = (text: string) => a.app.cryptoLib.encryptText(text, world.key);
    await a.app.replica.enqueue('hisab_put', { id, kind: 'entry', data: await seal('one'), base_version: null });
    await a.app.replica.enqueue('hisab_put', { id, kind: 'entry', data: await seal('two'), base_version: null });
    expect(await a.queue()).toHaveLength(1);
    await a.sync();
    await b.sync();
    b.switchTo();
    const [row] = await b.app.db.loadHisabRows(world.userId);
    expect(await b.app.cryptoLib.decryptText(row.data, world.key)).toBe('two');
    await b.app.replica.enqueue('hisab_put', { id, kind: 'entry', data: await seal('B'), base_version: 1 });
    await b.sync();
    a.switchTo();
    await a.app.replica.enqueue('hisab_put', { id, kind: 'entry', data: await seal('A'), base_version: 1 });
    await a.sync();
    expect(await a.app.db.loadHisabConflicts(world.userId)).toHaveLength(1);
    expect(await a.queue()).toEqual([]);
  });

  it('syncs notes, Hisab and pages from the same queue', async () => {
    const note = await addNote(a, 'Note', 'one');
    const picture = await a.addImage(note, 'picture');
    const page = await a.app.store.createPage('doc', { title: 'Plan' });
    await a.write(page, '<p>one</p>');
    await a.app.replica.enqueue('hisab_put', {
      id: crypto.randomUUID(), kind: 'entry', data: await a.app.cryptoLib.encryptText('x', world.key), base_version: null,
    });
    await a.sync();
    await b.sync();
    expect(await a.queue()).toEqual([]);
    expect(await notes(b)).toEqual(['Note: one']);
    expect(await b.image(picture)).toBe('picture');
    expect((await b.read(page)).html).toBe('<p>one</p>');
    expect(await b.app.db.loadHisabRows(world.userId)).toHaveLength(1);
  });
});
