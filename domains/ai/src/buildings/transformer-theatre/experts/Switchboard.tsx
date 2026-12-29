import { useCallback, useRef, useState } from 'react';
import type { CustomUnitProps } from '@techverse/domain-contracts';
import { L, useT } from '@techverse/i18n';
import { Button, cx } from '@techverse/ui';
import { BenchRoom, Choice, css, LineChart, Pixels, Section, SERIES, signed, Slider, Stat, StatRow, useFrames, useTask } from '../../../bench';
import { RunButton } from '../gpt/views';
import { useNumbers } from '../numbers';
import { answer, createMixture, landscape, parameterCount, route, workPerInput, type Mixture, type MixtureConfig } from './moe';
import { ACTIVE, advanceTraining, BALANCES, busiestOf, ERROR_LIMIT, errorOf, EXPERTS, EXPERTS_KEEP, EXPERTS_TASK, isTrained, LOAD_LIMIT, rebuild, STEPS, WIDTHS, WORK_LIMIT, type Report } from './task';

const TEXT = {
  train: L('Train', 'Huấn luyện'),
  again: L('New weights', 'Trọng số mới'),
  error: L('Mean error', 'Sai số trung bình'),
  most: L('at most {n}', 'nhiều nhất {n}'),
  work: L('Multiplications per input', 'Phép nhân mỗi đầu vào'),
  busiest: L('Busiest expert', 'Expert bận nhất'),
  steps: L('Steps', 'Số bước'),
  of: L('of {n}', 'trên {n}'),
  parameters: L('Parameters in memory', 'Tham số trong bộ nhớ'),
  model: L('The mixture', 'Hỗn hợp'),
  modelNote: L('A change starts a new model.', 'Thay đổi sẽ bắt đầu một mô hình mới.'),
  experts: L('Experts', 'Số expert'),
  width: L('Neurons in each', 'Nơ-ron mỗi expert'),
  active: L('Active per input', 'Được chọn mỗi đầu vào'),
  balance: L('Weight of the balance loss', 'Trọng số của balance loss'),
  curve: L('Error while it learns', 'Sai số trong lúc học'),
  curveLabel: L('Mean error over the training steps. Now {n}.', 'Sai số trung bình theo số bước huấn luyện. Hiện tại {n}.'),
  goal: L('goal', 'mục tiêu'),
  step: L('Step', 'Bước'),
  load: L('Who gets the work', 'Ai nhận việc'),
  loadEmpty: L('The load is measured once training has begun.', 'Tải được đo khi việc huấn luyện bắt đầu.'),
  limit: L('The line marks {n}.', 'Vạch đánh dấu {n}.'),
  expert: L('Expert {n}', 'Expert {n}'),
  maps: L('The square, seen from above', 'Hình vuông nhìn từ trên xuống'),
  territory: L('Who computes where', 'Ai tính ở đâu'),
  territoryLabel: L('Map of the square. Each number marks the part of one expert. Experts in use: {list}.', 'Bản đồ hình vuông. Mỗi số đánh dấu phần của một expert. Các expert đang được dùng: {list}.'),
  learned: L('What the mixture answers', 'Hỗn hợp trả lời'),
  learnedLabel: L('Heights the mixture has learned: pink below zero, dark near zero, blue above.', 'Độ cao mà hỗn hợp đã học: hồng là dưới không, tối là gần không, xanh là trên không.'),
  truth: L('The landscape itself', 'Địa hình thật'),
  truthLabel: L('The heights to be learned: pink below zero, dark near zero, blue above.', 'Độ cao cần học: hồng là dưới không, tối là gần không, xanh là trên không.'),
  mapsNote: L('The dashed circle is the busy corner: two of three inputs come from there. Heights are pink below zero, dark near zero and blue above. Put the cross on a point to ask the router.', 'Vòng nét đứt là góc đông đúc: hai trong ba đầu vào đến từ đó. Độ cao dưới không màu hồng, gần không màu tối, trên không màu xanh. Đặt dấu chữ thập vào một điểm để hỏi router.'),
  east: L('Cross, left to right', 'Dấu chữ thập, trái sang phải'),
  north: L('Cross, bottom to top', 'Dấu chữ thập, dưới lên trên'),
  asked: L('The router at this point: {list}. Expert {chosen} computes. Answer {answer}, true height {truth}.', 'Router tại điểm này: {list}. Expert {chosen} tính. Trả lời {answer}, độ cao thật {truth}.'),
};

