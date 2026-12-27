import { useEffect, useState } from 'react';
import { exportDrawing } from '../../../lib/pages/excalidraw';
import { parseDrawing } from '../../../lib/pages/drawing';
import p from '../pages.module.css';

/** A drawing to look at, not to edit. */
export default function DrawingPicture({ content }: { content: unknown }) {
  const [picture, setPicture] = useState<string | 'empty' | 'failed' | null>(null);

  useEffect(() => {
    let current = true;
    let url: string | null = null;
    const drawing = parseDrawing(content);
    const draw = async () => {
      if (drawing.elements.length === 0) return 'empty';
      const { blob } = await exportDrawing(drawing, 'svg');
      return (url = URL.createObjectURL(blob));
    };
    draw()
      .catch((error) => {
        console.error('A drawing could not be shown:', error);
        return 'failed';
      })
      .then((result) => {
        if (current) setPicture(result);
        else if (url) URL.revokeObjectURL(url);
      });
    return () => {
      current = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [content]);

  if (picture === null) return <p className={p.pvNote}>Opening…</p>;
  if (picture === 'empty') return <p className={p.pvNote}>Nothing drawn yet</p>;
  if (picture === 'failed') return <p className={p.pvNote}>This drawing couldn’t be shown.</p>;
  return (
    <div className={p.picture}>
      <img src={picture} alt="The drawing in this version" className={p.drawn} />
    </div>
  );
}
