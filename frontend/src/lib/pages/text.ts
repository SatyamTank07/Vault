import { plainText } from '../noteText';
import { drawingBlocks } from './drawing';
import { sheetBlocks, type SheetCell } from './sheet';
import type { Page } from './store';
import type { PageBody } from './types';

/** Readable text out of a page's content, for search and for the previews on Home. */

export interface Block {
  kind: 'heading' | 'text' | 'item' | 'check' | 'quote' | 'code' | 'row' | 'cells';
  text: string;
  done?: boolean;
  /** A row of a sheet; `text` is empty then. */
  cells?: SheetCell[];
}

const BLOCK_TAGS = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'pre', 'tr', 'blockquote', 'ul', 'ol', 'div', 'table', 'hr']);
// An attribute may hold ">" (an image's title, say), so skip over quoted values.
const TAG = /<(\/?)([a-z][a-z0-9]*)((?:[^>"]|"[^"]*")*)>/gi;

/** The blocks of a Doc's HTML, as written by the editor. Not a general HTML parser. */
export function htmlBlocks(html: string): Block[] {
  const blocks: Block[] = [];
  const open: { tag: string; kind: Block['kind'] | null; done?: boolean }[] = [];
  let run = '';

  const flush = () => {
    const text = plainText(run);
    run = '';
    if (!text) return;
    const around = open.findLast((entry) => entry.kind);
    blocks.push({ kind: around?.kind ?? 'text', text, ...(around?.kind === 'check' ? { done: around.done } : {}) });
  };

  let from = 0;
  for (const match of html.matchAll(TAG)) {
    run += html.slice(from, match.index);
    from = match.index + match[0].length;
    const [, closing, rawTag, attributes] = match;
    const tag = rawTag.toLowerCase();
    if (tag === 'td' || tag === 'th' || tag === 'br') run += ' ';
    // A cell's paragraphs belong to its row.
    const inRow = tag !== 'tr' && open.some((entry) => entry.tag === 'tr');
    if (!BLOCK_TAGS.has(tag) || inRow) continue;
    flush();
    if (tag === 'hr') continue;
    if (closing) {
      const index = open.findLastIndex((entry) => entry.tag === tag);
      if (index >= 0) open.splice(index);
      continue;
    }
    const checked = /data-checked="(true|false)"/.exec(attributes);
    const kind =
      /^h\d$/.test(tag) ? 'heading'
      : tag === 'li' ? (checked ? 'check' : 'item')
      : tag === 'blockquote' ? 'quote'
      : tag === 'pre' ? 'code'
      : tag === 'tr' ? 'row'
      : null;
    open.push({ tag, kind, done: checked?.[1] === 'true' });
  }
  run += html.slice(from);
  flush();
  return blocks;
}

export function bodyBlocks(body: PageBody): Block[] {
  if (body.type === 'drawing') return drawingBlocks(body.content);
  if (body.type === 'sheet') return sheetBlocks(body.content);
  return body.type === 'doc' && typeof body.content === 'string' ? htmlBlocks(body.content) : [];
}

export interface SearchHit {
  page: Page;
  /** The line the words were found in, or null when only the title matched. */
  line: string | null;
  /** The cell it was found in: "Cell A2", or "Packing, cell A2". */
  where?: string;
}

const LINE_LENGTH = 90;

/** Cut a long line down to the part around the match. */
function around(line: string, at: number): string {
  if (line.length <= LINE_LENGTH) return line;
  const start = Math.max(0, Math.min(at - 30, line.length - LINE_LENGTH));
  const end = Math.min(line.length, start + LINE_LENGTH);
  return `${start > 0 ? '…' : ''}${line.slice(start, end).trim()}${end < line.length ? '…' : ''}`;
}

export const searchWords = (query: string) => query.toLowerCase().split(/\s+/).filter(Boolean);

/** Pages holding every word of the query. Title matches first, then the most recently edited. */
export function searchPages(pages: Page[], blocksOf: (id: string) => Block[], query: string): SearchHit[] {
  const words = searchWords(query);
  if (words.length === 0) return [];
  const hits: (SearchHit & { inTitle: boolean })[] = [];
  for (const page of pages) {
    const title = page.title.toLowerCase();
    const missing = words.filter((word) => !title.includes(word));
    if (missing.length === 0) {
      hits.push({ page, line: null, inTitle: true });
      continue;
    }
    const lines = blocksOf(page.id).flatMap((block): { text: string; at?: string; sheet?: string }[] => block.cells ?? [block]);
    const lower = lines.map((line) => line.text.toLowerCase());
    if (!missing.every((word) => lower.some((line) => line.includes(word)))) continue;
    // The line with the most of the words says the most.
    const score = (line: string) => words.filter((word) => line.includes(word)).length;
    const best = lower.reduce((top, line, i) => (score(line) > score(lower[top]) ? i : top), 0);
    const at = Math.min(...words.map((word) => lower[best].indexOf(word)).filter((index) => index >= 0));
    const { text, at: cell, sheet } = lines[best];
    const where = cell && (sheet ? `${sheet}, cell ${cell}` : `Cell ${cell}`);
    hits.push({ page, line: around(text, at), ...(where ? { where } : {}), inTitle: false });
  }
  return hits
    .sort((a, b) => Number(b.inTitle) - Number(a.inTitle) || b.page.edited_at.localeCompare(a.page.edited_at))
    .map(({ page, line, where }) => ({ page, line, ...(where ? { where } : {}) }));
}

/** Split text into parts that match the words and parts that don't, for highlighting. */
export function highlight(text: string, words: string[]): { text: string; match: boolean }[] {
  if (words.length === 0) return [{ text, match: false }];
  const pattern = new RegExp(`(${words.map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'gi');
  return text.split(pattern).map((part, i) => ({ text: part, match: i % 2 === 1 })).filter((part) => part.text);
}

/** The same, after other words: "Deleted yesterday". Names of days keep their capital. */
export const formatWhenInline = (iso: string) => formatWhen(iso).replace(/^(Just now|Yesterday)$/, (when) => when.toLowerCase());

/** "Just now", "5 min ago", "Yesterday", "Tuesday", "18 Dec", "18 Dec 2025". */
export function formatWhen(iso: string, now = new Date()): string {
  const then = new Date(iso);
  if (Number.isNaN(then.getTime())) return '';
  const minutes = Math.floor((now.getTime() - then.getTime()) / 60_000);
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes} min ago`;
  const day = (date: Date) => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000;
  const days = day(now) - day(then);
  if (days === 0) return `${Math.floor(minutes / 60)} ${minutes < 120 ? 'hour' : 'hours'} ago`;
  if (days === 1) return 'Yesterday';
  if (days < 7) return then.toLocaleDateString('en-GB', { weekday: 'long' });
  const sameYear = then.getFullYear() === now.getFullYear();
  return then.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }) });
}
