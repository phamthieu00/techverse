import { useReducer, useState } from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { UnitMeta } from '@techverse/domain-contracts';
import { L, LocaleProvider, type Locale, type LocalizedText } from '@techverse/i18n';
import { running, type Studio } from '../engine/studio';
import { theMerger } from '../jobs/challenges';
import { firstDepartment } from '../jobs/labs';
import type { StudioJob } from '../jobs/types';
import { addBranch, addDepartment, usualDepartment } from '../model/builders';
import { TEMPLATES } from '../model/templates';
import { addArea, addDevices, connectDevices, membersOf, rows } from '../model/edits';
import { readPlan, writePlan } from '../model/file';
import { cablesOf, EMPTY, farPort, find, modeSetting, portName, type Plan } from '../model/plan';
import { NOTHING, pick, type Selection } from './geometry';
import { Inspector } from './Inspector';
import { FreeRoom, JobRoom } from './Rooms';
import { TEXT } from './text';

const unit = (id: string): UnitMeta => ({ id: `networking.network-studio.${id}`, kind: 'lab', title: L('Unit', 'Bài'), summary: L('s', 't'), minutes: 10 });

// --- A clock for jsdom: the network only moves when a test lets it. ----------------------------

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
  localStorage.clear();
  frames = new Map();
  clock = 0;
  vi.stubGlobal('requestAnimationFrame', (run: FrameRequestCallback) => {
    frames.set((ids += 1), run);
    return ids;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  // Whatever the panels have done to a design, it must be possible to save it and to read it again.
  if (studio) expect(readPlan(JSON.parse(JSON.stringify(studio.plan)))).not.toBeNull();
  studio = null as never;
});

const inLocale = (locale: Locale, children: React.ReactNode) => (
  <LocaleProvider locale={locale} onLocaleChange={() => {}}>
    {children}
  </LocaleProvider>
);

function openRoom({ onComplete = vi.fn(), locale = 'en' as Locale } = {}) {
  const view = render(inLocale(locale, <FreeRoom unit={unit('free-build')} reducedMotion onComplete={onComplete} />));
  pass(600);
  return { ...view, onComplete };
}
function openJob(job: StudioJob, onComplete = vi.fn()) {
  render(inLocale('en', <JobRoom job={job} unit={unit(job.id)} reducedMotion onComplete={onComplete} />));
  pass(600);
  return onComplete;
}

const button = (name: string | RegExp) => screen.getByRole('button', { name });
const press = (name: string | RegExp) => fireEvent.click(button(name));
const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const choose = type;
/** Types into a field that speaks up only when it is left. */
function fillIn(label: string | RegExp, value: string) {
  type(label, value);
  fireEvent.blur(screen.getByLabelText(label));
}
const nameField = () => screen.getByLabelText('Name of this design') as HTMLInputElement;
const goals = () => within(screen.getByRole('list', { name: 'Three goals' })).getAllByRole('listitem').map((item) => item.textContent);

function buildDepartment(change: () => void = () => {}) {
  if (!screen.queryByRole('button', { name: 'Build the department' })) press('New department');
  change();
  press('Build the department');
  pass(600);
}

function importText(text: string, name = 'design.json') {
  const input = document.querySelector<HTMLInputElement>('[data-import]') as HTMLInputElement;
  const file = new File([text], name, { type: 'application/json' });
  file.text = () => Promise.resolve(text);
  return act(async () => {
    fireEvent.change(input, { target: { files: [file] } });
    await Promise.resolve();
  });
}

