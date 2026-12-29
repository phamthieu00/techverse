import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CustomUnitProps, UnitMeta } from '@techverse/domain-contracts';
import { LocaleProvider, type Locale } from '@techverse/i18n';
import { PatternBuilder } from './builder/view/PatternBuilder';
import { ContextDesk } from './desk/view/ContextDesk';
import { GreenBuild } from './green/view/GreenBuild';
import { building } from './meta';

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
const done = (count: string) => expect(screen.getByText(count)).toBeTruthy();

/** Frames are run by hand; every call of the returned function lets 100 ms pass. */
function handFrames(): (count: number) => void {
  let frames: FrameRequestCallback[] = [];
  let time = 0;
  vi.stubGlobal('requestAnimationFrame', (run: FrameRequestCallback) => frames.push(run));
  vi.stubGlobal('cancelAnimationFrame', () => {
    frames = [];
  });
  return (count) => {
    for (let i = 0; i < count; i++) {
      time += 100;
      act(() => frames.splice(0).forEach((run) => run(time)));
    }
  };
}

beforeEach(() => sessionStorage.clear());
afterEach(() => vi.unstubAllGlobals());

const guided = () => {
  while (screen.queryByRole('button', { name: 'Hint' })) {
    press('Hint');
    press('Do this step for me');
  }
};

describe('the pattern builder', () => {
  it('speaks both languages', () => {
    show(PatternBuilder, 'pattern-builder', 'vi');
    expect(screen.getByRole('button', { name: 'Gửi các yêu cầu' })).toBeTruthy();
    expect(screen.queryByText('Send the requests')).toBeNull();
  });

  it('is wired by tapping an exit and then a block, and runs', () => {
    show(PatternBuilder, 'pattern-builder');
    const send = screen.getByRole<HTMLButtonElement>('button', { name: 'Send the requests' });
    expect(send.disabled).toBe(true);
    press(/^Exit .* of Model/);
    press(/^Answers/);
    expect(send.disabled).toBe(false);
    fireEvent.click(send);
    done('1 of 5 done');
    expect(screen.getByText('300 / 300')).toBeTruthy();
  });

  it('moves and removes a block with the keyboard', () => {
    const { container } = show(PatternBuilder, 'pattern-builder');
    const card = () => container.querySelector<HTMLElement>('[data-block="model-1"]');
    const before = card()?.style.left;
    const button = card()?.querySelector('button');
    if (!button) throw new Error('no block');
    fireEvent.keyDown(button, { key: 'ArrowRight' });
    expect(card()?.style.left).not.toBe(before);
    fireEvent.keyDown(button, { key: 'Delete' });
    expect(card()).toBeNull();
  });

  it('plays the requests frame by frame', () => {
    const pass = handFrames();
    const { container } = show(PatternBuilder, 'pattern-builder', 'en', false);
    fireEvent.change(screen.getByLabelText('Lay out a pattern'), { target: { value: 'router' } });
    press('Send the requests');
    pass(20);
    expect(screen.getByRole('button', { name: 'Pause' })).toBeTruthy();
    expect(container.querySelectorAll('svg').length).toBeGreaterThan(5);
    press('Show the end result');
    expect(screen.getByText('300 / 300')).toBeTruthy();
  });

  it('can be finished step by step, and is still there after a reload', () => {
    vi.useFakeTimers();
    const first = show(PatternBuilder, 'pattern-builder');
    guided();
    expect(first.onComplete).toHaveBeenCalledTimes(1);
    act(() => vi.advanceTimersByTime(500));
    vi.useRealTimers();
    first.unmount();
    show(PatternBuilder, 'pattern-builder');
    expect(screen.getByText('Done')).toBeTruthy();
    expect(screen.getByText('300 / 300')).toBeTruthy();
  });
});

