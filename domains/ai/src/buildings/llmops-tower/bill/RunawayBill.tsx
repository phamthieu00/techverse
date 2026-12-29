import { useState } from 'react';
import type { CustomUnitProps } from '@techverse/domain-contracts';
import { L, useT } from '@techverse/i18n';
import { Button, Icon, Segmented } from '@techverse/ui';
import { BenchRoom, Section, Stat, StatRow, useTask } from '../../../bench';
import { num } from '../../../text';
import { dollars } from '../figures';
import { ChangeLog, ConfigPanel, ServiceList } from './ConfigPanel';
import type { Day } from './engine';
import { Costs, Hours } from './Explorer';
import { explain } from './feedback';
import { billOf } from './score';
import { billTask, deploy, keepInquiry, LIMITS, pastDays, type Inquiry } from './task';
import { Traces } from './Traces';
import { DAY_NAME } from './words';
import type { DayId } from './world';

const TEXT = {
  day: L('Day', 'Ngày'),
  deploy: L('Deploy and run the next day', 'Triển khai và chạy ngày kế tiếp'),
  view: L('View', 'Góc nhìn'),
  costs: L('Costs', 'Chi phí'),
  traces: L('Traces', 'Trace'),
  hours: L('Over the day', 'Trong ngày'),
  bill: L('Bill', 'Hoá đơn'),
  times: L('{n} times yesterday', 'gấp {n} lần hôm qua'),
  tasks: L('Tasks', 'Tác vụ'),
  calls: L('Calls to providers', 'Lần gọi nhà cung cấp'),
  perTask: L('Dollars per finished task', 'Đô la mỗi tác vụ hoàn thành'),
  config: L('Configuration', 'Cấu hình'),
  held: L('The day held. Every goal is met.', 'Ngày đó đã ổn. Mọi mục tiêu đều đạt.'),
  missed: L('Deployment {n} did not hold', 'Lần triển khai {n} không trụ được'),
  again: L('Change the configuration and deploy again. The same day will be run anew.', 'Hãy đổi cấu hình và triển khai lại. Cũng ngày đó sẽ được chạy lại từ đầu.'),
};

type View = 'costs' | 'traces' | 'hours';

export function RunawayBill(props: CustomUnitProps) {
  const t = useT();
  const desk = useTask(billTask, props, keepInquiry);
  const { state, act, miss } = desk;
  const [dayId, setDay] = useState<DayId>(state.day ? 'tomorrow' : 'today');
  const [view, setView] = useState<View>('costs');
  const { yesterday, today } = pastDays();
  const days: Partial<Record<DayId, Day>> = { yesterday, today, ...(state.day ? { tomorrow: state.day } : {}) };
  const day = days[dayId] ?? today;

  const run = () => {
    const next: Inquiry = deploy(state);
    act(() => next);
    setDay('tomorrow');
    if (next.day && explain(next.day).length > 0) miss();
  };

  return (
    <BenchRoom
      desk={desk}
      tools={
        <>
          <Segmented size="sm" label={t(TEXT.day)} value={day.id} options={(Object.keys(days) as DayId[]).map((id) => ({ value: id, label: t(DAY_NAME[id]) }))} onChange={setDay} />
          <Button size="sm" variant="primary" icon="play" onClick={run}>
            {t(TEXT.deploy)}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-5">
        {state.day && day === state.day && <Verdict day={state.day} deployments={state.deployments} />}
        <DayStats day={day} before={yesterday} />
        <div className="grid gap-6 md:grid-cols-[minmax(0,1fr)_280px]">
          <div className="flex min-w-0 flex-col gap-6">
            <div>
              <div className="mb-3 max-w-full overflow-x-auto">
                <Segmented
                  size="sm"
                  label={t(TEXT.view)}
                  value={view}
                  options={[
                    { value: 'costs', label: t(TEXT.costs) },
                    { value: 'traces', label: t(TEXT.traces) },
                    { value: 'hours', label: t(TEXT.hours) },
                  ]}
                  onChange={setView}
                />
              </div>
              {view === 'costs' && <Costs day={day} before={yesterday} />}
              {view === 'traces' && <Traces key={day.id} day={day} />}
              {view === 'hours' && <Hours day={day} before={yesterday} name={t(DAY_NAME[day.id])} />}
            </div>
            <ChangeLog />
            <ServiceList />
          </div>
          <Section title={t(TEXT.config)}>
            <ConfigPanel config={state.config} onChange={(change) => act((before) => ({ ...before, config: { ...before.config, ...change } }))} />
          </Section>
        </div>
      </div>
    </BenchRoom>
  );
}

function DayStats({ day, before }: { day: Day; before: Day }) {
  const t = useT();
  const { cost } = billOf(day);
  const finished = day.jobs.filter((job) => job.result === 'done').length;
  const factor = cost / billOf(before).cost;
  return (
    <StatRow>
      <Stat label={t(TEXT.bill)} value={t(dollars(cost, 0))} note={day === before ? undefined : t(TEXT.times, { n: t(num(factor, 1)) })} tone={cost > LIMITS.cost ? 'bad' : 'plain'} />
      <Stat label={t(TEXT.tasks)} value={t(num(day.jobs.length))} />
      <Stat label={t(TEXT.calls)} value={t(num(day.jobs.reduce((sum, job) => sum + job.calls.length, 0)))} />
      <Stat label={t(TEXT.perTask)} value={t(dollars(cost / finished, 3))} />
    </StatRow>
  );
}

/** What the next day showed, in the order in which it should be repaired. */
function Verdict({ day, deployments }: { day: Day; deployments: number }) {
  const t = useT();
  const reasons = explain(day);
  if (reasons.length === 0) {
    return (
      <p role="status" className="flex items-start gap-2 rounded-xl border border-good/40 bg-good/10 px-3 py-2.5 text-[13px] text-ink">
        <Icon name="check" size={16} className="mt-0.5 flex-none text-good" />
        {t(TEXT.held)}
      </p>
    );
  }
  return (
    <div role="status" className="rounded-xl border border-warn/50 bg-warn/5 px-3 py-2.5">
      <h3 className="flex items-center gap-2 text-[13px] font-semibold text-warn">
        <Icon name="warn" size={16} />
        {t(TEXT.missed, { n: deployments })}
      </h3>
      <ul className="mt-1.5 flex list-disc flex-col gap-1 pl-5 text-xs leading-relaxed text-ink">
        {reasons.map((reason) => (
          <li key={reason.en}>{t(reason)}</li>
        ))}
      </ul>
      <p className="mt-2 text-xs text-ink-mute">{t(TEXT.again)}</p>
    </div>
  );
}
