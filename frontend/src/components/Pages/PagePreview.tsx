import { useMemo } from 'react';
import type { Page } from '../../lib/pages/store';
import type { Block } from '../../lib/pages/text';
import { PageIcon } from './PageIcon';
import p from './pages.module.css';

const MAX_BLOCKS = 10;
const MAX_ROWS = 7;
const MAX_COLUMNS = 4;
const CLASSES: Record<Block['kind'], string> = {
  heading: p.pvHeading,
  text: '',
  item: p.pvItem,
  check: p.pvCheck,
  quote: p.pvQuote,
  code: p.pvCode,
  row: p.pvRow,
  cells: '',
};

interface PagePreviewProps {
  page: Page;
  blocks: Block[] | undefined;
  /** An SVG. */
  thumb: string | undefined;
}

/** Shown as a picture, never as part of the page, so nothing inside it can run or load anything. */
function Thumb({ svg }: { svg: string }) {
  const src = useMemo(() => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`, [svg]);
  return <img src={src} alt="" className={`${p.thumb} ${p.drawn}`} />;
}

/** The first cells of a sheet, as a small table. */
function Cells({ blocks }: { blocks: Block[] }) {
  const rows = blocks.slice(0, MAX_ROWS).map((block) => block.cells ?? []);
  const columns = [...new Set(rows.flatMap((cells) => cells.map((cell) => cell.column)))].sort((a, b) => a - b).slice(0, MAX_COLUMNS);
  return (
    <span className={p.pvTable} style={{ gridTemplateColumns: `1.6fr repeat(${columns.length - 1}, 1fr)` }}>
      {rows.flatMap((cells, r) =>
        columns.map((column) => {
          const cell = cells.find((one) => one.column === column);
          return (
            <span key={`${r}-${column}`} className={`${cell?.number ? p.pvNumber : ''} ${cell?.bold ? p.pvBold : ''}`}>
              {cell?.text.slice(0, 60)}
            </span>
          );
        }),
      )}
    </span>
  );
}

/** The start of a page, drawn small on its card. */
export function PagePreview({ page, blocks, thumb }: PagePreviewProps) {
  if (page.content === 'missing') return <p className={p.pvNote}>Not on this device yet</p>;
  if (page.type === 'drawing' && page.content === 'stored') {
    if (thumb) return <Thumb svg={thumb} />;
    // Empty, or too large for a small picture.
    return blocks && <span className={p.pvIcon}><PageIcon type="drawing" size={30} /></span>;
  }
  if (page.type === 'drawing') return <p className={p.pvNote}>Nothing drawn yet</p>;
  if (page.type === 'sheet' && blocks?.length) return <Cells blocks={blocks} />;
  if (page.content === 'empty' || blocks?.length === 0) return <p className={p.pvNote}>Nothing written yet</p>;
  return blocks?.slice(0, MAX_BLOCKS).map((block, i) => (
    <p key={i} className={`${CLASSES[block.kind]} ${block.done ? p.pvDone : ''}`}>
      {block.text.slice(0, 220)}
    </p>
  ));
}
