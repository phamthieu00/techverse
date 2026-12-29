import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { L, useT } from '@techverse/i18n';
import { cx } from '@techverse/ui';
import { blockOf, connect, exitsOf, removeBlock, type Block, type Flow, type Place, type Places } from '../flow';
import { clampPlace, curve, entryPoint, exitPoint, GRID, pathOf } from '../geometry';
import { BOARD } from '../patterns';
import type { StreamRun } from '../stream';
import { edit, type Board } from '../task';
import { BlockCard, type Hands } from './BlockCard';
import { PORT_NAME } from './names';

const TEXT = {
  board: L('Workflow board. Select a block and move it with the arrow keys; Delete removes it.', 'Bảng workflow. Chọn một khối rồi di chuyển bằng phím mũi tên; phím Delete xoá khối.'),
  aim: L('Exit “{port}”: now choose the block it should lead to, or press Escape.', 'Lối ra “{port}”: giờ hãy chọn khối mà nó dẫn tới, hoặc nhấn Escape.'),
};

function Wires({ flow, places, selected }: { flow: Flow; places: Places; selected: string | null }) {
  return flow.blocks.flatMap((block) =>
    exitsOf(flow, block).map(({ port, to }) => {
      const target = blockOf(flow, to);
      if (!target) return null;
      const lit = selected === block.id || selected === to;
      const back = port === 'fail';
      return (
        <path
          key={`${block.id}.${port}`}
          d={pathOf(curve(exitPoint(places[block.id], block, port), entryPoint(places[to], target)))}
          fill="none"
          stroke={back ? '#ffd166' : '#8089c4'}
          strokeOpacity={lit ? 1 : 0.6}
          strokeWidth={lit ? 2.4 : 1.8}
          strokeDasharray={back ? '6 5' : undefined}
        />
      );
    }),
  );
}

/** Below this share of its size the board keeps its full size and scrolls, so that fingers still hit the exits. */
const SMALLEST = 0.8;

/** How far the board has to shrink to fit into the frame. */
function useFit(frame: RefObject<HTMLDivElement | null>): number {
  const [scale, setScale] = useState(1);
  useEffect(() => {
    if (!frame.current || typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(([entry]) => {
      const share = entry.contentRect.width / BOARD.width;
      setScale(share < SMALLEST ? 1 : Math.min(1, share));
    });
    watch.observe(frame.current);
    return () => watch.disconnect();
  }, [frame]);
  return scale;
}

interface Aim {
  from: Block;
  port: string;
  /** While a wire is being pulled; a tapped exit waits for the next tap instead. */
  to?: Place;
}

interface Props {
  board: Board;
  act: (change: (board: Board) => Board) => void;
  selected: string | null;
  onSelect: (id: string | null) => void;
  /** The finished run, whose tallies stand below the blocks. */
  report: StreamRun | null;
  children?: ReactNode;
}

/** Blocks and wires. What moves over them is passed in as SVG children. */
export function BoardView({ board, act, selected, onSelect, report, children }: Props) {
  const t = useT();
  const frame = useRef<HTMLDivElement>(null);
  const area = useRef<HTMLDivElement>(null);
  const scale = useFit(frame);
  const [aim, setAim] = useState<Aim | null>(null);
  const { flow, places } = board;

  const link = (from: string, port: string, to: string) => {
    act((now) => edit(now, connect(now.flow, from, port, to)));
    setAim(null);
  };
  const move: Hands['move'] = (block, to) => act((now) => edit(now, now.flow, { ...now.places, [block.id]: clampPlace(to(now.places[block.id]), block) }));
  const hands: Hands = {
    move,
    spot: (event) => {
      const box = area.current?.getBoundingClientRect();
      return { x: (event.clientX - (box?.left ?? 0)) / scale, y: (event.clientY - (box?.top ?? 0)) / scale };
    },
    select: (id) => {
      if (aim && id !== aim.from.id && id !== 'start') link(aim.from.id, aim.port, id);
      else {
        setAim(null);
        onSelect(id);
      }
    },
    key: (event: KeyboardEvent, block) => {
      const step = { ArrowLeft: [-GRID, 0], ArrowRight: [GRID, 0], ArrowUp: [0, -GRID], ArrowDown: [0, GRID] }[event.key];
      if (step) {
        event.preventDefault();
        move(block, ({ x, y }) => ({ x: x + step[0], y: y + step[1] }));
      } else if (event.key === 'Delete' || event.key === 'Backspace') {
        event.preventDefault();
        act((now) => edit(now, removeBlock(now.flow, block.id)));
      }
    },
    arm: (from, port) => {
      const block = blockOf(flow, from);
      setAim((now) => (block && !(now?.from.id === from && now.port === port) ? { from: block, port } : null));
    },
    pull: (from, port, to) => {
      const block = blockOf(flow, from);
      if (block) setAim({ from: block, port, to });
    },
    drop: (from, port, event) => {
      const hit = document.elementFromPoint?.(event.clientX, event.clientY)?.closest<HTMLElement>('[data-block]')?.dataset.block;
      if (hit) link(from, port, hit);
      else setAim(null);
    },
  };

  const layer = { width: BOARD.width, height: BOARD.height, className: 'pointer-events-none absolute inset-0', 'aria-hidden': true } as const;
  return (
    <div>
      <div
        ref={frame}
        className={cx('rounded-xl border border-line bg-night-950/50', scale < 1 ? 'overflow-hidden' : 'overflow-x-auto overflow-y-hidden')}
        style={{ height: BOARD.height * scale + 2 }}
        onKeyDown={(event) => event.key === 'Escape' && setAim(null)}
      >
        <div
          ref={area}
          role="group"
          aria-label={t(TEXT.board)}
          className="relative origin-top-left"
          style={{ width: BOARD.width, height: BOARD.height, transform: scale < 1 ? `scale(${scale})` : undefined, backgroundImage: 'radial-gradient(circle at 1px 1px, rgb(160 172 255 / 0.13) 1px, transparent 0)', backgroundSize: '20px 20px' }}
        >
          <svg {...layer}>
            <Wires flow={flow} places={places} selected={selected} />
            {aim?.to && <path d={pathOf(curve(exitPoint(places[aim.from.id], aim.from, aim.port), aim.to))} fill="none" stroke="#4fd1ff" strokeWidth={2.4} strokeDasharray="3 4" />}
          </svg>
          {flow.blocks.map((block) => (
            <BlockCard
              key={block.id}
              flow={flow}
              block={block}
              place={places[block.id]}
              selected={selected === block.id}
              target={aim !== null && block.id !== aim.from.id && block.type !== 'start'}
              armedPort={aim?.from.id === block.id ? aim.port : null}
              tally={report?.tallies[block.id] ?? null}
              hands={hands}
            />
          ))}
          <svg {...layer}>{children}</svg>
        </div>
      </div>
      <p className="mt-1 min-h-4 text-[11px] text-mint" aria-live="polite">
        {aim && t(TEXT.aim, { port: t(PORT_NAME[aim.port]) })}
      </p>
    </div>
  );
}
