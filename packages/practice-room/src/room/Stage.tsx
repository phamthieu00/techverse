import { useImperativeHandle, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode, type Ref } from 'react';
import { plainText, useT, type LocalizedText } from '@techverse/i18n';
import { Button, Segmented, type IconName } from '@techverse/ui';
import type { JobRun } from '../job';
import { cameraFor, lookAround, placed, RESTING, roomLayout, worldTransform, type Look, type Placement, type ViewId } from './camera';
import { TEXT } from './text';

const ROWS = ['`1234567890-=⌫', '⇥qwertyuiop[]\\', "⇪asdfghjkl;'⏎", '⇧zxcvbnm,./↑'];
const SPECIAL: Record<string, string> = { Backspace: '⌫', Tab: '⇥', CapsLock: '⇪', Enter: '⏎', Shift: '⇧', ArrowUp: '↑', ' ': 'space' };

export interface KeyboardHandle {
  press(key: string): void;
}

/** The keyboard on the desk lights the key that was typed. It writes to the DOM directly, so typing re-renders nothing. */
function Keyboard({ ref }: { ref: Ref<KeyboardHandle> }) {
  const board = useRef<HTMLDivElement>(null);
  useImperativeHandle(
    ref,
    () => ({
      press(key) {
        const name = SPECIAL[key] ?? key.toLowerCase();
        const cap = [...(board.current?.querySelectorAll('[data-key]') ?? [])].find((element) => element.getAttribute('data-key') === name);
        if (!cap) return;
        cap.setAttribute('data-lit', '');
        window.setTimeout(() => cap.removeAttribute('data-lit'), 140);
      },
    }),
    [],
  );
  return (
    <div ref={board} className="hr-keyboard">
      {ROWS.map((row) => (
        <div key={row}>
          {[...row].map((key) => (
            <i key={key} data-key={key}>
              {key}
            </i>
          ))}
        </div>
      ))}
      <div>
        <i data-key="space" className="hr-space" />
      </div>
    </div>
  );
}

interface BoxProps {
  width: number;
  height: number;
  depth: number;
  /** Middle of the box. */
  at: [x: number, y: number, z: number];
  turn?: number;
  className?: string;
  /** Drawn on the front face. */
  children?: ReactNode;
  /** Faces nobody can see are left out. */
  faces?: string;
}

/** A solid block made of flat faces: front, top, left, right. */
function Box({ width, height, depth, at: [x, y, z], turn = 0, className = '', children, faces = 'front top left right' }: BoxProps) {
  const face = (name: string, w: number, h: number, transform: string, content?: ReactNode) =>
    faces.includes(name) && (
      <div className={`hr-face hr-${name}`} style={{ width: w, height: h, left: -w / 2, top: -h / 2, transform }}>
        {content}
      </div>
    );
  return (
    <div className={`hr-solid ${className}`} style={{ transform: placed({ x, y, z, turn }) }}>
      {face('front', width, height, `translateZ(${depth / 2}px)`, children)}
      {face('top', width, depth, `rotateX(90deg) translateZ(${height / 2}px)`)}
      {face('left', depth, height, `rotateY(-90deg) translateZ(${width / 2}px)`)}
      {face('right', depth, height, `rotateY(90deg) translateZ(${width / 2}px)`)}
    </div>
  );
}

const flat = (place: Placement, lift = 0): CSSProperties => ({ width: place.width, height: place.height, left: -place.width / 2, top: -place.height / 2, transform: `${placed(place)} translateZ(${lift}px)` });

/** A flat thing lying on the floor or on the desk. */
const lying = (width: number, depth: number, x: number, y: number, z: number): CSSProperties => ({ width, height: depth, left: -width / 2, top: -depth / 2, transform: `translate3d(${x}px, ${y}px, ${z}px) rotateX(90deg)` });

/** One machine in the rack. */
export interface RackUnit {
  id: string;
  name: string;
  /** Colour of its lights. */
  light: string;
  /** The lights blink. */
  alarm: boolean;
}

/** What the lights in the room say about the job. */
export function moodOf(run: JobRun): { label: LocalizedText; icon: IconName; color: string } {
  return run.finished ? { label: TEXT.finished, icon: 'check', color: '#3ddc97' } : run.job.phases[run.phase];
}

