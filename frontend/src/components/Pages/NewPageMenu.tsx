import { FileText, Upload } from 'lucide-react';
import { Menu, MenuItem, MenuSeparator } from '../ui/Menu';
import p from './pages.module.css';

interface NewPageMenuProps {
  anchor: HTMLElement;
  onClose: () => void;
  onNewDoc: () => void;
  onImport: () => void;
}

export function NewPageMenu({ anchor, onClose, onNewDoc, onImport }: NewPageMenuProps) {
  const pick = (action: () => void) => () => {
    onClose();
    action();
  };
  return (
    <Menu anchor={anchor} open onClose={onClose} align="end" label="New page" minWidth={280}>
      <MenuItem icon={<FileText size={18} />} onSelect={pick(onNewDoc)}>
        <span className={p.menuText}>
          <b>Doc</b>
          <small>Write with headings, lists and tables</small>
        </span>
      </MenuItem>
      <MenuSeparator />
      <MenuItem icon={<Upload size={18} />} onSelect={pick(onImport)}>
        <span className={p.menuText}>
          <b>Import a file</b>
          <small>Markdown (.md)</small>
        </span>
      </MenuItem>
    </Menu>
  );
}
