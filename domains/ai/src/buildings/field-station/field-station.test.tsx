import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CustomUnitProps, UnitMeta } from '@techverse/domain-contracts';
import { LocaleProvider, type Locale } from '@techverse/i18n';
import { ModelBench } from './bench/ModelBench';
import { CustomerGroups } from './groups/CustomerGroups';
import { building } from './meta';
import { PumpStation } from './pumps/PumpStation';
import { ThresholdDesk } from './threshold/ThresholdDesk';

const unit = (slug: string): UnitMeta => {
  const found = building.units.find((entry) => entry.id.endsWith(`.${slug}`));
  if (!found) throw new Error(slug);
  return found;
};

let frames: FrameRequestCallback[] = [];
let clock = 0;

/** Lets the page work until nothing asks for another frame. */
function rest(most = 4_000) {
  for (let i = 0; i < most && frames.length > 0; i++) {
    clock += 16;
    act(() => frames.splice(0).forEach((run) => run(clock)));
  }
}

function show(Component: React.ComponentType<CustomUnitProps>, slug: string, locale: Locale = 'en', reducedMotion = true) {
  const onComplete = vi.fn();
  const view = render(
    <LocaleProvider locale={locale} onLocaleChange={() => {}}>
      <Component unit={unit(slug)} reducedMotion={reducedMotion} onComplete={onComplete} />
    </LocaleProvider>,
  );
  rest();
  return { onComplete, ...view };
}

const press = (name: string | RegExp) => {
  fireEvent.click(screen.getByRole('button', { name }));
  rest();
};

/** Takes the hint and then the help at every step, in either language. */
const guided = (look = () => {}) => {
  while (screen.queryByRole('button', { name: /^(Hint|Gợi ý)$/ })) {
    press(/^(Hint|Gợi ý)$/);
    press(/^(Do this step for me|Làm bước này giúp tôi)$/);
    look();
  }
};

/** Everything a learner reads or hears, piece by piece. Code keeps the English form of its numbers. */
function readable(root: Element): string[] {
  const said = ['aria-label', 'aria-valuetext', 'title'].map((name) => root.getAttribute(name) ?? '');
  const inside = [...root.childNodes].flatMap((node) => {
    if (node instanceof Element) return node.matches('code, pre') ? [] : readable(node);
    return [node.textContent ?? ''];
  });
  return [...said, ...inside].filter((text) => text !== '');
}

/**
 * Numbers that no Vietnamese text contains: a point in front of decimals (`0.97`, `4.8%`, `1021.2M`), or a comma
 * between thousands (`$50,380`, `9,682`). `10.000` is ten thousand, and `0,963` and `1,000` are scores.
 */
const ENGLISH_NUMBERS = [/\b0\.\d/, /\d\.(?!\d{3}(?!\d))\d/, /\$\d+,\d{3}/, /(?<![\d.,])(?!1,000)[1-9]\d*,\d{3}(?!\d)/];

beforeEach(() => {
  sessionStorage.clear();
  frames = [];
  clock = 0;
  vi.stubGlobal('requestAnimationFrame', (run: FrameRequestCallback) => frames.push(run));
  vi.stubGlobal('cancelAnimationFrame', (id: number) => {
    frames[id - 1] = () => {};
  });
});
afterEach(() => vi.unstubAllGlobals());

describe('the model bench', () => {
  it('trains, and can be finished step by step', () => {
    const { onComplete } = show(ModelBench, 'model-bench');
    guided();
    expect(onComplete).toHaveBeenCalledTimes(1);
  }, 120_000);

  it('trains again when a column is taken out, and says so in Vietnamese too', () => {
    const { unmount } = show(ModelBench, 'model-bench');
    fireEvent.click(screen.getByRole('checkbox', { name: /win_back_emails/ }));
    rest();
    expect(screen.getByText('1 of 5 done')).toBeTruthy();
    unmount();
    show(ModelBench, 'model-bench', 'vi');
    expect(screen.getAllByText(/tập validation/i).length).toBeGreaterThan(0);
  }, 60_000);
});

describe('the threshold desk', () => {
  it('can be finished step by step', () => {
    const { onComplete } = show(ThresholdDesk, 'threshold-desk');
    guided();
    expect(onComplete).toHaveBeenCalledTimes(1);
  }, 60_000);

  it('moves the threshold with the slider, and speaks Vietnamese', () => {
    const { unmount } = show(ThresholdDesk, 'threshold-desk');
    const slider = screen.getByRole('slider');
    const before = slider.getAttribute('aria-valuetext');
    fireEvent.change(slider, { target: { value: '50' } });
    expect(slider.getAttribute('aria-valuetext')).not.toBe(before);
    unmount();
    show(ThresholdDesk, 'threshold-desk', 'vi');
    expect(screen.getAllByText('Tháng bình thường', { exact: false }).length).toBeGreaterThan(0);
  });
});

