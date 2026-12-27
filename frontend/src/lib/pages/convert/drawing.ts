import { discardUpload } from '../../replica';
import { createFilledPage, PageTooLargeError } from '../body';
import { parseDrawing, viewOf, withoutWebPages, imageIds, type DrawingElement } from '../drawing';
import { drawingThumb, exportDrawing, readExcalidrawFile, storeImage, type DrawingFormat } from '../excalidraw';
import type { PageMeta } from '../types';
import type { ExportedFile } from './files';
import { fileName } from './names';

/** Drawings in and out of Vault as files. Everything happens in the browser. */

export async function exportDrawingFile(title: string, content: unknown, format: DrawingFormat): Promise<ExportedFile> {
  const { blob, missing } = await exportDrawing(parseDrawing(content), format);
  return { name: `${fileName(title)}.${format}`, blob, missing };
}

/** Make a drawing from an `.excalidraw` file. Throws an Error whose message can be shown to the user. */
export async function importDrawing(file: File, details: Partial<PageMeta>): Promise<string> {
  let scene: Awaited<ReturnType<typeof readExcalidrawFile>>;
  try {
    scene = await readExcalidrawFile(file);
  } catch (error) {
    console.error('Import failed:', error);
    throw new Error(`“${file.name}” isn't an Excalidraw drawing, so nothing was imported.`, { cause: error });
  }

  const id = crypto.randomUUID();
  const elements = withoutWebPages(scene.elements as unknown as DrawingElement[]).filter((element) => !element.isDeleted);
  const files: Record<string, { path: string; mimeType: string }> = {};
  try {
    for (const imageId of imageIds(elements)) {
      const image = scene.files[imageId];
      if (image) files[imageId] = { path: await storeImage(id, image), mimeType: image.mimeType };
    }
    const drawing = { elements, appState: viewOf(scene.appState), files };
    const thumb = await drawingThumb(drawing).catch(() => undefined);
    const title = file.name.replace(/\.excalidraw(\.json)?$/i, '');
    return await createFilledPage(
      { ...details, title },
      { type: 'drawing', content: drawing, ...(thumb ? { thumb } : {}) },
      id,
    );
  } catch (error) {
    await Promise.allSettled(Object.values(files).map(({ path }) => discardUpload(path)));
    if (error instanceof PageTooLargeError) {
      throw new Error(`“${file.name}” is too large. A page can hold about 10 MB.`, { cause: error });
    }
    throw error;
  }
}
