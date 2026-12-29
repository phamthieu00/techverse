import { useRef, useState } from 'react';
import type { CustomUnitProps } from '@techverse/domain-contracts';
import { L, useT } from '@techverse/i18n';
import { Button } from '@techverse/ui';
import { BenchRoom, Stat, StatRow, useFrames, useTask } from '../../../bench';
import { num } from '../../../text';
import { dollars, percent } from '../figures';
import { Calendar, DecisionDesk, Log, Models, MonitorPanel, Report, WeekStrip } from './Decisions';
import { ColumnView, WeekChart } from './Evidence';
import { type SignalId } from './signals';
import { driftTask, keepWatch } from './task';
import { balance, begin, decide, liveModel, nextWeek, settledRow, yardstick, brokenIn, type Decision, type Watch } from './watch';
import { WEEKS } from './world';

const TEXT = {
  run: L('Run until something rings', 'Chạy tới khi có chuông'),
  stop: L('Stop', 'Dừng'),
  one: L('One week', 'Một tuần'),
  again: L('Back to week 1', 'Về tuần 1'),
  week: L('Week', 'Tuần'),
  of: L('of {n}', 'trên {n}'),
  paid: L('Paid so far', 'Đã trả'),
  work: L('of which work {n}', 'trong đó công sức {n}'),
  caught: L('Frauds caught', 'Gian lận bắt được'),
  caughtNote: L('week {week}; {n} in training', 'tuần {week}; {n} khi huấn luyện'),
  caughtNone: L('no week is fully reported yet', 'chưa tuần nào được báo đủ'),
  reviews: L('Orders reviewed', 'Đơn được xem lại'),
  reviewsNote: L('last week, at $5', 'tuần vừa rồi, $5 mỗi đơn'),
};

/** Milliseconds per week while the weeks run by themselves. */
const PACE = 450;

/** The column to look at: the one the learner chose this week, or else the one that rings. */
function columnToShow(watch: Watch, chosen: { signal: SignalId; week: number }): SignalId {
  if (chosen.week === watch.week) return chosen.signal;
  const ringing = watch.alarm?.rings.map((ring) => ring.id).find((id): id is SignalId => id !== 'outcome');
  return ringing ?? chosen.signal;
}

export function DriftWatch(props: CustomUnitProps) {
  const t = useT();
  const desk = useTask(driftTask, props, keepWatch);
  const { state: watch, act } = desk;
  const [running, setRunning] = useState(false);
  const [chosen, setChosen] = useState<{ signal: SignalId; week: number }>({ signal: 'amount', week: 0 });
  const waited = useRef(0);

  const over = watch.week >= WEEKS;
  const moving = running && !watch.alarm && !over;
  useFrames(moving, (elapsed) => {
    waited.current += elapsed;
    if (waited.current < PACE) return;
    waited.current = 0;
    act(nextWeek);
  });

  const choose = (decision: Decision) => {
    setRunning(false);
    act((before) => decide(before, decision));
  };
  const result = balance(watch);
  const settled = settledRow(watch);
  const usual = t(percent(yardstick(liveModel(watch), brokenIn(watch))));

  return (
    <BenchRoom
      desk={desk}
      tools={
        <>
          <Button size="sm" variant="primary" icon={moving ? 'pause' : 'play'} disabled={over || watch.alarm !== null} onClick={() => setRunning(!moving)}>
            {t(moving ? TEXT.stop : TEXT.run)}
          </Button>
          <Button size="sm" icon="next" disabled={over || moving || watch.alarm !== null} onClick={() => act(nextWeek)}>
            {t(TEXT.one)}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            icon="previous"
            disabled={watch.week === 0}
            onClick={() => {
              setRunning(false);
              act((before) => begin(before.monitors));
            }}
          >
            {t(TEXT.again)}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <WeekStrip watch={watch} />
        <StatRow>
          <Stat label={t(TEXT.week)} value={String(watch.week)} note={t(TEXT.of, { n: WEEKS })} />
          <Stat label={t(TEXT.paid)} value={t(dollars(result.total, 0))} note={t(TEXT.work, { n: t(dollars(watch.work, 0)) })} />
          <Stat label={t(TEXT.caught)} value={settled ? t(percent(settled.result.caught)) : '–'} note={settled ? t(TEXT.caughtNote, { week: settled.week, n: usual }) : t(TEXT.caughtNone)} />
          <Stat label={t(TEXT.reviews)} value={t(num(watch.rows.at(-1)?.result.reviews ?? 0))} note={t(TEXT.reviewsNote)} />
        </StatRow>
        {over && !watch.alarm && <Report watch={watch} />}
        <div className="grid gap-5 md:grid-cols-[minmax(0,1fr)_280px]">
          <div className="flex min-w-0 flex-col gap-5">
            {(!over || watch.alarm) && <DecisionDesk watch={watch} onDecide={choose} />}
            <WeekChart watch={watch} />
            <Models watch={watch} />
          </div>
          <div className="flex min-w-0 flex-col gap-5">
            <MonitorPanel monitors={watch.monitors} onChange={(change) => act((before) => ({ ...before, monitors: { ...before.monitors, ...change } }))} />
            <ColumnView watch={watch} signal={columnToShow(watch, chosen)} onSignal={(signal) => setChosen({ signal, week: watch.week })} still={props.reducedMotion} />
            <Calendar week={watch.week} />
            <Log watch={watch} />
          </div>
        </div>
      </div>
    </BenchRoom>
  );
}
