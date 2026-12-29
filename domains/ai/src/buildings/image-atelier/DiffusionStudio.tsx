import { useState } from 'react';
import type { CustomUnitProps } from '@techverse/domain-contracts';
import { L, useT } from '@techverse/i18n';
import { Badge, Button } from '@techverse/ui';
import { BenchRoom, Choice, Section, Stat, StatRow, useFrames, useTask } from '../../bench';
import { num } from '../../text';
import { ALPHA_BAR, PIXELS, timesteps, TRAINING } from './diffusion';
import { CLEAN, COPY, type Verdict } from './diffusion-measures';
import { GLYPH_NAME } from './glyphs';
import { BATCH_SIZE, frameLoad, inCommon, type Batch } from './studio';
import { begin, goOn, keepStudio, studioTask } from './studio-task';
import { StudioControls } from './StudioControls';
import { StudioRepair } from './StudioRepair';
import { SampleTile } from './SampleTile';

const TEXT = {
  paint: L('Paint 24 pictures', 'Vẽ 24 bức ảnh'),
  pause: L('Pause', 'Tạm dừng'),
  resume: L('Go on', 'Vẽ tiếp'),
  aside: L('Put aside to compare', 'Để riêng để so sánh'),
  step: L('Step {done} of {total}', 'Bước {done} trên {total}'),
  judging: L('Measuring the pictures', 'Đang đo các bức ảnh'),
  batch: L('The batch', 'Loạt ảnh'),
  nothing: L('Nothing painted yet. Choose the settings below and press the button above.', 'Chưa vẽ gì. Chọn các thiết lập bên dưới rồi bấm nút phía trên.'),
  view: L('Show', 'Hiển thị'),
  noisy: L('Picture with its noise', 'Ảnh cùng nhiễu'),
  guess: L('What the denoiser believes', 'Điều bộ khử nhiễu tin'),
  signal: L('Signal left in the variance: {share}', 'Tín hiệu còn lại trong phương sai: {share}'),
  fault: L('Mean fault', 'Sai lệch trung bình'),
  faultNote: L('Distance to the nearest sign that could be drawn', 'Khoảng cách tới ký hiệu gần nhất có thể vẽ ra'),
  right: L('Show the sign asked for', 'Đúng ký hiệu yêu cầu'),
  different: L('Different sources', 'Số nguồn khác nhau'),
  differentNote: L('Training pictures that the batch goes back to', 'Số ảnh huấn luyện mà loạt này bắt nguồn từ đó'),
  copies: L('Copies', 'Bản sao'),
  original: L('New and well-formed', 'Mới và đúng hình dạng'),
  brightest: L('Brightest guess', 'Phỏng đoán sáng nhất'),
  brightestNote: L('White is 1. What lies above is cut off or burnt in.', 'Trắng là 1. Phần vượt quá sẽ bị cắt hoặc cháy sáng.'),
  restored: L('Repaired exactly', 'Sửa lại y nguyên'),
  of: L('{n} of {total}', '{n} trên {total}'),
  chosen: L('Picture {n} up close', 'Xem kỹ ảnh {n}'),
  tile: L('Picture {n}', 'Ảnh {n}'),
  painted: L('Painted', 'Đã vẽ'),
  nearest: L('Nearest training picture', 'Ảnh huấn luyện gần nhất'),
  isCopy: L('A copy: {far} away from a training picture.', 'Bản sao: cách một ảnh huấn luyện {far}.'),
  isOriginal: L('New: at least {far} away from every training picture, and {off} from a clean {glyph}.', 'Mới: cách mọi ảnh huấn luyện ít nhất {far}, và cách một {glyph} sạch {off}.'),
  isFaulty: L('Malformed: {off} away from the nearest sign, a {glyph}.', 'Sai hình dạng: cách ký hiệu gần nhất, một {glyph}, {off}.'),
  legend: L('= copy   + new and well-formed   ! malformed', '= bản sao   + mới và đúng hình dạng   ! sai hình dạng'),
  pinned: L('Put aside', 'Loạt để riêng'),
  pinnedInfo: L('{steps} steps, seed {seed}, noise on the way {eta}', '{steps} bước, seed {seed}, nhiễu dọc đường {eta}'),
  common: L('{n} of {total} pictures are the same in both batches.', '{n} trên {total} ảnh giống nhau ở cả hai loạt.'),
};

