import { lazy, Suspense, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { loadBody } from '../../lib/pages/body';
import { trashPage, updatePage, type Page } from '../../lib/pages/store';
import { formatWhenInline } from '../../lib/pages/text';
import { TipTapEditor } from '../TipTapEditor/TipTapEditor';
import ui from '../ui/ui.module.css';
import { SheetTable } from './editors/SheetTable';
import p from './pages.module.css';
import { titleOf, usePagesContext } from './view';

type Content = { status: 'loading' | 'missing' } | { status: 'ready'; content: unknown };

const DrawingPicture = lazy(() => import('./editors/DrawingPicture'));

function Version({ page, label, onKeep }: { page: Page; label: string; onKeep: () => void }) {
  const [content, setContent] = useState<Content>({ status: page.content === 'empty' ? 'missing' : 'loading' });

  useEffect(() => {
    let current = true;
    loadBody(page.id)
      .then((opened) => {
        if (current) setContent(opened?.body ? { status: 'ready', content: opened.body.content } : { status: 'missing' });
      })
      .catch((error) => {
        console.error('A version could not be read:', error);
        if (current) setContent({ status: 'missing' });
      });
    return () => {
      current = false;
    };
  }, [page.id]);

  return (
    <section className={p.version} aria-label={label}>
      <header>
        <div>
          <b>{label}</b>
          <span>Edited {formatWhenInline(page.edited_at)}</span>
        </div>
        <button type="button" className={`${ui.btn} ${ui.primary} ${ui.sm}`} onClick={onKeep}>
          Keep this one
        </button>
      </header>
      <div className={p.versionBody}>
        {content.status === 'ready' && page.type === 'drawing' ? (
          <Suspense fallback={<p className={p.pvNote}>Opening…</p>}>
            <DrawingPicture content={content.content} />
          </Suspense>
        ) : content.status === 'ready' && page.type === 'sheet' ? (
          <SheetTable content={content.content} />
        ) : content.status === 'ready' ? (
          <TipTapEditor content={typeof content.content === 'string' ? content.content : ''} noteId={page.id} readOnly page={READ_ONLY} />
        ) : (
          <p className={p.pvNote}>{content.status === 'loading' ? 'Opening…' : 'This version isn’t on this device yet.'}</p>
        )}
      </div>
    </section>
  );
}

const READ_ONLY = { placeholder: '', toolbar: () => null, header: null, onReady: () => {} };

interface CompareViewProps {
  original: Page;
  copy: Page;
  onClose: () => void;
}

/** Both versions of a page side by side, to pick one or keep the two as separate pages. */
export function CompareView({ original, copy, onClose }: CompareViewProps) {
  const { notify, openPage } = usePagesContext();

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const keep = async (kept: Page, other: Page) => {
    onClose();
    await updatePage(copy.id, { conflict_of: null });
    // The kept page takes the page's own name, whichever version it is.
    if (kept.id === copy.id) await updatePage(copy.id, { title: original.title, pinned: original.pinned });
    await trashPage(other.id);
    openPage(kept.id);
    notify('The other version is in the trash.');
  };

  return createPortal(
    <div className={ui.scrim} onClick={onClose}>
      <div
        className={p.compare}
        role="dialog"
        aria-modal="true"
        aria-label={`Two versions of ${titleOf(original)}`}
        onClick={(event) => event.stopPropagation()}
      >
        <div className={p.compareHead}>
          <h2 className={ui.dialogTitle}>Two versions of “{titleOf(original)}”</h2>
          <button type="button" className={ui.iconBtn} onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </div>
        <div className={p.versions}>
          <Version page={original} label="This page" onKeep={() => void keep(original, copy)} />
          <Version page={copy} label="The other version" onKeep={() => void keep(copy, original)} />
        </div>
        <div className={p.compareFoot}>
          <span>The one you don’t keep goes to the trash for 30 days.</span>
          <button
            type="button"
            className={`${ui.btn} ${ui.ghost}`}
            onClick={() => {
              onClose();
              void updatePage(copy.id, { conflict_of: null });
            }}
          >
            Keep both as pages
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
