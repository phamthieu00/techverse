import { useMemo, useState } from 'react';
import type { CustomUnitProps } from '@techverse/domain-contracts';
import { L, useT } from '@techverse/i18n';
import { Button, cx } from '@techverse/ui';
import { BenchRoom, Check, Choice, Pick, Section, Slider, useFrames, useTask } from '../../bench';
import { num } from '../../text';
import { brush, SIZE, type Point } from './glyphs';
import { blank, peak } from './image';
import { fieldOf, KERNELS, mapSide, PICTURES, probeAll, runLayers, TEST_PICTURE, type Kernel, type Layer, type Stage, type TestKind } from './kernels';
import { keepKernels, kernelTask, layer, LIMIT, lit, type KernelState } from './kernel-task';
import { Picture } from './Picture';
import { PixelPad } from './PixelPad';

const TEXT = {
  play: L('Slide the window', 'Trượt cửa sổ'),
  pause: L('Stop sliding', 'Dừng trượt'),
  next: L('Next position', 'Vị trí tiếp theo'),
  picture: L('The picture', 'Bức ảnh'),
  choose: L('Start from', 'Bắt đầu từ'),
  own: L('My own drawing', 'Hình tôi vẽ'),
  brush: L('Brush', 'Cọ vẽ'),
  light: L('Light', 'Sáng'),
  dark: L('Dark', 'Tối'),
  clear: L('Empty the picture', 'Xoá trắng ảnh'),
  extra: L('Light added to every pixel', 'Ánh sáng cộng thêm vào mọi pixel'),
  layer: L('Layer {n}', 'Lớp {n}'),
  kernel: L('Kernel', 'Kernel'),
  ownKernel: L('My own numbers', 'Số của riêng tôi'),
  weight: L('Layer {n}, row {y}, column {x}', 'Lớp {n}, hàng {y}, cột {x}'),
  sum: L('Sum of the nine numbers: {sum}.', 'Tổng chín con số: {sum}.'),
  sumZero: L('Even light cancels out.', 'Ánh sáng đều sẽ triệt tiêu.'),
  sumOther: L('Even light gets through.', 'Ánh sáng đều vẫn lọt qua.'),
  stride: L('Stride', 'Stride'),
  strideNote: L('How far the window moves each time', 'Mỗi lần cửa sổ dời đi bao xa'),
  pool: L('Max pooling 2×2', 'Max pooling 2×2'),
  poolNote: L('Keeps the largest of four neighbours', 'Giữ số lớn nhất trong bốn ô cạnh nhau'),
  map: L('Feature map after layer {n}', 'Feature map sau lớp {n}'),
  pooled: L('After pooling', 'Sau pooling'),
  mapSize: L('{side}×{side} numbers, largest {top}', '{side}×{side} con số, lớn nhất {top}'),
  add: L('Add a second layer', 'Thêm lớp thứ hai'),
  remove: L('Remove layer 2', 'Bỏ lớp 2'),
  lens: L('One position, worked out', 'Tính kỹ một vị trí'),
  lensHelp: L('Point at the feature map of layer 1, or let the window slide.', 'Trỏ vào feature map của lớp 1, hoặc cho cửa sổ trượt.'),
  lensSum: L('Sum {raw}, after ReLU {active}', 'Tổng {raw}, sau ReLU {active}'),
  lensPlace: L('Column {x}, row {y} of the map before pooling', 'Cột {x}, hàng {y} của bản đồ trước pooling'),
  tests: L('What your layers answer', 'Các lớp của bạn trả lời gì'),
  testsNote: L('Strongest answer in the last map, over all places tried. Edges are tested both ways round, dark to light and light to dark.', 'Câu trả lời mạnh nhất trong bản đồ cuối, xét trên mọi vị trí đã thử. Cạnh được thử cả hai chiều, từ tối sang sáng và từ sáng sang tối.'),
  test: L('Test picture', 'Ảnh thử'),
  weakest: L('Weakest', 'Yếu nhất'),
  strongest: L('Strongest', 'Mạnh nhất'),
  field: L('One number of the last map sees {field}×{field} pixels of the picture.', 'Mỗi con số của bản đồ cuối nhìn thấy {field}×{field} pixel của bức ảnh.'),
  drawing: L('Picture of 16×16 pixels to draw on', 'Ảnh 16×16 pixel để vẽ lên'),
  brightness: L('brightness {value}', 'độ sáng {value}'),
  answerIs: L('answer {value}', 'câu trả lời {value}'),
};

