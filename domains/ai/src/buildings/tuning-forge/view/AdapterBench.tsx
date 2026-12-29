import { useCallback, useMemo, useState } from 'react';
import type { CustomUnitProps } from '@techverse/domain-contracts';
import { L, useLocale, useT } from '@techverse/i18n';
import { Button } from '@techverse/ui';
import { Bars, BenchRoom, Choice, LineChart, Pixels, Section, SERIES, signed, Slider, Stat, StatRow, useFrames, useTask } from '../../../bench';
import { num } from '../../../text';
import { adapterTask, begin, served } from '../adapter-bench';
import { COLUMNS, directions, houseDesk, RANKS, REPLAY, ROWS, SWAPS, trainable, type Method, type TuningSpec } from '../engine/adapter';
import { DESKS } from '../engine/tickets';

const TEXT = {
  train: L('Train', 'Huấn luyện'),
  pause: L('Pause', 'Tạm dừng'),
  chunk: L('Train 100 steps', 'Huấn luyện 100 bước'),
  reset: L('Back to the base model', 'Về lại mô hình gốc'),
  swaps: L('Exchanged pairs of desks', 'Số cặp bàn đổi chỗ'),
  method: L('What is trained', 'Phần được huấn luyện'),
  full: L('All weights', 'Toàn bộ trọng số'),
  lora: L('LoRA', 'LoRA'),
  rank: L('Rank', 'Rank'),
  rankNote: L('Rank r trains r × (12 + 48) numbers.', 'Rank r huấn luyện r × (12 + 48) con số.'),
  replay: L('Old examples in every batch', 'Ví dụ cũ trong mỗi batch'),
  strength: L('Adapter strength when answering', 'Độ mạnh của adapter khi trả lời'),
  strengthNote: L('0 is the untouched base model, 1 is what was trained.', '0 là mô hình gốc nguyên vẹn, 1 là đúng phần đã huấn luyện.'),
  strengthFull: L('Only with an adapter. Full tuning has overwritten the base model.', 'Chỉ có khi dùng adapter. Huấn luyện toàn bộ đã ghi đè lên mô hình gốc.'),
  step: L('Step', 'Bước'),
  numbers: L('Trained numbers', 'Con số được huấn luyện'),
  ofAll: L('of 576 in the matrix', 'so với 576 trong ma trận'),
  more: L('almost the whole matrix (576)', 'gần bằng cả ma trận (576)'),
  house: L('House tickets', 'Ticket của khách hàng'),
  houseNote: L('desks 1–8, house plan', 'bàn 1–8, sơ đồ của khách'),
  rare: L('Desks without examples', 'Bàn không có ví dụ'),
  rareNote: L('desks 9–12', 'bàn 9–12'),
  standard: L('Standard plan', 'Sơ đồ chuẩn'),
  standardNote: L('all 12 desks, old numbers', 'cả 12 bàn, số cũ'),
  curve: L('Right answers during training', 'Tỷ lệ trả lời đúng trong lúc huấn luyện'),
  curveLabel: L('After {step} steps: {house}% of the house tickets right, {rare}% on the desks without examples.', 'Sau {step} bước: đúng {house}% ticket của khách hàng, {rare}% ở những bàn không có ví dụ.'),
  right: L('Right, %', 'Đúng, %'),
  change: L('What the training has added', 'Phần mà huấn luyện đã cộng thêm'),
  changeLabel: L('Change of the matrix: 12 rows for the desks, 48 columns for the phrases, largest change {max}.', 'Phần thay đổi của ma trận: 12 hàng cho các bàn, 48 cột cho các cụm từ, thay đổi lớn nhất {max}.'),
  changeNote: L('Each group of four columns holds the phrases of one desk. Blue: this phrase now speaks for the desk. Pink: against it.', 'Mỗi nhóm bốn cột là các cụm từ của một bàn. Xanh: cụm từ này giờ ủng hộ bàn đó. Hồng: chống lại.'),
  directions: L('Independent directions in the change', 'Số hướng độc lập trong phần thay đổi'),
  directionsNote: L('The singular values of the change. An adapter of rank r has at most r of them. The matrix has room for 12.', 'Các singular value của phần thay đổi. Adapter rank r có nhiều nhất r giá trị. Ma trận chứa được 12.'),
  untouched: L('Nothing has changed yet.', 'Chưa có gì thay đổi.'),
  plan: L('The plan of the house', 'Sơ đồ bàn của khách hàng'),
};

