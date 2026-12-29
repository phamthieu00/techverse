import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CustomUnitProps, UnitMeta } from '@techverse/domain-contracts';
import { L, same } from '@techverse/i18n';
import { advance, BenchRoom, FRESH, LineChart, openHint, random, runFrom, scoreOf, ticks, useTask, type Keep, type Task } from './index';

const unit: UnitMeta = { id: 'ai.test.bench', kind: 'lab', title: L('Bench', 'Bàn'), summary: L('s', 't'), minutes: 5 };

const goal = (id: string, least: number, show = false) => ({
  id,
  text: same(`Reach ${least}`),
  hint: same(`Hint ${least}`),
  done: (state: number) => state >= least,
  ...(show ? { show: (state: number) => Math.max(state, least) } : {}),
});
const steps: Task<number> = { id: 'steps', scored: false, mode: 'steps', brief: same('Count.'), debrief: same('Counted.'), start: () => 0, goals: [goal('one', 1, true), goal('three', 3)] };
const scored: Task<number> = { ...steps, id: 'scored', scored: true, mode: 'state' };
const keep: Keep<number> = { pack: (state) => state, unpack: (raw) => (typeof raw === 'number' ? raw : null) };

describe('a run', () => {
  it('ticks steps in order and keeps them', () => {
    const first = advance(steps, FRESH, 5);
    expect(first.reached).toEqual(['one']);
    expect(advance(steps, first, 0)).toBe(first);
    expect(advance(steps, first, 5)).toMatchObject({ reached: ['one', 'three'], finished: true });
  });

  it('wants everything at once in state mode, and unticks what no longer holds', () => {
    const some = advance(scored, FRESH, 1);
    expect(some.reached).toEqual(['one']);
    expect(advance(scored, some, 0).reached).toEqual([]);
    const all = advance(scored, some, 3);
    expect(all.finished).toBe(true);
    expect(advance(scored, all, 0)).toBe(all);
  });

  it('charges a hint once and never drops below 20', () => {
    const run = openHint(openHint(FRESH, 'one'), 'one');
    expect(scoreOf(run)).toBe(85);
    expect(scoreOf({ ...run, misses: 9 })).toBe(20);
  });

  it('takes back only what the task knows', () => {
    expect(runFrom(steps, { reached: ['one', 'gone'], hints: 'x', misses: -1, finished: true })).toEqual({ reached: ['one'], hints: [], misses: 0, finished: false });
    expect(runFrom(steps, null)).toBe(FRESH);
  });
});

describe('random', () => {
  it('repeats for the same seed and looks normal', () => {
    const values = (seed: number) => {
      const source = random(seed);
      return Array.from({ length: 4000 }, () => source.normal());
    };
    expect(values(7)).toEqual(values(7));
    expect(values(7)).not.toEqual(values(8));
    const list = values(1);
    const mean = list.reduce((a, b) => a + b) / list.length;
    expect(Math.abs(mean)).toBeLessThan(0.06);
    expect(list.reduce((a, b) => a + (b - mean) ** 2, 0) / list.length).toBeCloseTo(1, 1);
    expect(random(3).shuffle([1, 2, 3, 4]).sort()).toEqual([1, 2, 3, 4]);
    expect(random(3).weighted([0, 1, 0])).toBe(1);
  });
});

function Counter({ task, ...props }: CustomUnitProps & { task: Task<number> }) {
  const desk = useTask(task, props, keep);
  return (
    <BenchRoom desk={desk}>
      <button type="button" onClick={() => desk.act((state) => state + 1)}>
        add
      </button>
      <button type="button" onClick={desk.miss}>
        wrong
      </button>
      <span data-testid="state">{desk.state}</span>
    </BenchRoom>
  );
}

