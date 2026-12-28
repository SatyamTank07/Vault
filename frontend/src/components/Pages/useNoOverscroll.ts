import { useEffect } from 'react';

/** Dragging on a canvas or grid must not reload the page or go back. */
export function useNoOverscroll() {
  useEffect(() => {
    const { style } = document.documentElement;
    const before = style.overscrollBehavior;
    style.overscrollBehavior = 'none';
    return () => {
      style.overscrollBehavior = before;
    };
  }, []);
}
