import { useMemo } from 'react';
import { L, useT } from '@techverse/i18n';
import { Choice, LineChart, Pick, Section, SERIES, Slider } from '../../bench';
import { num } from '../../text';
import { addNoise, ALPHA_BAR, pureNoise, T, timesteps, TRAINING, type Schedule } from './diffusion';
import { GLYPH_NAME, GLYPHS, type Glyph } from './glyphs';
import { SampleTile } from './SampleTile';
import type { Settings } from './studio';
import { LIMITS } from './studio-task';

const TEXT = {
  title: L('The recipe', 'Công thức'),
  steps: L('Steps', 'Số bước'),
  schedule: L('Noise schedule', 'Noise schedule (lịch nhiễu)'),
  linear: L('Linear', 'Tuyến tính'),
  cosine: L('Cosine', 'Cosine'),
  stages: L('A training picture at your steps, from the first to the last', 'Một ảnh huấn luyện tại các bước của bạn, từ bước đầu tới bước cuối'),
  stagesNote: L('Each step starts from this much signal. Where the first pictures are pure noise, the denoiser has nothing to go by.', 'Mỗi bước bắt đầu từ ngần ấy tín hiệu. Ở chỗ các ảnh đầu tiên là nhiễu thuần, bộ khử nhiễu không có gì để dựa vào.'),
  stage: L('Step {n}, signal {share}', 'Bước {n}, tín hiệu {share}'),
  chart: L('Share of the signal left in the variance over the 1,000 noising steps, for both schedules', 'Tỷ lệ tín hiệu còn lại trong phương sai qua 1.000 bước thêm nhiễu, cho cả hai schedule'),
  time: L('time t', 'thời điểm t'),
  signal: L('signal share', 'tỷ lệ tín hiệu'),
  eta: L('Noise on the way', 'Nhiễu dọc đường'),
  etaNote: L('0 is DDIM: no new chance after the start. 1 is DDPM.', '0 là DDIM: sau khi bắt đầu không còn ngẫu nhiên. 1 là DDPM.'),
  wish: L('Ask for', 'Yêu cầu'),
  anything: L('Anything', 'Gì cũng được'),
  guidance: L('Guidance', 'Guidance'),
  guidanceNote: L('Captions here are sloppy, as on the web: at 1, about four in ten pictures show something else.', 'Chú thích ảnh ở đây cẩu thả như trên web: ở mức 1, khoảng bốn trong mười ảnh cho ra thứ khác.'),
  guidanceOff: L('Only with a wish', 'Chỉ dùng khi có yêu cầu'),
  seed: L('Seed', 'Seed'),
  reach: L('The denoiser sees', 'Bộ khử nhiễu nhìn thấy'),
  whole: L('The whole picture', 'Cả bức ảnh'),
  window: L('A window of {n}×{n} pixels', 'Cửa sổ {n}×{n} pixel'),
};

const REACHES = Array.from({ length: LIMITS.reach[1] }, (_, i) => i + 1);
const CURVES = (['linear', 'cosine'] as const).map((id, i) => ({ id, color: SERIES[i], points: Array.from({ length: 51 }, (_, k) => [k * 20, ALPHA_BAR[id][k * 20]] as const) }));

export function StudioControls({ settings, onChange }: { settings: Settings; onChange: (change: Partial<Settings>) => void }) {
  const t = useT();
  const { steps, schedule, eta, glyph, guidance, seed, reach } = settings;
  return (
    <Section title={t(TEXT.title)}>
      <div className="flex flex-col gap-4">
        <Slider label={t(TEXT.steps)} value={steps} min={LIMITS.steps[0]} max={LIMITS.steps[1]} step={1} onChange={(value) => onChange({ steps: value })} />
        <Choice label={t(TEXT.schedule)} value={schedule} options={[{ value: 'linear', label: t(TEXT.linear) }, { value: 'cosine', label: t(TEXT.cosine) }]} onChange={(value) => onChange({ schedule: value })} />
        <Stages steps={steps} schedule={schedule} />
        <LineChart label={t(TEXT.chart)} lines={CURVES.map((curve) => ({ ...curve, name: t(TEXT[curve.id]) }))} xLabel={t(TEXT.time)} yLabel={t(TEXT.signal)} x={[0, T]} y={[0, 1]} height={150} formatY={(value) => t(num(value, 2))} />
        <Slider label={t(TEXT.eta)} value={eta} min={0} max={1} step={0.1} format={(value) => t(num(value, 1))} onChange={(value) => onChange({ eta: value })} note={t(TEXT.etaNote)} />
        <Pick<Glyph | 'any'>
          label={t(TEXT.wish)}
          value={glyph ?? 'any'}
          options={[{ value: 'any', label: t(TEXT.anything) }, ...GLYPHS.map((id) => ({ value: id, label: t(GLYPH_NAME[id]) }))]}
          onChange={(value) => onChange({ glyph: value === 'any' ? null : value })}
        />
        <Slider label={t(TEXT.guidance)} value={guidance} min={LIMITS.guidance[0]} max={LIMITS.guidance[1]} step={0.5} disabled={glyph === null} format={(value) => t(num(value, 1))} onChange={(value) => onChange({ guidance: value })} note={t(glyph === null ? TEXT.guidanceOff : TEXT.guidanceNote)} />
        <Pick
          label={t(TEXT.reach)}
          value={reach === null ? 'whole' : String(reach)}
          options={[{ value: 'whole', label: t(TEXT.whole) }, ...REACHES.map((value) => ({ value: String(value), label: t(TEXT.window, { n: 2 * value + 1 }) }))]}
          onChange={(value) => onChange({ reach: value === 'whole' ? null : Number(value) })}
        />
        <Slider label={t(TEXT.seed)} value={seed} min={LIMITS.seed[0]} max={LIMITS.seed[1]} step={1} onChange={(value) => onChange({ seed: value })} />
      </div>
    </Section>
  );
}

/** The forward process at the times the sampler will visit, eight of them at most. */
function Stages({ steps, schedule }: { steps: number; schedule: Schedule }) {
  const t = useT();
  const shown = useMemo(() => {
    const noise = pureNoise(1, 0);
    const count = Math.min(8, steps);
    return Array.from({ length: count }, (_, i) => {
      const step = Math.round((i * (steps - 1)) / (count - 1));
      const kept = ALPHA_BAR[schedule][timesteps(steps)[step]];
      return { step, kept, x: addNoise(TRAINING[0].x, kept, noise) };
    });
  }, [steps, schedule]);
  return (
    <div>
      <div className="mb-1 text-xs text-ink-dim">{t(TEXT.stages)}</div>
      <ul className="grid grid-cols-8 gap-1">
        {shown.map(({ step, kept, x }) => {
          const share = `${t(num(kept * 100, kept < 0.01 ? 2 : 0))}%`;
          return (
            <li key={step} className="min-w-0 text-center font-mono text-[9px] text-ink-mute">
              <SampleTile x={x} label={t(TEXT.stage, { n: step + 1, share })} />
              <span aria-hidden="true">{share}</span>
            </li>
          );
        })}
      </ul>
      <p className="mt-1 text-[11px] leading-snug text-ink-mute">{t(TEXT.stagesNote)}</p>
    </div>
  );
}