describe('the room', () => {
  beforeEach(() => sessionStorage.clear());

  it('reports completion once, with the score', () => {
    const onComplete = vi.fn();
    render(<Counter task={scored} unit={unit} reducedMotion onComplete={onComplete} />);
    fireEvent.click(screen.getAllByRole('button', { name: 'Hint' })[0]);
    expect(screen.getByText('Hint 1')).toBeTruthy();
    fireEvent.click(screen.getByText('wrong'));
    for (let i = 0; i < 5; i++) fireEvent.click(screen.getByText('add'));
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(onComplete).toHaveBeenCalledWith({ score: 65, hintsUsed: 1, attempts: 2 });
    expect(screen.getByText('Counted.')).toBeTruthy();
    // A challenge explains, but does not do the work.
    expect(screen.queryByRole('button', { name: 'Do this step for me' })).toBeNull();
  });

  it('can do a step of a lab, survives a reload, and starts over', () => {
    vi.useFakeTimers();
    const first = render(<Counter task={steps} unit={unit} reducedMotion onComplete={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Hint' }));
    fireEvent.click(screen.getByRole('button', { name: 'Do this step for me' }));
    expect(screen.getByTestId('state').textContent).toBe('1');
    act(() => vi.advanceTimersByTime(500));
    first.unmount();
    vi.useRealTimers();
    render(<Counter task={steps} unit={unit} reducedMotion onComplete={() => {}} />);
    expect(screen.getByTestId('state').textContent).toBe('1');
    expect(screen.getByText('1 of 2 done')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Start over' }));
    expect(screen.getByText('0 of 2 done')).toBeTruthy();
  });

  it('ticks what already holds at the start, where everything has to hold together', () => {
    const { unmount } = render(<Counter task={{ ...scored, start: () => 1 }} unit={unit} reducedMotion onComplete={() => {}} />);
    expect(screen.getByText('1 of 2 done')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Start over' }));
    expect(screen.getByText('1 of 2 done')).toBeTruthy();
    unmount();
    sessionStorage.clear();
    render(<Counter task={{ ...steps, start: () => 1 }} unit={unit} reducedMotion onComplete={() => {}} />);
    expect(screen.getByText('0 of 2 done')).toBeTruthy();
  });
});

describe('charts', () => {
  it('chooses round numbers for the axes', () => {
    expect(ticks(0, 1)).toEqual([0, 0.25, 0.5, 0.75, 1]);
    expect(ticks(0, 87)).toEqual([0, 25, 50, 75]);
    expect(ticks(3, 3)).toEqual([3]);
  });

  it('draws nothing broken from no data or endless numbers', () => {
    const { container } = render(<LineChart label="loss" xLabel="step" yLabel="loss" lines={[{ id: 'a', name: 'a', color: '#fff', points: [] }, { id: 'b', name: 'b', color: '#fff', points: [[0, 1], [1, Infinity], [2, NaN], [3, 2]] }]} />);
    expect(container.innerHTML).not.toMatch(/NaN|Infinity/);
  });

  it('puts no numbers on the axes before there is a line', () => {
    const chart = (points: [number, number][]) => <LineChart label="loss" xLabel="step" yLabel="loss" formatY={(value) => value.toFixed(0)} lines={[{ id: 'a', name: 'a', color: '#fff', points }]} />;
    const { container, rerender } = render(chart([[0, 0]]));
    expect(screen.getByText('No data yet')).toBeTruthy();
    expect(container.textContent).not.toMatch(/\d/);
    rerender(chart([[0, 0], [10, 1]]));
    expect(screen.queryByText('No data yet')).toBeNull();
    // 0, 0.25, 0.5, 0.75 and 1 are only two different whole numbers.
    expect(screen.getAllByText('1')).toHaveLength(1);
  });

  it('shows a first point as a dot when the axis is fixed', () => {
    const { container } = render(<LineChart label="cost" xLabel="threshold" yLabel="cost" x={[0, 1]} y={[0, 10]} lines={[{ id: 'a', name: 'a', color: '#fff', points: [[0.5, 5]] }]} />);
    expect(screen.queryByText('No data yet')).toBeNull();
    expect(container.querySelectorAll('circle')).toHaveLength(1);
  });
});
