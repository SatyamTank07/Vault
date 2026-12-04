import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import ui from '../ui/ui.module.css';
import h from './hisab.module.css';

interface SheetProps {
  title: string;
  onClose: () => void;
  wide?: boolean;
  children: ReactNode;
}

/** A dialog: centred on desktop, a bottom sheet on phones. Closes on Escape or a click outside; keeps focus inside while open. */
export function Sheet({ title, onClose, wide, children }: SheetProps) {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  // Taken during render, before a child's autoFocus moves focus.
  const [opener] = useState(() => (document.activeElement instanceof HTMLElement ? document.activeElement : null));

  // Move focus into the dialog (unless a field already took it with autoFocus) and give it back on close.
  useEffect(() => {
    const panel = panelRef.current;
    if (panel && !panel.contains(document.activeElement)) panel.focus();
    return () => opener?.focus();
  }, [opener]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
      const panel = panelRef.current;
      if (event.key !== 'Tab' || !panel) return;
      // Keep Tab inside the dialog.
      const items = panel.querySelectorAll<HTMLElement>(
        'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])',
      );
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && (document.activeElement === first || document.activeElement === panel)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return createPortal(
    <div
      className={h.scrim}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div ref={panelRef} tabIndex={-1} className={`${h.sheet} ${wide ? h.sheetWide : ''}`} role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <div className={h.grabber} aria-hidden="true" />
        <div className={h.sheetHead}>
          <h2 id={titleId} className={h.sheetTitle}>
            {title}
          </h2>
          <button type="button" className={ui.iconBtn} onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </div>
        {children}
      </div>
    </div>,
    document.body,
  );
}
