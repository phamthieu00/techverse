import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CustomUnitProps, UnitMeta } from '@techverse/domain-contracts';
import { LocaleProvider, type Locale } from '@techverse/i18n';
import { Detective } from './detective/Detective';
import { DETECTIVE_TASK, REPAIRS } from './detective/cases';
import { Switchboard } from './experts/Switchboard';
import { EXPERTS_TASK } from './experts/task';
import { building } from './meta';
import { TINY_TASK } from './tiny-gpt/task';
import { TinyGpt } from './tiny-gpt/TinyGpt';
import { WORKSHOP_TASK } from './tokenizer/task';
import { Workshop } from './tokenizer/Workshop';

/** Some of these train a model for real. */
const LONG = 120_000;

const unit = (slug: string): UnitMeta => {
  const found = building.units.find((entry) => entry.id.endsWith(`.${slug}`));
  if (!found) throw new Error(slug);
  return found;
};

function show(Component: React.ComponentType<CustomUnitProps>, slug: string, locale: Locale = 'en', reducedMotion = false) {
  const onComplete = vi.fn();
  const view = render(
    <LocaleProvider locale={locale} onLocaleChange={() => {}}>
      <Component unit={unit(slug)} reducedMotion={reducedMotion} onComplete={onComplete} />
    </LocaleProvider>,
  );
  return { onComplete, ...view };
}

const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const slide = (name: string | RegExp, value: number) => fireEvent.change(screen.getByRole('slider', { name }), { target: { value: String(value) } });
const figure = (name: string) => screen.getAllByText(name).map((label) => label.nextElementSibling?.textContent).find((text) => text);

let frames = new Map<number, FrameRequestCallback>();
let time = 0;
let count = 0;
function frame() {
  time += 16;
  const now = [...frames.values()];
  frames.clear();
  act(() => now.forEach((run) => run(time)));
}
/** Lets the page train until it stops asking for frames. */
function untilStill(most = 2000) {
  for (let i = 0; i < most && frames.size > 0; i++) frame();
  expect(frames.size).toBe(0);
}

/** Everything a learner can see or hear, without code and program output. */
function words(container: HTMLElement): string[] {
  const texts: string[] = [];
  const walk = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) if (!walk.currentNode.parentElement?.closest('code')) texts.push(walk.currentNode.textContent ?? '');
  for (const element of container.querySelectorAll('[aria-label], [aria-valuetext], [title]')) {
    for (const name of ['aria-label', 'aria-valuetext', 'title']) texts.push(element.getAttribute(name) ?? '');
  }
  return texts;
}
/** 0.12 and 15,136 are English. In Vietnamese they are 0,12 and 15.136. */
const english = (container: HTMLElement) => words(container).filter((text) => /\b0\.\d|\d\.\d{1,2}(?!\d)|\b[1-9]\d{0,2},\d{3}(?!\d)/.test(text));

beforeEach(() => {
  sessionStorage.clear();
  frames = new Map();
  vi.stubGlobal('requestAnimationFrame', (run: FrameRequestCallback) => {
    frames.set(++count, run);
    return count;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
  // The clock stands still, so a frame always does its full share of the work, however slow the computer is.
  vi.spyOn(performance, 'now').mockReturnValue(0);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the tokenizer workshop', () => {
  it('plays the merges and stops at the last one', { timeout: LONG }, () => {
    show(Workshop, 'tokenizer-workshop');
    slide('Merges applied', 0);
    expect(screen.getByText('No merge yet: every byte is a token.')).toBeTruthy();
    expect(figure('Tokens')).toBe('335');
    press('Next merge');
    expect(screen.getByText(/^Merge 1:/)).toBeTruthy();
    press('Play');
    for (let i = 0; i < 20; i++) frame();
    expect(figure('Tokens')).not.toBe('335');
    press('Pause');
    expect(frames.size).toBe(0);
    press('Play');
    untilStill();
    expect(screen.getByRole('button', { name: 'Next merge' }).hasAttribute('disabled')).toBe(true);
  });

  it('cuts whatever is typed', () => {
    show(Workshop, 'tokenizer-workshop');
    fireEvent.change(screen.getByRole('combobox', { name: 'Text to cut' }), { target: { value: 'own' } });
    expect(figure('Tokens')).toBe('0');
    fireEvent.change(screen.getByRole('textbox', { name: 'Type or paste something' }), { target: { value: 'ế 🎭' } });
    expect(figure('Characters')).toBe('3');
    expect(figure('Bytes')).toBe('8');
  });

  it('can be finished by hand, in Vietnamese, without a play button for those who want less motion', () => {
    const { container, onComplete } = show(Workshop, 'tokenizer-workshop', 'vi', true);
    expect(screen.queryByRole('button', { name: 'Chạy' })).toBeNull();
    expect(screen.getByText('Token khác nhau, dù người đọc không thấy gì khác.')).toBeTruthy();
    for (const [name, value] of [['Tiếng Anh', 3], ['Tiếng Việt', 4], ['Code', 2], ['Số lần gộp', 320]] as const) slide(name, value);
    fireEvent.click(screen.getByRole('checkbox', { name: /NFC/ }));
    expect(onComplete).not.toHaveBeenCalled();
    press('từng chữ số');
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Cùng những token.')).toBeTruthy();
    expect(screen.getByText(WORKSHOP_TASK.debrief.vi.split('\n\n')[0])).toBeTruthy();
    expect(english(container)).toEqual([]);
  });
});

describe('the expert switchboard', () => {
  it('trains, shows the load, and can be finished by hand', { timeout: LONG }, () => {
    const { container, onComplete } = show(Switchboard, 'expert-switchboard', 'vi');
    press('Huấn luyện');
    untilStill();
    expect(figure('Expert bận nhất')).toBe('100%');
    expect(onComplete).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByRole('group', { name: 'Số expert' })).getByRole('button', { name: '4' }));
    slide('Trọng số của balance loss', 4);
    expect(figure('Số bước')).toBe('0');
    press('Huấn luyện');
    untilStill();
    expect(figure('Số bước')).toBe('3.000');
    expect(onComplete).toHaveBeenCalledTimes(1);
    slide('Dấu chữ thập, trái sang phải', -0.6);
    expect(screen.getByText(/^Router tại điểm này: 1: \d+%, 2:/)).toBeTruthy();
    expect(english(container)).toEqual([]);
  });

  it('can be paused, and starts over', () => {
    show(Switchboard, 'expert-switchboard');
    press('Train');
    for (let i = 0; i < 12; i++) frame();
    press('Pause');
    expect(frames.size).toBe(0);
    expect(Number(figure('Steps'))).toBeGreaterThan(0);
    press('Start over');
    expect(figure('Steps')).toBe('0');
    expect(screen.getByText(EXPERTS_TASK.brief.en.split('\n\n')[1])).toBeTruthy();
  });
});