describe('building freely', () => {
  it('starts with an empty table, three goals and the templates', () => {
    openRoom();
    expect(goals()).toHaveLength(3);
    expect(goals()[1]).toMatch(/At least ten machines of your own \(now: 0\)/);
    expect(nameField().value).toBe('My network 1');
    expect(button(/^Small office/)).toBeDefined();
    // Nothing has been made yet, so there is nothing to keep.
    expect(localStorage.getItem('techverse.network-studio.designs')).toBeNull();
  });

  it('builds a department from the form and shows it', () => {
    openRoom();
    press('New department');
    expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('Accounting');
    expect((screen.getByLabelText('VLAN number') as HTMLInputElement).value).toBe('10');
    buildDepartment();
    expect(screen.getByText('Built: Accounting')).toBeDefined();
    // The next suggestion does not repeat the last one.
    expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('Sales');
    expect((screen.getByLabelText('VLAN number') as HTMLInputElement).value).toBe('20');
    expect(goals()[1]).toMatch(/now: 9/);
    press(TEXT.inspect.en);
    expect(screen.getByRole('heading', { name: 'Accounting' })).toBeDefined();
    expect((screen.getByLabelText('Its VLAN') as HTMLSelectElement).value).toBe('10');
  });

  it('says what is wrong with a form, and builds nothing', () => {
    openRoom();
    press('New department');
    type('Desktop computers', 'many');
    press('Build the department');
    expect(screen.getByRole('alert').textContent).toMatch(/whole number from 0 to 500/);
    expect(screen.getByLabelText('Desktop computers').getAttribute('aria-invalid')).toBe('true');
    for (const label of ['Desktop computers', 'Laptops', 'Printers']) type(label, '0');
    press('Build the department');
    expect(screen.getByRole('alert').textContent).toMatch(/at least one machine/);
    type('Desktop computers', '3');
    type('VLAN number', '5000');
    press('Build the department');
    expect(screen.getByRole('alert').textContent).toMatch(/1 to 4094/);
    pass(600);
    expect(goals()[1]).toMatch(/now: 0/);
  });

  it('shows why a branch was refused, and builds it when it can', () => {
    openRoom();
    press('New branch');
    expect(screen.getByText(/A branch needs a head office/)).toBeDefined();
    buildDepartment();
    const branch = within(button('Build the branch').closest('form') as HTMLElement);
    const servers = branch.getByLabelText(/^Its people also work/);
    fireEvent.click(servers);
    press('Build the branch');
    expect(branch.getByRole('alert').textContent).toMatch(/server/);
    fireEvent.click(servers);
    press('Build the branch');
    expect(branch.getByText('Built: Đà Nẵng branch')).toBeDefined();
  });

  it('finishes once, when two departments, ten machines and happy people come together', () => {
    const { onComplete } = openRoom();
    buildDepartment();
    pass(3000);
    expect(onComplete).not.toHaveBeenCalled();
    buildDepartment();
    pass(60_000);
    expect(goals().every((text) => text?.includes('(done)'))).toBe(true);
    expect(screen.getByText(/Go on building as long as you like/)).toBeDefined();
    expect(onComplete).toHaveBeenCalledTimes(1);
    buildDepartment();
    pass(30_000);
    expect(onComplete).toHaveBeenCalledTimes(1);
  });

  it('keeps a design by itself, under the name it was given', () => {
    const { unmount } = openRoom();
    buildDepartment();
    fillIn('Name of this design', 'Paper Boat');
    pass(1000);
    unmount();
    openRoom();
    expect(nameField().value).toBe('Paper Boat');
    expect(goals()[1]).toMatch(/now: 9/);
  });

  it('saves the last change even when the learner leaves at once', () => {
    const { unmount } = openRoom();
    press('New department');
    press('Build the department');
    unmount();
    openRoom();
    expect(goals()[1]).toMatch(/now: 9/);
  });

  it('says so when the browser refuses to store anything, and does not throw the design away unasked', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    openRoom();
    buildDepartment();
    pass(1000);
    expect(screen.getByText(/refuses to store the design/)).toBeDefined();
    press('New design');
    expect(screen.getByRole('alertdialog').textContent).toMatch(/could not be saved/);
    press('Keep it');
    expect(goals()[1]).toMatch(/now: 9/);
    press('New design');
    press('Yes, lose it');
    pass(600);
    expect(goals()[1]).toMatch(/now: 0/);
  });

  it('opens a template as a design of its own, and the way back', () => {
    openRoom();
    buildDepartment();
    fillIn('Name of this design', 'Mine');
    pass(1000);
    press(/^Small office/);
    pass(1000);
    expect(nameField().value).toBe('Small office');
    // What came with the template is not the work of the learner.
    expect(goals()[1]).toMatch(/now: 0/);
    press(/^My designs/);
    press('Open: Mine');
    pass(600);
    expect(nameField().value).toBe('Mine');
    expect(goals()[1]).toMatch(/now: 9/);
  });

  it.each(TEMPLATES.filter(({ id }) => id !== 'empty').map(({ id, name }) => [id, name.en]))('is not finished by opening a template: %s', (_id, name) => {
    const { onComplete, unmount } = openRoom();
    press(new RegExp(`^${name}`));
    pass(5000);
    expect(goals()[0]).toMatch(/now: 0/);
    expect(goals()[1]).toMatch(/now: 0/);
    // Coming back later changes nothing about where the learner started.
    unmount();
    openRoom({ onComplete });
    pass(5000);
    expect(nameField().value).toBe(name);
    expect(goals()[1]).toMatch(/now: 0/);
    expect(onComplete).not.toHaveBeenCalled();
  });

  it('is finished by two departments that the learner adds to a template', { timeout: 30_000 }, () => {
    const { onComplete, unmount } = openRoom();
    press(/^Company with four departments/);
    pass(1000);
    buildDepartment();
    pass(60_000);
    expect(goals()[0]).toMatch(/now: 1/);
    expect(onComplete).not.toHaveBeenCalled();
    unmount();
    openRoom({ onComplete });
    expect(goals()[0]).toMatch(/now: 1/);
    buildDepartment();
    pass(60_000);
    expect(onComplete).toHaveBeenCalledTimes(1);
  });

  it('counts everything in a design from before there was a starting point', () => {
    localStorage.setItem('techverse.network-studio.designs', JSON.stringify([{ id: 'x1', name: 'Old one' }]));
    localStorage.setItem('techverse.network-studio.design.x1', JSON.stringify(department()));
    openRoom();
    expect(nameField().value).toBe('Old one');
    expect(goals()[1]).toMatch(/now: 9/);
  });

  it('deletes a design only after asking', () => {
    openRoom();
    press(/^Home or café/);
    pass(1000);
    press(/^My designs/);
    press('Delete: Home or café');
    expect(screen.getByRole('alertdialog').textContent).toMatch(/for good/);
    press('Keep it');
    expect(nameField().value).toBe('Home or café');
    press('Delete: Home or café');
    press('Yes, delete it');
    pass(1000);
    expect(nameField().value).toBe('My network 1');
    expect(JSON.parse(localStorage.getItem('techverse.network-studio.designs') ?? '[]')).toEqual([]);
    expect(Object.keys(localStorage).filter((key) => key.includes('.design.'))).toEqual([]);
  });

  it('refuses a file that is no design, and says so', async () => {
    openRoom();
    buildDepartment();
    await importText('{"version": 1, "devices": "none"}', 'holiday.json');
    expect(screen.getByRole('alert').textContent).toMatch(/“holiday.json” is not a design from this studio/);
    await importText('not even JSON', 'photo.json');
    expect(screen.getByRole('alert').textContent).toMatch(/photo.json/);
    expect(goals()[1]).toMatch(/now: 9/);
  });

  it('opens a file that was exported before', async () => {
    openRoom();
    await importText(writePlan({ ...department(), name: 'From a friend' }));
    pass(600);
    expect(nameField().value).toBe('From a friend');
    expect(goals()[1]).toMatch(/now: 0/);
    expect(document.querySelectorAll('[data-device]').length).toBeGreaterThan(9);
  });

  it('begins again when what was saved cannot be read', () => {
    localStorage.setItem('techverse.network-studio.designs', JSON.stringify([{ id: 'x1', name: 'Old one' }, 'rubbish']));
    localStorage.setItem('techverse.network-studio.design.x1', '{"version": 7}');
    openRoom();
    expect(screen.getByRole('alert').textContent).toMatch(/“Old one” could not be read/);
    expect(nameField().value).toBe('My network 1');
  });

  it('speaks Vietnamese', () => {
    openRoom({ locale: 'vi' });
    press('Phòng ban mới');
    press('Dựng phòng ban');
    pass(600);
    expect(screen.getByText('Đã dựng: Kế toán')).toBeDefined();
    expect(button('Chi nhánh mới')).toBeDefined();
  });
});

