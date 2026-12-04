import { useEffect, useId, type ReactNode } from 'react';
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

/** A dialog: centred on desktop, a bottom sheet on phones. Closes on Escape or a click outside. */
export function Sheet({ title, onClose, wide, children }: SheetProps) {
  const titleId = useId();

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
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
      <div className={`${h.sheet} ${wide ? h.sheetWide : ''}`} role="dialog" aria-modal="true" aria-labelledby={titleId}>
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
