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

async function shared(html = '<p>one</p>') {
  a.switchTo();
  const id = await a.app.store.createPage('doc', { title: 'Plan' });
  await a.write(id, html);
  await a.sync();
  await b.sync();
  return id;
}

/** A page open in the editor, whose screen content the test sets. */
async function edit(device: Device, id: string) {
  device.switchTo();
  const { session, content } = (await device.app.session.PageSession.open(id))!;
  const screen = { html: (content as string | undefined) ?? '' };
  session.attach({ read: () => screen.html });
  return {
    session,
    screen,
    type(html: string) {
      screen.html = html;
      session.changed();
    },
    /** What the editor does when the stored content changes. */
    async refresh() {
      device.switchTo();
      const next = await session.takeRemoteChange();
      if (next) screen.html = next.content as string;
      return next !== null;
    },
  };
}

/** Let the save timer fire and the save finish. */
async function wait(device: Device, ms: number) {
  device.switchTo();
  await vi.advanceTimersByTimeAsync(ms);
  await device.settle();
}

describe('an open page', () => {
  it('saves a moment after typing stops', async () => {
    const id = await shared();
    const editor = await edit(a, id);
    editor.type('<p>two</p>');
    expect(editor.session.getState().save).toBe('unsaved');
    await wait(a, 1000);
    editor.type('<p>two!</p>');
    await wait(a, 1000);
    expect((await a.read(id)).html).toBe('<p>one</p>');
    await wait(a, 600);
    expect((await a.read(id)).html).toBe('<p>two!</p>');
    expect(editor.session.getState().save).toBe('saved');
  });

  it('saves what is left when it closes', async () => {
    const id = await shared();
    const editor = await edit(a, id);
    editor.type('<p>last words</p>');
    const closed = editor.session.close();
    // The editor is gone by now.
    editor.screen.html = '';
    await closed;
    await a.settle();
    expect((await a.read(id)).html).toBe('<p>last words</p>');
  });

  it('writes nothing when nothing was changed', async () => {
    const id = await shared();
    const editor = await edit(a, id);
    await editor.session.close();
    expect(await a.queue()).toEqual([]);
  });

  it('saves a page that was never written to', async () => {
    a.switchTo();
    const id = await a.app.store.createPage('doc');
    const editor = await edit(a, id);
    editor.type('<p>first</p>');
    await wait(a, 1600);
    await a.sync();
    await b.sync();
    expect((await b.read(id)).html).toBe('<p>first</p>');
  });

  it('shows what another device saved, and builds on it', async () => {
    const id = await shared();
    const editor = await edit(a, id);
    await b.write(id, '<p>from B</p>');
    await b.sync();
    await a.sync();
    expect(await editor.refresh()).toBe(true);
    expect(editor.screen.html).toBe('<p>from B</p>');
    editor.type('<p>from B and A</p>');
    await wait(a, 1600);
    await a.sync();
    expect(a.conflicts).toEqual([]);
    expect(a.pages()).toHaveLength(1);
  });

  it('is not disturbed by its own saves', async () => {
    const id = await shared();
    const editor = await edit(a, id);
    editor.type('<p>two</p>');
    await wait(a, 1600);
    await a.sync();
    expect(await editor.refresh()).toBe(false);
  });

  it('keeps both versions when it has unsaved changes', async () => {
    const id = await shared();
    const editor = await edit(a, id);
    editor.type('<p>from A</p>');
    await b.write(id, '<p>from B</p>');
    await b.sync();
    a.switchTo();
    await a.app.replica.sync();
    await a.settle();
    expect(await editor.refresh()).toBe(false);
    a.switchTo();
    await editor.session.flush();
    await a.sync();
    await a.sync();
    expect((await a.read(id)).html).toBe('<p>from A</p>');
    const copy = a.pages().find((page) => page.conflict_of === id)!;
    expect((await a.read(copy.id)).html).toBe('<p>from B</p>');
  });

  it('comes back as a new page when it was deleted elsewhere while being edited', async () => {
    const id = await shared();
    const editor = await edit(a, id);
    editor.type('<p>still working</p>');
    b.switchTo();
    await b.app.store.deleteForever(id);
    await b.sync();
    await a.sync();
    expect(a.page(id)).toBeUndefined();
    a.switchTo();
    await editor.session.close();
    await a.sync();
    await a.sync();
    expect(a.pages()).toHaveLength(1);
    expect(a.pages()[0].title).toBe('Plan');
    expect((await a.read(a.pages()[0].id)).html).toBe('<p>still working</p>');
  });

  it('keeps a removed image until the page closes, so Undo can bring it back', async () => {
    const id = await shared();
    const path = await a.addImage(id, 'pixels');
    const editor = await edit(a, id);
    editor.type(`<img src="${path}">`);
    await wait(a, 1600);
    editor.type('<p>gone</p>');
    await wait(a, 1600);
    const uploads = async () => (await a.queue()).findLast((op) => op.type === 'page_body')?.payload.referenced_uploads;
    expect(await uploads()).toEqual([path.split('/').at(-1)]);
    a.switchTo();
    await editor.session.close();
    await a.settle();
    expect(await uploads()).toEqual([]);
  });

  it('says so when the page is too large, and recovers once it is smaller', async () => {
    const id = await shared();
    const editor = await edit(a, id);
    const noise = () => Array.from(crypto.getRandomValues(new Uint8Array(65_536)), (n) => n.toString(16).padStart(2, '0')).join('');
    editor.type(Array.from({ length: 160 }, noise).join(''));
    a.switchTo();
    await editor.session.flush();
    expect(editor.session.getState().save).toBe('too-large');
    expect((await a.read(id)).html).toBe('<p>one</p>');
    editor.type('<p>small</p>');
    await editor.session.flush();
    expect(editor.session.getState().save).toBe('saved');
  }, 20_000);
});