const STEPS_PER_FRAME = 1;

/** The change as a picture, with the desk of every row beside it. */
function ChangeMap({ change, version, label }: { change: Float64Array; version: number; label: string }) {
  const t = useT();
  const paint = useCallback(
    (context: CanvasRenderingContext2D) => {
      // The training writes into the same array, so the version is what says that there is something new.
      void version;
      const top = change.reduce((most, value) => Math.max(most, Math.abs(value)), 0.5);
      const image = context.createImageData(COLUMNS, ROWS);
      change.forEach((value, n) => image.data.set([...signed(value / top), 255], n * 4));
      context.putImageData(image, 0, 0);
    },
    [change, version],
  );
  return (
    <div className="grid grid-cols-[92px_minmax(0,1fr)] gap-2">
      <ul className="grid text-right text-[10px] leading-none text-ink-dim" style={{ gridTemplateRows: `repeat(${ROWS}, minmax(0, 1fr))` }}>
        {DESKS.map((desk, row) => (
          <li key={desk.id} className="flex min-w-0 items-center justify-end gap-1">
            <span className="truncate">{t(desk.name)}</span>
            <span className="w-4 font-mono text-ink">{row + 1}</span>
          </li>
        ))}
      </ul>
      <Pixels label={label} width={COLUMNS} height={ROWS} paint={paint} className="h-48 w-full rounded-lg border border-line" />
    </div>
  );
}

