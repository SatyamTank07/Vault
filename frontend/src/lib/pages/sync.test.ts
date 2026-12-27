import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeWorld, type Device, type World } from './testkit';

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

/** A page made on A that both devices have. */
async function shared(title = 'Plan', html = '<p>one</p>') {
  a.switchTo();
  const id = await a.app.store.createPage('doc', { title });
  await a.write(id, html);
  await a.sync();
  await b.sync();
  return id;
}

const update = async (device: Device, id: string, patch: Parameters<Device['app']['store']['updatePage']>[1]) => {
  device.switchTo();
  await device.app.store.updatePage(id, patch);
};

describe('pages on two devices', () => {
  it('sends a page with its folder, details and content to the other device', async () => {
    a.switchTo();
    const folder = await a.app.store.createFolder('Work');
    const id = await a.app.store.createPage('doc', { title: 'Plan', folder_id: folder, tag_ids: ['t1'] });
    expect(a.page(id)?.content).toBe('empty');
    await a.write(id, '<p>one</p>');
    await a.sync();
    await b.sync();
    expect(b.page(id)).toMatchObject({ title: 'Plan', folder_id: folder, tag_ids: ['t1'], content: 'stored' });
    expect(b.page(id)?.edited_at).toBe(a.page(id)?.edited_at);
    expect(b.app.store.getPages().folders.get(folder)?.name).toBe('Work');
    expect((await b.read(id)).html).toBe('<p>one</p>');
    expect(await a.queue()).toEqual([]);
  });

  it('keeps pages when their folder is deleted', async () => {
    const id = await shared();
    a.switchTo();
    const folder = await a.app.store.createFolder('Work');
    await update(a, id, { folder_id: folder });
    await a.app.store.deleteFolder(folder);
    await a.sync();
    await b.sync();
    expect(b.app.store.getPages().folders.size).toBe(0);
    expect(b.page(id)?.title).toBe('Plan');
  });

  it('works offline, survives a restart and syncs later', async () => {
    a.setOnline(false);
    a.switchTo();
    const id = await a.app.store.createPage('doc', { title: 'Offline' });
    await a.write(id, '<p>1</p>');
    await a.restart();
    expect(a.page(id)).toMatchObject({ title: 'Offline', content: 'stored' });
    expect((await a.read(id)).html).toBe('<p>1</p>');
    a.setOnline(true);
    await a.sync();
    await b.sync();
    expect((await b.read(id)).html).toBe('<p>1</p>');
  });

  it('does not download its own content again', async () => {
    const id = await shared();
    const { held } = await a.read(id);
    await a.sync();
    expect((await a.read(id)).held).toEqual({ rev: held.rev, version: 1 });
  });
});

