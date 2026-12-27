import { useState, type ReactNode } from 'react';
import { Copy, Download, Folder as FolderIcon, FolderInput, FolderX, Pin, PinOff, Tag, Trash2 } from 'lucide-react';
import { updatePage, type Page } from '../../lib/pages/store';
import { TagOptions } from '../Tags/TagPicker';
import { Menu, MenuItem, MenuSeparator } from '../ui/Menu';
import p from './pages.module.css';
import { EXPORTS, usePagesContext, type GetContent } from './view';

interface PageMenuProps {
  page: Page;
  anchor: HTMLElement | null;
  onClose: () => void;
  /** What's on screen, when the page is open. */
  getContent?: GetContent;
  /** Items shown before the usual ones. */
  children?: ReactNode;
}

/** What can be done with a page, on its card and in its bar. Mount it only while it is open. */
export function PageMenu({ page, anchor, onClose, getContent, children }: PageMenuProps) {
  const { folders, folderOf, duplicate, exportPage, trash } = usePagesContext();
  const [view, setView] = useState<'main' | 'folder' | 'tags' | 'export'>('main');

  const exports = EXPORTS[page.type];

  const pick = (action: () => unknown) => () => {
    onClose();
    void action();
  };

  // A new key for each view, so the menu is placed again for its new height.
  return (
    <Menu key={view} anchor={anchor} open onClose={onClose} align="end" label="Page" minWidth={210}>
      {view === 'folder' ? (
        <>
          {folders.map((folder) => (
            <MenuItem
              key={folder.id}
              icon={<FolderIcon size={15} />}
              selected={folderOf(page)?.id === folder.id}
              onSelect={pick(() => updatePage(page.id, { folder_id: folder.id }))}
            >
              {folder.name}
            </MenuItem>
          ))}
          <MenuItem
            icon={<FolderX size={15} />}
            selected={!folderOf(page)}
            onSelect={pick(() => updatePage(page.id, { folder_id: null }))}
          >
            No folder
          </MenuItem>
        </>
      ) : view === 'export' ? (
        exports.map(({ format, label, hint }) => (
          <MenuItem key={format} icon={<Download size={15} />} onSelect={pick(() => exportPage(page, format, getContent))}>
            <span className={p.menuText}>
              <b>{label}</b>
              <small>{hint}</small>
            </span>
          </MenuItem>
        ))
      ) : view === 'tags' ? (
        <TagOptions selected={page.tag_ids} onChange={(tag_ids) => void updatePage(page.id, { tag_ids })} />
      ) : (
        <>
          {children}
          <MenuItem
            icon={page.pinned ? <PinOff size={15} /> : <Pin size={15} />}
            onSelect={pick(() => updatePage(page.id, { pinned: !page.pinned }))}
          >
            {page.pinned ? 'Unpin' : 'Pin'}
          </MenuItem>
          <MenuItem icon={<FolderInput size={15} />} onSelect={() => setView('folder')}>
            Move to folder
          </MenuItem>
          <MenuItem icon={<Tag size={15} />} onSelect={() => setView('tags')}>
            Edit tags
          </MenuItem>
          <MenuItem icon={<Copy size={15} />} onSelect={pick(() => duplicate(page))}>
            Duplicate
          </MenuItem>
          {exports.length === 1 ? (
            <MenuItem icon={<Download size={15} />} onSelect={pick(() => exportPage(page, exports[0].format, getContent))}>
              Export as .{exports[0].format}
            </MenuItem>
          ) : exports.length > 1 ? (
            <MenuItem icon={<Download size={15} />} onSelect={() => setView('export')}>
              Export
            </MenuItem>
          ) : null}
          <MenuSeparator />
          <MenuItem danger icon={<Trash2 size={15} />} onSelect={pick(() => trash(page))}>
            Move to trash
          </MenuItem>
        </>
      )}
    </Menu>
  );
}
