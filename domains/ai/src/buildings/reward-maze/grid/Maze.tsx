import { memo, useState, type KeyboardEvent } from 'react';
import { L, useT, type LocalizedText } from '@techverse/i18n';
import { cx } from '@techverse/ui';
import { css, signed } from '../../../bench';
import { num } from '../../../text';
import { bestAction, bestValue, type Route } from './learner';
import { CELLS, HEIGHT, isEnd, WIDTH, type Cell, type World } from './world';

/** The maze as the agent sees it: a colour for the value of each cell, an arrow for the best move, a line for the way. */

export const CELL_NAME: Record<Cell, LocalizedText> = {
  floor: L('Floor', 'Sàn'),
  wall: L('Wall', 'Tường'),
  pit: L('Pit', 'Hố'),
  goal: L('Big prize', 'Giải lớn'),
  snack: L('Small prize', 'Giải nhỏ'),
};

export const MOVE_NAME = [L('up', 'lên'), L('right', 'sang phải'), L('down', 'xuống'), L('left', 'sang trái')] as const;

const TEXT = {
  maze: L('Maze, {w} by {h} cells. Arrow keys move, Enter uses the chosen tool.', 'Mê cung {w} × {h} ô. Dùng phím mũi tên để di chuyển, Enter để dùng công cụ đang chọn.'),
  place: L('Row {row}, column {column}: {cell}', 'Hàng {row}, cột {column}: {cell}'),
  start: L('start', 'điểm xuất phát'),
  worth: L('value {value}, best move {move}', 'giá trị {value}, nước tốt nhất: {move}'),
  untried: L('not tried yet', 'chưa thử'),
};

/** Small drawings, so that no cell is told apart by its colour alone. */
function Mark({ cell }: { cell: Cell }) {
  if (cell === 'pit') return <path d="M5 5 19 19M19 5 5 19" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" />;
  if (cell === 'goal') return <path d="M12 2.5 14.9 8.7 21.6 9.5 16.7 14.2 18 20.9 12 17.6 6 20.9 7.3 14.2 2.4 9.5 9.1 8.7Z" fill="currentColor" />;
  if (cell === 'snack') return <path d="M12 5 19 12 12 19 5 12Z" fill="currentColor" />;
  return null;
}

const LOOK: Record<Cell, string> = {
  floor: 'text-ink',
  wall: 'border-transparent bg-[repeating-linear-gradient(45deg,#2a3270_0_4px,#1c2358_4px_8px)]',
  pit: 'bg-[#33142c] text-bad',
  goal: 'bg-[#0f3a2c] text-good',
  snack: 'bg-[#37300f] text-warn',
};

interface TileProps {
  at: number;
  cell: Cell;
  shade: string | undefined;
  text: string;
  /** The best move, or `null` while nothing is known about the cell. */
  best: number | null;
  label: string;
  isStart: boolean;
  picked: boolean;
  reachable: boolean;
  onUse: (at: number) => void;
  onReach: (at: number) => void;
}

const Tile = memo(function Tile({ at, cell, shade, text, best, label, isStart, picked, reachable, onUse, onReach }: TileProps) {
  return (
    <button
      type="button"
      data-cell={at}
      tabIndex={reachable ? 0 : -1}
      aria-label={label}
      onFocus={() => onReach(at)}
      onClick={() => onUse(at)}
      onPointerDown={(event) => event.pointerType === 'mouse' && event.button === 0 && onUse(at)}
      onPointerEnter={(event) => event.pointerType === 'mouse' && event.buttons === 1 && onUse(at)}
      className={cx('relative grid aspect-square min-w-0 touch-manipulation place-items-center rounded-[5px] border border-line/60', LOOK[cell], picked && 'outline-2 outline-offset-1 outline-fiber')}
      style={shade ? { background: shade } : undefined}
    >
      {cell !== 'floor' && cell !== 'wall' && (
        <svg viewBox="0 0 24 24" className="h-[58%] w-[58%]" fill="none" aria-hidden="true">
          <Mark cell={cell} />
        </svg>
      )}
      {cell === 'floor' && best !== null && (
        <svg viewBox="0 0 24 24" className="h-[52%] w-[52%]" fill="none" aria-hidden="true" style={{ transform: `rotate(${best * 90}deg)` }}>
          <path d="M12 20V5M6 11l6-6 6 6" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )}
      {cell === 'floor' && best === null && <span className="h-1 w-1 rounded-full bg-ink-mute" />}
      {isStart && <span className="absolute left-0.5 top-0 font-mono text-[9px] font-bold leading-none text-fiber sm:text-[10px]">S</span>}
      {text !== '' && <span className="absolute bottom-0 right-0.5 hidden font-mono text-[9px] leading-tight text-ink-dim sm:block">{text}</span>}
    </button>
  );
});

