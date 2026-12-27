import { useEffect, useId, useState } from 'react';
import { createPortal } from 'react-dom';
import ui from '../ui/ui.module.css';
import p from './pages.module.css';

interface NameDialogProps {
  title: string;
  initial: string;
  confirmText: string;
  onSave: (name: string) => void;
  onClose: () => void;
}

/** Asks for a folder's name. */
export function NameDialog({ title, initial, confirmText, onSave, onClose }: NameDialogProps) {
  const titleId = useId();
  const [name, setName] = useState(initial);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return createPortal(
    <div className={ui.scrim} onClick={onClose}>
      <form
        className={ui.dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(event) => event.stopPropagation()}
        onSubmit={(event) => {
          event.preventDefault();
          if (!name.trim()) return;
          onSave(name.trim());
          onClose();
        }}
      >
        <h2 id={titleId} className={ui.dialogTitle}>
          {title}
        </h2>
        <input
          className={p.field}
          value={name}
          maxLength={80}
          placeholder="Folder name"
          aria-label="Folder name"
          autoFocus
          onFocus={(event) => event.target.select()}
          onChange={(event) => setName(event.target.value)}
        />
        <div className={ui.dialogActions}>
          <button type="button" className={`${ui.btn} ${ui.ghost}`} onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className={`${ui.btn} ${ui.primary}`} disabled={!name.trim()}>
            {confirmText}
          </button>
        </div>
      </form>
    </div>,
    document.body,
  );
}
