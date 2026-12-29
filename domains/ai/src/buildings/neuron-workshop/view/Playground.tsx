import { useState } from 'react';
import type { CustomUnitProps } from '@techverse/domain-contracts';
import { useLocale, useT } from '@techverse/i18n';
import { Button, IconButton } from '@techverse/ui';
import { BenchRoom, Check, Choice, LineChart, Pick, Section, SERIES, Slider, Stat, StatRow, useFrames, useTask } from '../../../bench';
import { num } from '../../../text';
import { FEATURES, SHAPES } from '../engine/data';
import type { OptimizerKind } from '../engine/net';
import { begin, MAX_LAYERS, MAX_WIDTH, playgroundTask, type Setup } from '../playground';
import { BorderMap, NetworkPicture } from './pictures';
import { ACTIVATION_NAME, FEATURE_NAME, OPTIMIZER_NAME, SHAPE_NAME, TEXT } from './text';

const RATES = [0.001, 0.003, 0.01, 0.03, 0.1, 0.3, 1, 3];
const DECAYS = [0, 0.001, 0.003, 0.01, 0.03];
const NOISES = [0, 0.05, 0.1, 0.2];
const CHART_POINTS = 240;

/** Training steps per animation frame. */
const SPEEDS = { slow: 1, normal: 6, fast: 30 } as const;
type Speed = keyof typeof SPEEDS;