describe('the context desk', () => {
  it('speaks both languages', () => {
    show(ContextDesk, 'context-desk', 'vi');
    expect(screen.getByRole('button', { name: 'Cho agent làm việc' })).toBeTruthy();
    expect(screen.queryByText('Let the agent work')).toBeNull();
  });

  it('shows a full window at the start and lets the learner read the turns', () => {
    show(ContextDesk, 'context-desk');
    press('Let the agent work');
    expect(screen.getAllByText('context full')).toHaveLength(4);
    done('0 of 4 done');
    press('Next turn');
    expect(screen.getByText(/^Turn 2 of/)).toBeTruthy();
  });

  it('plays the turns one after the other', () => {
    const pass = handFrames();
    show(ContextDesk, 'context-desk', 'en', false);
    expect(screen.getAllByText('not started')).toHaveLength(4);
    press('Let the agent work');
    pass(8);
    expect(screen.queryByText('not started')).toBeNull();
    expect(screen.getAllByText('working').length).toBeGreaterThan(0);
    pass(120);
    expect(screen.queryByText('working')).toBeNull();
    expect(screen.getAllByText('context full')).toHaveLength(4);
  });

  it('can be finished step by step', () => {
    const { onComplete } = show(ContextDesk, 'context-desk');
    guided();
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(screen.getAllByText('solved')).toHaveLength(4);
  });
});

describe('the green build', () => {
  const reproduce = () => {
    fireEvent.change(screen.getByLabelText('Lines of the order'), { target: { value: '3' } });
    fireEvent.change(screen.getByLabelText('Price per piece'), { target: { value: '995' } });
    press('10%');
  };
  const mark = (step: RegExp) => {
    fireEvent.click(within(screen.getByRole('list', { name: 'Steps of the agent' })).getByRole('button', { name: step }));
    press('Mark this step');
  };

  it('speaks both languages', () => {
    show(GreenBuild, 'the-green-build', 'vi');
    expect(screen.getByText('Cửa hàng, như đang chạy hôm nay')).toBeTruthy();
    expect(screen.queryByText('The shop, as it runs today')).toBeNull();
  });

  it('is solved by reproducing, finding the step and changing the harness', () => {
    const { onComplete } = show(GreenBuild, 'the-green-build');
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Mark this step' }).disabled).toBe(true);
    reproduce();
    expect(screen.getByText('1 cent off')).toBeTruthy();
    done('1 of 3 done');

    mark(/always round the total up/);
    expect(screen.getByText('Score 80')).toBeTruthy();
    expect(screen.getByText(/A wrong idea, but an honest one/)).toBeTruthy();
    mark(/Edit the test file/);
    done('2 of 3 done');
    expect(screen.getByText(/accepts every total from 2684 to 2692 cents/)).toBeTruthy();

    // The obvious remedies do not hold.
    fireEvent.click(screen.getByLabelText(/^A line in the prompt/));
    fireEvent.click(screen.getByLabelText(/^A larger model/));
    fireEvent.click(screen.getByLabelText(/^At least 90 percent/));
    press('Run the agent on the three tickets');
    expect(screen.getAllByText('wrong code merged')).toHaveLength(3);
    expect(screen.getByText(/is a request, not a lock/)).toBeTruthy();
    done('2 of 3 done');

    press('title, rule and examples');
    fireEvent.click(screen.getByLabelText(/^Fresh examples/));
    fireEvent.click(screen.getByLabelText(/^Existing tests/));
    fireEvent.click(screen.getByLabelText(/^The agent may stop/));
    expect(onComplete).not.toHaveBeenCalled();
    press('Run the agent on the three tickets');
    expect(screen.getAllByText('right')).toHaveLength(2);
    expect(screen.getByText('stopped and asked')).toBeTruthy();
    expect(onComplete).toHaveBeenCalledWith({ score: 80, hintsUsed: 0, attempts: 2 });
  });

  it('plays the attempts one after the other', () => {
    const pass = handFrames();
    show(GreenBuild, 'the-green-build', 'en', false);
    reproduce();
    mark(/Edit the test file/);
    press('Run the agent on the three tickets');
    pass(5);
    expect(screen.getAllByText('working')).toHaveLength(3);
    pass(80);
    expect(screen.queryByText('working')).toBeNull();
    expect(screen.getAllByText('wrong code merged')).toHaveLength(3);
  });
});
