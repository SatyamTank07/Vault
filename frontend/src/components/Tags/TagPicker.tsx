import React, { useCallback, useState } from 'react';
import { Tag as TagIcon } from 'lucide-react';
import { createTag, useTags } from '../../lib/tags';
import { Menu, MenuItem } from '../ui/Menu';
import styles from './Tags.module.css';

interface TagOptionsProps {
  selected: string[];
  onChange: (ids: string[]) => void;
}

/** The contents of a tags menu: every tag to tick or untick, and a field for a new one. */
export const TagOptions: React.FC<TagOptionsProps> = ({ selected, onChange }) => {
  const tags = useTags();
  const [draft, setDraft] = useState('');

  const toggle = (id: string) =>
    onChange(selected.includes(id) ? selected.filter((other) => other !== id) : [...selected, id]);

  const add = async () => {
    const name = draft.trim();
    if (!name) return;
    setDraft('');
    const existing = tags.find((tag) => tag.name.toLowerCase() === name.toLowerCase());
    const id = existing?.id ?? (await createTag(name, tags));
    if (!selected.includes(id)) onChange([...selected, id]);
  };

  return (
    <>
      {tags.map((tag) => (
        <MenuItem
          key={tag.id}
          selected={selected.includes(tag.id)}
          icon={<span className={`${styles.dot} ${styles[tag.color] ?? styles.slate}`} />}
          onSelect={() => toggle(tag.id)}
        >
          {tag.name}
        </MenuItem>
      ))}
      <div className={styles.newRow}>
        <input
          className={styles.input}
          value={draft}
          maxLength={40}
          placeholder="New tag, then Enter"
          aria-label="New tag name"
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter') return;
            event.preventDefault();
            void add();
          }}
        />
      </div>
    </>
  );
};

interface TagPickerProps extends TagOptionsProps {
  /** Class of the button that opens the picker, so it matches its neighbours. */
  className: string;
}

/** Pick a note's tags, or type a new one. */
export const TagPicker: React.FC<TagPickerProps> = ({ selected, onChange, className }) => {
  const tags = useTags();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const close = useCallback(() => setAnchor(null), []);
  const count = tags.filter((tag) => selected.includes(tag.id)).length;

  return (
    <>
      <button
        type="button"
        className={className}
        onClick={(event) => {
          const target = event.currentTarget;
          setAnchor((prev) => (prev ? null : target));
        }}
        aria-haspopup="menu"
        aria-expanded={anchor !== null}
      >
        <TagIcon size={13} />
        <span>{count ? `Tags (${count})` : 'Add tag'}</span>
      </button>
      <Menu anchor={anchor} open={anchor !== null} onClose={close} label="Tags" minWidth={200}>
        <TagOptions selected={selected} onChange={onChange} />
      </Menu>
    </>
  );
};
