import { useState } from 'react';
import { L, useT } from '@techverse/i18n';
import { cx } from '@techverse/ui';
import { Pick } from '../../../bench';
import { num, say } from '../../../text';
import { dollars, seconds } from '../figures';
import type { Call, Day, Job, Status } from './engine';
import { costOfJob, timesPaid } from './score';
import { RESULT_NAME, STATUS_NAME, STATUS_NOTE } from './words';
import { SERVICE_IDS, SERVICES, type ServiceId } from './world';

const TEXT = {
  service: L('Service', 'Dịch vụ'),
  all: L('All services', 'Mọi dịch vụ'),
  order: L('Show', 'Hiển thị'),
  dearest: L('the most expensive', 'đắt nhất'),
  usual: L('ordinary ones', 'bình thường'),
  lost: L('those that never finished', 'không bao giờ xong'),
  slowest: L('the slowest', 'chậm nhất'),
  none: L('No task of this day fits.', 'Không có tác vụ nào trong ngày này phù hợp.'),
  list: L('Traces', 'Các trace'),
  calls: L('{n} calls', '{n} lần gọi'),
  oneCall: L('1 call', '1 lần gọi'),
  took: L('{time}, took {n}', '{time}, mất {n}'),
  trace: L('Trace of {service} at {time}', 'Trace của {service} lúc {time}'),
  summary: L('Result: {result}. Calls to a provider: {calls}. Cost: {cost}.', 'Kết quả: {result}. Số lần gọi nhà cung cấp: {calls}. Chi phí: {cost}.'),
  again: L('The same answer was paid for {n} times.', 'Cùng một câu trả lời đã bị trả tiền {n} lần.'),
  step: L('Step {n}', 'Bước {n}'),
  delivery: L('Queue: delivery {n}', 'Hàng đợi: lần giao {n}'),
  sdk: L('Client library: attempt {n}', 'Thư viện client: lượt {n}'),
  gate: L('Gateway: attempt {n}', 'Gateway: lần thử {n}'),
  spare: L('Spare route', 'Tuyến dự phòng'),
  pick: L('Choose a call to read its span.', 'Chọn một lần gọi để đọc span của nó.'),
  key: L('Solid: the gateway waits. Pale: the provider goes on working.', 'Đậm: gateway đang chờ. Nhạt: nhà cung cấp vẫn làm tiếp.'),
  waited: L('gateway waited', 'gateway đã chờ'),
  worked: L('provider worked', 'nhà cung cấp đã làm'),
  minutes: L('{n} min', '{n} phút'),
};

type Order = 'dearest' | 'usual' | 'lost' | 'slowest';
const ORDERS: readonly Order[] = ['dearest', 'usual', 'lost', 'slowest'];
const SHOWN = 6;

const clock = (seconds: number) => [seconds / 3_600, (seconds / 60) % 60, seconds % 60].map((part) => String(Math.floor(part)).padStart(2, '0')).join(':');
const span = (length: number) => (length < 90 ? seconds(length, 1) : say(TEXT.minutes.en, TEXT.minutes.vi, { n: num(length / 60, 1) }));
const price = (value: number) => dollars(value, value < 0.1 ? 4 : 2);

function chooseJobs(day: Day, service: ServiceId | 'all', order: Order): Job[] {
  const jobs = day.jobs.filter((job) => (service === 'all' || job.service === service) && (order !== 'lost' || job.result !== 'done'));
  if (order === 'usual') {
    const sorted = jobs.toSorted((a, b) => costOfJob(a) - costOfJob(b));
    const start = Math.max(0, Math.floor(sorted.length / 2) - SHOWN / 2);
    return sorted.slice(start, start + SHOWN);
  }
  const size = order === 'slowest' ? (job: Job) => job.end - job.at : costOfJob;
  return jobs.toSorted((a, b) => size(b) - size(a)).slice(0, SHOWN);
}

const BAR: Record<Status, string> = { ok: 'bg-good', 'given-up': 'bg-bad', silent: 'bg-warn', error: 'bg-warn', limited: 'bg-warn', refused: 'bg-ink-mute' };

