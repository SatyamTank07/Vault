import React, { useEffect, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { createTag, deleteTag, recolorTag, renameTag, TAG_COLORS, useTags, type Tag } from '../../lib/tags';
import { ConfirmModal } from '../ConfirmModal/ConfirmModal';
import ui from '../ui/ui.module.css';
import styles from './Tags.module.css';

const nextColor = (color: string) =>
  TAG_COLORS[(TAG_COLORS.indexOf(color as (typeof TAG_COLORS)[number]) + 1) % TAG_COLORS.length];

/** Add, rename, recolour and delete tags. */
export const TagManager: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const tags = useTags();
  const [draft, setDraft] = useState('');
  const [doomed, setDoomed] = useState<Tag | null>(null);

  useEffect(() => {
    if (doomed) return; // the confirm dialog handles Escape itself
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [doomed, onClose]);

  const taken = (name: string, except?: string) =>
    tags.some((tag) => tag.id !== except && tag.name.toLowerCase() === name.toLowerCase());

  const add = (event: React.FormEvent) => {
    event.preventDefault();
    const name = draft.trim();
    if (!name || taken(name)) return;
    setDraft('');
    void createTag(name, tags);
  };

  const rename = (tag: Tag, input: HTMLInputElement) => {
    const name = input.value.trim();
    if (!name || taken(name, tag.id)) input.value = tag.name;
    else if (name !== tag.name) void renameTag(tag.id, name);
  };

  return (
    <>
      <div className={ui.scrim} onClick={onClose}>
        <div className={ui.dialog} role="dialog" aria-modal="true" aria-label="Manage tags" onClick={(e) => e.stopPropagation()}>
          <h2 className={ui.dialogTitle}>Manage tags</h2>
          <div className={styles.list}>
            {tags.length === 0 && <p className={styles.empty}>No tags yet.</p>}
            {tags.map((tag) => (
              <div key={tag.id} className={styles.item}>
                <button
                  type="button"
                  className={`${styles.swatch} ${styles[tag.color] ?? styles.slate}`}
                  onClick={() => void recolorTag(tag.id, nextColor(tag.color))}
                  title="Change colour"
                  aria-label={`Change colour of ${tag.name}`}
                />
                <input
                  // Re-mounts when the name changes elsewhere, e.g. on another device.
                  key={tag.name}
                  className={styles.input}
                  defaultValue={tag.name}
                  maxLength={40}
                  aria-label={`Name of tag ${tag.name}`}
                  onBlur={(event) => rename(tag, event.currentTarget)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') event.currentTarget.blur();
                  }}
                />
                <button
                  type="button"
                  className={`${ui.iconBtn} ${ui.iconDanger}`}
                  onClick={() => setDoomed(tag)}
                  title="Delete tag"
                  aria-label={`Delete tag ${tag.name}`}
                >
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
          </div>
          <form onSubmit={add}>
            <input
              className={styles.input}
              value={draft}
              maxLength={40}
              placeholder="New tag, then Enter"
              aria-label="New tag name"
              onChange={(event) => setDraft(event.target.value)}
            />
          </form>
          <div className={ui.dialogActions}>
            <button type="button" className={`${ui.btn} ${ui.primary}`} onClick={onClose}>
              Close
            </button>
          </div>
        </div>
      </div>
      <ConfirmModal
        isOpen={doomed !== null}
        title="Delete tag"
        message={`"${doomed?.name ?? ''}" will be removed from everything that has it. Your notes and pages are kept.`}
        confirmText="Delete tag"
        onCancel={() => setDoomed(null)}
        onConfirm={() => {
          if (doomed) void deleteTag(doomed.id);
          setDoomed(null);
        }}
      />
    </>
  );
};
