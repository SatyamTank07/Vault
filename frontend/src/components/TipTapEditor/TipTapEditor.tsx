import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Editor,
  EditorContent,
  useEditor,
  ReactNodeViewRenderer,
  NodeViewWrapper,
  type NodeViewProps,
} from '@tiptap/react';
import Placeholder from '@tiptap/extension-placeholder';
import Image from '@tiptap/extension-image';
import {
  Bold,
  Italic,
  Heading1,
  Heading2,
  Heading3,
  List,
  ListOrdered,
  CheckSquare,
  Quote,
  Code,
  Strikethrough,
  Image as ImageIcon,
  Link as LinkIcon,
  ListCollapse,
} from 'lucide-react';
import {
  apiFetch,
  getErrorMessage,
  stripProtectedAssetTokens,
} from '../../lib/api';
import { encryptImageFile, getActiveVaultKey } from '../../lib/crypto';
import { queueImageUpload } from '../../lib/replica';
import {
  cacheDecryptedBlobUrl,
  useDecryptedImageUrl,
} from '../../lib/imageDecryption';
import { tableExtensions, textExtensions } from './extensions';
import { LinkDialog, type LinkDialogValues } from './LinkDialog';
import styles from './TipTapEditor.module.css';

interface MenuBarProps {
  editor: Editor | null;
  onPickImage: () => void;
  onEditLink: () => void;
}

interface LinkDialogState {
  initialUrl: string;
  askForText: boolean;
  isEditing: boolean;
}

const EncryptedImageNodeView: React.FC<NodeViewProps> = ({ node, selected }) => {
  const src = node.attrs.src;
  const alt = node.attrs.alt;
  const title = node.attrs.title;

  const { blobUrl, loading, error } = useDecryptedImageUrl(src);

  return (
    <NodeViewWrapper className={styles.imageNodeWrapper}>
      {loading ? (
        <div className={styles.imagePlaceholder}>
          <span className={styles.spinner} />
          <span>Decrypting image...</span>
        </div>
      ) : error ? (
        <div className={styles.imageError}>
          <span>Failed to decrypt image</span>
        </div>
      ) : (
        <img
          src={blobUrl || src}
          alt={alt || ''}
          title={title || ''}
          className={`${styles.editorImage} ${selected ? styles.selectedImage : ''}`}
        />
      )}
    </NodeViewWrapper>
  );
};

const EncryptedImage = Image.extend({
  addNodeView() {
    return ReactNodeViewRenderer(EncryptedImageNodeView);
  },
});

const MenuBar: React.FC<MenuBarProps> = ({ editor, onPickImage, onEditLink }) => {
  if (!editor) {
    return null;
  }

  return (
    <div className={styles.menuBar}>
      <button
        type="button"
        onClick={() => editor.chain().focus().toggleBold().run()}
        disabled={!editor.can().chain().focus().toggleBold().run()}
        className={editor.isActive('bold') ? styles.isActive : ''}
        title="Bold"
      >
        <Bold size={18} />
      </button>
      <button
        type="button"
        onClick={() => editor.chain().focus().toggleItalic().run()}
        disabled={!editor.can().chain().focus().toggleItalic().run()}
        className={editor.isActive('italic') ? styles.isActive : ''}
        title="Italic"
      >
        <Italic size={18} />
      </button>
      <button
        type="button"
        onClick={() => editor.chain().focus().toggleStrike().run()}
        disabled={!editor.can().chain().focus().toggleStrike().run()}
        className={editor.isActive('strike') ? styles.isActive : ''}
        title="Strike"
      >
        <Strikethrough size={18} />
      </button>
      <button
        type="button"
        onClick={onEditLink}
        className={editor.isActive('link') ? styles.isActive : ''}
        title="Link (Cmd/Ctrl+click a link to open it)"
      >
        <LinkIcon size={18} />
      </button>

      <div className={styles.divider} />

      <button
        type="button"
        onClick={() => editor.chain().focus().toggleTaskList().run()}
        className={editor.isActive('taskList') ? styles.isActive : ''}
        title="Task List"
      >
        <CheckSquare size={18} />
      </button>
      <button
        type="button"
        onClick={() => editor.chain().focus().toggleToggleBlock().run()}
        className={editor.isActive('toggle') ? styles.isActive : ''}
        title="Toggle (type > and a space)"
      >
        <ListCollapse size={18} />
      </button>

      <div className={styles.divider} />

      <button
        type="button"
        onClick={() => editor.chain().focus().toggleHeading({ level: 1 }).run()}
        className={editor.isActive('heading', { level: 1 }) ? styles.isActive : ''}
        title="Heading 1"
      >
        <Heading1 size={18} />
      </button>
      <button
        type="button"
        onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}
        className={editor.isActive('heading', { level: 2 }) ? styles.isActive : ''}
        title="Heading 2"
      >
        <Heading2 size={18} />
      </button>
      <button
        type="button"
        onClick={() => editor.chain().focus().toggleHeading({ level: 3 }).run()}
        className={editor.isActive('heading', { level: 3 }) ? styles.isActive : ''}
        title="Heading 3"
      >
        <Heading3 size={18} />
      </button>

      <div className={styles.divider} />

      <button
        type="button"
        onClick={() => editor.chain().focus().toggleBulletList().run()}
        className={editor.isActive('bulletList') ? styles.isActive : ''}
        title="Bullet List"
      >
        <List size={18} />
      </button>
      <button
        type="button"
        onClick={() => editor.chain().focus().toggleOrderedList().run()}
        className={editor.isActive('orderedList') ? styles.isActive : ''}
        title="Ordered List"
      >
        <ListOrdered size={18} />
      </button>

      <div className={styles.divider} />

      <button
        type="button"
        onClick={onPickImage}
        title="Upload Image"
      >
        <ImageIcon size={18} />
      </button>

      <div className={styles.divider} />

      <button
        type="button"
        onClick={() => editor.chain().focus().toggleBlockquote().run()}
        className={editor.isActive('blockquote') ? styles.isActive : ''}
        title="Quote"
      >
        <Quote size={18} />
      </button>
      <button
        type="button"
        onClick={() => editor.chain().focus().toggleCodeBlock().run()}
        className={editor.isActive('codeBlock') ? styles.isActive : ''}
        title="Code Block"
      >
        <Code size={18} />
      </button>
    </div>
  );
};

