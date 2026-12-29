import { useEffect, useEffectEvent, useReducer, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { CustomUnitProps } from '@techverse/domain-contracts';
import { useT, type LocalizedText } from '@techverse/i18n';
import { Badge, Button, cx, FullscreenButton, Icon, IconButton, RichText, Segmented, useFullscreen } from '@techverse/ui';
import { Legend, LogList } from '../../../live/parts';
import { read, tab as tabStorage, write } from '../../../live/storage';
import { useJobRun } from '../../../live/useJobRun';
import { EXPERIMENTS } from '../jobs/experiments';
import type { Experiment, Job } from '../jobs/types';
import { deviceOf, DEVICES, type DeviceId, type PortRef } from '../office/hardware';
import { workingOffice } from '../office/setup';
import { running, type World } from '../office/world';
import type { Focus } from './Gear';
import { Inspector } from './Inspector';
import './rack.css';
import { Scene } from './Scene';
import { RACK_CARGO, shortName, TEXT, unhappy } from './text';
import type { TrafficHandle } from './Traffic';

type Tab = 'work' | 'device' | 'log';
type Speed = '0.5' | '1' | '2';

/** Drawing the whole picture again costs something; the dots move without it. */
const REPAINT = 150;
/** Speech bubbles have to go away even when nothing else happens. */
const REPAINT_IDLE = 500;

interface FrameProps {
  world: World;
  reducedMotion: boolean;
  focus: Focus | null;
  onFocus(focus: Focus | null): void;
  /** Called whenever something may have changed. */
  onLook(): void;
  work: { label: LocalizedText; panel: ReactNode; /** One line that stays in sight while another tab is open. */ now: LocalizedText | null };
}

/** The room around any unit: the picture with its clock, and the panels beside it. */
function Frame({ world, reducedMotion, focus, onFocus, onLook, work }: FrameProps) {
  const t = useT();
  const [version, repaint] = useReducer((count: number) => count + 1, 0);
  const [held, setHeld] = useState<PortRef | null>(null);
  const [notice, setNotice] = useState<LocalizedText | null>(null);
  const [tab, setTab] = useState<Tab>('work');
  const [paused, setPaused] = useState(false);
  const [speed, setSpeed] = useState<Speed>('1');
  const traffic = useRef<TrafficHandle>(null);
  const { frame, full, toggle } = useFullscreen<HTMLDivElement>();

  const look = useEffectEvent(onLook);
  useEffect(() => {
    let request = 0;
    let last: number | null = null;
    let painted = -Infinity;
    let seen = -1;
    const tick = (time: number) => {
      // After a pause of the browser the office goes on where it was, instead of rushing to catch up.
      const step = last === null ? 0 : Math.min(100, Math.max(0, time - last));
      last = time;
      if (!paused) world.advance(step * Number(speed));
      traffic.current?.draw(world);
      if (time - painted > (world.version === seen ? REPAINT_IDLE : REPAINT)) {
        painted = time;
        seen = world.version;
        look();
        repaint();
      }
      request = requestAnimationFrame(tick);
    };
    request = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(request);
  }, [world, paused, speed]);

  const act = (change: () => void) => {
    setNotice(null);
    change();
    onLook();
    repaint();
  };

  const select = (next: Focus) => {
    onFocus(next);
    setTab('device');
  };
  const hold = (port: PortRef | null) => {
    setNotice(null);
    setHeld(port);
  };
  const plug = (from: PortRef, to: PortRef, keep: boolean) => {
    const refusal = world.plug(from, to);
    act(() => {});
    setNotice(refusal);
    if (refusal && keep) return;
    setHeld(null);
    if (!refusal) onFocus({ device: deviceOf(to), port: to });
  };
  const pull = (port: PortRef) => act(() => world.pull(port));

  /** Arrow keys go from port to port, Enter chooses or plugs, Delete pulls. */
  const key = (event: KeyboardEvent, id: DeviceId) => {
    const ports = DEVICES[id].ports.filter(({ media }) => media !== 'air').map(({ name }): PortRef => `${id}:${name}`);
    const at = focus?.device === id && focus.port ? ports.indexOf(focus.port) : -1;
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (step !== 0 && ports.length > 0) {
      select({ device: id, port: ports[at < 0 ? (step > 0 ? 0 : ports.length - 1) : (at + step + ports.length) % ports.length] });
    } else if (event.key === 'Enter' || event.key === ' ') {
      const port = at >= 0 ? ports[at] : ports.length === 1 ? ports[0] : undefined;
      if (held && port && port !== held) plug(held, port, true);
      else select(port ? { device: id, port } : { device: id });
    } else if ((event.key === 'Delete' || event.key === 'Backspace') && at >= 0) {
      pull(ports[at]);
    } else {
      return;
    }
    event.preventDefault();
  };

  const escape = useEffectEvent((event: globalThis.KeyboardEvent) => {
    if (event.key !== 'Escape') return;
    // The first Escape puts the cable away; only the next one leaves full screen.
    event.stopImmediatePropagation();
    hold(null);
  });
  const holding = held !== null;
  useEffect(() => {
    if (!holding) return;
    window.addEventListener('keydown', escape, true);
    return () => window.removeEventListener('keydown', escape, true);
  }, [holding]);

  const troubled = unhappy(world);
  const status = !world.setup.mains ? { tone: 'bad' as const, text: t(TEXT.dark) } : world.storming ? { tone: 'bad' as const, text: t(TEXT.storm) } : troubled.length > 0 ? { tone: 'warn' as const, text: t(TEXT.trouble, { count: troubled.length }) } : world.allWell() ? { tone: 'good' as const, text: t(TEXT.calm) } : null;

  return (
    <div ref={frame} className={cx(reducedMotion && 'rr-still', full ? 'tv-full flex flex-col gap-3 xl:flex-row' : 'grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_372px]')}>
      <div className={cx('min-w-0 rounded-2xl border border-line bg-night-900/70', full && 'rr-stage-full')}>
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2">
          <IconButton size="sm" icon={paused ? 'play' : 'pause'} label={t(paused ? TEXT.play : TEXT.pause)} active={paused} onClick={() => setPaused(!paused)} />
          <Segmented size="sm" label={t(TEXT.speed)} value={speed} onChange={setSpeed} options={[{ value: '0.5', label: '0.5×' }, { value: '1', label: '1×' }, { value: '2', label: '2×' }]} />
          <span role="status" className="order-last basis-full empty:hidden sm:order-none sm:basis-auto">{status && <Badge tone={status.tone}>{status.text}</Badge>}</span>
          <span className="ml-auto">
            <FullscreenButton full={full} onClick={toggle} />
          </span>
        </div>
        <div className="rr-middle relative">
          <div className="rr-scroll">
            <Scene
              world={world}
              version={version}
              focus={focus}
              held={held}
              still={reducedMotion}
              traffic={traffic}
              onFocus={select}
              onHold={hold}
              onPlug={plug}
              onPull={pull}
              onKey={key}
              onOutlet={(id) => act(() => world.setPlug(id, world.setup.unplugged.includes(id)))}
              onBreaker={() => act(() => world.setMains(!world.setup.mains))}
            />
          </div>
          <div aria-live="assertive" className="pointer-events-none absolute inset-x-3 top-3 grid justify-items-center">
            {(notice || held) && (
              <p className={cx('max-w-[560px] rounded-xl border bg-night-950/95 px-3 py-2 text-[13px] leading-snug text-ink shadow-xl', notice ? 'border-bad/70' : 'border-mint/60')}>
                {notice ? t(notice) : held && t(TEXT.holding, { port: t(shortName(deviceOf(held))) })}
              </p>
            )}
          </div>
        </div>
        <Legend cargo={RACK_CARGO} />
      </div>

      <div className={cx('min-w-0 rounded-2xl border border-line bg-night-900/70', full && 'max-h-[42%] flex-none overflow-y-auto overscroll-contain xl:max-h-none xl:w-[372px]')}>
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
          {tab === 'device' && <Inspector world={world} focus={focus} held={held} act={act} onHold={hold} onPlug={plug} onPull={pull} />}
          {tab === 'log' && <LogList log={world.log} focus={focus?.device ?? null} nameOf={shortName} />}
        </div>
      </div>
    </div>
  );
}

// --- Labs and challenges -----------------------------------------------------------

export function JobRoom({ job, unit, reducedMotion, onComplete }: CustomUnitProps & { job: Job }) {
  const [focus, setFocus] = useState<Focus | null>(null);
  const { run, panel, now, look } = useJobRun({
    job,
    storageKey: `techverse.rack-room.${unit.id}`,
    open: (setup) => running(setup),
    setupOf: (world: World) => world.setup,
    restartAsk: TEXT.restartAsk,
    onRestart: () => setFocus(null),
    onComplete,
  });
  return <Frame world={run.world} reducedMotion={reducedMotion} focus={focus} onFocus={setFocus} onLook={look} work={{ label: TEXT.tasks, panel, now }} />;
}

// --- Experiments ---------------------------------------------------------------------

interface Trial {
  experiment: Experiment;
  guess: number | null;
  /** `running` until the outcome can be seen. */
  stage: 'asking' | 'running' | 'shown';
}

export function ExperimentRoom({ unit, reducedMotion, onComplete }: CustomUnitProps) {
  const t = useT();
  const key = `techverse.rack-room.${unit.id}`;
  const [tried, setTried] = useState<string[]>(() => read<string[]>(tabStorage, key) ?? []);
  const [world, setWorld] = useState(() => running(workingOffice()));
  const [trial, setTrial] = useState<Trial | null>(null);
  const [focus, setFocus] = useState<Focus | null>(null);

  const tidy = (next: Experiment | null) => {
    setWorld(running(workingOffice()));
    setTrial(next && { experiment: next, guess: null, stage: 'asking' });
    setFocus(next && { device: next.watch });
  };

  const start = () => {
    if (!trial) return;
    trial.experiment.run(world);
    setTrial({ ...trial, stage: 'running' });
  };

  const look = () => {
    if (trial?.stage !== 'running' || !trial.experiment.shown(world)) return;
    setTrial({ ...trial, stage: 'shown' });
    if (tried.includes(trial.experiment.id)) return;
    const next = [...tried, trial.experiment.id];
    setTried(next);
    write(tabStorage, key, next);
    if (next.length === EXPERIMENTS.length) onComplete();
  };

  const upcoming = EXPERIMENTS.find((entry) => !tried.includes(entry.id) && entry !== trial?.experiment);
  const panel = (
    <div className="space-y-3">
      <p className="flex items-center justify-between gap-2 text-[13px] text-ink-dim">
        {t(TEXT.guessFirst)} <Badge tone={tried.length === EXPERIMENTS.length ? 'good' : 'neutral'}>{t(TEXT.tried, { done: tried.length, total: EXPERIMENTS.length })}</Badge>
      </p>
      <ul className="space-y-1.5">
        {EXPERIMENTS.map((experiment) => {
          const chosen = trial?.experiment === experiment;
          const done = tried.includes(experiment.id);
          return (
            <li key={experiment.id} className={cx('rounded-xl border', chosen ? 'border-fiber/60 bg-night-950/50' : 'border-line')}>
              <button type="button" aria-expanded={chosen} onClick={() => !chosen && tidy(experiment)} className="flex w-full items-center gap-2 px-3 py-2 text-left font-display text-[13px] font-semibold text-ink">
                <Icon name={done ? 'check' : 'flask'} size={15} className={done ? 'text-good' : 'text-ink-mute'} />
                {t(experiment.title)}
                {done && <span className="sr-only"> ({t(TEXT.triedMark)})</span>}
              </button>
              {chosen && trial && (
                <div className="px-3 pb-3">
                  <p className="text-[13px] leading-relaxed text-ink-dim">
                    <RichText text={t(experiment.question)} />
                  </p>
                  <div className="mt-2 space-y-1.5" role="radiogroup" aria-label={t(experiment.title)}>
                    {experiment.options.map((option, index) => {
                      const picked = trial.guess === index;
                      const right = trial.stage === 'shown' && index === experiment.answer;
                      return (
                        <button
                          key={index}
                          type="button"
                          role="radio"
                          aria-checked={picked}
                          disabled={trial.stage !== 'asking'}
                          onClick={() => setTrial({ ...trial, guess: index })}
                          className={cx('block w-full rounded-lg border px-2.5 py-1.5 text-left text-[13px] leading-snug transition-colors', right ? 'border-good/70 bg-good/10 text-ink' : picked ? 'border-fiber/70 bg-fiber/10 text-ink' : 'border-line text-ink-dim enabled:hover:border-fiber/50')}
                        >
                          {t(option)}
                        </button>
                      );
                    })}
                  </div>
                  {trial.stage === 'asking' && (
                    <Button size="sm" variant="primary" icon="play" className="mt-2.5" disabled={trial.guess === null} onClick={start}>
                      {t(TEXT.run)}
                    </Button>
                  )}
                  <div aria-live="polite">
                    {trial.stage === 'running' && <p className="mt-2.5 text-[13px] text-warn">{t(TEXT.watching)}</p>}
                    {trial.stage === 'shown' && (
                      <>
                        <p className={cx('mt-2.5 text-[13px] font-semibold', trial.guess === experiment.answer ? 'text-good' : 'text-warn')}>
                          {trial.guess === experiment.answer ? t(TEXT.right) : t(TEXT.wrong, { answer: t(experiment.options[trial.guess ?? 0]) })}
                        </p>
                        <p className="mt-1 text-[13px] leading-relaxed text-ink">
                          <RichText text={t(experiment.explanation)} />
                        </p>
                        {upcoming && (
                          <Button size="sm" variant="primary" icon="next" className="mt-2.5" onClick={() => tidy(upcoming)}>
                            {t(TEXT.next)}
                          </Button>
                        )}
                      </>
                    )}
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <div className="border-t border-line pt-3">
        <p className="text-xs leading-relaxed text-ink-mute">{t(TEXT.free)}</p>
        <Button size="sm" icon="restart" className="mt-2" onClick={() => tidy(null)}>
          {t(TEXT.back)}
        </Button>
      </div>
    </div>
  );

  return <Frame world={world} reducedMotion={reducedMotion} focus={focus} onFocus={setFocus} onLook={look} work={{ label: TEXT.experiments, panel, now: trial && trial.stage !== 'shown' ? trial.experiment.title : null }} />;
}
