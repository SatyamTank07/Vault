import { useState, type ReactNode } from 'react';
import { Copy, Download, Folder as FolderIcon, FolderInput, FolderX, Pin, PinOff, Tag, Trash2 } from 'lucide-react';
import { updatePage, type Page } from '../../lib/pages/store';
import { TagOptions } from '../Tags/TagPicker';
import { Menu, MenuItem, MenuSeparator } from '../ui/Menu';
import { usePagesContext } from './view';

interface PageMenuProps {
  page: Page;
  anchor: HTMLElement | null;
  onClose: () => void;
  /** What's on screen, when the page is open. */
  getHtml?: () => string;
  /** Items shown before the usual ones. */
  children?: ReactNode;
}

/** What can be done with a page, on its card and in its bar. Mount it only while it is open. */
export function PageMenu({ page, anchor, onClose, getHtml, children }: PageMenuProps) {
  const { folders, folderOf, duplicate, exportPage, trash } = usePagesContext();
  const [view, setView] = useState<'main' | 'folder' | 'tags'>('main');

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
          {page.type === 'doc' && (
            <MenuItem icon={<Download size={15} />} onSelect={pick(() => exportPage(page, getHtml?.()))}>
              Export as .md
            </MenuItem>
          )}
          <MenuSeparator />
          <MenuItem danger icon={<Trash2 size={15} />} onSelect={pick(() => trash(page))}>
            Move to trash
          </MenuItem>
        </>
      )}
    </Menu>
  );
}
