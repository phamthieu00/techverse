import { useMemo, useState } from 'react';
import type { CustomUnitProps } from '@techverse/domain-contracts';
import { L, useT } from '@techverse/i18n';
import { Badge, Button, IconButton } from '@techverse/ui';
import { Bars, BenchRoom, Check, Choice, LineChart, Pick, Section, SERIES, Slider, Stat, StatRow, useFrames, useTask } from '../../bench';
import { num } from '../../text';
import { batchAt, insides, NETS, nudge, offCentre, read, saliency, type Training } from './classifier';
import { beginRun, classifierTask, continueRun, GOALS, isMoved, keepClassifier, STEP_CHOICES, type ClassifierState } from './classifier-task';
import { brush, drawGlyph, GLYPH_NAME, GLYPHS, PLAIN, SIZE, type Glyph, type Point } from './glyphs';
import { blank } from './image';
import { Picture } from './Picture';
import { PixelPad } from './PixelPad';

const TEXT = {
  train: L('Train', 'Huấn luyện'),
  again: L('Train again', 'Huấn luyện lại'),
  steps: L('Step {done} of {total}', 'Bước {done} trên {total}'),
  settings: L('Training', 'Huấn luyện'),
  model: L('Model', 'Mô hình'),
  linear: L('Linear', 'Tuyến tính'),
  cnn: L('CNN', 'CNN'),
  size: L('{count} weights and biases', '{count} trọng số và bias'),
  shift: L('Shift training pictures by up to', 'Dời ảnh huấn luyện tối đa'),
  pixels: L('{n} px', '{n} px'),
  mirror: L('Mirror every second training picture', 'Lật gương một nửa số ảnh huấn luyện'),
  length: L('Length of training, in steps of 16 pictures', 'Độ dài huấn luyện, tính theo bước 16 ảnh'),
  batch: L('What the model is shown next', 'Những gì mô hình sắp được xem'),
  batchNote: L('Label under each picture, exactly as training uses it', 'Nhãn dưới mỗi ảnh, đúng như khi huấn luyện'),
  loss: L('Loss', 'Loss'),
  step: L('step', 'bước'),
  lossLabel: L('Loss over the training steps, now {value}', 'Loss qua các bước huấn luyện, hiện là {value}'),
  exams: L('Two exams with new signs', 'Hai bài kiểm tra với ký hiệu mới'),
  centred: L('In the middle', 'Nằm ở giữa'),
  moved: L('Moved by 2 to 4 pixels', 'Lệch 2 tới 4 pixel'),
  weakest: L('Weakest sign, moved', 'Ký hiệu yếu nhất khi lệch'),
  per: L('Moved signs, one by one', 'Từng ký hiệu khi lệch chỗ'),
  untrained: L('Nothing trained yet.', 'Chưa huấn luyện gì.'),
  trainedWith: L('This model: {model}, shift {shift}, {mirror}', 'Mô hình này: {model}, dời {shift}, {mirror}'),
  mirrored: L('mirrored', 'có lật gương'),
  notMirrored: L('not mirrored', 'không lật gương'),
  yours: L('Your drawing', 'Hình bạn vẽ'),
  pad: L('Pad of 16×16 pixels for your sign', 'Bảng vẽ 16×16 pixel cho ký hiệu của bạn'),
  meant: L('I mean', 'Tôi định vẽ'),
  sample: L('Put this sign on the pad', 'Đặt ký hiệu này lên bảng'),
  clear: L('Clear', 'Xoá'),
  eraser: L('Eraser', 'Tẩy'),
  left: L('Move left', 'Dời sang trái'),
  right: L('Move right', 'Dời sang phải'),
  up: L('Move up', 'Dời lên'),
  down: L('Move down', 'Dời xuống'),
  offset: L('{dx} px across, {dy} px down from the middle', 'Lệch {dx} px ngang, {dy} px dọc so với tâm'),
  reading: L('The model reads: {glyph}', 'Mô hình đọc: {glyph}'),
  agrees: L('as you meant it', 'đúng ý bạn'),
  differs: L('you meant: {glyph}', 'bạn định vẽ: {glyph}'),
  away: L('away from the middle', 'lệch khỏi tâm'),
  empty: L('Draw a sign first.', 'Hãy vẽ một ký hiệu trước.'),
  bars: L('Probability of each sign', 'Xác suất của từng ký hiệu'),
  inside: L('What it looks at', 'Nó nhìn vào đâu'),
  saliency: L('Pixels for and against the answer', 'Pixel ủng hộ và phản đối câu trả lời'),
  saliencyNote: L('Blue ink speaks for the answer, pink ink against it.', 'Nét màu xanh ủng hộ câu trả lời, nét màu hồng phản đối.'),
  maps: L('The six feature maps of layer 1 for your drawing', 'Sáu feature map của lớp 1 với hình bạn vẽ'),
  templates: L('The six templates of the linear model', 'Sáu khuôn mẫu của mô hình tuyến tính'),
  mapN: L('Feature map {n}', 'Feature map {n}'),
  ink: L('ink {value}', 'mực {value}'),
};

