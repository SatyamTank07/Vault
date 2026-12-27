import { FileText, Shapes, Table2, Upload } from 'lucide-react';
import type { PageType } from '../../lib/pages/types';
import { Menu, MenuItem, MenuSeparator } from '../ui/Menu';
import p from './pages.module.css';

interface NewPageMenuProps {
  anchor: HTMLElement;
  onClose: () => void;
  onNew: (type: PageType) => void;
  onImport: () => void;
}

export function NewPageMenu({ anchor, onClose, onNew, onImport }: NewPageMenuProps) {
  const pick = (action: () => void) => () => {
    onClose();
    action();
  };
  return (
    <Menu anchor={anchor} open onClose={onClose} align="end" label="New page" minWidth={280}>
      <MenuItem icon={<FileText size={18} />} onSelect={pick(() => onNew('doc'))}>
        <span className={p.menuText}>
          <b>Doc</b>
          <small>Write with headings, lists and tables</small>
        </span>
      </MenuItem>
      <MenuItem icon={<Shapes size={18} />} onSelect={pick(() => onNew('drawing'))}>
        <span className={p.menuText}>
          <b>Drawing</b>
          <small>Sketch, map things out, add images</small>
        </span>
      </MenuItem>
      <MenuItem icon={<Table2 size={18} />} onSelect={pick(() => onNew('sheet'))}>
        <span className={p.menuText}>
          <b>Sheet</b>
          <small>Rows, columns and formulas</small>
        </span>
      </MenuItem>
      <MenuSeparator />
      <MenuItem icon={<Upload size={18} />} onSelect={pick(onImport)}>
        <span className={p.menuText}>
          <b>Import a file</b>
          <small>Markdown, Excalidraw, Excel or CSV</small>
        </span>
      </MenuItem>
    </Menu>
  );
}
