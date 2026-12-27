import { useCallback, useEffect, useRef, useState } from 'react';
import type { Editor } from '@tiptap/react';
import { FileCode, FileText } from 'lucide-react';
import { subscribePages, updatePage } from '../../../lib/pages/store';
import { useTags } from '../../../lib/tags';
import { TagChips } from '../../Tags/TagChips';
import { TagPicker } from '../../Tags/TagPicker';
import { TipTapEditor, type EditorTools } from '../../TipTapEditor/TipTapEditor';
import { MenuItem, MenuSeparator } from '../../ui/Menu';
import { SegmentedControl } from '../../ui/SegmentedControl';
import { PageBar } from '../PageBar';
import p from '../pages.module.css';
import { TitleField } from '../TitleField';
import { usePagesContext } from '../view';
import { DocToolbar } from './DocToolbar';
import { SaveProblem } from './SaveProblem';
import type { EditorPageProps } from './types';

const loadConverter = () => import('../../../lib/pages/convert/markdown');
type Converter = Awaited<ReturnType<typeof loadConverter>>;

/** The Markdown view: the text as shown, and what it was before any change. */
interface Source {
  text: string;
  original: string;
  converter: Converter;
}

const renderToolbar = (tools: EditorTools) => <DocToolbar {...tools} />;

/** A doc: the page bar, the tools and the text, which can also be edited as Markdown. */
export function DocPage(props: EditorPageProps) {
  const { page, session, readOnly, focusTitle, sidebarOpen, onToggleSidebar, onBack, onFolder, notice } = props;
  const content = typeof props.content === 'string' ? props.content : '';
  const { exportPage, notify } = usePagesContext();
  const tags = useTags();
  const editorRef = useRef<Editor | null>(null);
  const titleRef = useRef<HTMLTextAreaElement>(null);
  const [source, setSource] = useState<Source | null>(null);
  /** The same, for the save timer and for changes from other devices. */
  const sourceRef = useRef<Source | null>(null);

  const showSource = useCallback((next: Source | null) => {
    sourceRef.current = next;
    setSource(next);
  }, []);

  /** The doc as on screen. Markdown that wasn't touched is not converted back, so nothing can get lost. */
  const read = useCallback((): string => {
    const open = sourceRef.current;
    if (open && open.text !== open.original) return open.converter.markdownToHtml(open.text);
    const editor = editorRef.current;
    // Works on a closed editor too, for the last save.
    return editor ? editor.getHTML() : content;
  }, [content]);

  const onReady = useCallback(
    (editor: Editor) => {
      if (editorRef.current === editor) return;
      editorRef.current = editor;
      session.attach({ read });
      editor.on('update', () => session.changed());
    },
    [read, session],
  );

  // Another device or tab saved this page: show it, unless there are changes here to keep.
  useEffect(() => {
    const unsubscribe = subscribePages(() => {
      void session
        .takeRemoteChange()
        .then((change) => {
          const editor = editorRef.current;
          if (!change || !editor || editor.isDestroyed) return;
          const html = typeof change.content === 'string' ? change.content : '';
          // Not a step of Undo: it isn't this person's edit to take back.
          editor.chain().setMeta('addToHistory', false).setContent(html, { emitUpdate: false }).run();
          const open = sourceRef.current;
          if (open) {
            const text = open.converter.htmlToMarkdown(html);
            showSource({ ...open, text, original: text });
          }
        })
        .catch((error) => console.error('A change from another device could not be shown:', error));
    });
    return () => void unsubscribe();
  }, [session, showSource]);

  const showMarkdown = async () => {
    try {
      const converter = await loadConverter();
      const text = converter.htmlToMarkdown(read());
      showSource({ text, original: text, converter });
    } catch (error) {
      console.error('Markdown view failed:', error);
      notify('Markdown couldn’t be opened. Check your connection and try again.');
    }
  };

  const showText = () => {
    const open = sourceRef.current;
    if (open && open.text !== open.original) {
      editorRef.current?.commands.setContent(open.converter.markdownToHtml(open.text));
    }
    showSource(null);
  };

  const mode = source ? 'markdown' : 'text';
  const setMode = (next: 'text' | 'markdown') => {
    if (next === mode) return;
    if (next === 'markdown') void showMarkdown();
    else showText();
  };

  const toText = () => {
    if (!source) editorRef.current?.commands.focus('start');
  };

  const header = (
    <>
      <TitleField page={page} readOnly={readOnly} autoFocus={focusTitle} fieldRef={titleRef} onEnter={toText} />
      <div className={p.docTags}>
        <TagChips tags={tags} ids={page.tag_ids} />
        {!readOnly && (
          <TagPicker
            selected={page.tag_ids}
            onChange={(tag_ids) => void updatePage(page.id, { tag_ids })}
            className={p.addTag}
          />
        )}
      </div>
    </>
  );

  return (
    <>
      <PageBar
        page={page}
        session={readOnly ? null : session}
        sidebarOpen={sidebarOpen}
        onToggleSidebar={onToggleSidebar}
        onBack={onBack}
        onFolder={onFolder}
        onTitle={() => {
          titleRef.current?.focus();
          titleRef.current?.select();
        }}
        getContent={read}
        menuItems={(close) => (
          <div className={p.phoneOnly}>
            <MenuItem
              icon={source ? <FileText size={15} /> : <FileCode size={15} />}
              onSelect={() => {
                close();
                setMode(source ? 'text' : 'markdown');
              }}
            >
              {source ? 'Show as text' : 'Show as Markdown'}
            </MenuItem>
            <MenuSeparator />
          </div>
        )}
      >
        <SegmentedControl<'text' | 'markdown'>
          size="sm"
          ariaLabel="Show as"
          value={mode}
          onChange={setMode}
          options={[
            { value: 'text', label: 'Text' },
            { value: 'markdown', label: 'Markdown' },
          ]}
        />
      </PageBar>
      {notice}
      <SaveProblem session={session} onExport={() => exportPage(page, 'md', read)} />
      {/* The editor stays while Markdown is shown, so its undo history does too. */}
      <div className={p.docBody} hidden={source !== null}>
        <TipTapEditor
          content={content}
          noteId={page.id}
          readOnly={readOnly}
          page={{ placeholder: 'Start writing…', toolbar: renderToolbar, header: source ? null : header, onReady }}
        />
      </div>
      {source && (
        <div className={p.sourceScroll}>
          <div className={p.sourceColumn}>
            {header}
            <textarea
              className={p.source}
              value={source.text}
              readOnly={readOnly}
              spellCheck={false}
              aria-label="Markdown"
              onChange={(event) => {
                showSource({ ...source, text: event.target.value });
                session.changed();
              }}
            />
          </div>
        </div>
      )}
    </>
  );
}