/** Two batches a frame: about 5 ms on a laptop, and a full run in a few seconds. */
const BATCHES_PER_FRAME = 2;

const percent = (share: number) => `${Math.round(share * 100)}%`;

export function GlyphClassifier(props: CustomUnitProps) {
  const t = useT();
  const desk = useTask(classifierTask, props, keepClassifier);
  const { state, act } = desk;
  const { training, running } = state;
  useFrames(running, () => act((before) => continueRun(before, BATCHES_PER_FRAME)));

  return (
    <BenchRoom
      desk={desk}
      tools={
        <>
          <Button size="sm" variant="primary" icon="play" disabled={running} onClick={() => act(beginRun)}>
            {t(training ? TEXT.again : TEXT.train)}
          </Button>
          {training && (
            <span className="text-xs text-ink-mute" role="status">
              {t(TEXT.steps, { done: training.learner.step, total: training.total })}
            </span>
          )}
        </>
      }
    >
      <div className="grid gap-5 lg:grid-cols-2">
        <Settings state={state} act={act} />
        <Results training={training} />
      </div>
      <Drawing state={state} act={act} />
    </BenchRoom>
  );
}

interface PartProps {
  state: ClassifierState;
  act: (change: (state: ClassifierState) => ClassifierState) => void;
}

function Settings({ state, act }: PartProps) {
  const t = useT();
  const { model, how, steps, training, running } = state;
  const next = useMemo(() => batchAt(running && training ? training.learner.step : 0, how).slice(0, 8), [how, running, training]);
  return (
    <Section title={t(TEXT.settings)}>
      <div className="flex flex-col gap-3">
        <Choice label={t(TEXT.model)} value={model} options={[{ value: 'linear', label: t(TEXT.linear) }, { value: 'cnn', label: t(TEXT.cnn) }]} onChange={(value) => act((before) => ({ ...before, model: value }))} note={t(TEXT.size, { count: t(num(NETS[model].count)) })} />
        <Slider label={t(TEXT.shift)} value={how.shift} min={0} max={4} step={1} format={(n) => t(TEXT.pixels, { n })} onChange={(shift) => act((before) => ({ ...before, how: { ...before.how, shift } }))} />
        <Check label={t(TEXT.mirror)} checked={how.mirror} onChange={(mirror) => act((before) => ({ ...before, how: { ...before.how, mirror } }))} />
        <Choice label={t(TEXT.length)} value={String(steps)} options={STEP_CHOICES.map((value) => ({ value: String(value), label: String(value) }))} onChange={(value) => act((before) => ({ ...before, steps: Number(value) }))} />
        <div>
          <div className="mb-1 text-xs text-ink-dim">{t(TEXT.batch)}</div>
          <ul className="grid grid-cols-4 gap-2 sm:grid-cols-8 lg:grid-cols-4 xl:grid-cols-8">
            {next.map(({ x, label }, i) => (
              <li key={i} className="min-w-0 text-center text-[10px] leading-tight text-ink-mute">
                <Picture img={{ w: SIZE, h: SIZE, data: x }} label={t(GLYPH_NAME[GLYPHS[label]])} className="mb-0.5 w-full rounded" />
                <span aria-hidden="true">{t(GLYPH_NAME[GLYPHS[label]])}</span>
              </li>
            ))}
          </ul>
          <p className="mt-1 text-[11px] text-ink-mute">{t(TEXT.batchNote)}</p>
        </div>
      </div>
    </Section>
  );
}

