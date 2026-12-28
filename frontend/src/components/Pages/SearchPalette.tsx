import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Plus, Search } from 'lucide-react';
import type { Page } from '../../lib/pages/store';
import { highlight, searchPages, searchWords, type SearchHit } from '../../lib/pages/text';
import type { TextIndex } from '../../lib/pages/textIndex';
import ui from '../ui/ui.module.css';
import { PageIcon } from './PageIcon';
import p from './pages.module.css';
import { titleOf, usePagesContext } from './view';

const MAX_HITS = 30;
const MAX_RECENT = 6;

interface SearchPaletteProps {
  text: TextIndex;
  recent: string[];
  onNewDoc: (title: string) => void;
  onClose: () => void;
}

function Marked({ text, words }: { text: string; words: string[] }) {
  return highlight(text, words).map((part, i) => (part.match ? <mark key={i}>{part.text}</mark> : part.text));
}

/** Search in every page, from Cmd/Ctrl+K. The pages are already decrypted, so it works offline. */
export function SearchPalette({ text, recent, onNewDoc, onClose }: SearchPaletteProps) {
  const { live, folderOf, openPage } = usePagesContext();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const words = searchWords(query);

  const hits = useMemo<SearchHit[]>(() => {
    if (!query.trim()) {
      return recent
        .flatMap((id) => live.find((page) => page.id === id) ?? [])
        .slice(0, MAX_RECENT)
        .map((page) => ({ page, line: null }));
    }
    return searchPages(live, (id) => text.blocks.get(id) ?? [], query).slice(0, MAX_HITS);
  }, [live, query, recent, text.blocks]);

  const name = query.trim();
  const count = hits.length + (name ? 1 : 0);
  const current = Math.min(active, Math.max(count - 1, 0));

  useEffect(() => {
    listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [current]);

  const open = (page: Page) => {
    onClose();
    openPage(page.id);
  };
  const create = () => {
    onClose();
    onNewDoc(name);
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      onClose();
    } else if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && count > 0) {
      event.preventDefault();
      setActive((current + (event.key === 'ArrowDown' ? 1 : count - 1)) % count);
    } else if (event.key === 'Enter' && !event.nativeEvent.isComposing && count > 0) {
      event.preventDefault();
      if (current < hits.length) open(hits[current].page);
      else create();
    }
  };

  return createPortal(
    <div className={`${ui.scrim} ${p.paletteScrim}`} onClick={onClose}>
      <div
        className={p.palette}
        role="dialog"
        aria-modal="true"
        aria-label="Search all pages"
        onClick={(event) => event.stopPropagation()}
        onKeyDown={onKeyDown}
      >
        <div className={p.paletteInput}>
          <Search size={18} aria-hidden="true" />
          <input
            value={query}
            autoFocus
            autoComplete="off"
            placeholder="Search all pages"
            aria-label="Search all pages"
            role="combobox"
            aria-expanded={count > 0}
            aria-controls="page-results"
            onChange={(event) => {
              setQuery(event.target.value);
              setActive(0);
            }}
          />
          <button type="button" className={p.key} onClick={onClose} aria-label="Close search">
            Esc
          </button>
        </div>
        <div className={p.paletteList} id="page-results" role="listbox" ref={listRef}>
          {!name && hits.length > 0 && <div className={p.paletteLabel}>Recent</div>}
          {hits.map(({ page, line, where }, i) => (
            <button
              key={page.id}
              type="button"
              role="option"
              aria-selected={i === current}
              className={i === current ? p.paletteOn : ''}
              onMouseMove={() => setActive(i)}
              onClick={() => open(page)}
            >
              <PageIcon type={page.type} size={18} />
              <span className={p.rowText}>
                <b>{line === null ? <Marked text={titleOf(page)} words={words} /> : titleOf(page)}</b>
                {line !== null && (
                  <small>
                    {where && `${where}: `}
                    <Marked text={line} words={words} />
                  </small>
                )}
              </span>
              <em>{folderOf(page)?.name}</em>
            </button>
          ))}
          {name && hits.length === 0 && <p className={p.paletteNote}>No page mentions “{name}”.</p>}
          {!name && hits.length === 0 && <p className={p.paletteNote}>Search titles and everything you’ve written.</p>}
          {name && (
            <>
              <hr />
              <button
                type="button"
                role="option"
                aria-selected={current === hits.length}
                className={current === hits.length ? p.paletteOn : ''}
                onMouseMove={() => setActive(hits.length)}
                onClick={create}
              >
                <Plus size={18} />
                <span className={p.rowText}>
                  <b>New doc named “{name}”</b>
                </span>
              </button>
            </>
          )}
        </div>
        {text.waiting > 0 && (
          <p className={p.paletteFoot} role="status">
            Still reading {text.waiting} {text.waiting === 1 ? 'page' : 'pages'}
          </p>
        )}
      </div>
    </div>,
    document.body,
  );
}
