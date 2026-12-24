import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { L, useT } from '@techverse/i18n';
import { Button } from './primitives';

const TEXT = {
  enter: L('Full screen', 'Toàn màn hình'),
  leave: L('Exit full screen', 'Thoát toàn màn hình'),
};

function leaveScreen(): void {
  if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
}

export interface FullscreenView<T extends HTMLElement> {
  /** The element that grows. Give it the class `tv-full` while `full` is true. */
  frame: RefObject<T | null>;
  full: boolean;
  toggle: () => void;
}

/**
 * Lets one view take the whole screen. The view covers the window (`tv-full`),
 * and the page as a whole goes full screen. So the dialogs of the app still open
 * on top of it, and where the browser has no full screen, as on an iPhone, the
 * view at least fills the window.
 */
export function useFullscreen<T extends HTMLElement>(): FullscreenView<T> {
  const frame = useRef<T>(null);
  const [full, setFull] = useState(false);
  const wanted = useRef(false);
  const wasFull = useRef(false);

  const toggle = () => {
    wanted.current = !full;
    setFull(!full);
    if (full) return;
    document.documentElement.requestFullscreen?.().then(
      // The browser takes a moment; by then the learner may have changed their mind.
      () => {
        if (!wanted.current) leaveScreen();
      },
      () => {},
    );
  };

  useEffect(() => {
    if (!full) return;
    const onChange = () => {
      if (!document.fullscreenElement) setFull(false);
    };
    // In real full screen the browser handles Escape itself.
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setFull(false);
    };
    document.addEventListener('fullscreenchange', onChange);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('fullscreenchange', onChange);
      window.removeEventListener('keydown', onKey);
      wanted.current = false;
      leaveScreen();
    };
  }, [full]);

  useLayoutEffect(() => {
    // Without the view the page behind was shorter, and may have scrolled away from its place.
    if (wasFull.current && !full) frame.current?.scrollIntoView?.({ block: 'nearest' });
    wasFull.current = full;
  }, [full]);

  return { frame, full, toggle };
}

export function FullscreenButton({ full, onClick }: { full: boolean; onClick: () => void }) {
  const t = useT();
  const label = t(full ? TEXT.leave : TEXT.enter);
  return (
    <Button size="sm" icon={full ? 'collapse' : 'expand'} aria-label={label} title={full ? `${label} (Esc)` : label} onClick={onClick}>
      <span className="hidden sm:inline">{label}</span>
    </Button>
  );
}