/** The whiteboard repeats the open checklist where the learner can glance at it. */
function BoardScreen({ run }: { run: JobRun }) {
  const t = useT();
  const ink = useRef<HTMLDivElement>(null);
  const lines = run.job.objectives.filter((objective) => objective.phase === run.phase).map(({ id, text }) => ({ id, text: plainText(t(text)) }));
  const written = lines.map((line) => line.text).join('\n');

  // A long list is written smaller, until it fits on the board.
  useLayoutEffect(() => {
    const element = ink.current;
    if (!element) return;
    for (const size of [1, 0.92, 0.84, 0.76, 0.68, 0.6]) {
      element.style.setProperty('--hr-ink', String(size));
      if (element.scrollHeight <= element.clientHeight) break;
    }
  }, [written]);

  return (
    <div ref={ink} className="hr-board-ink">
      <strong>{t(moodOf(run).label)}</strong>
      <ul>
        {lines.map((line) => (
          <li key={line.id} data-done={run.isDone(line.id) || undefined}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M4 5l16-1v16L5 21z" />
              {run.isDone(line.id) && <path d="M7 12l4 5L21 3" stroke="#1c9d62" strokeWidth="3" />}
            </svg>
            <span>{line.text}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

interface StageProps {
  run: JobRun;
  /** Name of the room, for screen readers. */
  name: LocalizedText;
  /** The second screen on the desk, and what its view is called. */
  side: { label: LocalizedText; icon: IconName; screen: ReactNode };
  rack: RackUnit[];
  view: ViewId;
  onView: (view: ViewId) => void;
  reducedMotion: boolean;
  keyboard: Ref<KeyboardHandle>;
  /** Buttons at the end of the toolbar. */
  actions: ReactNode;
  /** The terminal, shown on the main screen. */
  children: ReactNode;
}

/** The room in CSS 3D: flat elements placed in space, so the text on the screens stays text. */
export function Stage({ run, name, side: second, rack, view, onView, reducedMotion, keyboard, actions, children }: StageProps) {
  const t = useT();
  const stage = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 960, height: 620 });
  const [look, setLook] = useState<Look>(RESTING);
  const [drag, setDrag] = useState<{ x: number; y: number; from: Look; moved: boolean } | null>(null);

  useLayoutEffect(() => {
    const element = stage.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => setSize({ width: Math.round(entry.contentRect.width), height: Math.round(entry.contentRect.height) }));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const room = roomLayout(size);
  const camera = cameraFor(view, size, look);
  const { screen, side, board, desk, floor } = room;
  const wide = Math.max(1500, screen.width / 2 + 760);

  const start = (event: PointerEvent<HTMLDivElement>) => {
    if (view === 'room' && event.button === 0) setDrag({ x: event.clientX, y: event.clientY, from: look, moved: false });
  };
  const move = (event: PointerEvent<HTMLDivElement>) => {
    if (!drag) return;
    const [dx, dy] = [event.clientX - drag.x, event.clientY - drag.y];
    // A finger that slips a little is still a click.
    if (!drag.moved && Math.hypot(dx, dy) < 6) return;
    if (!drag.moved) {
      stage.current?.setPointerCapture?.(event.pointerId);
      setDrag({ ...drag, moved: true });
    }
    setLook(lookAround(drag.from, dx, dy));
  };
  const goTo = (next: ViewId) => () => {
    if (view === 'room' && !drag?.moved) onView(next);
  };

  return (
    <div className="hr-frame">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <Segmented<ViewId>
          label={t(TEXT.views)}
          size="sm"
          value={view}
          onChange={onView}
          options={[
            { value: 'room', label: t(TEXT.room), icon: 'eye' },
            { value: 'terminal', label: t(TEXT.terminal), icon: 'terminal' },
            { value: 'board', label: t(TEXT.board), icon: 'list' },
            { value: 'side', label: t(second.label), icon: second.icon },
          ]}
        />
        <div className="ml-auto flex items-center gap-2">{actions}</div>
      </div>
      <div
        ref={stage}
        role="group"
        aria-label={t(name)}
        className="hr-stage"
        data-view={view}
        data-still={reducedMotion || undefined}
        style={{ '--hr-light': moodOf(run).color } as CSSProperties}
        onPointerDown={start}
        onPointerMove={move}
        onPointerUp={() => setDrag(null)}
        onPointerCancel={() => setDrag(null)}
      >
        <div className="hr-world" data-drag={drag?.moved || undefined} style={{ left: Math.floor(size.width / 2), top: Math.floor(size.height / 2), transform: worldTransform(camera) }}>
          {/* The shell of the room */}
          <div aria-hidden="true" className="hr-solid">
            <div className="hr-wall" style={flat({ width: wide * 2, height: floor + 1100, x: 0, y: (floor - 1100) / 2, z: -480, turn: 0 })} />
            <div className="hr-wall hr-wall-side" style={flat({ width: 1900, height: floor + 1100, x: -wide, y: (floor - 1100) / 2, z: 470, turn: 90 })} />
            <div className="hr-wall hr-wall-side" style={flat({ width: 1900, height: floor + 1100, x: wide, y: (floor - 1100) / 2, z: 470, turn: -90 })} />
            <div className="hr-floor" style={lying(wide * 2, 1900, 0, floor, 470)} />
            <div className="hr-window" style={flat({ width: 620, height: 400, x: -screen.width / 2 - 60, y: -screen.height / 2 - 130, z: -474, turn: 0 })}>
              <svg viewBox="0 0 620 400" preserveAspectRatio="none">
                <defs>
                  <linearGradient id="hr-sky" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0" stopColor="#1a1f5c" />
                    <stop offset="0.55" stopColor="#6d4a9c" />
                    <stop offset="0.7" stopColor="#ff9a76" />
                    <stop offset="0.71" stopColor="#2b3a86" />
                    <stop offset="1" stopColor="#101742" />
                  </linearGradient>
                </defs>
                <rect width="620" height="400" fill="url(#hr-sky)" />
                <circle cx="430" cy="262" r="26" fill="#ffd9a0" />
                <path d="M70 284l46-26 60-6 38 18 34 14z M470 284l30-16 44 2 26 14z" fill="#0d1238" />
                <path d="M120 254v-34l12-10 12 10v32zM190 262v-22h16v28z" fill="#0d1238" />
                <path d="M380 300h110M396 318h76M410 336h46" stroke="#ffb98f" strokeOpacity="0.5" strokeWidth="4" />
              </svg>
            </div>
          </div>

          {/* Servers. Their lights follow the state of the simulated machines. */}
          <div aria-hidden="true" className="hr-solid">
            <Box width={300} height={780} depth={300} at={[screen.width / 2 + 680, floor - 390, -270]} turn={-22} className="hr-rack">
              {rack.map((unit) => (
                <div key={unit.id} className="hr-unit" style={{ '--hr-led': unit.light } as CSSProperties} data-alarm={unit.alarm || undefined}>
                  <span>{unit.name}</span>
                  <b />
                  <b />
                  <b />
                </div>
              ))}
            </Box>
          </div>

          {/* Desk */}
          <div aria-hidden="true" className="hr-solid">
            <Box width={screen.width + 1080} height={36} depth={640} at={[0, desk + 18, 90]} className="hr-desk" />
            {[-1, 1].map((sign) => (
              <Box key={sign} width={44} height={floor - desk - 36} depth={560} at={[sign * (screen.width / 2 + 470), (desk + 36 + floor) / 2, 90]} className="hr-leg" faces="front left right" />
            ))}
            <div className="hr-mat" style={lying(760, 250, 0, desk - 1, 270)} />
            <div style={{ position: 'absolute', left: -330, top: -105, width: 660, height: 210, transform: `translate3d(0, ${desk - 14}px, 262px) rotateX(82deg)` }}>
              <Keyboard ref={keyboard} />
            </div>
            <Box width={120} height={90} depth={26} at={[0, desk - 45, -26]} className="hr-stand" faces="front left right" />
            <Box width={300} height={12} depth={180} at={[0, desk - 6, -10]} className="hr-stand" />
            <Box width={70} height={64} depth={26} at={[side.x, desk - 32, side.z - 22]} turn={side.turn} className="hr-stand" faces="front left right" />
          </div>

          {/* Whiteboard; the job panel holds the same list for screen readers. */}
          <div aria-hidden="true" className="hr-board" style={flat(board)} onClick={goTo('board')}>
            <BoardScreen run={run} />
          </div>

          {/* Second screen */}
          <div className="hr-solid" style={{ transform: placed(side) }} onClick={goTo('side')}>
            <Box width={side.width + 24} height={side.height + 24} depth={22} at={[0, 0, -13]} className="hr-monitor" />
            <div className="hr-screen" style={flat({ ...side, x: 0, y: 0, z: 0, turn: 0 })}>
              {second.screen}
            </div>
          </div>

          {/* Main screen */}
          <div className="hr-solid" onClick={goTo('terminal')}>
            <Box width={screen.width + 28} height={screen.height + 28} depth={34} at={[0, 0, -18]} className="hr-monitor" />
            <div className="hr-screen hr-screen-main" style={flat(screen)}>
              {children}
            </div>
          </div>
        </div>

        {view === 'room' && (
          <div className="pointer-events-none absolute inset-x-0 bottom-0 flex flex-wrap items-center justify-center gap-3 p-4">
            <p className="rounded-full bg-night-950/75 px-3 py-1.5 text-xs text-ink-dim">{t(TEXT.roomHint)}</p>
            <Button size="sm" variant="primary" icon="terminal" className="pointer-events-auto" onPointerDown={(event) => event.stopPropagation()} onClick={() => onView('terminal')}>
              {t(TEXT.sitDown)}
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
