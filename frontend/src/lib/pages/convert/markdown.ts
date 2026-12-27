import { MarkdownManager } from '@tiptap/markdown';
import { Extension, generateHTML, generateJSON, type JSONContent } from '@tiptap/react';
import { docExtensions } from '../../../components/TipTapEditor/extensions';

/**
 * A Doc's content (the editor's HTML or JSON) to Markdown and back. Markdown can't hold merged
 * table cells or column widths; everything else the editor makes survives the round trip.
 */

/** The stock parser drops escaped characters: "\\*" would read as nothing instead of "*". */
const Escapes = Extension.create({
  name: 'markdownEscapes',
  markdownTokenName: 'escape',
  parseMarkdown: (token) => ({ type: 'text', text: token.text ?? '' }),
});

/** "<br>", the only way to break a line inside a table cell. */
const HtmlBreaks = Extension.create({
  name: 'markdownBreaks',
  markdownTokenizer: {
    name: 'htmlBreak',
    level: 'inline',
    start: (src) => src.search(/<br\s*\/?>/i),
    tokenize: (src) => {
      const raw = /^<br\s*\/?>/i.exec(src)?.[0];
      return raw ? { type: 'br', raw } : undefined;
    },
  },
});

// Registering extensions changes the shared parser, so do it once.
let manager: MarkdownManager | null = null;
const markdown = () => (manager ??= new MarkdownManager({ extensions: [...docExtensions, Escapes, HtmlBreaks] }));

/** Whether plain text, written as Markdown, would read back as something else. */
function readsDifferently(text: string): boolean {
  const { content = [] } = markdown().parse(text);
  if (content.length !== 1 || content[0].type !== 'paragraph') return true;
  const parts = content[0].content ?? [];
  // A bare web address becomes a link, as it does when typed in the editor.
  const plain = parts.every((part) => part.type === 'text' && (part.marks ?? []).every((mark) => mark.type === 'link'));
  return !plain || parts.map((part) => part.text).join('') !== text;
}

/** Not < > &, which the serializer writes as entities. */
const escapeText = (text: string) =>
  text
    .replace(/[\\`*_~[\]|]/g, '\\$&')
    .replace(/\+\+/g, '\\+\\+')
    .replace(/^(\s*)([#+-]|=+)/, '$1\\$2')
    .replace(/^(\s*\d+)([.)])/, '$1\\$2');

/** Escape text that only looks like Markdown, and nothing else, so exported files stay readable. */
function protectText(node: JSONContent): JSONContent {
  if (node.type === 'codeBlock') return node;
  if (node.type === 'text') {
    const text = node.text ?? '';
    const code = node.marks?.some((mark) => mark.type === 'code');
    return !code && /[^\p{L}\p{N}\s,;:'"?]/u.test(text) && readsDifferently(text.trim())
      ? { ...node, text: escapeText(text) }
      : node;
  }
  return node.content ? { ...node, content: node.content.map(protectText) } : node;
}

export function jsonToMarkdown(doc: JSONContent): string {
  return `${markdown().serialize(protectText(doc)).trim()}\n`;
}

/**
 * Remote images turn into links to them: showing one would contact another site each time the page
 * opens. Images in the vault or in the text itself (data:) stay.
 */
function linkRemoteImages(node: JSONContent): JSONContent {
  if (node.type === 'image') {
    const src = String(node.attrs?.src ?? '');
    if (/^data:image\//i.test(src) || /^(https?:\/\/[^/]+)?\/api\/uploads\//.test(src)) return node;
    const text = node.attrs?.alt || src || 'image';
    const linked = /^https?:\/\//i.test(src);
    return {
      type: 'paragraph',
      content: [{ type: 'text', text, ...(linked ? { marks: [{ type: 'link', attrs: { href: src } }] } : {}) }],
    };
  }
  return node.content ? { ...node, content: node.content.map(linkRemoteImages) } : node;
}

export function markdownToJson(text: string): JSONContent {
  const doc = markdown().parse(text.replace(/\r\n?/g, '\n'));
  return linkRemoteImages(doc.content?.length ? doc : { type: 'doc', content: [{ type: 'paragraph' }] });
}

export const htmlToMarkdown = (html: string) => jsonToMarkdown(generateJSON(html, docExtensions) as JSONContent);
export const markdownToHtml = (text: string) => generateHTML(markdownToJson(text), docExtensions);
