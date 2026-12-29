import { useT } from '@techverse/i18n';
import { Button, cx, RichText } from '@techverse/ui';
import { GOOD, MOST_RPS } from '../engine/flow';
import { LABELS } from '../labels';
import { PARTS } from '../model/parts';
import { NumberField } from './studio-controls';
import { LEAST_RPS, type Found } from './studio-workshop';
import { TEXT, useNumbers } from './text';

const STEPS = 1000;
const MOST_BOTS = 100_000;
const RANGE = Math.log(MOST_RPS / LEAST_RPS);

/** Where a load stands on the slider. Every step is the same factor, because a shop grows by factors. */
export const placeOf = (rps: number): number => Math.round((Math.log(Math.max(LEAST_RPS, rps) / LEAST_RPS) / RANGE) * STEPS);

/** The load at a place of the slider, in three digits. A step of the slider always changes it. */
export function loadAt(place: number, before: number): number {
  const exact = LEAST_RPS * Math.exp((place / STEPS) * RANGE);
  const step = 10 ** Math.max(0, Math.floor(Math.log10(exact)) - 2);
  const rounded = Math.round(exact / step) * step;
  const now = placeOf(before);
  const moved = place > now ? Math.max(before + 1, rounded) : place < now ? Math.min(before - 1, rounded) : before;
  return Math.min(MOST_RPS, Math.max(LEAST_RPS, moved));
}

interface LoadBarProps {
  rps: number;
  /** What the design carries, as a mark on the slider. */
  limit: number;
  bots: number;
  /** How many bots would come. */
  swarm: number;
  /** Seconds that are left of a surge, and the load after it. */
  surge: { left: number; back: number } | null;
  climbing: boolean;
  found: Found | null;
  onLoad(rps: number): void;
  onSurge(): void;
  onClimb(): void;
  /** Ends a surge or a search, and goes back to the load before it. */
  onCalm(): void;
  onBots(rps: number): void;
}

export function LoadBar({ rps, limit, bots, swarm, surge, climbing, found, onLoad, onSurge, onClimb, onCalm, onBots }: LoadBarProps) {
  const t = useT();
  const { whole, clock } = useNumbers();
  const mark = (placeOf(limit) / STEPS) * 100;
  return (
    <div className="border-t border-line px-3 py-2.5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className="font-display text-[13px] font-semibold text-ink">{t(LABELS.load)}</span>
        <span className="inline-flex items-center gap-1 text-[13px] text-ink-dim">
          <NumberField
            value={rps}
            min={LEAST_RPS}
            max={MOST_RPS}
            label={t(TEXT.loadName)}
            format={whole}
            onCommit={(next) => next !== rps && onLoad(next)}
            onStep={(direction) => onLoad(loadAt(placeOf(rps) + direction, rps))}
            className="w-24"
          />
          /s
        </span>
        <span className="relative min-w-40 flex-1 basis-52 pt-4">
          <span className="pointer-events-none absolute inset-x-2 top-0 h-full" aria-hidden="true">
            <span className="absolute top-0 -translate-x-1/2 text-[10px] leading-none text-ink-mute" style={{ left: `clamp(16px, ${mark}%, calc(100% - 16px))` }}>
              {t(TEXT.limitMark)}
            </span>
            <span className="absolute bottom-0 top-3 w-px bg-warn/80" style={{ left: `${mark}%` }} />
          </span>
          <input
            type="range"
            min={0}
            max={STEPS}
            value={placeOf(rps)}
            aria-label={t(LABELS.load)}
            aria-valuetext={t(TEXT.loadValue, { n: whole(rps) })}
            onChange={(event) => onLoad(loadAt(Number(event.target.value), rps))}
            className={cx('relative block h-5 w-full cursor-pointer', rps > limit ? 'accent-[var(--color-bad)]' : 'accent-[var(--color-fiber)]')}
          />
        </span>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Button size="sm" disabled={rps >= MOST_RPS} onClick={() => onLoad(rps * 2)}>
          {t(LABELS.double)}
        </Button>
        <Button size="sm" disabled={surge !== null || rps >= MOST_RPS} onClick={onSurge}>
          {t(LABELS.surge)}
        </Button>
        {climbing ? (
          <Button size="sm" variant="danger" onClick={onCalm}>
            {t(TEXT.climbStop)}
          </Button>
        ) : (
          <Button size="sm" icon="target" onClick={onClimb}>
            {t(LABELS.findLimit)}
          </Button>
        )}
        <span className="inline-flex items-center gap-1.5 text-[13px] text-ink-dim">
          <button
            type="button"
            role="switch"
            aria-checked={bots > 0}
            onClick={() => onBots(bots > 0 ? 0 : swarm)}
            className={cx('inline-flex h-8 items-center gap-2 rounded-xl border px-3 font-display text-[13px] font-semibold transition-colors', bots > 0 ? 'border-warn/60 bg-warn/10 text-warn' : 'border-line bg-night-800/80 text-ink hover:border-fiber/60')}
          >
            <span className={cx('h-2 w-2 rounded-full border', bots > 0 ? 'border-warn bg-warn' : 'border-ink-mute')} aria-hidden="true" />
            {t(LABELS.bots)}
          </button>
          {bots > 0 && (
            <>
              <NumberField value={bots} min={LEAST_RPS} max={MOST_BOTS} label={t(TEXT.botsName)} format={whole} onCommit={onBots} onStep={(direction) => onBots(loadAt(placeOf(bots) + direction, bots))} className="w-20" />
              /s
            </>
          )}
        </span>
        {climbing && <span className="text-[13px] text-ink-dim">{t(TEXT.climbing)}</span>}
        {surge && (
          <span className="flex flex-wrap items-center gap-2 text-[13px] text-warn">
            {t(TEXT.surgeLeft, { time: clock(surge.left), n: whole(surge.back) })}
            <Button size="sm" variant="ghost" onClick={onCalm}>
              {t(TEXT.surgeStop)}
            </Button>
          </span>
        )}
      </div>
      <div role="status" className="empty:hidden">
        {found && <Result found={found} onBack={() => onLoad(found.back)} />}
      </div>
    </div>
  );
}

/** What the search for the limit has shown. */
function Result({ found, onBack }: { found: Found; onBack(): void }) {
  const t = useT();
  const { whole, percent, use, wait } = useNumbers();
  const { good, bad, back } = found;
  if (!bad) return <p className="mt-2 text-[13px] text-good">{t(TEXT.foundNone, { n: whole(good) })}</p>;
  const symptom = bad.errors > GOOD.errors ? t(TEXT.foundErrors, { n: percent(bad.errors) }) : bad.p95 > GOOD.p95 ? t(TEXT.foundSlow, { time: wait(bad.p95) }) : t(TEXT.foundQueue);
  return (
    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-xl border border-warn/50 bg-warn/5 px-3 py-2 text-[13px] leading-relaxed text-ink">
      <p className="min-w-0 flex-1 basis-64">
        {t(TEXT.found, { good: whole(good), n: whole(bad.rps) })} {bad.part && <RichText text={t(TEXT.foundPart, { part: `**${t(PARTS[bad.part].name)}**`, use: use(bad.use) })} />} {symptom}
      </p>
      <Button size="sm" onClick={onBack}>
        {t(TEXT.back, { n: whole(back) })}
      </Button>
    </div>
  );
}
