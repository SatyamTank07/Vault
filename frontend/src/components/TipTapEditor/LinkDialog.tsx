import React, { useEffect, useId, useState } from 'react';
import { createPortal } from 'react-dom';
import ui from '../ui/ui.module.css';
import styles from './LinkDialog.module.css';

// The schemes the editor's link mark accepts; anything else (javascript:, data:, ...) is refused.
const ALLOWED_SCHEMES = ['http', 'https', 'ftp', 'ftps', 'mailto', 'tel', 'callto', 'sms', 'cid', 'xmpp'];

/** Returns the href to store, or null if the URL uses a scheme that isn't allowed. */
const normalizeLinkUrl = (input: string): string | null => {
  const url = input.trim();
  const scheme = url.match(/^([a-z][a-z0-9+.-]*):/i)?.[1]?.toLowerCase();
  if (!scheme) return `https://${url}`;
  return ALLOWED_SCHEMES.includes(scheme) ? url : null;
};

export interface LinkDialogValues {
  href: string;
  /** Text to insert when nothing was selected; empty means "use the URL". */
  text: string;
}

interface LinkDialogProps {
  initialUrl: string;
  /** Show a "Text" field: only when nothing is selected, so there is no text to link yet. */
  askForText: boolean;
  /** Editing a link that exists: the title says so and a Remove button appears. */
  isEditing: boolean;
  onSave: (values: LinkDialogValues) => void;
  onRemove: () => void;
  onCancel: () => void;
}

export const LinkDialog: React.FC<LinkDialogProps> = ({
  initialUrl,
  askForText,
  isEditing,
  onSave,
  onRemove,
  onCancel,
}) => {
  const titleId = useId();
  const urlId = useId();
  const textId = useId();
  const [url, setUrl] = useState(initialUrl);
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    // Capture phase on window, so Escape closes only this dialog and not the note behind it.
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      event.preventDefault();
      onCancel();
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [onCancel]);

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    // React bubbles portal events through the component tree: without this, Save would also
    // submit the note's own form around the editor.
    event.stopPropagation();
    if (!url.trim()) {
      if (isEditing) onRemove();
      else setError('Enter a URL.');
      return;
    }
    const href = normalizeLinkUrl(url);
    if (!href) {
      setError('This kind of link is not allowed.');
      return;
    }
    onSave({ href, text: text.trim() });
  };

  return createPortal(
    // Keep clicks and keys inside the dialog from reaching the note's handlers (see handleSubmit).
    <div
      className={ui.scrim}
      onMouseDown={onCancel}
      onClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <form
        className={ui.dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onMouseDown={(event) => event.stopPropagation()}
        onSubmit={handleSubmit}
      >
        <h2 id={titleId} className={ui.dialogTitle}>
          {isEditing ? 'Edit link' : 'Add link'}
        </h2>

        <label htmlFor={urlId} className={styles.label}>
          URL
        </label>
        <input
          id={urlId}
          className={styles.input}
          type="text"
          inputMode="url"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          placeholder="example.com"
          value={url}
          onChange={(event) => {
            setUrl(event.target.value);
            setError(null);
          }}
          autoFocus
        />

        {askForText && (
          <>
            <label htmlFor={textId} className={styles.label}>
              Text <span className={styles.optional}>(optional)</span>
            </label>
            <input
              id={textId}
              className={styles.input}
              type="text"
              placeholder="Shown instead of the URL"
              value={text}
              onChange={(event) => setText(event.target.value)}
            />
          </>
        )}

        {error && (
          <p className={styles.error} role="alert">
            {error}
          </p>
        )}

        <div className={`${ui.dialogActions} ${styles.actions}`}>
          {isEditing && (
            <button type="button" className={`${ui.btn} ${styles.remove}`} onClick={onRemove}>
              Remove
            </button>
          )}
          <button type="button" className={`${ui.btn} ${ui.ghost}`} onClick={onCancel}>
            Cancel
          </button>
          <button type="submit" className={`${ui.btn} ${ui.primary}`}>
            Save
          </button>
        </div>
      </form>
    </div>,
    document.body
  );
};
