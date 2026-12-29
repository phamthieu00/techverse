import { useState } from 'react';
import { L, useT, type LocalizedText } from '@techverse/i18n';
import { cx, Segmented } from '@techverse/ui';
import { LineChart, Section, SERIES, Stat, StatRow } from '../../../bench';
import { num, say } from '../../../text';
import { brief, dollars, percent, seconds } from '../figures';
import { percentile } from '../math';
import { SLICE, type Sim } from './engine';
import { CLIENT_COLOR, clockText } from './names';
import type { Score } from './score';
import { LIMITS, type Night } from './task';
import { CLIENT_IDS, CLIENTS, INCIDENT_NAME, KIND_NAME, KINDS, NIGHT_LENGTH, sayQuestion, type ClientId } from './world';

const TEXT = {
  answered: L('Answered', 'Được trả lời'),
  first: L('First token, p95', 'Token đầu tiên, p95'),
  firstNote: L('short questions', 'câu hỏi ngắn'),
  cost: L('Cost so far', 'Chi phí tới giờ'),
  perHour: L('{n} per hour', '{n} mỗi giờ'),
  hits: L('From the cache', 'Lấy từ cache'),
  wrong: L('Wrong hits', 'Trúng sai'),
  wrongNote: L('{n} of the answers', '{n} số câu trả lời'),
  attempts: L('Attempts per request', 'Số lần thử mỗi yêu cầu'),
  chart: L('Over time', 'Theo thời gian'),
  costTab: L('Cost', 'Chi phí'),
  waitTab: L('Waiting', 'Chờ đợi'),
  lostTab: L('Lost', 'Mất'),
  minutes: L('minutes', 'phút'),
  costLine: L('dollars per minute', 'đô la mỗi phút'),
  waitLine: L('seconds to the first token, p95', 'giây tới token đầu tiên, p95'),
  lostLine: L('% of requests without an answer', '% yêu cầu không có câu trả lời'),
  chartLabel: L('{name} in steps of half a minute. Latest value: {value}.', '{name}, mỗi nửa phút một điểm. Giá trị mới nhất: {value}.'),
  bill: L('The bill by client', 'Hoá đơn theo client'),
  pairs: L('Latest wrong hits', 'Các lần trúng sai gần nhất'),
  noPairs: L('None in this run. When it happens, both questions appear here.', 'Chưa có lần nào trong lượt chạy này. Khi xảy ra, cả hai câu hỏi sẽ hiện ở đây.'),
  asked: L('asked', 'được hỏi'),
  got: L('got the answer to', 'nhận câu trả lời của'),
  similarity: L('similarity {n}', 'độ tương đồng {n}'),
  results: L('The last full night', 'Đêm trọn vẹn gần nhất'),
  noNight: L('No night has run from start to end under one policy yet.', 'Chưa có đêm nào chạy từ đầu tới cuối với một chính sách.'),
  measure: L('Measure', 'Chỉ số'),
  target: L('Target', 'Mục tiêu'),
  before: L('Before', 'Lần trước'),
  now: L('Now', 'Lần này'),
  met: L('met', 'đạt'),
  missed: L('missed', 'chưa đạt'),
  wrongShare: L('Wrong hits per answer', 'Trúng sai trên mỗi câu trả lời'),
  rightKind: L('Right: {kind}', 'Đúng: {kind}'),
};

export function LiveStats({ score, clock }: { score: Score; clock: number }) {
  const t = useT();
  const some = score.asked > 0;
  return (
    <StatRow>
      <Stat label={t(TEXT.answered)} value={some ? t(percent(score.answeredShare, 1)) : '–'} tone={some && score.answeredShare < LIMITS.answered ? 'bad' : 'plain'} />
      <Stat label={t(TEXT.first)} value={some ? t(seconds(score.firstChat)) : '–'} note={t(TEXT.firstNote)} tone={score.firstChat > LIMITS.firstChat ? 'bad' : 'plain'} />
      <Stat label={t(TEXT.cost)} value={t(dollars(score.cost))} note={clock > 60 ? t(TEXT.perHour, { n: t(dollars((score.cost / clock) * 3_600, 0)) }) : undefined} />
      <Stat label={t(TEXT.hits)} value={t(percent(score.cachedShare, 1))} note={t(TEXT.firstNote)} />
      <Stat label={t(TEXT.wrong)} value={t(num(score.wrongHits))} note={t(TEXT.wrongNote, { n: t(percent(score.wrongShare, 2)) })} tone={score.wrongShare > LIMITS.wrongShare ? 'bad' : 'plain'} />
      <Stat label={t(TEXT.attempts)} value={some ? t(num(score.attemptsPerCall, 2)) : '–'} />
    </StatRow>
  );
}

type Tab = 'cost' | 'wait' | 'lost';