/** Cells along one side of the maps. */
const GRID = 44;
const middle = (cell: number) => ((cell + 0.5) / GRID) * 2 - 1;
/** Work per frame: at most this long, and never so many steps that the borders jump. */
const BUDGET = 7;
const STEPS_PER_FRAME = 14;

interface View {
  run: number;
  /** The first chosen expert and the answer for every cell, from the top left. */
  owner: number[];
  heights: number[];
}

const cells = Array.from({ length: GRID * GRID }, (_, i) => [middle(i % GRID), -middle(Math.floor(i / GRID))] as const);
const TRUTH = cells.map(([x, y]) => landscape(x, y));

function survey(mixture: Mixture, run: number): View {
  return { run, owner: cells.map(([x, y]) => route(mixture, x, y).chosen[0]), heights: cells.map(([x, y]) => answer(mixture, x, y)) };
}

/** Where to write the number of an expert: the cell of its part that lies closest to the middle of the part. */
function labelsOf(owner: readonly number[]): { expert: number; x: number; y: number }[] {
  return [...new Set(owner)].sort((a, b) => a - b).map((expert) => {
    const own = owner.flatMap((e, i) => (e === expert ? [{ x: i % GRID, y: Math.floor(i / GRID) }] : []));
    const cx0 = own.reduce((sum, { x }) => sum + x, 0) / own.length;
    const cy0 = own.reduce((sum, { y }) => sum + y, 0) / own.length;
    const far = ({ x, y }: { x: number; y: number }) => (x - cx0) ** 2 + (y - cy0) ** 2;
    return { expert, ...own.reduce((best, cell) => (far(cell) < far(best) ? cell : best)) };
  });
}

const shade = (height: number) => css(signed(Math.max(-1, Math.min(1, height / 1.5))));

