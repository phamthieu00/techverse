import { useCallback, useMemo, useRef, useState } from 'react';
import type { CustomUnitProps } from '@techverse/domain-contracts';
import { L, useT } from '@techverse/i18n';
import { Button } from '@techverse/ui';
import { BenchRoom, Choice, LineChart, Section, SERIES, Slider, Stat, StatRow, useFrames, useTask } from '../../../bench';
import { num } from '../../../text';
import { epsilonAt, greedyRoute, smooth, type Method } from './learner';
import { CellValues, LastUpdate } from './Inside';
import { CELL_NAME, Maze } from './Maze';
import { BRUSHES, chooseMap, forget, gridKeep, gridTask, latestFalls, latestReturn, LATEST, MAP_IDS, MOST_EPISODES, move, paint, practise, reward, slippery, tune, worth, type Brush, type MapId } from './task';

type Speed = 'watch' | 'quick' | 'fast';
/** Moves per second. Even the fastest stays far below a millisecond of work per frame. */
const SPEED: Record<Speed, number> = { watch: 6, quick: 600, fast: 20_000 };
const MOST_PER_FRAME = 2_000;

const TEXT = {
  run: L('Run', 'Chạy'),
  pause: L('Pause', 'Tạm dừng'),
  step: L('One move', 'Một nước đi'),
  hundred: L('100 episodes', '100 lượt chơi'),
  forget: L('Forget everything', 'Quên hết'),
  speed: L('Speed', 'Tốc độ'),
  speeds: { watch: L('Watch', 'Xem từng bước'), quick: L('Quick', 'Nhanh'), fast: L('Fast', 'Rất nhanh') },
  maze: L('Maze', 'Mê cung'),
  maps: { rooms: L('Rooms', 'Căn phòng'), cliff: L('Cliff', 'Vách đá'), prizes: L('Two prizes', 'Hai giải') },
  tool: L('Tool', 'Công cụ'),
  look: L('Look inside', 'Xem bên trong'),
  startTool: L('Start', 'Xuất phát'),
  painting: L('Click or drag over the maze to paint.', 'Bấm hoặc kéo trên mê cung để vẽ.'),
  looking: L('Click a cell to see its four values below.', 'Bấm vào một ô để xem bốn giá trị của nó ở bên dưới.'),
  episode: L('Episodes', 'Số lượt chơi'),
  attempt: L('attempt {n}, {moves} moves', 'lần thử {n}, {moves} nước đi'),
  epsilon: L('Random moves now', 'Nước ngẫu nhiên hiện tại'),
  average: L('Points per episode', 'Điểm mỗi lượt'),
  latest: L('last {n}', '{n} lượt gần nhất'),
  falls: L('Falls into a pit', 'Số lần rơi hố'),
  way: L('Way without random moves', 'Lối đi không ngẫu nhiên'),
  steps: L('{n} steps', '{n} bước'),
  ends: { goal: L('to the big prize', 'tới giải lớn'), snack: L('to the small prize', 'tới giải nhỏ'), pit: L('into a pit', 'rơi xuống hố'), time: L('leads nowhere yet', 'chưa dẫn tới đâu') },
  worth: L('Worth of the way', 'Giá trị của lối đi'),
  best: L('best possible {n}', 'tốt nhất có thể {n}'),
  curve: L('Points per episode', 'Điểm mỗi lượt chơi'),
  curveLabel: L('Line chart of the points per episode, averaged over 20 episodes. The latest value is {n}.', 'Biểu đồ điểm mỗi lượt chơi, lấy trung bình trên 20 lượt. Giá trị mới nhất là {n}.'),
  learning: L('How it learns', 'Cách học'),
  method: L('Value of the next cell', 'Giá trị của ô kế tiếp'),
  methods: { q: L('Q-learning', 'Q-learning'), sarsa: L('SARSA', 'SARSA') },
  methodNote: { q: L('the best move there', 'theo nước tốt nhất ở đó'), sarsa: L('the move it will really make', 'theo nước nó thật sự sẽ đi') },
  alpha: L('α, learning rate', 'α, tốc độ học'),
  gamma: L('γ, discount per step', 'γ, hệ số chiết khấu mỗi bước'),
  epsilonStart: L('ε, random moves at the start', 'ε, nước ngẫu nhiên lúc đầu'),
  decay: L('ε multiplied after each episode by', 'sau mỗi lượt, ε nhân với'),
  world: L('What it gets', 'Phần thưởng và thế giới'),
  big: L('Big prize', 'Giải lớn'),
  small: L('Small prize', 'Giải nhỏ'),
  pit: L('Pit', 'Rơi hố'),
  cost: L('Every step', 'Mỗi bước'),
  slip: L('Slippery floor', 'Sàn trơn'),
  slipNote: L('chance to slide to one side', 'khả năng trượt sang một bên'),
  full: L('5,000 episodes are enough. Forget everything, or change something, to go on.', '5.000 lượt là đủ. Hãy quên hết để bắt đầu lại.'),
};

