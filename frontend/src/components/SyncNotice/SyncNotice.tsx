import { useCallback, useEffect, useState } from 'react';
import { PAGE_CONFLICT_EVENT, SYNC_CONFLICT_EVENT } from '../../lib/replica';
import { Toast } from '../ui/Toast';

const NOTE_MESSAGES: Record<string, string> = {
  copy: 'A note was changed on another device too. Both versions are kept; look for “conflicted copy”.',
  kept: 'A note you deleted was changed on another device, so it was kept.',
};
const PAGE_MESSAGES: Record<string, string> = {
  copy: 'A page in Notes was changed on another device too. Both versions are kept.',
  recreated: 'A page you edited was deleted on another device. Your version is saved as a new page.',
  kept: 'A page you deleted was changed on another device, so it was kept.',
};

/** Tells the user when sync had to keep two versions of a note or page. */
export function SyncNotice() {
  const [message, setMessage] = useState<string | null>(null);
  const close = useCallback(() => setMessage(null), []);

  useEffect(() => {
    const kindOf = (event: Event) => (event as CustomEvent<{ kind?: string }>).detail?.kind ?? 'copy';
    const onNote = (event: Event) => setMessage(NOTE_MESSAGES[kindOf(event)] ?? null);
    const onPage = (event: Event) => setMessage(PAGE_MESSAGES[kindOf(event)] ?? null);
    window.addEventListener(SYNC_CONFLICT_EVENT, onNote);
    window.addEventListener(PAGE_CONFLICT_EVENT, onPage);
    return () => {
      window.removeEventListener(SYNC_CONFLICT_EVENT, onNote);
      window.removeEventListener(PAGE_CONFLICT_EVENT, onPage);
    };
  }, []);

  return message ? <Toast message={message} onClose={close} /> : null;
}