export function Switchboard({ unit, onComplete }: CustomUnitProps) {
  const t = useT();
  const { n, exact, percent } = useNumbers();
  const desk = useTask(EXPERTS_TASK, { unit, onComplete }, EXPERTS_KEEP);
  const { state, act } = desk;
  const { config, report, running, run } = state;
  const trainer = useRef<{ run: number; mixture: Mixture; report: Report } | null>(null);
  const [view, setView] = useState<View | null>(null);
  const [cross, setCross] = useState({ x: 0.5, y: 0.45 });
  const [asked, setAsked] = useState<{ run: number; chances: number[]; chosen: number[]; answer: number } | null>(null);

  const inquire = (mixture: Mixture, { x, y }: { x: number; y: number }) => setAsked({ run, ...route(mixture, x, y), answer: answer(mixture, x, y) });

  useFrames(running, () => {
    if (trainer.current?.run !== run) trainer.current = { run, mixture: createMixture(config), report };
    const { mixture, report: before } = trainer.current;
    const begin = performance.now();
    let latest = before;
    for (let i = 0; i < STEPS_PER_FRAME && performance.now() - begin < BUDGET; i++) latest = advanceTraining(mixture, latest) ?? latest;
    if (latest === before) return;
    trainer.current.report = latest;
    act((now) => (now.run === run ? { ...now, report: latest, running: now.running && !isTrained(latest) } : now));
    setView(survey(mixture, run));
    inquire(mixture, cross);
  });

  const restart = () => {
    trainer.current = null;
    setView(null);
    setAsked(null);
    desk.restart();
  };
  const build = (change: Partial<MixtureConfig>) => act((before) => rebuild(before, change));
  const move = (change: Partial<typeof cross>) => {
    const next = { ...cross, ...change };
    setCross(next);
    if (trainer.current?.run === run) inquire(trainer.current.mixture, next);
  };

  const seen = view?.run === run ? view : null;
  const reply = asked?.run === run ? asked : null;
  const error = errorOf(report);
  const busiest = busiestOf(report);
  const work = workPerInput(config);
  const labels = seen ? labelsOf(seen.owner) : [];
  const numbers = (values: readonly number[]) => values.map((value) => ({ value: String(value), label: String(value) }));

  return (
    <BenchRoom
      desk={{ ...desk, restart }}
      tools={
        <>
          {!isTrained(report) && <RunButton running={running} start={t(TEXT.train)} onClick={() => act((before) => ({ ...before, running: !before.running }))} />}
          <Button size="sm" variant="ghost" icon="restart" disabled={report.step === 0} onClick={() => build({})}>
            {t(TEXT.again)}
          </Button>
        </>
      }
    >
      <div className="flex min-w-0 flex-col gap-6">
        <StatRow>
          <Stat label={t(TEXT.error)} value={error === null ? '–' : n(error, 3)} note={t(TEXT.most, { n: exact(ERROR_LIMIT) })} tone={error !== null && error <= ERROR_LIMIT ? 'good' : 'plain'} />
          <Stat label={t(TEXT.work)} value={String(work)} note={t(TEXT.most, { n: WORK_LIMIT })} tone={work <= WORK_LIMIT ? 'good' : 'warn'} />
          <Stat label={t(TEXT.busiest)} value={report.step > 0 ? percent(busiest) : '–'} note={t(TEXT.most, { n: percent(LOAD_LIMIT) })} tone={report.step === 0 ? 'plain' : busiest <= LOAD_LIMIT ? 'good' : 'warn'} />
          <Stat label={t(TEXT.steps)} value={n(report.step)} note={t(TEXT.of, { n: n(STEPS) })} />
          <Stat label={t(TEXT.parameters)} value={n(parameterCount(config))} />
        </StatRow>

        <Section title={t(TEXT.model)}>
          <div className="grid gap-3 sm:grid-cols-2">
            <Choice label={t(TEXT.experts)} value={String(config.experts)} options={numbers(EXPERTS)} onChange={(value) => build({ experts: Number(value) })} />
            <Choice label={t(TEXT.width)} value={String(config.width)} options={numbers(WIDTHS)} onChange={(value) => build({ width: Number(value) })} />
            <Choice label={t(TEXT.active)} value={String(config.active)} options={numbers(ACTIVE.filter((value) => value <= config.experts))} onChange={(value) => build({ active: Number(value) })} />
            <Slider label={t(TEXT.balance)} value={BALANCES.findIndex((value) => value === config.balance)} min={0} max={BALANCES.length - 1} step={1} format={(index) => exact(BALANCES[index])} onChange={(index) => build({ balance: BALANCES[index] })} note={t(TEXT.modelNote)} />
          </div>
        </Section>

        <Section title={t(TEXT.maps)}>
          <div className="grid gap-3 sm:grid-cols-3">
            <Plate title={t(TEXT.territory)} label={t(TEXT.territoryLabel, { list: labels.map(({ expert }) => expert + 1).join(', ') || '–' })} colors={seen?.owner.map(territory) ?? null} cross={cross} labels={labels} onPoint={move} />
            <Plate title={t(TEXT.learned)} label={t(TEXT.learnedLabel)} colors={seen?.heights.map(shade) ?? null} cross={cross} onPoint={move} />
            <Plate title={t(TEXT.truth)} label={t(TEXT.truthLabel)} colors={TRUTH_COLORS} cross={cross} onPoint={move} />
          </div>
          <p className="mt-2 text-[11px] leading-snug text-ink-mute">{t(TEXT.mapsNote)}</p>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <Slider label={t(TEXT.east)} value={cross.x} min={-1} max={1} step={0.05} format={(value) => n(value, 2)} onChange={(x) => move({ x })} />
            <Slider label={t(TEXT.north)} value={cross.y} min={-1} max={1} step={0.05} format={(value) => n(value, 2)} onChange={(y) => move({ y })} />
          </div>
          {reply && (
            <p className="mt-2 text-[13px] leading-relaxed text-ink-dim">
              {t(TEXT.asked, {
                list: reply.chances.map((chance, e) => `${e + 1}: ${percent(chance)}`).join(', '),
                chosen: reply.chosen.map((expert) => expert + 1).join(' + '),
                answer: n(reply.answer, 2),
                truth: n(landscape(cross.x, cross.y), 2),
              })}
            </p>
          )}
        </Section>

        <div className="grid gap-6 lg:grid-cols-2">
          <Section title={t(TEXT.load)}>
            {report.step === 0 ? (
              <p className="text-[13px] text-ink-mute">{t(TEXT.loadEmpty)}</p>
            ) : (
              <>
                <ul className="flex flex-col gap-1.5">
                  {report.share.map((part, expert) => (
                    <li key={expert} className="grid grid-cols-[70px_minmax(0,1fr)_40px] items-center gap-2 text-xs">
                      <span className="text-ink-dim">{t(TEXT.expert, { n: expert + 1 })}</span>
                      <span className="relative block h-3.5 rounded bg-night-950/60">
                        <span className="block h-full rounded-r" style={{ width: `${part * 100}%`, background: SERIES[expert % SERIES.length] }} />
                        <span className="absolute -inset-y-0.5 w-0.5 bg-ink" style={{ left: `${LOAD_LIMIT * 100}%` }} aria-hidden="true" />
                      </span>
                      <span className={cx('text-right font-mono', part > LOAD_LIMIT ? 'text-warn' : 'text-ink')}>{percent(part)}</span>
                    </li>
                  ))}
                </ul>
                <p className="mt-2 text-[11px] text-ink-mute">{t(TEXT.limit, { n: percent(LOAD_LIMIT) })}</p>
              </>
            )}
          </Section>
          <Section title={t(TEXT.curve)}>
            <LineChart
              label={t(TEXT.curveLabel, { n: error === null ? '–' : n(error, 3) })}
              lines={[{ id: 'error', name: t(TEXT.error), color: SERIES[0], points: report.curve }]}
              xLabel={t(TEXT.step)}
              yLabel={t(TEXT.error)}
              x={[0, STEPS]}
              y={[0, 0.8]}
              height={190}
              formatX={exact}
              formatY={exact}
              target={{ value: ERROR_LIMIT, label: t(TEXT.goal) }}
            />
          </Section>
        </div>
      </div>
    </BenchRoom>
  );
}

