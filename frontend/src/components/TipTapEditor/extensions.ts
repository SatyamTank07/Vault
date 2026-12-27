import Image from '@tiptap/extension-image';
import { Table, TableKit } from '@tiptap/extension-table';
import TaskItem from '@tiptap/extension-task-item';
import TaskList from '@tiptap/extension-task-list';
import type { AnyExtension } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { Toggle } from './toggleExtension';

/** What any text in Vault can hold. Task's notes use exactly this. */
export const textExtensions: AnyExtension[] = [
  StarterKit.configure({
    link: {
      // While editing, a plain click places the cursor; Cmd/Ctrl+click opens (handleClick in TipTapEditor).
      // Read-only notes open links through the anchor's own target="_blank".
      openOnClick: false,
      autolink: true,
      linkOnPaste: true,
      defaultProtocol: 'https',
    },
  }),
  Toggle,
  TaskList,
  TaskItem.configure({ nested: true }),
];

/** The stock version breaks the whole table on a "|" or a second paragraph in a cell. */
const PageTable = Table.extend({
  renderMarkdown: (node, helpers) => {
    const rows = (node.content ?? []).map((row) =>
      (row.content ?? []).map((cell) =>
        (cell.content ?? [])
          .map((block) => helpers.renderChildren([block]).trim())
          .join('<br>')
          .replace(/ *\n+/g, '<br>')
          .replace(/(?<!\\)\|/g, '\\|'),
      ),
    );
    const width = Math.max(0, ...rows.map((row) => row.length));
    const line = (cells: string[]) => `| ${Array.from({ length: width }, (_, i) => cells[i] ?? '').join(' | ')} |`;
    // Markdown tables always have a header row; one without gets an empty one.
    const hasHeader = node.content?.[0]?.content?.some((cell) => cell.type === 'tableHeader');
    const [header, ...body] = hasHeader ? rows : [[], ...rows];
    return [line(header), line(Array<string>(width).fill('---')), ...body.map(line)].join('\n');
  },
});

export const tableExtensions: AnyExtension[] = [
  TableKit.configure({ table: false }),
  // The wrapper lets a wide table scroll sideways on a phone.
  PageTable.configure({ renderWrapper: true }),
];

/** Everything a Doc page can hold, without the parts that only matter on screen: for converting. */
export const docExtensions: AnyExtension[] = [
  ...textExtensions,
  ...tableExtensions,
  Image.configure({ allowBase64: true }),
];
