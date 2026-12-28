import { useEffect, useLayoutEffect, type RefObject } from 'react';
import type { Page } from '../../lib/pages/store';
import p from './pages.module.css';
import { useTitleDraft } from './useTitleDraft';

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
  const { title, change, finish } = useTitleDraft(page);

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
      onChange={(event) => change(event.target.value)}
      onBlur={finish}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
        event.preventDefault();
        onEnter();
      }}
    />
  );
}
