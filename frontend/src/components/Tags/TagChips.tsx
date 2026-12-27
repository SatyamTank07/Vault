import React from 'react';
import type { Tag } from '../../lib/tags';
import styles from './Tags.module.css';

/** The tags of one note, as small coloured chips. Ids of deleted tags are skipped. */
export const TagChips: React.FC<{ tags: Tag[]; ids?: string[] }> = ({ tags, ids }) => {
  const own = tags.filter((tag) => ids?.includes(tag.id));
  if (own.length === 0) return null;
  return (
    <div className={styles.row}>
      {own.map((tag) => (
        <span key={tag.id} className={`${styles.tag} ${styles[tag.color] ?? styles.slate}`}>
          <span>{tag.name}</span>
        </span>
      ))}
    </div>
  );
};

const MAX_DOTS = 3;

/** The quieter form used on cards: a coloured dot and name, with the rest counted as "+N". */
export const TagDots: React.FC<{ tags: Tag[]; ids?: string[] }> = ({ tags, ids }) => {
  const own = tags.filter((tag) => ids?.includes(tag.id));
  if (own.length === 0) return null;
  const rest = own.slice(MAX_DOTS);
  return (
    <span className={styles.dots}>
      {own.slice(0, MAX_DOTS).map((tag) => (
        <span key={tag.id} className={`${styles.dotTag} ${styles[tag.color] ?? styles.slate}`}>
          <span className={styles.dot} />
          <span className={styles.dotName}>{tag.name}</span>
        </span>
      ))}
      {rest.length > 0 && <span title={rest.map((tag) => tag.name).join(', ')}>+{rest.length}</span>}
    </span>
  );
};
