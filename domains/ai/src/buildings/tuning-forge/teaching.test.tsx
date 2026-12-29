import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CustomUnitProps } from '@techverse/domain-contracts';
import { LocaleProvider, type Locale } from '@techverse/i18n';
import { manifest } from '../../manifest';
import { AdapterBench } from './view/AdapterBench';
import { DataRoom } from './view/DataRoom';

function show(Component: React.ComponentType<CustomUnitProps>, slug: string, locale: Locale = 'en', reducedMotion = true) {
  const unit = manifest.districts.flatMap((district) => district.buildings).flatMap((building) => building.units).find((entry) => entry.id === `ai.tuning-forge.${slug}`);
  if (!unit) throw new Error(slug);
  const onComplete = vi.fn();
  const view = render(
    <LocaleProvider locale={locale} onLocaleChange={() => {}}>
      <Component unit={unit} reducedMotion={reducedMotion} onComplete={onComplete} />
    </LocaleProvider>,
  );
  return { onComplete, ...view };
}

const figure = (name: string) => screen.getAllByText(name).map((label) => label.nextElementSibling?.textContent).find((text) => text);

beforeEach(() => sessionStorage.clear());
afterEach(() => vi.unstubAllGlobals());

describe('the adapter bench', () => {
  it('trains, starts again when a setting changes, and locks the strength for full tuning', () => {
    show(AdapterBench, 'adapter-bench');
    expect(screen.getByText('Nothing has changed yet.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Train 100 steps' }));
    expect(figure('Step')).toBe('100');
    expect(screen.getByText('1 of 6 done')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'All weights' }));
    expect(figure('Step')).toBe('0');
    expect(figure('Trained numbers')).toBe('576');
    expect(screen.getByLabelText('Adapter strength when answering')).toHaveProperty('disabled', true);
  });

  it('trains frame by frame', () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (run: FrameRequestCallback) => frames.push(run));
    vi.stubGlobal('cancelAnimationFrame', () => {});
    show(AdapterBench, 'adapter-bench', 'en', false);
    fireEvent.click(screen.getByRole('button', { name: 'Train' }));
    for (let i = 0; i < 4; i++) act(() => frames.splice(0).forEach((run) => run(i * 16)));
    expect(figure('Step')).toBe('4');
  });

  it('can be finished step by step, in Vietnamese', () => {
    const { onComplete } = show(AdapterBench, 'adapter-bench', 'vi');
    while (screen.queryByRole('button', { name: 'Gợi ý' })) {
      fireEvent.click(screen.getByRole('button', { name: 'Gợi ý' }));
      fireEvent.click(screen.getByRole('button', { name: 'Làm bước này giúp tôi' }));
    }
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('House tickets')).toBeNull();
  });
});

describe('the data room', () => {
  const tick = (name: string) => fireEvent.click(screen.getByRole('checkbox', { name: new RegExp(name) }));
  const train = () => fireEvent.click(screen.getByRole('button', { name: 'Prepare and train' }));

  it('shows the data from six sides', () => {
    show(DataRoom, 'data-room');
    expect(screen.getAllByText(/\[CAT \d\]/).length).toBeGreaterThan(0);
    const look = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
    look('Identical tickets');
    expect(screen.getByText('180')).toBeTruthy();
    look('Second opinion');
    expect(screen.getByText(/Refund on file/)).toBeTruthy();
    look('What the model learned');
    expect(screen.getAllByText(/\[CAT 2\]/).length).toBeGreaterThan(0);
    look('Counts');
    look('Checked tickets');
    expect(screen.getByText('Lost ones mostly go to')).toBeTruthy();
  });

  it('counts a run that misses, explains the wrong step, and is finished by the four repairs', () => {
    const { onComplete } = show(DataRoom, 'data-room');
    tick('Throw out every ticket the model gets wrong');
    train();
    expect(screen.getByText(/look like errors to the model/)).toBeTruthy();
    tick('Throw out every ticket the model gets wrong');
    tick('Keep one copy');
    tick('Remove codes');
    tick('have South label');
    tick('Write and check 40');
    expect(screen.getByText('13 of 14 hours')).toBeTruthy();
    train();
    expect(onComplete).toHaveBeenCalledWith({ score: 80, hintsUsed: 0, attempts: 2 });
  });

  it('speaks Vietnamese', () => {
    show(DataRoom, 'data-room', 'vi');
    expect(screen.getByText('Chuẩn bị dữ liệu')).toBeTruthy();
    expect(screen.queryByText('Prepare the data')).toBeNull();
  });
});
