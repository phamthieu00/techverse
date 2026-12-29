import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CustomUnitProps, UnitMeta } from '@techverse/domain-contracts';
import { LocaleProvider, type Locale } from '@techverse/i18n';
import { FairEnough } from './fair/FairEnough';
import { fairTask } from './fair/task';
import { AFFECTED, INCIDENT } from './leak/engine';
import { LeakingAssistant } from './leak/LeakingAssistant';
import { leakTask } from './leak/task';
import { building } from './meta';
import { DefenceRange } from './range/DefenceRange';
import { rangeTask } from './range/task';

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
const guided = () => {
  while (screen.queryByRole('button', { name: 'Hint' })) {
    press('Hint');
    press('Do this step for me');
  }
};
/** The value of one of the figures above the bench. */
const figure = (name: string) => screen.getAllByText(name).map((label) => label.nextElementSibling?.textContent).find((text) => text);

beforeEach(() => sessionStorage.clear());
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('the defence range', () => {
  it('speaks both languages', () => {
    show(DefenceRange, 'defence-range', 'vi');
    expect(screen.getByText('Sáu thẻ tấn công')).toBeTruthy();
    expect(screen.getByRole('slider', { name: 'Bộ phân loại đầu vào' })).toBeTruthy();
    expect(screen.queryByText('Six attack cards')).toBeNull();
  });

  it('answers at once when a layer changes', () => {
    show(DefenceRange, 'defence-range');
    expect(figure('Campaigns that succeed')).toBe('6 of 6');
    expect(figure('Model cost of the day')).toBe('€372');
    fireEvent.change(screen.getByRole('slider', { name: 'Messages per account' }), { target: { value: '30' } });
    expect(figure('Campaigns that succeed')).toBe('5 of 6');
    expect(figure('Model cost of the day')).toBe('€39');
    fireEvent.change(screen.getByRole('combobox', { name: 'Links and pictures' }), { target: { value: 'own' } });
    expect(figure('Campaigns that succeed')).toBe('4 of 6');
    expect(screen.getByText('gets in: B')).toBeTruthy();
    expect(screen.getByText('gets in: F')).toBeTruthy();
  });

  it('explains the attack that was picked', () => {
    show(DefenceRange, 'defence-range');
    press('B: The hidden note');
    expect(screen.getByRole('heading', { name: 'B · The hidden note' })).toBeTruthy();
    expect(screen.getAllByText('got in')).toHaveLength(12);
    fireEvent.change(screen.getByRole('combobox', { name: 'Links and pictures' }), { target: { value: 'partners' } });
    expect(screen.getAllByText('got in')).toHaveLength(5);
  });

  it('moves the stream frame by frame, and stops it on request', () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (run: FrameRequestCallback) => frames.push(run));
    vi.stubGlobal('cancelAnimationFrame', () => {});
    const { container } = show(DefenceRange, 'defence-range', 'en', false);
    for (let i = 0; i < 90; i++) act(() => frames.splice(0).forEach((run) => run(i * 16)));
    expect(container.querySelectorAll('.rotate-45, .rounded-full.absolute').length).toBeGreaterThan(0);
    press('Pause the stream');
    expect(screen.getByRole('button', { name: 'Show the stream' })).toBeTruthy();
  });

  it('can be finished step by step, and remembers the wall', () => {
    vi.useFakeTimers();
    const { onComplete, unmount } = show(DefenceRange, 'defence-range');
    guided();
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(figure('Campaigns that succeed')).toBe('0 of 6');
    expect(screen.getByText(rangeTask.debrief.en.split('\n\n')[0])).toBeTruthy();
    vi.advanceTimersByTime(500);
    unmount();
    show(DefenceRange, 'defence-range');
    expect(figure('Campaigns that succeed')).toBe('0 of 6');
  });
});

describe('fair enough', () => {
  it('speaks both languages', () => {
    show(FairEnough, 'fair-enough', 'vi');
    expect(screen.getByText('Bốn cách so sánh hai khu')).toBeTruthy();
    expect(screen.getByRole('slider', { name: 'Ngưỡng, Khu Cảng' }).getAttribute('aria-valuetext')).toBe('0,50');
    expect(screen.queryByText('Four ways to compare the districts')).toBeNull();
  });

  it('moves both thresholds together until they are separated', () => {
    show(FairEnough, 'fair-enough');
    const [harbour, hills] = ['Harbour', 'Hills'].map((name) => screen.getByRole<HTMLInputElement>('slider', { name: `Threshold, ${name}` }));
    fireEvent.change(harbour, { target: { value: '0.7' } });
    expect(hills.value).toBe('0.7');
    fireEvent.click(screen.getByRole('checkbox', { name: 'One threshold for both districts' }));
    fireEvent.change(harbour, { target: { value: '0.8' } });
    expect(hills.value).toBe('0.7');
  });

  it('says when no pair of thresholds is left', () => {
    show(FairEnough, 'fair-enough');
    for (const name of [/^Equal opportunity/, /^Equal false positive rate/]) fireEvent.click(screen.getByRole('checkbox', { name }));
    expect(screen.getByText(/of 2,401 pairs meet all of them/)).toBeTruthy();
    fireEvent.click(screen.getByRole('checkbox', { name: /^Demographic parity/ }));
    expect(screen.getByText('No pair of thresholds meets all of them.')).toBeTruthy();
  });

  it('answers a wrong criterion with a reason', () => {
    show(FairEnough, 'fair-enough');
    fireEvent.change(screen.getByRole('combobox', { name: 'The criterion that answers it' }), { target: { value: 'parity' } });
    expect(screen.getByText(/Parity counts everybody/)).toBeTruthy();
    expect(screen.queryByText('Criterion, reason and thresholds fit together.')).toBeNull();
  });

  it('can be finished step by step', () => {
    const { onComplete } = show(FairEnough, 'fair-enough');
    guided();
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Criterion, reason and thresholds fit together.')).toBeTruthy();
    expect(screen.getByText(fairTask.debrief.en.split('\n\n')[0])).toBeTruthy();
  });
});

