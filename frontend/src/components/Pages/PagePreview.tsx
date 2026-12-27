import { useMemo } from 'react';
import type { Page } from '../../lib/pages/store';
import type { Block } from '../../lib/pages/text';
import { PageIcon } from './PageIcon';
import p from './pages.module.css';

const MAX_BLOCKS = 10;
const CLASSES: Record<Block['kind'], string> = {
  heading: p.pvHeading,
  text: '',
  item: p.pvItem,
  check: p.pvCheck,
  quote: p.pvQuote,
  code: p.pvCode,
  row: p.pvRow,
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

/** The start of a page, drawn small on its card. */
export function PagePreview({ page, blocks, thumb }: PagePreviewProps) {
  if (page.content === 'missing') return <p className={p.pvNote}>Not on this device yet</p>;
  if (page.type === 'drawing' && page.content === 'stored') {
    if (thumb) return <Thumb svg={thumb} />;
    // Empty, or too large for a small picture.
    return blocks && <span className={p.pvIcon}><PageIcon type="drawing" size={30} /></span>;
  }
  if (page.type === 'drawing') return <p className={p.pvNote}>Nothing drawn yet</p>;
  if (page.content === 'empty' || blocks?.length === 0) return <p className={p.pvNote}>Nothing written yet</p>;
  return blocks?.slice(0, MAX_BLOCKS).map((block, i) => (
    <p key={i} className={`${CLASSES[block.kind]} ${block.done ? p.pvDone : ''}`}>
      {block.text.slice(0, 220)}
    </p>
  ));
}