const TEST_NAME: Record<TestKind, ReturnType<typeof L>> = {
  upright: L('Upright edge', 'Cạnh đứng'),
  level: L('Level edge', 'Cạnh ngang'),
  slanted: L('Slanted edge', 'Cạnh chéo'),
  flat: L('Empty picture, dark to bright', 'Ảnh trống, từ tối tới sáng'),
  spot: L('Light spot, 1 pixel', 'Đốm sáng, 1 pixel'),
  short: L('Upright line, 3 pixels', 'Nét đứng, 3 pixel'),
  long: L('Upright line, 9 pixels', 'Nét đứng, 9 pixel'),
  through: L('Upright line, full height', 'Nét đứng, suốt chiều cao'),
};

export function KernelBench(props: CustomUnitProps) {
  const t = useT();
  const desk = useTask(kernelTask, props, keepKernels);
  const { state, act } = desk;
  const [dark, setDark] = useState(false);
  const [sliding, setSliding] = useState(false);
  const [spot, setSpot] = useState<Point>([5, 5]);

  const shown = useMemo(() => lit(state), [state]);
  const stages = useMemo(() => runLayers(shown, state.layers), [shown, state.layers]);
  const probes = useMemo(() => probeAll(state.layers), [state.layers]);
  const known = useMemo(() => PICTURES.find((entry) => entry.draw().data.every((value, i) => value === state.picture.data[i])), [state.picture]);
  const map = stages[0].active;
  const at: Point = [Math.min(spot[0], map.w - 1), Math.min(spot[1], map.h - 1)];

  const nextSpot = () => setSpot(([x, y]) => (x + 1 < map.w ? [x + 1, y] : [0, y + 1 < map.h ? y + 1 : 0]));
  const [elapsed, setElapsed] = useState(0);
  useFrames(sliding && !props.reducedMotion, (ms) => {
    // Twelve positions a second: fast enough to cover the picture, slow enough to follow.
    const time = elapsed + ms;
    if (time >= 80) nextSpot();
    setElapsed(time % 80);
  });

  const setLayer = (index: number, change: Partial<Layer>) => act((before) => ({ ...before, layers: before.layers.map((entry, i) => (i === index ? { ...entry, ...change } : entry)) }));
  const paint = (from: Point, to: Point, erase: boolean) => act((before) => ({ ...before, picture: brush(before.picture, from, to, 0.6, dark || erase ? 0.15 : 0.95) }));

  return (
    <BenchRoom
      desk={desk}
      tools={
        props.reducedMotion ? (
          <Button size="sm" icon="next" onClick={nextSpot}>
            {t(TEXT.next)}
          </Button>
        ) : (
          <Button size="sm" icon={sliding ? 'pause' : 'play'} onClick={() => setSliding(!sliding)}>
            {t(sliding ? TEXT.pause : TEXT.play)}
          </Button>
        )
      }
    >
      <div className="grid gap-5 md:grid-cols-2">
        <Section title={t(TEXT.picture)}>
          <div className="mx-auto max-w-[340px]">
            <PixelPad label={t(TEXT.drawing)} columns={SIZE} rows={SIZE} onStroke={paint} describe={(x, y) => t(TEXT.brightness, { value: t(num(shown.data[y * SIZE + x], 2)) })}>
              <Picture img={shown} label={t(TEXT.picture)} />
              <Window at={at} layer={state.layers[0]} />
            </PixelPad>
          </div>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <Pick
              label={t(TEXT.choose)}
              value={known?.id ?? 'own'}
              options={[...(known ? [] : [{ value: 'own', label: t(TEXT.own) }]), ...PICTURES.map(({ id, name }) => ({ value: id, label: t(name) }))]}
              onChange={(id) => {
                const chosen = PICTURES.find((entry) => entry.id === id);
                if (chosen) act((before) => ({ ...before, picture: chosen.draw() }));
              }}
            />
            <Choice label={t(TEXT.brush)} value={dark ? 'dark' : 'light'} options={[{ value: 'light', label: t(TEXT.light) }, { value: 'dark', label: t(TEXT.dark) }]} onChange={(value) => setDark(value === 'dark')} />
            <Slider label={t(TEXT.extra)} value={state.light} min={0} max={0.5} step={0.05} format={(value) => `+${t(num(value, 2))}`} onChange={(light) => act((before) => ({ ...before, light }))} />
            <div className="self-end">
              <Button size="sm" variant="ghost" icon="trash" onClick={() => act((before) => ({ ...before, picture: blank(SIZE, SIZE, 0.15) }))}>
                {t(TEXT.clear)}
              </Button>
            </div>
          </div>
        </Section>

        <LayerCard index={0} layer={state.layers[0]} stage={stages[0]} at={at} onPick={(x, y) => setSpot([x, y])} onChange={(change) => setLayer(0, change)} />
        <Lens state={state} shown={shown.data} stage={stages[0]} at={at} />

        {state.layers[1] ? (
          <div>
            <LayerCard index={1} layer={state.layers[1]} stage={stages[1]} onChange={(change) => setLayer(1, change)} />
            <Button size="sm" variant="ghost" icon="minus" className="mt-2" onClick={() => act((before) => ({ ...before, layers: before.layers.slice(0, 1) }))}>
              {t(TEXT.remove)}
            </Button>
          </div>
        ) : (
          <div className="grid place-items-center rounded-xl border border-dashed border-line p-6">
            <Button size="sm" icon="plus" onClick={() => act((before) => ({ ...before, layers: [...before.layers, layer(KERNELS[0].kernel)] }))}>
              {t(TEXT.add)}
            </Button>
          </div>
        )}
      </div>

      <Section title={t(TEXT.tests)} className="mt-5">
        <p className="mb-2 text-xs text-ink-mute">
          {t(TEXT.testsNote)} {t(TEXT.field, { field: fieldOf(state.layers) })}
        </p>
        <table className="w-full text-xs">
          <thead>
            <tr className="text-left text-ink-mute">
              <th className="py-1 font-normal">{t(TEXT.test)}</th>
              <th className="py-1 pl-2 text-right font-normal">{t(TEXT.weakest)}</th>
              <th className="py-1 pl-2 text-right font-normal">{t(TEXT.strongest)}</th>
            </tr>
          </thead>
          <tbody>
            {(Object.keys(TEST_NAME) as TestKind[]).map((kind) => (
              <tr key={kind} className="border-t border-line">
                <td className="py-1">
                  <span className="flex items-center gap-2 text-ink-dim">
                    <span className="w-7 flex-none">
                      <Picture img={TEST_PICTURE[kind]} label={t(TEST_NAME[kind])} className="w-full rounded" />
                    </span>
                    {t(TEST_NAME[kind])}
                  </span>
                </td>
                <td className="py-1 pl-2 text-right font-mono text-ink-dim">{t(num(probes[kind].least, 2))}</td>
                <td className="py-1 pl-2 text-right font-mono text-ink">{t(num(probes[kind].most, 2))}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>
    </BenchRoom>
  );
}

/** The 3×3 pixels that the chosen output cell was computed from. */
function Window({ at: [x, y], layer: { stride } }: { at: Point; layer: Layer }) {
  const cell = 100 / SIZE;
  return <span aria-hidden="true" className="pointer-events-none absolute rounded-[3px] border-2 border-mint" style={{ left: `${x * stride * cell}%`, top: `${y * stride * cell}%`, width: `${3 * cell}%`, height: `${3 * cell}%` }} />;
}

interface LayerCardProps {
  index: number;
  layer: Layer;
  stage: Stage;
  onChange: (change: Partial<Layer>) => void;
  /** Only the first layer reads the picture itself, so only its map can be pointed at. */
  at?: Point;
  onPick?: (x: number, y: number) => void;
}

function LayerCard({ index, layer: { kernel, stride, pool }, stage, onChange, at, onPick }: LayerCardProps) {
  const t = useT();
  const n = index + 1;
  const sum = kernel.reduce((a, b) => a + b, 0);
  const top = peak(stage.active);
  const known = KERNELS.find((entry) => entry.kernel.every((value, i) => value === kernel[i]));
  const label = t(TEXT.map, { n });
  return (
    <Section title={t(TEXT.layer, { n })}>
      <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-4">
        <div className="flex w-[142px] flex-col gap-2">
          <KernelEditor n={n} kernel={kernel} onChange={(next) => onChange({ kernel: next })} />
          <p className="text-[11px] leading-snug text-ink-mute">
            {t(TEXT.sum, { sum })} <span className={sum === 0 ? 'text-good' : undefined}>{t(sum === 0 ? TEXT.sumZero : TEXT.sumOther)}</span>
          </p>
          <Pick
            label={t(TEXT.kernel)}
            value={known?.id ?? 'own'}
            options={[...(known ? [] : [{ value: 'own', label: t(TEXT.ownKernel) }]), ...KERNELS.map(({ id, name }) => ({ value: id, label: t(name) }))]}
            onChange={(id) => {
              const chosen = KERNELS.find((entry) => entry.id === id);
              if (chosen) onChange({ kernel: chosen.kernel });
            }}
          />
        </div>
        <div className="flex min-w-0 flex-col gap-3">
          {onPick && at ? (
            <>
              <PixelPad label={label} columns={stage.active.w} rows={stage.active.h} picked={at} onPick={onPick} describe={(x, y) => t(TEXT.answerIs, { value: t(num(stage.active.data[y * stage.active.w + x], 2)) })}>
                <Picture img={stage.active} look="amount" scale={Math.max(top, 1e-9)} label={label} />
              </PixelPad>
              {pool && (
                <div className="flex items-end gap-2 text-[11px] text-ink-mute">
                  <Picture img={stage.out} look="amount" scale={Math.max(top, 1e-9)} label={t(TEXT.pooled)} className="w-1/2 rounded-lg" />
                  {t(TEXT.pooled)}
                </div>
              )}
            </>
          ) : (
            <Picture img={stage.out} look="amount" scale={Math.max(top, 1e-9)} label={label} />
          )}
          <p className="text-[11px] leading-snug text-ink-mute">{t(TEXT.mapSize, { side: stage.out.w, top: t(num(top, 2)) })}</p>
        </div>
      </div>
      <div className="mt-3 flex flex-wrap items-start gap-x-6 gap-y-3">
        <Choice label={t(TEXT.stride)} value={String(stride) as '1' | '2'} options={[{ value: '1', label: '1' }, { value: '2', label: '2' }]} onChange={(value) => onChange({ stride: value === '2' ? 2 : 1 })} note={t(TEXT.strideNote)} />
        <div className="pt-5">
          <Check label={t(TEXT.pool)} checked={pool} onChange={(next) => onChange({ pool: next })} note={t(TEXT.poolNote)} />
        </div>
      </div>
    </Section>
  );
}

function KernelEditor({ n, kernel, onChange }: { n: number; kernel: Kernel; onChange: (kernel: Kernel) => void }) {
  const t = useT();
  return (
    <div className="grid grid-cols-3 gap-1">
      {kernel.map((value, i) => (
        <Weight key={i} label={t(TEXT.weight, { n, y: Math.floor(i / 3) + 1, x: (i % 3) + 1 })} value={value} onChange={(next) => onChange(kernel.map((old, j) => (j === i ? next : old)))} />
      ))}
    </div>
  );
}

/** One number of a kernel. What is typed stays as typed until the field is left, so that a lone minus sign is not lost. */
function Weight({ label, value, onChange }: { label: string; value: number; onChange: (value: number) => void }) {
  const [typed, setTyped] = useState<string | null>(null);
  return (
    <input
      type="number"
      min={-LIMIT}
      max={LIMIT}
      step={1}
      value={typed ?? value}
      aria-label={label}
      onChange={({ target }) => {
        setTyped(target.value);
        const next = Math.round(Number(target.value));
        if (target.value !== '' && Number.isFinite(next)) onChange(Math.min(LIMIT, Math.max(-LIMIT, next)));
      }}
      onBlur={() => setTyped(null)}
      className={cx('h-10 w-full min-w-0 rounded-lg border bg-night-950/70 text-center font-mono text-sm text-ink', value > 0 ? 'border-fiber/60' : value < 0 ? 'border-[#e0569f]/70' : 'border-line')}
    />
  );
}

/** The nine products behind one number of the first feature map. */
function Lens({ state, shown, stage, at: [x, y] }: { state: KernelState; shown: Float64Array; stage: Stage; at: Point }) {
  const t = useT();
  const { kernel, stride } = state.layers[0];
  const cell = y * stage.raw.w + x;
  return (
    <Section title={t(TEXT.lens)}>
      <p className="mb-2 text-xs text-ink-mute">{t(TEXT.lensHelp)}</p>
      <div className="grid max-w-[340px] grid-cols-3 gap-1">
        {kernel.map((weight, i) => {
          const pixel = shown[(y * stride + Math.floor(i / 3)) * SIZE + x * stride + (i % 3)];
          return (
            <div key={i} className="rounded-lg border border-line bg-night-950/40 px-1 py-1 text-center font-mono text-[11px]">
              <div className="text-ink-mute">
                {weight < 0 ? `−${-weight}` : weight} × {t(num(pixel, 2))}
              </div>
              <div className="text-ink">{t(num(weight * pixel, 2)).replace('-', '−')}</div>
            </div>
          );
        })}
      </div>
      <p className="mt-2 text-[13px] text-ink">{t(TEXT.lensSum, { raw: t(num(stage.raw.data[cell], 2)).replace('-', '−'), active: t(num(stage.active.data[cell], 2)) })}</p>
      <p className="text-[11px] text-ink-mute">
        {t(TEXT.lensPlace, { x: x + 1, y: y + 1 })} ({mapSide([{ ...state.layers[0], pool: false }])}×{mapSide([{ ...state.layers[0], pool: false }])})
      </p>
    </Section>
  );
}
