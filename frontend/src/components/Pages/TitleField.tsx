import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { updatePage, type Page } from '../../lib/pages/store';
import p from './pages.module.css';

const SAVE_AFTER_MS = 600;

interface TitleFieldProps {
  page: Page;
  readOnly: boolean;
  /** Start here, for a page that was just made. */
  autoFocus: boolean;
  fieldRef: RefObject<HTMLTextAreaElement | null>;
  /** Enter in the title goes on to the text. */
  onEnter: () => void;
}

/** The page's title, at the top of the page. Saves itself, like the text below it. */
export function TitleField({ page, readOnly, autoFocus, fieldRef, onEnter }: TitleFieldProps) {
  /** What's typed and not saved yet. */
  const [draft, setDraft] = useState<string | null>(null);
  const unsaved = useRef<{ title: string; timer: ReturnType<typeof setTimeout> } | null>(null);
  const title = draft ?? page.title;
  const { id } = page;

  const save = () => {
    const waiting = unsaved.current;
    if (!waiting) return;
    clearTimeout(waiting.timer);
    unsaved.current = null;
    void updatePage(id, { title: waiting.title.trim() });
  };
  const saveRef = useRef(save);
  useEffect(() => {
    saveRef.current = save;
  });
  useEffect(() => () => saveRef.current(), []);

  // A long title wraps, so the field grows with it.
  useLayoutEffect(() => {
    const field = fieldRef.current;
    if (!field) return;
    const fit = () => {
      field.style.height = 'auto';
      field.style.height = `${field.scrollHeight}px`;
    };
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [fieldRef, title]);

  useEffect(() => {
    if (!autoFocus) return;
    fieldRef.current?.focus();
    fieldRef.current?.select();
  }, [autoFocus, fieldRef]);

  return (
    <textarea
      ref={fieldRef}
      className={p.title}
      rows={1}
      value={title}
      readOnly={readOnly}
      maxLength={300}
      placeholder="Untitled"
      aria-label="Title"
      enterKeyHint="next"
      onChange={(event) => {
        const next = event.target.value.replace(/\n/g, ' ');
        setDraft(next);
        if (unsaved.current) clearTimeout(unsaved.current.timer);
        unsaved.current = { title: next, timer: setTimeout(() => saveRef.current(), SAVE_AFTER_MS) };
      }}
      onBlur={() => {
        save();
        setDraft(null);
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
        event.preventDefault();
        onEnter();
      }}
    />
  );
}
