import { useEffect, useEffectEvent, useReducer, useRef, useState, type ReactNode } from 'react';
import { format, L, useT, type LocalizedText } from '@techverse/i18n';
import { Badge, cx, FullscreenButton, IconButton, RichText, Segmented, useFullscreen } from '@techverse/ui';
import { Legend, LogList } from '../../../live/parts';
import type { Studio } from '../engine/studio';
import { CATALOG, type ModelId } from '../model/catalog';
import { allBounds, duplicateArea, removeArea, removeDevices, unplug, type Point } from '../model/edits';
import { find, textOf, type Plan } from '../model/plan';
import { CableLine } from './Art';
import { Canvas, type CanvasHandle, type Tool } from './Canvas';
import { alive, boxAround, carry, chosenIds, copyDevices, join, NOTHING, ownerOf, putDown, trackBetween, type Selection } from './geometry';
import { Inspector } from './Inspector';
import { Palette } from './Palette';
import './studio.css';
import { STUDIO_CARGO, TEXT } from './text';

type Tab = 'work' | 'device' | 'log';
type Speed = '0.5' | '1' | '2' | '4';

/** Drawing the picture again costs something; the dots move without it. */
const REPAINT = 200;
/** Speech bubbles have to go away, and clocks have to move, even when nothing else happens. */
const REPAINT_IDLE = 500;
/** How many steps back there are. */
const STEPS = 100;

interface History {
  past: Plan[];
  present: Plan;
  future: Plan[];
}
const begin = (plan: Plan): History => ({ past: [], present: plan, future: [] });
/** Notes down that the design is another one now, whoever changed it. */
const record = (history: History, plan: Plan): History => (plan === history.present ? history : { past: [...history.past, history.present].slice(-STEPS), present: plan, future: [] });

export interface WorkbenchProps {
  studio: Studio;
  reducedMotion: boolean;
  /** Called whenever something may have changed, several times a second. */
  onLook(): void;
  /** The first tab beside the picture: a job sheet, or the designs of the learner. */
  work: { label: LocalizedText; panel: ReactNode; now: LocalizedText | null };
  /** Under the board: forms that build whole departments. They get the same `edit` as everybody else. */
  builders?: (edit: (change: (plan: Plan) => Plan) => void, show: (area: string) => void) => ReactNode;
}

