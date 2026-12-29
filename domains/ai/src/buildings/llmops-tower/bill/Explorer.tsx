import { useState } from 'react';
import { L, useT, type LocalizedText } from '@techverse/i18n';
import { LineChart, Pick, SERIES } from '../../../bench';
import { num } from '../../../text';
import { brief, dollars } from '../figures';
import type { Call, Day, Job } from './engine';
import { STATUS_NAME } from './words';
import { HOUR, MODELS, SERVICES, TOKENS_PER_MINUTE } from './world';

const TEXT = {
  group: L('Group by', 'Gom theo'),
  service: L('Service', 'Dịch vụ'),
  model: L('Model', 'Mô hình'),
  status: L('Result of the call', 'Kết quả của lần gọi'),
  attempt: L('Which attempt for the same answer', 'Lần thử thứ mấy cho cùng một câu trả lời'),
  part: L('Kind of token', 'Loại token'),
  first: L('1st', 'lần 1'),
  few: L('2nd to 3rd', 'lần 2 tới 3'),
  many: L('4th to 9th', 'lần 4 tới 9'),
  lots: L('10th and later', 'từ lần 10'),
  input: L('input', 'đầu vào'),
  output: L('output', 'đầu ra'),
  calls: L('calls', 'lần gọi'),
  yesterday: L('Yesterday', 'Hôm qua'),
  total: L('Total', 'Tổng'),
  metric: L('Measure', 'Chỉ số'),
  cost: L('dollars per hour', 'đô la mỗi giờ'),
  tasks: L('tasks started per hour', 'tác vụ bắt đầu mỗi giờ'),
  perTask: L('calls to a provider per task', 'số lần gọi nhà cung cấp mỗi tác vụ'),
  spare: L('% of chat calls on the spare provider', '% lần gọi chat ở nhà cung cấp dự phòng'),
  lost: L('tasks given up per hour', 'tác vụ bị bỏ cuộc mỗi giờ'),
  tokens: L('% of the token limit used', '% giới hạn token đã dùng'),
  hour: L('hour of the day', 'giờ trong ngày'),
  chart: L('{name}, hour by hour. Highest value: {value}.', '{name}, theo từng giờ. Giá trị cao nhất: {value}.'),
};

type Group = 'service' | 'model' | 'status' | 'attempt' | 'part';
const GROUPS: readonly Group[] = ['service', 'model', 'status', 'attempt', 'part'];

interface Slot {
  id: string;
  name: LocalizedText;
  cost: number;
  calls: number;
}

const same = (text: string): LocalizedText => ({ en: text, vi: text });
const ATTEMPTS = [
  { id: 'a1', upTo: 1, name: TEXT.first },
  { id: 'a2', upTo: 3, name: TEXT.few },
  { id: 'a4', upTo: 9, name: TEXT.many },
  { id: 'a10', upTo: Infinity, name: TEXT.lots },
];

function slotsOf(day: Day, group: Group): Map<string, Slot> {
  const slots = new Map<string, Slot>();
  const add = (id: string, name: LocalizedText, cost: number) => {
    const slot = slots.get(id) ?? { id, name, cost: 0, calls: 0 };
    slot.cost += cost;
    slot.calls++;
    slots.set(id, slot);
  };
  const place = (job: Job, call: Call, nth: number) => {
    switch (group) {
      case 'service':
        return add(job.service, same(SERVICES[job.service].name), call.cost);
      case 'model':
        return add(call.model, same(call.model), call.cost);
      case 'status':
        return add(call.status, STATUS_NAME[call.status], call.cost);
      case 'attempt': {
        const entry = ATTEMPTS.find(({ upTo }) => nth <= upTo) ?? ATTEMPTS[0];
        return add(entry.id, entry.name, call.cost);
      }
      case 'part': {
        const output = (call.output * MODELS[call.model].price.output) / 1e6;
        add('output', TEXT.output, output);
        return add('input', TEXT.input, call.cost - output);
      }
    }
  };
  for (const job of day.jobs) {
    let step = -1;
    let nth = 0;
    for (const call of job.calls) {
      nth = call.step === step ? nth + 1 : 1;
      step = call.step;
      place(job, call, nth);
    }
  }
  return slots;
}

