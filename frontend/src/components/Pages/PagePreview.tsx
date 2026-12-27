import type { Page } from '../../lib/pages/store';
import type { Block } from '../../lib/pages/text';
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

/** The start of a page, drawn small on its card. */
export function PagePreview({ page, blocks }: { page: Page; blocks: Block[] | undefined }) {
  if (page.content === 'missing') return <p className={p.pvNote}>Not on this device yet</p>;
  if (page.content === 'empty' || blocks?.length === 0) return <p className={p.pvNote}>Nothing written yet</p>;
  return blocks?.slice(0, MAX_BLOCKS).map((block, i) => (
    <p key={i} className={`${CLASSES[block.kind]} ${block.done ? p.pvDone : ''}`}>
      {block.text.slice(0, 220)}
    </p>
  ));
}
