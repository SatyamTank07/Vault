import { useCallback, useState, type ReactNode } from 'react';
import { useEditorState, type Editor } from '@tiptap/react';
import {
  Bold,
  Code,
  Heading1,
  Heading2,
  Heading3,
  Image as ImageIcon,
  Italic,
  Link as LinkIcon,
  List,
  ListChecks,
  ListCollapse,
  ListOrdered,
  Quote,
  Redo2,
  Strikethrough,
  Table2,
  Trash2,
  Undo2,
} from 'lucide-react';
import type { EditorTools } from '../../TipTapEditor/TipTapEditor';
import { Menu, MenuItem, MenuSeparator } from '../../ui/Menu';
import p from '../pages.module.css';

type Command = (chain: ReturnType<Editor['chain']>) => ReturnType<Editor['chain']>;

const TABLE_COMMANDS: { label: string; run: Command }[] = [
  { label: 'Add row below', run: (chain) => chain.addRowAfter() },
  { label: 'Add column to the right', run: (chain) => chain.addColumnAfter() },
  { label: 'Delete row', run: (chain) => chain.deleteRow() },
  { label: 'Delete column', run: (chain) => chain.deleteColumn() },
];

/** The formatting tools of a doc: a strip above the text, or at the bottom on a phone. */
export function DocToolbar({ editor, editLink, pickImage }: EditorTools) {
  const [tableAnchor, setTableAnchor] = useState<HTMLElement | null>(null);
  const closeTable = useCallback(() => setTableAnchor(null), []);
  const on = useEditorState({
    editor,
    selector: ({ editor: current }) => ({
      h1: current.isActive('heading', { level: 1 }),
      h2: current.isActive('heading', { level: 2 }),
      h3: current.isActive('heading', { level: 3 }),
      bold: current.isActive('bold'),
      italic: current.isActive('italic'),
      strike: current.isActive('strike'),
      codeBlock: current.isActive('codeBlock'),
      bulletList: current.isActive('bulletList'),
      orderedList: current.isActive('orderedList'),
      taskList: current.isActive('taskList'),
      toggle: current.isActive('toggle'),
      blockquote: current.isActive('blockquote'),
      link: current.isActive('link'),
      table: current.isActive('table'),
      undo: current.can().undo(),
      redo: current.can().redo(),
    }),
  });

  const run = (command: Command) => () => void command(editor.chain().focus()).run();
  const tool = (label: string, icon: ReactNode, action: () => void, active = false, disabled = false) => (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active}
      disabled={disabled}
      className={active ? p.toolOn : ''}
      // Keep the selection, and on a phone the keyboard.
      onMouseDown={(event) => event.preventDefault()}
      onClick={action}
    >
      {icon}
    </button>
  );

  return (
    <div className={p.tools} role="toolbar" aria-label="Formatting">
      {tool('Heading 1', <Heading1 size={17} />, run((c) => c.toggleHeading({ level: 1 })), on.h1)}
      {tool('Heading 2', <Heading2 size={17} />, run((c) => c.toggleHeading({ level: 2 })), on.h2)}
      {tool('Heading 3', <Heading3 size={17} />, run((c) => c.toggleHeading({ level: 3 })), on.h3)}
      <i />
      {tool('Bold', <Bold size={16} />, run((c) => c.toggleBold()), on.bold)}
      {tool('Italic', <Italic size={16} />, run((c) => c.toggleItalic()), on.italic)}
      {tool('Strikethrough', <Strikethrough size={16} />, run((c) => c.toggleStrike()), on.strike)}
      {tool('Code block', <Code size={16} />, run((c) => c.toggleCodeBlock()), on.codeBlock)}
      <i />
      {tool('Bulleted list', <List size={17} />, run((c) => c.toggleBulletList()), on.bulletList)}
      {tool('Numbered list', <ListOrdered size={17} />, run((c) => c.toggleOrderedList()), on.orderedList)}
      {tool('Checklist', <ListChecks size={17} />, run((c) => c.toggleTaskList()), on.taskList)}
      {tool('Toggle (type > and a space)', <ListCollapse size={17} />, run((c) => c.toggleToggleBlock()), on.toggle)}
      {tool('Quote', <Quote size={16} />, run((c) => c.toggleBlockquote()), on.blockquote)}
      <i />
      {tool('Link', <LinkIcon size={16} />, editLink, on.link)}
      {tool('Image', <ImageIcon size={16} />, pickImage)}
      <button
        type="button"
        title={on.table ? 'Table' : 'Insert table'}
        aria-label={on.table ? 'Table' : 'Insert table'}
        aria-haspopup={on.table ? 'menu' : undefined}
        className={on.table ? p.toolOn : ''}
        onMouseDown={(event) => event.preventDefault()}
        onClick={(event) => {
          if (on.table) setTableAnchor(tableAnchor ? null : event.currentTarget);
          else editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run();
        }}
      >
        <Table2 size={16} />
      </button>
      <i />
      {tool('Undo', <Undo2 size={16} />, run((c) => c.undo()), false, !on.undo)}
      {tool('Redo', <Redo2 size={16} />, run((c) => c.redo()), false, !on.redo)}
      {tableAnchor && (
        <Menu anchor={tableAnchor} open onClose={closeTable} label="Table" minWidth={210}>
          {TABLE_COMMANDS.map((command) => (
            <MenuItem
              key={command.label}
              onSelect={() => {
                closeTable();
                run(command.run)();
              }}
            >
              {command.label}
            </MenuItem>
          ))}
          <MenuSeparator />
          <MenuItem
            danger
            icon={<Trash2 size={15} />}
            onSelect={() => {
              closeTable();
              run((c) => c.deleteTable())();
            }}
          >
            Delete table
          </MenuItem>
        </Menu>
      )}
    </div>
  );
}
