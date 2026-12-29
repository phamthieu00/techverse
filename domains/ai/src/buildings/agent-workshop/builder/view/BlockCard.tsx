import { useRef, type KeyboardEvent, type PointerEvent } from 'react';
import { L, useT } from '@techverse/i18n';
import { cx, Icon, type IconName } from '@techverse/ui';
import { blockOf, exitsOf, PORTS, type Block, type BlockType, type Flow, type Place } from '../flow';
import { exitPoint, heightOf } from '../geometry';
import { BLOCK } from '../patterns';
import type { Tally } from '../stream';
import { nameOf, PORT_NAME, PORT_SHORT, SIZE_NAME } from './names';

const TEXT = {
  exit: L('Exit “{port}” of {name}', 'Lối ra “{port}” của {name}'),
  leads: L('leads to {to}', 'dẫn tới {to}'),
  open: L('leads nowhere yet', 'chưa dẫn tới đâu'),
  made: L('{n} wrong', '{n} lỗi'),
  stray: L('{n} misrouted', '{n} sai nhánh'),
  gate: L('{c} stopped, {m} passed', 'chặn {c}, lọt {m}'),
  human: L('{c} repaired', 'đã sửa {c}'),
};

const TYPE_ICON: Readonly<Record<BlockType, IconName>> = {
  start: 'list',
  end: 'flag',
  model: 'layers',
  router: 'route',
  lookup: 'search',
  split: 'topology',
  join: 'collapse',
  check: 'terminal',
  judge: 'eye',
  human: 'target',
};

/** What a finished run says about one block, in a few words. */
function Verdict({ block, tally }: { block: Block; tally: Tally }) {
  const t = useT();
  const [text, bad] = ((): [string, boolean] => {
    switch (block.type) {
      case 'model':
        return [t(TEXT.made, { n: tally.made }), tally.made > 0];
      case 'router':
        return [t(TEXT.stray, { n: tally.made }), tally.made > 0];
      case 'check':
      case 'judge':
        return [t(TEXT.gate, { c: tally.caught, m: tally.missed }), tally.missed > 0];
      case 'human':
        return [t(TEXT.human, { c: tally.caught }), false];
      default:
        return ['', false];
    }
  })();
  return text === '' ? null : <span className={cx('absolute left-1 top-full mt-0.5 whitespace-nowrap font-mono text-[10px]', bad ? 'text-bad' : 'text-ink-dim')}>{text}</span>;
}

export interface Hands {
  /** Where the pointer is, in pixels of the board. */
  spot(event: PointerEvent): Place;
  select(id: string): void;
  move(block: Block, to: (place: Place) => Place): void;
  key(event: KeyboardEvent, block: Block): void;
  /** An exit was tapped: the next block that is chosen becomes its target. */
  arm(from: string, port: string): void;
  /** A wire is being pulled out of an exit. */
  pull(from: string, port: string, to: Place): void;
  drop(from: string, port: string, event: PointerEvent): void;
}

function Exit({ flow, block, port, place, armed, hands }: { flow: Flow; block: Block; port: string; place: Place; armed: boolean; hands: Hands }) {
  const t = useT();
  const pulled = useRef(false);
  const wire = exitsOf(flow, block).find((exit) => exit.port === port);
  const target = wire && blockOf(flow, wire.to);
  return (
    <button
      type="button"
      aria-label={`${t(TEXT.exit, { port: t(PORT_NAME[port]), name: t(nameOf(flow, block)) })}, ${target ? t(TEXT.leads, { to: t(nameOf(flow, target)) }) : t(TEXT.open)}`}
      aria-pressed={armed}
      onClick={() => {
        // The browser also reports a click at the end of a pull.
        if (!pulled.current) hands.arm(block.id, port);
        pulled.current = false;
      }}
      onPointerDown={(event) => {
        pulled.current = false;
        event.currentTarget.setPointerCapture?.(event.pointerId);
      }}
      onPointerMove={(event) => {
        if (!event.currentTarget.hasPointerCapture?.(event.pointerId)) return;
        const to = hands.spot(event);
        const from = exitPoint(place, block, port);
        if (!pulled.current && Math.hypot(to.x - from.x, to.y - from.y) < 16) return;
        pulled.current = true;
        hands.pull(block.id, port, to);
      }}
      onPointerUp={(event) => {
        if (pulled.current) hands.drop(block.id, port, event);
      }}
      className="absolute flex h-6 touch-none cursor-crosshair items-center justify-end gap-0.5 rounded-full pl-1 text-[10px] text-ink-dim"
      style={{ right: -11, top: exitPoint({ x: 0, y: 0 }, block, port).y - 12 }}
    >
      <span>{t(PORT_SHORT[port])}</span>
      <span className="grid h-6 w-6 place-items-center">
        <span className={cx('h-3 w-3 rounded-full border-2', armed ? 'border-fiber bg-fiber' : wire ? 'border-ink-dim bg-ink-dim' : 'border-warn bg-night-950')} />
      </span>
    </button>
  );
}