describe('queueing', () => {
  it('holds one content change and one details change per page, however many saves', async () => {
    a.switchTo();
    const id = await a.app.store.createPage('doc', { title: 'One' });
    const other = await a.app.store.createPage('doc', { title: 'Other' });
    for (const n of [1, 2, 3]) {
      await a.write(id, `<p>${n}</p>`);
      await a.write(other, `<p>${n}</p>`);
      await update(a, id, { title: `One ${n}` });
    }
    const queue = await a.queue();
    expect(queue.map((op) => op.type).sort()).toEqual(['page_body', 'page_body', 'page_meta', 'page_meta']);
    expect(JSON.stringify(queue)).not.toContain('v1z:');
    await a.sync();
    await b.sync();
    expect(b.page(id)?.title).toBe('One 3');
    expect((await b.read(id)).html).toBe('<p>3</p>');
    expect((await b.read(other)).html).toBe('<p>3</p>');
  });

  it('keeps an edit made while the one before it is being sent', async () => {
    const id = await shared();
    await a.write(id, '<p>two</p>');
    a.whilePushing(async () => {
      await a.write(id, '<p>three</p>');
      await a.app.store.updatePage(id, { title: 'Renamed' });
    });
    await a.sync();
    await a.sync();
    await b.sync();
    expect((await b.read(id)).html).toBe('<p>three</p>');
    expect(b.page(id)?.title).toBe('Renamed');
    expect(b.pages()).toHaveLength(1);
    expect(await a.queue()).toEqual([]);
  });

  it('copes when the answer to a push is lost', async () => {
    const id = await shared();
    await a.write(id, '<p>two</p>');
    a.loseNextAnswer();
    await a.sync();
    expect(await a.queue()).toHaveLength(1);
    await a.sync();
    expect(await a.queue()).toEqual([]);
    await b.sync();
    expect((await b.read(id)).html).toBe('<p>two</p>');
    expect((await a.read(id)).html).toBe('<p>two</p>');
    expect(b.pages()).toHaveLength(1);
  });

  it('splits large pages over several pushes', async () => {
    a.switchTo();
    const noise = () => {
      const bytes = crypto.getRandomValues(new Uint8Array(65536));
      return Array.from(bytes, (byte) => byte.toString(36)).join('');
    };
    // Random text barely compresses, so each page is about 3 MB sealed.
    const ids: string[] = [];
    for (let i = 0; i < 4; i++) {
      const id = await a.app.store.createPage('doc', { title: `Big ${i}` });
      await a.write(id, Array.from({ length: 28 }, noise).join(''));
      ids.push(id);
    }
    await a.sync();
    const sent = world.pushes.filter((push) => push.types.includes('page_body'));
    expect(sent.length).toBeGreaterThan(1);
    expect(Math.max(...sent.map((push) => push.bytes))).toBeLessThan(8.5 * 1024 * 1024);
    expect(await a.queue()).toEqual([]);
    await b.sync();
    expect(ids.map((id) => b.page(id)?.content)).toEqual(['stored', 'stored', 'stored', 'stored']);
  }, 60_000);

  it('refuses content over the limit and leaves the last saved version alone', async () => {
    const id = await shared();
    const bytes = new Uint8Array(9 * 1024 * 1024);
    for (let i = 0; i < bytes.length; i += 65536) crypto.getRandomValues(bytes.subarray(i, i + 65536));
    const huge = new TextDecoder('latin1').decode(bytes);
    await expect(a.write(id, huge)).rejects.toThrow('too large');
    expect((await a.read(id)).html).toBe('<p>one</p>');
    expect(await a.queue()).toEqual([]);
  }, 60_000);
});

describe('details changed on both devices', () => {
  it('keeps a rename from one and a pin from the other', async () => {
    const id = await shared();
    await update(b, id, { title: 'From B' });
    await b.sync();
    await update(a, id, { pinned: true });
    await a.sync();
    await b.sync();
    for (const device of [a, b]) expect(device.page(id)).toMatchObject({ title: 'From B', pinned: true });
    expect(a.conflicts).toEqual([]);
  });

  it('lets the later sync win when both changed the same thing', async () => {
    const id = await shared();
    await update(b, id, { title: 'From B', pinned: true });
    await b.sync();
    await update(a, id, { title: 'From A' });
    await a.sync();
    await b.sync();
    for (const device of [a, b]) expect(device.page(id)).toMatchObject({ title: 'From A', pinned: true });
  });

  it('includes a change made while the conflict was being found', async () => {
    const id = await shared();
    await update(b, id, { tag_ids: ['t9'] });
    await b.sync();
    await update(a, id, { title: 'First' });
    a.whilePushing(() => a.app.store.updatePage(id, { title: 'Second', pinned: true }));
    await a.sync();
    await a.sync();
    await b.sync();
    for (const device of [a, b]) {
      expect(device.page(id)).toMatchObject({ title: 'Second', pinned: true, tag_ids: ['t9'] });
    }
  });

  it('never mixes details with content', async () => {
    const id = await shared();
    await update(b, id, { title: 'From B' });
    await b.sync();
    await a.write(id, '<p>from A</p>');
    await a.sync();
    await b.sync();
    expect(b.page(id)?.title).toBe('From B');
    expect((await b.read(id)).html).toBe('<p>from A</p>');
    expect(b.pages()).toHaveLength(1);
  });
});

