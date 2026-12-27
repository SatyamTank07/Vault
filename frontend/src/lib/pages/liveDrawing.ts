import { imageIds, parseDrawing, signatureOf, viewOf, type DrawingContent, type DrawingElement, type DrawingFile, type DrawingView } from './drawing';

/** An image as Excalidraw holds it. */
export interface CanvasFile {
  id: string;
  dataURL: string;
  mimeType: string;
}

/** Stores an image with the page and returns its path. */
export type StoreImage = (file: CanvasFile) => Promise<string>;

/**
 * The drawing on screen, as it would be saved. It goes on working after the canvas is gone, so
 * leaving the page can't lose an image that is still being stored.
 */
export class LiveDrawing {
  private elements: readonly DrawingElement[];
  private view: DrawingView;
  /** Every image stored for this page, also ones no longer on the canvas: Undo can bring them back. */
  private readonly stored: Map<string, DrawingFile>;
  private canvasFiles: Record<string, CanvasFile> = {};
  private readonly storing = new Map<string, Promise<void>>();
  /** Null until the canvas has shown the drawing once. */
  private signature: string | null = null;
  private readonly store: StoreImage;

  constructor(content: unknown, store: StoreImage) {
    const drawing = parseDrawing(content);
    this.elements = drawing.elements;
    this.view = drawing.appState;
    this.stored = new Map(Object.entries(drawing.files));
    this.store = store;
  }

  /** Take over what the canvas shows. True when the drawing was changed, not just moved or selected. */
  update(elements: readonly DrawingElement[], view: unknown, files: Record<string, CanvasFile>): boolean {
    this.elements = elements;
    this.view = viewOf(view);
    this.canvasFiles = files;
    const signature = signatureOf(elements, this.view);
    const before = this.signature;
    this.signature = signature;
    if (before === null || before === signature) return false;
    this.storeImages();
    return true;
  }

  /** Another device's version is about to be put on the canvas. */
  replace(content: unknown): DrawingContent {
    const drawing = parseDrawing(content);
    Object.entries(drawing.files).forEach(([id, file]) => this.stored.set(id, file));
    this.elements = drawing.elements;
    this.view = drawing.appState;
    this.signature = null;
    return drawing;
  }

  private shown(): DrawingElement[] {
    return this.elements.filter((element) => !element.isDeleted);
  }

  private storeImages() {
    for (const id of imageIds(this.shown())) {
      const file = this.canvasFiles[id];
      if (!file || this.stored.has(id) || this.storing.has(id)) continue;
      const task = this.store(file)
        .then((path) => void this.stored.set(id, { path, mimeType: file.mimeType }))
        .finally(() => this.storing.delete(id));
      // Whoever waits in ready() hears about a failure; it is tried again there.
      task.catch(() => {});
      this.storing.set(id, task);
    }
  }

  /** Wait until every image on the canvas is stored. Fails when one can't be. */
  async ready(): Promise<void> {
    this.storeImages();
    await Promise.all(this.storing.values());
  }

  read(): DrawingContent {
    // The canvas goes on changing its elements in place, so these are copies.
    const elements = this.shown().map((element) => ({ ...element }));
    const files = imageIds(elements).flatMap((id) => {
      const file = this.stored.get(id);
      return file ? [[id, file] as const] : [];
    });
    return { elements, appState: this.view, files: Object.fromEntries(files) };
  }
}
