import { useMemo, useRef, useState } from 'react';
import type { CustomUnitProps } from '@techverse/domain-contracts';
import { L, useT } from '@techverse/i18n';
import { Button } from '@techverse/ui';
import { BenchRoom, Choice, LineChart, Pick, Section, SERIES, Slider, Stat, StatRow, useFrames, useTask } from '../../../bench';
import { num } from '../../../text';
import { ARMS, MARKETS, ratesAt, STRATEGIES, uncertainty, type Strategy, type WorldId } from './bandit';
import { ByHand, VERSION, VERSION_COLOR } from './ByHand';
import { enter, finish, isOver, next, pull, restartRace, slotKeep, slotTask, turn } from './task';

const TEXT = {
  run: L('Run the race', 'Chạy cuộc đua'),
  pause: L('Pause', 'Tạm dừng'),
  finish: L('To the end', 'Tới cuối'),
  again: L('Race again', 'Đua lại'),
  world: L('World', 'Thế giới'),
  worlds: { steady: L('Steady', 'Ổn định'), drift: L('Changing', 'Thay đổi') },
  race: L('Four strategies, the same visitors', 'Bốn chiến lược, cùng những người khách'),
  progress: L('visitor {n} of {total}', 'khách thứ {n} trên {total}'),
  names: { split: L('Even split, then the winner', 'Chia đều, rồi chọn người thắng'), greedy: L('ε-greedy', 'ε-greedy'), ucb: L('UCB', 'UCB'), thompson: L('Thompson sampling', 'Thompson sampling') },
  regret: L('Clicks lost', 'Lượt bấm bị mất'),
  visitors: L('Visitors, thousands', 'Số khách, nghìn người'),
  chart: L('Line chart of the clicks lost by each strategy. Now: {list}.', 'Biểu đồ số lượt bấm mà mỗi chiến lược đã mất. Hiện tại: {list}.'),
  change: L('the world changes', 'thế giới thay đổi'),
  before: L('before: {n}', 'lần trước: {n}'),
  traffic: L('Who is being shown now', 'Hiện đang cho xem bản nào'),
  share: L('{name}: {list}', '{name}: {list}'),
  best: L('Best version now: {name}, with {rate} clicks', 'Bản tốt nhất lúc này: {name}, {rate} lượt bấm'),
  knobs: L('Knobs', 'Núm vặn'),
  test: L('Even split: visitors in the test', 'Chia đều: số khách trong đợt thử'),
  epsilon: L('ε-greedy: share of random choices', 'ε-greedy: tỷ lệ chọn ngẫu nhiên'),
  bonus: L('UCB: bonus for little-known versions', 'UCB: điểm cộng cho bản ít được biết'),
  memory: L('Memory of the three that adapt', 'Trí nhớ của ba chiến lược thích nghi'),
  all: L('everything', 'nhớ tất cả'),
  latest: L('about the latest {n} visitors', 'khoảng {n} khách gần nhất'),
  floor: L('Guaranteed share for every version', 'Phần bảo đảm cho mỗi phiên bản'),
  known: L('What Thompson sampling knows about each version', 'Thompson sampling biết gì về từng phiên bản'),
  knownNote: L('95% interval in a typical world', 'khoảng tin cậy 95% trong một thế giới điển hình'),
  note: L(
    'Every curve is the average of 40 copies of the world. The click rates are 10%, 14%, 20% and 12%. In the changing world C falls to 6% and D rises to 18% after visitor 2,000.',
    'Mỗi đường là trung bình của 40 bản sao của thế giới. Tỷ lệ bấm là 10%, 14%, 20% và 12%. Trong thế giới thay đổi, sau người khách thứ 2.000, C tụt xuống 6% còn D tăng lên 18%.',
  ),
};

const COLOR: Record<Strategy, string> = { split: SERIES[0], greedy: SERIES[1], ucb: SERIES[2], thompson: SERIES[3] };
const MEMORIES = ['all', '3000', '2000', '1500', '1000', '500', '200', '50'] as const;
const VISITORS_PER_SECOND = 700;
/** About two milliseconds of work. */
const MOST_PER_FRAME = 40;

