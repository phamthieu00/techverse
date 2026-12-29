import { useMemo, useState } from 'react';
import { L, useT } from '@techverse/i18n';
import { Button } from '@techverse/ui';
import { Check, Choice, Section } from '../../bench';
import { PIXELS, TRAINING } from './diffusion';
import { GLYPH_NAME, SIZE, type Point } from './glyphs';
import { Picture } from './Picture';
import { PixelPad } from './PixelPad';
import { SampleTile } from './SampleTile';
import { hiddenShare, SOURCES, type StudioState } from './studio-task';

type Repair = StudioState['repair'];

const TEXT = {
  title: L('Repair a picture (inpainting)', 'Sửa một bức ảnh (inpainting)'),
  on: L('Keep part of a training picture and paint the rest', 'Giữ một phần ảnh huấn luyện và vẽ phần còn lại'),
  onNote: L('At every step the visible pixels are set to the given picture, noised to the level of that step.', 'Ở mỗi bước, các pixel nhìn thấy được đặt lại theo ảnh đã cho, thêm nhiễu tới mức của bước đó.'),
  source: L('Picture to repair', 'Ảnh cần sửa'),
  mask: L('What is hidden', 'Phần bị che'),
  pad: L('Mask of 16×16 pixels over the picture', 'Mặt nạ 16×16 pixel phủ lên ảnh'),
  hide: L('Hide', 'Che'),
  reveal: L('Show', 'Để lộ'),
  brush: L('Brush', 'Cọ'),
  all: L('Hide everything', 'Che tất cả'),
  none: L('Show everything', 'Để lộ tất cả'),
  share: L('{share}% hidden (hatched)', 'Đã che {share}% (phần gạch chéo)'),
  hidden: L('hidden', 'đang che'),
  visible: L('visible', 'nhìn thấy'),
};

/** Cells within one and a half pixels of the stroke change at once. */
function sweep(hidden: readonly boolean[], from: Point, to: Point, hide: boolean): boolean[] {
  const parts = Math.max(1, Math.ceil(Math.hypot(to[0] - from[0], to[1] - from[1]) * 2));
  const out = [...hidden];
  for (let i = 0; i <= parts; i++) {
    const cx = from[0] + ((to[0] - from[0]) * i) / parts;
    const cy = from[1] + ((to[1] - from[1]) * i) / parts;
    for (let p = 0; p < PIXELS; p++) if (Math.hypot((p % SIZE) + 0.5 - cx, Math.floor(p / SIZE) + 0.5 - cy) <= 1.1) out[p] = hide;
  }
  return out;
}

export function StudioRepair({ repair, onChange }: { repair: Repair; onChange: (change: (before: Repair) => Partial<Repair>) => void }) {
  const t = useT();
  const [hiding, setHiding] = useState(true);
  const { on, source, hidden } = repair;
  const img = useMemo(() => ({ w: SIZE, h: SIZE, data: TRAINING[source].x.map((value) => (value + 1) / 2) }), [source]);
  const fill = (hide: boolean) => onChange(() => ({ hidden: hidden.map(() => hide) }));
  return (
    <Section title={t(TEXT.title)}>
      <Check label={t(TEXT.on)} checked={on} onChange={(value) => onChange(() => ({ on: value }))} note={t(TEXT.onNote)} />
      <div className={on ? 'mt-3' : 'mt-3 opacity-50'}>
        <div className="mb-1 text-xs text-ink-dim">{t(TEXT.source)}</div>
        <div role="group" aria-label={t(TEXT.source)} className="grid grid-cols-6 gap-1.5">
          {SOURCES.map((index) => (
            <button key={index} type="button" disabled={!on} aria-label={t(GLYPH_NAME[TRAINING[index].glyph])} aria-pressed={index === source} onClick={() => onChange(() => ({ source: index }))} className={`overflow-hidden rounded-lg border-2 ${index === source ? 'border-warn' : 'border-transparent'}`}>
              <SampleTile x={TRAINING[index].x} label={t(GLYPH_NAME[TRAINING[index].glyph])} />
            </button>
          ))}
        </div>
        {on && (
          <div className="mt-3 grid gap-3 sm:grid-cols-[minmax(0,240px)_minmax(0,1fr)]">
            <div>
              <PixelPad
                label={t(TEXT.pad)}
                columns={SIZE}
                rows={SIZE}
                onStroke={(from, to, erase) => onChange((before) => ({ hidden: sweep(before.hidden, from, to, erase ? false : hiding) }))}
                describe={(x, y) => t(hidden[y * SIZE + x] ? TEXT.hidden : TEXT.visible)}
              >
                <Picture img={img} label={t(TEXT.mask)} />
                <svg viewBox={`0 0 ${SIZE} ${SIZE}`} className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden="true">
                  {hidden.map((covered, p) => covered && <path key={p} d={`M${p % SIZE} ${Math.floor(p / SIZE)}h1v1h-1z`} className="fill-night-700" />)}
                  {hidden.map((covered, p) => covered && <path key={p} d={`M${p % SIZE} ${Math.floor(p / SIZE) + 1}l1 -1`} stroke="#8089c4" strokeWidth={0.12} />)}
                </svg>
              </PixelPad>
              <p className="mt-1 text-[11px] text-ink-mute">{t(TEXT.share, { share: Math.round(hiddenShare(hidden) * 100) })}</p>
            </div>
            <div className="flex flex-col items-start gap-2">
              <Choice label={t(TEXT.brush)} value={hiding ? 'hide' : 'reveal'} options={[{ value: 'hide', label: t(TEXT.hide) }, { value: 'reveal', label: t(TEXT.reveal) }]} onChange={(value) => setHiding(value === 'hide')} />
              <Button size="sm" variant="ghost" onClick={() => fill(true)}>
                {t(TEXT.all)}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => fill(false)}>
                {t(TEXT.none)}
              </Button>
            </div>
          </div>
        )}
      </div>
    </Section>
  );
}
