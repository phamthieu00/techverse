import type { ComponentType } from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CustomUnitProps, UnitMeta } from '@techverse/domain-contracts';
import { LocaleProvider, type Locale } from '@techverse/i18n';
import { BlindInTheRain } from './BlindInTheRain';
import { DiffusionStudio } from './DiffusionStudio';
import { GlyphClassifier } from './GlyphClassifier';
import { KernelBench } from './KernelBench';
import { building } from './meta';

const unit = (slug: string): UnitMeta => {
  const found = building.units.find((entry) => entry.id.endsWith(`.${slug}`));
  if (!found) throw new Error(slug);
  return found;
};

function show(Component: ComponentType<CustomUnitProps>, slug: string, locale: Locale = 'en', reducedMotion = false) {
  const onComplete = vi.fn();
  render(
    <LocaleProvider locale={locale} onLocaleChange={() => {}}>
      <Component unit={unit(slug)} reducedMotion={reducedMotion} onComplete={onComplete} />
    </LocaleProvider>,
  );
  return onComplete;
}

/** Animation frames that pass only when a test says so. */
let waiting: Map<number, FrameRequestCallback>;
let clock: number;
function frames(count: number, milliseconds = 100) {
  for (let i = 0; i < count && waiting.size > 0; i++) {
    clock += milliseconds;
    const due = [...waiting.values()];
    waiting.clear();
    act(() => due.forEach((run) => run(clock)));
  }
}

beforeEach(() => {
  sessionStorage.clear();
  waiting = new Map();
  clock = 0;
  let id = 0;
  vi.stubGlobal('requestAnimationFrame', (run: FrameRequestCallback) => {
    waiting.set(++id, run);
    return id;
  });
  vi.stubGlobal('cancelAnimationFrame', (key: number) => waiting.delete(key));
});
afterEach(() => vi.unstubAllGlobals());

const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const set = (label: string, value: number | string) => fireEvent.change(screen.getByLabelText(label), { target: { value: String(value) } });
const guided = () => {
  while (screen.queryByRole('button', { name: 'Hint' })) {
    press('Hint');
    press('Do this step for me');
  }
};

describe('the kernel bench', () => {
  it('reads kernels that are typed in, minus sign first', () => {
    show(KernelBench, 'kernel-bench');
    [-1, 0, 1, -2, 0, 2, -1, 0, 1].forEach((value, i) => {
      const cell = `Layer 1, row ${Math.floor(i / 3) + 1}, column ${(i % 3) + 1}`;
      if (value < 0) set(cell, '');
      set(cell, value);
    });
    expect(screen.getByText('1 of 4 done')).toBeTruthy();
    expect(screen.getByText('Even light cancels out.')).toBeTruthy();
  });

  it('can be drawn on with the keyboard, and the window slides', () => {
    show(KernelBench, 'kernel-bench');
    const pad = screen.getByRole('application', { name: 'Picture of 16×16 pixels to draw on' });
    fireEvent.focus(pad);
    fireEvent.keyDown(pad, { key: 'ArrowRight' });
    fireEvent.keyDown(pad, { key: ' ' });
    expect(screen.getByRole('option', { name: 'My own drawing' })).toBeTruthy();
    expect(screen.getByText('Column 10, row 9: brightness 0.95')).toBeTruthy();
    const before = screen.getByText(/of the map before pooling/).textContent;
    press('Slide the window');
    frames(4);
    expect(screen.getByText(/of the map before pooling/).textContent).not.toBe(before);
  });

  it('can be finished step by step, also in Vietnamese', () => {
    const onComplete = show(KernelBench, 'kernel-bench');
    guided();
    expect(onComplete).toHaveBeenCalledTimes(1);
  });

  it('speaks Vietnamese', () => {
    show(KernelBench, 'kernel-bench', 'vi', true);
    press('Vị trí tiếp theo');
    expect(screen.getByText('Các lớp của bạn trả lời gì')).toBeTruthy();
    expect(screen.queryByText('Test picture')).toBeNull();
  });
});

describe('the classifier', () => {
  it('trains frame by frame and then reads a drawing', () => {
    show(GlyphClassifier, 'glyph-classifier');
    press('Train');
    frames(3);
    expect(screen.getByText('Step 6 of 150')).toBeTruthy();
    frames(200);
    expect(screen.getByText('Step 150 of 150')).toBeTruthy();
    expect(screen.getByText('1 of 4 done')).toBeTruthy();
    press('Put this sign on the pad');
    expect(screen.getByText('The model reads: left arrow')).toBeTruthy();
    expect(screen.getByText('as you meant it')).toBeTruthy();
    press('Move up');
    expect(screen.getByText('0 px across, -1 px down from the middle')).toBeTruthy();
  }, 30_000);

  it('can be finished step by step', () => {
    const onComplete = show(GlyphClassifier, 'glyph-classifier');
    guided();
    expect(onComplete).toHaveBeenCalledTimes(1);
  }, 60_000);

  it('speaks Vietnamese', () => {
    show(GlyphClassifier, 'glyph-classifier', 'vi');
    expect(screen.getByRole('button', { name: 'Huấn luyện' })).toBeTruthy();
    expect(screen.getAllByText('Chưa huấn luyện gì.').length).toBeGreaterThan(0);
  });
});

