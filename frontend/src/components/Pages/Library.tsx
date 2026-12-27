import { useCallback, useState } from 'react';
import { ChevronDown, FolderPlus, LayoutGrid, List, SlidersHorizontal } from 'lucide-react';
import type { Page } from '../../lib/pages/store';
import type { PageType } from '../../lib/pages/types';
import { useOnline } from '../../lib/connectivity';
import type { TextIndex } from '../../lib/pages/textIndex';
import { useTags } from '../../lib/tags';
import tagStyles from '../Tags/Tags.module.css';
import { Menu, MenuItem, MenuSeparator } from '../ui/Menu';
import { SegmentedControl } from '../ui/SegmentedControl';
import { Toolbar } from '../ui/Toolbar';
import ui from '../ui/ui.module.css';
import { ConflictBanner } from './ConflictBanner';
import { FolderItems } from './FolderMenu';
import { PageIcon } from './PageIcon';
import { PageItems } from './PageItems';
import p from './pages.module.css';
import type { PlacesProps } from './Sidebar';
import { TrashView } from './TrashView';
import {
  NEW_PAGE_TYPES,
  otherVersion,
  SORT_LABELS,
  sortPages,
  useNarrow,
  usePagesContext,
  useSetting,
  type Place,
  type SortBy,
} from './view';

const TYPE_LABELS: Record<PageType, string> = { doc: 'Docs', drawing: 'Drawings', sheet: 'Sheets' };
const PLACE_TITLES = { all: 'All pages', pinned: 'Pinned', recent: 'Recent', trash: 'Trash' };
const SORTS = Object.keys(SORT_LABELS) as SortBy[];

interface LibraryProps extends PlacesProps {
  place: Place;
  recent: string[];
  text: TextIndex;
}