describe('jobs', () => {
  it('shows the steps, one at a time, and goes on after a reload', () => {
    openJob(firstDepartment);
    const steps = firstDepartment.objectives.map(({ text }) => text.en);
    for (const text of steps) expect(screen.getByText(text)).toBeDefined();
    // Only the first step offers help.
    expect(screen.getAllByRole('button', { name: 'Give me a hint' })).toHaveLength(1);
    press('Give me a hint');
    press('Do this step for me');
    pass(20_000);
    expect(screen.getAllByText('(done)', { exact: false }).length).toBeGreaterThan(0);
    cleanup();
    openJob(firstDepartment);
    expect(screen.getAllByText('(done)', { exact: false }).length).toBeGreaterThan(0);
  });

  it('starts over after a question', () => {
    openJob(firstDepartment);
    press('Give me a hint');
    press('Do this step for me');
    pass(20_000);
    press('Start over');
    press('Yes, start over');
    pass(600);
    expect(screen.queryAllByText('(done)', { exact: false })).toHaveLength(0);
  });

  it('gives a score for a challenge', () => {
    const onComplete = openJob(theMerger);
    for (let round = 0; round < theMerger.objectives.length; round += 1) {
      const [hint] = screen.queryAllByRole('button', { name: 'Give me a hint' });
      if (hint) fireEvent.click(hint);
      for (const show of screen.queryAllByRole('button', { name: 'Do this step for me' })) fireEvent.click(show);
      pass(60_000);
    }
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(onComplete.mock.calls[0][0]).toMatchObject({ hintsUsed: expect.any(Number), score: expect.any(Number) });
    expect(onComplete.mock.calls[0][0].score).toBeLessThan(100);
  });
});

