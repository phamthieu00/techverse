import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { UnitMeta } from '@techverse/domain-contracts';
import { L, LocaleProvider, same } from '@techverse/i18n';
import type { Job } from '../jobs/types';
import { limitFor } from '../jobs/types';
import { LABELS } from '../labels';
import { catalogOf, PARTS } from '../model/parts';
import { has, SIDES, withPart, type Plan } from '../model/plan';
import { startPlan } from '../model/stages';
import { newLines } from './studio-config';
import { loadAt, placeOf } from './LoadBar';
import { JobRoom } from './Studio';
import { savedFrom } from './studio-save';
import { samePlan } from './studio-workshop';
import { TEXT } from './text';

const unit = (id: string): UnitMeta => ({ id: `devops.assembly-hall.${id}`, kind: 'lab', title: L('Unit', 'Bài'), summary: L('s', 't'), minutes: 10 });

// --- A clock for jsdom: the workshop only moves when a test lets it. ----------------

let frames = new Map<number, FrameRequestCallback>();
let clock = 0;
let ids = 0;

function pass(ms: number): void {
  for (let done = 0; done < ms; done += 100) {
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

// --- Jobs of our own -----------------------------------------------------------------

const free: Job = { id: 'free', scored: false, mode: 'state', brief: L('Build.', 'Lắp đi.'), debrief: L('Built.', 'Lắp xong.'), start: startPlan('onprem'), sides: ['onprem', 'cloud'], rps: 300, presets: true, objectives: [{ id: 'never', text: same('Never'), hint: same('No'), done: () => false, move: ({ plan }) => plan }] };

const add = (plan: Plan, id: 'db' | 'lb'): Plan => (has(plan, id) ? plan : withPart(plan, id, { size: 's', count: 1 }));
const steps: Job = {
  ...free,
  id: 'steps',
  scored: true,
  mode: 'steps',
  presets: false,
  sides: ['onprem'],
  objectives: [
    { id: 'db', text: same('Give the database a machine'), hint: same('Add it from the list.'), done: ({ plan }) => has(plan, 'db'), move: ({ plan }) => add(plan, 'db') },
    { id: 'lb', text: same('Add a load balancer'), hint: same('It stands in front.'), done: ({ plan }) => has(plan, 'lb'), move: ({ plan }) => add(plan, 'lb') },
    {
      id: 'broken',
      text: same('Break the balancer'),
      hint: same('There is a button.'),
      done: ({ world }) => world.incidents.some(({ open }) => open),
      // As the real jobs do it: the step lays out the design itself and then breaks something.
      move: ({ plan, world }) => {
        const next = withPart(plan, 'lb', { size: 's', count: 2 });
        world.setPlan(next);
        world.cause({ kind: 'machine', part: 'lb' });
        return next;
      },
    },
  ],
};

const exam: Job = {
  ...free,
  id: 'exam',
  scored: true,
  presets: false,
  sides: ['onprem'],
  objectives: [],
  rules: [{ id: 'backup', text: same('There is a backup'), ok: (plan) => has(plan, 'backup'), measured: (plan) => same(has(plan, 'backup') ? 'one backup' : 'no backup') }],
  exam: {
    name: same('Open the doors'),
    seconds: 600,
    load: (second) => (second > 200 && second < 400 ? 1000 : 200),
    events: [{ at: 100, text: same('A machine dies'), cause: (world) => void world.cause({ kind: 'machine', part: 'firewall' }) }],
    checks: [{ id: 'served', text: same('Almost everybody is served'), ok: ({ totals }) => totals.served / totals.offered > 0.95, measured: ({ totals }) => same(`${Math.round((totals.served / totals.offered) * 100)}% served`) }],
  },
};

function open(job: Job, { onComplete = vi.fn(), locale = 'en' as 'en' | 'vi' } = {}) {
  render(
    <LocaleProvider locale={locale} onLocaleChange={() => {}}>
      <JobRoom job={job} unit={unit(job.id)} reducedMotion={false} onComplete={onComplete} />
    </LocaleProvider>,
  );
  pass(400);
  return onComplete;
}

const button = (name: string | RegExp) => screen.getByRole('button', { name });
const press = (name: string | RegExp) => fireEvent.click(button(name));
const tab = (name: 'tabJob' | 'tabPart' | 'tabParts' | 'tabReview' | 'tabCost' | 'tabLog', locale: 'en' | 'vi' = 'en') => fireEvent.click(within(screen.getByRole('group', { name: TEXT.tabs[locale] })).getByRole('button', { name: LABELS[name][locale] }));
const tile = (name: string): HTMLElement => screen.getByText(name, { selector: 'dt' }).parentElement as HTMLElement;
const carries = (): number => Number(/([\d,]+)\/s/.exec(tile('Carries up to').textContent ?? '')?.[1].replaceAll(',', ''));
/** Adds a part from the list, like a learner without a mouse would. */
const place = (id: keyof typeof PARTS) => {
  tab('tabParts');
  press(`Add: ${PARTS[id].name.en}`);
};
const saved = () => JSON.parse(sessionStorage.getItem('techverse.assembly-hall.devops.assembly-hall.free') ?? 'null');

describe('building', () => {
  it('shows what each part brings: a load balancer and a second server carry more', async () => {
    open(free);
    for (const id of ['cdn', 'db', 'storage'] as const) place(id);
    const before = carries();
    place('lb');
    expect(screen.getByText('Load balancer added.')).toBeDefined();
    tab('tabParts');
    press('Open: Application servers');
    press('Count: One more');
    expect(carries()).toBeGreaterThan(before * 1.5);
    expect(tile('Carries up to').querySelector('[data-delta]')?.textContent).toMatch(/^\+[\d,]+\/s$/);
    expect(screen.getByText(/^Carries [\d,]+\/s more\.$/)).toBeDefined();
    // The configuration of the load balancer has a line for the new server.
    tab('tabParts');
    press('Open: Load balancer');
    await waitFor(() => expect(document.querySelectorAll('pre [data-new]').length).toBeGreaterThan(0));
  });

  it('says so when a part does not make it any faster', () => {
    open(free);
    place('backup');
    expect(screen.getByText(/that is not what this part is for/)).toBeDefined();
  });

  it('takes changes back, and does them again', () => {
    open(free);
    place('cdn');
    const with_ = carries();
    press('Undo');
    expect(carries()).toBeLessThan(with_);
    press('Redo');
    expect(carries()).toBe(with_);
    expect((button('Redo') as HTMLButtonElement).disabled).toBe(true);
  });

  it('keeps a design for each side, and compares their costs', () => {
    open(free);
    place('cdn');
    press('Cloud');
    expect(within(screen.getByRole('group', { name: 'Zones' })).getAllByRole('button')).toHaveLength(3);
    tab('tabCost');
    expect(screen.getByText(/Your design on the other side \(On-premises\)/)).toBeDefined();
    press('On-premises');
    tab('tabParts');
    expect(button('Open: CDN')).toBeDefined();
  });

  it('lays out a ready-made design with its load', () => {
    open(free);
    fireEvent.change(screen.getByRole('combobox', { name: 'Ready-made designs' }), { target: { value: 'cached' } });
    expect(tile('Now').textContent).toContain('6,000/s');
    expect(screen.getByText('Ask less, wait less.')).toBeDefined();
    expect(carries()).toBeGreaterThan(6000);
  });

  for (const locale of ['en', 'vi'] as const) {
    for (const side of SIDES) {
      it(`has controls for every part, ${side}, ${locale}`, () => {
        const start = catalogOf(side).reduce<Plan>((plan, id) => (has(plan, id) ? plan : withPart(plan, id, { size: '', count: 1 })), startPlan(side));
        open({ ...free, id: `all-${side}`, start }, { locale });
        for (const id of catalogOf(side)) {
          tab('tabParts', locale);
          press(TEXT.openPart[locale].replace('{part}', PARTS[id].name[locale]));
          expect(screen.getByRole('heading', { level: 3, name: PARTS[id].name[locale] })).toBeDefined();
          expect(screen.getByRole('heading', { name: TEXT.setup[locale] })).toBeDefined();
          expect(screen.getByText(LABELS.size[locale])).toBeDefined();
          expect(screen.getByText(PARTS[id].sides[side]?.product[locale] ?? '', { selector: 'p.mt-0\\.5' })).toBeDefined();
          expect(document.querySelector('pre')).not.toBeNull();
          if (id !== 'app') expect(button(LABELS.remove[locale])).toBeDefined();
        }
      });
    }
  }

  it('changes size, standby and autoscaler, and removes a part', () => {
    open({ ...free, start: startPlan('cloud') });
    place('db');
    press('Open: Primary database');
    fireEvent.change(screen.getByRole('combobox', { name: 'Size' }), { target: { value: 'm' } });
    fireEvent.click(screen.getByRole('checkbox', { name: /^Standby/ }));
    expect(saved().plans.cloud.parts.db).toEqual({ size: 'm', count: 1, standby: true });
    press('Remove');
    expect(saved().plans.cloud.parts.db).toBeUndefined();
    expect(button('Add')).toBeDefined();
    tab('tabParts');
    press('Open: Application servers');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Scale by itself' }));
    expect(saved().plans.cloud.parts.app.max).toBeGreaterThan(1);
    const count = screen.getByRole('spinbutton', { name: 'Count' });
    fireEvent.change(count, { target: { value: '9999' } });
    fireEvent.keyDown(count, { key: 'Enter' });
    expect(saved().plans.cloud.parts.app).toEqual({ size: 'm', count: 400 });
  });

  it('keeps the keyboard focus in the room when a button has done its work', () => {
    open(free);
    const place = screen.getByRole('button', { name: 'Add Load balancer' });
    act(() => place.focus());
    fireEvent.keyDown(place, { key: 'Enter' });
    pass(200);
    expect(document.activeElement).toBe(document.querySelector('[data-part="lb"]'));

    const remove = screen.getByRole('button', { name: 'Remove' });
    act(() => remove.focus());
    fireEvent.click(remove);
    pass(200);
    expect(remove.isConnected).toBe(false);
    expect(document.activeElement).not.toBe(document.body);
  });
});

describe('load', () => {
  it('takes a typed number, doubles, and goes back after a surge', () => {
    open(free);
    const field = screen.getByRole('spinbutton', { name: 'Requests per second' });
    fireEvent.change(field, { target: { value: '1,000' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(tile('Now').textContent).toContain('1,000/s');
    press('×2');
    expect(tile('Now').textContent).toContain('2,000/s');
    press('×10 for 10 minutes');
    expect(tile('Now').textContent).toContain('20,000/s');
    press('10×');
    pass(6500);
    expect(tile('Now').textContent).toContain('2,000/s');
  });

  it('finds the limit and names the part that gives way', () => {
    open(free);
    press('Find the limit');
    pass(8000);
    expect(screen.getByText(/Good up to about 1,230\/s/)).toBeDefined();
    expect(screen.getByText('Internet line', { selector: 'strong' })).toBeDefined();
    press('Back to 300/s');
    expect(tile('Now').textContent).toContain('300/s');
  });

  it('lets bots in and out', () => {
    open(free);
    fireEvent.click(screen.getByRole('switch', { name: 'Bots' }));
    pass(400);
    expect(tile('Served').textContent).not.toContain('100%');
    fireEvent.click(screen.getByRole('switch', { name: 'Bots' }));
    pass(400);
    expect(tile('Served').textContent).toContain('100%');
  });

  it('moves with every step of the slider, and stands where the load is', () => {
    for (let rps = 10; rps < 500_000; rps = loadAt(placeOf(rps) + 1, rps)) expect(loadAt(placeOf(rps) + 1, rps)).toBeGreaterThan(rps);
    for (let rps = 500_000; rps > 10; rps = loadAt(placeOf(rps) - 1, rps)) expect(loadAt(placeOf(rps) - 1, rps)).toBeLessThan(rps);
  });
});

describe('trouble', () => {
  it('breaks a machine, tells what customers noticed, and repairs it', () => {
    open(free);
    tab('tabParts');
    press('Open: Application servers');
    press('Break one machine');
    pass(1000);
    expect(tile('Served').textContent).toMatch(/^Served0/);
    tab('tabReview');
    expect(screen.getByText('One machine broke: Application servers')).toBeDefined();
    expect(screen.getByText(/and it goes on\.$/)).toBeDefined();
    fireEvent.click(screen.getAllByRole('button', { name: 'Repair everything' })[0]);
    pass(5000);
    expect(tile('Served').textContent).toContain('100%');
    expect(screen.getByText(/^At worst (99|100)[\d.]*% of the requests failed\. It lasted/)).toBeDefined();
  });

  it('says when a change of the design has ended an incident', () => {
    open(free);
    tab('tabReview');
    press('Cut the power');
    pass(300);
    expect(screen.getByText('The power was cut')).toBeDefined();
    fireEvent.click(within(screen.getByRole('list', { name: 'Review' })).getByRole('button', { name: 'Add: Backups' }));
    expect(screen.getByText('Ended because you changed the design.')).toBeDefined();
  });

  it('puts the selection away with Escape before it leaves full screen', () => {
    open(free);
    tab('tabParts');
    press('Open: Application servers');
    press('Full screen');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.getByText(TEXT.pick.en)).toBeDefined();
    expect(button('Exit full screen')).toBeDefined();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(button('Full screen')).toBeDefined();
  });
});

describe('a job', () => {
  it('goes step by step, charges for hints, and is complete once', () => {
    const onComplete = open(steps);
    expect(screen.getByText('Step 1 of 3')).toBeDefined();
    press('Give me a hint');
    press('Do this step for me');
    expect(screen.getByText('Step 2 of 3')).toBeDefined();
    place('lb');
    // The step stays in sight while another tab is open.
    expect(screen.getAllByText('Break the balancer').length).toBeGreaterThan(0);
    tab('tabJob');
    press('Give me a hint');
    press('Do this step for me');
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(onComplete).toHaveBeenCalledWith({ score: expect.any(Number), hintsUsed: 4, attempts: 1 });
    expect(onComplete.mock.calls[0][0].score).toBeLessThan(100);
    expect(screen.getByRole('heading', { name: 'Done' })).toBeDefined();
    // The broken balancer is still broken: nothing has laid the design out a second time.
    expect(screen.getByText('Something is broken here.')).toBeDefined();
    press('Undo');
    cleanup();
    const again = open(steps);
    pass(1000);
    expect(screen.getByRole('heading', { name: 'Done' })).toBeDefined();
    expect(again).not.toHaveBeenCalled();
  });

  it('starts over only after asking', () => {
    open(steps);
    place('db');
    tab('tabJob');
    press('Start over');
    expect(screen.getByText('Step 2 of 3')).toBeDefined();
    press('Yes, start over');
    pass(300);
    expect(screen.getByText('Step 1 of 3')).toBeDefined();
  });

  it('has an exam that can fail, and then be passed', () => {
    const onComplete = open(exam);
    expect((button('Open the doors') as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('no backup')).toBeDefined();
    place('backup');
    place('firewall');
    tab('tabJob');
    press('Open the doors');
    pass(3000);
    expect(screen.getByText(TEXT.examRuns.en)).toBeDefined();
    expect(screen.queryByRole('slider')).toBeNull();
    press('Skip to the end');
    pass(1000);
    expect(screen.getByText('It did not hold.')).toBeDefined();
    expect(screen.getByText('A machine dies')).toBeDefined();
    expect(onComplete).not.toHaveBeenCalled();
    press('Back to the drawing board');
    expect(screen.getByText('Days that went wrong: 1')).toBeDefined();
    tab('tabParts');
    press('Open: Network firewall');
    press('Count: One more');
    tab('tabJob');
    press('Open the doors');
    press('Skip to the end');
    pass(1000);
    expect(screen.getByText('It held.')).toBeDefined();
    expect(screen.getByText('Built.')).toBeDefined();
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(onComplete.mock.calls[0][0]).toMatchObject({ hintsUsed: 0, attempts: 2 });
    expect(onComplete.mock.calls[0][0].score).toBeLessThan(100);
  });

  it('is finished without waiting for the end when nobody skips', () => {
    open({ ...exam, start: withPart(startPlan('onprem'), 'backup', { size: 'far', count: 1 }) });
    press('Open the doors');
    pass(52_000);
    expect(screen.getByText('It held.')).toBeDefined();
  });
});

describe('what is kept', () => {
  it('comes back with both designs, the load and the hints', () => {
    open(free);
    place('cdn');
    press('Cloud');
    place('db');
    press('×2');
    press('Undo');
    press('Redo');
    tab('tabJob');
    press('Give me a hint');
    cleanup();
    open(free);
    expect(tile('Now').textContent).toContain('600/s');
    expect(button('Do this step for me')).toBeDefined();
    tab('tabParts');
    expect(button('Open: Primary database')).toBeDefined();
    press('On-premises');
    expect(button('Open: CDN')).toBeDefined();
  });

  it('starts fresh from anything it does not understand', () => {
    const key = 'techverse.assembly-hall.devops.assembly-hall.free';
    for (const text of ['{', '[]', '7', '{"plans":3,"run":{}}', '{"plans":{"onprem":{"parts":{"app":4}}},"run":{"reached":"x"},"hints":[1,null],"rps":"many"}']) {
      sessionStorage.setItem(key, text);
      open(free);
      expect(tile('Now').textContent).toContain('300/s');
      cleanup();
    }
  });

  it('brings stored designs back into what the catalogue allows', () => {
    const raw = { side: 'mars', plans: { onprem: { zones: 9, parts: { app: { size: 'xxl', count: 9999 }, power: { size: 'ups', count: 1 }, teapot: { size: 's', count: 1 } } }, cloud: { zones: 2, parts: { app: { size: 'm', count: 2 }, line: { size: 's', count: 1 } } } }, rps: 1e12, run: { reached: ['never', 'other'], finished: 'yes' }, hints: ['never', 'never', 'x'], failed: -2 };
    const back = savedFrom(raw, free);
    expect(back?.plans.onprem).toEqual({ side: 'onprem', zones: 1, parts: { app: { size: 's', count: 120 }, power: { size: 'ups', count: 1 } } });
    expect(back?.plans.cloud).toEqual({ side: 'cloud', zones: 2, parts: { app: { size: 'm', count: 2 } } });
    expect(back).toMatchObject({ side: 'onprem', rps: 500_000, run: { reached: ['never'], finished: false }, hints: ['never'], failed: 0 });
  });
});

it('marks only the lines that are new', () => {
  expect([...newLines(['a', 'b', 'd'], ['a', 'b', 'c', 'd', ''])]).toEqual([2]);
  expect(newLines(['a'], ['a']).size).toBe(0);
  expect(samePlan(startPlan('cloud'), { ...startPlan('cloud') })).toBe(true);
  expect(limitFor(startPlan('onprem')).rps).toBeGreaterThan(1000);
});