/** A run should last long enough to be watched, whatever the number of steps. */
const RUN_MS = 2400;

const MARK = { copy: '=', original: '+', faulty: '!' } as const;

function kind(verdict: Verdict): keyof typeof MARK {
  if (verdict.toTraining < COPY) return 'copy';
  return verdict.toDrawing <= CLEAN ? 'original' : 'faulty';
}

export function DiffusionStudio(props: CustomUnitProps) {
  const t = useT();
  const desk = useTask(studioTask, props, keepStudio);
  const { state, act } = desk;
  const { batch, running, pinned } = state;
  const [waited, setWaited] = useState(0);

  useFrames(running, (elapsed) => {
    if (!batch) return;
    const pause = props.reducedMotion || batch.cursor > 0 || batch.step === 0 || batch.step >= batch.recipe.steps ? 0 : RUN_MS / batch.recipe.steps;
    if (waited + elapsed < pause) {
      setWaited(waited + elapsed);
      return;
    }
    setWaited(0);
    act((before) => goOn(before, frameLoad(batch.recipe)));
  });

  return (
    <BenchRoom
      desk={desk}
      tools={
        <>
          <Button size="sm" variant="primary" icon="play" onClick={() => act(begin)}>
            {t(TEXT.paint)}
          </Button>
          {batch && !batch.report && (
            <Button size="sm" icon={running ? 'pause' : 'next'} onClick={() => act((before) => ({ ...before, running: !before.running }))}>
              {t(running ? TEXT.pause : TEXT.resume)}
            </Button>
          )}
          {batch?.report && (
            <Button size="sm" icon="flag" onClick={() => act((before) => ({ ...before, pinned: before.batch }))}>
              {t(TEXT.aside)}
            </Button>
          )}
          {batch && !batch.report && (
            <span className="text-xs text-ink-mute" role="status">
              {batch.step < batch.recipe.steps ? t(TEXT.step, { done: batch.step, total: batch.recipe.steps }) : t(TEXT.judging)}
            </span>
          )}
        </>
      }
    >
      <BatchView batch={batch} hideWork={props.reducedMotion} />
      {batch?.report && <Numbers batch={batch} />}
      {pinned && (
        <Section title={t(TEXT.pinned)} className="mt-5" aside={<span className="text-[11px] text-ink-mute">{t(TEXT.pinnedInfo, { steps: pinned.recipe.steps, seed: pinned.recipe.seed, eta: t(num(pinned.recipe.eta, 1)) })}</span>}>
          <ul className="grid grid-cols-12 gap-1">
            {pinned.x.map((x, i) => (
              <li key={i}>
                <SampleTile x={x} label={t(TEXT.tile, { n: i + 1 })} />
              </li>
            ))}
          </ul>
          {batch?.report && batch !== pinned && <p className="mt-2 text-[13px] text-ink-dim">{t(TEXT.common, { n: inCommon(batch, pinned), total: BATCH_SIZE })}</p>}
        </Section>
      )}
      <div className="mt-6 grid gap-6 border-t border-line pt-5 lg:grid-cols-2">
        <StudioControls settings={state.settings} onChange={(change) => act((before) => ({ ...before, settings: { ...before.settings, ...change } }))} />
        <StudioRepair repair={state.repair} onChange={(change) => act((before) => ({ ...before, repair: { ...before.repair, ...change(before.repair) } }))} />
      </div>
    </BenchRoom>
  );
}