// --- The inspector, beside a network that stands still --------------------------------------------------

function department(): Plan {
  const built = addDepartment(EMPTY, { ...usualDepartment, name: 'Sales', vlan: 10 });
  if ('refusal' in built) throw new Error(built.refusal.en);
  return built.plan;
}

let studio: Studio;
let selected: Selection;
let said: LocalizedText | null;
let holding: string | null;

function Harness({ start }: { start: Selection }) {
  const [version, repaint] = useReducer((count: number) => count + 1, 0);
  const [selection, setSelection] = useState(start);
  const [held, setHeld] = useState<string | null>(null);
  const [, setNotice] = useState<LocalizedText | null>(null);
  return (
    <>
      <Inspector
        studio={studio}
        version={version}
        selection={selection}
        held={held}
        edit={(change) => {
          studio.apply(change(studio.plan));
          repaint();
        }}
        act={(change) => {
          change();
          repaint();
        }}
        onSelect={(next) => {
          selected = next;
          setSelection(next);
        }}
        onHold={(next) => {
          holding = next;
          setHeld(next);
        }}
        onNotice={(text) => {
          said = text;
          setNotice(text);
        }}
      />
      <button type="button" onClick={repaint}>
        repaint
      </button>
    </>
  );
}

function inspect(plan: Plan, selection: Selection): void {
  studio = running(plan);
  selected = selection;
  said = null;
  holding = null;
  render(inLocale('en', <Harness start={selection} />));
}
const device = (id: string) => find(studio.plan, id) as NonNullable<ReturnType<typeof find>>;
const first = (plan: Plan, model: string) => plan.devices.find((entry) => entry.model === model)?.id as string;
const box = (id: string) => device(id).box as NonNullable<ReturnType<typeof device>['box']>;