export function AdapterBench(props: CustomUnitProps) {
  const t = useT();
  const { locale } = useLocale();
  const desk = useTask(adapterTask, props);
  const [running, setRunning] = useState(false);
  const { spec, tuning, strength, version } = desk.state;

  const learn = (steps: number) => {
    // The tuning learns in place, so it runs here, and `act` only makes the bench look again.
    tuning.run(steps);
    desk.act((bench) => (bench.tuning === tuning ? { ...bench, version: bench.version + 1 } : bench));
  };
  useFrames(running, () => learn(STEPS_PER_FRAME));

  const change = (part: Partial<TuningSpec>) => desk.act((bench) => begin({ ...bench.spec, ...part }));
  const now = served(desk.state);
  const percent = (share: number) => num(share * 100, 0)[locale];
  const lora = spec.method === 'lora';
  const strengths = useMemo(() => {
    void version;
    return directions(tuning.change);
  }, [tuning, version]);
  const largest = tuning.change.reduce((most, value) => Math.max(most, Math.abs(value)), 0);
  const tone = (share: number) => (share >= 0.84 ? 'good' : share >= 0.6 ? 'warn' : 'bad');

  return (
    <BenchRoom
      desk={desk}
      tools={
        <>
          {props.reducedMotion ? (
            <Button size="sm" variant="primary" icon="play" onClick={() => learn(100)}>
              {t(TEXT.chunk)}
            </Button>
          ) : (
            <Button size="sm" variant="primary" icon={running ? 'pause' : 'play'} onClick={() => setRunning(!running)}>
              {t(running ? TEXT.pause : TEXT.train)}
            </Button>
          )}
          <Button size="sm" icon="restart" onClick={() => change({})}>
            {t(TEXT.reset)}
          </Button>
        </>
      }
    >
      <div className="grid gap-5 md:grid-cols-[210px_minmax(0,1fr)]">
        <div className="grid content-start gap-4 max-md:order-2 max-md:sm:grid-cols-2">
          <Choice label={t(TEXT.swaps)} value={String(spec.swaps)} options={SWAPS.map((count) => ({ value: String(count), label: String(count) }))} onChange={(value) => change({ swaps: SWAPS.find((count) => String(count) === value) ?? spec.swaps })} />
          <Choice<Method> label={t(TEXT.method)} value={spec.method} options={[{ value: 'lora', label: t(TEXT.lora) }, { value: 'full', label: t(TEXT.full) }]} onChange={(method) => change({ method })} />
          {lora && <Choice label={t(TEXT.rank)} value={String(spec.rank)} options={RANKS.map((rank) => ({ value: String(rank), label: String(rank) }))} onChange={(value) => change({ rank: RANKS.find((rank) => String(rank) === value) ?? spec.rank })} note={t(TEXT.rankNote)} />}
          <Choice label={t(TEXT.replay)} value={String(spec.replay)} options={REPLAY.map((share) => ({ value: String(share), label: `${share * 100}%` }))} onChange={(value) => change({ replay: REPLAY.find((share) => String(share) === value) ?? spec.replay })} />
          <Slider label={t(TEXT.strength)} value={strength} min={0} max={1} step={0.1} disabled={!lora} format={(value) => num(value, 1)[locale]} onChange={(value) => desk.act((bench) => ({ ...bench, strength: value }))} note={t(lora ? TEXT.strengthNote : TEXT.strengthFull)} />
          <div className="min-w-0">
            <div className="mb-1 text-xs text-ink-dim">{t(TEXT.plan)}</div>
            <ol className="grid grid-cols-2 gap-x-3 gap-y-0.5 text-[11px] text-ink-dim">
              {DESKS.map((entry, index) => {
                const moved = houseDesk(index, spec.swaps) !== index;
                return (
                  <li key={entry.id} className="flex items-baseline justify-between gap-1">
                    <span className="truncate">{t(entry.name)}</span>
                    <span className={moved ? 'flex-none font-mono font-semibold text-warn' : 'flex-none font-mono'}>{moved ? `${index + 1}→${houseDesk(index, spec.swaps) + 1}` : index + 1}</span>
                  </li>
                );
              })}
            </ol>
          </div>
        </div>

        <div className="grid min-w-0 content-start gap-4">
          <StatRow>
            <Stat label={t(TEXT.step)} value={num(tuning.step)[locale]} />
            <Stat label={t(TEXT.numbers)} value={num(trainable(spec))[locale]} note={t(spec.method === 'lora' && spec.rank === 8 ? TEXT.more : TEXT.ofAll)} />
            <Stat label={t(TEXT.house)} value={`${percent(now.house)}%`} note={t(TEXT.houseNote)} tone={tone(now.house)} />
            <Stat label={t(TEXT.rare)} value={`${percent(now.rare)}%`} note={t(TEXT.rareNote)} tone={tone(now.rare)} />
            <Stat label={t(TEXT.standard)} value={`${percent(now.standard)}%`} note={t(TEXT.standardNote)} />
          </StatRow>
          <Section title={t(TEXT.change)}>
            <ChangeMap change={tuning.change} version={version} label={t(TEXT.changeLabel, { max: num(largest, 1)[locale] })} />
            <p className="mt-1.5 text-[11px] leading-snug text-ink-mute">{t(TEXT.changeNote)}</p>
          </Section>
          <div className="grid gap-4 lg:grid-cols-2">
            <Section title={t(TEXT.curve)}>
              <LineChart
                label={t(TEXT.curveLabel, { step: tuning.step, house: percent(tuning.history.at(-1)?.house ?? 0), rare: percent(tuning.history.at(-1)?.rare ?? 0) })}
                xLabel={t(TEXT.step)}
                yLabel={t(TEXT.right)}
                height={190}
                x={[0, Math.max(200, tuning.step)]}
                y={[0, 100]}
                formatY={(value) => num(value)[locale]}
                lines={[
                  { id: 'house', name: t(TEXT.house), color: SERIES[0], points: tuning.history.map((moment) => [moment.step, moment.house * 100]) },
                  { id: 'rare', name: t(TEXT.rare), color: SERIES[1], points: tuning.history.map((moment) => [moment.step, moment.rare * 100]) },
                ]}
              />
            </Section>
            <Section title={t(TEXT.directions)}>
              {largest === 0 ? (
                <p className="text-xs text-ink-mute">{t(TEXT.untouched)}</p>
              ) : (
                <Bars label={t(TEXT.directions)} bars={strengths.slice(0, 8).map((value, index) => ({ id: String(index), name: String(index + 1), value, text: num(value, 1)[locale] }))} />
              )}
              <p className="mt-1.5 text-[11px] leading-snug text-ink-mute">{t(TEXT.directionsNote)}</p>
            </Section>
          </div>
        </div>
      </div>
    </BenchRoom>
  );
}
