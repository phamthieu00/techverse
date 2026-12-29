import { useCallback, useMemo, useState } from 'react';
import { useT } from '@techverse/i18n';
import { Pixels, SERIES, useFrames } from '../../../bench';
import { useNumbers } from '../numbers';
import { DAYS, PUMPS } from './pipeline';
import { TEXT } from './text';

const CELL = { across: 6, up: 4 };
const MS_PER_DAY = 45;
/** Each kind has its own shape as well as its own colour: a full block, a thin line, a dot. `box` is x, y, width and height in a cell. */
const KINDS = [
  { digit: '1', name: TEXT.caughtDays, colour: SERIES[0], box: [0, 0, 6, 4] },
  { digit: '2', name: TEXT.missedDays, colour: SERIES[1], box: [0, 1, 6, 1] },
  { digit: '3', name: TEXT.falseDays, colour: SERIES[2], box: [2, 1, 2, 2] },
] as const;

/** Sixty days at the new plant, played once whenever something is installed there. */
export function PlantField({ days, animated }: { days: string; animated: boolean }) {
  const t = useT();
  const { n } = useNumbers();
  const [clock, setClock] = useState({ days, at: DAYS });
  if (clock.days !== days) setClock({ days, at: animated ? 0 : DAYS });
  const playing = clock.at < DAYS;
  useFrames(playing, (elapsed) => setClock((now) => ({ ...now, at: Math.min(DAYS, now.at + elapsed / MS_PER_DAY) })));
  const day = Math.floor(clock.at);

  const counts = useMemo(() => KINDS.map(({ digit }) => [...days].filter((entry, i) => entry === digit && i % DAYS < day).length), [days, day]);
  const paint = useCallback(
    (context: CanvasRenderingContext2D) => {
      context.fillStyle = '#0d1236';
      context.fillRect(0, 0, DAYS * CELL.across, PUMPS * CELL.up);
      for (const { digit, colour, box } of KINDS) {
        context.fillStyle = colour;
        for (let i = 0; i < days.length; i++) {
          if (days[i] === digit && i % DAYS < day) context.fillRect((i % DAYS) * CELL.across + box[0], Math.floor(i / DAYS) * CELL.up + box[1], box[2], box[3]);
        }
      }
      if (day < DAYS) {
        context.fillStyle = '#eef1ff';
        context.fillRect(day * CELL.across, 0, 1, PUMPS * CELL.up);
      }
    },
    [days, day],
  );

  return (
    <figure className="mt-3">
      <Pixels label={t(TEXT.fieldLabel, { day, caught: n(counts[0]), missed: n(counts[1]), alarms: n(counts[2]) })} width={DAYS * CELL.across} height={PUMPS * CELL.up} paint={paint} className="h-52 w-full rounded-lg border border-line" />
      <figcaption className="mt-1.5 flex flex-col gap-1 text-[11px] text-ink-dim">
        <span className="flex flex-wrap gap-x-4 gap-y-1">
          {KINDS.map(({ digit, name, colour, box }, i) => (
            <span key={digit} className="inline-flex items-center gap-1.5">
              <svg viewBox={`0 0 ${CELL.across} ${CELL.up}`} className="h-3 w-4" aria-hidden="true">
                <rect x={box[0]} y={box[1]} width={box[2]} height={box[3]} fill={colour} />
              </svg>
              {t(name)} <span className="font-mono text-ink">{n(counts[i])}</span>
            </span>
          ))}
          <span className="ml-auto font-mono text-ink-mute">{t(TEXT.fieldDay, { day, all: DAYS })}</span>
        </span>
        <span className="text-ink-mute">{t(TEXT.fieldText)}</span>
      </figcaption>
    </figure>
  );
}