const uploadImage = async (
  file: File,
  noteId: string,
  cryptoKey?: CryptoKey | null
): Promise<string | null> => {
  try {
    const key = cryptoKey || getActiveVaultKey();
    if (key) {
      // Stored on this device and uploaded by the next sync, so adding images works offline.
      const path = await queueImageUpload(noteId, await encryptImageFile(file, key));
      cacheDecryptedBlobUrl(path, URL.createObjectURL(file));
      return path;
    }

    const fileToUpload: Blob = file;
    const filename = file.name || 'image.png';
    const formData = new FormData();
    formData.append('file', fileToUpload, filename);

    const response = await apiFetch(`/api/upload?note_id=${encodeURIComponent(noteId)}`, {
      method: 'POST',
      body: formData,
    });
    if (!response.ok) {
      console.error('Upload failed:', await getErrorMessage(response, 'Upload failed.'));
      return null;
    }

    const data = await response.json();
    const serverUrl = data.url;

    // Immediately cache local decrypted blob URL so it displays instantly
    const localBlobUrl = URL.createObjectURL(file);
    cacheDecryptedBlobUrl(serverUrl, localBlobUrl);

    return serverUrl;
  } catch (error) {
    console.error('Upload failed:', error);
    return null;
  }
};

/** What a page's own toolbar can do besides running editor commands. */
export interface EditorTools {
  editor: Editor;
  editLink: () => void;
  pickImage: () => void;
}

/** Full-page use (Notes): tables, its own toolbar, and content above the text that scrolls with it. */
export interface PageLayout {
  placeholder: string;
  /** Not shown while the page is read-only. */
  toolbar: (tools: EditorTools) => React.ReactNode;
  header: React.ReactNode;
  /** Called with the editor once it exists. */
  onReady: (editor: Editor) => void;
}

interface TipTapEditorProps {
  content: string;
  /** Called with the HTML after each change. A page reads it from the editor when it saves instead. */
  onChange?: (content: string) => void;
  noteId: string;
  readOnly?: boolean;
  cryptoKey?: CryptoKey | null;
  /** Called with the server URL of each image uploaded from this editor. */
  onUpload?: (url: string) => void;
  page?: PageLayout;
}