describe('one machine', () => {
  it('keeps what is being typed while the picture is drawn again, and takes it with Enter', () => {
    const plan = department();
    const pc = first(plan, 'pc');
    inspect(plan, pick(pc));
    type('Name', 'Front des');
    press('repaint');
    expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('Front des');
    expect(device(pc).name).not.toBe('Front des');
    type('Name', 'Front desk');
    fireEvent.keyDown(screen.getByLabelText('Name'), { key: 'Enter' });
    expect(device(pc).name).toBe('Front desk');
    fillIn('Name', '   ');
    expect(screen.getByRole('alert').textContent).toMatch(/needs a name/);
    expect(device(pc).name).toBe('Front desk');
    fireEvent.keyDown(screen.getByLabelText('Name'), { key: 'Escape' });
    expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('Front desk');
  });

  it('does not lose a name when a click elsewhere takes the field away', () => {
    const plan = department();
    const [pc] = membersOf(plan, plan.areas[0].id).filter(({ model }) => model === 'pc');
    inspect(plan, pick(pc.id));
    type('Name', 'Lan');
    press('Delete');
    expect(selected).toEqual(NOTHING);
    cleanup();
    inspect(plan, pick(pc.id));
    type('Name', 'Lan');
    cleanup();
    expect(device(pc.id).name).toBe('Lan');
  });

  it('ticks what a machine works with', () => {
    const plan = department();
    const [pc, printer] = [first(plan, 'pc'), first(plan, 'printer')];
    inspect(plan, pick(pc));
    const before = device(pc).host?.uses ?? [];
    const tick = screen.getByRole('checkbox', { name: 'Printer 1' }) as HTMLInputElement;
    fireEvent.click(tick);
    expect(device(pc).host?.uses.includes(printer)).toBe(!before.includes(printer));
    fireEvent.click(screen.getByRole('checkbox', { name: 'The internet' }));
    expect(device(pc).host?.uses).not.toContain('internet');
  });

  it('pings a machine that was chosen by its name', () => {
    const plan = department();
    const [pc, printer] = [first(plan, 'pc'), first(plan, 'printer')];
    inspect(plan, pick(pc));
    choose('Fill in the address of', printer);
    expect((screen.getByLabelText('Address to ping') as HTMLInputElement).value).toBe(studio.addressOf(printer));
    press('Ping');
    studio.advance(8000);
    press('repaint');
    expect(studio.pings.at(-1)).toMatchObject({ from: pc, to: studio.addressOf(printer), state: 'ok' });
    expect(screen.getByText('answered')).toBeDefined();
  });

  it('copies a machine and plugs the copy into the same switch, for the same VLAN', () => {
    const plan = department();
    const pc = first(plan, 'pc');
    inspect(plan, pick(pc));
    press('Duplicate');
    expect(studio.plan.devices).toHaveLength(plan.devices.length + 1);
    const [copy] = selected.kind === 'devices' ? selected.ids : [];
    const [cable] = cablesOf(studio.plan, copy);
    expect(cable).toBeDefined();
    const far = farPort(cable, copy);
    expect(modeSetting(device(far.split(':')[0]), portName(far))).toBe(10);
  });

  it('switches off, says who depends on it, and is deleted', () => {
    const plan = department();
    const router = plan.devices.find((entry) => entry.box?.interfaces.some(({ outside }) => outside))?.id as string;
    inspect(plan, pick(router));
    expect(screen.getByText('What depends on this')).toBeDefined();
    press('Switch off');
    expect(device(router).on).toBe(false);
    press('Delete');
    expect(find(studio.plan, router)).toBeUndefined();
    expect(selected).toEqual(NOTHING);
  });
});

describe('several devices', () => {
  function loose(count: number): { plan: Plan; ids: string[]; hub: string } {
    const hub = addDevices(EMPTY, { model: 'switch-8', at: [{ x: 0, y: 0 }] });
    const pcs = addDevices(hub.plan, { model: 'pc', at: rows(count, { x: 0, y: 200 }) });
    return { plan: pcs.plan, ids: pcs.ids, hub: hub.ids[0] };
  }

  it('connects all of them to one switch, and says how far it got', () => {
    const { plan, ids: pcs, hub } = loose(10);
    inspect(plan, { kind: 'devices', ids: new Set(pcs) });
    expect(screen.getByRole('option', { name: 'Switch 1 (free: 8)' })).toBeDefined();
    choose('Connect all to', hub);
    press('Connect');
    expect(cablesOf(studio.plan, hub)).toHaveLength(8);
    expect(said?.en).toMatch(/^Connected: 8 of 10\. /);
    expect((screen.getByRole('option', { name: 'Switch 1 (free: 0)' }) as HTMLOptionElement).disabled).toBe(true);
  });

  it('connects them to a switch that is one of the chosen', () => {
    const { plan, ids: pcs, hub } = loose(5);
    inspect(plan, { kind: 'devices', ids: new Set([hub, ...pcs]) });
    choose('Connect all to', hub);
    press('Connect');
    expect(cablesOf(studio.plan, hub)).toHaveLength(5);
    expect(said).toBeNull();
  });

  it('puts them into a VLAN and into a new department', () => {
    const { plan, ids: pcs, hub } = loose(3);
    const wired = pcs.reduce((sofar, id) => {
      const made = connectDevices(sofar, id, hub);
      return 'plan' in made ? made.plan : sofar;
    }, plan);
    inspect(wired, { kind: 'devices', ids: new Set(pcs) });
    choose('Put them into a VLAN', 'other…');
    fillIn('VLAN number', '9999');
    expect(screen.getByRole('alert').textContent).toMatch(/1 to 4094/);
    fillIn('VLAN number', '30');
    expect(Object.values(box(hub).ports)).toEqual([30, 30, 30]);
    // Nobody looks after VLAN 30, and that is said.
    expect(screen.getByText(/No router has an address in VLAN 30/)).toBeDefined();
    choose('Move them into a department', 'new');
    expect(studio.plan.areas).toHaveLength(1);
    expect(membersOf(studio.plan, studio.plan.areas[0].id)).toHaveLength(3);
    expect(selected).toEqual({ kind: 'area', id: studio.plan.areas[0].id });
  });

  it('moves devices to where the department is', () => {
    const { plan, ids: pcs } = loose(2);
    const made = addArea(plan, { name: 'Far away', color: '#4fd1ff', vlan: null, x: 5000, y: 5000 });
    inspect(made.plan, { kind: 'devices', ids: new Set(pcs) });
    choose('Move them into a department', made.id);
    for (const id of pcs) {
      expect(device(id).area).toBe(made.id);
      expect(device(id).x).toBeGreaterThan(4900);
    }
  });
});

