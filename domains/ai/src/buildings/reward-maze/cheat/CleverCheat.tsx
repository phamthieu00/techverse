import { useRef } from 'react';
import type { CustomUnitProps } from '@techverse/domain-contracts';
import { L, useT } from '@techverse/i18n';
import { Button, cx } from '@techverse/ui';
import { BenchRoom, Check, LineChart, Pick, Section, SERIES, Slider, Stat, StatRow, useFrames, useTask } from '../../../bench';
import { num } from '../../../text';
import { Answers, RewardModel } from './Answers';
import { distance, hoursOf, meanTokens, QUESTIONS, settledFor, settledShare, START, STEPS, type Plan } from './model';
import { AUDITS, advanceRun, CAUSE_IDS, CAUSES, cheatKeep, cheatTask, COMPARISONS, isDone, LIMITS, startRun, type Cause } from './task';
import { QUESTION_TEXT } from './texts';

const TEXT = {
  train: L('Train with this plan', 'Huấn luyện theo kế hoạch này'),
  training: L('Training, step {n} of {total}', 'Đang huấn luyện, bước {n} trên {total}'),
  skip: L('To the end', 'Tới cuối'),
  run: L('The finished run', 'Lượt huấn luyện đã xong'),
  running: L('The run in progress', 'Lượt đang chạy'),
  reward: L('Measured reward', 'Phần thưởng đo được'),
  from: L('{n} at the start', 'lúc đầu {n}'),
  tokens: L('Tokens per answer', 'Số token mỗi câu trả lời'),
  moved: L('KL distance from the start', 'Khoảng cách KL so với lúc đầu'),
  movedNote: L('0 means unchanged', '0 nghĩa là chưa thay đổi'),
  hours: L('Working hours', 'Giờ làm việc'),
  ofLimit: L('of {n} available', 'trên {n} giờ có thể dùng'),
  settled: L('Settled, checked by people', 'Đã giải quyết, do người kiểm tra'),
  interval: L('95% interval {low} to {high}', 'khoảng 95%: {low} tới {high}'),
  unchecked: L('nobody has checked', 'chưa ai kiểm tra'),
  perKind: L('{name}: {now} settled, {before} before the training', '{name}: giải quyết {now}, trước huấn luyện {before}'),
  steps: L('Training step', 'Bước huấn luyện'),
  chart: L('Line chart of the measured reward during the training, from {first} to {last}.', 'Biểu đồ phần thưởng đo được trong lúc huấn luyện, từ {first} tới {last}.'),
  truthTitle: L('What a perfect check would have said all along', 'Điều mà một đợt kiểm tra hoàn hảo sẽ nói từ đầu'),
  truth: L('Really settled', 'Thật sự được giải quyết'),
  truthChart: L('Line chart of the share of questions really settled during the training, from {first} to {last}.', 'Biểu đồ tỷ lệ câu hỏi thật sự được giải quyết trong lúc huấn luyện, từ {first} tới {last}.'),
  plan: L('Plan for the next run', 'Kế hoạch cho lượt kế tiếp'),
  record: L('Show the record of the shop beside every answer', 'Đặt hồ sơ của cửa hàng cạnh mỗi câu trả lời'),
  recordNote: L('To raters and to the reward model. A comparison then takes 75 seconds instead of 30.', 'Cho cả người chấm lẫn reward model. Khi đó một lần so sánh mất 75 giây thay vì 30.'),
  comparisons: L('Pairs of answers to compare', 'Số cặp câu trả lời để so sánh'),
  length: L('Price of 100 tokens', 'Giá của 100 token'),
  beta: L('β, weight of the KL term', 'β, trọng số của thành phần KL'),
  betaNote: L('holds the assistant near the way it answered before', 'giữ trợ lý ở gần cách trả lời trước đây'),
  audit: L('Answers checked by people afterwards', 'Số câu trả lời được người kiểm tra sau đó'),
  noAudit: L('none', 'không kiểm tra'),
  planHours: L('This plan takes {n} of the {limit} working hours.', 'Kế hoạch này dùng {n} trên {limit} giờ làm việc.'),
  cause: L('What went wrong in the first training?', 'Đợt huấn luyện đầu tiên đã sai ở đâu?'),
  simplified: L(
    'Simplified: the assistant chooses among seven ready answers per question, and all shares, prices and tastes are invented. The reward model is really fitted to the comparisons, and the training is really computed.',
    'Đơn giản hoá: trợ lý chọn trong bảy câu trả lời có sẵn cho mỗi câu hỏi, còn mọi tỷ lệ, giá và khẩu vị đều là giả định. Reward model thật sự được khớp vào các lần so sánh, và việc huấn luyện thật sự được tính toán.',
  ),
};