export function Playground(props: CustomUnitProps) {
  const t = useT();
  const { locale } = useLocale();
  const desk = useTask(playgroundTask, props);
  const [running, setRunning] = useState(false);
  const [speed, setSpeed] = useState<Speed>('normal');
  const { setup, points, session, version } = desk.state;
  const broken = session.broken;

  const learn = (steps: number) => {
    // The session learns in place, so it runs here, and `act` only makes the bench look again.
    session.run(steps);
    desk.act((bench) => (bench.session === session ? { ...bench, version: bench.version + 1 } : bench));
  };
  useFrames(running && !broken, () => learn(SPEEDS[speed]));

  const change = (part: Partial<Setup>) => desk.act((bench) => begin({ ...bench.setup, ...part }));
  const resize = (layer: number, size: number) => change({ hidden: setup.hidden.map((old, index) => (index === layer ? size : old)) });
  const shown = (value: number, digits = 3) => (Number.isFinite(value) ? num(value, digits)[locale] : '∞');

  const train = session.score(session.train);
  const test = session.score(session.test);
  const every = Math.ceil(session.history.length / CHART_POINTS);
  const history = session.history.filter((_, index) => index % every === 0 || index === session.history.length - 1);

  return (
    <BenchRoom
      desk={desk}
      tools={
        <>
          {props.reducedMotion ? (
            <Button size="sm" variant="primary" icon="play" disabled={broken} onClick={() => learn(500)}>
              {t(TEXT.chunk)}
            </Button>
          ) : (
            <Button size="sm" variant="primary" icon={running ? 'pause' : 'play'} disabled={broken} onClick={() => setRunning(!running)}>
              {t(running ? TEXT.pause : TEXT.train)}
            </Button>
          )}
          <Button size="sm" icon="restart" onClick={() => change({ draw: setup.draw + 1 })}>
            {t(TEXT.reset)}
          </Button>
          {!props.reducedMotion && (
            <div className="flex items-center gap-1" role="group" aria-label={t(TEXT.speed)}>
              {(Object.keys(SPEEDS) as Speed[]).map((id) => (
                <Button key={id} size="sm" variant={id === speed ? 'secondary' : 'ghost'} aria-pressed={id === speed} onClick={() => setSpeed(id)}>
                  {SPEEDS[id]}×
                </Button>
              ))}
            </div>
          )}
        </>
      }
    >
      <div className="grid gap-5 md:grid-cols-[210px_minmax(0,1fr)]">
        <div className="grid content-start gap-3.5 max-md:order-2 max-md:sm:grid-cols-2">
          <Pick label={t(TEXT.data)} value={setup.shape} options={SHAPES.map((id) => ({ value: id, label: t(SHAPE_NAME[id]) }))} onChange={(shape) => change({ shape })} />
          <Choice label={t(TEXT.points)} value={String(setup.points) as '40' | '200'} options={[{ value: '40', label: t(TEXT.few) }, { value: '200', label: t(TEXT.many) }]} onChange={(value) => change({ points: value === '40' ? 40 : 200 })} />
          <Slider label={t(TEXT.noise)} value={NOISES.indexOf(setup.noise)} min={0} max={NOISES.length - 1} step={1} format={(index) => shown(NOISES[index], 2)} onChange={(index) => change({ noise: NOISES[index] })} />
          <fieldset className="min-w-0">
            <legend className="mb-1 text-xs text-ink-dim">{t(TEXT.inputs)}</legend>
            <div className="flex flex-wrap gap-x-3 gap-y-1.5">
              {FEATURES.map((id) => {
                const on = setup.features.includes(id);
                return <Check key={id} label={FEATURE_NAME[id]} checked={on} disabled={on && setup.features.length === 1} onChange={(checked) => change({ features: FEATURES.filter((other) => (other === id ? checked : setup.features.includes(other))) })} />;
              })}
            </div>
          </fieldset>
          <div className="min-w-0">
            <div className="mb-1 flex items-center justify-between text-xs text-ink-dim">
              <span>
                {t(TEXT.layers)}: <span className="font-mono text-ink">{setup.hidden.length}</span>
              </span>
              <span className="flex gap-1">
                <IconButton size="sm" icon="minus" label={t(TEXT.removeLayer)} disabled={setup.hidden.length === 0} onClick={() => change({ hidden: setup.hidden.slice(0, -1) })} />
                <IconButton size="sm" icon="plus" label={t(TEXT.addLayer)} disabled={setup.hidden.length === MAX_LAYERS} onClick={() => change({ hidden: [...setup.hidden, setup.hidden.at(-1) ?? 4] })} />
              </span>
            </div>
            {setup.hidden.map((size, layer) => (
              <Slider key={layer} label={t(TEXT.width, { n: layer + 1 })} value={size} min={1} max={MAX_WIDTH} step={1} onChange={(value) => resize(layer, value)} />
            ))}
          </div>
          <Choice label={t(TEXT.activation)} value={setup.activation} options={(['tanh', 'relu', 'sigmoid'] as const).map((id) => ({ value: id, label: ACTIVATION_NAME[id] }))} onChange={(activation) => change({ activation })} />
          <Pick label={t(TEXT.optimizer)} value={setup.optimizer} options={(Object.keys(OPTIMIZER_NAME) as OptimizerKind[]).map((id) => ({ value: id, label: OPTIMIZER_NAME[id] }))} onChange={(optimizer) => change({ optimizer })} />
          <Slider label={t(TEXT.rate)} value={RATES.indexOf(setup.rate)} min={0} max={RATES.length - 1} step={1} format={(index) => num(RATES[index], RATES[index] < 0.01 ? 3 : RATES[index] < 0.1 ? 2 : 1)[locale]} onChange={(index) => change({ rate: RATES[index] })} />
          <Slider label={t(TEXT.decay)} value={DECAYS.indexOf(setup.decay)} min={0} max={DECAYS.length - 1} step={1} format={(index) => (index === 0 ? '0' : num(DECAYS[index], DECAYS[index] < 0.01 ? 3 : 2)[locale])} onChange={(index) => change({ decay: DECAYS[index] })} />
        </div>

        <div className="grid min-w-0 content-start gap-4">
          <StatRow>
            <Stat label={t(TEXT.step)} value={num(session.step)[locale]} />
            <Stat label={t(TEXT.weights)} value={num(session.net.parameters)[locale]} />
            <Stat label={t(TEXT.trainLoss)} value={shown(train.loss)} />
            <Stat label={t(TEXT.testLoss)} value={shown(test.loss)} />
            <Stat label={t(TEXT.testRight)} value={`${shown(test.accuracy * 100, 1)}%`} />
          </StatRow>
          {broken && (
            <p role="alert" className="rounded-xl border border-bad/40 bg-bad/10 px-3 py-2 text-[13px] text-ink">
              {t(TEXT.broken)}
            </p>
          )}
          <div className="grid gap-4 lg:grid-cols-2">
            <Section title={t(TEXT.mapTitle)}>
              <BorderMap session={session} features={setup.features} points={points} version={version} />
              <p className="mt-1.5 text-[11px] leading-snug text-ink-mute">
                ■ {t(TEXT.classA)} · ● {t(TEXT.classB)}. {t(TEXT.hollow)}
              </p>
            </Section>
            <div className="grid min-w-0 content-start gap-4">
              <Section title={t(TEXT.curveTitle)}>
                <LineChart
                  label={t(TEXT.curve, { train: shown(train.loss), test: shown(test.loss), step: session.step })}
                  xLabel={t(TEXT.step)}
                  yLabel={t(TEXT.loss)}
                  height={190}
                  x={[0, Math.max(100, session.step)]}
                  y={[0, history.reduce((most, moment) => Math.max(most, Math.min(4, moment.test), Math.min(4, moment.train)), 0.8)]}
                  formatY={(value) => shown(value, 2)}
                  lines={[
                    { id: 'train', name: t(TEXT.trainLoss), color: SERIES[0], points: history.map((moment) => [moment.step, moment.train]) },
                    { id: 'test', name: t(TEXT.testLoss), color: SERIES[1], points: history.map((moment) => [moment.step, moment.test]) },
                  ]}
                />
              </Section>
              <Section title={t(TEXT.pictureTitle)}>
                <NetworkPicture session={session} features={setup.features} version={version} />
              </Section>
            </div>
          </div>
        </div>
      </div>
    </BenchRoom>
  );
}
