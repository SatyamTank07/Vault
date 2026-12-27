import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { vi } from 'vitest';

/**
 * Two or more devices in one process, for sync tests: each has its own copy of the app's modules,
 * IndexedDB and localStorage. They take turns (`device.switchTo()`), since browser globals are shared.
 *
 * They talk to FakeServer, or to a real local backend when VITE_TEST_USERS is set to a list of
 * "<user id>:<token>" (one fresh user per test):
 *   VITE_TEST_USERS=... npx vitest run src/lib/pages/sync.test.ts
 */

interface Row {
  id: string;
  meta: string;
  meta_version: number;
  meta_writer: string;
  body: string | null;
  body_version: number;
  body_writer: string | null;
  edited_at: string | null;
  deleted: boolean;
  seq: number;
}

interface Op {
  op_id: string;
  type: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  payload: any;
}

/** The page rules of backend/crud.py (_write_page), in memory. */
export class FakeServer {
  rows = new Map<string, Row>();
  files = new Map<string, ArrayBuffer>();
  applied = new Map<string, string>();
  seq = 0;

  private out(row: Row) {
    const { id, meta, meta_version, body_version, edited_at, deleted, seq } = row;
    return { id, meta, meta_version, body_version, edited_at, deleted, seq };
  }

  private prune(id: string, keep: string[]) {
    for (const path of [...this.files.keys()]) {
      const [, , , folder, name] = path.split('/');
      if (folder === id && !keep.includes(name)) this.files.delete(path);
    }
  }

  private write(client: string, { type, payload: p }: Op) {
    let row = this.rows.get(p.id);
    if (!row) {
      if (type === 'page_delete') return { result: 'applied' };
      if (type === 'page_body') return { result: 'not_found' };
      row = {
        id: p.id, meta: p.meta, meta_version: 1, meta_writer: client, body: null, body_version: 0,
        body_writer: null, edited_at: null, deleted: false, seq: ++this.seq,
      };
      this.rows.set(p.id, row);
      return { result: 'applied', page: this.out(row) };
    }
    if (type === 'page_delete' && row.deleted) return { result: 'applied', page: this.out(row) };
    const metaStale = (base: unknown) => row.meta_writer !== client && row.meta_version !== base;
    const bodyStale = (base: unknown) => row.body_writer !== client && row.body_version !== 0 && row.body_version !== base;
    const stale =
      type === 'page_meta' ? metaStale(p.base_version)
      : type === 'page_body' ? bodyStale(p.base_version)
      : metaStale(p.base_meta_version) || bodyStale(p.base_body_version);
    if (row.deleted || stale) return { result: 'conflict', page: this.out(row) };
    if (type === 'page_body') {
      if (p.body.length > 10 * 1024 * 1024) return { result: 'error', detail: 'too large' };
      Object.assign(row, { body: p.body, body_version: row.body_version + 1, body_writer: client, edited_at: p.edited_at });
      if (p.referenced_uploads) this.prune(p.id, p.referenced_uploads);
    } else {
      const gone = type === 'page_delete';
      Object.assign(row, { meta: gone ? '' : p.meta, meta_version: row.meta_version + 1, meta_writer: client });
      if (gone) {
        Object.assign(row, { body: null, deleted: true });
        this.prune(p.id, []);
      }
    }
    row.seq = ++this.seq;
    return { result: 'applied', page: this.out(row) };
  }