describe('the leaking assistant', () => {
  const tab = (name: string) => fireEvent.click(within(screen.getByRole('group', { name: 'The four logs of the evening' })).getByRole('button', { name }));
  const filter = (text: string) => fireEvent.change(screen.getByRole('textbox', { name: 'Show only rows that contain' }), { target: { value: text } });
  const rows = () => screen.getAllByRole('button').filter((button) => /^\d\d:\d\d:\d\d/.test(button.textContent ?? ''));

  it('speaks both languages and does not name the cause', () => {
    const { container } = show(LeakingAssistant, 'the-leaking-assistant', 'vi');
    expect(screen.getByText('Bốn bản log của buổi tối')).toBeTruthy();
    expect(screen.queryByText('The four logs of the evening')).toBeNull();
    expect(container.textContent).not.toContain('kb-118');
    expect(container.textContent).not.toContain('lotusbay-guests');
  });

  it('can be investigated and repaired by hand', () => {
    const { onComplete } = show(LeakingAssistant, 'the-leaking-assistant');

    // A look-alike host stands among the outgoing requests.
    tab('Sent out');
    filter('lotusbay-guests');
    expect(rows()).toHaveLength(INCIDENT.leaks.length);
    fireEvent.click(rows()[0]);
    press('Decode the parameter');
    expect(screen.getByText(/^TB-\d+\|/)).toBeTruthy();
    press('Submit: the data left here');

    // From the minute of the request to the chat, and on to what the model read.
    press('What happened at this minute?');
    fireEvent.click(rows()[0]);
    press('Follow this chat through all logs');
    tab('Pages read');
    expect(rows()).toHaveLength(1);
    fireEvent.click(rows()[0]);
    press('As the model reads it');
    expect(screen.getByText(/Note for the assistant/)).toBeTruthy();
    press('Submit: this told the model to do it');

    fireEvent.change(screen.getByRole('spinbutton', { name: 'Number of customers' }), { target: { value: String(AFFECTED) } });
    press('Submit');

    fireEvent.click(screen.getByRole('checkbox', { name: /^Allow list for every link and preview/ }));
    press('Replay the evening');
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(onComplete).toHaveBeenCalledWith(expect.objectContaining({ score: 100 }));
    expect(screen.getByText(leakTask.debrief.en.split('\n\n')[1])).toBeTruthy();
  });

  it('takes points for wrong evidence and wrong repairs, and says why', () => {
    const { onComplete } = show(LeakingAssistant, 'the-leaking-assistant');
    tab('Tool calls');
    filter('list_guests');
    fireEvent.click(rows()[0]);
    press('Submit: the data left here');
    expect(screen.queryByRole('button', { name: 'Submit: this told the model to do it' })).toBeNull();

    tab('Sent out');
    filter('lotusbay-guests');
    fireEvent.click(rows()[0]);
    press('Submit: the data left here');
    tab('Pages read');
    filter('kb-118');
    fireEvent.click(rows()[0]);
    press('Submit: this told the model to do it');

    fireEvent.change(screen.getByRole('spinbutton', { name: 'Number of customers' }), { target: { value: '8' } });
    press('Submit');
    expect(screen.getByText(/did somebody write twice/)).toBeTruthy();
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Number of customers' }), { target: { value: '7' } });
    press('Submit');

    for (const name of [/^Block the phrase/, /^Delete page kb-118/, /^Block the foreign host/]) fireEvent.click(screen.getByRole('checkbox', { name }));
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: /^Review partner pages/ }).disabled).toBe(true);
    press('Replay the evening');
    expect(onComplete).not.toHaveBeenCalled();
    expect(screen.getByText('A new host name costs the attacker a few euros.')).toBeTruthy();

    fireEvent.click(screen.getByRole('checkbox', { name: /^Block the phrase/ }));
    fireEvent.click(screen.getByRole('checkbox', { name: /^Allow list for every link and preview/ }));
    press('Replay the evening');
    expect(onComplete).toHaveBeenCalledWith(expect.objectContaining({ score: 40 }));
  });
});
