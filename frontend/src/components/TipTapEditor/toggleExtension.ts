import { Node, wrappingInputRule, type Editor } from '@tiptap/react';

/*
 * A Notion-style toggle block: its first child is the always-visible line, and the children
 * after it are hidden while the toggle is closed. Open/closed is the `open` attribute, so it is
 * saved with the note:  <div data-type="toggle" data-open="false"><p>Line</p>...</div>
 */

declare module '@tiptap/react' {
  interface Commands<ReturnType> {
    toggleBlock: {
      /** Wraps the current block(s) in a toggle, or unwraps the toggle the cursor is in. */
      toggleToggleBlock: () => ReturnType;
    };
  }
}

/** The end of the <details> block that `src` starts with (toggles can be nested), or -1. */
const findDetailsEnd = (src: string): number => {
  let depth = 0;
  for (const match of src.matchAll(/<(\/?)details\b[^>]*>/gi)) {
    depth += match[1] ? -1 : 1;
    if (depth === 0) return match.index + match[0].length;
  }
  return -1;
};

/** Depth of the innermost toggle around the cursor, or -1. */
const findToggleDepth = (editor: Editor): number => {
  const { $from } = editor.state.selection;
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    if ($from.node(depth).type.name === 'toggle') return depth;
  }
  return -1;
};

/** Removes the toggle around the cursor, keeping all of its blocks in place. */
const unwrapToggle = (editor: Editor, depth: number): boolean => {
  const { $from, from } = editor.state.selection;
  return editor
    .chain()
    // Select from the first to the last child, so `lift` takes the whole toggle away.
    .setTextSelection({ from: $from.start(depth) + 1, to: $from.end(depth) - 1 })
    .lift('toggle')
    // The toggle's opening token is gone, so everything moved back by one.
    .setTextSelection(from - 1)
    .run();
};