const TRUTH_COLORS = TRUTH.map(shade);

/** Five colours for up to eight experts: the last three get a finer, darker weave. The numbers on the map tell them apart in any case. */
function territory(expert: number, cell: number): string {
  const color = SERIES[expert % SERIES.length];
  return expert >= SERIES.length && (cell + Math.floor(cell / GRID)) % 2 === 0 ? '#0b1030' : color;
}

interface PlateProps {
  title: string;
  label: string;
  colors: readonly string[] | null;
  cross: { x: number; y: number };
  labels?: readonly { expert: number; x: number; y: number }[];
  onPoint: (at: { x: number; y: number }) => void;
}

/** One map of the square. The sliders below do the same as a tap on it. */
function Plate({ title, label, colors, cross, labels = [], onPoint }: PlateProps) {
  const paint = useCallback(
    (context: CanvasRenderingContext2D) => {
      context.fillStyle = '#141a4a';
      context.fillRect(0, 0, GRID, GRID);
      colors?.forEach((color, i) => {
        context.fillStyle = color;
        context.fillRect(i % GRID, Math.floor(i / GRID), 1, 1);
      });
    },
    [colors],
  );
  const at = (value: number) => ((value + 1) / 2) * GRID;
  return (
    <figure className="min-w-0">
      <figcaption className="mb-1 text-xs text-ink-dim">{title}</figcaption>
      <div
        className="relative mx-auto aspect-square w-full max-w-[260px] cursor-crosshair overflow-hidden rounded-lg border border-line"
        onClick={(event) => {
          const box = event.currentTarget.getBoundingClientRect();
          if (box.width === 0) return;
          const part = (value: number) => Math.round(Math.max(-1, Math.min(1, value * 2 - 1)) * 20) / 20;
          onPoint({ x: part((event.clientX - box.left) / box.width), y: -part((event.clientY - box.top) / box.height) });
        }}
      >
        <Pixels label={label} width={GRID} height={GRID} paint={paint} className="block h-full w-full" />
        <svg viewBox={`0 0 ${GRID} ${GRID}`} className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden="true">
          <circle cx={at(0.5)} cy={at(-0.45)} r={GRID * 0.22} fill="none" stroke="#eef0ff" strokeWidth={0.35} strokeDasharray="1.2 0.9" />
          {labels.map(({ expert, x, y }) => (
            <text key={expert} x={x + 0.5} y={y + 2} textAnchor="middle" fontSize={5} fontWeight={700} fill="#ffffff" stroke="#0b1030" strokeWidth={1.2} paintOrder="stroke">
              {expert + 1}
            </text>
          ))}
          <path d={`M ${at(cross.x) - 2} ${at(-cross.y)} h 4 M ${at(cross.x)} ${at(-cross.y) - 2} v 4`} stroke="#ffd166" strokeWidth={0.8} />
        </svg>
      </div>
    </figure>
  );
}