/** Where the money went, next to where it went the day before. */
export function Costs({ day, before }: { day: Day; before: Day }) {
  const t = useT();
  const [group, setGroup] = useState<Group>('service');
  const now = slotsOf(day, group);
  const then = slotsOf(before, group);
  const ids = [...new Set([...now.keys(), ...then.keys()])];
  const rows = ids
    .map((id) => ({ id, name: (now.get(id) ?? then.get(id))!.name, cost: now.get(id)?.cost ?? 0, calls: now.get(id)?.calls ?? 0, past: then.get(id)?.cost ?? 0 }))
    .sort((a, b) => b.cost - a.cost);
  const top = Math.max(...rows.flatMap((row) => [row.cost, row.past]));
  const compare = day !== before;
  return (
    <div>
      <div className="max-w-xs">
        <Pick label={t(TEXT.group)} value={group} options={GROUPS.map((value) => ({ value, label: t(TEXT[value]) }))} onChange={setGroup} />
      </div>
      <ul className="mt-3 flex flex-col gap-3" aria-label={t(TEXT[group])}>
        {rows.map((row) => (
          <li key={row.id} className="text-xs">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3">
              <span className="text-ink">{t(row.name)}</span>
              <span className="font-mono text-ink">
                {t(dollars(row.cost))}{' '}
                <span className="text-ink-mute">
                  {t(num(row.calls))} {t(TEXT.calls)}
                </span>
              </span>
            </div>
            <div className="mt-1 h-3 rounded-r" style={{ width: `${Math.max(0.3, (row.cost / top) * 100)}%`, background: SERIES[1] }} />
            {compare && (
              <div className="mt-0.5 flex items-center gap-2">
                <div className="h-1.5 rounded-r" style={{ width: `${Math.max(0.3, (row.past / top) * 60)}%`, background: SERIES[0] }} />
                <span className="font-mono text-[11px] whitespace-nowrap text-ink-mute">
                  {t(TEXT.yesterday)} {t(dollars(row.past))}
                </span>
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

type Metric = 'cost' | 'tasks' | 'perTask' | 'spare' | 'lost' | 'tokens';
const METRICS: readonly Metric[] = ['cost', 'tasks', 'perTask', 'spare', 'lost', 'tokens'];

function hoursOf(day: Day, metric: Metric): (readonly [number, number])[] {
  const sum = new Array<number>(24).fill(0);
  const count = new Array<number>(24).fill(0);
  const at = (seconds: number) => Math.min(23, Math.floor(seconds / HOUR));
  for (const job of day.jobs) {
    if (metric === 'tasks') sum[at(job.at)]++;
    if (metric === 'lost' && job.result !== 'done') sum[at(job.end)]++;
    if (metric === 'perTask') {
      sum[at(job.at)] += job.calls.length;
      count[at(job.at)]++;
    }
    for (const call of job.calls) {
      const hour = at(call.at);
      if (metric === 'cost') sum[hour] += call.cost;
      if (metric === 'tokens' && call.model !== 'spare-large' && call.cost > 0) sum[hour] += (call.input - call.cached + call.output) / (TOKENS_PER_MINUTE * 0.6);
      if (metric === 'spare' && job.service === 'chat') {
        sum[hour] += call.model === 'spare-large' ? 100 : 0;
        count[hour]++;
      }
    }
  }
  return sum.map((value, hour) => [hour, metric === 'perTask' || metric === 'spare' ? (count[hour] > 0 ? value / count[hour] : 0) : value] as const);
}

/** The same day hour by hour, with yesterday behind it. */
export function Hours({ day, before, name }: { day: Day; before: Day; name: string }) {
  const t = useT();
  const [metric, setMetric] = useState<Metric>('cost');
  const points = hoursOf(day, metric);
  const top = points.reduce((most, [, value]) => Math.max(most, value), 0);
  return (
    <div>
      <div className="mb-2 max-w-xs">
        <Pick label={t(TEXT.metric)} value={metric} options={METRICS.map((value) => ({ value, label: t(TEXT[value]) }))} onChange={setMetric} />
      </div>
      <LineChart
        label={t(TEXT.chart, { name: t(TEXT[metric]), value: t(brief(top)) })}
        lines={[
          { id: 'day', name, color: SERIES[1], points },
          ...(day === before ? [] : [{ id: 'before', name: t(TEXT.yesterday), color: SERIES[0], dashed: true, points: hoursOf(before, metric) }]),
        ]}
        xLabel={t(TEXT.hour)}
        yLabel={t(TEXT[metric])}
        x={[0, 23]}
        y={[0, Math.max(2, top)]}
        formatY={(value) => t(brief(value))}
        height={230}
      />
    </div>
  );
}