/** The whole working surface: tools, the devices, the board, and the panels beside them. */
export function Workbench({ studio, reducedMotion, onLook, work, builders }: WorkbenchProps) {
  const t = useT();
  const [version, repaint] = useReducer((count: number) => count + 1, 0);
  const [picked, setPicked] = useState<Selection>(NOTHING);
  const [held, setHeld] = useState<string | null>(null);
  const [notice, setNotice] = useState<LocalizedText | null>(null);
  /** For those who listen: what the last click has added. */
  const [said, setSaid] = useState('');
  const [tab, setTab] = useState<Tab>('work');
  const [tool, setTool] = useState<Tool>('move');
  const [paused, setPaused] = useState(false);
  const [speed, setSpeed] = useState<Speed>('1');
  const [history, setHistory] = useState(() => begin(studio.plan));
  const [seen, setSeen] = useState(studio);
  const canvas = useRef<CanvasHandle>(null);
  const { frame, full, toggle } = useFullscreen<HTMLDivElement>();
  if (seen !== studio) {
    setSeen(studio);
    setHistory(begin(studio.plan));
    setPicked(NOTHING);
    setHeld(null);
    setNotice(null);
  }

  const { plan } = studio;
  const selection = alive(plan, picked);
  const chosen = chosenIds(selection);
  const hand = held !== null && find(plan, ownerOf(held)) ? held : null;

  /** A job can change the design as well, and that can be undone like everything else. */
  const settle = () => {
    setHistory((before) => record(before, studio.plan));
    onLook();
    repaint();
  };
  const look = useEffectEvent(settle);
  useEffect(() => {
    let request = 0;
    let last: number | null = null;
    let painted = -Infinity;
    let drawn = -1;
    const tick = (time: number) => {
      const hidden = document.hidden;
      // After a pause of the browser the network goes on where it was, instead of rushing to catch up.
      const step = last === null || hidden ? 0 : Math.min(100, Math.max(0, time - last));
      last = time;
      if (!paused && step > 0) studio.advance(step * Number(speed));
      canvas.current?.draw();
      if (!hidden && time - painted > (studio.version === drawn ? REPAINT_IDLE : REPAINT)) {
        painted = time;
        drawn = studio.version;
        look();
      }
      request = requestAnimationFrame(tick);
    };
    request = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(request);
  }, [studio, paused, speed]);

  const change = (step: (plan: Plan) => Plan) => {
    setNotice(null);
    const next = step(studio.plan);
    if (next !== studio.plan) studio.apply(next);
    settle();
  };
  const edit = (step: (plan: Plan) => Plan) => {
    const before = new Set(studio.plan.devices);
    change(step);
    const { devices } = studio.plan;
    // Another design altogether, such as a template: nothing of it has been seen yet.
    if (devices.length > 1 && !devices.some((device) => before.has(device))) canvas.current?.fit();
  };
  const act = (step: () => void) => {
    setNotice(null);
    step();
    settle();
  };

  const travel = (back: boolean) => {
    const { past, present, future } = record(history, studio.plan);
    const to = back ? past.at(-1) : future[0];
    if (!to) return;
    setNotice(null);
    studio.apply(to);
    setHistory(back ? { past: past.slice(0, -1), present: studio.plan, future: [present, ...future] } : { past: [...past, present], present: studio.plan, future: future.slice(1) });
    onLook();
    repaint();
  };

  const select = (next: Selection, quiet = false) => {
    setPicked(next);
    setNotice(null);
    if (next.kind !== 'none' && !quiet) setTab('device');
  };
  const hold = (from: string | null) => {
    setNotice(null);
    setHeld(from);
  };
  const show = (area: string) => {
    const box = allBounds(studio.plan).get(area);
    if (!box) return;
    setPicked({ kind: 'area', id: area });
    canvas.current?.reveal(box);
  };
  const reveal = (ids: ReadonlySet<string>) => {
    const box = boxAround(studio.plan.devices.filter((device) => ids.has(device.id)));
    if (box) canvas.current?.reveal(box);
  };

  /** All the devices whose cables are in the hand: a whole row can be plugged into a switch in one go. */
  const bundle = (from: string, to: string | null): string[] => (chosen.size > 1 && chosen.has(from) && (to === null || !chosen.has(ownerOf(to))) ? [...chosen] : [from]);
  const attach = (from: string, to: string, keep: boolean) => {
    const ends = bundle(from, to);
    const refusals: LocalizedText[] = [];
    change((before) =>
      ends.reduce((sofar, end) => {
        const attempt = join(sofar, end, to);
        if (!('refusal' in attempt)) return attempt.plan;
        refusals.push(attempt.refusal);
        return sofar;
      }, before),
    );
    const done = ends.length - refusals.length;
    if (refusals.length > 0) {
      const { en, vi } = refusals[0];
      const vars = { done, count: ends.length };
      setNotice(ends.length === 1 ? refusals[0] : L(`${format(TEXT.someFailed.en, vars)} ${en}`, `${format(TEXT.someFailed.vi, vars)} ${vi}`));
    }
    if (done > 0 || !keep) setHeld(null);
  };

  const add = (model: ModelId, amount: number, at: Point | null) => {
    // New things join the area somebody is working on. Without one they come into sight.
    const homes = new Set(selection.kind === 'area' ? [selection.id] : [...chosen].map((id) => find(plan, id)?.area ?? null));
    const [home] = homes;
    const box = homes.size === 1 && home ? allBounds(plan).get(home) : undefined;
    const point = at ? canvas.current?.pointAt(at.x, at.y) : box ? { x: box.x + box.width / 2, y: box.y + box.height / 2 } : canvas.current?.centre();
    if (!point) return;
    const made = putDown(studio.plan, model, amount, point);
    change(() => made.plan);
    const ids = new Set(made.ids);
    setPicked({ kind: 'devices', ids });
    reveal(ids);
    setSaid(t(TEXT.added, { count: amount, name: t(CATALOG[model].name) }));
  };

  const remove = () => {
    if (selection.kind === 'devices') change((before) => removeDevices(before, selection.ids));
    else if (selection.kind === 'area') change((before) => removeArea(before, selection.id, false));
    else if (selection.kind === 'cable') change((before) => unplug(before, selection.id));
    setPicked(NOTHING);
    // What had the keyboard is gone.
    canvas.current?.focus();
  };
  const copy = () => {
    if (selection.kind === 'area') {
      const made = duplicateArea(studio.plan, selection.id);
      change(() => made.plan);
      show(made.id);
    } else if (selection.kind === 'devices') {
      const made = copyDevices(studio.plan, selection.ids);
      change(() => made.plan);
      const ids = new Set(made.ids);
      setPicked({ kind: 'devices', ids });
      reveal(ids);
    }
  };

  const shortcut = useEffectEvent((event: globalThis.KeyboardEvent) => {
    const target = event.target instanceof Element ? event.target : document.body;
    // After something was deleted the keyboard belongs to nobody, which counts as here.
    if (event.defaultPrevented || (target !== document.body && !frame.current?.contains(target))) return;
    if (target.closest('input, textarea, select')) return;
    const board = target === document.body || target.closest('.ns-stage') !== null;
    const command = event.ctrlKey || event.metaKey;
    const letter = event.key.toLowerCase();
    if (command && letter === 'z') travel(!event.shiftKey);
    else if (command && letter === 'y') travel(false);
    else if (command && letter === 'd') copy();
    else if (command && letter === 'a' && board) select({ kind: 'devices', ids: new Set(studio.plan.devices.map(({ id }) => id)) }, true);
    else if ((event.key === 'Delete' || event.key === 'Backspace') && board && selection.kind !== 'none') remove();
    else return;
    event.preventDefault();
  });
  useEffect(() => {
    const press = (event: globalThis.KeyboardEvent) => shortcut(event);
    window.addEventListener('keydown', press);
    return () => window.removeEventListener('keydown', press);
  }, []);

  const wiring = hand !== null || tool === 'cable';
  const escape = useEffectEvent((event: globalThis.KeyboardEvent) => {
    if (event.key !== 'Escape') return;
    // The first Escape puts the cable away; only the next one leaves full screen.
    event.stopImmediatePropagation();
    hold(null);
    setTool('move');
  });
  useEffect(() => {
    if (!wiring) return;
    const press = (event: globalThis.KeyboardEvent) => escape(event);
    window.addEventListener('keydown', press, true);
    return () => window.removeEventListener('keydown', press, true);
  }, [wiring]);

  const { people, well, bad } = studio.tally();
  const status = studio.storming ? { tone: 'bad' as const, text: t(TEXT.storm) } : people === 0 ? null : well === people ? { tone: 'good' as const, text: t(TEXT.calm, { people }) } : { tone: 'warn' as const, text: t(TEXT.tally, { well, people }) };
  const nameOf = (id: string): LocalizedText => {
    const device = find(plan, id);
    return device ? textOf(device.name) : TEXT.gone;
  };
  const carried = hand === null ? 0 : bundle(hand, null).length;
  const hint = hand === null ? (tool === 'cable' ? t(TEXT.cableMode) : null) : carried > 1 ? t(TEXT.holdingMany, { count: carried }) : t(TEXT.holding, { name: t(nameOf(ownerOf(hand))) });
  const { past, future } = history;

  return (
    <div ref={frame} className={cx(reducedMotion && 'ns-still', full ? 'tv-full ns-full' : 'grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_372px]')}>
      <div className="ns-left min-w-0 space-y-4">
        <div className="ns-card-board min-w-0 rounded-2xl border border-line bg-night-900/70">
          <div role="toolbar" aria-label={t(TEXT.tools)} className="flex flex-wrap items-center gap-1.5 border-b border-line px-3 py-2 sm:gap-2">
            <span className="flex gap-1 max-sm:-order-1">
              <IconButton size="sm" icon="restart" label={t(TEXT.undo)} disabled={past.length === 0} onClick={() => travel(true)} />
              <IconButton size="sm" icon="restart" className="-scale-x-100" label={t(TEXT.redo)} disabled={future.length === 0} onClick={() => travel(false)} />
              <IconButton size="sm" icon="layers" label={t(TEXT.copy)} disabled={selection.kind !== 'devices' && selection.kind !== 'area'} onClick={copy} />
              <IconButton size="sm" icon="trash" label={t(TEXT.remove)} disabled={selection.kind === 'none'} onClick={remove} />
            </span>
            <Segmented
              size="sm"
              label={t(TEXT.hand)}
              value={tool}
              onChange={(next) => {
                hold(null);
                setTool(next);
              }}
              options={[
                { value: 'move', label: t(TEXT.move) },
                { value: 'cable', label: t(TEXT.cable) },
                { value: 'select', label: t(TEXT.several) },
              ]}
            />
            <span className="flex gap-1">
              <IconButton size="sm" icon={paused ? 'play' : 'pause'} label={t(paused ? TEXT.play : TEXT.pause)} active={paused} onClick={() => setPaused(!paused)} />
              <Segmented
                size="sm"
                label={t(TEXT.speed)}
                value={speed}
                onChange={setSpeed}
                options={[
                  { value: '0.5', label: '0.5×' },
                  { value: '1', label: '1×' },
                  { value: '2', label: '2×' },
                  { value: '4', label: '4×' },
                ]}
              />
            </span>
            <span className="flex gap-1">
              <IconButton size="sm" icon="minus" label={t(TEXT.zoomOut)} onClick={() => canvas.current?.zoom(1 / 1.3)} />
              <IconButton size="sm" icon="plus" label={t(TEXT.zoomIn)} onClick={() => canvas.current?.zoom(1.3)} />
              <IconButton size="sm" icon="target" label={t(TEXT.fit)} onClick={() => canvas.current?.fit()} />
            </span>
            <span className="ml-auto max-sm:-order-1">
              <FullscreenButton full={full} onClick={toggle} />
            </span>
          </div>
          <Palette onAdd={add} />
          <p role="status" className="sr-only">
            {said}
          </p>
          <div className="ns-middle relative">
            <Canvas
              studio={studio}
              version={version}
              selection={selection}
              held={hand}
              tool={tool}
              still={reducedMotion}
              handle={canvas}
              onSelect={select}
              onHold={hold}
              onConnect={attach}
              onCarry={(ids, by, area) => change((before) => carry(before, ids, by, area))}
            />
            <div className="absolute bottom-3 left-3 flex items-center gap-1.5">
              <span role="status">{status && <Badge tone={status.tone} className="bg-night-950/85">{status.text}</Badge>}</span>
              {bad.length > 0 && (
                <IconButton
                  size="sm"
                  icon="search"
                  label={t(TEXT.troubled)}
                  onClick={() => {
                    const ids = new Set(bad);
                    select({ kind: 'devices', ids });
                    reveal(ids);
                  }}
                />
              )}
            </div>
            {/* Not at the top: that is where the provider and the routers stand. */}
            <div aria-live="assertive" className="pointer-events-none absolute inset-x-3 bottom-14 grid justify-items-center">
              {(notice || hint) && <p className={cx('max-w-[560px] rounded-xl border bg-night-950/95 px-3 py-2 text-[13px] leading-snug text-ink shadow-xl', notice ? 'border-bad/70' : 'border-mint/60')}>{notice ? t(notice) : hint}</p>}
            </div>
          </div>
          <Key />
        </div>
        {builders && (
          <div className="ns-list min-w-0 rounded-2xl border border-line bg-night-900/70 p-3">
            <Forms draw={builders} edit={edit} show={show} />
          </div>
        )}
      </div>

      <div className="ns-side min-w-0 rounded-2xl border border-line bg-night-900/70">
        <div className="border-b border-line p-2">
          <Segmented
            size="sm"
            label={t(TEXT.tabs)}
            value={tab}
            onChange={setTab}
            options={[
              { value: 'work', label: t(work.label), icon: 'flag' },
              { value: 'device', label: t(TEXT.inspect), icon: 'search' },
              { value: 'log', label: t(TEXT.log), icon: 'list' },
            ]}
          />
        </div>
        {tab !== 'work' && work.now && (
          <button type="button" onClick={() => setTab('work')} className="block w-full border-b border-line bg-night-950/40 px-4 py-2 text-left text-xs leading-relaxed text-ink-dim hover:text-ink">
            <span className="font-semibold text-fiber">{t(TEXT.now)}:</span> <RichText text={t(work.now)} />
          </button>
        )}
        <div className="p-4">
          {tab === 'work' && work.panel}
          {tab === 'device' && <Inspector studio={studio} version={version} selection={selection} held={hand} edit={edit} act={act} onSelect={select} onHold={hold} onNotice={setNotice} />}
          {tab === 'log' && <LogList log={studio.log} focus={chosen.size === 1 ? [...chosen][0] : null} nameOf={nameOf} />}
        </div>
      </div>
    </div>
  );
}