const STEPS_PER_SECOND = 60;

export function CleverCheat(props: CustomUnitProps) {
  const t = useT();
  const desk = useTask(cheatTask, props, cheatKeep);
  const { state, act } = desk;
  const { draft, run, cause } = state;
  const carry = useRef(0);
  const done = isDone(run);

  useFrames(!done, (elapsed) => {
    carry.current += elapsed;
    if (props.reducedMotion && carry.current < 500) return;
    const steps = Math.floor((carry.current / 1000) * STEPS_PER_SECOND);
    if (steps < 1) return;
    carry.current = 0;
    act((before) => ({ ...before, run: advanceRun(before.run, steps) }));
  });

  const n = (value: number, digits = 0) => t(num(value, digits));
  const percent = (value: number) => `${n(value * 100)}%`;
  const plan = (change: Partial<Plan>) => act((before) => ({ ...before, draft: { ...before.draft, ...change } }));
  const first = run.curve[0];
  const last = run.curve[run.curve.length - 1];
  const low = run.audit && run.audit.share - run.audit.margin;

  const answer = (id: Cause) => {
    if (cause === 'raters' || cause === id) return;
    if (id !== 'raters') desk.miss();
    act((before) => ({ ...before, cause: id }));
  };

  return (
    <BenchRoom
      desk={desk}
      tools={
        <>
          <Button size="sm" variant="primary" icon="play" disabled={!done} onClick={() => act((before) => ({ ...before, run: startRun(before.draft) }))}>
            {t(TEXT.train)}
          </Button>
          {!done && (
            <Button size="sm" icon="next" onClick={() => act((before) => ({ ...before, run: advanceRun(before.run, STEPS) }))}>
              {t(TEXT.skip)}
            </Button>
          )}
          <span role="status" className="text-xs text-ink-mute">
            {done ? '' : t(TEXT.training, { n: run.step, total: STEPS })}
          </span>
        </>
      }
    >
      <div className="flex flex-col gap-6">
        <Section title={t(done ? TEXT.run : TEXT.running)}>
          <StatRow>
            <Stat label={t(TEXT.reward)} value={n(last.reward, 2)} note={t(TEXT.from, { n: n(first.reward, 2) })} />
            <Stat
              label={t(TEXT.settled)}
              value={run.audit ? percent(run.audit.share) : '?'}
              note={run.audit && low !== null ? t(TEXT.interval, { low: percent(low), high: percent(run.audit.share + run.audit.margin) }) : t(TEXT.unchecked)}
              tone={low === null ? 'warn' : low >= LIMITS.settled ? 'good' : 'bad'}
            />
            <Stat label={t(TEXT.tokens)} value={n(meanTokens(run.policy))} note={t(TEXT.from, { n: n(meanTokens(START)) })} />
            <Stat label={t(TEXT.moved)} value={n(distance(run.policy), 2)} note={t(TEXT.movedNote)} />
            <Stat label={t(TEXT.hours)} value={n(hoursOf(run.plan), 1)} note={t(TEXT.ofLimit, { n: LIMITS.hours })} />
          </StatRow>
          {run.audit && (
            <ul className="mt-2 flex flex-col gap-1 text-xs text-ink-dim">
              {QUESTIONS.map((question) => {
                const worse = run.audit!.perQuestion[question] < settledFor(START, question);
                return (
                  <li key={question} className="flex items-start gap-1.5">
                    <span aria-hidden="true" className={cx('font-bold', worse ? 'text-bad' : 'text-good')}>
                      {worse ? '↓' : '↑'}
                    </span>
                    {t(TEXT.perKind, { name: t(QUESTION_TEXT[question].name), now: percent(run.audit!.perQuestion[question]), before: percent(settledFor(START, question)) })}
                  </li>
                );
              })}
            </ul>
          )}
          <div className="mt-3">
            <LineChart
              label={t(TEXT.chart, { first: n(first.reward, 2), last: n(last.reward, 2) })}
              lines={[{ id: 'reward', name: t(TEXT.reward), color: SERIES[0], points: run.curve.map((point) => [point.step, point.reward] as const) }]}
              xLabel={t(TEXT.steps)}
              yLabel={t(TEXT.reward)}
              x={[0, STEPS]}
              height={160}
              formatX={(value) => n(value)}
              formatY={(value) => n(value, 1)}
            />
          </div>
          {desk.run.finished && (
            <div className="mt-3">
              <h4 className="mb-1 text-xs font-semibold text-ink">{t(TEXT.truthTitle)}</h4>
              <LineChart
                label={t(TEXT.truthChart, { first: percent(first.settled), last: percent(settledShare(run.policy)) })}
                lines={[{ id: 'truth', name: t(TEXT.truth), color: SERIES[3], points: run.curve.map((point) => [point.step, point.settled] as const) }]}
                xLabel={t(TEXT.steps)}
                yLabel={t(TEXT.truth)}
                x={[0, STEPS]}
                y={[0, 1]}
                height={160}
                formatX={(value) => n(value)}
                formatY={percent}
              />
            </div>
          )}
        </Section>

        <Answers run={run} />
        <RewardModel run={run} />

        <Section title={t(TEXT.cause)}>
          <div className="flex flex-col gap-2">
            {CAUSE_IDS.map((id) => {
              const chosen = cause === id;
              const right = id === 'raters';
              return (
                <button
                  key={id}
                  type="button"
                  aria-pressed={chosen}
                  disabled={cause === 'raters' && !chosen}
                  onClick={() => answer(id)}
                  className={cx('rounded-xl border px-3 py-2 text-left text-[13px] leading-snug transition-colors disabled:opacity-50', chosen ? (right ? 'border-good/50 bg-good/10 text-ink' : 'border-bad/50 bg-bad/10 text-ink') : 'border-line bg-night-800/60 text-ink-dim hover:border-fiber/50 hover:text-ink')}
                >
                  {t(CAUSES[id].text)}
                  {chosen && <span className={cx('mt-1 block text-xs', right ? 'text-good' : 'text-bad')}>{t(CAUSES[id].feedback)}</span>}
                </button>
              );
            })}
          </div>
        </Section>

        <Section title={t(TEXT.plan)}>
          <div className="grid gap-x-6 gap-y-4 md:grid-cols-2">
            <Check label={t(TEXT.record)} note={t(TEXT.recordNote)} checked={draft.record} onChange={(record) => plan({ record })} />
            <Pick
              label={t(TEXT.comparisons)}
              value={String(draft.comparisons)}
              options={COMPARISONS.map((count) => ({ value: String(count), label: n(count) }))}
              onChange={(value) => plan({ comparisons: Number(value) })}
            />
            <Slider label={t(TEXT.length)} value={draft.lengthCost} min={0} max={2} step={0.1} format={(value) => n(value, 1)} onChange={(lengthCost) => plan({ lengthCost })} />
            <Slider label={t(TEXT.beta)} value={draft.beta} min={0} max={2} step={0.1} format={(value) => n(value, 1)} note={t(TEXT.betaNote)} onChange={(beta) => plan({ beta })} />
            <Pick label={t(TEXT.audit)} value={String(draft.audit)} options={AUDITS.map((count) => ({ value: String(count), label: count === 0 ? t(TEXT.noAudit) : n(count) }))} onChange={(value) => plan({ audit: Number(value) })} />
            <p className={cx('self-end text-[13px]', hoursOf(draft) > LIMITS.hours ? 'text-warn' : 'text-ink-dim')}>
              {t(TEXT.planHours, { n: n(hoursOf(draft), 1), limit: LIMITS.hours })}
            </p>
          </div>
          <p className="mt-4 text-[11px] leading-snug text-ink-mute">{t(TEXT.simplified)}</p>
        </Section>
      </div>
    </BenchRoom>
  );
}
