import { useCallback, useState } from 'react';
import { Clock, Files, Folder as FolderIcon, FolderOpen, MoreHorizontal, Pin, Plus, Trash2 } from 'lucide-react';
import type { Folder, Page } from '../../lib/pages/store';
import { useTags } from '../../lib/tags';
import tagStyles from '../Tags/Tags.module.css';
import { Menu } from '../ui/Menu';
import { FolderItems } from './FolderMenu';
import { PageIcon } from './PageIcon';
import p from './pages.module.css';
import { sortPages, titleOf, usePagesContext, type Place } from './view';

export interface PlacesProps {
  /** Null while a page is open. */
  place: Place | null;
  onGo: (place: Place) => void;
  tagId: string | null;
  onTag: (id: string | null) => void;
  onNewFolder: () => void;
  onRenameFolder: (folder: Folder) => void;
  onDeleteFolder: (folder: Folder) => void;
}

interface SidebarProps extends PlacesProps {
  openPage: Page | null;
  onManageTags: () => void;
}

export function Sidebar(props: SidebarProps) {
  const { place, onGo, tagId, onTag, onNewFolder, onRenameFolder, onDeleteFolder, openPage, onManageTags } = props;
  const { state, live, folders, folderOf, openPage: open } = usePagesContext();
  const tags = useTags();
  const [menu, setMenu] = useState<{ folder: Folder; anchor: HTMLElement } | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  const trashed = [...state.pages.values()].filter((page) => page.trashed_at).length;
  const openFolder = openPage ? folderOf(openPage)?.id : undefined;

  const row = (kind: 'all' | 'pinned' | 'recent' | 'trash', label: string, icon: React.ReactNode, count?: number) => (
    <button
      type="button"
      className={`${p.sideRow} ${place?.kind === kind ? p.sideOn : ''}`}
      aria-current={place?.kind === kind ? 'page' : undefined}
      onClick={() => onGo({ kind })}
    >
      {icon}
      <span>{label}</span>
      {!!count && <em>{count}</em>}
    </button>
  );

  return (
    <nav className={p.side} aria-label="Pages">
      {row('all', 'All pages', <Files size={16} />, live.length)}
      {row('pinned', 'Pinned', <Pin size={16} />, live.filter((page) => page.pinned).length)}
      {row('recent', 'Recent', <Clock size={16} />)}

      <div className={p.sideHead}>
        Folders
        <button type="button" className={p.sideAdd} onClick={onNewFolder} aria-label="New folder" title="New folder">
          <Plus size={15} />
        </button>
      </div>
      {folders.map((folder) => {
        const pages = live.filter((page) => page.folder_id === folder.id);
        const on = place?.kind === 'folder' && place.id === folder.id;
        const expanded = openFolder === folder.id;
        return (
          <div key={folder.id} className={p.sideFolder}>
            <button
              type="button"
              className={`${p.sideRow} ${on ? p.sideOn : ''}`}
              aria-current={on ? 'page' : undefined}
              onClick={() => onGo({ kind: 'folder', id: folder.id })}
            >
              {on || expanded ? <FolderOpen size={16} /> : <FolderIcon size={16} />}
              <span>{folder.name}</span>
              {pages.length > 0 && <em>{pages.length}</em>}
            </button>
            <button
              type="button"
              className={p.sideMore}
              aria-label={`Options for ${folder.name}`}
              aria-haspopup="menu"
              onClick={(event) => setMenu({ folder, anchor: event.currentTarget })}
            >
              <MoreHorizontal size={15} />
            </button>
            {expanded &&
              sortPages(pages, 'edited').map((page) => (
                <button
                  key={page.id}
                  type="button"
                  className={`${p.sideRow} ${p.sideIn} ${page.id === openPage?.id ? p.sideOn : ''}`}
                  aria-current={page.id === openPage?.id ? 'page' : undefined}
                  onClick={() => open(page.id)}
                >
                  <PageIcon type={page.type} size={15} />
                  <span>{titleOf(page)}</span>
                </button>
              ))}
          </div>
        );
      })}
      {folders.length === 0 && <p className={p.sideHint}>Group pages that belong together.</p>}

      <div className={p.sideHead}>
        Tags
        <button type="button" className={p.sideManage} onClick={onManageTags}>
          Manage
        </button>
      </div>
      {tags.length > 0 && (
        <div className={p.sideTags}>
          {tags.map((tag) => (
            <button
              key={tag.id}
              type="button"
              className={`${tagStyles.tag} ${tagStyles[tag.color] ?? tagStyles.slate} ${tagId === tag.id ? tagStyles.on : ''}`}
              aria-pressed={tagId === tag.id}
              onClick={() => onTag(tagId === tag.id ? null : tag.id)}
            >
              <span>{tag.name}</span>
            </button>
          ))}
        </div>
      )}
      <div className={p.grow} />
      {row('trash', 'Trash', <Trash2 size={16} />, trashed)}

      {menu && (
        <Menu anchor={menu.anchor} open onClose={closeMenu} label={menu.folder.name}>
          <FolderItems
            onRename={() => {
              closeMenu();
              onRenameFolder(menu.folder);
            }}
            onDelete={() => {
              closeMenu();
              onDeleteFolder(menu.folder);
            }}
          />
        </Menu>
      )}
    </nav>
  );
}
