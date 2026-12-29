import { useT } from '@techverse/i18n';
import { Badge, Button, IconButton, Segmented } from '@techverse/ui';
import { LABELS } from '../labels';
import type { Plan, Zones } from '../model/plan';
import { STAGES } from '../model/stages';
import type { Day } from './studio-day';
import type { Workshop } from './studio-workshop';
import { SIDE_NAME, TEXT, useNumbers } from './text';

export type Speed = '1' | '3' | '10';
const SPEEDS = (['1', '3', '10'] as const).map((value) => ({ value, label: `${value}×` }));
const ZONES = (['1', '2', '3'] as const).map((value) => ({ value, label: value }));

function Pause({ paused, onPause }: { paused: boolean; onPause(paused: boolean): void }) {
  const t = useT();
  return <IconButton size="sm" icon={paused ? 'play' : 'pause'} label={t(paused ? TEXT.play : TEXT.pause)} active={paused} onClick={() => onPause(!paused)} />;
}

interface BenchToolsProps {
  shop: Workshop;
  paused: boolean;
  onPause(paused: boolean): void;
  speed: Speed;
  onSpeed(speed: Speed): void;
  /** The ready-made design that is laid out now, or nothing. */
  preset: string;
  act(change: () => void): void;
  onDesign(plan: Plan): void;
}

export function BenchTools({ shop, paused, onPause, speed, onSpeed, preset, act, onDesign }: BenchToolsProps) {
  const t = useT();
  const { clock, whole } = useNumbers();
  const { job, side, plan, world } = shop;
  const zones = t(side === 'cloud' ? LABELS.zones : LABELS.rooms);
  return (
    <>
      <Pause paused={paused} onPause={onPause} />
      <Segmented size="sm" label={t(TEXT.speed)} value={speed} onChange={onSpeed} options={SPEEDS} />
      <span className="min-w-10 font-mono text-xs text-ink-mute" title={t(TEXT.clock)}>
        <span className="sr-only">{t(TEXT.clock)}: </span>
        {clock(world.now)}
      </span>
      {job.sides.length > 1 && <Segmented size="sm" label={t(TEXT.side)} value={side} onChange={(next) => act(() => shop.go(next))} options={job.sides.map((value) => ({ value, label: t(SIDE_NAME[value]) }))} />}
      <span className="inline-flex items-center gap-1.5 text-xs text-ink-dim">
        <span aria-hidden="true">{zones}</span>
        <Segmented size="sm" label={zones} value={String(plan.zones) as `${Zones}`} onChange={(next) => onDesign({ ...plan, zones: Number(next) as Zones })} options={ZONES} />
      </span>
      <span className="inline-flex gap-1">
        <IconButton size="sm" icon="restart" label={t(TEXT.undo)} disabled={!shop.canUndo} onClick={() => act(() => shop.undo(performance.now()))} />
        <IconButton size="sm" icon="restart" label={t(TEXT.redo)} disabled={!shop.canRedo} onClick={() => act(() => shop.redo(performance.now()))} className="-scale-x-100" />
      </span>
      {job.presets && (
        <select
          aria-label={t(TEXT.presets)}
          value={preset}
          onChange={(event) => {
            const stage = STAGES.find(({ id }) => id === event.target.value);
            if (stage) act(() => shop.preset(stage.plans[side], stage.rps, performance.now()));
          }}
          className="h-8 w-44 max-w-full rounded-xl border border-line bg-night-800/80 px-2 text-[13px] text-ink"
        >
          <option value="">{t(TEXT.presets)}</option>
          {STAGES.map((stage) => (
            <option key={stage.id} value={stage.id}>
              {t(TEXT.presetItem, { name: t(stage.name), n: whole(stage.rps) })}
            </option>
          ))}
        </select>
      )}
    </>
  );
}

export function DayTools({ day, paused, onPause, onHurry }: { day: Day; paused: boolean; onPause(paused: boolean): void; onHurry(): void }) {
  const t = useT();
  const { clock } = useNumbers();
  const { exam, run } = day;
  return (
    <>
      {!run.over && <Pause paused={paused} onPause={onPause} />}
      <Badge tone={!run.over ? 'accent' : run.passed ? 'good' : 'bad'}>{t(TEXT.exam)}</Badge>
      <span className="font-mono text-xs text-ink-dim">{t(TEXT.examTime, { now: clock(run.world.now), total: clock(exam.seconds) })}</span>
      {!run.over && (
        <Button size="sm" icon="next" disabled={day.hurry} onClick={onHurry}>
          {t(TEXT.skip)}
        </Button>
      )}
    </>
  );
}