export function Traces({ day }: { day: Day }) {
  const t = useT();
  const [service, setService] = useState<ServiceId | 'all'>('all');
  const [order, setOrder] = useState<Order>('usual');
  const [open, setOpen] = useState<number | null>(null);
  const jobs = chooseJobs(day, service, order);
  const job = jobs.find((entry) => entry.id === open) ?? jobs[0];
  return (
    <div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Pick label={t(TEXT.service)} value={service} options={[{ value: 'all' as const, label: t(TEXT.all) }, ...SERVICE_IDS.map((value) => ({ value, label: SERVICES[value].name }))]} onChange={setService} />
        <Pick label={t(TEXT.order)} value={order} options={ORDERS.map((value) => ({ value, label: t(TEXT[value]) }))} onChange={setOrder} />
      </div>
      {!job && <p className="mt-3 text-xs text-ink-mute">{t(TEXT.none)}</p>}
      {job && (
        <>
          <ul className="mt-3 grid gap-1.5 sm:grid-cols-2" aria-label={t(TEXT.list)}>
            {jobs.map((entry) => (
              <li key={entry.id}>
                <button
                  type="button"
                  aria-pressed={entry === job}
                  onClick={() => setOpen(entry.id)}
                  className={cx('w-full rounded-lg border px-2.5 py-1.5 text-left text-xs', entry === job ? 'border-fiber bg-fiber/10' : 'border-line bg-night-950/40 hover:border-ink-mute')}
                >
                  <span className="flex justify-between gap-2">
                    <span className="truncate text-ink">{SERVICES[entry.service].name}</span>
                    <span className="font-mono text-ink">{t(price(costOfJob(entry)))}</span>
                  </span>
                  <span className="flex justify-between gap-2 text-[11px] text-ink-mute">
                    <span>{t(TEXT.took, { time: clock(entry.at), n: t(span(entry.end - entry.at)) })}</span>
                    <span>{entry.calls.length === 1 ? t(TEXT.oneCall) : t(TEXT.calls, { n: entry.calls.length })}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <Waterfall key={job.id} job={job} />
        </>
      )}
    </div>
  );
}

interface Row {
  key: string;
  depth: number;
  label: string;
  from: number;
  to: number;
  call?: Call;
}

/** Spans in the order in which they began. Layers that did nothing more than pass the request on are left out. */
function rowsOf(job: Job, t: ReturnType<typeof useT>): Row[] {
  const rows: Row[] = [];
  const levels = [
    { key: 'step', text: TEXT.step, value: (call: Call) => call.step + 1 },
    { key: 'delivery', text: TEXT.delivery, value: (call: Call) => call.delivery },
    { key: 'sdk', text: TEXT.sdk, value: (call: Call) => call.sdk },
  ].filter(({ value }) => job.calls.some((call) => value(call) > 1));
  const add = (calls: Call[], level: number, path: string) => {
    if (level === levels.length) {
      for (const call of calls) rows.push({ key: `${path}/${call.at}`, depth: level, label: call.gate === 0 ? t(TEXT.spare) : t(TEXT.gate, { n: call.gate }), from: call.at, to: call.end, call });
      return;
    }
    const { key, text, value } = levels[level];
    for (const n of new Set(calls.map(value))) {
      const inside = calls.filter((call) => value(call) === n);
      rows.push({ key: `${path}/${key}${n}`, depth: level, label: t(text, { n }), from: inside[0].at, to: inside[inside.length - 1].end });
      add(inside, level + 1, `${path}/${key}${n}`);
    }
  };
  add(job.calls, 0, '');
  return rows;
}

/** One task from start to end, with every layer that tried again. */
function Waterfall({ job }: { job: Job }) {
  const t = useT();
  const [chosen, setChosen] = useState<string | null>(null);
  const rows = rowsOf(job, t);
  const paidFor = timesPaid(job);
  const end = Math.max(job.end, ...job.calls.map((call) => call.finished));
  const length = Math.max(0.001, end - job.at);
  const at = (seconds: number) => `${((seconds - job.at) / length) * 100}%`;
  const wide = (from: number, to: number) => `max(3px, ${((to - from) / length) * 100}%)`;
  const picked = rows.find((row) => row.key === chosen)?.call;
  return (
    <div className="mt-4">
      <h4 className="text-xs font-semibold text-ink">{t(TEXT.trace, { service: SERVICES[job.service].name, time: clock(job.at) })}</h4>
      <p className="mt-0.5 text-xs text-ink-dim">
        {t(TEXT.summary, { result: t(RESULT_NAME[job.result]), calls: job.calls.length, cost: t(price(costOfJob(job))) })} {paidFor > 1 && t(TEXT.again, { n: paidFor })}
      </p>
      <div className="mt-2 max-h-80 overflow-y-auto rounded-xl border border-line bg-night-950/40 p-2">
        <ul className="flex flex-col gap-px">
          {rows.map((row) => {
            const content = (
              <>
                <span className="truncate" style={{ paddingLeft: `${row.depth * 8}px` }}>
                  {row.label}
                </span>
                <span className="relative h-3">
                  {row.call ? (
                    <>
                      {row.call.finished > row.to && <span className="absolute inset-y-0.5 rounded-sm bg-bad/35" style={{ left: at(row.to), width: wide(row.to, row.call.finished) }} />}
                      <span className={cx('absolute inset-y-0 rounded-sm', BAR[row.call.status])} style={{ left: at(row.from), width: wide(row.from, row.to) }} />
                    </>
                  ) : (
                    <span className="absolute inset-y-1 rounded-sm bg-fiber/50" style={{ left: at(row.from), width: wide(row.from, row.to) }} />
                  )}
                </span>
                <span className="text-right font-mono whitespace-nowrap">{t(span(row.to - row.from))}</span>
                <span className="hidden truncate text-right sm:block">{row.call && t(STATUS_NAME[row.call.status])}</span>
              </>
            );
            const shape = 'grid w-full grid-cols-[minmax(0,44%)_minmax(0,1fr)_64px] items-center gap-2 rounded px-1 py-0.5 text-left text-[11px] sm:grid-cols-[minmax(0,34%)_minmax(0,1fr)_64px_130px]';
            return (
              <li key={row.key}>
                {row.call ? (
                  <button type="button" aria-pressed={row.key === chosen} aria-label={`${row.label}, ${t(STATUS_NAME[row.call.status])}, ${t(span(row.to - row.from))}`} onClick={() => setChosen(row.key)} className={cx(shape, row.key === chosen ? 'bg-fiber/20 text-ink' : 'text-ink-dim hover:bg-night-700/60')}>
                    {content}
                  </button>
                ) : (
                  <div className={cx(shape, 'text-ink')}>{content}</div>
                )}
              </li>
            );
          })}
        </ul>
      </div>
      <p className="mt-1 text-[11px] text-ink-mute">{t(TEXT.key)}</p>
      <div className="mt-2 rounded-xl border border-line px-3 py-2 text-xs" aria-live="polite">
        {!picked && <p className="text-ink-mute">{t(TEXT.pick)}</p>}
        {picked && (
          <>
            <p className="text-ink">
              <span className="font-semibold">{t(STATUS_NAME[picked.status])}.</span> {t(STATUS_NOTE[picked.status])}
            </p>
            {picked.finished > picked.end && (
              <div className="mt-2 flex h-2.5 gap-px" aria-hidden="true">
                <span className={cx('rounded-l-sm', BAR[picked.status])} style={{ width: `${((picked.end - picked.at) / (picked.finished - picked.at)) * 100}%` }} />
                <span className="flex-1 rounded-r-sm bg-bad/35" />
              </div>
            )}
            <dl className="mt-1.5 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5 font-mono text-[11px] text-ink-dim">
              <dt>gen_ai.request.model</dt>
              <dd className="text-ink">{picked.model}</dd>
              <dt>{t(TEXT.waited)}</dt>
              <dd className="text-ink">{t(span(picked.end - picked.at))}</dd>
              <dt>{t(TEXT.worked)}</dt>
              <dd className="text-ink">{picked.cost > 0 ? t(span(picked.finished - picked.at)) : '–'}</dd>
              <dt className="break-all">gen_ai.usage.input_tokens</dt>
              <dd className="text-ink">{picked.cost > 0 ? t(num(picked.input)) : '–'}</dd>
              <dt className="break-all">gen_ai.usage.output_tokens</dt>
              <dd className="text-ink">{picked.cost > 0 ? t(num(picked.output)) : '–'}</dd>
              <dt>cost</dt>
              <dd className="text-ink">{t(price(picked.cost))}</dd>
            </dl>
          </>
        )}
      </div>
    </div>
  );
}