export const Toggle = Node.create({
  name: 'toggle',
  group: 'block',
  content: 'block+',
  defining: true,
  // Its "> " shortcut has to win over the quote block's identical one.
  priority: 1000,

  addAttributes() {
    return {
      open: {
        default: true,
        parseHTML: (element) => element.getAttribute('data-open') !== 'false',
        renderHTML: (attributes) => ({ 'data-open': attributes.open ? 'true' : 'false' }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-type="toggle"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', { ...HTMLAttributes, 'data-type': 'toggle' }, 0];
  },

  // In Markdown a toggle is a <details> block, which many other apps can show too.
  markdownTokenizer: {
    name: 'toggle',
    level: 'block',
    start: (src) => src.search(/<details\b/i),
    tokenize: (src, _tokens, lexer) => {
      const opening = /^<details\b([^>]*)>/i.exec(src);
      const end = opening ? findDetailsEnd(src) : -1;
      if (!opening || end < 0) return undefined;
      const inner = src.slice(opening[0].length, end - '</details>'.length);
      const summary = /^\s*<summary\b[^>]*>([\s\S]*?)<\/summary>/i.exec(inner);
      const body = inner.slice(summary?.[0].length ?? 0).trim();
      return {
        type: 'toggle',
        raw: src.slice(0, end),
        open: /\bopen\b/i.test(opening[1]),
        summary: lexer.blockTokens(summary?.[1].trim() ?? ''),
        tokens: lexer.blockTokens(body),
      };
    },
  },
  parseMarkdown: (token, helpers) => {
    const line = helpers.parseChildren(token.summary ?? []);
    return {
      type: 'toggle',
      attrs: { open: token.open === true },
      content: [...(line.length ? line : [{ type: 'paragraph' }]), ...helpers.parseChildren(token.tokens ?? [])],
    };
  },
  renderMarkdown: (node, helpers) => {
    const [line, ...rest] = node.content ?? [];
    const summary = line ? helpers.renderChildren([line]).trim() : '';
    const body = rest.length ? `${helpers.renderChildren(rest, '\n\n').trim()}\n\n` : '';
    return `<details${node.attrs?.open ? ' open' : ''}>\n<summary>${summary}</summary>\n\n${body}</details>`;
  },

  addCommands() {
    return {
      toggleToggleBlock:
        () =>
        ({ editor, commands }) => {
          const depth = findToggleDepth(editor);
          if (depth > 0) return unwrapToggle(editor, depth);
          return commands.wrapIn(this.name, { open: true });
        },
    };
  },

  addInputRules() {
    return [wrappingInputRule({ find: /^\s*>\s$/, type: this.type, getAttributes: { open: true } })];
  },

  addKeyboardShortcuts() {
    return {
      // Backspace at the start of the toggle's line turns the toggle back into plain blocks.
      Backspace: ({ editor }) => {
        const { $from, empty } = editor.state.selection;
        if (!empty || $from.parentOffset !== 0) return false;
        const depth = $from.depth - 1;
        if (depth < 1 || $from.node(depth).type.name !== 'toggle' || $from.index(depth) !== 0) {
          return false;
        }
        return unwrapToggle(editor, depth);
      },
      // Enter at the end of a closed toggle's line starts a new line after the toggle,
      // instead of adding a hidden line inside it.
      Enter: ({ editor }) => {
        const { $from, empty } = editor.state.selection;
        const depth = $from.depth - 1;
        if (!empty || depth < 1) return false;
        const toggle = $from.node(depth);
        if (toggle.type.name !== 'toggle' || toggle.attrs.open || $from.index(depth) !== 0) return false;

        const togglePos = $from.before(depth);
        if ($from.parentOffset < $from.parent.content.size) {
          // Splitting in the middle: open it so the new line isn't hidden, then split as usual.
          editor.commands.command(({ tr }) => {
            tr.setNodeMarkup(togglePos, undefined, { ...toggle.attrs, open: true });
            return true;
          });
          return false;
        }
        const after = togglePos + toggle.nodeSize;
        return editor
          .chain()
          .insertContentAt(after, { type: 'paragraph' })
          .setTextSelection(after + 1)
          .run();
      },
    };
  },

  addNodeView() {
    return ({ node, getPos, editor }) => {
      let current = node;

      const dom = document.createElement('div');
      dom.dataset.type = 'toggle';
      dom.dataset.open = String(node.attrs.open);

      const arrow = document.createElement('button');
      arrow.type = 'button';
      arrow.className = 'toggle-arrow';
      arrow.contentEditable = 'false';
      arrow.setAttribute('aria-label', 'Show or hide');

      const content = document.createElement('div');
      content.className = 'toggle-content';
      dom.append(arrow, content);

      // Keep the editor's focus and cursor where they are.
      arrow.addEventListener('mousedown', (event) => event.preventDefault());
      arrow.addEventListener('click', (event) => {
        event.preventDefault();
        const open = dom.dataset.open !== 'false';
        if (!editor.isEditable) {
          // Read-only: show or hide on screen only; the note isn't changed.
          dom.dataset.open = String(!open);
          return;
        }
        const pos = getPos();
        if (typeof pos !== 'number') return;

        const chain = editor.chain().command(({ tr }) => {
          tr.setNodeMarkup(pos, undefined, { ...current.attrs, open: !open });
          return true;
        });
        // Closing with the cursor in a line that's about to hide: move it to the end of the toggle's line.
        const { from } = editor.state.selection;
        const firstChild = current.firstChild;
        const lineEnd = pos + (firstChild?.nodeSize ?? 1);
        if (open && firstChild && from > pos + 1 + firstChild.nodeSize && from < pos + current.nodeSize) {
          chain.setTextSelection(lineEnd);
        }
        chain.run();
      });

      return {
        dom,
        contentDOM: content,
        update: (updated) => {
          if (updated.type !== current.type) return false;
          current = updated;
          dom.dataset.open = String(updated.attrs.open);
          return true;
        },
        // Only changes inside the content area are edits; the arrow and data-open are ours.
        ignoreMutation: (mutation) => {
          if (mutation.type === 'selection') return false;
          return !content.contains(mutation.target);
        },
      };
    };
  },
});