/** Home: the pages of the chosen folder, tag or list. */
export function Library(props: LibraryProps) {
  const { place, onGo, tagId, onTag, onNewFolder, onRenameFolder, onDeleteFolder, recent, text } = props;
  const { state, live, folders } = usePagesContext();
  const tags = useTags();
  const narrow = useNarrow();
  const online = useOnline();
  const [sortBy, setSortBy] = useSetting<SortBy>('sort', SORTS);
  const [layout, setLayout] = useSetting<'grid' | 'list'>('layout', ['grid', 'list']);
  const [type, setType] = useState<PageType | 'all'>('all');
  const [sortAnchor, setSortAnchor] = useState<HTMLElement | null>(null);
  const closeSort = useCallback(() => setSortAnchor(null), []);

  const folder = place.kind === 'folder' ? folders.find((other) => other.id === place.id) : undefined;
  const tag = tags.find((other) => other.id === tagId);
  // Types that can be made, and any that arrived from a device with a newer Vault.
  const types = [...new Set([...NEW_PAGE_TYPES, ...live.map((page) => page.type)])];

  let pages: Page[];
  if (place.kind === 'recent') pages = recent.flatMap((id) => live.find((page) => page.id === id) ?? []);
  else if (place.kind === 'pinned') pages = live.filter((page) => page.pinned);
  else if (place.kind === 'folder') pages = live.filter((page) => page.folder_id === place.id);
  else pages = live;
  if (tag) pages = pages.filter((page) => page.tag_ids.includes(tag.id));
  if (type !== 'all') pages = pages.filter((page) => page.type === type);
  if (place.kind !== 'recent') pages = sortPages(pages, sortBy);

  const title = place.kind === 'folder' ? (folder?.name ?? 'Folder') : PLACE_TITLES[place.kind];
  const conflicts = live.filter((page) => otherVersion(page, state.pages));

  const sortItems = SORTS.map((option) => (
    <MenuItem
      key={option}
      selected={sortBy === option}
      onSelect={() => {
        closeSort();
        setSortBy(option);
      }}
    >
      {SORT_LABELS[option]}
    </MenuItem>
  ));
  const toggleSort = (event: React.MouseEvent<HTMLElement>) => {
    const target = event.currentTarget;
    setSortAnchor((previous) => (previous ? null : target));
  };

  const chip = (label: string, target: Place) => {
    const on = target.kind === 'folder' ? folder?.id === target.id : place.kind === target.kind;
    return (
      <button
        key={target.kind === 'folder' ? target.id : target.kind}
        type="button"
        className={`${p.chip} ${on ? p.chipOn : ''}`}
        aria-pressed={on}
        onClick={() => onGo(target)}
      >
        {label}
      </button>
    );
  };

  const empty =
    live.length === 0 && !state.pulled && online ? (
      'Looking for your pages…'
    ) : live.length === 0 ? (
      <>
        <strong>Your first page starts here</strong>
        Use New page to write one, or to import a Markdown file.
      </>
    ) : tag ? (
      <>
        <strong>No pages tagged “{tag.name}” here</strong>
        Add the tag from a page’s menu.
      </>
    ) : place.kind === 'pinned' ? (
      <>
        <strong>Nothing pinned</strong>
        Pin a page from its menu to keep it within reach.
      </>
    ) : place.kind === 'recent' ? (
      <>
        <strong>Nothing opened yet</strong>
        Pages you open on this device show up here.
      </>
    ) : (
      <>
        <strong>This folder is empty</strong>
        New pages you make here go into it.
      </>
    );

  return (
    <>
      {narrow ? (
        <div className={p.chipBar}>
          <div className={p.chips}>
            {chip('All pages', { kind: 'all' })}
            {chip('Pinned', { kind: 'pinned' })}
            {chip('Recent', { kind: 'recent' })}
            {folders.map((other) => chip(other.name, { kind: 'folder', id: other.id }))}
            {tags.map((other) => (
              <button
                key={other.id}
                type="button"
                className={`${tagStyles.tag} ${tagStyles[other.color] ?? tagStyles.slate} ${tagId === other.id ? tagStyles.on : ''} ${p.tagChip}`}
                aria-pressed={tagId === other.id}
                onClick={() => onTag(tagId === other.id ? null : other.id)}
              >
                <span>{other.name}</span>
              </button>
            ))}
            {chip('Trash', { kind: 'trash' })}
          </div>
          <button type="button" className={ui.iconBtn} onClick={toggleSort} aria-label="Sort and folders" aria-haspopup="menu">
            <SlidersHorizontal size={17} />
          </button>
        </div>
      ) : (
        place.kind !== 'trash' && (
          <Toolbar
            left={
              types.length > 1 ? (
                <SegmentedControl<PageType | 'all'>
                  size="sm"
                  ariaLabel="Page type"
                  value={type}
                  onChange={setType}
                  options={[
                    { value: 'all', label: 'All' },
                    ...types.map((value) => ({ value, label: TYPE_LABELS[value], icon: <PageIcon type={value} size={15} /> })),
                  ]}
                />
              ) : (
                <>
                  <span className={ui.tbTitle}>{title}</span>
                  <span className={ui.tbSub}>
                    {pages.length} {pages.length === 1 ? 'page' : 'pages'}
                    {tag ? ` tagged “${tag.name}”` : ''}
                  </span>
                </>
              )
            }
            right={
              <>
                {place.kind !== 'recent' && (
                  <button type="button" className={`${ui.btn} ${ui.ghost} ${ui.sm}`} onClick={toggleSort} aria-haspopup="menu">
                    {SORT_LABELS[sortBy]}
                    <ChevronDown size={14} />
                  </button>
                )}
                <SegmentedControl<'grid' | 'list'>
                  size="sm"
                  iconOnly
                  ariaLabel="Layout"
                  value={layout}
                  onChange={setLayout}
                  options={[
                    { value: 'grid', icon: <LayoutGrid size={15} />, title: 'Grid' },
                    { value: 'list', icon: <List size={15} />, title: 'List' },
                  ]}
                />
              </>
            }
          />
        )
      )}
      {sortAnchor && (
        <Menu anchor={sortAnchor} open onClose={closeSort} align="end" label="Sort" minWidth={190}>
          {narrow && <div className={ui.menuLabel}>Sort by</div>}
          {sortItems}
          {narrow && (
            <>
              <MenuSeparator />
              <MenuItem
                icon={<FolderPlus size={15} />}
                onSelect={() => {
                  closeSort();
                  onNewFolder();
                }}
              >
                New folder
              </MenuItem>
              {folder && (
                <FolderItems
                  onRename={() => {
                    closeSort();
                    onRenameFolder(folder);
                  }}
                  onDelete={() => {
                    closeSort();
                    onDeleteFolder(folder);
                  }}
                />
              )}
            </>
          )}
        </Menu>
      )}

      <div className={p.scroll}>
        {place.kind === 'trash' ? (
          <TrashView />
        ) : (
          <>
            {conflicts.map((copy) => (
              <ConflictBanner key={copy.id} copy={copy} />
            ))}
            {pages.length === 0 ? (
              <div className={ui.empty}>{empty}</div>
            ) : (
              <PageItems pages={pages} blocks={text.blocks} layout={narrow ? 'phone' : layout} />
            )}
            {place.kind === 'all' && state.unreadable.length > 0 && (
              <p className={p.footNote}>
                {state.unreadable.length === 1 ? '1 page or folder' : `${state.unreadable.length} pages or folders`} can’t
                be read with this vault secret. Nothing was changed or deleted.
              </p>
            )}
          </>
        )}
      </div>
    </>
  );
}