function Results({ training }: { training: Training | null }) {
  const t = useT();
  if (!training) {
    return (
      <Section title={t(TEXT.exams)}>
        <p className="text-[13px] text-ink-mute">{t(TEXT.untrained)}</p>
      </Section>
    );
  }
  const { loss, total, score, how, model } = training;
  const now = loss.at(-1)?.[1] ?? 0;
  const tone = (value: number, wanted: number) => (value >= wanted ? 'good' : 'warn');
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <LineChart label={t(TEXT.lossLabel, { value: t(num(now, 2)) })} lines={[{ id: 'loss', name: t(TEXT.loss), color: SERIES[0], points: loss }]} xLabel={t(TEXT.step)} yLabel={t(TEXT.loss)} x={[0, total]} y={[0, 2]} height={150} formatY={(value) => t(num(value, 1))} />
      <Section title={t(TEXT.exams)}>
        <p className="mb-2 text-xs text-ink-mute">{t(TEXT.trainedWith, { model: t(TEXT[model]), shift: how.shift, mirror: t(how.mirror ? TEXT.mirrored : TEXT.notMirrored) })}</p>
        {score && (
          <>
            <StatRow>
              <Stat label={t(TEXT.centred)} value={percent(score.centred)} tone={tone(score.centred, GOALS.centred)} />
              <Stat label={t(TEXT.moved)} value={percent(score.moved)} tone={tone(score.moved, GOALS.moved)} />
              <Stat label={t(TEXT.weakest)} value={percent(Math.min(...score.perGlyph))} tone={tone(Math.min(...score.perGlyph), GOALS.weakest)} />
            </StatRow>
            <div className="mt-3">
              <Bars label={t(TEXT.per)} max={1} bars={GLYPHS.map((glyph, i) => ({ id: glyph, name: t(GLYPH_NAME[glyph]), value: score.perGlyph[i], text: percent(score.perGlyph[i]) }))} />
            </div>
          </>
        )}
      </Section>
    </div>
  );
}

