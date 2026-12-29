import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { UnitMeta } from '@techverse/domain-contracts';
import { L, localize, LocaleProvider, type Locale } from '@techverse/i18n';
import { limitOf } from '../engine/flow';
import { ASSUME, costOf } from '../model/cost';
import { PARTS } from '../model/parts';
import { SIDES, type Side } from '../model/plan';
import { STAGES } from '../model/stages';
import { Compare } from './Compare';
import { costPoints, crossingOf, eachCarries, liveADay, shareAt, usedShare, type Day } from './compare-charts';
import { figuresOf } from './compare-table';
import { count, dollars, percent, TEXT } from './compare-text';

const KEY = 'techverse.assembly-hall.compare';
const unit: UnitMeta = { id: 'devops.assembly-hall.from-one-server-to-a-country', kind: 'visualization', title: L('Unit', 'Bài'), summary: L('s', 't'), minutes: 10 };

// --- A clock for jsdom: the worlds only move when a test lets them. -------

let frames = new Map<number, FrameRequestCallback>();
let clock = 0;
let ids = 0;

/** Real seconds. Each of them is ten seconds in the worlds. */
function pass(seconds: number): void {
  for (let step = 0; step < seconds * 10; step += 1) {
    clock += 100;
    act(() => {
      const due = [...frames.values()];
      frames = new Map();
      for (const run of due) run(clock);
    });
  }
}