export const TipTapEditor: React.FC<TipTapEditorProps> = ({
  content,
  onChange,
  noteId,
  readOnly = false,
  cryptoKey,
  onUpload,
  page,
}) => {
  // Pages never held image addresses with a token or a domain in them.
  const isPage = page !== undefined;
  const displayContent = useMemo(() => (isPage ? content : stripProtectedAssetTokens(content)), [content, isPage]);
  // The paste/drop handlers are bound once when the editor is created; read the latest callback.
  const onUploadRef = useRef(onUpload);
  useEffect(() => {
    onUploadRef.current = onUpload;
  }, [onUpload]);
  const editLinkRef = useRef<() => void>(() => {});

  const editor = useEditor({
    extensions: [
      ...textExtensions,
      ...(page ? tableExtensions : []),
      Placeholder.configure({
        placeholder: page?.placeholder ?? 'Write your note here...',
      }),
      EncryptedImage.configure({
        allowBase64: true,
        HTMLAttributes: {
          class: styles.editorImage,
        },
      }),
    ],
    editorProps: {
      handleKeyDown: (view, event) => {
        // In a page, Cmd/Ctrl+K links the selected text; with nothing selected it opens search.
        if (!page || !view.editable || view.state.selection.empty) return false;
        if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'k') return false;
        editLinkRef.current();
        return true;
      },
      handleClick: (view, _pos, event) => {
        if (!view.editable || !(event.metaKey || event.ctrlKey)) return false;
        const anchor = (event.target as HTMLElement | null)?.closest('a');
        if (!anchor || !view.dom.contains(anchor) || !anchor.href) return false;
        window.open(anchor.href, '_blank', 'noopener,noreferrer');
        return true;
      },
      handlePaste: (view, event) => {
        const items = Array.from(event.clipboardData?.items || []);
        const imageItem = items.find((item) => item.type.startsWith('image/'));

        if (imageItem) {
          const file = imageItem.getAsFile();
          if (file) {
            uploadImage(file, noteId, cryptoKey).then((url) => {
              if (url) {
                onUploadRef.current?.(url);
                const { schema } = view.state;
                const node = schema.nodes.image.create({ src: url });
                const transaction = view.state.tr.replaceSelectionWith(node);
                view.dispatch(transaction);
              }
            });
            return true;
          }
        }
        return false;
      },
      handleDrop: (view, event, _slice, moved) => {
        if (!moved && event.dataTransfer?.files?.[0]) {
          const file = event.dataTransfer.files[0];
          if (file.type.startsWith('image/')) {
            uploadImage(file, noteId, cryptoKey).then((url) => {
              if (url) {
                onUploadRef.current?.(url);
                const { schema } = view.state;
                const node = schema.nodes.image.create({ src: url });
                const transaction = view.state.tr.replaceSelectionWith(node);
                view.dispatch(transaction);
              }
            });
            return true;
          }
        }
        return false;
      },
    },
    content: displayContent,
    editable: !readOnly,
    onUpdate: ({ editor: activeEditor }) => {
      onChange?.(stripProtectedAssetTokens(activeEditor.getHTML()));
    },
  });

  useEffect(() => {
    if (!editor || displayContent === editor.getHTML()) return;
    // Image node views render with flushSync, which React rejects inside an effect; run after it.
    queueMicrotask(() => {
      if (editor.isDestroyed || displayContent === editor.getHTML()) return;
      // Syncing from props is not a user edit; emitting would echo back through onChange.
      editor.commands.setContent(displayContent, { emitUpdate: false });
    });
  }, [editor, displayContent]);

  useEffect(() => {
    if (editor) {
      // Don't emit: an update here would echo the current (possibly stale) HTML through onChange.
      editor.setEditable(!readOnly, false);
    }
  }, [editor, readOnly]);

  const [linkDialog, setLinkDialog] = useState<LinkDialogState | null>(null);

  const openLinkDialog = useCallback(() => {
    if (!editor) return;
    const isEditing = editor.isActive('link');
    setLinkDialog({
      initialUrl: isEditing ? ((editor.getAttributes('link').href as string | undefined) ?? '') : '',
      askForText: !isEditing && editor.state.selection.empty,
      isEditing,
    });
  }, [editor]);

  useEffect(() => {
    editLinkRef.current = openLinkDialog;
  }, [openLinkDialog]);

  const onReady = page?.onReady;
  useEffect(() => {
    if (editor) onReady?.(editor);
  }, [editor, onReady]);

  const pickImage = () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.onchange = async () => {
      if (!editor || !input.files?.length) return;
      const url = await uploadImage(input.files[0], noteId, cryptoKey);
      if (!url || editor.isDestroyed) return;
      onUpload?.(url);
      editor.chain().focus().setImage({ src: url }).run();
    };
    input.click();
  };

  const closeLinkDialog = useCallback(() => {
    setLinkDialog(null);
    editor?.commands.focus();
  }, [editor]);

  const saveLink = useCallback(
    ({ href, text }: LinkDialogValues) => {
      if (!editor || !linkDialog) return;
      setLinkDialog(null);
      const chain = editor.chain().focus();
      if (linkDialog.askForText) {
        // Nothing was selected: insert the text (or the URL itself) already linked.
        chain
          .insertContent({ type: 'text', text: text || href, marks: [{ type: 'link', attrs: { href } }] })
          .run();
      } else {
        chain.extendMarkRange('link').setLink({ href }).run();
      }
    },
    [editor, linkDialog]
  );

  const removeLink = useCallback(() => {
    setLinkDialog(null);
    editor?.chain().focus().extendMarkRange('link').unsetLink().run();
  }, [editor]);

  if (!editor) {
    return null;
  }

  const dialog = linkDialog && (
    <LinkDialog {...linkDialog} onSave={saveLink} onRemove={removeLink} onCancel={closeLinkDialog} />
  );

  if (page) {
    return (
      <div className={`${styles.pageEditor} ${readOnly ? styles.readOnly : ''}`}>
        {!readOnly && page.toolbar({ editor, editLink: openLinkDialog, pickImage })}
        {dialog}
        <div className={styles.pageScroll}>
          <div className={styles.pageColumn}>
            {page.header}
            <EditorContent editor={editor} className={`${styles.editorContent} ${styles.pageContent}`} />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className={`${styles.editorContainer} ${readOnly ? styles.readOnly : ''}`}>
      {!readOnly && (
        <MenuBar
          editor={editor}
          onPickImage={pickImage}
          onEditLink={openLinkDialog}
        />
      )}
      {dialog}
      <EditorContent editor={editor} className={styles.editorContent} />
    </div>
  );
};
