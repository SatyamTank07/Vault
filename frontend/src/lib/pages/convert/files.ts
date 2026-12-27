import { referencedUploads } from '../../api';
import { fetchAndDecryptImage } from '../../imageDecryption';
import { createFilledPage, PageTooLargeError } from '../body';
import type { PageMeta } from '../types';
import { htmlToMarkdown, markdownToHtml } from './markdown';
import { fileName, replaceImage, splitTitle } from './names';

/** Docs in and out of Vault as Markdown files. Everything happens in the browser. */

const EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/svg+xml': 'svg',
  'image/png': 'png',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/avif': 'avif',
  'image/heic': 'heic',
};

export interface ExportedFile {
  name: string;
  blob: Blob;
  /** Images that couldn't be read, so aren't in the file. */
  missing: number;
}

/** A doc as `.md`, or as a `.zip` with an images folder when it has images. */
export async function exportDoc(pageId: string, title: string, html: string): Promise<ExportedFile> {
  const name = fileName(title);
  let markdown = htmlToMarkdown(html);
  if (title.trim()) markdown = `# ${title.trim()}\n\n${markdown}`;
  const uploads = referencedUploads(html, pageId);
  if (uploads.length === 0) {
    return { name: `${name}.md`, blob: new Blob([markdown], { type: 'text/markdown;charset=utf-8' }), missing: 0 };
  }

  const { default: JSZip } = await import('jszip');
  const zip = new JSZip();
  let missing = 0;
  for (const [i, upload] of uploads.entries()) {
    const path = `/api/uploads/${pageId}/${upload}`;
    try {
      const blob = await (await fetch(await fetchAndDecryptImage(path))).blob();
      const file = `images/${i + 1}.${EXTENSIONS[blob.type] ?? 'png'}`;
      zip.file(file, await blob.arrayBuffer());
      markdown = replaceImage(markdown, path, file);
    } catch (error) {
      console.error('An image could not be exported:', error);
      missing++;
    }
  }
  zip.file(`${name}.md`, markdown);
  return { name: `${name}.zip`, blob: await zip.generateAsync({ type: 'blob' }), missing };
}

export function saveFile({ name, blob }: ExportedFile) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  // Safari still reads the file a moment after the click.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Make a doc from a Markdown file. Throws an Error whose message can be shown to the user. */
export async function importMarkdown(file: File, details: Partial<PageMeta>): Promise<string> {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
  } catch {
    throw new Error(`“${file.name}” isn't a text file, so nothing was imported.`);
  }
  if (text.includes('\0')) throw new Error(`“${file.name}” isn't a text file, so nothing was imported.`);
  const { title, rest } = splitTitle(text, file.name);
  let html: string;
  try {
    html = markdownToHtml(rest);
  } catch (error) {
    console.error('Import failed:', error);
    throw new Error(`“${file.name}” couldn't be read as Markdown, so nothing was imported.`, { cause: error });
  }
  try {
    return await createFilledPage({ ...details, title }, { type: 'doc', content: html });
  } catch (error) {
    if (error instanceof PageTooLargeError) {
      throw new Error(`“${file.name}” is too large. A page can hold about 10 MB.`, { cause: error });
    }
    throw error;
  }
}
