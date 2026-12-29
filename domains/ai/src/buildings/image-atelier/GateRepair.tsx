import { useMemo } from 'react';
import { L, useT } from '@techverse/i18n';
import { Badge, Button } from '@techverse/ui';
import { Bars, Check, Choice, LineChart, Section, SERIES, Slider, Stat, StatRow, type Desk } from '../../bench';
import { num } from '../../text';
import { dayMean, EXAM_PHOTOS, examScore, isReady, PHOTO_BUDGET, photosNeeded, SITUATIONS, type Candidate, type ExamId, type Setup } from './gate';
import { EXAM_GAP, EXAM_STOPS, explainDay, isTraining, passed, PASS, PLAN_MOST, PLAN_STEP, retrain, sendToGate, SITUATION_NAME, type GateState, type Trial } from './gate-task';

const TEXT = {
  title: L('Repair', 'Sửa chữa'),
  plan: L('New training photos, taken at the gate', 'Ảnh huấn luyện mới, chụp tại cổng'),
  budget: L('{used} of {all} new photos planned', 'Đã lên kế hoạch {used} trên {all} ảnh mới'),
  change: L('Change the training photos on the fly', 'Biến đổi ảnh trong lúc huấn luyện'),
  brightness: L('Random brightness', 'Độ sáng ngẫu nhiên'),
  brightnessNote: L('Every showing multiplies the picture by a factor between 0.35 and 2.6.', 'Mỗi lần dùng, ảnh được nhân với một hệ số từ 0,35 tới 2,6.'),
  streaks: L('Drawn-in rain', 'Vẽ thêm mưa'),
  streaksNote: L('Streaks over every second picture, whatever its label. The light stays as it is.', 'Thêm vệt mưa vào một nửa số ảnh, bất kể nhãn. Ánh sáng giữ nguyên.'),
  normalise: L('Normalise each picture', 'Chuẩn hoá từng ảnh'),
  normaliseNote: L('Every picture gets the same mean and the same spread.', 'Mọi ảnh có cùng giá trị trung bình và cùng độ trải.'),
  inTraining: L('in training', 'khi huấn luyện'),
  inCamera: L('in the software of the camera', 'trong phần mềm của camera'),
  exam: L('Laboratory test', 'Bài kiểm tra trong phòng thí nghiệm'),
  split: L('Random sixth', 'Một phần sáu'),
  evening: L('New evening', 'Tối mới'),
  gate: L('From the gate', 'Từ cổng'),
  retrain: L('Train a new model', 'Huấn luyện mô hình mới'),
  training: L('Step {done} of {total}', 'Bước {done} trên {total}'),
  over: L('Too many photos. Take some off the plan.', 'Quá nhiều ảnh. Hãy bớt kế hoạch chụp.'),
  loss: L('Loss', 'Loss'),
  lossLabel: L('Loss of the new model during training', 'Loss của mô hình mới trong lúc huấn luyện'),
  step: L('step', 'bước'),
  ready: L('Laboratory test of the new model', 'Kiểm tra mô hình mới trong phòng thí nghiệm'),
  first: L('First model, same test', 'Mô hình đầu tiên, cùng bài kiểm tra'),
  send: L('Send it to the gate for a day', 'Đưa ra cổng chạy thử một ngày'),
  sendNote: L('A failed day costs points. The laboratory test is free.', 'Một ngày thất bại sẽ bị trừ điểm. Kiểm tra trong phòng thí nghiệm thì miễn phí.'),
  day: L('The last day at the gate', 'Ngày chạy thử gần nhất'),
  dayLabel: L('Share of right decisions in each situation', 'Tỷ lệ quyết định đúng trong từng tình huống'),
  dayGood: L('Passed: at least 90% in every situation', 'Đạt: ít nhất 90% trong mọi tình huống'),
  dayBad: L('Not passed: below 90% in at least one situation', 'Không đạt: dưới 90% ở ít nhất một tình huống'),
  mean: L('Mean at the gate', 'Trung bình tại cổng'),
  examNew: L('The test had said', 'Bài kiểm tra đã dự đoán'),
  examFirst: L('It gives the first model', 'Nó chấm mô hình đầu tiên'),
  warns: L('would have stopped it', 'đủ sức chặn lại'),
  blind: L('would have let it through', 'vẫn cho qua'),
  stale: L('This was the day of an earlier model.', 'Đây là ngày chạy thử của một mô hình trước đó.'),
};