interface MazeProps {
  world: World;
  q: Float64Array;
  route: Route;
  agent: number;
  picked: number;
  /** The agent glides from cell to cell; only when it moves slowly enough to follow. */
  glide: boolean;
  onUse: (at: number) => void;
}

export function Maze({ world, q, route, agent, picked, glide, onUse }: MazeProps) {
  const t = useT();
  const [reach, setReach] = useState(world.start);
  const scale = Array.from({ length: CELLS }, (_, at) => Math.abs(bestValue(q, at))).reduce((a, b) => Math.max(a, b), 1);

  const walk = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = { ArrowUp: -WIDTH, ArrowDown: WIDTH, ArrowLeft: reach % WIDTH === 0 ? 0 : -1, ArrowRight: reach % WIDTH === WIDTH - 1 ? 0 : 1 }[event.key];
    if (step === undefined) return;
    event.preventDefault();
    const to = reach + step;
    if (to < 0 || to >= CELLS) return;
    setReach(to);
    event.currentTarget.querySelector<HTMLButtonElement>(`[data-cell="${to}"]`)?.focus();
  };

  return (
    <div className="relative mx-auto w-full max-w-[640px] select-none">
      <div role="group" aria-label={t(TEXT.maze, { w: WIDTH, h: HEIGHT })} onKeyDown={walk} className="grid grid-cols-10 gap-[2px]">
        {world.cells.map((cell, at) => {
          const open = cell === 'floor';
          const value = bestValue(q, at);
          const known = open && [0, 1, 2, 3].some((action) => q[at * 4 + action] !== 0);
          // Adding zero turns a rounded −0 into 0.
          const text = known ? t(num(Math.round(value * 10) / 10 + 0, 1)) : '';
          const place = t(TEXT.place, { row: Math.floor(at / WIDTH) + 1, column: (at % WIDTH) + 1, cell: t(at === world.start ? TEXT.start : CELL_NAME[cell]).toLowerCase() });
          const best = known ? bestAction(q, at) : null;
          return (
            <Tile
              key={at}
              at={at}
              cell={cell}
              shade={known ? css(signed(value / scale)) : undefined}
              text={text}
              best={best}
              label={open ? `${place}, ${best === null ? t(TEXT.untried) : t(TEXT.worth, { value: text, move: t(MOVE_NAME[best]) })}` : place}
              isStart={at === world.start}
              picked={at === picked}
              reachable={at === reach}
              onUse={onUse}
              onReach={setReach}
            />
          );
        })}
      </div>
      <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden="true">
        {route.cells.length > 1 && (
          <polyline
            points={route.cells.map((at) => `${(at % WIDTH) + 0.5},${Math.floor(at / WIDTH) + 0.5}`).join(' ')}
            fill="none"
            stroke={isEnd(world.cells[route.cells[route.cells.length - 1]]) ? '#eef0ff' : '#b9c0ee'}
            strokeOpacity={0.75}
            strokeWidth={0.07}
            strokeDasharray="0.18 0.14"
            strokeLinejoin="round"
          />
        )}
      </svg>
      <span
        aria-hidden="true"
        className={cx('pointer-events-none absolute grid place-items-center', glide && 'transition-[left,top] duration-150 ease-linear')}
        style={{ left: `${((agent % WIDTH) / WIDTH) * 100}%`, top: `${(Math.floor(agent / WIDTH) / HEIGHT) * 100}%`, width: `${100 / WIDTH}%`, height: `${100 / HEIGHT}%` }}
      >
        <span className="h-[46%] w-[46%] rounded-full border-2 border-night-950 bg-warn shadow-[0_0_10px_rgb(255_209_102/0.7)]" />
      </span>
    </div>
  );
}
