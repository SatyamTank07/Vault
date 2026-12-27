import React from 'react';
import { Calendar, CornerDownRight, Pencil, Pin, Repeat, Trash2 } from 'lucide-react';
import { useDecryptedHtml } from '../../lib/imageDecryption';
import { checklistProgress, describeRecurrence, formatNoteDate, isTask as isTaskNote } from '../../lib/noteText';
import { StatusPill } from '../ui/StatusControl';
import { TagDots } from '../Tags/TagChips';
import { useTags } from '../../lib/tags';
import ui from '../ui/ui.module.css';
import styles from './NoteCard.module.css';

export interface Note {
  id: string;
  title: string;
  content: string;
  created_at: string;
  updated_at: string;
  scheduled_date: string | null;
  scheduled_time: string | null;
  status: string | null;
  canvas_name?: string | null;
  recurrence_rule?: string | null;
  recurrence_interval?: number;
  recurrence_end_date?: string | null;
  end_date?: string | null;
  parent_note_id?: string | null;
  canvas_only?: boolean;
  tag_ids?: string[];
  pinned?: boolean;
}

interface NoteCardProps {
  note: Note;
  onOpen: (note: Note) => void;
  onDelete: (id: string) => void;
  onTogglePin?: (note: Note) => void;
  onUpdateSchedule?: (noteId: string, date: string | null, time: string | null, status: string) => void;
  /** Open the editor with its schedule popover (repeat, time, end date). */
  onEditSchedule?: (note: Note) => void;
  cryptoKey?: CryptoKey | null;
  parentNote?: Note;
}

function formatCreated(dateString: string): string {
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' }).format(new Date(dateString));
}

export const NoteCard: React.FC<NoteCardProps> = ({
  note,
  onOpen,
  onDelete,
  onTogglePin,
  onUpdateSchedule,
  onEditSchedule,
  cryptoKey,
  parentNote,
}) => {
  const decryptedHtml = useDecryptedHtml(note.content || '', cryptoKey);
  const isTask = isTaskNote(note);
  const isDone = isTask && note.status === 'done';
  const isSkipped = isTask && note.status === 'skipped';
  const tags = useTags();
  const progress = checklistProgress(note.content || '');
  const repeatLabel = note.recurrence_rule ? `Repeats: ${describeRecurrence(note)}. Edit` : 'Set repeat';

  return (
    <article
      className={`${styles.card} ${isDone ? styles.done : ''} ${isSkipped ? styles.skipped : ''}`}
      onClick={() => onOpen(note)}
      tabIndex={0}
      aria-label={`Note: ${note.title || 'Untitled'}`}
      onKeyDown={(event) => {
        if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) {
          event.preventDefault();
          onOpen(note);
        }
      }}
    >
      <div className={styles.body}>
        <div className={styles.head}>
          <h3 className={styles.title}>{note.title || 'Untitled'}</h3>
          {onTogglePin && (
            <button
              type="button"
              className={`${ui.iconBtn} ${ui.iconSm} ${styles.pin} ${note.pinned ? `${ui.on} ${styles.pinned}` : ''}`}
              onClick={(event) => {
                event.stopPropagation();
                onTogglePin(note);
              }}
              aria-pressed={Boolean(note.pinned)}
              title={note.pinned ? 'Unpin' : 'Pin to top'}
              aria-label={note.pinned ? 'Unpin note' : 'Pin note to top'}
            >
              <Pin size={14} />
            </button>
          )}
          {note.scheduled_date && onEditSchedule && (
            <button
              type="button"
              className={`${ui.iconBtn} ${ui.iconSm} ${note.recurrence_rule ? ui.on : ''}`}
              onClick={(event) => {
                event.stopPropagation();
                onEditSchedule(note);
              }}
              title={repeatLabel}
              aria-label={repeatLabel}
            >
              <Repeat size={14} />
            </button>
          )}
        </div>

        <div className={styles.meta}>
          {isTask && (
            <StatusPill
              status={note.status}
              label={note.title}
              onChange={
                onUpdateSchedule
                  ? (next) => onUpdateSchedule(note.id, note.scheduled_date, note.scheduled_time, next)
                  : undefined
              }
            />
          )}
          {note.scheduled_date && (
            <span className={`${ui.dateChip} ${ui.dateSet}`}>
              <Calendar size={12} />
              {formatNoteDate(note)}
            </span>
          )}
          {!isTask && <span className="tnum">Note · {formatCreated(note.created_at)}</span>}
        </div>

        {(note.canvas_name || parentNote) && (
          <div className={styles.meta}>
            {note.canvas_name && <span className={`${ui.chip} ${ui.chipCanvas}`}>{note.canvas_name}</span>}
            {parentNote && (
              <button
                type="button"
                className={ui.chip}
                onClick={(event) => {
                  event.stopPropagation();
                  onOpen(parentNote);
                }}
                title={`Part of ${parentNote.title || 'Untitled'}`}
              >
                <CornerDownRight size={12} />
                <span className={ui.chipLabel}>{parentNote.title || 'Untitled'}</span>
              </button>
            )}
          </div>
        )}

        <div
          className={styles.rich}
          // A link opens in a new tab (its own target="_blank") without also opening the note.
          onClick={(event) => {
            if ((event.target as HTMLElement).closest('a')) event.stopPropagation();
          }}
          dangerouslySetInnerHTML={{ __html: decryptedHtml }}
        />
      </div>

      <footer className={styles.foot}>
        <TagDots tags={tags} ids={note.tag_ids} />
        {progress && (
          <span className={`${styles.progress} tnum`} title="Checklist progress">
            <span className={styles.bar}>
              <i style={{ width: `${(progress.done / progress.total) * 100}%` }} />
            </span>
            {progress.done}/{progress.total}
          </span>
        )}
        <span className={styles.actions}>
          <button
            type="button"
            className={`${ui.iconBtn} ${ui.iconSm}`}
            onClick={(event) => {
              event.stopPropagation();
              onOpen(note);
            }}
            title="Edit note"
            aria-label="Edit note"
          >
            <Pencil size={13} />
          </button>
          <button
            type="button"
            className={`${ui.iconBtn} ${ui.iconSm} ${ui.iconDanger}`}
            onClick={(event) => {
              event.stopPropagation();
              onDelete(note.id);
            }}
            title="Delete note"
            aria-label="Delete note"
          >
            <Trash2 size={13} />
          </button>
        </span>
      </footer>
    </article>
  );
};