interface Props {
  flow: Flow;
  block: Block;
  place: Place;
  selected: boolean;
  /** An exit is waiting for its target, and this block could be it. */
  target: boolean;
  armedPort: string | null;
  tally: Tally | null;
  hands: Hands;
}

export function BlockCard({ flow, block, place, selected, target, armedPort, tally, hands }: Props) {
  const t = useT();
  const grip = useRef<Place | null>(null);
  const exits = exitsOf(flow, block).flatMap(({ port, to }) => {
    const next = blockOf(flow, to);
    if (!next) return [];
    return PORTS[block.type].length > 1 ? `${t(PORT_NAME[port])}: ${t(nameOf(flow, next))}` : t(TEXT.leads, { to: t(nameOf(flow, next)) });
  });
  const label = [t(nameOf(flow, block)), block.size ? t(SIZE_NAME[block.size]) : '', ...(exits.length > 0 || block.type === 'end' ? exits : [t(TEXT.open)])].filter(Boolean).join(', ');
  const letGo = () => {
    grip.current = null;
  };
  return (
    <div data-block={block.id} className="absolute" style={{ left: place.x, top: place.y, width: BLOCK.width, height: heightOf(block) }}>
      <button
        type="button"
        aria-label={label}
        aria-pressed={selected}
        onKeyDown={(event) => hands.key(event, block)}
        onClick={() => hands.select(block.id)}
        onPointerDown={(event) => {
          if (event.button !== 0 || target) return;
          const at = hands.spot(event);
          grip.current = { x: at.x - place.x, y: at.y - place.y };
          event.currentTarget.setPointerCapture?.(event.pointerId);
        }}
        onPointerMove={(event) => {
          const held = grip.current;
          if (!held) return;
          const at = hands.spot(event);
          hands.move(block, () => ({ x: at.x - held.x, y: at.y - held.y }));
        }}
        onPointerUp={letGo}
        onPointerCancel={letGo}
        className={cx(
          'flex h-full w-full touch-none cursor-grab flex-col items-start justify-center gap-0.5 rounded-xl border pl-3 text-left active:cursor-grabbing',
          PORTS[block.type].length > 1 ? 'pr-12' : 'pr-3',
          selected ? 'border-fiber bg-night-700' : target ? 'border-mint bg-night-800' : 'border-line bg-night-800 hover:border-fiber/50',
        )}
      >
        <span className="flex max-w-full items-center gap-1.5 text-[12px] font-semibold leading-tight text-ink">
          <Icon name={TYPE_ICON[block.type]} size={14} className="flex-none text-ink-mute" />
          <span className="min-w-0">{t(nameOf(flow, block))}</span>
        </span>
        {block.size && <span className={cx('rounded px-1 font-mono text-[10px]', block.size === 'large' ? 'bg-fiber/20 text-fiber' : 'bg-night-950/60 text-ink-dim')}>{t(SIZE_NAME[block.size])}</span>}
      </button>
      {PORTS[block.type].map((port) => (
        <Exit key={port} flow={flow} block={block} port={port} place={place} armed={armedPort === port} hands={hands} />
      ))}
      {tally && <Verdict block={block} tally={tally} />}
    </div>
  );
}