describe('a department', () => {
  it('gets another VLAN, a colour and a copy', () => {
    const plan = department();
    const [{ id }] = plan.areas;
    inspect(plan, { kind: 'area', id });
    expect(screen.getByText(/machines have what they need/)).toBeDefined();
    choose('Its VLAN', 'other…');
    fillIn('VLAN number', '40');
    expect(studio.plan.areas[0].vlan).toBe(40);
    press(/Give it an address there/);
    expect(studio.plan.devices.some((entry) => entry.box?.interfaces.some(({ key }) => key === 'vlan:40'))).toBe(true);
    fireEvent.click(screen.getByRole('radio', { name: 'Colour 3' }));
    expect(studio.plan.areas[0].color).not.toBe(plan.areas[0].color);
    press('Duplicate the whole department');
    expect(studio.plan.areas).toHaveLength(2);
    press(/^Delete it with its devices/);
    expect(studio.plan.areas).toHaveLength(1);
    expect(studio.plan.devices).toHaveLength(plan.devices.length);
  });
});

describe('a box', () => {
  const office = () => {
    const plan = department();
    const router = plan.devices.find((entry) => entry.box?.interfaces.some(({ outside }) => outside))?.id as string;
    return { plan, router };
  };

  it('changes a network with its DHCP range, and explains what cannot work', () => {
    const { plan, router } = office();
    inspect(plan, pick(router));
    press(/^Networks and addresses/);
    press('Change: VLAN 10 (Sales)');
    type('IP address', '10.99.5.0');
    press('Apply');
    expect(screen.getByRole('alert').textContent).toMatch(/name of the whole network/);
    type('IP address', '10.99.5.1');
    type('Last address', '10.1.1.9');
    press('Apply');
    expect(screen.getByRole('alert').textContent).toMatch(/10\.1\.1\.9 is not in the network 10\.99\.5\.0\/24/);
    type('Last address', '10.99.5.60');
    press('Apply');
    const entry = box(router).interfaces.find(({ key }) => key === 'vlan:10');
    // The first address of the range has moved along by itself.
    expect(entry).toMatchObject({ address: { ip: '10.99.5.1', prefix: 24 }, dhcp: { first: '10.99.5.20', last: '10.99.5.60' } });
  });

  it('gives a router an address in another VLAN', () => {
    const { plan, router } = office();
    inspect(plan, pick(router));
    press(/^Networks and addresses/);
    choose('Give it an address in', 'other…');
    fillIn('VLAN number', '77');
    press('Add');
    expect(box(router).interfaces.some(({ key }) => key === 'vlan:77')).toBe(true);
    press('Remove: VLAN 77');
    expect(box(router).interfaces.some(({ key }) => key === 'vlan:77')).toBe(false);
  });

  it('adds, orders and removes firewall rules', () => {
    const { plan, router } = office();
    inspect(plan, pick(router));
    const known = box(router).rules.length;
    press(/^Firewall rules/);
    press('New rule at the top');
    choose('Rule 1: to', 'internet');
    choose('Rule 1: what', 'ping');
    choose('Rule 1: from', 'other…');
    fillIn(/^Network, like/, 'my house');
    expect(screen.getByRole('alert').textContent).toMatch(/not a network/);
    fillIn(/^Network, like/, '10.0.0.7/8');
    expect(box(router).rules[0]).toEqual({ from: '10.0.0.0/8', to: 'internet', app: 'ping', allow: false });
    press('New rule at the top');
    press('Move rule 2 up');
    expect(box(router).rules[0].app).toBe('ping');
    press('Remove rule 1');
    expect(box(router).rules).toHaveLength(known + 1);
    expect(box(router).rules[0].app).toBe('any');
  });

  it('writes a route only to a router it can reach', () => {
    const { plan, router } = office();
    inspect(plan, pick(router));
    press(/^Routes/);
    expect(screen.getByText('Route table')).toBeDefined();
    type('To the network', '172.20.0.0/16');
    type('Next router', '172.30.0.1');
    press('Add');
    expect(screen.getByRole('alert').textContent).toMatch(/in none of its own networks/);
    const own = box(router).interfaces.find(({ key }) => key === 'vlan:10')?.address as { ip: string };
    type('Next router', own.ip);
    press('Add');
    expect(screen.getByRole('alert').textContent).toMatch(/its own address/);
    const near = own.ip.replace(/\.\d+$/, '.9');
    type('Next router', near);
    press('Add');
    expect(box(router).routes).toEqual([{ to: '172.20.0.0/16', via: near }]);
    press('Remove: 172.20.0.0/16');
    expect(box(router).routes).toEqual([]);
  });

  it('shows both ends of a tunnel, takes it down and sets it up again', () => {
    const { plan, router } = office();
    const built = addBranch(plan, { name: 'Huế', pcs: 2, laptops: 0, phones: 0, link: 'vpn', head: router, usesServers: false });
    if ('refusal' in built) throw new Error(built.refusal.en);
    inspect(built.plan, pick(router));
    press(/^Tunnels/);
    expect(screen.getByText(/\. It works\.$/)).toBeDefined();
    const [{ peer }] = box(router).tunnels;
    press('Take the tunnel down');
    expect([box(router).tunnels, box(peer).tunnels]).toEqual([[], []]);
    press('Only this end');
    expect(box(router).tunnels).toHaveLength(1);
    expect(screen.getByText(/knows nothing about it/)).toBeDefined();
    press('Set up the other end too');
    expect(box(peer).tunnels.map((tunnel) => tunnel.peer)).toEqual([router]);
  });

  it('sets a port, holds a cable and plugs it in', () => {
    const { plan } = office();
    const hub = plan.devices.find((entry) => entry.model.startsWith('switch'))?.id as string;
    const lonely = addDevices(plan, { model: 'pc', at: [{ x: 900, y: 900 }] });
    inspect(lonely.plan, pick(hub));
    press(/^Ports/);
    press(/^Port 20: no light/);
    choose('What this port is for', '10');
    expect(box(hub).ports['20']).toBe(10);
    press('Plug a cable in here');
    expect(holding).toBe(`${hub}:20`);
    cleanup();
    inspect(studio.plan, pick(lonely.ids[0]));
    press('Plug a cable in here');
    expect(holding).toBe(`${lonely.ids[0]}:eth0`);
  });

  it('only shows what a model can do', () => {
    const { plan } = office();
    const hub = plan.devices.find((entry) => entry.model.startsWith('switch'))?.id as string;
    inspect(plan, pick(hub));
    expect(screen.queryByRole('button', { name: /^Firewall rules/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Tunnels/ })).toBeNull();
    expect(button(/^Spanning Tree/)).toBeDefined();
    press(/^MAC table/);
    expect(screen.getByText(/Who was heard on which port/)).toBeDefined();
  });

  it('opens every section of every kind of device, in both languages, without a hitch', () => {
    const built = addBranch(department(), { name: 'Huế', pcs: 2, laptops: 1, phones: 1, link: 'line', head: office().router, usesServers: false });
    if ('refusal' in built) throw new Error(built.refusal.en);
    studio = running(built.plan);
    const models = new Set(built.plan.devices.map(({ model }) => model));
    for (const locale of ['en', 'vi'] as const) {
      for (const model of models) {
        render(inLocale(locale, <Harness start={pick(first(built.plan, model))} />));
        for (const closed of screen.queryAllByRole('button', { expanded: false })) fireEvent.click(closed);
        expect(document.body.textContent).not.toMatch(/undefined|\{\w+\}|NaN/);
        cleanup();
      }
    }
  });
});