describe('the tiny GPT', () => {
  it('trains, translates and lets a head be pinned', { timeout: LONG }, () => {
    const { container, onComplete } = show(TinyGpt, 'tiny-gpt', 'vi');
    fireEvent.click(screen.getAllByRole('button', { name: 'Gợi ý' })[0]);
    press('Làm bước này giúp tôi');
    untilStill();
    expect(Number(figure('Cụm chưa thấy viết đúng')!.split(' ')[0])).toBeGreaterThanOrEqual(25);
    expect(figure('Số tham số')).toBe('15.136');
    expect(onComplete).not.toHaveBeenCalled();
    for (const map of screen.getAllByRole('button', { name: /^Bản đồ attention|^Block 1, head/ })) {
      if (onComplete.mock.calls.length > 0) break;
      fireEvent.click(map);
      press('Ghim head này');
      if (onComplete.mock.calls.length === 0) press('Bỏ ghim');
    }
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(screen.getByText(TINY_TASK.debrief.vi.split('\n\n')[0])).toBeTruthy();
    expect(english(container)).toEqual([]);
  });

  it('pauses, and starts a new model when the model changes', { timeout: LONG }, () => {
    show(TinyGpt, 'tiny-gpt');
    press('Train');
    for (let i = 0; i < 4; i++) frame();
    press('Pause');
    expect(frames.size).toBe(0);
    expect(Number(figure('Steps'))).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'Pin this head' })).toBeTruthy();
    press('rotary');
    expect(figure('Steps')).toBe('0');
    expect(screen.getByText(/^sees 16, width 48, 1 heads/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Pin this head' })).toBeNull();
  });
});

describe('the detective', () => {
  const repair = (name: string) => {
    fireEvent.click(screen.getByRole('radio', { name }));
    press('Change it and train again');
  };

  it('answers a useless repair, and is finished when all three runs are repaired', { timeout: LONG }, () => {
    const { onComplete } = show(Detective, 'attention-detective');
    press('A row of the batch');
    expect(screen.getByText('It should answer')).toBeTruthy();
    press('Its writing');
    expect(screen.getByText('Replay the run first; there is no model to examine yet.')).toBeTruthy();
    press('Replay this run');
    untilStill();
    press('Change a character');
    expect(Number(figure('Largest movement before that place'))).toBeGreaterThan(0.2);
    repair(REPAIRS.targets.en);
    expect(frames.size).toBe(0);
    expect(screen.getByText(/Nothing changes: the target already was/)).toBeTruthy();
    expect(screen.getByText('Score 80')).toBeTruthy();
    repair(REPAIRS.mask.en);
    untilStill();
    expect(screen.getByText(/^That was it\. Every character/)).toBeTruthy();

    for (const [run, cure] of [['Run 2', REPAIRS.targets.en], ['Run 3', REPAIRS.positions.en]]) {
      press(run);
      press('Replay this run');
      untilStill();
      for (const tool of ['Its heads', 'Shuffle', 'Its writing']) press(tool);
      expect(onComplete).not.toHaveBeenCalled();
      repair(cure);
      untilStill();
    }
    expect(onComplete).toHaveBeenCalledWith({ score: 80, hintsUsed: 0, attempts: 2 });
    expect(screen.getByText(DETECTIVE_TASK.debrief.en.split('\n\n')[0])).toBeTruthy();
  });

  it('writes its numbers the Vietnamese way', { timeout: LONG }, () => {
    const { container } = show(Detective, 'attention-detective', 'vi');
    press('Chạy lại lần này');
    for (let i = 0; i < 6; i++) frame();
    expect(screen.getByText(/^Lần 1: bước \d+ trên 400$/)).toBeTruthy();
    untilStill();
    fireEvent.click(screen.getByRole('checkbox', { name: /Hiện mức không ai biết/ }));
    for (const tool of ['Đổi một ký tự', 'Xáo trộn', 'Các head']) {
      press(tool);
      expect(english(container)).toEqual([]);
    }
  });
});