describe('the customer groups', () => {
  it.each([true, false])('can be finished step by step (reduced motion: %s)', (reducedMotion) => {
    const { onComplete } = show(CustomerGroups, 'customer-groups', 'en', reducedMotion);
    guided();
    expect(onComplete).toHaveBeenCalledTimes(1);
  });

  it('settles when it runs, and lets the keyboard move a centre', () => {
    show(CustomerGroups, 'customer-groups');
    press('Run');
    expect(screen.getByText('1 of 4 done')).toBeTruthy();
    const centre = screen.getByRole('slider', { name: 'Centre A' });
    const before = centre.getAttribute('aria-valuetext');
    fireEvent.keyDown(centre, { key: 'ArrowUp' });
    expect(centre.getAttribute('aria-valuetext')).not.toBe(before);
  });

  it('speaks Vietnamese', () => {
    show(CustomerGroups, 'customer-groups', 'vi');
    expect(screen.getByRole('button', { name: 'Chạy' })).toBeTruthy();
  });
});

describe('the pumps', () => {
  it('are repaired by hand, with one failed installation on the way', () => {
    const { onComplete } = show(PumpStation, 'too-good-to-be-true');
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Install at the new plant' }).disabled).toBe(true);
    press('last one closed');
    press('Install at the new plant');
    expect(screen.getByText(/easier than a pump the model has never met/)).toBeTruthy();
    expect(onComplete).not.toHaveBeenCalled();
    press('by pump');
    press('Install at the new plant');
    expect(onComplete).toHaveBeenCalledWith({ score: 80, hintsUsed: 0, attempts: 2 });
  }, 60_000);

  it('play the sixty days of an installation', () => {
    show(PumpStation, 'too-good-to-be-true', 'en', false);
    expect(screen.getByRole('img', { name: /over 60 days: 0 days caught before a failure, 688 missed, 0 false alarms/ })).toBeTruthy();
    press('last one closed');
    fireEvent.click(screen.getByRole('button', { name: 'Install at the new plant' }));
    rest(20);
    expect(screen.getByRole('img', { name: /at the new plant over [1-9] days/ })).toBeTruthy();
    rest();
    expect(screen.queryByRole('img', { name: /over 60 days: 0 days caught/ })).toBeNull();
    expect(screen.getByText('day 60 of 60')).toBeTruthy();
  });

  it('can be looked at from five sides', () => {
    show(PumpStation, 'too-good-to-be-true');
    expect(screen.getByText('99.75%')).toBeTruthy();
    press('Columns');
    expect(within(screen.getByRole('group', { name: 'Look around' }).parentElement as HTMLElement).getAllByText('repair_minutes').length).toBeGreaterThan(0);
    press('Around a failure');
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'repair_minutes' } });
    expect(screen.getByRole('img', { name: /repair_minutes around a failure/ })).toBeTruthy();
    press('Split');
    expect(screen.getByText('80 of 80')).toBeTruthy();
    press('Records');
    expect(screen.getByText('fails within 7 days')).toBeTruthy();
  }, 60_000);

  it('speak Vietnamese', () => {
    show(PumpStation, 'too-good-to-be-true', 'vi');
    expect(screen.getByRole('button', { name: 'Lắp ở nhà máy mới' })).toBeTruthy();
  });
});

describe('numbers in Vietnamese', () => {
  const pumpTools = ['Các cột', 'Quanh một lần hỏng', 'Cách chia', 'Bản ghi', 'Báo cáo'];
  const repairs = ['lệnh đã đóng gần nhất', 'Lắp ở nhà máy mới', 'theo máy bơm', 'Lắp ở nhà máy mới'];
  it.each([
    { Component: ModelBench, slug: 'model-bench', open: [], expected: '0,500' },
    { Component: ThresholdDesk, slug: 'threshold-desk', open: [], expected: '$50.380' },
    { Component: CustomerGroups, slug: 'customer-groups', open: ['Chạy'], expected: '6.000' },
    { Component: PumpStation, slug: 'too-good-to-be-true', open: [...pumpTools, ...repairs, ...pumpTools], expected: '99,75%' },
  ])('are written the Vietnamese way all through $slug', ({ Component, slug, open, expected }) => {
    const { container } = show(Component, slug, 'vi');
    const seen = new Set<string>();
    const look = () => readable(container).forEach((text) => seen.add(text));
    look();
    for (const name of open) {
      press(name);
      look();
    }
    guided(look);
    expect([...seen].filter((text) => ENGLISH_NUMBERS.some((pattern) => pattern.test(text)))).toEqual([]);
    expect([...seen].join('\n')).toContain(expected);
  }, 120_000);
});
