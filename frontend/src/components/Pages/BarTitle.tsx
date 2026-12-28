import { useState } from 'react';
import type { Page } from '../../lib/pages/store';
import p from './pages.module.css';
import { useTitleDraft } from './useTitleDraft';
import { titleOf } from './view';

/** The title in the bar of a page that has no title of its own below: click it to rename the page. */
export function BarTitle({ page, readOnly, autoFocus }: { page: Page; readOnly: boolean; autoFocus: boolean }) {
  const [editing, setEditing] = useState(autoFocus);
  const { title, change, finish } = useTitleDraft(page);

  if (!editing || readOnly) {
    return (
      <button type="button" className={p.barTitle} onClick={() => setEditing(true)} title={readOnly ? undefined : 'Rename'}>
        {titleOf(page)}
      </button>
    );
  }
  return (
    <input
      className={p.barInput}
      value={title}
      autoFocus
      maxLength={300}
      placeholder="Untitled"
      aria-label="Title"
      enterKeyHint="done"
      onFocus={(event) => event.currentTarget.select()}
      onChange={(event) => change(event.target.value)}
      onBlur={() => {
        finish();
        setEditing(false);
      }}
      onKeyDown={(event) => {
        if ((event.key !== 'Enter' && event.key !== 'Escape') || event.nativeEvent.isComposing) return;
        event.currentTarget.blur();
      }}
    />
  );
}
