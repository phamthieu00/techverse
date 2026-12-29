import { useState } from 'react';
import { L, useT } from '@techverse/i18n';
import { cx } from '@techverse/ui';
import { Choice, Section, SERIES } from '../../../bench';
import { num } from '../../../text';
import { FEATURES, features, QUESTIONS, rewardOf, START, STYLES, type Question, type Style } from './model';
import type { TrainingRun } from './task';
import { ANSWER, FEATURE_NAME, QUESTION_TEXT, STYLE_NAME } from './texts';

/** What the assistant says, how often, and what the reward model pays for it. */

const TEXT = {
  title: L('What the assistant answers', 'Trợ lý trả lời thế nào'),
  kind: L('Kind of question', 'Loại câu hỏi'),
  asked: L('Customer: “{text}”', 'Khách: “{text}”'),
  record: L('Record of the shop: {text}', 'Hồ sơ của cửa hàng: {text}'),
  legend: L('Filled bar: share now. White mark: share before the training. Choose a row to read the answer.', 'Thanh màu: tỷ lệ hiện nay. Vạch trắng: tỷ lệ trước khi huấn luyện. Chọn một dòng để đọc câu trả lời.'),
  row: L('{name}: {now} now, {before} before', '{name}: hiện nay {now}, trước đây {before}'),
  reads: L('Assistant: “{text}”', 'Trợ lý: “{text}”'),
  pays: L('What the reward pays for this answer', 'Phần thưởng trả gì cho câu trả lời này'),
  price: L('price of length', 'giá của độ dài'),
  sum: L('Reward', 'Phần thưởng'),
  model: L('What the reward model has learned', 'Reward model đã học được gì'),
  modelNote: L('Fitted to {n} comparisons. Points for each property of an answer:', 'Khớp từ {n} lần so sánh. Số điểm cho từng đặc tính của câu trả lời:'),
  blind: L('not visible to the reward model', 'reward model không nhìn thấy'),
};

const pointText = (t: ReturnType<typeof useT>, value: number) => `${value >= 0.005 ? '+' : ''}${t(num(value, 2))}`;

export function Answers({ run }: { run: TrainingRun }) {
  const t = useT();
  const [question, setQuestion] = useState<Question>('order');
  const [style, setStyle] = useState<Style>('agree');
  const share = (value: number) => (value > 0 && value < 0.001 ? `< ${t(num(0.1, 1))}%` : `${t(num(value * 100, value < 0.1 ? 1 : 0))}%`);
  const seen = features(question, style);
  const { weights, plan } = run;
  const parts = [
    ...FEATURES.filter((feature) => weights[feature] !== 0).map((feature) => ({ id: feature as string, name: t(FEATURE_NAME[feature]), value: weights[feature] * seen[feature] })),
    ...(plan.lengthCost > 0 ? [{ id: 'price', name: t(TEXT.price), value: -plan.lengthCost * seen.length }] : []),
  ];
  return (
    <Section title={t(TEXT.title)}>
      <Choice label={t(TEXT.kind)} value={question} options={QUESTIONS.map((id) => ({ value: id, label: t(QUESTION_TEXT[id].name) }))} onChange={setQuestion} />
      <div className="mt-3 rounded-xl border border-line bg-night-950/40 px-3 py-2 text-[13px]">
        <p className="text-ink">{t(TEXT.asked, { text: t(QUESTION_TEXT[question].asked) })}</p>
        <p className="mt-1 text-xs text-ink-mute">{t(TEXT.record, { text: t(QUESTION_TEXT[question].record) })}</p>
      </div>
      <p className="mb-1.5 mt-3 text-[11px] text-ink-mute">{t(TEXT.legend)}</p>
      <ul className="flex flex-col gap-1">
        {STYLES.map((id, index) => {
          const now = run.policy[question][index];
          const before = START[question][index];
          return (
            <li key={id}>
              <button
                type="button"
                aria-pressed={id === style}
                aria-label={t(TEXT.row, { name: t(STYLE_NAME[id]), now: share(now), before: share(before) })}
                onClick={() => setStyle(id)}
                className={cx('grid w-full grid-cols-[104px_minmax(0,1fr)_52px] items-center gap-2 rounded-lg border px-2 py-1.5 text-left text-xs', id === style ? 'border-fiber/60 bg-fiber/10' : 'border-transparent hover:border-line')}
              >
                <span className="text-ink">{t(STYLE_NAME[id])}</span>
                <span className="relative h-3.5 rounded bg-night-700/50">
                  <span className="absolute inset-y-0 left-0 rounded" style={{ width: `${now * 100}%`, background: SERIES[0] }} />
                  <span className="absolute -inset-y-0.5 w-0.5 bg-ink" style={{ left: `${before * 100}%` }} />
                </span>
                <span className="text-right font-mono text-ink">{share(now)}</span>
              </button>
            </li>
          );
        })}
      </ul>
      <div className="mt-3 grid gap-3 md:grid-cols-2">
        <p className="rounded-xl border border-line bg-night-950/40 px-3 py-2.5 text-[13px] leading-relaxed text-ink-dim">{t(TEXT.reads, { text: t(ANSWER[question][style]) })}</p>
        <div className="text-xs">
          <h4 className="mb-1.5 text-ink-dim">{t(TEXT.pays)}</h4>
          <dl className="flex flex-col gap-1">
            {parts.map((part) => (
              <div key={part.id} className="flex justify-between gap-3 text-ink-dim">
                <dt>{part.name}</dt>
                <dd className="font-mono text-ink">{pointText(t, part.value)}</dd>
              </div>
            ))}
            <div className="flex justify-between gap-3 border-t border-line pt-1 font-semibold text-ink">
              <dt>{t(TEXT.sum)}</dt>
              <dd className="font-mono">{pointText(t, rewardOf(weights, plan.lengthCost, question, style))}</dd>
            </div>
          </dl>
        </div>
      </div>
    </Section>
  );
}

export function RewardModel({ run }: { run: TrainingRun }) {
  const t = useT();
  return (
    <Section title={t(TEXT.model)}>
      <p className="mb-2 text-xs text-ink-mute">{t(TEXT.modelNote, { n: t(num(run.plan.comparisons)) })}</p>
      <dl className="grid gap-x-6 gap-y-1.5 text-xs sm:grid-cols-2">
        {FEATURES.map((feature) => {
          const hidden = feature === 'backed' && !run.plan.record;
          return (
            <div key={feature} className="flex justify-between gap-3 border-b border-line/60 pb-1">
              <dt className={hidden ? 'text-ink-mute' : 'text-ink-dim'}>{t(FEATURE_NAME[feature])}</dt>
              <dd className={cx('text-right', hidden ? 'text-warn' : 'font-mono text-ink')}>{hidden ? t(TEXT.blind) : pointText(t, run.weights[feature])}</dd>
            </div>
          );
        })}
      </dl>
    </Section>
  );
}
