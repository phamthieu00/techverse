import { useState } from 'react';
import type { CustomUnitProps } from '@techverse/domain-contracts';
import { L, useT, type LocalizedText } from '@techverse/i18n';
import { Button, cx, RichText, Segmented } from '@techverse/ui';
import { BenchRoom, Choice, Pick, Section, Slider, Stat, StatRow, useTask } from '../../../bench';
import { HELD_OUT, lineOf } from '../gpt/corpus';
import { lookAt, type Look } from '../gpt/look';
import { parameterCount, type Positions } from '../gpt/model';
import { modelOf, type Trainer, type TrainingSpec } from '../gpt/trainer';
import { useTrainer } from '../gpt/useTrainer';
import { Diary, Heads, LossCurves, PhraseBoard, RunButton } from '../gpt/views';
import { useNumbers } from '../numbers';
import { BUDGET, CONTEXTS, GAZE, gflop, HEADS, LAYERS, NEVER, POSITIONS, progress, rateAt, RATES, rebuild, rightCount, TARGET, TINY_KEEP, TINY_TASK, WIDTHS, type TinyState } from './task';

const TEXT = {
  train: L('Train', 'Huấn luyện'),
  again: L('New weights', 'Trọng số mới'),
  pace: L('Pace', 'Nhịp độ'),
  slow: L('Step by step', 'Từng bước'),
  fast: L('Full speed', 'Hết tốc lực'),
  steps: L('Steps', 'Số bước'),
  compute: L('Compute used', 'Đã tính'),
  of: L('of {n} GFLOP', 'trên {n} GFLOP'),
  right: L('Unseen phrases right', 'Cụm chưa thấy viết đúng'),
  wanted: L('{n} of 30 wanted', 'cần {n} trên 30'),
  loss: L('Validation loss', 'Validation loss'),
  nats: L('nats per character', 'nat trên mỗi ký tự'),
  parameters: L('Parameters', 'Số tham số'),
  model: L('The model', 'Mô hình'),
  modelNote: L('A change here starts a new model with fresh weights.', 'Thay đổi ở đây sẽ bắt đầu một mô hình mới với trọng số mới.'),
  context: L('Characters it sees at once', 'Số ký tự thấy cùng lúc'),
  width: L('Width of the stream', 'Độ rộng của stream'),
  heads: L('Heads', 'Số head'),
  layers: L('Blocks', 'Số block'),
  positions: L('Positions', 'Vị trí'),
  schedule: L('The learning rate', 'Learning rate'),
  scheduleNote: L('You may turn these two while it trains.', 'Bạn có thể chỉnh hai thanh này trong lúc huấn luyện.'),
  rate: L('Learning rate', 'Learning rate'),
  cool: L('Cool down to a fifth after', 'Giảm còn một phần năm sau'),
  never: L('never', 'không giảm'),
  curves: L('Loss', 'Loss'),
  spent: L('The budget is spent. You can train on to see what more compute would bring, but the goal needs a leaner plan.', 'Ngân sách đã hết. Bạn có thể huấn luyện tiếp để xem thêm phép tính thì được gì, nhưng mục tiêu cần một kế hoạch tiết kiệm hơn.'),
  phrases: L('Thirty phrases it has never read', 'Ba mươi cụm nó chưa từng đọc'),
  diary: L('What it writes on its own', 'Nó tự viết gì'),
  diaryEmpty: L('Start the training. The first line comes from the untrained model.', 'Hãy bắt đầu huấn luyện. Dòng đầu tiên là của mô hình chưa học gì.'),
  attention: L('Where the heads look', 'Các head nhìn vào đâu'),
  phrase: L('Phrase to read', 'Cụm để đọc'),
  attentionEmpty: L('The maps appear once training has begun.', 'Các bản đồ hiện ra khi việc huấn luyện bắt đầu.'),
  short: L('This model sees only {n} characters at once, so the start of the line is out of its sight.', 'Mô hình này chỉ thấy {n} ký tự cùng lúc, nên phần đầu dòng nằm ngoài tầm nhìn của nó.'),
  pin: L('Pin this head', 'Ghim head này'),
  unpin: L('Unpin', 'Bỏ ghim'),
  pinned: L('Pinned: block {block}, head {head}. Over all thirty phrases it puts {share} of its attention on the thing at that place.', 'Đã ghim: block {block}, head {head}. Tính trên cả ba mươi cụm, nó đặt {share} attention lên đồ vật tại chỗ đó.'),
  notYet: L('That is not enough. Another head may do this job, or the model has not divided the work yet.', 'Chưa đủ. Có thể một head khác làm việc này, hoặc mô hình chưa phân chia công việc.'),
  measured: L('It will be measured at the next check, every 25 steps.', 'Nó sẽ được đo ở lần kiểm tra kế tiếp, cứ 25 bước một lần.'),
  past: L('Earlier runs', 'Các lần chạy trước'),
  pastHead: [L('Model', 'Mô hình'), L('Rate', 'Rate'), L('GFLOP', 'GFLOP'), L('Right', 'Đúng'), L('Loss', 'Loss')],
  pastModel: L('sees {context}, width {width}, {heads} heads, {layers} blocks, {positions}', 'thấy {context}, rộng {width}, {heads} head, {layers} block, {positions}'),
};