function BatchView({ batch, hideWork }: { batch: Batch | null; hideWork: boolean }) {
  const t = useT();
  const [view, setView] = useState<'noisy' | 'guess'>('noisy');
  const [chosen, setChosen] = useState(0);
  if (!batch) {
    return (
      <Section title={t(TEXT.batch)}>
        <p className="rounded-xl border border-dashed border-line px-4 py-10 text-center text-[13px] text-ink-mute">{t(TEXT.nothing)}</p>
      </Section>
    );
  }
  const { recipe, report, verdicts, step } = batch;
  const done = step >= recipe.steps;
  // With less motion only the finished pictures are shown, not the flicker on the way.
  const pictures = hideWork && !done ? batch.x.map(() => EMPTY) : view === 'guess' && step + batch.cursor > 0 ? batch.guess : batch.x;
  const left = ALPHA_BAR[recipe.schedule][timesteps(recipe.steps)[Math.min(step, recipe.steps)]];
  const verdict = verdicts.at(chosen);
  return (
    <Section
      title={t(TEXT.batch)}
      aside={<Choice label={t(TEXT.view)} value={view} options={[{ value: 'noisy', label: t(TEXT.noisy) }, { value: 'guess', label: t(TEXT.guess) }]} onChange={setView} />}
    >
      <ul className="grid grid-cols-6 gap-1.5 sm:grid-cols-8">
        {pictures.map((x, i) => (
          <li key={i} className="relative">
            <button type="button" aria-label={t(TEXT.tile, { n: i + 1 })} aria-pressed={chosen === i} onClick={() => setChosen(i)} className={`block w-full overflow-hidden rounded-lg border-2 ${chosen === i ? 'border-warn' : 'border-transparent'}`}>
              <SampleTile x={x} label={t(TEXT.tile, { n: i + 1 })} />
            </button>
            {report && (
              <span aria-hidden="true" className="pointer-events-none absolute right-1 bottom-1 grid h-4 w-4 place-items-center rounded bg-night-950/85 font-mono text-[11px] leading-none text-ink">
                {MARK[kind(verdicts[i])]}
              </span>
            )}
          </li>
        ))}
      </ul>
      <p className="mt-2 text-[11px] whitespace-pre-wrap text-ink-mute">{report ? t(TEXT.legend) : t(TEXT.signal, { share: `${t(num(left * 100, left < 0.1 ? 2 : 0))}%` })}</p>

      {report && verdict && (
        <div className="mt-3 flex flex-wrap items-center gap-4 rounded-xl border border-line bg-night-950/40 p-3" aria-live="polite">
          <figure className="w-20">
            <SampleTile x={batch.x[chosen]} label={t(TEXT.painted)} />
            <figcaption className="mt-1 text-[10px] leading-tight text-ink-mute">{t(TEXT.painted)}</figcaption>
          </figure>
          <figure className="w-20">
            <SampleTile x={TRAINING[verdict.nearest].x} label={t(TEXT.nearest)} />
            <figcaption className="mt-1 text-[10px] leading-tight text-ink-mute">{t(TEXT.nearest)}</figcaption>
          </figure>
          <div className="min-w-[180px] flex-1 text-[13px] text-ink-dim">
            <div className="mb-1 font-semibold text-ink">{t(TEXT.chosen, { n: chosen + 1 })}</div>
            {t({ copy: TEXT.isCopy, original: TEXT.isOriginal, faulty: TEXT.isFaulty }[kind(verdict)], { far: `${t(num(verdict.toTraining * 100, 1))}%`, off: `${t(num(verdict.toDrawing * 100, 1))}%`, glyph: t(GLYPH_NAME[verdict.glyph]) })}
          </div>
        </div>
      )}
    </Section>
  );
}

const EMPTY = new Float64Array(PIXELS).fill(-1);

function Numbers({ batch }: { batch: Batch }) {
  const t = useT();
  const report = batch.report!;
  const of = (n: number) => t(TEXT.of, { n, total: report.count });
  return (
    <div className="mt-4">
      <StatRow>
        <Stat label={t(TEXT.fault)} value={`${t(num(report.fault * 100, 1))}%`} note={t(TEXT.faultNote)} />
        {report.right !== null && <Stat label={t(TEXT.right)} value={of(report.right)} />}
        <Stat label={t(TEXT.different)} value={String(report.different)} note={t(TEXT.differentNote)} />
        <Stat label={t(TEXT.copies)} value={of(report.copies)} />
        <Stat label={t(TEXT.original)} value={of(report.original)} />
        <Stat label={t(TEXT.brightest)} value={t(num(batch.brightest, 2))} note={t(TEXT.brightestNote)} />
        {batch.recipe.keep && <Stat label={t(TEXT.restored)} value={of(batch.restored)} />}
      </StatRow>
      {batch.recipe.keep && (
        <div className="mt-2">
          <Badge tone="accent">{t(GLYPH_NAME[TRAINING[batch.source!].glyph])}</Badge>
        </div>
      )}
    </div>
  );
}
