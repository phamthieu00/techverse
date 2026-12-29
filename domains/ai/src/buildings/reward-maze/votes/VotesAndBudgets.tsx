import { useMemo, useRef, useState } from 'react';
import type { CustomUnitProps } from '@techverse/domain-contracts';
import { L, useT } from '@techverse/i18n';
import { Button, cx } from '@techverse/ui';
import { BenchRoom, Choice, LineChart, Section, SERIES, Slider, Stat, StatRow, useFrames, useTask } from '../../../bench';
import { num } from '../../../text';
import { Ballots, lastSecond, SHOWN } from './Ballots';
import { KIND_NAME } from './names';
import { change, FIRST, LIMITS, votesKeep, votesTask } from './task';
import { KINDS, MAX_SAMPLES, runStream, type Kind, type Outcome, type Picker, type Setup } from './votes';

const TEXT = {
  watch: L('Watch twenty tasks', 'Xem hai mươi tác vụ'),
  stop: L('Stop', 'Dừng'),
  accuracy: L('Right answers', 'Trả lời đúng'),
  cost: L('Cost of 1,000 tasks', 'Chi phí cho 1.000 tác vụ'),
  latency: L('95% are done within', '95% xong trong vòng'),
  seconds: L('{n} s', '{n} giây'),
  goalLeast: L('service: at least {n}', 'dịch vụ: ít nhất {n}'),
  goalMost: L('service: at most {n}', 'dịch vụ: nhiều nhất {n}'),
  kinds: L('By kind of task', 'Theo loại tác vụ'),
  kindRow: L('{name}: {right} right, {share} at the thinking model', '{name}: đúng {right}, {share} ở mô hình suy nghĩ'),
  sent: L('{share} think', '{share} suy nghĩ'),
  router: L('Router', 'Bộ định tuyến'),
  routerPicture: L('How hard the tasks look to the router. Everything right of the line goes to the thinking model.', 'Tác vụ trông khó tới đâu trong mắt bộ định tuyến. Mọi thứ bên phải vạch được gửi sang mô hình suy nghĩ.'),
  threshold: L('Send to the thinking model above', 'Gửi sang mô hình suy nghĩ khi vượt quá'),
  none: L('never', 'không bao giờ'),
  everything: L('always', 'luôn luôn'),
  easy: L('looks easy', 'trông dễ'),
  hard: L('looks hard', 'trông khó'),
  levers: L('While they answer', 'Trong lúc trả lời'),
  quick: L('Samples at the quick model', 'Số mẫu ở mô hình nhanh'),
  think: L('Samples at the thinking model', 'Số mẫu ở mô hình suy nghĩ'),
  budget: L('Thinking budget, tokens', 'Ngân sách suy nghĩ, token'),
  picker: L('Who picks among the samples', 'Ai chọn giữa các mẫu'),
  pickers: { vote: L('Majority vote', 'Bỏ phiếu đa số'), check: L('Checker, then vote', 'Kiểm tra rồi bỏ phiếu') },
  checker: L('Checker turns down a wrong calculation', 'Bộ kiểm tra loại được phép tính sai'),
  checkerNote: L('It is a model call of its own: 200 tokens at the high price for every sample. Facts from memory it can hardly judge.', 'Nó là một lời gọi mô hình riêng: 200 token theo giá cao cho mỗi mẫu. Với dữ kiện từ trí nhớ thì nó hầu như không đánh giá được.'),
  curve: L('Calculations right with the quick model, by number of samples', 'Tỷ lệ phép tính đúng của mô hình nhanh, theo số mẫu'),
  curveLabel: L('Line chart. With votes from {a} to {b}, with the checker up to {c}.', 'Biểu đồ. Bỏ phiếu từ {a} tới {b}, có bộ kiểm tra tới {c}.'),
  samples: L('Samples', 'Số mẫu'),
  right: L('Right', 'Đúng'),
  simplified: L(
    'Simplified: whether a sample is right is drawn at random with a chance that depends on the task. Prices, speeds and chances are assumptions of this lab. Votes, tokens, waiting times and costs are counted over 1,000 tasks. A real setting has to be confirmed on tasks that were not used to choose it.',
    'Đơn giản hoá: một mẫu đúng hay sai là do gieo ngẫu nhiên, với xác suất tuỳ vào tác vụ. Giá, tốc độ và xác suất là giả định của bài thực hành này. Số phiếu, token, thời gian chờ và chi phí thì được đếm trên 1.000 tác vụ. Ngoài đời, một thiết lập phải được xác nhận trên những tác vụ chưa dùng để chọn ra nó.',
  ),
};