function Drawing({ state, act }: PartProps) {
  const t = useT();
  const { pad, meant, training } = state;
  const [erasing, setErasing] = useState(false);
  const inked = pad.data.some((value) => value >= 0.3);
  const { dx, dy } = offCentre(pad);
  const paint = (from: Point, to: Point, erase: boolean) => act((before) => ({ ...before, pad: brush(before.pad, from, to, erase || erasing ? 1 : 0.8, erase || erasing ? 0 : 1) }));
  const move = (x: number, y: number) => act((before) => ({ ...before, pad: nudge(before.pad, x, y) }));
  return (
    <Section title={t(TEXT.yours)} className="mt-6 border-t border-line pt-5">
      <div className="grid gap-5 md:grid-cols-[minmax(0,300px)_minmax(0,1fr)]">
        <div>
          <PixelPad label={t(TEXT.pad)} columns={SIZE} rows={SIZE} onStroke={paint} describe={(x, y) => t(TEXT.ink, { value: percent(pad.data[y * SIZE + x]) })}>
            <Picture img={pad} label={t(TEXT.yours)} />
          </PixelPad>
          <p className="mt-1 text-[11px] text-ink-mute">{inked ? t(TEXT.offset, { dx, dy }) : t(TEXT.empty)}</p>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <IconButton size="sm" icon="chevron-left" label={t(TEXT.left)} onClick={() => move(-1, 0)} />
            <IconButton size="sm" icon="chevron-right" label={t(TEXT.right)} onClick={() => move(1, 0)} />
            <IconButton size="sm" icon="chevron-down" label={t(TEXT.up)} className="rotate-180" onClick={() => move(0, -1)} />
            <IconButton size="sm" icon="chevron-down" label={t(TEXT.down)} onClick={() => move(0, 1)} />
            <Button size="sm" variant="ghost" aria-pressed={erasing} className={erasing ? 'bg-night-700 text-ink' : undefined} onClick={() => setErasing(!erasing)}>
              {t(TEXT.eraser)}
            </Button>
            <Button size="sm" variant="ghost" icon="trash" onClick={() => act((before) => ({ ...before, pad: blank(SIZE) }))}>
              {t(TEXT.clear)}
            </Button>
          </div>
        </div>

        <div className="flex min-w-0 flex-col gap-4">
          <div className="flex flex-wrap items-end gap-3">
            <div className="w-44">
              <Pick<Glyph> label={t(TEXT.meant)} value={meant} options={GLYPHS.map((glyph) => ({ value: glyph, label: t(GLYPH_NAME[glyph]) }))} onChange={(value) => act((before) => ({ ...before, meant: value }))} />
            </div>
            <Button size="sm" onClick={() => act((before) => ({ ...before, pad: drawGlyph(before.meant, { ...PLAIN, radius: 3.6 }) }))}>
              {t(TEXT.sample)}
            </Button>
          </div>
          {training && inked && training.learner.step > 0 ? <Verdict training={training} state={state} /> : <p className="text-[13px] text-ink-mute">{t(training ? TEXT.empty : TEXT.untrained)}</p>}
        </div>
      </div>
    </Section>
  );
}

function Verdict({ training, state: { pad, meant } }: { training: Training; state: ClassifierState }) {
  const t = useT();
  const { chances, glyph } = read(training, pad);
  const agrees = glyph === meant;
  const seen = useMemo(() => saliency(training, pad), [training, pad]);
  const maps = useMemo(() => insides(training, pad), [training, pad]);
  const linear = training.model === 'linear';
  return (
    <>
      <div>
        <p className="mb-2 flex flex-wrap items-center gap-2 text-[13px] text-ink" role="status">
          {t(TEXT.reading, { glyph: t(GLYPH_NAME[glyph]) })}
          <Badge tone={agrees ? 'good' : 'bad'}>{agrees ? t(TEXT.agrees) : t(TEXT.differs, { glyph: t(GLYPH_NAME[meant]) })}</Badge>
          {isMoved(pad) && <Badge>{t(TEXT.away)}</Badge>}
        </p>
        <Bars label={t(TEXT.bars)} max={1} bars={GLYPHS.map((entry, i) => ({ id: entry, name: t(GLYPH_NAME[entry]), value: chances[i], text: percent(chances[i]) }))} />
      </div>
      <Section title={t(TEXT.inside)}>
        <div className="grid grid-cols-[110px_minmax(0,1fr)] gap-4">
          <div>
            <Picture img={seen} look="signed" label={t(TEXT.saliency)} />
            <p className="mt-1 text-[11px] leading-snug text-ink-mute">{t(TEXT.saliencyNote)}</p>
          </div>
          <div className="min-w-0">
            <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-6">
              {maps.map((map, i) => (
                <Picture key={i} img={map} look={linear ? 'signed' : 'amount'} label={linear ? t(GLYPH_NAME[GLYPHS[i]]) : t(TEXT.mapN, { n: i + 1 })} className="w-full rounded" />
              ))}
            </div>
            <p className="mt-1 text-[11px] leading-snug text-ink-mute">{t(linear ? TEXT.templates : TEXT.maps)}</p>
          </div>
        </div>
      </Section>
    </>
  );
}
