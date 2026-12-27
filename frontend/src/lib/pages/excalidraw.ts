import './excalidrawSetup';
import { exportToBlob, exportToSvg, loadFromBlob, serializeAsJSON } from '@excalidraw/excalidraw';
import type { ExcalidrawElement, NonDeleted } from '@excalidraw/excalidraw/element/types';
import type { AppState, BinaryFileData, BinaryFiles, DataURL } from '@excalidraw/excalidraw/types';
import { encryptImageFile, getActiveVaultKey } from '../crypto';
import { fetchAndDecryptImage } from '../imageDecryption';
import { queueImageUpload } from '../replica';
import { MAX_THUMB, mayHaveThumb, type DrawingContent, type DrawingElement, type DrawingFile } from './drawing';
import type { CanvasFile } from './liveDrawing';

/** Everything that needs Excalidraw apart from its canvas. Import this file only when it's needed. */

export type DrawingFormat = 'excalidraw' | 'png' | 'svg';

const PADDING = 16;

/** Encrypt an image and keep it with a page. */
export async function storeImage(pageId: string, file: Pick<CanvasFile, 'dataURL'>): Promise<string> {
  const key = getActiveVaultKey();
  if (!key) throw new Error('Vault is locked.');
  const blob = await (await fetch(file.dataURL)).blob();
  return queueImageUpload(pageId, await encryptImageFile(blob, key));
}

const toDataUrl = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

/** Read a drawing's images. `missing` counts those that aren't on this device and can't be downloaded. */
export async function loadImages(files: Record<string, DrawingFile>): Promise<{ files: BinaryFileData[]; missing: number }> {
  const loaded = await Promise.all(
    Object.entries(files).map(async ([id, { path, mimeType }]) => {
      try {
        const blob = await (await fetch(await fetchAndDecryptImage(path))).blob();
        const dataURL = await toDataUrl(new Blob([blob], { type: mimeType }));
        return { id, dataURL: dataURL as DataURL, mimeType, created: Date.now() } as BinaryFileData;
      } catch (error) {
        console.error('An image of a drawing could not be read:', error);
        return null;
      }
    }),
  );
  const found = loaded.filter((file) => file !== null);
  return { files: found, missing: loaded.length - found.length };
}

const byId = (files: BinaryFileData[]): BinaryFiles => Object.fromEntries(files.map((file) => [file.id, file]));
const elementsOf = (drawing: DrawingContent) => drawing.elements as unknown as NonDeleted<ExcalidrawElement>[];

/** An image as a grey box: the small picture has no room for the image itself. */
const asBox = (element: DrawingElement): DrawingElement =>
  element.type !== 'image'
    ? element
    : { ...element, type: 'rectangle', backgroundColor: '#dee2e6', strokeColor: 'transparent', fillStyle: 'solid', roughness: 0 };

/**
 * The small picture on a page's card. Undefined for an empty drawing and one too large for it.
 * Its text uses the device's font, because a picture can't use the page's fonts.
 */
export async function drawingThumb(drawing: DrawingContent): Promise<string | undefined> {
  if (!mayHaveThumb(drawing.elements)) return undefined;
  const { viewBackgroundColor } = drawing.appState;
  const svg = await exportToSvg({
    elements: elementsOf({ ...drawing, elements: drawing.elements.map(asBox) }),
    appState: { exportBackground: viewBackgroundColor !== '#ffffff', viewBackgroundColor },
    files: null,
    exportPadding: PADDING,
    skipInliningFonts: true,
  });
  const text = svg.outerHTML.replace(/font-family="([^"]*)"/g, 'font-family="$1, sans-serif"');
  return text.length <= MAX_THUMB ? text : undefined;
}

export interface ExportedDrawing {
  blob: Blob;
  missing: number;
}

export async function exportDrawing(drawing: DrawingContent, format: DrawingFormat): Promise<ExportedDrawing> {
  const { files, missing } = await loadImages(drawing.files);
  const elements = elementsOf(drawing);
  if (format === 'excalidraw') {
    const json = serializeAsJSON(elements, drawing.appState as Partial<AppState>, byId(files), 'local');
    return { blob: new Blob([json], { type: 'application/json' }), missing };
  }
  const scene = {
    elements,
    appState: { exportBackground: true, viewBackgroundColor: drawing.appState.viewBackgroundColor, exportScale: 2 },
    files: byId(files),
    exportPadding: PADDING,
  };
  if (format === 'png') return { blob: await exportToBlob({ ...scene, mimeType: 'image/png' }), missing };
  const svg = await exportToSvg({ ...scene, appState: { ...scene.appState, exportScale: 1 } });
  return { blob: new Blob([svg.outerHTML], { type: 'image/svg+xml' }), missing };
}

/** Read an `.excalidraw` file. Throws when it isn't one. */
export async function readExcalidrawFile(file: File) {
  // The type decides how the file is read, and systems give this kind none, or a wrong one.
  const scene = await loadFromBlob(new Blob([await file.arrayBuffer()], { type: 'application/json' }), null, null);
  return { elements: scene.elements, appState: scene.appState, files: scene.files };
}