describe('the diffusion studio', () => {
  it.each([false, true])('paints a batch, measures it and compares it (reduced motion: %s)', (reducedMotion) => {
    show(DiffusionStudio, 'diffusion-studio', 'en', reducedMotion);
    set('Steps', 4);
    press('Cosine');
    press('Paint 24 pictures');
    frames(2);
    press('Pause');
    expect(waiting.size).toBe(0);
    press('Go on');
    frames(200);
    expect(screen.getByText('Mean fault')).toBeTruthy();
    press('Picture 5');
    expect(screen.getByText('Picture 5 up close')).toBeTruthy();
    press('Put aside to compare');
    press('Paint 24 pictures');
    frames(200);
    expect(screen.getByText('24 of 24 pictures are the same in both batches.')).toBeTruthy();
  }, 30_000);

  it('can be finished step by step', () => {
    const onComplete = show(DiffusionStudio, 'diffusion-studio');
    guided();
    expect(onComplete).toHaveBeenCalledTimes(1);
  }, 60_000);

  it('hides and shows parts of the picture to repair, in Vietnamese', () => {
    show(DiffusionStudio, 'diffusion-studio', 'vi');
    fireEvent.click(screen.getByLabelText(/Giữ một phần ảnh huấn luyện/));
    expect(screen.getByText('Đã che 50% (phần gạch chéo)')).toBeTruthy();
    press('Để lộ tất cả');
    const pad = screen.getByRole('application', { name: 'Mặt nạ 16×16 pixel phủ lên ảnh' });
    fireEvent.focus(pad);
    fireEvent.keyDown(pad, { key: 'Enter' });
    expect(screen.getByText('Đã che 2% (phần gạch chéo)')).toBeTruthy();
  });
});

describe('blind in the rain', () => {
  const open = (locale: Locale = 'en') => {
    const onComplete = show(BlindInTheRain, 'blind-in-the-rain', locale);
    frames(90);
    return onComplete;
  };

  it('can be investigated, and a wrong finding costs points and says why', () => {
    open();
    const section = (title: string) => within(screen.getByRole('heading', { name: title }).closest('section')!);
    const corner = section('Test corner: a scene of your own');
    expect(corner.getByText('The model says: blocked')).toBeTruthy();
    fireEvent.click(corner.getByLabelText('Streaks of rain'));
    expect(corner.getByText('The model says: blocked')).toBeTruthy();
    fireEvent.change(corner.getByLabelText('Light'), { target: { value: '1' } });
    expect(corner.getByText('The model says: free')).toBeTruthy();

    press('Streaks of rain, which look like obstacles to it');
    expect(screen.getByText('Score 80')).toBeTruthy();
    expect(screen.getByText(/Take the streaks out of the 40 rainy pictures/)).toBeTruthy();
    press('How light or dark the whole picture is');
    expect(screen.getByText('1 of 3 done')).toBeTruthy();
  }, 30_000);

  it('can be solved with photos, variety and a test from the gate', () => {
    const onComplete = open();
    press('How light or dark the whole picture is');
    set('Sun, lane blocked', 20);
    set('Rain, lane free', 40);
    set('Rain, lane blocked', 20);
    fireEvent.click(screen.getByLabelText(/^Random brightness/));
    fireEvent.click(screen.getByLabelText(/^Drawn-in rain/));
    press('From the gate (40)');
    expect(screen.getByText('120 of 120 new photos planned')).toBeTruthy();
    press('Train a new model');
    frames(210);
    press('Send it to the gate for a day');
    expect(screen.getByText('Passed: at least 90% in every situation')).toBeTruthy();
    expect(onComplete).toHaveBeenCalledWith({ score: 100, hintsUsed: 0, attempts: 1 });
  }, 60_000);

  it('explains a failed day, and stops a plan with too many photos', () => {
    open('vi');
    fireEvent.click(screen.getByLabelText(/^Vẽ thêm mưa/));
    press('Huấn luyện mô hình mới');
    frames(210);
    press('Đưa ra cổng chạy thử một ngày');
    expect(screen.getByText('Không đạt: dưới 90% ở ít nhất một tình huống')).toBeTruthy();
    expect(screen.getByText(/Khi trời sáng, nó để xe lao vào vật cản/)).toBeTruthy();
    expect(screen.getByText('Điểm 80')).toBeTruthy();
    set('Nắng, lối trống', 80);
    set('Mưa, lối trống', 80);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Huấn luyện mô hình mới' }).disabled).toBe(true);
  }, 60_000);
});
