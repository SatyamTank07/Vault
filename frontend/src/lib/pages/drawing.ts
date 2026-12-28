import type { Block } from './text';

/** What Vault keeps of an Excalidraw drawing. Nothing here loads Excalidraw itself. */

/** Only the fields Vault looks at; the rest are kept as they are. */
export interface DrawingElement {
  id: string;
  type: string;
  isDeleted?: boolean;
  version?: number;
  versionNonce?: number;
  x: number;
  y: number;
  text?: string;
  originalText?: string;
  name?: string | null;
  fileId?: string | null;
  points?: readonly unknown[];
  [field: string]: unknown;
}

/** An image of the drawing: an encrypted file of its page. */
export interface DrawingFile {
  path: string;
  mimeType: string;
}

export interface DrawingView {
  viewBackgroundColor: string;
  gridModeEnabled: boolean;
}

export interface DrawingContent {
  elements: DrawingElement[];
  appState: DrawingView;
  files: Record<string, DrawingFile>;
}

const WHITE = '#ffffff';

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isElement = (value: unknown): value is DrawingElement =>
  isObject(value) && typeof value.id === 'string' && typeof value.type === 'string';

/**
 * Web pages inside a drawing become plain boxes, which keep their link: an embedded page would
 * contact its site, and an imported one could run scripts.
 */
export const withoutWebPages = <T extends { type: string }>(elements: readonly T[]): T[] =>
  elements.map((element) =>
    element.type === 'embeddable' || element.type === 'iframe' ? { ...element, type: 'rectangle' } : element,
  );

export const viewOf = (raw: unknown): DrawingView => {
  const view = isObject(raw) ? raw : {};
  return {
    viewBackgroundColor: typeof view.viewBackgroundColor === 'string' ? view.viewBackgroundColor : WHITE,
    gridModeEnabled: view.gridModeEnabled === true,
  };
};

/** Check stored content. An empty page is an empty drawing. */
export function parseDrawing(raw: unknown): DrawingContent {
  const content = isObject(raw) ? raw : {};
  const files = Object.entries(isObject(content.files) ? content.files : {}).flatMap(([id, file]) =>
    isObject(file) && typeof file.path === 'string'
      ? [[id, { path: file.path, mimeType: typeof file.mimeType === 'string' ? file.mimeType : 'image/png' }] as const]
      : [],
  );
  return {
    elements: withoutWebPages(Array.isArray(content.elements) ? content.elements.filter(isElement) : []),
    appState: viewOf(content.appState),
    files: Object.fromEntries(files),
  };
}

/** Ids of the images that are on the canvas. */
export const imageIds = (elements: readonly DrawingElement[]): string[] => [
  ...new Set(elements.flatMap((element) => (element.type === 'image' && element.fileId ? [element.fileId] : []))),
];

/** Changes whenever something in the drawing does, but not when it is only looked at. */
export function signatureOf(elements: readonly DrawingElement[], view: DrawingView): string {
  let hash = 5381;
  let count = 0;
  for (const element of elements) {
    if (element.isDeleted) continue;
    count++;
    hash = ((hash * 33) ^ (element.versionNonce ?? 0) ^ (element.version ?? 0)) >>> 0;
  }
  return `${count}:${hash}:${view.viewBackgroundColor}:${view.gridModeEnabled}`;
}

/** The words in a drawing, from top to bottom, for search. */
export function drawingBlocks(raw: unknown): Block[] {
  return parseDrawing(raw)
    .elements.filter((element) => !element.isDeleted)
    .flatMap((element) => {
      const words = element.type === 'text' ? (element.originalText ?? element.text) : element.name;
      const text = typeof words === 'string' ? words.replace(/\s+/g, ' ').trim() : '';
      return text ? [{ text, x: element.x, y: element.y }] : [];
    })
    .sort((a, b) => a.y - b.y || a.x - b.x)
    .map(({ text }) => ({ kind: 'text', text }));
}

/** Longest preview that is stored with a page. */
export const MAX_THUMB = 40 * 1024;

/** Whether a preview could fit at all; making one of a big drawing takes a while. */
export function mayHaveThumb(elements: readonly DrawingElement[]): boolean {
  const points = elements.reduce((sum, element) => sum + (element.points?.length ?? 0), 0);
  return elements.length > 0 && elements.length <= 250 && points <= 4000;
}
