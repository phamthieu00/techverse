import { L, useT } from '@techverse/i18n';
import { Bars, Section, Stat, StatRow, type Bar } from '../../../../bench';
import { num } from '../../../../text';
import { blockOf, KINDS, type Flow } from '../flow';
import { TASKS, type StreamRun, type Summary } from '../stream';
import { LIMITS } from '../task';
import { KIND_NAME, nameOf } from './names';
import { KIND_COLOR, Mark } from './Requests';

const TEXT = {
  answered: L('Answered', 'Đã trả lời'),
  right: L('Right answers', 'Câu trả lời đúng'),
  dollars: L('Model cost per 1,000', 'Chi phí mô hình / 1.000'),
  typical: L('Typical time', 'Thời gian điển hình'),
  slow: L('95% within', '95% trong vòng'),
  people: L('Work for people', 'Việc cho con người'),
  minutes: L('{n} min', '{n} phút'),
  seconds: L('{n} s', '{n} giây'),
  perKind: L('Right answers by kind', 'Câu trả lời đúng theo loại'),
  share: L('{r} of {a}', '{r} trên {a}'),
  escaped: L('Who wrote the wrong answers', 'Ai đã viết các câu trả lời sai'),
  none: L('No wrong answer reached a customer.', 'Không câu trả lời sai nào tới tay khách.'),
  nobody: L('nobody wrote an answer', 'không ai viết câu trả lời'),
  passed: L('{n} of them passed at least one gate on the way.', '{n} câu trong số đó đã lọt qua ít nhất một cổng trên đường đi.'),
  noGate: L('No gate looked at any of them.', 'Không cổng nào xem qua câu nào trong số đó.'),
  lost: L('{n} requests never got an answer.', '{n} yêu cầu không bao giờ nhận được câu trả lời.'),
};

/** Final or running figures; the same places on the bench in both cases. */
export function Counters({ summary }: { summary: Summary }) {
  const t = useT();
  const time = (seconds: number) => (seconds < 120 ? t(TEXT.seconds, { n: t(num(seconds, 1)) }) : t(TEXT.minutes, { n: t(num(seconds / 60)) }));
  return (
    <div className="flex flex-col gap-3">
      <StatRow>
        <Stat label={t(TEXT.answered)} value={`${summary.done} / ${TASKS}`} />
        <Stat label={t(TEXT.right)} value={`${t(num(summary.rightShare * 100, 1))}%`} tone={summary.rightShare >= LIMITS.right ? 'good' : 'plain'} />
        <Stat label={t(TEXT.dollars)} value={`$${t(num(summary.dollarsPer1000, 2))}`} tone={summary.dollarsPer1000 > LIMITS.dollars ? 'warn' : 'plain'} />
        <Stat label={t(TEXT.typical)} value={time(summary.medianS)} />
        <Stat label={t(TEXT.slow)} value={time(summary.p95S)} tone={summary.p95S > LIMITS.p95S ? 'warn' : 'plain'} />
        <Stat label={t(TEXT.people)} value={t(TEXT.minutes, { n: t(num(summary.personMinutes, 1)) })} />
      </StatRow>
      <Section title={t(TEXT.perKind)}>
        <ul className="flex flex-col gap-1.5">
          {KINDS.map((kind) => {
            const { all, right } = summary.byKind[kind];
            return (
              <li key={kind} className="grid grid-cols-[auto_90px_minmax(0,1fr)_auto] items-center gap-2 text-xs">
                <svg width={14} height={14} viewBox="-7 -7 14 14" aria-hidden="true">
                  <Mark kind={kind} />
                </svg>
                <span className="text-ink-dim">{t(KIND_NAME[kind])}</span>
                <span className="h-3 overflow-hidden rounded-r bg-night-950/60">
                  <span className="block h-full" style={{ width: `${all > 0 ? (right / all) * 100 : 0}%`, background: KIND_COLOR[kind] }} />
                </span>
                <span className="font-mono text-ink">{t(TEXT.share, { r: right, a: all })}</span>
              </li>
            );
          })}
        </ul>
      </Section>
    </div>
  );
}

/** After a run: who wrote the wrong answers that reached a customer. */
export function Escaped({ flow, run }: { flow: Flow; run: StreamRun }) {
  const t = useT();
  const bad = run.results.filter((result) => result.end === 'wrong');
  const lost = run.results.filter((result) => result.end === 'lost').length;
  const byBlock = new Map<string, number>();
  for (const { by } of bad) byBlock.set(by ?? '', (byBlock.get(by ?? '') ?? 0) + 1);
  const bars: Bar[] = [...byBlock]
    .sort((a, b) => b[1] - a[1])
    .map(([id, n]) => {
      const block = blockOf(flow, id);
      return { id, name: block ? t(nameOf(flow, block)) : t(TEXT.nobody), value: n, text: String(n) };
    });
  const passed = bad.filter((result) => (result.missedBy?.length ?? 0) > 0).length;
  return (
    <Section title={t(TEXT.escaped)}>
      {bad.length === 0 ? <p className="text-xs text-ink-dim">{t(TEXT.none)}</p> : <Bars label={t(TEXT.escaped)} bars={bars} />}
      {bad.length > 0 && <p className="mt-2 text-xs text-ink-dim">{passed > 0 ? t(TEXT.passed, { n: passed }) : t(TEXT.noGate)}</p>}
      {lost > 0 && <p className="mt-1 text-xs text-warn">{t(TEXT.lost, { n: lost })}</p>}
    </Section>
  );
}
