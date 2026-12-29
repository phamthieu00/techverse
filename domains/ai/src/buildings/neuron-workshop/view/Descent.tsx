import { useCallback, useState, type PointerEvent } from 'react';
import type { CustomUnitProps } from '@techverse/domain-contracts';
import { useLocale, useT } from '@techverse/i18n';
import { Button } from '@techverse/ui';
import { amount, BenchRoom, Choice, LineChart, Pick, Pixels, Section, SERIES, Slider, Stat, StatRow, useFrames, useTask } from '../../../bench';
import { num } from '../../../text';
import { descentTask, onSurface, RATES, walked, type Hike } from '../descent';
import { REACH, surface, SURFACES } from '../engine/landscape';
import type { OptimizerKind } from '../engine/net';
import { OPTIMIZER_NAME, SURFACE_NAME, TEXT } from './text';

const GRID = 90;
/** Milliseconds a step takes on the screen. */
const PACE = 28;
const toScreen = (value: number) => ((value + REACH) / (2 * REACH)) * 100;
const END = { there: 'good', resting: 'warn', lost: 'bad', walking: 'plain' } as const;

export function Descent(props: CustomUnitProps) {
  const t = useT();
  const { locale } = useLocale();
  const desk = useTask(descentTask, props);
  const hike = desk.state;
  const { height } = surface[hike.id];
  /** How much of the walk has been drawn, in milliseconds. */
  const [played, setPlayed] = useState(0);
  const total = hike.walk ? hike.walk.path.length - 1 : 0;
  const at = props.reducedMotion ? total : Math.min(total, Math.floor(played / PACE));
  useFrames(hike.walk !== null && at < total, (elapsed) => setPlayed((before) => before + elapsed));

  const change = (part: Partial<Hike>) => desk.act((before) => ({ ...before, ...part, walk: null }));
  const go = () => {
    setPlayed(0);
    desk.act(walked);
  };
  const place = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    if (box.width === 0) return;
    const read = (offset: number, size: number) => Math.round(((offset / size) * 2 * REACH - REACH) * 100) / 100;
    change({ start: [read(event.clientX - box.left, box.width), -read(event.clientY - box.top, box.height)] });
  };

  const paint = useCallback(
    (context: CanvasRenderingContext2D) => {
      const value = (col: number, row: number) => height((col / GRID) * 2 * REACH - REACH, REACH - (row / GRID) * 2 * REACH);
      // Bands of equal ratio: near the bottom the differences are small, on the walls they are huge.
      const level = (h: number) => Math.log10(Math.max(0, h) + 0.02);
      const top = level(Math.max(value(0, 0), value(GRID, GRID), value(0, GRID), value(GRID, 0)));
      const base = level(0);
      const image = context.createImageData(GRID, GRID);
      for (let row = 0; row < GRID; row++) {
        for (let col = 0; col < GRID; col++) {
          const share = (level(value(col + 0.5, row + 0.5)) - base) / (top - base);
          image.data.set([...amount(Math.floor(share * 14) / 14).map(Math.round), 255], (row * GRID + col) * 4);
        }
      }
      context.putImageData(image, 0, 0);
    },
    [height],
  );

  const path = hike.walk?.path ?? [];
  const seen = path.slice(0, at + 1);
  const [x, y] = seen.at(-1) ?? hike.start;
  const best = surface[hike.id].best;
  const done = hike.walk !== null && at >= total;
  const ends = hike.id === 'saddle' ? [best, [best[0], -best[1]] as const] : [best];
  const shown = (value: number, digits: number) => num(value, digits)[locale];

  return (
    <BenchRoom
      desk={desk}
      tools={
        <Button size="sm" variant="primary" icon="play" onClick={go}>
          {t(TEXT.go)}
        </Button>
      }
    >
      <div className="grid gap-5 md:grid-cols-[210px_minmax(0,1fr)]">
        <div className="grid content-start gap-3.5 max-md:order-2">
          <Pick label={t(TEXT.surface)} value={hike.id} options={SURFACES.map((id) => ({ value: id, label: t(SURFACE_NAME[id]) }))} onChange={(id) => desk.act((before) => onSurface(id, before.kind, before.rate))} />
          <Choice label={t(TEXT.optimizer)} value={hike.kind} options={(Object.keys(OPTIMIZER_NAME) as OptimizerKind[]).map((id) => ({ value: id, label: OPTIMIZER_NAME[id] }))} onChange={(kind) => change({ kind })} />
          <Slider label={t(TEXT.rate)} value={RATES.findIndex((rate) => rate === hike.rate)} min={0} max={RATES.length - 1} step={1} format={(index) => shown(RATES[index], RATES[index] < 0.1 ? 3 : 2)} onChange={(index) => change({ rate: RATES[index] })} />
          <Slider label={t(TEXT.startX)} value={hike.start[0]} min={-REACH} max={REACH} step={0.05} format={(value) => shown(value, 2)} onChange={(value) => change({ start: [value, hike.start[1]] })} />
          <Slider label={t(TEXT.startY)} value={hike.start[1]} min={-REACH} max={REACH} step={0.001} format={(value) => shown(value, 3)} onChange={(value) => change({ start: [hike.start[0], value] })} />
          <p className="text-[11px] leading-snug text-ink-mute">{t(TEXT.tap)}</p>
        </div>
        <div className="grid min-w-0 content-start gap-4">
          <StatRow>
            <Stat label={t(TEXT.steps)} value={hike.walk ? String(at) : '–'} />
            <Stat label={t(TEXT.finalLoss)} value={hike.walk ? (height(x, y) > 1e4 ? '> 10⁴' : shown(height(x, y), 3)) : '–'} />
            <Stat label={t(TEXT.ended)} value={done && hike.walk ? t(TEXT[hike.walk.end], { n: total }) : '–'} tone={done && hike.walk ? END[hike.walk.end] : 'plain'} />
          </StatRow>
          <div className="grid gap-4 lg:grid-cols-2">
            <div className="relative mx-auto aspect-square w-full max-w-[460px] cursor-crosshair overflow-hidden rounded-xl border border-line" onPointerDown={place}>
              <Pixels label={t(TEXT.land)} width={GRID} height={GRID} paint={paint} crisp={false} className="absolute inset-0 h-full w-full" />
              <svg viewBox="0 0 100 100" className="absolute inset-0 h-full w-full" aria-hidden="true">
                {ends.map(([bx, by]) => (
                  <path key={by} d={`M${toScreen(bx) - 1.8} ${toScreen(-by) - 1.8}l3.6 3.6m0 -3.6l-3.6 3.6`} stroke="#ffd166" strokeWidth={0.9} />
                ))}
                <polyline points={seen.map(([px, py]) => `${toScreen(px).toFixed(2)},${toScreen(-py).toFixed(2)}`).join(' ')} fill="none" stroke="#eef0ff" strokeWidth={0.55} />
                {seen.length < 90 && seen.map(([px, py], index) => <circle key={index} cx={toScreen(px)} cy={toScreen(-py)} r={0.6} fill="#eef0ff" />)}
                <circle cx={toScreen(hike.start[0])} cy={toScreen(-hike.start[1])} r={2} fill="none" stroke="#eef0ff" strokeWidth={0.8} />
                {hike.walk && <circle cx={toScreen(x)} cy={toScreen(-y)} r={1.7} fill="#eef0ff" stroke="#0b1030" strokeWidth={0.6} />}
              </svg>
            </div>
            <Section title={t(TEXT.height)}>
              <LineChart
                label={t(TEXT.height)}
                xLabel={t(TEXT.step)}
                yLabel="log₁₀"
                height={230}
                x={[0, Math.max(20, total)]}
                formatY={(value) => shown(value, 1)}
                lines={[{ id: 'loss', name: 'log₁₀', color: SERIES[0], points: seen.map(([px, py], index) => [index, Math.log10(Math.max(1e-4, height(px, py) - height(best[0], best[1])))]) }]}
              />
            </Section>
          </div>
        </div>
      </div>
    </BenchRoom>
  );
}
