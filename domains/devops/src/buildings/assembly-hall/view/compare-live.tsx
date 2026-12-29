import { useEffect, useReducer, useRef, useState } from 'react';
import { useT, type LocalizedText } from '@techverse/i18n';
import { Button, cx, Icon, IconButton, Segmented } from '@techverse/ui';
import { World, type Fault } from '../engine/world';
import { LABELS } from '../labels';
import { PARTS, specOf } from '../model/parts';
import { SIDES, type PartId, type Side } from '../model/plan';
import type { Stage } from '../model/stages';
import { SideMark } from './compare-table';
import { answerTime, count, notice, percent, SIDE_NAME, TEXT } from './compare-text';
import { Diagram } from './Diagram';

/** One real second is ten simulated ones. */
const SPEED = 10;
/** Drawing both pictures costs something, so it happens about six times a second, and rarely while nothing changes. */
const REPAINT = 160;
const REPAINT_IDLE = 1000;
/** Everybody has heard of the shop: so many times the customers, after so many simulated seconds. */
const RUSH = { factor: 8, seconds: 60 };

type Worlds = Record<Side, World>;
type Notes = Partial<Record<Side, LocalizedText>>;

const TONE = { good: { icon: 'check', color: 'text-good' }, fair: { icon: 'clock', color: 'text-ink-dim' }, bad: { icon: 'warn', color: 'text-bad' } } as const;

