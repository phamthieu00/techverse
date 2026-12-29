import { useEffect, useState, type RefObject } from 'react';

/**
 * The width an element has on the screen, so that a drawing keeps its text at a readable size instead of scaling it.
 * `first` is used until the browser has laid the page out, and in tests.
 */
export function useWidth(ref: RefObject<Element | null>, first: number): number {
  const [width, setWidth] = useState(first);
  useEffect(() => {
    if (!ref.current) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry && entry.contentRect.width > 0) setWidth(Math.round(entry.contentRect.width));
    });
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [ref]);
  return width;
}