const KIND_COLOR: Record<Kind, string> = { lookup: SERIES[0], maths: SERIES[2], facts: SERIES[4] };
const BINS = 20;
/** One second on the page is ten seconds of the service. */
const FASTER = 10;
const COUNTS = Array.from({ length: (MAX_SAMPLES + 1) / 2 }, (_, index) => 2 * index + 1);

function Router({ outcomes, threshold, label }: { outcomes: readonly Outcome[]; threshold: number; label: string }) {
  const t = useT();
  const bins = useMemo(() => {
    const counts = Array.from({ length: BINS }, () => ({ lookup: 0, maths: 0, facts: 0 }));
    for (const outcome of outcomes) counts[Math.min(BINS - 1, Math.floor(outcome.looks * BINS))][outcome.kind]++;
    return counts;
  }, [outcomes]);
  const top = Math.max(...bins.map((bin) => bin.lookup + bin.maths + bin.facts));
  const H = 84;
  return (
    <figure>
      <svg viewBox={`0 0 400 ${H + 4}`} role="img" aria-label={label} className="block h-auto w-full">
        <rect x={threshold * 400} y={0} width={400 - threshold * 400} height={H} fill="rgb(224 86 159 / 0.14)" />
        {bins.map((bin, index) => {
          let y = H;
          return KINDS.map((kind) => {
            const height = (bin[kind] / top) * (H - 6);
            y -= height;
            return <rect key={`${kind}${index}`} x={index * 20 + 1.5} y={y} width={17} height={Math.max(0, height - 1)} rx={1.5} fill={KIND_COLOR[kind]} />;
          });
        })}
        <line x1={threshold * 400} x2={threshold * 400} y1={0} y2={H + 4} stroke="#ffd166" strokeWidth={2} />
      </svg>
      <div className="mt-1 flex justify-between text-[10.5px] text-ink-mute">
        <span>{t(TEXT.easy)}</span>
        <span>{t(TEXT.hard)}</span>
      </div>
    </figure>
  );
}