beforeEach(() => {
  sessionStorage.clear();
  frames = new Map();
  clock = 0;
  vi.stubGlobal('requestAnimationFrame', (run: FrameRequestCallback) => {
    frames.set((ids += 1), run);
    return ids;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function open({ locale = 'en' as Locale, onComplete = vi.fn() } = {}) {
  const view = render(
    <LocaleProvider locale={locale} onLocaleChange={() => {}}>
      <Compare unit={unit} reducedMotion={false} onComplete={onComplete} />
    </LocaleProvider>,
  );
  pass(0.3);
  return { onComplete, ...view };
}

const steps = (locale: Locale = 'en') => within(screen.getByRole('navigation', { name: TEXT.steps[locale] })).getAllByRole('button');
const step = (number: number) => fireEvent.click(steps()[number - 1]);
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const served = (side: Side) => document.querySelector(`[data-served="${side}"]`)?.textContent;
const status = (side: Side) => screen.getByRole('status', { name: `${side === 'onprem' ? 'On-premises' : 'Cloud'}: what customers notice` });
const cell = (row: string, side: Side) => document.querySelector(`[data-row="${row}"] [data-side="${side}"]`)?.textContent;

describe('the five steps', () => {
  it.each(['en', 'vi'] as const)('can all be opened, in %s', (locale) => {
    open({ locale });
    STAGES.forEach((stage, index) => {
      fireEvent.click(steps(locale)[index]);
      pass(0.3);
      expect(screen.getByRole('heading', { level: 2 }).textContent).toBe(stage.name[locale]);
      expect(document.body.textContent).toContain(stage.story[locale]);
      expect(document.body.textContent).not.toMatch(/\{\w+\}|undefined|NaN/);
      expect(steps(locale)[index].getAttribute('aria-current')).toBe('step');
    });
  });

  it('names what is new, and says why', () => {
    open();
    step(2);
    const balancer = screen.getByRole('button', { name: 'Load balancer' });
    expect(document.body.textContent).toContain(PARTS.lb.without.en);
    fireEvent.click(balancer);
    const card = screen.getByRole('region', { name: TEXT.part.en });
    expect(within(card).getByText('HAProxy + keepalived')).toBeTruthy();
    expect(within(card).getByText('Application Load Balancer')).toBeTruthy();
    // A line has to be ordered on one side only.
    fireEvent.click(screen.getByRole('button', { name: 'Internet line' }));
    expect(within(card).getByText(TEXT.notHere.en)).toBeTruthy();
  });

  it('are complete after the fifth, and only once', () => {
    const { onComplete } = open();
    for (const number of [2, 3, 4]) step(number);
    expect(onComplete).not.toHaveBeenCalled();
    fireEvent.click(button('Next step'));
    expect(onComplete).toHaveBeenCalledTimes(1);
    step(1);
    step(5);
    expect(onComplete).toHaveBeenCalledTimes(1);
  });

  it('are remembered', () => {
    const { unmount } = open();
    step(3);
    unmount();
    expect(JSON.parse(sessionStorage.getItem(KEY) ?? '')).toEqual({ seen: ['one-server', 'cached'], at: 'cached' });
    const { onComplete } = open();
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Ask less, wait less');
    for (const number of [2, 4, 5]) step(number);
    expect(onComplete).toHaveBeenCalledTimes(1);
  });

  it('survive a store that holds nonsense', () => {
    for (const saved of ['{', '[]', '"x"', '{"seen":7,"at":"nowhere"}']) {
      sessionStorage.setItem(KEY, saved);
      open();
      expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('One server');
      cleanup();
    }
  });
});

describe('the two worlds', () => {
  it('get the same event at the same time', () => {
    open();
    expect([served('onprem'), served('cloud')]).toEqual(['100%', '100%']);
    fireEvent.click(button(/^One machine breaks/));
    pass(1);
    for (const side of SIDES) expect(status(side).textContent).toContain('The shop is gone');
    // The cloud replaces a machine by itself; at home a technician is needed.
    pass(30);
    expect(status('cloud').textContent).toContain('Customers notice nothing special');
    expect(status('onprem').textContent).toContain('The shop is gone');
    fireEvent.click(button('Repair everything'));
    pass(6);
    expect(status('onprem').textContent).toContain('Customers notice nothing special');
  });

  it('lose the power only where the street is yours', () => {
    open();
    fireEvent.click(button('The street loses power'));
    pass(1);
    expect(status('onprem').textContent).toContain('The shop is gone');
    expect(status('cloud').textContent).toContain('batteries and generators of its own');
    expect(served('cloud')).toBe('100%');
  });

  it('share one load', () => {
    open();
    fireEvent.change(screen.getByRole('slider'), { target: { value: '200' } });
    pass(0.5);
    expect(document.querySelector('[data-load]')?.textContent).toBe('600 requests/s');
    // Twice the target is too much for the single small instance, and little for the server.
    expect(served('onprem')).toBe('100%');
    expect(served('cloud')).not.toBe('100%');
    fireEvent.change(screen.getByRole('slider'), { target: { value: '0' } });
    pass(0.5);
    expect(document.querySelector('[data-load]')?.textContent).toBe('10 requests/s');
  });

  it('live through a rush, and the cloud grows with it', () => {
    open();
    step(2);
    pass(0.5);
    const before = Number.parseInt(document.querySelector('[data-servers="cloud"]')?.textContent ?? '');
    fireEvent.click(button(/^Eight times/));
    pass(30);
    expect(document.querySelector('[data-load]')?.textContent).toBe('12,000 requests/s');
    expect(Number.parseInt(document.querySelector('[data-servers="cloud"]')?.textContent ?? '')).toBeGreaterThan(before);
    expect(document.querySelector('[data-servers="onprem"]')?.textContent).toBe('2');
    fireEvent.click(button('The crowd goes home'));
    pass(0.5);
    expect(document.querySelector('[data-load]')?.textContent).toBe('1,500 requests/s');
  });

  it('say so when the provider has the only machine that could break', () => {
    open();
    step(2);
    fireEvent.click(button('Load balancer'));
    fireEvent.click(button('One machine breaks: LB'));
    pass(0.5);
    expect(status('onprem').textContent).toContain('Hardly any page opens');
    expect(status('cloud').textContent).toContain('The provider runs this part');
  });

  it('tell when a spare takes over', () => {
    open();
    step(3);
    // The database is larger in this step, not new, so it is chosen in the picture.
    fireEvent.click(document.querySelector('[data-part="db"]') as Element);
    fireEvent.click(button('One machine breaks: Database'));
    pass(0.5);
    for (const side of SIDES) expect(status(side).parentElement?.textContent).toContain('The spare is about to take over: Primary database.');
    pass(4);
    for (const side of SIDES) expect(status(side).textContent).toContain('customers notice nothing');
  });

  it('stand still while paused, and stop with the view', () => {
    const { unmount } = open();
    const time = () => document.body.textContent?.match(/Simulated time (\d\d:\d\d)/)?.[1];
    pass(2);
    fireEvent.click(button('Pause'));
    const stopped = time();
    pass(3);
    expect(time()).toBe(stopped);
    fireEvent.click(button('Go on'));
    pass(3);
    expect(time()).not.toBe(stopped);
    expect(frames.size).toBeGreaterThan(0);
    unmount();
    expect(frames.size).toBe(0);
  });
});

describe('the numbers', () => {
  it('in the table are those of the model', () => {
    open();
    STAGES.forEach((stage, index) => {
      step(index + 1);
      for (const side of SIDES) {
        const limit = limitOf(stage.plans[side]);
        const cost = costOf(stage.plans[side], stage.rps);
        expect(cell('carries', side)).toContain(count(limit.rps).en);
        expect(cell('gives', side)).toBe(limit.first ? PARTS[limit.first].name.en : TEXT.givesNone.en);
        expect(cell('cost', side)).toBe(dollars(cost.monthly).en);
        expect(cell('upfront', side)).toBe(dollars(cost.upfront).en);
        expect(cell('wait', side)).toBe(cost.days === 0 ? 'A few minutes' : `${cost.days} days`);
      }
      expect(cell('machines', 'onprem')).toBe(count(costOf(stage.plans.onprem, stage.rps).machines).en);
    });
    expect(document.body.textContent).toContain(`${ASSUME.months} months`);
  });

  it('about waiting are measured in the world', () => {
    const [first, second, , fourth] = STAGES;
    expect(figuresOf(first.plans.cloud, first.rps).oneMore).toBeNull();
    expect(figuresOf(second.plans.cloud, second.rps).oneMore).toBe(120);
    expect(figuresOf(fourth.plans.cloud, fourth.rps).oneMore).toBe(60);
    expect(figuresOf(second.plans.onprem, second.rps).replaced).toBeGreaterThan(3 * 3600);
    expect(figuresOf(second.plans.cloud, second.rps).replaced).toBeLessThan(600);
  });

  it('never call a failing shop perfect', () => {
    expect(percent(0.99996).en).toBe('99.9%');
    expect(localize(percent(0.4), 'vi')).toBe('40%');
    expect(percent(1).en).toBe('100%');
  });
});

describe('the cost chart', () => {
  it('shows the crossing between the steps where the model has it', () => {
    const points = costPoints();
    const crossing = crossingOf(points);
    const cheaper = points.map(({ cost }) => (cost.cloud < cost.onprem ? 'cloud' : 'onprem'));
    const change = cheaper.findIndex((side, index) => index > 0 && side !== cheaper[index - 1]) - 1;
    open();
    const mark = document.querySelector('[data-crossing]');
    if (change < 0) {
      expect(crossing).toBeNull();
      expect(mark).toBeNull();
      return;
    }
    expect(crossing).toMatchObject({ after: change, cheap: cheaper[change] });
    expect(crossing?.rps).toBeGreaterThan(points[change].stage.rps);
    expect(crossing?.rps).toBeLessThan(points[change + 1].stage.rps);
    expect(mark?.getAttribute('data-crossing')).toBe(String(change));
  });

  it('has no crossing when one side is always cheaper', () => {
    expect(crossingOf(costPoints().slice(0, 2))).toBeNull();
  });

  it('has the same numbers as a table', () => {
    open();
    for (const { stage, cost } of costPoints()) {
      expect(document.querySelector(`[data-cost="${stage.id}"]`)?.textContent).toBe(`${count(stage.rps).en}${dollars(cost.onprem).en}${dollars(cost.cloud).en}`);
    }
  });
});

describe('the day', () => {
  const stage = STAGES[3];
  const day = [...liveADay(stage.plans.cloud, stage.rps)].at(-1) as Day;

  it('has the average load that the bill is made with', () => {
    const minutes = Array.from({ length: 1440 }, (_, minute) => shareAt(minute * 60));
    expect(minutes.reduce((sum, share) => sum + share, 0) / minutes.length).toBeCloseTo(ASSUME.average, 2);
    expect(Math.max(...minutes)).toBeGreaterThan(0.99);
    expect(Math.max(...minutes)).toBeLessThanOrEqual(1);
  });

  it('shows servers that follow the customers, a little late', () => {
    const night = day.whole.find(({ at }) => at === 4 * 3600);
    const evening = day.whole.find(({ at }) => at === 20.5 * 3600);
    expect(evening?.capacity).toBeGreaterThan((night?.capacity ?? 0) * 2);
    const message = 20 * 3600;
    const before = day.close.find(({ at }) => at === message);
    const grown = day.close.find(({ capacity }) => capacity > (before?.capacity ?? 0));
    expect(grown?.at).toBeGreaterThanOrEqual(message + 60);
    expect(grown?.at).toBeLessThanOrEqual(message + 180);
  });

  it('leaves less unused in the cloud than at home', () => {
    const own = eachCarries(stage.plans.onprem, stage.rps) * stage.plans.onprem.parts.app.count;
    const bought = day.whole.map((moment) => ({ ...moment, capacity: own }));
    expect(own).toBeGreaterThan(stage.rps);
    expect(usedShare(day.whole)).toBeGreaterThan(usedShare(bought));
    expect(usedShare(day.whole)).toBeLessThan(1);
  });
});
