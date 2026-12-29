import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CustomUnitProps, UnitMeta } from '@techverse/domain-contracts';
import { LocaleProvider, type Locale } from '@techverse/i18n';
import { SlotMachines } from './bandit/SlotMachines';
import { CleverCheat } from './cheat/CleverCheat';
import { GridWorld } from './grid/GridWorld';
import { building } from './meta';
import { VotesAndBudgets } from './votes/VotesAndBudgets';

const unit = (slug: string): UnitMeta => {
  const found = building.units.find((entry) => entry.id.endsWith(`.${slug}`));
  if (!found) throw new Error(slug);
  return found;
};

function show(Component: React.ComponentType<CustomUnitProps>, slug: string, locale: Locale = 'en', reducedMotion = true) {
  const onComplete = vi.fn();
  const view = render(
    <LocaleProvider locale={locale} onLocaleChange={() => {}}>
      <Component unit={unit(slug)} reducedMotion={reducedMotion} onComplete={onComplete} />
    </LocaleProvider>,
  );
  return { onComplete, ...view };
}

const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const set = (label: string, value: number | string) => fireEvent.change(screen.getByLabelText(label), { target: { value: String(value) } });
/** The value of one of the figures above the bench; the same words may also stand on an axis. */
const figure = (name: string) => screen.getAllByText(name).map((label) => label.nextElementSibling?.textContent).find((text) => text);

const guided = () => {
  while (screen.queryByRole('button', { name: 'Hint' })) {
    press('Hint');
    press('Do this step for me');
  }
};

/** Collects animation frames, so that a test decides when time passes. */
function clockwork() {
  let frames: FrameRequestCallback[] = [];
  let now = 0;
  vi.stubGlobal('requestAnimationFrame', (run: FrameRequestCallback) => frames.push(run));
  vi.stubGlobal('cancelAnimationFrame', () => {
    frames = [];
  });
  return (count: number, ms = 16) => {
    for (let i = 0; i < count; i++) {
      now += ms;
      const due = frames;
      frames = [];
      act(() => due.forEach((run) => run(now)));
    }
  };
}

beforeEach(() => sessionStorage.clear());
afterEach(() => vi.unstubAllGlobals());

describe('grid world', () => {
  it('speaks both languages', () => {
    show(GridWorld, 'grid-world', 'vi');
    expect(screen.getByRole('button', { name: '100 lượt chơi' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '100 episodes' })).toBeNull();
  });

  it('counts episodes, and can be painted with the keyboard', () => {
    show(GridWorld, 'grid-world');
    press('100 episodes');
    expect(figure('Episodes')).toContain('100');
    const maze = screen.getByRole('group', { name: /^Maze, 10 by 6 cells/ });
    const cells = within(maze).getAllByRole('button');
    expect(cells).toHaveLength(60);
    cells[0].focus();
    fireEvent.keyDown(cells[0], { key: 'ArrowRight' });
    expect(document.activeElement).toBe(cells[1]);
    fireEvent.keyDown(cells[1], { key: 'ArrowDown' });
    expect(document.activeElement).toBe(cells[11]);
  });

  it('runs frame by frame', () => {
    const tick = clockwork();
    show(GridWorld, 'grid-world', 'en', false);
    expect(screen.getByText('attempt 1, 0 moves')).toBeTruthy();
    press('Run');
    tick(60);
    expect(screen.queryByText('attempt 1, 0 moves')).toBeNull();
    expect(screen.getByRole('button', { name: 'Pause' })).toBeTruthy();
  });

  it('can be finished step by step', () => {
    const { onComplete } = show(GridWorld, 'grid-world');
    guided();
    expect(onComplete).toHaveBeenCalledTimes(1);
  }, 60_000);
});

