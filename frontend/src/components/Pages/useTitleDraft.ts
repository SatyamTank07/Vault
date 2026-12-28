import { useEffect, useRef, useState } from 'react';
import { updatePage, type Page } from '../../lib/pages/store';

const SAVE_AFTER_MS = 600;

/** A page's title while it is being typed. It saves itself, also when the field goes away. */
export function useTitleDraft({ id, title }: Page) {
  /** What's typed and not saved yet. */
  const [draft, setDraft] = useState<string | null>(null);
  const unsaved = useRef<{ title: string; timer: ReturnType<typeof setTimeout> } | null>(null);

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

  return {
    title: draft ?? title,
    change: (value: string) => {
      const next = value.replace(/\n/g, ' ');
      setDraft(next);
      if (unsaved.current) clearTimeout(unsaved.current.timer);
      unsaved.current = { title: next, timer: setTimeout(() => saveRef.current(), SAVE_AFTER_MS) };
    },
    finish: () => {
      save();
      setDraft(null);
    },
  };
}