export function SlotMachines(props: CustomUnitProps) {
  const t = useT();
  const desk = useTask(slotTask, props, slotKeep);
  const { state, act } = desk;
  const { race, knobs, world } = state;
  const [running, setRunning] = useState(false);
  const carry = useRef(0);
  const over = isOver(state);
  const market = MARKETS[world];

  useFrames(running && !over, (elapsed) => {
    carry.current += elapsed;
    if (props.reducedMotion && carry.current < 500) return;
    const visitors = Math.floor((carry.current / 1000) * VISITORS_PER_SECOND);
    if (visitors < 1) return;
    carry.current = 0;
    act((before) => next(before, props.reducedMotion ? visitors : Math.min(visitors, MOST_PER_FRAME)));
  });

  const n = (value: number, digits = 0) => t(num(value, digits));
  const percent = (value: number, digits = 0) => `${n(value * 100, digits)}%`;
  const lines = useMemo(() => STRATEGIES.map((strategy) => ({ id: strategy, name: t(TEXT.names[strategy]), color: COLOR[strategy], points: race.curve.map(([visitor, values]) => [visitor, values[strategy]] as const) })), [race.curve, t]);
  const rates = ratesAt(market, race.visitor);
  const best = rates.indexOf(Math.max(...rates));
  const memory = MEMORIES.find((value) => value === String(knobs.memory)) ?? 'all';

  return (
    <BenchRoom
      desk={desk}
      tools={
        <>
          <Button size="sm" variant="primary" icon={over ? 'restart' : running ? 'pause' : 'play'} onClick={() => (over ? (act(restartRace), setRunning(true)) : setRunning(!running))}>
            {t(over ? TEXT.again : running ? TEXT.pause : TEXT.run)}
          </Button>
          <Button size="sm" icon="next" disabled={over} onClick={() => act(finish)}>
            {t(TEXT.finish)}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-6">
        <ByHand hand={state.hand} onPull={(arm) => act((before) => pull(before, arm))} />

        <Section title={t(TEXT.race)} aside={<span className="font-mono text-[11px] text-ink-mute">{t(TEXT.progress, { n: n(race.visitor), total: n(market.visitors) })}</span>}>
          <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
            <Choice label={t(TEXT.world)} value={world} options={(['steady', 'drift'] as const).map((id) => ({ value: id, label: t(TEXT.worlds[id]) }))} onChange={(id: WorldId) => act((before) => enter(before, id))} />
            <p className="text-xs text-ink-dim">{t(TEXT.best, { name: VERSION[best], rate: percent(rates[best]) })}</p>
          </div>
          <LineChart
            label={t(TEXT.chart, { list: STRATEGIES.map((strategy) => `${t(TEXT.names[strategy])} ${n(race.regret[strategy])}`).join(', ') })}
            lines={lines}
            xLabel={t(TEXT.visitors)}
            yLabel={t(TEXT.regret)}
            x={[0, market.visitors]}
            height={220}
            formatX={(value) => n(value / 1000)}
            formatY={(value) => n(value)}
            marker={market.periods[1] && { value: market.periods[1].from, label: t(TEXT.change) }}
          />
          <div className="mt-3">
            <StatRow>
              {STRATEGIES.map((strategy) => (
                <Stat key={strategy} label={t(TEXT.names[strategy])} value={n(race.regret[strategy])} note={state.previous ? t(TEXT.before, { n: n(state.previous[strategy]) }) : t(TEXT.regret)} />
              ))}
            </StatRow>
          </div>
        </Section>

        <Section title={t(TEXT.traffic)}>
          <ul className="flex flex-col gap-2">
            {STRATEGIES.map((strategy) => {
              const share = race.share[strategy];
              return (
                <li key={strategy} className="text-xs">
                  <div className="mb-0.5 text-ink-dim">{t(TEXT.names[strategy])}</div>
                  <div role="img" aria-label={t(TEXT.share, { name: t(TEXT.names[strategy]), list: share.map((value, arm) => `${VERSION[arm]} ${percent(value)}`).join(', ') })} className="flex h-6 gap-[2px] overflow-hidden rounded-md">
                    {share.map((value, arm) => (
                      <span key={arm} className="grid min-w-0 place-items-center overflow-hidden font-mono text-[11px] font-bold text-night-950" style={{ width: `${value * 100}%`, background: VERSION_COLOR[arm] }}>
                        {value > 0.07 ? VERSION[arm] : ''}
                      </span>
                    ))}
                  </div>
                </li>
              );
            })}
          </ul>
        </Section>

        <div className="grid gap-6 md:grid-cols-2">
          <Section title={t(TEXT.knobs)}>
            <div className="flex flex-col gap-3">
              <Slider label={t(TEXT.test)} value={knobs.testSize} min={0} max={3000} step={200} format={(value) => n(value)} onChange={(testSize) => act((before) => turn(before, { testSize }))} />
              <Slider label={t(TEXT.epsilon)} value={knobs.epsilon} min={0} max={0.5} step={0.01} format={(value) => percent(value)} onChange={(epsilon) => act((before) => turn(before, { epsilon }))} />
              <Slider label={t(TEXT.bonus)} value={knobs.bonus} min={0} max={2} step={0.1} format={(value) => n(value, 1)} onChange={(bonus) => act((before) => turn(before, { bonus }))} />
              <Pick
                label={t(TEXT.memory)}
                value={memory}
                options={MEMORIES.map((value) => ({ value, label: value === 'all' ? t(TEXT.all) : t(TEXT.latest, { n: n(Number(value)) }) }))}
                onChange={(value) => act((before) => turn(before, { memory: value === 'all' ? null : Number(value) }))}
              />
              <Slider label={t(TEXT.floor)} value={knobs.floor} min={0} max={0.25} step={0.01} format={(value) => percent(value)} onChange={(floor) => act((before) => turn(before, { floor }))} />
            </div>
          </Section>
          <Section title={t(TEXT.known)}>
            <StatRow>
              {Array.from({ length: ARMS }, (_, arm) => (
                <Stat key={arm} label={VERSION[arm]} value={race.visitor > 0 ? `± ${percent(uncertainty(race, 'thompson', arm), 1)}` : '–'} note={t(TEXT.knownNote)} />
              ))}
            </StatRow>
            <p className="mt-3 text-[11px] leading-snug text-ink-mute">{t(TEXT.note)}</p>
          </Section>
        </div>
      </div>
    </BenchRoom>
  );
}