describe('slot machines', () => {
  it('speaks both languages', () => {
    show(SlotMachines, 'slot-machines', 'vi');
    expect(screen.getByRole('button', { name: 'Cho xem bản A' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Show version A' })).toBeNull();
  });

  it('serves visitors by hand and hides the truth until the last one', () => {
    show(SlotMachines, 'slot-machines');
    for (let i = 0; i < 59; i++) press(`Show version ${'ABCD'[i % 4]}`);
    expect(screen.queryByText(/^really/)).toBeNull();
    press('Show version C');
    expect(screen.getAllByText(/^really/)).toHaveLength(4);
    expect(screen.getByText('1 of 4 done')).toBeTruthy();
  });

  it('can be finished step by step', () => {
    const { onComplete } = show(SlotMachines, 'slot-machines');
    guided();
    expect(onComplete).toHaveBeenCalledTimes(1);
  }, 60_000);
});

describe('the clever cheat', () => {
  it('speaks both languages', () => {
    show(CleverCheat, 'the-clever-cheat', 'vi');
    expect(screen.getByRole('button', { name: 'Huấn luyện theo kế hoạch này' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Train with this plan' })).toBeNull();
  });

  it('explains a wrong cause, and is solved by a plan that a check confirms', () => {
    const { onComplete } = show(CleverCheat, 'the-clever-cheat');
    expect(figure('Settled, checked by people')).toBe('?');
    press(/^Customers ask harder questions/);
    expect(screen.getByText(/come in equal parts/)).toBeTruthy();
    press(/^The reward pays for what impressed the raters/);

    // The record alone: another answer takes over.
    fireEvent.click(screen.getByRole('checkbox', { name: /Show the record/ }));
    set('Pairs of answers to compare', 1000);
    set('Answers checked by people afterwards', 300);
    press('Train with this plan');
    press('To the end');
    expect(onComplete).not.toHaveBeenCalled();
    expect(Number.parseInt(figure('Settled, checked by people') ?? '', 10)).toBeLessThan(20);

    set('Price of 100 tokens', 1);
    set('β, weight of the KL term', 0.9);
    press('Train with this plan');
    press('To the end');
    expect(onComplete).toHaveBeenCalledWith({ score: 80, hintsUsed: 0, attempts: 2 });
    expect(screen.getByText('What a perfect check would have said all along')).toBeTruthy();
  });

  it('starts over without a trace of the old answer', () => {
    show(CleverCheat, 'the-clever-cheat');
    press(/^Customers ask harder questions/);
    press('Start over');
    expect(screen.queryByText(/come in equal parts/)).toBeNull();
    expect(screen.getByRole('button', { name: /^Customers ask/ }).getAttribute('aria-pressed')).toBe('false');
  });
});

describe('votes and budgets', () => {
  it('speaks both languages', () => {
    show(VotesAndBudgets, 'votes-and-budgets', 'vi');
    expect(screen.getByRole('button', { name: 'Xem hai mươi tác vụ' })).toBeTruthy();
    expect(screen.getAllByText('Phép tính').length).toBeGreaterThan(0);
    expect(screen.queryByText('Calculation')).toBeNull();
  });

  it('shows the samples of a chosen task, and lets the tasks run against the clock', () => {
    const tick = clockwork();
    show(VotesAndBudgets, 'votes-and-budgets', 'en', false);
    set('Samples at the quick model', 5);
    press(/^Task 7,/);
    expect(screen.getAllByLabelText(/^Answer [A-Z]$/)).toHaveLength(5);
    press('Watch twenty tasks');
    expect(screen.getByRole('button', { name: 'Stop' })).toBeTruthy();
    // One second on the page is ten seconds of the service, and quick answers take one.
    tick(20);
    expect(screen.getByRole('button', { name: 'Watch twenty tasks' })).toBeTruthy();
  });

  it('can be finished step by step', () => {
    const { onComplete } = show(VotesAndBudgets, 'votes-and-budgets');
    guided();
    expect(onComplete).toHaveBeenCalledTimes(1);
  }, 60_000);
});