/** The last half hour; the slice that is still running is left out. */
export function TimeChart({ sim }: { sim: Sim }) {
  const t = useT();
  const [tab, setTab] = useState<Tab>('cost');
  const done = sim.slices.filter((slice) => slice.at + SLICE <= sim.now || sim.now >= NIGHT_LENGTH).slice(-60);
  const view = {
    cost: { name: TEXT.costLine, value: (slice: (typeof done)[number]) => (slice.cost * 60) / SLICE, format: (value: number) => `$${t(brief(value))}` },
    wait: { name: TEXT.waitLine, value: (slice: (typeof done)[number]) => percentile(slice.firsts, 0.95), format: (value: number) => t(brief(value)) },
    lost: { name: TEXT.lostLine, value: (slice: (typeof done)[number]) => (slice.arrived > 0 ? (slice.lost / slice.arrived) * 100 : 0), format: (value: number) => `${t(brief(value))}%` },
  }[tab];
  const points = done.map((slice) => [slice.at / 60, view.value(slice)] as const);
  // From 2 upwards the ticks are at least half a unit apart, so one decimal is enough for them.
  const top = Math.max(2, ...points.map(([, value]) => value));
  const last = points.at(-1)?.[1] ?? 0;
  return (
    <Section
      title={t(TEXT.chart)}
      aside={
        <Segmented
          size="sm"
          label={t(TEXT.chart)}
          value={tab}
          options={[
            { value: 'cost', label: t(TEXT.costTab) },
            { value: 'wait', label: t(TEXT.waitTab) },
            { value: 'lost', label: t(TEXT.lostTab) },
          ]}
          onChange={setTab}
        />
      }
    >
      <LineChart
        label={t(TEXT.chartLabel, { name: t(view.name), value: view.format(last) })}
        lines={[{ id: tab, name: t(view.name), color: SERIES[0], points }]}
        xLabel={t(TEXT.minutes)}
        yLabel={t(view.name)}
        x={sim.night ? [0, NIGHT_LENGTH / 60] : undefined}
        y={[0, top]}
        formatX={(value) => t(brief(value, 2))}
        formatY={view.format}
        height={190}
      />
    </Section>
  );
}

export function ClientBill({ sim }: { sim: Sim }) {
  const t = useT();
  const spent = Object.fromEntries(CLIENT_IDS.map((id) => [id, 0])) as Record<ClientId, number>;
  for (const call of sim.calls) spent[call.client] += call.cost;
  const most = Math.max(...Object.values(spent), 0.01);
  return (
    <Section title={t(TEXT.bill)}>
      {/* The names take the room they need, and the bars share the rest. */}
      <ul aria-label={t(TEXT.bill)} className="grid grid-cols-[max-content_minmax(0,1fr)_max-content] items-center gap-x-2.5 gap-y-1.5 text-xs">
        {CLIENT_IDS.map((id) => (
          <li key={id} className="contents">
            <span className="text-ink-dim">{t(CLIENTS[id].name)}</span>
            <span className="h-3.5 rounded-r" style={{ width: `${(spent[id] / most) * 100}%`, background: CLIENT_COLOR[id] }} />
            <span className="text-right font-mono text-ink">{t(dollars(spent[id]))}</span>
          </li>
        ))}
      </ul>
    </Section>
  );
}

export function WrongHits({ sim }: { sim: Sim }) {
  const t = useT();
  const latest = sim.wrongHits.slice(-3).reverse();
  return (
    <Section title={t(TEXT.pairs)}>
      {latest.length === 0 && <p className="text-xs text-ink-mute">{t(TEXT.noPairs)}</p>}
      <ul className="flex flex-col gap-2">
        {latest.map((hit) => (
          <li key={`${hit.at}`} className="rounded-xl border border-line bg-night-950/40 px-3 py-2 text-xs leading-relaxed">
            <div className="flex flex-wrap justify-between gap-x-3 font-mono text-[11px] text-ink-mute">
              <span>{clockText(hit.at)}</span>
              <span>{t(TEXT.similarity, { n: t(num(hit.similarity, 3)) })}</span>
            </div>
            <div>
              <span className="text-ink-mute">{t(TEXT.asked)}: </span>
              <span className="text-ink">{t(sayQuestion(hit.asked))}</span>
            </div>
            <div>
              <span className="text-ink-mute">{t(TEXT.got)}: </span>
              <span className="text-warn">{t(sayQuestion(hit.stored))}</span>
            </div>
          </li>
        ))}
      </ul>
    </Section>
  );
}

interface Row {
  id: string;
  name: LocalizedText;
  target: LocalizedText;
  value: (score: Score) => LocalizedText;
  met: (score: Score) => boolean;
}