describe('content changed on both devices', () => {
  it('keeps both versions, each with its own images', async () => {
    const id = await shared();
    const picture = await b.addImage(id, 'picture');
    await b.write(id, `<p>from B</p><img src="${picture}">`);
    await b.sync();
    await a.write(id, '<p>from A</p>');
    await a.sync();
    await b.sync();

    for (const device of [a, b]) {
      expect((await device.read(id)).html).toBe('<p>from A</p>');
      const copy = device.pages().find((page) => page.conflict_of === id)!;
      expect(copy.title).toMatch(/^Plan \(conflicted copy \d{4}-\d\d-\d\d\)$/);
      const html = (await device.read(copy.id)).html!;
      expect(html).toContain('<p>from B</p>');
      expect(html).not.toContain(id);
      const path = /src="([^"]+)"/.exec(html)![1];
      expect(path).toContain(copy.id);
      expect(await device.image(path)).toBe('picture');
      expect(device.pages()).toHaveLength(2);
    }
    expect(a.conflicts).toMatchObject([{ kind: 'copy', id }]);
    expect(await a.queue()).toEqual([]);
  });

  it('notices a change that arrived while the page was being edited', async () => {
    const id = await shared();
    const editing = await a.read(id);
    await b.write(id, '<p>from B</p>');
    await b.sync();
    await a.sync();
    expect((await a.read(id)).html).toBe('<p>from B</p>');
    // The editor still holds the version it opened, so this must not silently replace B's.
    await a.write(id, '<p>from A</p>', editing.held);
    await a.sync();
    expect((await a.read(id)).html).toBe('<p>from A</p>');
    const copy = a.pages().find((page) => page.conflict_of === id)!;
    expect((await a.read(copy.id)).html).toBe('<p>from B</p>');
  });

  it('does not let a download replace an edit made while it was arriving', async () => {
    const id = await shared();
    const editing = await a.read(id);
    await b.write(id, '<p>from B</p>');
    await b.sync();
    a.whileDownloading(() => a.write(id, '<p>from A</p>', editing.held));
    await a.sync();
    expect((await a.read(id)).html).toBe('<p>from A</p>');
    await a.sync();
    await b.sync();
    expect((await b.read(id)).html).toBe('<p>from A</p>');
    const copy = b.pages().find((page) => page.conflict_of === id)!;
    expect((await b.read(copy.id)).html).toBe('<p>from B</p>');
  });

  it('makes one copy when editing carries on during the conflict', async () => {
    const id = await shared();
    await b.write(id, '<p>from B</p>');
    await b.sync();
    const held = await a.write(id, '<p>A1</p>');
    a.whilePushing(() => a.write(id, '<p>A2</p>', held));
    await a.sync();
    await a.sync();
    await b.sync();
    expect(b.pages()).toHaveLength(2);
    expect((await b.read(id)).html).toBe('<p>A2</p>');
  });

  it('makes no copy when both saved the same thing', async () => {
    const id = await shared();
    await b.write(id, '<p>same</p>');
    await b.sync();
    await a.write(id, '<p>same</p>');
    await a.sync();
    expect(a.pages()).toHaveLength(1);
    expect(await a.queue()).toEqual([]);
  });

  it('puts back an image the other device had removed', async () => {
    const id = await shared();
    const picture = await a.addImage(id, 'picture');
    await a.write(id, `<img src="${picture}">`);
    await a.sync();
    await b.sync();
    const editing = await a.read(id);
    await b.write(id, '<p>no picture</p>');
    await b.sync();
    await a.write(id, `<img src="${picture}"><p>caption</p>`, editing.held);
    await a.sync();
    const c = await world.device('C');
    expect(await c.image(picture)).toBe('picture');
  });

  it('waits while the vault is locked', async () => {
    const id = await shared();
    await b.write(id, '<p>from B</p>');
    await b.sync();
    await a.write(id, '<p>from A</p>');
    a.app.cryptoLib.setActiveVaultKey(null);
    await a.sync();
    expect(await a.queue()).toHaveLength(1);
    a.app.cryptoLib.setActiveVaultKey(world.key);
    await a.sync();
    await b.sync();
    expect(b.pages()).toHaveLength(2);
    expect((await b.read(id)).html).toBe('<p>from A</p>');
  });
});

