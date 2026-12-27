import { useEffect } from 'react';
import styles from './Toast.module.css';
import ui from './ui.module.css';

interface ToastProps {
  message: string;
  onClose: () => void;
  /** A second button, such as Undo. */
  action?: { label: string; run: () => void };
}

const VISIBLE_MS = 10_000;

/** A short message at the bottom of the screen that goes away by itself. */
export function Toast({ message, onClose, action }: ToastProps) {
  useEffect(() => {
    const timer = setTimeout(onClose, VISIBLE_MS);
    return () => clearTimeout(timer);
  }, [message, onClose]);

  return (
    <div className={styles.toast} role="status">
      <span>{message}</span>
      {action && (
        <button
          type="button"
          className={`${ui.btn} ${ui.primary} ${ui.sm}`}
          onClick={() => {
            onClose();
            action.run();
          }}
        >
          {action.label}
        </button>
      )}
      <button type="button" className={`${ui.btn} ${ui.ghost} ${ui.sm}`} onClick={onClose}>
        OK
      </button>
    </div>
  );
}