const least = (value: LocalizedText) => say('≥ {value}', '≥ {value}', { value });
const most = (value: LocalizedText) => say('≤ {value}', '≤ {value}', { value });

const ROWS: readonly Row[] = [
  { id: 'answered', name: TEXT.answered, target: least(percent(LIMITS.answered, 1)), value: (s) => percent(s.answeredShare, 2), met: (s) => s.answeredShare >= LIMITS.answered },
  { id: 'first', name: TEXT.first, target: most(seconds(LIMITS.firstChat, 1)), value: (s) => seconds(s.firstChat), met: (s) => s.firstChat <= LIMITS.firstChat },
  { id: 'cost', name: L('Cost', 'Chi phí'), target: most(dollars(LIMITS.cost, 0)), value: (s) => dollars(s.cost, 2), met: (s) => s.cost <= LIMITS.cost },
  ...KINDS.map((kind) => ({
    id: kind,
    name: { en: TEXT.rightKind.en.replace('{kind}', KIND_NAME[kind].en.toLowerCase()), vi: TEXT.rightKind.vi.replace('{kind}', KIND_NAME[kind].vi.toLowerCase()) },
    target: least(percent(LIMITS.right[kind])),
    value: (s: Score) => percent(s.right[kind], 1),
    met: (s: Score) => s.right[kind] >= LIMITS.right[kind],
  })),
  { id: 'cached', name: TEXT.hits, target: least(percent(0.2)), value: (s) => percent(s.cachedShare, 1), met: (s) => s.cachedShare >= 0.2 },
  { id: 'wrong', name: TEXT.wrongShare, target: most(percent(LIMITS.wrongShare, 1)), value: (s) => percent(s.wrongShare, 2), met: (s) => s.wrongShare <= LIMITS.wrongShare },
];

/** What the goals are judged by, next to the night before, so that one change can be told from another. */
export function NightReport({ night, earlier }: { night: Night | null; earlier: Night | null }) {
  const t = useT();
  return (
    <Section title={t(TEXT.results)}>
      {!night && <p className="text-xs text-ink-mute">{t(TEXT.noNight)}</p>}
      {night && (
        <table className="w-full text-left text-xs" aria-live="polite">
          <thead className="text-[11px] text-ink-mute">
            <tr>
              <th scope="col" className="py-1 pr-2 font-normal">{t(TEXT.measure)}</th>
              <th scope="col" className="py-1 pr-2 text-right font-normal">{t(TEXT.target)}</th>
              {earlier && <th scope="col" className="hidden py-1 pr-2 text-right font-normal sm:table-cell">{t(TEXT.before)}</th>}
              <th scope="col" className="py-1 text-right font-normal">{t(TEXT.now)}</th>
            </tr>
          </thead>
          <tbody>
            {ROWS.map((row) => {
              const met = row.met(night.score);
              return (
                <tr key={row.id} className="border-t border-line/60">
                  <th scope="row" className="py-1 pr-2 font-normal text-ink-dim">{t(row.name)}</th>
                  <td className="py-1 pr-2 text-right font-mono whitespace-nowrap text-ink-mute">{t(row.target)}</td>
                  {earlier && <td className="hidden py-1 pr-2 text-right font-mono text-ink-mute sm:table-cell">{t(row.value(earlier.score))}</td>}
                  <td className={cx('py-1 text-right font-mono whitespace-nowrap', met ? 'text-good' : 'text-bad')}>
                    {t(row.value(night.score))} <span className="font-sans text-[11px]">{t(met ? TEXT.met : TEXT.missed)}</span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </Section>
  );
}

/** The incidents of the night on a line, and how far the night has come. */
export function NightLine({ sim, clock }: { sim: Sim; clock: number }) {
  const t = useT();
  const at = (value: number) => `${(Math.min(value, NIGHT_LENGTH) / NIGHT_LENGTH) * 100}%`;
  return (
    <div>
      <div className="relative h-7 overflow-hidden rounded-lg border border-line bg-night-950/50">
        {sim.incidents.map((entry) => (
          <div key={`${entry.kind}${entry.from}`} title={t(INCIDENT_NAME[entry.kind])} className="absolute inset-y-0 truncate border-x border-warn/40 bg-warn/10 px-1 text-[10px] leading-7 text-warn" style={{ left: at(entry.from), width: at(entry.to - entry.from) }}>
            {t(INCIDENT_NAME[entry.kind])}
          </div>
        ))}
        <div className="absolute inset-y-0 w-0.5 bg-fiber" style={{ left: at(clock) }} />
      </div>
      <div className="mt-0.5 flex justify-between font-mono text-[10px] text-ink-mute" aria-hidden="true">
        {[0, 600, 1_200, NIGHT_LENGTH].map((value) => (
          <span key={value}>{clockText(value).slice(0, 5)}</span>
        ))}
      </div>
    </div>
  );
}