describe('trash and deleting', () => {
  it('keeps an edit made on a page trashed elsewhere, in the trash', async () => {
    const id = await shared();
    b.switchTo();
    await b.app.store.trashPage(id);
    await b.sync();
    await a.write(id, '<p>edited</p>');
    await a.sync();
    expect(a.page(id)?.trashed_at).toBeTruthy();
    expect((await a.read(id)).html).toBe('<p>edited</p>');
    a.switchTo();
    await a.app.store.restorePage(id);
    await a.sync();
    await b.sync();
    expect(b.page(id)?.trashed_at).toBeNull();
    expect((await b.read(id)).html).toBe('<p>edited</p>');
  });

  it('removes a deleted page and its content everywhere', async () => {
    const id = await shared();
    a.switchTo();
    await a.app.store.deleteForever(id);
    expect(a.pages()).toEqual([]);
    await a.sync();
    await b.sync();
    expect(b.pages()).toEqual([]);
    b.switchTo();
    expect(await b.app.db.getPageBody(world.userId, id)).toBeUndefined();
  });

  it('does not delete a page that was changed elsewhere', async () => {
    const id = await shared();
    await b.write(id, '<p>newer</p>');
    await b.sync();
    a.switchTo();
    await a.app.store.deleteForever(id);
    await a.sync();
    expect(a.conflicts).toEqual([{ kind: 'kept', id }]);
    expect((await a.read(id)).html).toBe('<p>newer</p>');
  });

  it('brings back a page deleted elsewhere if it was being edited here', async () => {
    const id = await shared();
    const picture = await a.addImage(id, 'picture');
    await a.write(id, `<img src="${picture}">`);
    await a.sync();
    await b.sync();
    const editing = await a.read(id);
    b.switchTo();
    await b.app.store.deleteForever(id);
    await b.sync();
    await a.write(id, `<p>edited</p><img src="${picture}">`, editing.held);
    await update(a, id, { title: 'Plan 2' });
    await a.sync();
    await b.sync();

    for (const device of [a, b]) {
      const [page, ...rest] = device.pages();
      expect(rest).toEqual([]);
      expect(page.id).not.toBe(id);
      const html = (await device.read(page.id)).html!;
      expect(html).toContain('<p>edited</p>');
      expect(html).not.toContain(id);
      expect(await device.image(/src="([^"]+)"/.exec(html)![1])).toBe('picture');
    }
    expect(a.conflicts).toMatchObject([{ kind: 'recreated', id }]);
    expect(await a.queue()).toEqual([]);
  });

  it('drops a rename of a page deleted elsewhere', async () => {
    const id = await shared();
    b.switchTo();
    await b.app.store.deleteForever(id);
    await b.sync();
    await update(a, id, { title: 'Too late' });
    await a.sync();
    expect(a.pages()).toEqual([]);
    expect(await a.queue()).toEqual([]);
  });

  it('sends nothing for a page made and deleted offline', async () => {
    a.setOnline(false);
    a.switchTo();
    const id = await a.app.store.createPage('doc', { title: 'Oops' });
    await a.addImage(id, 'picture');
    await a.write(id, '<p>x</p>');
    await a.app.store.deleteForever(id);
    expect((await a.queue()).map((op) => op.type)).toEqual(['page_delete']);
    a.setOnline(true);
    await a.sync();
    await b.sync();
    expect(b.pages()).toEqual([]);
  });

  it('empties the trash after 30 days, but not what was restored elsewhere', async () => {
    const days = (n: number) => new Date(Date.now() - n * 24 * 60 * 60 * 1000).toISOString();
    const old = await shared('Old');
    const recent = await shared('Recent');
    const restored = await shared('Restored');
    await update(a, old, { trashed_at: days(31) });
    await update(a, recent, { trashed_at: days(29) });
    await update(a, restored, { trashed_at: days(31) });
    await a.sync();
    await b.sync();
    // B has done its check for this session, so only the restored one changes.
    await update(b, restored, { trashed_at: null });
    await b.sync();
    expect(b.pages()).toHaveLength(3);
    await b.restart();
    await b.sync();
    const c = await world.device('C');
    expect(c.pages().map((page) => page.title).sort()).toEqual(['Recent', 'Restored']);
  });
});