export function VotesAndBudgets(props: CustomUnitProps) {
  const t = useT();
  const desk = useTask(votesTask, props, votesKeep);
  const { setup, report } = desk.state;
  const [clock, setClock] = useState<number | null>(null);
  const [picked, setPicked] = useState(5);
  const carry = useRef(0);
  const end = lastSecond(report.outcomes);

  useFrames(clock !== null, (elapsed) => {
    carry.current += elapsed;
    if (props.reducedMotion && carry.current < 500) return;
    const passed = (carry.current / 1000) * FASTER;
    carry.current = 0;
    setClock((now) => (now === null || now + passed >= end ? null : now + passed));
  });

  const n = (value: number, digits = 0) => t(num(value, digits));
  const percent = (value: number, digits = 0) => `${n(value * 100, digits)}%`;
  const dollars = (value: number) => `$${n(value, 2)}`;
  const turn = (part: Partial<Setup>) => {
    setClock(null);
    desk.act((before) => change(before, part));
  };
  const curves = useMemo(() => {
    const at = (picker: Picker) => COUNTS.map((count) => [count, runStream({ ...FIRST, quickSamples: count, picker, checker: setup.checker }).perKind.maths] as const);
    return { vote: at('vote'), check: at('check') };
  }, [setup.checker]);

  return (
    <BenchRoom
      desk={desk}
      tools={
        <Button size="sm" variant="primary" icon={clock === null ? 'play' : 'close'} onClick={() => setClock(clock === null ? 0 : null)}>
          {t(clock === null ? TEXT.watch : TEXT.stop)}
        </Button>
      }
    >
      <div className="flex flex-col gap-6">
        <StatRow>
          <Stat label={t(TEXT.accuracy)} value={percent(report.accuracy, 1)} note={t(TEXT.goalLeast, { n: percent(LIMITS.accuracy) })} tone={report.accuracy >= LIMITS.accuracy ? 'good' : 'plain'} />
          <Stat label={t(TEXT.cost)} value={dollars(report.cost)} note={t(TEXT.goalMost, { n: dollars(LIMITS.cost) })} tone={report.cost <= LIMITS.cost ? 'good' : 'bad'} />
          <Stat label={t(TEXT.latency)} value={t(TEXT.seconds, { n: n(report.p95, 1) })} note={t(TEXT.goalMost, { n: t(TEXT.seconds, { n: LIMITS.seconds }) })} tone={report.p95 <= LIMITS.seconds ? 'good' : 'bad'} />
        </StatRow>

        <Section title={t(TEXT.kinds)}>
          <ul className="flex flex-col gap-2">
            {KINDS.map((kind) => (
              <li key={kind} aria-label={t(TEXT.kindRow, { name: t(KIND_NAME[kind]), right: percent(report.perKind[kind]), share: percent(report.routed[kind]) })} className="grid grid-cols-[88px_minmax(0,1fr)_38px_84px] items-center gap-2 text-xs">
                <span className="flex items-center gap-1.5 text-ink-dim">
                  <span className="h-2.5 w-2.5 flex-none rounded-sm" style={{ background: KIND_COLOR[kind] }} />
                  {t(KIND_NAME[kind])}
                </span>
                <span className="h-3.5 rounded bg-night-700/50">
                  <span className={cx('block h-full rounded', !props.reducedMotion && 'transition-[width] duration-300')} style={{ width: `${report.perKind[kind] * 100}%`, background: KIND_COLOR[kind] }} />
                </span>
                <span className="text-right font-mono text-ink">{percent(report.perKind[kind])}</span>
                <span className="text-right text-[11px] text-ink-mute">{t(TEXT.sent, { share: percent(report.routed[kind]) })}</span>
              </li>
            ))}
          </ul>
        </Section>

        <div className="grid gap-6 md:grid-cols-2">
          <Section title={t(TEXT.router)}>
            <p className="mb-2 text-[11px] leading-snug text-ink-mute">{t(TEXT.routerPicture)}</p>
            <Router outcomes={report.outcomes} threshold={setup.threshold} label={t(TEXT.routerPicture)} />
            <div className="mt-2">
              <Slider label={t(TEXT.threshold)} value={setup.threshold} min={0} max={1} step={0.05} format={(value) => (value === 1 ? t(TEXT.none) : value === 0 ? t(TEXT.everything) : n(value, 2))} onChange={(threshold) => turn({ threshold })} />
            </div>
          </Section>
          <Section title={t(TEXT.levers)}>
            <div className="flex flex-col gap-3">
              <Slider label={t(TEXT.quick)} value={setup.quickSamples} min={1} max={MAX_SAMPLES} step={2} onChange={(quickSamples) => turn({ quickSamples })} />
              <Slider label={t(TEXT.budget)} value={setup.budget} min={250} max={6000} step={250} format={(value) => n(value)} onChange={(budget) => turn({ budget })} />
              <Slider label={t(TEXT.think)} value={setup.thinkSamples} min={1} max={MAX_SAMPLES} step={2} onChange={(thinkSamples) => turn({ thinkSamples })} />
              <Choice label={t(TEXT.picker)} value={setup.picker} options={(['vote', 'check'] as const).map((id) => ({ value: id, label: t(TEXT.pickers[id]) }))} onChange={(picker: Picker) => turn({ picker })} />
              <Slider label={t(TEXT.checker)} value={setup.checker} min={0.5} max={1} step={0.05} format={(value) => percent(value)} disabled={setup.picker === 'vote'} note={t(TEXT.checkerNote)} onChange={(checker) => turn({ checker })} />
            </div>
          </Section>
        </div>

        <Ballots outcomes={report.outcomes} clock={clock} picked={Math.min(picked, SHOWN - 1)} deadline={LIMITS.seconds} onPick={setPicked} />

        <Section title={t(TEXT.curve)}>
          <LineChart
            label={t(TEXT.curveLabel, { a: percent(curves.vote[0][1]), b: percent(curves.vote[curves.vote.length - 1][1]), c: percent(curves.check[curves.check.length - 1][1]) })}
            lines={[
              { id: 'vote', name: t(TEXT.pickers.vote), color: SERIES[0], points: curves.vote },
              { id: 'check', name: t(TEXT.pickers.check), color: SERIES[1], points: curves.check, dashed: true },
            ]}
            xLabel={t(TEXT.samples)}
            yLabel={t(TEXT.right)}
            y={[0, 1]}
            height={180}
            formatY={(value) => percent(value)}
          />
          <p className="mt-3 text-[11px] leading-snug text-ink-mute">{t(TEXT.simplified)}</p>
        </Section>
      </div>
    </BenchRoom>
  );
}
