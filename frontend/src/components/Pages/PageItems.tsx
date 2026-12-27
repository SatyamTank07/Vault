import { useCallback, useState } from 'react';
import { MoreHorizontal, Pin } from 'lucide-react';
import type { Page } from '../../lib/pages/store';
import { formatWhen, formatWhenInline } from '../../lib/pages/text';
import type { TextIndex } from '../../lib/pages/textIndex';
import { useTags } from '../../lib/tags';
import { TagDots } from '../Tags/TagChips';
import { PageIcon } from './PageIcon';
import { PageMenu } from './PageMenu';
import { PagePreview } from './PagePreview';
import p from './pages.module.css';
import { titleOf, usePagesContext } from './view';

interface PageItemsProps {
  pages: Page[];
  text: TextIndex;
  layout: 'grid' | 'list' | 'phone';
}

/** Pages as cards, as a table, or as the rows of a phone. */
export function PageItems({ pages, text, layout }: PageItemsProps) {
  const { openPage, folderOf } = usePagesContext();
  const tags = useTags();
  const [menu, setMenu] = useState<{ id: string; anchor: HTMLElement } | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  const menuPage = pages.find((page) => page.id === menu?.id);

  const more = (page: Page) => (
    <button
      type="button"
      className={p.more}
      aria-label={`Options for ${titleOf(page)}`}
      aria-haspopup="menu"
      onClick={(event) => setMenu({ id: page.id, anchor: event.currentTarget })}
    >
      <MoreHorizontal size={17} />
    </button>
  );
  const pin = (page: Page) => page.pinned && <Pin size={15} className={p.pinned} aria-label="Pinned" />;
  const where = (page: Page) => {
    const folder = folderOf(page);
    return folder ? `${folder.name}, ${formatWhenInline(page.edited_at)}` : formatWhen(page.edited_at);
  };

  return (
    <>
      {layout === 'grid' ? (
        <div className={p.grid}>
          {pages.map((page) => (
            <article key={page.id} className={p.card}>
              <div className={p.preview} aria-hidden="true">
                <PagePreview page={page} blocks={text.blocks.get(page.id)} thumb={text.thumbs.get(page.id)} />
              </div>
              <div className={p.cardMeta}>
                <PageIcon type={page.type} />
                <div className={p.cardText}>
                  <button type="button" className={p.openLink} onClick={() => openPage(page.id)}>
                    {titleOf(page)}
                  </button>
                  <span>{where(page)}</span>
                </div>
                {pin(page)}
                {more(page)}
              </div>
            </article>
          ))}
        </div>
      ) : layout === 'list' ? (
        <table className={p.table}>
          <thead>
            <tr>
              <th>Name</th>
              <th>Folder</th>
              <th>Tags</th>
              <th>Last edited</th>
              <th aria-label="Options" />
            </tr>
          </thead>
          <tbody>
            {pages.map((page) => (
              <tr key={page.id}>
                <td>
                  <span className={p.nameCell}>
                    <PageIcon type={page.type} />
                    <button type="button" className={p.openLink} onClick={() => openPage(page.id)}>
                      {titleOf(page)}
                    </button>
                    {pin(page)}
                  </span>
                </td>
                <td>{folderOf(page)?.name}</td>
                <td>
                  <TagDots tags={tags} ids={page.tag_ids} />
                </td>
                <td className="tnum">{formatWhen(page.edited_at)}</td>
                <td>{more(page)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div className={p.rows}>
          {pages.map((page) => (
            <button key={page.id} type="button" className={p.row} onClick={() => openPage(page.id)}>
              <PageIcon type={page.type} size={19} />
              <span className={p.rowText}>
                <b>{titleOf(page)}</b>
                <small>{where(page)}</small>
              </span>
              {pin(page)}
            </button>
          ))}
        </div>
      )}
      {menu && menuPage && <PageMenu page={menuPage} anchor={menu.anchor} onClose={closeMenu} />}
    </>
  );
}