  async handle(url: URL, init: RequestInit): Promise<Response> {
    const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status });
    const path = url.pathname;
    if (path === '/api/sync/push') {
      const { client_id, ops } = JSON.parse(init.body as string) as { client_id: string; ops: Op[] };
      const results = ops.map((op) => {
        const before = this.applied.get(op.op_id);
        if (before) return { op_id: op.op_id, result: before };
        const outcome = op.type.startsWith('page_') ? this.write(client_id, op) : { result: 'applied' };
        if (outcome.result !== 'conflict') this.applied.set(op.op_id, outcome.result);
        return { op_id: op.op_id, ...outcome };
      });
      return json({ results });
    }
    if (path === '/api/sync/snapshot') {
      return json({
        server_time: new Date().toISOString(), notes: [], canvases: [], canvas_nodes: [], occurrences: [], tags: [],
        uploads: [...this.files.keys()],
      });
    }
    if (path === '/api/hisab/changes') return json({ records: [], next_since: 0, more: false });
    if (path === '/api/pages/changes') {
      const since = Number(url.searchParams.get('since'));
      const limit = Number(url.searchParams.get('limit'));
      const rows = [...this.rows.values()].filter((r) => r.seq > since).sort((a, b) => a.seq - b.seq).slice(0, limit);
      return json({ pages: rows.map((r) => this.out(r)), next_since: rows.at(-1)?.seq ?? since, more: rows.length === limit });
    }
    if (path === '/api/upload') {
      const file = (init.body as FormData).get('file') as File;
      const target = `/api/uploads/${url.searchParams.get('note_id')}/${url.searchParams.get('filename')}`;
      if (!this.files.has(target)) this.files.set(target, await file.arrayBuffer());
      return json({ url: target });
    }
    if (path.startsWith('/api/uploads/')) {
      const file = this.files.get(path);
      return file ? new Response(file.slice(0)) : json({}, 404);
    }
    const body = /^\/api\/pages\/([^/]+)\/body$/.exec(path);
    const row = body && this.rows.get(body[1]);
    if (!row || row.deleted) return json({}, 404);
    return json({ body: row.body, body_version: row.body_version });
  }
}

const realUsers = ((import.meta.env.VITE_TEST_USERS as string | undefined) ?? '').split(',').filter(Boolean);
export const usesRealServer = realUsers.length > 0;
const realFetch = globalThis.fetch;

/** Waits for the whole answer, so settle() knows when a large download is over. */
async function fetchWhole(input: string, init: RequestInit) {
  const response = await realFetch(input, init);
  return new Response(await response.arrayBuffer(), { status: response.status });
}

class MemoryStorage {
  private items = new Map<string, string>();
  getItem = (key: string) => this.items.get(key) ?? null;
  setItem = (key: string, value: string) => void this.items.set(key, value);
  removeItem = (key: string) => void this.items.delete(key);
}

export interface World {
  userId: string;
  key: CryptoKey;
  device: (name: string) => Promise<Device>;
  /** Requests sent to /api/sync/push so far: the size and the op types of each. */
  pushes: { bytes: number; types: string[] }[];
}

// Not setTimeout, which is faked. (This project has no Node types.)
const { setImmediate } = globalThis as unknown as { setImmediate: (run: () => void) => void };
const nextTask = () => new Promise<void>((resolve) => setImmediate(resolve));

export type Device = Awaited<ReturnType<typeof makeDevice>>;

export async function makeWorld(): Promise<World> {
  // Syncs happen when a test asks for them, not on a timer.
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  const [userId, token] = usesRealServer ? realUsers.shift()!.split(':') : [crypto.randomUUID(), 'token'];
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  const server = new FakeServer();
  const pushes: World['pushes'] = [];
  return { userId, key, pushes, device: (name) => makeDevice(name, userId, token, key, server, pushes) };
}

