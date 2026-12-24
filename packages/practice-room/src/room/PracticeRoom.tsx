import { useReducer, useRef, useState, type ComponentType } from 'react';
import type { CustomUnitProps } from '@techverse/domain-contracts';
import { useT, type LocalizedText } from '@techverse/i18n';
import { scoreChallenge } from '@techverse/lab-engine';
import { Badge, Button, cx, FullscreenButton, Icon, RichText, useFullscreen, type IconName } from '@techverse/ui';
import { JobRun, type Job, type Objective } from '../job';
import type { InputEvent, Session } from '../shell/session';
import type { ViewId } from './camera';
import './room.css';
import { moodOf, Stage, type KeyboardHandle, type RackUnit } from './Stage';
import { Terminal } from './Terminal';
import { TEXT } from './text';

/** What makes one room different from another. */
export interface RoomSetup<S extends Session, P extends string, J extends Job<S, P>> {
  /** Names the place in session storage where an unfinished job is kept. */
  storage: string;
  name: LocalizedText;
  welcome: LocalizedText;
  /** What starting over will throw away, as a question. */
  restartAsk: LocalizedText;
  side: { label: LocalizedText; icon: IconName; Screen: ComponentType<{ run: JobRun<S, P, J> }> };
  /** The machines in the rack and their lights. */
  rack(run: JobRun<S, P, J>): RackUnit[];
}

/** 1: the hint was read. 2: the commands were shown as well. */
type Revealed = Record<string, 1 | 2>;

interface Saved {
  events: InputEvent[];
  revealed: Revealed;
}

/** A job lives as long as the browser tab: what was typed is replayed after a reload. */
function restore<S extends Session, P extends string, J extends Job<S, P>>(job: J, key: string): { run: JobRun<S, P, J>; revealed: Revealed } {
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) ?? 'null') as Saved | null;
    if (saved && Array.isArray(saved.events)) return { run: new JobRun<S, P, J>(job, saved.events), revealed: saved.revealed ?? {} };
  } catch {
    // Storage is off, or holds something this version cannot replay: begin again.
  }
  return { run: new JobRun<S, P, J>(job), revealed: {} };
}

function store(key: string, saved: Saved | null): void {
  try {
    if (saved) sessionStorage.setItem(key, JSON.stringify(saved));
    else sessionStorage.removeItem(key);
  } catch {
    // Without storage the job still works; it only starts fresh after a reload.
  }
}

const hintsIn = (revealed: Revealed): number => Object.values(revealed).reduce<number>((sum, level) => sum + level, 0);

interface HelpProps {
  objective: Pick<Objective, 'hint' | 'commands'>;
  level: 0 | 1 | 2;
  scored: boolean;
  onReveal: () => void;
  onUse: (command: string) => void;
}

function Help({ objective, level, scored, onReveal, onUse }: HelpProps) {
  const t = useT();
  return (
    <div className="mt-2 rounded-xl border border-line bg-night-950/50 p-3">
      {level >= 1 && (
        <p className="text-[13px] leading-relaxed text-ink-dim">
          <RichText text={t(objective.hint)} />
        </p>
      )}
      {level === 2 && (
        <>
          <p className="mt-2.5 text-xs text-ink-mute">{t(TEXT.commandsNote)}</p>
          <ol className="mt-1.5 space-y-1">
            {objective.commands.map((command, index) => (
              <li key={index}>
                <button
                  type="button"
                  onClick={() => onUse(command)}
                  aria-label={t(TEXT.use, { command })}
                  className="w-full rounded-lg border border-line bg-night-950/70 px-2.5 py-1.5 text-left font-mono text-xs [overflow-wrap:anywhere] text-mint transition-colors hover:border-mint/60"
                >
                  {command}
                </button>
              </li>
            ))}
          </ol>
        </>
      )}
      {level < 2 && (
        <div className={cx('flex flex-wrap items-center gap-2', level > 0 && 'mt-2')}>
          <Button size="sm" variant="ghost" icon="bulb" onClick={onReveal}>
            {t(level === 0 ? TEXT.hint : TEXT.commands)}
          </Button>
          {scored && <span className="text-xs text-ink-mute">{t(TEXT.cost)}</span>}
        </div>
      )}
    </div>
  );
}