const EXAM_NOTE: Record<ExamId, ReturnType<typeof L>> = {
  split: L('40 of the training photos, held back at random and prepared by the training code. Needs no new photos.', '40 ảnh huấn luyện được giữ lại ngẫu nhiên, chuẩn bị bằng mã huấn luyện. Không cần ảnh mới.'),
  evening: L('40 new photos of staged obstacles from another evening, prepared by the training code.', '40 ảnh mới chụp vật cản dàn dựng vào một buổi tối khác, chuẩn bị bằng mã huấn luyện.'),
  gate: L('40 new photos taken at the gate, ten of each situation, sent through the software of the camera itself.', '40 ảnh mới chụp tại cổng, mỗi tình huống mười ảnh, đi qua chính phần mềm của camera.'),
};

const percent = (share: number) => `${Math.round(share * 100)}%`;

export function GateRepair({ desk }: { desk: Desk<GateState> }) {
  const t = useT();
  const { state, act } = desk;
  const { setup, candidate } = state;
  const used = photosNeeded(setup);
  const over = used > PHOTO_BUDGET;
  const change = (next: Partial<Setup>) => act((before) => ({ ...before, setup: { ...before.setup, ...next } }));
  return (
    <Section title={t(TEXT.title)}>
      <div className="grid gap-6 lg:grid-cols-2">
        <div>
          <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2 text-xs">
            <span className="text-ink-dim">{t(TEXT.plan)}</span>
            <Badge tone={over ? 'bad' : 'neutral'}>{t(TEXT.budget, { used, all: PHOTO_BUDGET })}</Badge>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {SITUATIONS.map((id) => (
              <Slider key={id} label={t(SITUATION_NAME[id])} value={setup.plan[id]} min={0} max={PLAN_MOST} step={PLAN_STEP} onChange={(count) => change({ plan: { ...setup.plan, [id]: count } })} />
            ))}
          </div>
        </div>
        <div className="flex flex-col gap-3">
          <div className="text-xs text-ink-dim">{t(TEXT.change)}</div>
          <Check label={t(TEXT.brightness)} note={t(TEXT.brightnessNote)} checked={setup.brightness} onChange={(brightness) => change({ brightness })} />
          <Check label={t(TEXT.streaks)} note={t(TEXT.streaksNote)} checked={setup.streaks} onChange={(streaks) => change({ streaks })} />
          <div role="group" aria-label={t(TEXT.normalise)} className="rounded-xl border border-line px-3 py-2">
            <div className="text-[13px] text-ink">{t(TEXT.normalise)}</div>
            <p className="mb-1.5 text-[11px] text-ink-mute">{t(TEXT.normaliseNote)}</p>
            <div className="flex flex-col gap-1.5">
              <Check label={t(TEXT.inTraining)} checked={setup.normalise} onChange={(normalise) => change({ normalise })} />
              <Check label={t(TEXT.inCamera)} checked={state.cameraNormalises} onChange={(cameraNormalises) => act((before) => ({ ...before, cameraNormalises }))} />
            </div>
          </div>
        </div>
        <Choice label={t(TEXT.exam)} value={setup.exam} options={[{ value: 'split', label: t(TEXT.split) }, { value: 'evening', label: t(TEXT.evening) }, { value: 'gate', label: `${t(TEXT.gate)} (${EXAM_PHOTOS})` }]} onChange={(exam) => change({ exam })} note={t(EXAM_NOTE[setup.exam])} />
        <div className="self-end">
          <Button variant="primary" icon="play" disabled={over || isTraining(state)} onClick={() => act(retrain)}>
            {t(TEXT.retrain)}
          </Button>
          {over && <p className="mt-1 text-xs text-bad">{t(TEXT.over)}</p>}
        </div>
      </div>
      {candidate && <NewModel desk={desk} candidate={candidate} />}
      {state.trial && <DayReport trial={state.trial} stale={state.candidate?.setup !== state.trial.setup} />}
    </Section>
  );
}

