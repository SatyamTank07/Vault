import { referencedUploads } from '../api';
import type { HeldBody } from '../localDb';
import { loadBody, NOT_WRITTEN, PageTooLargeError, saveBody, type OpenedBody } from './body';
import { getBodyInfo, getPages, metaOf } from './store';
import { PAGE_WARN_BODY, type PageBody, type PageMeta, type PageType } from './types';

/**
 * One page being edited: saves it a moment after each change, and notices when another device or
 * tab saved it. The editor on screen tells it about changes and hands over the content on request.
 */

const SAVE_AFTER_MS = 1500;
/** Save during long, unbroken typing too. */
const SAVE_AT_LEAST_MS = 10_000;
const RETRY_MS = 15_000;

/** How an editor hands over what is on screen. */
export interface EditorContent {
  /** The content now. */
  read: () => unknown;
  /**
   * Resolves once the content is complete, when parts of it are stored apart (a drawing's images).
   * With this, `read` has to go on working after the editor is gone.
   */
  ready?: () => Promise<void>;
  /** A small picture of the content, for its card. */
  thumb?: (content: unknown) => Promise<string | undefined>;
}

export interface SessionState {
  /** 'too-large' and 'failed': the latest changes exist only on screen. */
  save: 'saved' | 'unsaved' | 'saving' | 'too-large' | 'failed';
  /** Getting close to the size limit. */
  large: boolean;
}

export class PageSession {
  readonly id: string;
  private readonly type: PageType;
  private held: HeldBody;
  private meta: PageMeta;
  /** The editor on screen; until it is there, what was loaded. */
  private editor: EditorContent;
  /**
   * Every image the page has held while open. Until it's closed they are all kept on the server,
   * so pressing Undo can bring back an image that was already saved as removed.
   */
  private readonly images: Set<string>;
  private edits = 0;
  private savedEdits = 0;
  private state: SessionState;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private unsavedSince: number | null = null;
  private saving: Promise<void> = Promise.resolve();
  private readonly listeners = new Set<() => void>();
  private closed = false;

  private constructor(id: string, type: PageType, meta: PageMeta, opened: OpenedBody) {
    this.id = id;
    this.type = type;
    this.meta = meta;
    this.held = opened.held;
    const content = opened.body?.content;
    this.editor = { read: () => content };
    this.images = new Set(this.imagesIn(content));
    this.state = { save: 'saved', large: opened.size > PAGE_WARN_BODY };
  }

  /** Null when the page's content isn't on this device and can't be downloaded now. */
  static async open(id: string): Promise<{ session: PageSession; content: unknown } | null> {
    const page = getPages().pages.get(id);
    if (!page) return null;
    const opened = page.content === 'empty' ? NOT_WRITTEN : await loadBody(id);
    if (!opened) return null;
    return { session: new PageSession(id, page.type, metaOf(page), opened), content: opened.body?.content };
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getState = () => this.state;

  private setState(patch: Partial<SessionState>) {
    if (Object.entries(patch).every(([name, value]) => this.state[name as keyof SessionState] === value)) return;
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((listener) => listener());
  }

  private imagesIn(content: unknown): string[] {
    return referencedUploads(typeof content === 'string' ? content : JSON.stringify(content), this.id);
  }

  /** The editor is on screen. */
  attach(editor: EditorContent) {
    this.editor = editor;
  }

  get dirty(): boolean {
    return this.edits !== this.savedEdits;
  }

  /** The content on screen changed. */
  changed() {
    this.edits++;
    if (this.state.save === 'saved') this.setState({ save: 'unsaved' });
    this.unsavedSince ??= Date.now();
    const wait = Math.min(SAVE_AFTER_MS, Math.max(0, this.unsavedSince + SAVE_AT_LEAST_MS - Date.now()));
    this.schedule(wait);
  }

  private schedule(wait: number) {
    if (this.timer) clearTimeout(this.timer);
    this.timer = this.closed ? null : setTimeout(() => void this.flush(), wait);
  }

  /** Save now if anything is unsaved. */
  flush(): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.saving = this.saving.then(() => (this.dirty ? this.save(false) : undefined));
    return this.saving;
  }

  /** Save what's left, and let go of images that were removed while the page was open. */
  close(): Promise<void> {
    this.closed = true;
    if (this.timer) clearTimeout(this.timer);
    if (!this.editor.ready) {
      // Read now: the editor is about to go away.
      const content = this.editor.read();
      this.editor = { ...this.editor, read: () => content };
    }
    this.saving = this.saving.then(() => {
      const removed = this.images.size > this.imagesIn(this.editor.read()).length;
      const exists = getPages().pages.has(this.id);
      return this.dirty || (removed && exists) ? this.save(true) : undefined;
    });
    return this.saving;
  }

  private async save(last: boolean): Promise<void> {
    // The page may be gone (deleted on another device); its last known details bring it back.
    const page = getPages().pages.get(this.id);
    if (page) this.meta = metaOf(page);
    this.unsavedSince = null;
    if (this.state.save !== 'too-large') this.setState({ save: 'saving' });
    try {
      await this.editor.ready?.();
      const edits = this.edits;
      const content = this.editor.read();
      const used = this.imagesIn(content);
      used.forEach((name) => this.images.add(name));
      const thumb = await this.makeThumb(content);
      const body: PageBody = { v: 1, type: this.type, content, ...(thumb ? { thumb } : {}) };
      const saved = await saveBody(this.id, this.meta, body, this.held, last ? used : [...this.images]);
      this.held = saved.held;
      this.savedEdits = edits;
      this.setState({ save: this.dirty ? 'unsaved' : 'saved', large: saved.size > PAGE_WARN_BODY });
    } catch (error) {
      if (error instanceof PageTooLargeError) {
        this.setState({ save: 'too-large', large: true });
      } else {
        console.error('Failed to save a page:', error);
        this.setState({ save: 'failed' });
        this.schedule(RETRY_MS);
      }
    }
  }

  private async makeThumb(content: unknown): Promise<string | undefined> {
    try {
      return await this.editor.thumb?.(content);
    } catch (error) {
      // The card shows an icon instead; the content is what matters.
      console.error('A preview could not be made:', error);
      return undefined;
    }
  }

  /**
   * If the stored content was changed by another device or tab, returns it for the editor to show.
   * With unsaved changes here nothing is taken over: saving them makes it a conflict, which keeps both.
   */
  async takeRemoteChange(): Promise<{ content: unknown } | null> {
    const info = getBodyInfo(this.id);
    if (this.closed || this.dirty || !info || info.rev === this.held.rev) return null;
    await this.saving;
    const edits = this.edits;
    const opened = await loadBody(this.id);
    if (!opened || opened.held.rev === this.held.rev || this.dirty || this.edits !== edits || this.closed) return null;
    const before = JSON.stringify(this.editor.read());
    this.held = opened.held;
    const content = opened.body?.content;
    this.imagesIn(content).forEach((name) => this.images.add(name));
    return JSON.stringify(content) === before ? null : { content };
  }
}