async function makeDevice(
  name: string, userId: string, token: string, key: CryptoKey, server: FakeServer, pushes: World['pushes'],
) {
  const storage = new MemoryStorage();
  storage.setItem('vault_auth_token', token);
  const factory = new IDBFactory();
  const page = Object.assign(new EventTarget(), {
    crypto: globalThis.crypto, btoa: globalThis.btoa, atob: globalThis.atob, location: { origin: 'http://localhost' },
  });
  const conflicts: unknown[] = [];
  page.addEventListener('vault:page-conflict', (event) => conflicts.push((event as CustomEvent).detail));

  let online = true;
  let busy = 0;
  /** Runs while the server is answering a push (or a download of content), to test edits made at that moment. */
  let during: { path: RegExp; task: () => Promise<unknown> } | null = null;
  let answering = false;
  let loseNextAnswer = false;
  const fetchFromServer = async (input: string, init: RequestInit = {}) => {
    if (!online) throw new TypeError('offline');
    busy++;
    try {
      const url = new URL(input, 'http://localhost');
      const push = url.pathname === '/api/sync/push';
      if (push) {
        const { ops } = JSON.parse(init.body as string) as { ops: Op[] };
        pushes.push({ bytes: (init.body as string).length, types: ops.map((op) => op.type) });
      }
      const response = usesRealServer ? await fetchWhole(input, init) : await server.handle(url, init);
      if (during?.path.test(url.pathname)) {
        const { task } = during;
        during = null;
        answering = true;
        await task().finally(() => (answering = false));
      }
      if (push && loseNextAnswer) {
        loseNextAnswer = false;
        throw new TypeError('connection lost');
      }
      return response;
    } finally {
      busy--;
    }
  };

  const switchTo = () => {
    vi.stubGlobal('window', page);
    vi.stubGlobal('document', { visibilityState: 'visible', addEventListener() {} });
    vi.stubGlobal('localStorage', storage);
    vi.stubGlobal('indexedDB', factory);
    vi.stubGlobal('fetch', fetchFromServer);
  };

  const load = async () => {
    switchTo();
    vi.resetModules();
    const [replica, store, body, db, cryptoLib, session] = await Promise.all([
      import('../replica'), import('./store'), import('./body'), import('../localDb'), import('../crypto'), import('./session'),
    ]);
    cryptoLib.setActiveVaultKey(key);
    return { replica, store, body, db, cryptoLib, session };
  };
  let app = await load();

  /** Wait for background work (downloads, refreshes) to finish. Inside whilePushing and whileDownloading there is no end to wait for. */
  const settle = async () => {
    if (answering) return;
    for (let quiet = 0; quiet < 40; quiet++) {
      await nextTask();
      if (busy > 0) quiet = 0;
    }
  };

  const device = {
    name,
    conflicts,
    get app() {
      return app;
    },
    switchTo,
    settle,
    setOnline(value: boolean) {
      online = value;
    },
    whilePushing(task: () => Promise<unknown>) {
      during = { path: /\/sync\/push$/, task };
    },
    whileDownloading(task: () => Promise<unknown>) {
      during = { path: /\/body$/, task };
    },
    loseNextAnswer() {
      loseNextAnswer = true;
    },
    async open() {
      switchTo();
      await app.replica.openReplica(userId);
      await app.store.openPages(userId);
      await settle();
    },
    /** As if the browser was closed and opened again. */
    async restart() {
      app = await load();
      await device.open();
    },
    async sync() {
      switchTo();
      await app.replica.sync();
      await settle();
    },
    pages() {
      return [...app.store.getPages().pages.values()].sort((a, b) => a.created_at.localeCompare(b.created_at));
    },
    page(id: string) {
      return app.store.getPages().pages.get(id);
    },
    async write(id: string, html: string, held?: { rev: string | null; version: number }) {
      switchTo();
      const opened = held ?? (await device.read(id)).held;
      const meta = app.store.metaOf(device.page(id)!);
      const { referencedUploads } = await import('../api');
      const saved = await app.body.saveBody(id, meta, { v: 1, type: 'doc', content: html }, opened, referencedUploads(html, id));
      await settle();
      return saved.held;
    },
    async read(id: string) {
      switchTo();
      const opened = (await app.body.loadBody(id)) ?? app.body.NOT_WRITTEN;
      return { html: opened.body?.content as string | undefined, held: opened.held };
    },
    async addImage(id: string, bytes: string) {
      switchTo();
      return app.replica.queueImageUpload(id, new Blob([bytes]));
    },
    async image(path: string) {
      switchTo();
      const data = await app.replica.readLocalImage(path);
      return data ? new TextDecoder().decode(data) : null;
    },
    async queue() {
      switchTo();
      return app.db.loadOutbox(userId);
    },
  };
  await device.open();
  return device;
}
