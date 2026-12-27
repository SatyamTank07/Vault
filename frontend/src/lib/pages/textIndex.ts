import { useSyncExternalStore } from 'react';
import { loadBody } from './body';
import { getBodyInfo, getPages, subscribePages } from './store';
import { bodyBlocks, type Block } from './text';

/**
 * The text of every page on this device, for search and previews. The server can't search
 * ciphertext, so the pages are decrypted here, one at a time while the browser is idle, and kept in
 * memory only.
 */

export interface TextIndex {
  blocks: Map<string, Block[]>;
  /** Small pictures (SVG) of the pages that have one. */
  thumbs: Map<string, string>;
  /** Pages still to be read. */
  waiting: number;
}

const EMPTY: TextIndex = { blocks: new Map(), thumbs: new Map(), waiting: 0 };
let index: TextIndex = EMPTY;
/** The `rev` of the content each entry was read from. */
let revs = new Map<string, string>();
let running = false;
let active = false;
const listeners = new Set<() => void>();

function publish(next: TextIndex) {
  index = next;
  listeners.forEach((listener) => listener());
}

const idle = () =>
  new Promise<void>((resolve) => {
    // Safari has no requestIdleCallback.
    if ('requestIdleCallback' in window) window.requestIdleCallback(() => resolve(), { timeout: 500 });
    else setTimeout(resolve, 10);
  });

function outdated(): string[] {
  return [...getPages().pages.values()]
    .filter((page) => page.content === 'stored' && getBodyInfo(page.id)?.rev !== revs.get(page.id))
    .sort((a, b) => b.edited_at.localeCompare(a.edited_at))
    .map((page) => page.id);
}

async function run() {
  if (running) return;
  running = true;
  try {
    for (let ids = outdated(); active && ids.length > 0; ids = outdated()) {
      if (index.waiting === 0) publish({ ...index, waiting: ids.length });
      const id = ids[0];
      const rev = getBodyInfo(id)?.rev;
      await idle();
      let blocks: Block[] = [];
      let thumb: string | undefined;
      try {
        const opened = await loadBody(id);
        if (opened?.body) {
          blocks = bodyBlocks(opened.body);
          thumb = opened.body.thumb;
        }
      } catch (error) {
        console.error('Could not read a page for search:', id, error);
      }
      // Notes was closed meanwhile: keep nothing that was read.
      if (!active || getPages().status !== 'ready') break;
      // Marked as read even when it failed, or this would go round for ever.
      if (rev) revs.set(id, rev);
      const thumbs = new Map(index.thumbs);
      if (thumb) thumbs.set(id, thumb);
      else thumbs.delete(id);
      publish({ blocks: new Map(index.blocks).set(id, blocks), thumbs, waiting: ids.length - 1 });
    }
  } finally {
    running = false;
  }
}

/** Keep the index up to date until the returned function is called; then forget everything read. */
export function startTextIndex(): () => void {
  const update = () => {
    const { pages, status } = getPages();
    if (status !== 'ready') return;
    const gone = [...index.blocks.keys()].filter((id) => !pages.has(id));
    if (gone.length > 0) {
      const blocks = new Map(index.blocks);
      const thumbs = new Map(index.thumbs);
      gone.forEach((id) => {
        blocks.delete(id);
        thumbs.delete(id);
        revs.delete(id);
      });
      publish({ ...index, blocks, thumbs });
    }
    void run();
  };
  active = true;
  const unsubscribe = subscribePages(update);
  update();
  return () => {
    unsubscribe();
    active = false;
    revs = new Map();
    publish(EMPTY);
  };
}

export function useTextIndex(): TextIndex {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => index,
  );
}