const clock = (seconds: number): string => `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;

function Status({ side, world, note }: { side: Side; world: World; note: LocalizedText | undefined }) {
  const t = useT();
  const { tone, text, why } = notice(world);
  const { offered, served, p95 } = world.flow;
  const servers = world.machines.get('app') ?? [];
  const up = servers.filter(({ state }) => state === 'up').length;
  const coming = servers.filter(({ state }) => state === 'starting').length;
  const last = world.log.at(-1);
  return (
    <div className="border-t border-line p-3">
      <div role="status" aria-label={t(TEXT.status, { side: t(SIDE_NAME[side]) })}>
        <p className="flex gap-2 text-sm leading-snug text-ink">
          <Icon name={TONE[tone].icon} size={17} className={cx('mt-px flex-none', TONE[tone].color)} />
          {t(text)}
        </p>
        {note && <p className="mt-1 pl-[25px] text-[13px] leading-snug text-ink-dim">{t(note)}</p>}
      </div>
      {/* It counts down, and would never let a screen reader finish. */}
      {why && <p className="mt-1 pl-[25px] text-[13px] leading-snug text-ink-dim">{t(why)}</p>}
      <dl className="mt-2.5 flex flex-wrap gap-x-5 gap-y-1.5 pl-[25px] text-xs text-ink-mute">
        <div>
          <dt>{t(TEXT.served)}</dt>
          <dd className="font-display text-base font-semibold text-ink tabular-nums" data-served={side}>
            {t(percent(offered > 0 ? served / offered : 1))}
          </dd>
        </div>
        <div>
          <dt>{t(TEXT.p95)}</dt>
          <dd className="font-display text-base font-semibold text-ink tabular-nums">{t(answerTime(p95))}</dd>
        </div>
        <div>
          <dt>{t(TEXT.servers)}</dt>
          <dd className="font-display text-base font-semibold text-ink tabular-nums" data-servers={side}>
            {coming > 0 ? t(TEXT.serversComing, { up, coming }) : up}
          </dd>
        </div>
      </dl>
      {last && (
        <p className="mt-2 pl-[25px] text-xs leading-snug text-ink-mute">
          {t(TEXT.last)}, <span className="font-mono">{clock(last.at)}</span>: {t(last.text)}
        </p>
      )}
    </div>
  );
}

interface LiveProps {
  stage: Stage;
  /** Parts that the step before did not have. */
  fresh: readonly PartId[];
  focus: PartId;
  onFocus(id: PartId): void;
  paused: boolean;
  onPause(paused: boolean): void;
  /** On a narrow screen there is room for one picture. */
  shown: Side;
  onShow(side: Side): void;
  reducedMotion: boolean;
}

/** Both designs of a step at work, under the same customers and the same bad luck. Give it the step as its `key`. */
export function Live({ stage, fresh, focus, onFocus, paused, onPause, shown, onShow, reducedMotion }: LiveProps) {
  const t = useT();
  const [worlds] = useState((): Worlds => ({ onprem: new World(stage.plans.onprem, stage.rps), cloud: new World(stage.plans.cloud, stage.rps) }));
  const [version, repaint] = useReducer((value: number) => value + 1, 0);
  /** Of the load the step is made for. */
  const [share, setShare] = useState(100);
  /** When the crowd began to come, on the clock of the worlds. */
  const [rush, setRush] = useState<number | null>(null);
  const [notes, setNotes] = useState<Notes>({});
  const owed = useRef(0);

  const base = Math.max(10, Math.round((stage.rps * share) / 100));

  useEffect(() => {
    const load = (now: number) => base * (rush === null ? 1 : 1 + (RUSH.factor - 1) * Math.min(1, (now - rush) / RUSH.seconds));
    if (paused) {
      // Even while the clock stands still, the slider moves the load.
      for (const side of SIDES) worlds[side].setLoad(load(worlds[side].now));
      repaint();
      return;
    }
    let request = 0;
    let last: number | null = null;
    let painted = -Infinity;
    let seen = -1;
    // A hidden tab gets no frames, and afterwards the worlds go on where they were.
    const tick = (time: number) => {
      owed.current += last === null ? 0 : (Math.min(100, Math.max(0, time - last)) / 1000) * SPEED;
      last = time;
      const seconds = Math.floor(owed.current + 1e-6);
      owed.current -= seconds;
      for (const side of SIDES) {
        const world = worlds[side];
        world.setLoad(load(world.now));
        for (let second = 0; second < seconds; second += 1) {
          world.advance(1);
          world.setLoad(load(world.now));
        }
      }
      const changed = worlds.onprem.version + worlds.cloud.version;
      if (time - painted > (changed === seen ? REPAINT_IDLE : REPAINT)) {
        painted = time;
        seen = changed;
        repaint();
      }
      request = requestAnimationFrame(tick);
    };
    request = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(request);
  }, [worlds, paused, base, rush]);

  const breaking: PartId = SIDES.some((side) => worlds[side].machines.has(focus)) ? focus : 'app';
  const cause = (fault: Fault) => {
    const next: Notes = {};
    for (const side of SIDES) {
      const world = worlds[side];
      if (world.cause(fault)) continue;
      if (fault.kind === 'mains' && side === 'cloud') next.cloud = TEXT.ownPower;
      if (fault.kind === 'machine' && !world.machines.has(fault.part)) {
        const text = side === 'cloud' && (specOf('cloud', fault.part) === null || stage.plans.cloud.parts[fault.part]) ? TEXT.managed : TEXT.noMachine;
        const { name } = PARTS[fault.part];
        next[side] = { en: t(text.en, { part: name.en }), vi: t(text.vi, { part: name.vi }) };
      }
    }
    setNotes(next);
    repaint();
  };
  const repair = () => {
    for (const side of SIDES) if (worlds[side].damaged) worlds[side].repair();
    setNotes({});
    repaint();
  };
  const damaged = SIDES.some((side) => worlds[side].damaged);

  return (
    <div className="min-w-0 rounded-2xl border border-line bg-night-900/70">
      <div className="flex flex-col gap-3 border-b border-line p-3">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <IconButton size="sm" icon={paused ? 'play' : 'pause'} label={t(paused ? TEXT.play : TEXT.pause)} active={paused} onClick={() => onPause(!paused)} />
          <label className="flex min-w-0 flex-1 basis-64 flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-ink-dim">
            <span>{t(TEXT.shared)}</span>
            <input
              type="range"
              min={0}
              max={200}
              step={1}
              value={share}
              onChange={(event) => setShare(Number(event.target.value))}
              aria-label={t(TEXT.slider)}
              aria-valuetext={t(TEXT.load, { n: t(count(base)) })}
              className="h-6 min-w-32 flex-1 accent-mint"
            />
            <span className="w-40 font-display font-semibold text-ink tabular-nums" data-load>
              {t(TEXT.loadShort, { n: t(count(worlds.onprem.rps)) })}
            </span>
          </label>
          <span className="text-xs text-ink-mute">
            {t(TEXT.clock, { time: clock(worlds.onprem.now) })}
          </span>
        </div>
        <div role="group" aria-label={t(TEXT.events)} className="flex flex-wrap items-center gap-2">
          <Button size="sm" onClick={() => cause({ kind: 'machine', part: breaking })}>
            {t(TEXT.breakOne, { part: t(PARTS[breaking].short) })}
          </Button>
          <Button size="sm" disabled={worlds.onprem.lostZone !== null && worlds.cloud.lostZone !== null} onClick={() => cause({ kind: 'zone' })}>
            {t(TEXT.zone)}
          </Button>
          <Button size="sm" aria-pressed={rush !== null} className={cx('h-auto min-h-8 py-1', rush !== null && 'border-mint/70 text-mint')} onClick={() => setRush(rush === null ? worlds.onprem.now : null)}>
            {t(rush === null ? TEXT.rush : TEXT.rushOver)}
          </Button>
          <Button size="sm" disabled={!worlds.onprem.mains} onClick={() => cause({ kind: 'mains' })}>
            {t(TEXT.mains)}
          </Button>
          <Button size="sm" variant={damaged ? 'primary' : 'secondary'} icon="restart" disabled={!damaged} onClick={repair}>
            {t(LABELS.repair)}
          </Button>
        </div>
        <div className="min-[1100px]:hidden">
          <Segmented size="sm" label={t(TEXT.picture)} value={shown} onChange={onShow} options={SIDES.map((side) => ({ value: side, label: t(SIDE_NAME[side]) }))} />
        </div>
      </div>
      <div className="grid min-[1100px]:grid-cols-2">
        {SIDES.map((side, index) => (
          <section key={side} aria-label={t(SIDE_NAME[side])} className={cx('flex min-w-0 flex-col border-line min-[1100px]:order-none min-[1100px]:border-t-0', side === shown ? 'order-first' : 'border-t', index > 0 && 'min-[1100px]:border-l')}>
            <h3 className="flex items-center gap-2 px-3 pt-3 font-display text-base font-semibold text-ink">
              <SideMark side={side} />
              {t(SIDE_NAME[side])}
            </h3>
            <div className={cx('min-w-0 flex-1 p-3', side !== shown && 'hidden min-[1100px]:block')}>
              <Diagram world={worlds[side]} version={version} focus={focus} onFocus={onFocus} fresh={fresh} paused={paused} reducedMotion={reducedMotion} compact />
            </div>
            <Status side={side} world={worlds[side]} note={notes[side]} />
          </section>
        ))}
      </div>
    </div>
  );
}