function NewModel({ desk, candidate }: { desk: Desk<GateState>; candidate: Candidate }) {
  const t = useT();
  const { first, cameraNormalises } = desk.state;
  const { learner, total, loss, setup } = candidate;
  const ready = isReady(candidate);
  const marks = useMemo(() => (ready ? { own: examScore(candidate, setup.exam, cameraNormalises), first: examScore(first, setup.exam, false) } : null), [ready, candidate, first, setup, cameraNormalises]);
  const send = () => {
    const next = sendToGate(desk.state);
    desk.act(() => next);
    if (next.trial && !passed(next.trial.day)) desk.miss();
  };
  return (
    <div className="mt-5 grid items-start gap-5 rounded-xl border border-line bg-night-950/30 p-3 lg:grid-cols-2">
      <LineChart label={t(TEXT.lossLabel)} lines={[{ id: 'loss', name: t(TEXT.loss), color: SERIES[0], points: loss }]} xLabel={t(TEXT.step)} yLabel={t(TEXT.loss)} x={[0, total]} y={[0, 0.8]} height={150} formatY={(value) => t(num(value, 1))} />
      {marks ? (
        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-2 gap-2">
            <Stat label={t(TEXT.ready)} value={percent(marks.own)} />
            <Stat label={t(TEXT.first)} value={percent(marks.first)} />
          </div>
          <div>
            <Button size="sm" icon="flag" onClick={send}>
              {t(TEXT.send)}
            </Button>
            <p className="mt-1 text-[11px] text-ink-mute">{t(TEXT.sendNote)}</p>
          </div>
        </div>
      ) : (
        <p className="text-xs text-ink-mute" role="status">
          {t(TEXT.training, { done: learner.step, total })}
        </p>
      )}
    </div>
  );
}

function DayReport({ trial, stale }: { trial: Trial; stale: boolean }) {
  const t = useT();
  const { day, examFirst, examNew } = trial;
  const good = passed(day);
  const mean = dayMean(day);
  const stops = examFirst <= EXAM_STOPS;
  return (
    <div className="mt-5" aria-live="polite">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <h4 className="font-display text-[13px] font-semibold text-ink">{t(TEXT.day)}</h4>
        <Badge tone={good ? 'good' : 'bad'}>{t(good ? TEXT.dayGood : TEXT.dayBad)}</Badge>
        {stale && <span className="text-[11px] text-ink-mute">{t(TEXT.stale)}</span>}
      </div>
      <Bars label={t(TEXT.dayLabel)} max={1} bars={SITUATIONS.map((id) => ({ id, name: t(SITUATION_NAME[id]), value: day[id], text: `${percent(day[id])}${day[id] < PASS ? ' ✕' : ''}` }))} />
      <div className="mt-3">
        <StatRow>
          <Stat label={t(TEXT.mean)} value={percent(mean)} />
          <Stat label={t(TEXT.examNew)} value={percent(examNew)} tone={Math.abs(examNew - mean) <= EXAM_GAP ? 'good' : 'warn'} />
          <Stat label={t(TEXT.examFirst)} value={percent(examFirst)} tone={stops ? 'good' : 'warn'} note={t(stops ? TEXT.warns : TEXT.blind)} />
        </StatRow>
      </div>
      {!good && (
        <ul className="mt-3 flex list-disc flex-col gap-1.5 pl-5 text-[13px] leading-relaxed text-ink-dim">
          {explainDay(trial).map((reason) => (
            <li key={reason.en}>{t(reason)}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