export function GridWorld(props: CustomUnitProps) {
  const t = useT();
  const desk = useTask(gridTask, props, gridKeep);
  const { state, act } = desk;
  const { world, settings, training } = state;
  const [running, setRunning] = useState(false);
  const [speed, setSpeed] = useState<Speed>('watch');
  const [tool, setTool] = useState<'look' | Brush>('look');
  const [picked, setPicked] = useState<number | null>(null);
  const carry = useRef(0);
  const full = training.episodes >= MOST_EPISODES;

  useFrames(running && !full, (elapsed) => {
    carry.current += elapsed;
    // With less motion the picture changes four times a second; the agent learns just as fast.
    if (props.reducedMotion && carry.current < 250) return;
    const moves = Math.floor((carry.current / 1000) * SPEED[speed]);
    if (moves < 1) return;
    carry.current -= (moves * 1000) / SPEED[speed];
    act((before) => move(before, Math.min(moves, MOST_PER_FRAME * (props.reducedMotion ? 15 : 1))));
  });

  const n = (value: number, digits = 1) => t(num(value, digits));
  const percent = (value: number) => `${n(value * 100, value < 0.1 ? 1 : 0)}%`;
  const route = greedyRoute(world, training.q);
  const { learned, best } = worth(state);
  const curve = useMemo(() => smooth(training.returns, 20), [training.returns]);
  const average = latestReturn(training);
  const shown = picked ?? training.at;

  const use = useCallback(
    (at: number) => {
      setPicked(at);
      if (tool !== 'look') act((before) => paint(before, at, tool));
    },
    [act, tool],
  );
  const pickMap = (map: MapId) => {
    setRunning(false);
    setPicked(null);
    act((before) => chooseMap(before, map));
  };

  return (
    <BenchRoom
      desk={desk}
      tools={
        <>
          <Button size="sm" variant="primary" icon={running && !full ? 'pause' : 'play'} disabled={full} onClick={() => setRunning(!running)}>
            {t(running && !full ? TEXT.pause : TEXT.run)}
          </Button>
          <Button size="sm" icon="next" disabled={running || full} onClick={() => act((before) => move(before, 1))}>
            {t(TEXT.step)}
          </Button>
          <Button size="sm" icon="plus" disabled={full} onClick={() => act((before) => practise(before, 100))}>
            {t(TEXT.hundred)}
          </Button>
          <Button size="sm" variant="ghost" icon="trash" onClick={() => act(forget)}>
            {t(TEXT.forget)}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-end gap-x-5 gap-y-3">
          <Choice label={t(TEXT.maze)} value={state.map} options={MAP_IDS.map((id) => ({ value: id, label: t(TEXT.maps[id]) }))} onChange={pickMap} />
          <Choice label={t(TEXT.speed)} value={speed} options={(['watch', 'quick', 'fast'] as const).map((id) => ({ value: id, label: t(TEXT.speeds[id]) }))} onChange={setSpeed} />
        </div>
        <Choice
          label={t(TEXT.tool)}
          value={tool}
          options={[{ value: 'look' as const, label: t(TEXT.look) }, ...BRUSHES.map((brush) => ({ value: brush, label: t(brush === 'start' ? TEXT.startTool : CELL_NAME[brush]) }))]}
          onChange={setTool}
          note={t(tool === 'look' ? TEXT.looking : TEXT.painting)}
        />

        <Maze world={world} q={training.q} route={route} agent={training.at} picked={shown} glide={running && speed === 'watch' && !props.reducedMotion} onUse={use} />
        {full && <p className="text-xs text-warn">{t(TEXT.full)}</p>}

        <StatRow>
          <Stat label={t(TEXT.episode)} value={n(training.episodes, 0)} note={t(TEXT.attempt, { n: state.attempt, moves: n(training.steps, 0) })} />
          <Stat label={t(TEXT.epsilon)} value={percent(epsilonAt(settings, training.episodes))} />
          <Stat label={t(TEXT.average)} value={training.episodes > 0 ? n(average) : '–'} note={t(TEXT.latest, { n: LATEST })} />
          <Stat label={t(TEXT.falls)} value={n(latestFalls(training), 0)} note={t(TEXT.latest, { n: LATEST })} />
          <Stat label={t(TEXT.way)} value={route.end === 'time' ? '–' : t(TEXT.steps, { n: route.cells.length - 1 })} note={t(TEXT.ends[route.end])} />
          <Stat label={t(TEXT.worth)} value={n(learned, 2)} note={t(TEXT.best, { n: n(best, 2) })} />
        </StatRow>

        <Section title={t(TEXT.curve)}>
          <LineChart
            label={t(TEXT.curveLabel, { n: curve.length > 0 ? n(curve[curve.length - 1][1]) : '–' })}
            lines={[{ id: 'return', name: t(TEXT.average), color: SERIES[0], points: curve }]}
            xLabel={t(TEXT.episode)}
            yLabel={t(TEXT.average)}
            height={170}
            formatX={(value) => n(value, 0)}
            formatY={(value) => n(value, Math.abs(value) < 10 ? 1 : 0)}
          />
        </Section>

        <div className="grid gap-5 md:grid-cols-2">
          <Section title={t(TEXT.learning)}>
            <div className="flex flex-col gap-3">
              <Choice
                label={t(TEXT.method)}
                value={settings.method}
                options={(['q', 'sarsa'] as const).map((id) => ({ value: id, label: t(TEXT.methods[id]) }))}
                onChange={(method: Method) => act((before) => tune(before, { method }))}
                note={t(TEXT.methodNote[settings.method])}
              />
              <Slider label={t(TEXT.alpha)} value={settings.alpha} min={0.05} max={1} step={0.05} format={(value) => n(value, 2)} onChange={(alpha) => act((before) => tune(before, { alpha }))} />
              <Slider label={t(TEXT.gamma)} value={settings.gamma} min={0} max={0.99} step={0.01} format={(value) => n(value, 2)} onChange={(gamma) => act((before) => tune(before, { gamma }))} />
              <Slider label={t(TEXT.epsilonStart)} value={settings.epsilon} min={0} max={1} step={0.05} format={(value) => n(value, 2)} onChange={(epsilon) => act((before) => tune(before, { epsilon }))} />
              <Slider label={t(TEXT.decay)} value={settings.decay} min={0.9} max={1} step={0.005} format={(value) => n(value, 3)} onChange={(decay) => act((before) => tune(before, { decay }))} />
            </div>
          </Section>
          <Section title={t(TEXT.world)}>
            <div className="flex flex-col gap-3">
              <Slider label={t(TEXT.big)} value={world.rewards.goal} min={0} max={20} step={1} format={(value) => `+${n(value, 0)}`} onChange={(goal) => act((before) => reward(before, { goal }))} />
              <Slider label={t(TEXT.small)} value={world.rewards.snack} min={0} max={20} step={1} format={(value) => `+${n(value, 0)}`} onChange={(snack) => act((before) => reward(before, { snack }))} />
              <Slider label={t(TEXT.pit)} value={world.rewards.pit} min={0} max={100} step={5} format={(value) => n(-value, 0)} onChange={(pit) => act((before) => reward(before, { pit }))} />
              <Slider label={t(TEXT.cost)} value={world.rewards.step} min={0} max={2} step={0.05} format={(value) => n(-value, 2)} onChange={(step) => act((before) => reward(before, { step }))} />
              <Slider label={t(TEXT.slip)} value={world.slip} min={0} max={0.4} step={0.05} format={percent} note={t(TEXT.slipNote)} onChange={(slip) => act((before) => slippery(before, slip))} />
            </div>
          </Section>
        </div>

        <div className="grid gap-5 md:grid-cols-2">
          <CellValues q={training.q} at={shown} cell={world.cells[shown]} />
          <LastUpdate last={training.last} settings={settings} cells={world.cells} />
        </div>
      </div>
    </BenchRoom>
  );
}