const POSITION: Record<Positions, LocalizedText> = { none: L('none', 'không có'), learned: L('learned', 'học được'), rotary: L('rotary', 'xoay (RoPE)') };

/** Six phrases of different length to look at. */
const PROBES = [3, 0, 15, 10, 18, 27].map((index) => HELD_OUT[index]);
const probeText = (index: number) => `\n${lineOf(PROBES[index])}\n`;
/** The space after the equals sign of the first phrase. */
const FIRST_ROW = 1 + PROBES[0].english.length + 2;

const numbers = (values: readonly number[]) => values.map((value) => ({ value: String(value), label: String(value) }));

export function TinyGpt({ unit, onComplete }: CustomUnitProps) {
  const t = useT();
  const { n, exact, percent } = useNumbers();
  const desk = useTask(TINY_TASK, { unit, onComplete }, TINY_KEEP);
  const { state, act } = desk;
  const { spec, report, running } = state;
  const [probe, setProbe] = useState(0);
  const [look, setLook] = useState<{ run: number; look: Look } | null>(null);
  const [head, setHead] = useState(3);
  const [row, setRow] = useState(FIRST_ROW);

  const observe = (trainer: Trainer, index: number) => setLook({ run: state.run, look: lookAt(trainer.gpt, probeText(index)) });
  const trainers = useTrainer({
    id: String(state.run),
    spec,
    running,
    slow: state.slow,
    rate: (now) => rateAt(state, now),
    onProgress: (now) => {
      act((before) => progress(before, state.run, now.report));
      observe(now, probe);
    },
  });

  const restart = () => {
    trainers.forget();
    setLook(null);
    desk.restart();
  };
  const build = (change: Partial<TrainingSpec>) => act((before) => rebuild(before, change));
  const set = (change: Partial<TinyState>) => act((before) => ({ ...before, ...change }));
  const used = gflop(report);
  const right = rightCount(report);
  const seen = look?.run === state.run ? look.look : null;
  const heads = spec.heads * spec.layers;
  const shown = Math.min(head, heads - 1);
  const gaze = state.pin === null ? undefined : report.check?.gaze[state.pin];
  const place = (index: number) => ({ block: Math.floor(index / spec.heads) + 1, head: (index % spec.heads) + 1 });

  return (
    <BenchRoom
      desk={{ ...desk, restart }}
      tools={
        <>
          <RunButton running={running} start={t(TEXT.train)} onClick={() => set({ running: !running })} />
          <Button size="sm" variant="ghost" icon="restart" disabled={report.step === 0} onClick={() => build({})}>
            {t(TEXT.again)}
          </Button>
          <Segmented
            size="sm"
            label={t(TEXT.pace)}
            value={state.slow ? 'slow' : 'fast'}
            onChange={(value) => set({ slow: value === 'slow' })}
            options={[
              { value: 'slow', label: t(TEXT.slow) },
              { value: 'fast', label: t(TEXT.fast) },
            ]}
          />
        </>
      }
    >
      <div className="flex min-w-0 flex-col gap-6">
        <StatRow>
          <Stat label={t(TEXT.right)} value={`${right} / 30`} note={t(TEXT.wanted, { n: TARGET })} tone={right >= TARGET ? 'good' : 'plain'} />
          <Stat label={t(TEXT.compute)} value={n(used, 1)} note={t(TEXT.of, { n: BUDGET })} tone={used > BUDGET ? 'bad' : used > BUDGET * 0.8 ? 'warn' : 'plain'} />
          <Stat label={t(TEXT.loss)} value={report.validation.length > 0 ? n(report.validation[report.validation.length - 1][1], 3) : '–'} note={t(TEXT.nats)} />
          <Stat label={t(TEXT.steps)} value={n(report.step)} />
          <Stat label={t(TEXT.parameters)} value={n(parameterCount(modelOf(spec)))} />
        </StatRow>

        <div className="grid gap-6 lg:grid-cols-2">
          <Section title={t(TEXT.model)}>
            <div className="grid gap-3">
              <div className="grid grid-cols-2 gap-3">
                <Choice label={t(TEXT.context)} value={String(spec.context)} options={numbers(CONTEXTS)} onChange={(value) => build({ context: Number(value) as TrainingSpec['context'] })} />
                <Choice label={t(TEXT.width)} value={String(spec.width)} options={numbers(WIDTHS)} onChange={(value) => build({ width: Number(value) })} />
                <Choice label={t(TEXT.heads)} value={String(spec.heads)} options={numbers(HEADS)} onChange={(value) => build({ heads: Number(value) })} />
                <Choice label={t(TEXT.layers)} value={String(spec.layers)} options={numbers(LAYERS)} onChange={(value) => build({ layers: Number(value) })} />
              </div>
              <Choice label={t(TEXT.positions)} value={spec.positions} options={POSITIONS.map((value) => ({ value, label: t(POSITION[value]) }))} onChange={(positions) => build({ positions })} note={t(TEXT.modelNote)} />
            </div>
          </Section>
          <Section title={t(TEXT.schedule)}>
            <div className="grid gap-3">
              <Slider label={t(TEXT.rate)} value={RATES.findIndex((rate) => rate === state.rate)} min={0} max={RATES.length - 1} step={1} format={(index) => exact(RATES[index])} onChange={(index) => set({ rate: RATES[index] })} />
              <Slider label={t(TEXT.cool)} value={state.coolAt} min={2} max={NEVER} step={1} format={(value) => (value === NEVER ? t(TEXT.never) : `${value} GFLOP`)} onChange={(coolAt) => set({ coolAt })} note={t(TEXT.scheduleNote)} />
            </div>
          </Section>
        </div>

        <Section title={t(TEXT.curves)}>
          <LossCurves report={report} />
          {used > BUDGET && <p className="mt-2 text-[13px] text-warn">{t(TEXT.spent)}</p>}
        </Section>

        <Section title={t(TEXT.phrases)}>
          <PhraseBoard right={report.check?.right} />
        </Section>

        <Section title={t(TEXT.diary)}>{report.samples.length > 0 ? <Diary samples={report.samples} /> : <p className="text-[13px] text-ink-mute">{t(TEXT.diaryEmpty)}</p>}</Section>

        <Section
          title={t(TEXT.attention)}
          aside={
            seen && (
              <Button size="sm" icon="flag" aria-pressed={state.pin === shown} onClick={() => set({ pin: state.pin === shown ? null : shown })}>
                {t(state.pin === shown ? TEXT.unpin : TEXT.pin)}
              </Button>
            )
          }
        >
          {seen ? (
            <div className="flex flex-col gap-3">
              <div className="max-w-[320px]">
                <Pick
                  label={t(TEXT.phrase)}
                  value={String(probe)}
                  options={PROBES.map((phrase, index) => ({ value: String(index), label: lineOf(phrase) }))}
                  onChange={(value) => {
                    setProbe(Number(value));
                    const now = trainers.find(String(state.run));
                    if (now) observe(now, Number(value));
                  }}
                  note={seen.letters.length < probeText(probe).length ? t(TEXT.short, { n: spec.context }) : undefined}
                />
              </div>
              <Heads look={seen} heads={spec.heads} selected={shown} onSelect={setHead} row={row} onRow={setRow} />
              {state.pin !== null && (
                <p aria-live="polite" className={cx('rounded-xl border px-3 py-2 text-[13px]', (gaze?.thing ?? 0) >= GAZE ? 'border-good/40 bg-good/10 text-ink' : 'border-warn/40 bg-warn/10 text-ink-dim')}>
                  {gaze ? <RichText text={`${t(TEXT.pinned, { ...place(state.pin), share: percent(gaze.thing) })}${gaze.thing >= GAZE ? '' : ` ${t(TEXT.notYet)}`}`} /> : t(TEXT.measured)}
                </p>
              )}
            </div>
          ) : (
            <p className="text-[13px] text-ink-mute">{t(TEXT.attentionEmpty)}</p>
          )}
        </Section>

        {state.past.length > 0 && (
          <Section title={t(TEXT.past)}>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[460px] text-left text-xs">
                <thead className="text-ink-mute">
                  <tr>
                    {TEXT.pastHead.map((cell) => (
                      <th key={cell.en} className="py-1 pr-3 font-normal">
                        {t(cell)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="text-ink-dim">
                  {state.past.map((run, index) => (
                    <tr key={index} className="border-t border-line/60">
                      <td className="py-1 pr-3">{t(TEXT.pastModel, { context: run.spec.context, width: run.spec.width, heads: run.spec.heads, layers: run.spec.layers, positions: t(POSITION[run.spec.positions]) })}</td>
                      <td className="py-1 pr-3 font-mono whitespace-nowrap">
                        {exact(run.rate)}
                        {run.coolAt < NEVER && ` ↓${run.coolAt}`}
                      </td>
                      <td className="py-1 pr-3 font-mono">{n(run.gflop, 1)}</td>
                      <td className="py-1 pr-3 font-mono">{run.right}/30</td>
                      <td className="py-1 font-mono">{n(run.validation, 3)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Section>
        )}
      </div>
    </BenchRoom>
  );
}
