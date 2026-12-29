import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CustomUnitProps, UnitMeta } from '@techverse/domain-contracts';
import { LocaleProvider, type Locale } from '@techverse/i18n';
import { clinicTask } from './clinic';
import { building } from './meta';
import { Clinic } from './view/Clinic';
import { Descent } from './view/Descent';
import { Playground } from './view/Playground';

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

/** The value of one of the figures above the bench; the same number may also stand on an axis. */
const figure = (name: string) => screen.getAllByText(name).map((label) => label.nextElementSibling?.textContent).find((text) => text);

beforeEach(() => sessionStorage.clear());
afterEach(() => vi.unstubAllGlobals());

const guided = () => {
  while (screen.queryByRole('button', { name: 'Hint' })) {
    fireEvent.click(screen.getByRole('button', { name: 'Hint' }));
    fireEvent.click(screen.getByRole('button', { name: 'Do this step for me' }));
  }
};

describe('the playground', () => {
  it('speaks both languages', () => {
    show(Playground, 'playground', 'vi');
    expect(screen.getAllByText('Lớp ẩn', { exact: false }).length).toBeGreaterThan(0);
    expect(screen.queryByText('Hidden layers', { exact: false })).toBeNull();
  });

  it('trains on a click with reduced motion, and starts again when the network changes', () => {
    show(Playground, 'playground');
    fireEvent.click(screen.getByRole('button', { name: 'Train 500 steps' }));
    expect(figure('Step')).toBe('500');
    expect(screen.getByText('1 of 6 done')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Add a layer' }));
    expect(figure('Step')).toBe('0');
    expect(screen.getByLabelText('Neurons in layer 1')).toBeTruthy();
  });

  it('trains frame by frame otherwise', () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (run: FrameRequestCallback) => frames.push(run));
    vi.stubGlobal('cancelAnimationFrame', () => {});
    show(Playground, 'playground', 'en', false);
    fireEvent.click(screen.getByRole('button', { name: 'Train' }));
    for (let i = 0; i < 5; i++) act(() => frames.splice(0).forEach((run) => run(i * 16)));
    expect(figure('Step')).toBe('30');
    expect(screen.getByRole('button', { name: 'Pause' })).toBeTruthy();
  });

  it('can be finished step by step', () => {
    const { onComplete } = show(Playground, 'playground');
    guided();
    expect(onComplete).toHaveBeenCalledTimes(1);
  }, 60_000);
});

describe('the landscapes', () => {
  it('walk, tell how it ended, and can be finished', () => {
    const { onComplete } = show(Descent, 'descent');
    fireEvent.click(screen.getByRole('button', { name: 'Let it walk' }));
    expect(screen.getByText('Still on its way after 200 steps')).toBeTruthy();
    guided();
    expect(onComplete).toHaveBeenCalledTimes(1);
  });

  it('speak Vietnamese', () => {
    show(Descent, 'descent', 'vi');
    expect(screen.getByRole('button', { name: 'Cho nó đi' })).toBeTruthy();
  });
});

describe('the clinic', () => {
  const cures = ['Random starting weights, scaled to the layer', 'Standardise the inputs: mean 0, deviation 1', 'ReLU instead of the present activation', 'Join the labels to the rows again, by key'];

  it('counts a wrong treatment, explains it, and is finished with four cures', () => {
    const { onComplete } = show(Clinic, 'clinic');
    fireEvent.click(screen.getByRole('button', { name: 'Train five times longer' }));
    expect(screen.getByText(/The curve had already shown/)).toBeTruthy();
    cures.forEach((cure, index) => {
      fireEvent.click(screen.getByRole('button', { name: new RegExp(`^Patient ${index + 1}`) }));
      fireEvent.click(screen.getByRole('button', { name: cure }));
    });
    expect(onComplete).toHaveBeenCalledWith({ score: 80, hintsUsed: 0, attempts: 2 });
  }, 60_000);

  it('shows its tables in Vietnamese', () => {
    show(Clinic, 'clinic', 'vi');
    expect(screen.getByText('Mọi nơ-ron giống hệt nhau')).toBeTruthy();
    expect(clinicTask.goals).toHaveLength(4);
  });
});
