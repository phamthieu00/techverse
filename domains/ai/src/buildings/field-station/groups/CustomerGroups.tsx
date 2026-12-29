import { useMemo, useRef, useState } from 'react';
import type { CustomUnitProps } from '@techverse/domain-contracts';
import { useT } from '@techverse/i18n';
import { Button } from '@techverse/ui';
import { Bars, BenchRoom, Choice, LineChart, Section, SERIES, Slider, Stat, StatRow, useFrames, useTask } from '../../../bench';
import { useNumbers } from '../numbers';
import { GroupMark, NAMES, Plane } from './Plane';
import { SHOPPERS } from './shoppers';
import { bestOfTen, everyK, FEWEST, groupKeep, groupTask, halfRound, MOST, moveCentre, playedOut, randomStart, reportOf, setScaled } from './task';
import { TEXT } from './text';

/** Milliseconds between two half rounds while the algorithm runs by itself. */
const PACE = 550;
const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;

/** Lab: k-means with centres that can be dragged, and the measures that are supposed to tell a good grouping. */
export function CustomerGroups(props: CustomUnitProps) {
  const t = useT();
  const { n, percent } = useNumbers();
  const desk = useTask(groupTask, props, groupKeep);
  const { state, act } = desk;
  const { scaled, centres, groups, settled } = state;
  const k = centres.length;
  const [wanted, setWanted] = useState(false);
  const running = wanted && !settled;
  const waited = useRef(0);

  useFrames(running, (elapsed) => {
    waited.current += elapsed;
    if (waited.current < PACE) return;
    waited.current = 0;
    act(halfRound);
  });
  const run = () => {
    if (props.reducedMotion) act(playedOut);
    else setWanted(!running);
  };
  const change = (next: Parameters<typeof act>[0]) => {
    setWanted(false);
    act(next);
  };

  const report = useMemo(() => reportOf({ scaled, centres, groups }), [scaled, centres, groups]);
  const judged = everyK(scaled);
  const share = (inertia: number) => inertia / judged[0].inertia;
  const compact = (value: number) => (value >= 1e6 ? t(TEXT.millions, { n: n(value / 1e6, 1) }) : n(value, 1));

  return (
    <BenchRoom
      desk={desk}
      tools={
        <>
          <Button size="sm" variant="primary" icon={running ? 'pause' : 'play'} disabled={settled} onClick={run}>
            {t(running ? TEXT.pause : TEXT.run)}
          </Button>
          <Button size="sm" icon="next" disabled={settled || running} onClick={() => act(halfRound)}>
            {t(TEXT.half)}
          </Button>
          <Button size="sm" icon="sync" onClick={() => change((before) => randomStart(before))}>
            {t(TEXT.random)}
          </Button>
          <Button size="sm" icon="target" onClick={() => change((before) => bestOfTen(before))}>
            {t(TEXT.ten)}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-6">
        <div className="grid gap-4 sm:grid-cols-2">
          <Slider label={t(TEXT.k)} value={k} min={FEWEST} max={MOST} step={1} onChange={(next) => change((before) => randomStart(before, next))} />
          <Choice
            label={t(TEXT.sees)}
            value={scaled ? 'scaled' : 'plain'}
            options={[
              { value: 'plain', label: t(TEXT.plain) },
              { value: 'scaled', label: t(TEXT.scaled) },
            ]}
            onChange={(next) => change((before) => setScaled(before, next === 'scaled'))}
            note={t(scaled ? TEXT.scaledNote : TEXT.plainNote)}
          />
        </div>

        <Section title={t(TEXT.plane)}>
          <Plane state={state} reducedMotion={props.reducedMotion} onMove={(index, to) => change((before) => moveCentre(before, index, to))} />
          <p className="mt-1 text-[11px] text-ink-mute">{t(TEXT.planeNote)}</p>
          <p className="mt-1 text-xs text-ink-dim" aria-live="polite">
            {settled ? t(TEXT.settled, { n: state.rounds }) : t(state.next === 'move' ? TEXT.nextMove : TEXT.nextChoose)}
          </p>
        </Section>

        <StatRow>
          <Stat label={t(TEXT.inertia)} value={compact(report.inertia)} note={t(TEXT.inertiaNote, { times: n(report.inertia / judged[k - 1].inertia, 2) })} />
          <Stat label={t(TEXT.silhouette)} value={n(report.silhouette, 2)} note={t(TEXT.silhouetteNote)} />
        </StatRow>

        <div className="grid gap-6 lg:grid-cols-2">
          <Section title={t(TEXT.explains)}>
            <Bars
              label={t(TEXT.explains)}
              max={1}
              bars={[
                { id: 'visits', name: t(TEXT.visits), value: report.visits, text: percent(report.visits) },
                { id: 'spend', name: t(TEXT.spend), value: report.spend, text: percent(report.spend) },
              ]}
            />
          </Section>
          <Section title={t(TEXT.who)}>
            <ul className="flex flex-col gap-1.5 text-xs text-ink-dim">
              {centres.map((_, group) => {
                const own = SHOPPERS.filter((__, i) => groups[i] === group);
                return (
                  <li key={group} className="flex items-start gap-2">
                    <GroupMark group={group} />
                    <span className="min-w-0">
                      <strong className="mr-1 font-semibold text-ink">{NAMES[group]}</strong>
                      {own.length === 0 ? t(TEXT.empty) : t(TEXT.group, { n: own.length, visits: n(mean(own.map((shopper) => shopper.visits)), 1), spend: n(mean(own.map((shopper) => shopper.spend))) })}
                    </span>
                  </li>
                );
              })}
            </ul>
          </Section>
        </div>

        <Section title={t(TEXT.choosing)}>
          <div className="grid gap-4 sm:grid-cols-2">
            <LineChart
              label={t(TEXT.elbowLabel, { list: judged.map((entry) => percent(share(entry.inertia))).join('; ') })}
              lines={[{ id: 'inertia', name: t(TEXT.elbow), color: SERIES[0], points: judged.map((entry) => [entry.k, share(entry.inertia)] as const) }]}
              x={[1, 8]}
              y={[0, 1]}
              xLabel="k"
              yLabel={t(TEXT.elbow)}
              formatX={(value) => (Number.isInteger(value) ? String(value) : '')}
              formatY={(value) => percent(value)}
              marker={{ value: k, label: t(TEXT.chosen, { k }) }}
            />
            <LineChart
              label={t(TEXT.silhouetteLabel, { list: judged.slice(1).map((entry) => n(entry.silhouette, 2)).join('; ') })}
              lines={[{ id: 'silhouette', name: t(TEXT.silhouette), color: SERIES[1], points: judged.slice(1).map((entry) => [entry.k, entry.silhouette] as const) }]}
              x={[1, 8]}
              y={[0, 1]}
              xLabel="k"
              yLabel={t(TEXT.silhouette)}
              formatX={(value) => (Number.isInteger(value) ? String(value) : '')}
              formatY={(value) => n(value, 2)}
              marker={{ value: k, label: t(TEXT.chosen, { k }) }}
            />
          </div>
          <p className="mt-1 text-[11px] text-ink-mute">{t(TEXT.choosingNote)}</p>
        </Section>
      </div>
    </BenchRoom>
  );
}