/** The forms are drawn by whoever owns this workbench. */
const Forms = ({ draw, edit, show }: { draw: NonNullable<WorkbenchProps['builders']> } & { edit(change: (plan: Plan) => Plan): void; show(area: string): void }) => draw(edit, show);

const SAMPLE = trackBetween({ x: 4, y: 10 }, { x: 60, y: 10 });
const LINES = [
  { look: 'access', color: '#c4a1ff', fibre: false, text: TEXT.plain },
  { look: 'trunk', color: '#dfe4ff', fibre: false, text: TEXT.trunk },
  { look: 'routed', color: '#8fb0ff', fibre: false, text: TEXT.routed },
  { look: 'access', color: '#dfe4ff', fibre: true, text: TEXT.fibre },
  { look: 'radio', color: '#7df9c9', fibre: false, text: TEXT.radio },
  { look: 'blocked', color: '#ff9a3d', fibre: false, text: TEXT.blocked },
  { look: 'dead', color: '#59639a', fibre: false, text: TEXT.dead },
] as const;

/** What dots, lines and keys mean. Closed at first: it is long, and the board is what counts. */
function Key() {
  const t = useT();
  return (
    <details className="border-t border-line px-3 py-2 text-[11px] text-ink-mute">
      <summary className="cursor-pointer hover:text-ink">{t(TEXT.key)}</summary>
      <div className="-mx-3 mt-1">
        <Legend cargo={STUDIO_CARGO} />
      </div>
      <ul className="flex flex-wrap gap-x-4 gap-y-1.5">
        {LINES.map(({ text, ...line }) => (
          <li key={text.en} className="flex items-center gap-1.5">
            <svg width={64} height={20} viewBox="0 0 64 20" aria-hidden="true">
              <CableLine id="" d={SAMPLE.d} {...line} chosen={false} busy={false} detail="full" x={32} y={SAMPLE.at(0.5).y} />
            </svg>
            {t(text)}
          </li>
        ))}
      </ul>
      <p className="mt-2 leading-relaxed">{t(TEXT.keys)}</p>
    </details>
  );
}
