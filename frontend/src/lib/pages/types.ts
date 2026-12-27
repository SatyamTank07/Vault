/**
 * What a page or folder of the Notes section looks like once decrypted. The server stores the
 * details (`meta`) and the content (`body`) apart, both as ciphertext.
 */

export const PAGE_TYPES = ['doc', 'drawing', 'sheet'] as const;
export type PageType = (typeof PAGE_TYPES)[number];

export interface PageMeta {
  kind: 'page';
  type: PageType;
  title: string;
  /** An id with no live folder counts as no folder, so deleting a folder doesn't touch its pages. */
  folder_id: string | null;
  /** Task's tags; ids with no live tag are ignored. */
  tag_ids: string[];
  pinned: boolean;
  trashed_at: string | null;
  created_at: string;
  /** Set on a "conflicted copy": the page it is the other version of, until the user has settled it. */
  conflict_of: string | null;
}

export interface FolderMeta {
  kind: 'folder';
  name: string;
  created_at: string;
}

export type Meta = PageMeta | FolderMeta;

export interface PageBody {
  v: 1;
  type: PageType;
  /** doc: HTML. drawing and sheet: their own JSON. */
  content: unknown;
  /** A small SVG of a drawing. */
  thumb?: string;
}

/** Longest ciphertexts the server accepts (backend/crud.py). */
export const PAGE_MAX_META = 32 * 1024;
export const PAGE_MAX_BODY = 10 * 1024 * 1024;
/** From here on the editor warns. */
export const PAGE_WARN_BODY = 8 * 1024 * 1024;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown, fallback = '') => (typeof value === 'string' ? value : fallback);
const textOrNull = (value: unknown) => (typeof value === 'string' && value ? value : null);

export const isPageType = (value: unknown): value is PageType => PAGE_TYPES.includes(value as PageType);

/** Check decrypted details. Fields this version doesn't know are kept, so saving can't lose them. */
export function parseMeta(raw: unknown): Meta | null {
  if (!isObject(raw)) return null;
  if (raw.kind === 'folder') {
    return { ...raw, kind: 'folder', name: text(raw.name, 'Untitled folder'), created_at: text(raw.created_at) };
  }
  if (raw.kind !== 'page' || !isPageType(raw.type)) return null;
  return {
    ...raw,
    kind: 'page',
    type: raw.type,
    title: text(raw.title),
    folder_id: textOrNull(raw.folder_id),
    tag_ids: Array.isArray(raw.tag_ids) ? raw.tag_ids.filter((id) => typeof id === 'string') : [],
    pinned: raw.pinned === true,
    trashed_at: textOrNull(raw.trashed_at),
    created_at: text(raw.created_at),
    conflict_of: textOrNull(raw.conflict_of),
  };
}

export function parseBody(raw: unknown): PageBody | null {
  if (!isObject(raw) || raw.v !== 1 || !isPageType(raw.type) || !('content' in raw)) return null;
  return {
    v: 1,
    type: raw.type,
    content: raw.content,
    ...(typeof raw.thumb === 'string' ? { thumb: raw.thumb } : {}),
  };
}
