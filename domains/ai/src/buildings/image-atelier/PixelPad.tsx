import { useId, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { L, useT } from '@techverse/i18n';
import { cx } from '@techverse/ui';
import type { Point } from './glyphs';

const TEXT = {
  draw: L('Draw with the pointer. With the keyboard: arrow keys move, Space draws, Backspace erases.', 'Vẽ bằng chuột hoặc ngón tay. Với bàn phím: phím mũi tên để di chuyển, phím cách để vẽ, Backspace để xoá.'),
  pick: L('Point at a cell, or move with the arrow keys.', 'Trỏ vào một ô, hoặc di chuyển bằng phím mũi tên.'),
  at: L('Column {x}, row {y}: {value}', 'Cột {x}, hàng {y}: {value}'),
};

const ARROWS: Record<string, Point> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

interface PixelPadProps {
  label: string;
  /** Cells along each side. */
  columns: number;
  rows: number;
  /** The picture underneath, as wide as the pad. */
  children: ReactNode;
  /** What the cell under the cursor holds, for screen readers. */
  describe: (x: number, y: number) => string;
  /** A stroke in cell coordinates; from and to are the same for a dot. */
  onStroke?: (from: Point, to: Point, erase: boolean) => void;
  /** The cell the learner looks at, for maps that explain themselves. */
  onPick?: (x: number, y: number) => void;
  /** Shows the picked cell even without focus. */
  picked?: Point;
  className?: string;
}

/** A grid of pixels to draw on or to point at, with pointer, finger and keyboard. */
export function PixelPad({ label, columns, rows, children, describe, onStroke, onPick, picked, className }: PixelPadProps) {
  const t = useT();
  const help = useId();
  const last = useRef<Point | null>(null);
  const [own, setOwn] = useState<Point>([Math.floor(columns / 2), Math.floor(rows / 2)]);
  const [focused, setFocused] = useState(false);
  const [x, y] = picked ?? [Math.min(own[0], columns - 1), Math.min(own[1], rows - 1)];

  const place = (event: PointerEvent<HTMLDivElement>): Point | null => {
    const box = event.currentTarget.getBoundingClientRect();
    if (box.width === 0 || box.height === 0) return null;
    return [((event.clientX - box.left) / box.width) * columns, ((event.clientY - box.top) / box.height) * rows];
  };
  const cellOf = ([px, py]: Point): Point => [Math.min(columns - 1, Math.max(0, Math.floor(px))), Math.min(rows - 1, Math.max(0, Math.floor(py)))];
  const go = (cell: Point) => {
    setOwn(cell);
    onPick?.(cell[0], cell[1]);
  };

  const down = (event: PointerEvent<HTMLDivElement>) => {
    const at = place(event);
    if (!at) return;
    go(cellOf(at));
    if (!onStroke) return;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    last.current = at;
    onStroke(at, at, false);
  };
  const move = (event: PointerEvent<HTMLDivElement>) => {
    const at = place(event);
    if (!at) return;
    if (onPick && !onStroke) go(cellOf(at));
    if (!onStroke || !last.current) return;
    onStroke(last.current, at, false);
    last.current = at;
  };
  const up = () => {
    last.current = null;
  };

  const key = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = ARROWS[event.key];
    if (step) {
      event.preventDefault();
      go([Math.min(columns - 1, Math.max(0, x + step[0])), Math.min(rows - 1, Math.max(0, y + step[1]))]);
      return;
    }
    const erase = event.key === 'Backspace' || event.key === 'Delete';
    if (!onStroke || (event.key !== ' ' && event.key !== 'Enter' && !erase)) return;
    event.preventDefault();
    const middle: Point = [x + 0.5, y + 0.5];
    onStroke(middle, middle, erase);
  };

  return (
    <div className={cx('min-w-0', className)}>
      <div
        role="application"
        tabIndex={0}
        aria-label={label}
        aria-describedby={help}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onKeyDown={key}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        className={cx('relative overflow-hidden rounded-lg ring-1 ring-line select-none', onStroke ? 'cursor-crosshair touch-none' : 'cursor-pointer')}
      >
        {children}
        {(focused || picked) && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute rounded-[2px] border-2 border-warn"
            style={{ left: `${(x / columns) * 100}%`, top: `${(y / rows) * 100}%`, width: `${100 / columns}%`, height: `${100 / rows}%` }}
          />
        )}
      </div>
      <p id={help} className="sr-only">
        {t(onStroke ? TEXT.draw : TEXT.pick)}
      </p>
      <p className="sr-only" aria-live="polite">
        {focused ? t(TEXT.at, { x: x + 1, y: y + 1, value: describe(x, y) }) : ''}
      </p>
    </div>
  );
}