export interface PracticeRoomProps<S extends Session, P extends string, J extends Job<S, P>> extends CustomUnitProps {
  setup: RoomSetup<S, P, J>;
  job: J;
}

/** One job in a practice room: the 3D room with its terminal, and the job sheet beside it. */
export function PracticeRoom<S extends Session, P extends string, J extends Job<S, P>>({ setup, job, unit, reducedMotion, onComplete }: PracticeRoomProps<S, P, J>) {
  const t = useT();
  const key = `techverse.${setup.storage}.${unit.id}`;
  const [saved] = useState(() => restore<S, P, J>(job, key));
  const [run, setRun] = useState(saved.run);
  const [revealed, setRevealed] = useState<Revealed>(saved.revealed);
  // The run changes in place; this asks React to look again.
  const [, refresh] = useReducer((count: number) => count + 1, 0);
  const [view, setView] = useState<ViewId>(run.events.length > 0 ? 'terminal' : 'room');
  const [input, setInput] = useState('');
  const [asking, setAsking] = useState(false);
  const { frame, full, toggle } = useFullscreen<HTMLDivElement>();
  // Only in full screen: outside it there is always room for the job sheet.
  const [sheet, setSheet] = useState(true);
  const prompt = useRef<HTMLInputElement>(null);
  const keyboard = useRef<KeyboardHandle | null>(null);

  const shown = run as unknown as JobRun;
  const mood = moodOf(shown);
  const { Screen } = setup.side;
  const hintsUsed = hintsIn(revealed);
  const focusPrompt = () => prompt.current?.focus({ preventScroll: true });

  const look = (next: ViewId) => {
    setView(next);
    if (next === 'terminal') focusPrompt();
  };

  const resize = () => {
    // Where the sheet would lie under the stage it starts closed, so that the stage gets the screen.
    if (!full) setSheet(window.innerWidth >= 1280);
    toggle();
    if (view === 'terminal') focusPrompt();
  };

  const send = (event: InputEvent) => {
    const { finished: before, phase } = run;
    const editing = run.session.editor !== null;
    run.send(event);
    store(key, { events: run.events, revealed });
    // A new phase, or the end, has something to say.
    if (run.phase !== phase || run.finished !== before) setSheet(true);
    if (run.finished && !before) {
      const attempts = run.mistakes + 1;
      onComplete({ score: job.scored ? scoreChallenge(hintsUsed, run.mistakes) : 100, hintsUsed, attempts });
    }
    refresh();
    // The prompt comes back when the editor closes.
    if (editing && run.session.editor === null) requestAnimationFrame(focusPrompt);
  };

  const reveal = (id: string) => {
    const next: Revealed = { ...revealed, [id]: revealed[id] === 1 ? 2 : 1 };
    setRevealed(next);
    store(key, { events: run.events, revealed: next });
  };

  const use = (command: string) => {
    setInput(command);
    look('terminal');
  };

  const restart = () => {
    store(key, null);
    setRun(new JobRun<S, P, J>(job));
    setRevealed({});
    setInput('');
    setAsking(false);
    setView('terminal');
  };

  const current = run.current;
  const inPhase = job.objectives.filter((objective) => objective.phase === run.phase);
  const earlier = run.phases.slice(0, run.phases.indexOf(run.phase));

  return (
    <div ref={frame} className={full ? 'tv-full flex flex-col gap-3 xl:flex-row' : 'grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_390px]'}>
      <Stage
        run={shown}
        name={setup.name}
        side={{ label: setup.side.label, icon: setup.side.icon, screen: <Screen run={run} /> }}
        rack={setup.rack(run)}
        view={view}
        onView={look}
        reducedMotion={reducedMotion}
        keyboard={keyboard}
        actions={
          <>
            {full && (
              <Button size="sm" icon="flag" aria-label={t(sheet ? TEXT.hideSheet : TEXT.showSheet)} title={t(sheet ? TEXT.hideSheet : TEXT.showSheet)} onClick={() => setSheet(!sheet)}>
                <span className="hidden sm:inline">{t(sheet ? TEXT.hideSheet : TEXT.showSheet)}</span>
              </Button>
            )}
            <FullscreenButton full={full} onClick={resize} />
          </>
        }
      >
        <Terminal
          session={run.session}
          welcome={setup.welcome}
          input={input}
          onInput={setInput}
          onSend={send}
          onKey={(key) => keyboard.current?.press(key)}
          onFocus={() => setView('terminal')}
          inputRef={prompt}
        />
      </Stage>

      <div className={full && !sheet ? 'hidden' : cx('flex min-w-0 flex-col gap-3', full && 'max-h-[45%] flex-none overflow-y-auto overscroll-contain xl:max-h-none xl:w-[390px]')}>
        <section className="rounded-2xl border bg-night-900/70 p-4" style={{ borderColor: `color-mix(in srgb, ${mood.color} 45%, transparent)` }} aria-live="polite">
          <h3 className="flex items-center gap-2 font-display text-sm font-semibold" style={{ color: mood.color }}>
            <Icon name={mood.icon} size={16} />
            {t(mood.label)}
          </h3>
          <p className="mt-1.5 text-sm leading-relaxed text-ink">{t(run.finished ? job.debrief : run.phase === run.phases[0] ? job.brief : job.handover)}</p>
          {run.finished && job.scored && <p className="mt-2 text-[13px] text-ink-dim">{t(TEXT.score, { score: scoreChallenge(hintsUsed, run.mistakes), hints: hintsUsed, mistakes: run.mistakes })}</p>}
        </section>

        <section className="rounded-2xl border border-line bg-night-900/70 p-4">
          <h3 className="flex items-center gap-2 font-display text-sm font-semibold text-ink">
            <Icon name="list" size={16} className="text-fiber" />
            {t(TEXT.objectives)}
          </h3>
          {earlier.map((phase) => {
            const group = job.objectives.filter((objective) => objective.phase === phase);
            return (
              <p key={phase} className="mt-2 flex items-center gap-1.5 text-xs text-good">
                <Icon name="check" size={13} />
                {t(TEXT.earlier, { phase: t(job.phases[phase].label), done: group.length, total: group.length })}
              </p>
            );
          })}
          <ol className="mt-2 space-y-2">
            {inPhase.map((objective) => {
              const done = run.isDone(objective.id);
              return (
                <li key={objective.id} className="text-[13px] leading-relaxed">
                  <div className="flex gap-2">
                    <span className={cx('mt-0.5 grid h-[18px] w-[18px] flex-none place-items-center rounded-md border', done ? 'border-good/70 bg-good/20 text-good' : 'border-ink-mute/60 text-transparent')} aria-hidden="true">
                      <Icon name="check" size={12} />
                    </span>
                    <span className={cx('min-w-0', done ? 'text-ink-mute' : 'text-ink')}>
                      <RichText text={t(objective.text)} />
                      {done && <span className="sr-only"> ({t(TEXT.done)})</span>}
                    </span>
                  </div>
                  {objective === current && !run.finished && <Help objective={objective} level={revealed[objective.id] ?? 0} scored={job.scored} onReveal={() => reveal(objective.id)} onUse={use} />}
                </li>
              );
            })}
          </ol>
          {job.phases[run.phase].holds && !run.finished && <p className="mt-3 text-xs leading-relaxed text-ink-mute">{t(TEXT.holds)}</p>}
        </section>

        <div className="flex flex-wrap items-center gap-2 text-xs text-ink-mute">
          {asking ? (
            <>
              <span className="basis-full text-ink-dim">{t(setup.restartAsk)}</span>
              <Button size="sm" variant="danger" onClick={restart}>
                {t(TEXT.restartYes)}
              </Button>
              <Button size="sm" onClick={() => setAsking(false)}>
                {t(TEXT.restartNo)}
              </Button>
            </>
          ) : (
            <Button size="sm" icon="restart" onClick={() => setAsking(true)}>
              {t(TEXT.restart)}
            </Button>
          )}
          {job.scored && !run.finished && hintsUsed > 0 && <Badge tone="warn">{t(TEXT.score, { score: scoreChallenge(hintsUsed, run.mistakes), hints: hintsUsed, mistakes: run.mistakes })}</Badge>}
          <span className="basis-full leading-relaxed">{t(TEXT.keys)}</span>
        </div>
      </div>
    </div>
  );
}
