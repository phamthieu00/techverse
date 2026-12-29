import { act, cleanup, createEvent, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { L, LocaleProvider, type Locale } from '@techverse/i18n';
import { running, Studio } from '../engine/studio';
import type { ModelId } from '../model/catalog';
import { addArea, addDevices, connectDevices, dropDevices, patchArea, type Point } from '../model/edits';
import { cablesOf, EMPTY, find, type Plan } from '../model/plan';
import { Workbench, type WorkbenchProps } from './Workbench';

// --- A clock for jsdom: the network only moves when a test lets it. -------------------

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

const BOARD = { left: 0, top: 0, width: 900, height: 560 };

beforeEach(() => {
  frames = new Map();
  clock = 0;
  vi.stubGlobal('requestAnimationFrame', (run: FrameRequestCallback) => {
    frames.set((ids += 1), run);
    return ids;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(BOARD as DOMRect);
  // jsdom has nothing to draw with, and says so loudly.
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function open(studio: Studio, { locale = 'en' as Locale, still = false, ...props }: Partial<WorkbenchProps> & { locale?: Locale; still?: boolean } = {}): Studio {
  render(
    <LocaleProvider locale={locale} onLocaleChange={() => {}}>
      <Workbench studio={studio} reducedMotion={still} onLook={() => {}} work={{ label: L('Tasks', 'Nhiệm vụ'), panel: <p>The job</p>, now: null }} {...props} />
    </LocaleProvider>,
  );
  pass(300);
  return studio;
}

/** Some devices in a row, each 200 from the next one: d1, d2, … */
const row = (...models: ModelId[]): Plan => models.reduce<Plan>((plan, model, index) => addDevices(plan, { model, at: [{ x: index * 200, y: 0 }] }).plan, EMPTY);

const board = () => screen.getByRole('group', { name: /^The drawing board/ });
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const device = (id: string) => board().querySelector(`[data-device="${id}"]`) as Element;
const chosen = () => [...board().querySelectorAll('[data-device][aria-pressed="true"]')].map((node) => node.getAttribute('data-device'));
const names = (studio: Studio) => studio.plan.devices.map(({ id }) => id);

/** Where a point of the drawing is on the screen right now. */
function at({ x, y }: Point) {
  const [dx, dy, k] = (board().querySelector('[data-view]')?.getAttribute('transform')?.match(/-?[\d.]+(e-?\d+)?/g) ?? []).map(Number);
  return { clientX: x * k + dx, clientY: y * k + dy, button: 0, pointerId: 1 };
}
function drag(on: Element, from: Point, to: Point, keys = {}) {
  fireEvent.pointerDown(on, { ...at(from), ...keys });
  fireEvent.pointerMove(board(), { ...at({ x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 }), ...keys });
  fireEvent.pointerMove(board(), { ...at(to), ...keys });
  fireEvent.pointerUp(board(), { ...at(to), ...keys });
  fireEvent.click(board(), at(to));
}
function click(on: Element, keys = {}) {
  fireEvent.pointerDown(on, { button: 0, pointerId: 1 });
  fireEvent.pointerUp(on, { button: 0, pointerId: 1 });
  fireEvent.click(on, keys);
}
const place = (studio: Studio, id: string): Point => {
  const { x, y } = find(studio.plan, id) as Point;
  return { x, y };
};
const handleOf = (id: string) => device(id).querySelector('[data-handle]') as Element;
const wire = (studio: Studio, from: string, to: string) => drag(handleOf(from), place(studio, from), place(studio, to));

describe('the list of devices', () => {
  it('adds as many as were asked for, and selects them', () => {
    const studio = open(new Studio(EMPTY));
    expect(screen.getByText(/^Nothing here yet/)).toBeDefined();
    fireEvent.click(button('Add 1: Router'));
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Quantity' }), { target: { value: '12' } });
    fireEvent.click(button('Add 12: Desktop computer'));
    expect(studio.plan.devices).toHaveLength(13);
    expect(chosen()).toHaveLength(12);
    expect(screen.getByText('Added 12: Desktop computer')).toBeDefined();
    expect(screen.queryByText(/^Nothing here yet/)).toBeNull();
    const spots = studio.plan.devices.map(({ x, y }) => `${x}/${y}`);
    expect(new Set(spots).size).toBe(13);
  });

  it('never adds more than fifty in one go, but as often as somebody likes', () => {
    const studio = open(new Studio(EMPTY));
    const quantity = screen.getByRole('spinbutton', { name: 'Quantity' }) as HTMLInputElement;
    fireEvent.change(quantity, { target: { value: '900' } });
    fireEvent.blur(quantity);
    expect(quantity.value).toBe('50');
    expect((button('One more') as HTMLButtonElement).disabled).toBe(true);
    for (let index = 0; index < 4; index += 1) fireEvent.click(button('Add 50: Laptop'));
    expect(studio.plan.devices).toHaveLength(200);
    fireEvent.change(quantity, { target: { value: '' } });
    fireEvent.click(button('Add 1: Printer'));
    expect(studio.plan.devices).toHaveLength(201);
  });

  it('puts a device down where it was dropped, and nowhere when it was dropped beside the board', () => {
    const studio = open(new Studio(row('router')));
    const tile = button('Add 1: Server');
    const carry = (to: Point) => {
      const end = { button: 0, pointerId: 1, clientX: to.x, clientY: to.y };
      fireEvent.pointerDown(tile, { button: 0, pointerId: 1, clientX: 10, clientY: 10 });
      fireEvent.pointerMove(tile, end);
      fireEvent.pointerUp(tile, end);
      fireEvent.click(tile);
    };
    carry({ x: 1200, y: 100 });
    expect(studio.plan.devices).toHaveLength(1);
    carry({ x: 250, y: 400 });
    expect(studio.plan.devices).toHaveLength(2);
    const { clientX, clientY } = at(place(studio, 'd2'));
    expect(Math.abs(clientX - 250)).toBeLessThan(10);
    expect(Math.abs(clientY - 400)).toBeLessThan(10);
  });

  it('is one stop for the Tab key, and the arrow keys go along it', () => {
    open(new Studio(EMPTY));
    const strip = screen.getByRole('toolbar', { name: 'Devices' });
    const stops = () => within(strip).getAllByRole('button').filter((tile) => tile.tabIndex === 0).map((tile) => tile.getAttribute('aria-label'));
    expect(stops()).toEqual(['Add 1: Internet provider']);
    act(() => within(strip).getAllByRole('button')[0].focus());
    fireEvent.keyDown(document.activeElement as Element, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(button('Add 1: Wi-Fi router'));
    expect(stops()).toEqual(['Add 1: Wi-Fi router']);
    fireEvent.keyDown(document.activeElement as Element, { key: 'End' });
    expect(document.activeElement).toBe(button('Add 1: Storage (NAS)'));
    // It stands before the board, where a device can be dragged from it.
    expect(strip.compareDocumentPosition(board()) & globalThis.Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('adds to the area somebody is working on', () => {
    const made = addArea(row('router'), { name: 'Sales', color: '#4fd1ff', vlan: null, x: 600, y: 200 });
    const studio = open(new Studio(made.plan));
    click(button('Area Sales, devices: 0'));
    fireEvent.click(button('Add 1: Desktop computer'));
    fireEvent.click(button('Add 1: Printer'));
    expect(studio.plan.devices.filter(({ area }) => area === made.id)).toHaveLength(2);
  });
});

describe('cables', () => {
  it('connects two devices by dragging from the handle, and the network comes to life', () => {
    const studio = open(new Studio(row('internet', 'router', 'pc')));
    wire(studio, 'd1', 'd2');
    wire(studio, 'd2', 'd3');
    expect(studio.plan.cables.map(({ a, b }) => [a, b])).toEqual([['d1:1', 'd2:wan1'], ['d2:1', 'd3:eth0']]);
    expect(board().querySelectorAll('[data-cable]')).toHaveLength(2);
    pass(30_000);
    expect(device('d3').getAttribute('aria-label')).toMatch(/^PC 1, Desktop computer\. 192\.168\.1\.\d+, has what it needs$/);
    expect(device('d3').getAttribute('data-sign')).toBe('good');
    expect(screen.getByText('All 1 machines work')).toBeDefined();
  });

  it('says why something does not fit', () => {
    const studio = open(new Studio(row('switch-8', 'mobile')));
    wire(studio, 'd1', 'd2');
    expect(screen.getByText(/has no socket\. It only knows Wi-Fi/)).toBeDefined();
    expect(studio.plan.cables).toEqual([]);
    click(device('d1'));
    expect(screen.queryByText(/has no socket/)).toBeNull();
  });

  it('works by tapping in cable mode, and keeps the cable in the hand after a refusal', () => {
    const studio = open(new Studio(row('switch-8', 'mobile', 'pc')));
    fireEvent.click(button('Cable'));
    click(device('d1'));
    expect(screen.getByText(/^One end of the cable is in: Switch 1/)).toBeDefined();
    click(device('d2'));
    expect(screen.getByText(/has no socket/)).toBeDefined();
    click(device('d3'));
    expect(studio.plan.cables).toHaveLength(1);
    click(device('d1'));
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(screen.queryByText(/^One end of the cable/)).toBeNull();
    expect(button('Move').getAttribute('aria-pressed')).toBe('true');
  });

  it('plugs a whole row into a switch in one go', () => {
    const studio = open(new Studio(row('switch-8', 'pc', 'pc', 'pc')));
    for (const id of ['d2', 'd3', 'd4']) click(device(id), { shiftKey: true });
    wire(studio, 'd3', 'd1');
    expect(cablesOf(studio.plan, 'd1')).toHaveLength(3);
    fireEvent.click(button('Undo'));
    expect(studio.plan.cables).toEqual([]);
  });

  it('lays parallel cables side by side, and marks the one that Spanning Tree has closed', () => {
    let plan = row('switch-8', 'switch-8');
    for (let index = 0; index < 2; index += 1) plan = (connectDevices(plan, 'd1', 'd2') as { plan: Plan }).plan;
    open(running(plan));
    const lines = [...board().querySelectorAll('[data-cable]')];
    expect(new Set(lines.map((line) => line.querySelector('path')?.getAttribute('d'))).size).toBe(2);
    expect(lines.map((line) => line.getAttribute('data-look')).sort()).toEqual(['blocked', 'trunk']);
  });

  it('is chosen by a click and pulled out with Delete', () => {
    const studio = open(new Studio((connectDevices(row('switch-8', 'pc'), 'd1', 'd2') as { plan: Plan }).plan));
    click(board().querySelector('[data-cable]') as Element);
    fireEvent.click(button('Delete'));
    expect(studio.plan.cables).toEqual([]);
    expect(studio.plan.devices).toHaveLength(2);
  });
});

describe('choosing, moving, deleting', () => {
  it('opens the panel when something is chosen, and deletes with a key', () => {
    const studio = open(new Studio(row('router', 'pc')));
    expect(screen.getByText('The job')).toBeDefined();
    click(device('d2'));
    expect(screen.queryByText('The job')).toBeNull();
    expect(chosen()).toEqual(['d2']);
    fireEvent.keyDown(device('d2'), { key: 'Delete' });
    expect(names(studio)).toEqual(['d1']);
    // The keyboard is not lost with the device it was on.
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'z', ctrlKey: true });
    expect(names(studio)).toEqual(['d1', 'd2']);
  });

  it('leaves the design alone while somebody is typing', () => {
    const studio = open(new Studio(row('router')));
    click(device('d1'));
    fireEvent.keyDown(screen.getByRole('spinbutton', { name: 'Quantity' }), { key: 'Backspace' });
    fireEvent.keyDown(button('Pause'), { key: 'Delete' });
    expect(names(studio)).toEqual(['d1']);
  });

  it('moves one device or all chosen ones, and into the area they land in', () => {
    const made = addArea(row('router', 'pc', 'pc'), { name: 'Sales', color: '#4fd1ff', vlan: null, x: 400, y: 300 });
    const studio = open(new Studio(made.plan));
    drag(device('d1'), place(studio, 'd1'), { x: 0, y: 112 });
    expect(place(studio, 'd1')).toEqual({ x: 0, y: 112 });
    expect(place(studio, 'd2')).toEqual({ x: 200, y: 0 });
    click(device('d2'));
    click(device('d3'), { shiftKey: true });
    drag(device('d3'), place(studio, 'd3'), { x: 568, y: 392 });
    expect(place(studio, 'd2')).toEqual({ x: 368, y: 392 });
    expect(find(studio.plan, 'd3')?.area).toBe(made.id);
    fireEvent.click(button('Undo'));
    expect(place(studio, 'd2')).toEqual({ x: 200, y: 0 });
    expect(find(studio.plan, 'd3')?.area).toBeNull();
  });

  it('notices a drag that has left the board before the first move', () => {
    const studio = open(new Studio(row('router', 'pc')));
    const before = place(studio, 'd2');
    fireEvent.pointerDown(device('d2'), at(before));
    fireEvent.pointerLeave(board(), at({ x: before.x, y: before.y + 140 }));
    fireEvent.pointerUp(board(), at({ x: before.x, y: before.y + 140 }));
    expect(place(studio, 'd2')).toEqual({ x: before.x, y: before.y + 140 });
  });

  it('keeps the title of an area off its first row, from near and from far', () => {
    const made = addArea(EMPTY, { name: 'Sales', color: '#4fd1ff', vlan: 20, x: 0, y: 0 });
    const plan = dropDevices(made.plan, 'pc', 30, { x: 130, y: 90 }).plan;
    open(new Studio(plan));
    const first = Math.min(...plan.devices.map(({ y }) => y));
    const sizes = new Set<number>();
    for (let step = 0; step < 12; step += 1) {
      const box = board().querySelector('[data-area] > rect') as Element;
      const height = Number(box.getAttribute('height'));
      sizes.add(height);
      // From far away a device is a spot of 24 around its middle, otherwise a drawing that begins 38 above it.
      const spots = board().querySelector('[data-device] > circle') !== null;
      expect(Number(box.getAttribute('y')) + height).toBeLessThanOrEqual(first - (spots ? 24 : 38));
      fireEvent.click(button('Zoom out'));
    }
    expect(sizes.size).toBeGreaterThan(3);
  });

  it('moves an area with everything in it by its title', () => {
    const made = addArea(row('router'), { name: 'Sales', color: '#4fd1ff', vlan: 20, x: 400, y: 300 });
    const studio = open(new Studio(addDevices(made.plan, { model: 'pc', at: [{ x: 500, y: 400 }], area: made.id }).plan));
    const title = button('Area Sales, devices: 1');
    expect(title.textContent).toBe('Sales · VLAN 20');
    drag(title, { x: 450, y: 320 }, { x: 450, y: 432 });
    expect(place(studio, 'd3')).toEqual({ x: 500, y: 512 });
    expect(find(studio.plan, 'd3')?.area).toBe(made.id);
    expect(place(studio, 'd1')).toEqual({ x: 0, y: 0 });
  });

  it('catches several with a rubber band, and pushes the board otherwise', () => {
    const studio = open(new Studio(row('router', 'pc', 'pc')));
    drag(board(), { x: 100, y: -100 }, { x: 460, y: 100 }, { shiftKey: true });
    expect(chosen()).toEqual(['d2', 'd3']);
    const before = at({ x: 0, y: 0 });
    drag(board(), { x: 100, y: -100 }, { x: 160, y: -60 });
    expect(at({ x: 0, y: 0 }).clientX).toBeGreaterThan(before.clientX);
    expect(place(studio, 'd1')).toEqual({ x: 0, y: 0 });
  });

  it('duplicates with the cables in between', () => {
    const studio = open(new Studio((connectDevices(row('switch-8', 'pc'), 'd1', 'd2') as { plan: Plan }).plan));
    fireEvent.keyDown(document.body, { key: 'a', ctrlKey: true });
    fireEvent.keyDown(document.body, { key: 'd', metaKey: true });
    expect(studio.plan.devices).toHaveLength(4);
    expect(studio.plan.cables).toHaveLength(2);
    expect(chosen()).toEqual(['d3', 'd4']);
  });
});

describe('undo and redo', () => {
  it('goes back and forth, and forgets the future after something new', () => {
    const studio = open(new Studio(EMPTY));
    expect((button('Undo') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(button('Add 1: Router'));
    fireEvent.click(button('Add 1: Printer'));
    fireEvent.click(button('Undo'));
    fireEvent.click(button('Undo'));
    expect(studio.plan.devices).toEqual([]);
    fireEvent.keyDown(document.body, { key: 'Z', ctrlKey: true, shiftKey: true });
    expect(studio.plan.devices.map(({ model }) => model)).toEqual(['router']);
    fireEvent.click(button('Add 1: Camera'));
    expect((button('Redo') as HTMLButtonElement).disabled).toBe(true);
    expect(studio.plan.devices.map(({ model }) => model)).toEqual(['router', 'camera']);
  });

  it('also takes back what somebody else has changed, such as the button that does a step for the learner', () => {
    const studio = open(new Studio(row('router')));
    studio.apply(dropDevices(studio.plan, 'pc', 5, { x: 0, y: 200 }).plan);
    pass(600);
    expect(studio.plan.devices).toHaveLength(6);
    fireEvent.click(button('Undo'));
    expect(studio.plan.devices).toHaveLength(1);
    fireEvent.click(button('Redo'));
    expect(studio.plan.devices).toHaveLength(6);
  });

  it('gives the same edit to the forms under the list, and shows what they have built', () => {
    const made = addArea(row('router'), { name: 'Sales', color: '#4fd1ff', vlan: null, x: 0, y: 300 });
    const studio = open(new Studio(made.plan), {
      builders: (edit, show) => (
        <button
          type="button"
          onClick={() => {
            edit((plan) => patchArea(plan, made.id, { vlan: 30 }));
            show(made.id);
          }}
        >
          Build
        </button>
      ),
    });
    fireEvent.click(button('Build'));
    expect(button('Area Sales, devices: 0').getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(button('Undo'));
    expect(studio.plan.areas[0].vlan).toBeNull();
  });
});

describe('without a mouse', () => {
  it('goes from device to device, connects, moves and lets go', () => {
    const studio = open(new Studio(row('switch-8', 'pc', 'pc')));
    // One stop for the Tab key, however many devices there are.
    expect(board().querySelectorAll('[data-device][tabindex="0"]')).toHaveLength(1);
    act(() => (device('d1') as SVGElement).focus());
    fireEvent.keyDown(device('d1'), { key: 'c' });
    fireEvent.keyDown(device('d1'), { key: 'ArrowRight' });
    expect(document.activeElement).toBe(device('d2'));
    fireEvent.keyDown(device('d2'), { key: 'Enter' });
    expect(studio.plan.cables).toHaveLength(1);

    fireEvent.keyDown(device('d2'), { key: 'ArrowRight' });
    expect(chosen()).toEqual(['d3']);
    fireEvent.keyDown(device('d3'), { key: 'ArrowLeft', shiftKey: true });
    expect(chosen()).toEqual(['d2', 'd3']);
    fireEvent.keyDown(device('d2'), { key: 'ArrowDown', altKey: true });
    expect([place(studio, 'd2').y, place(studio, 'd3').y]).toEqual([28, 28]);

    fireEvent.keyDown(device('d2'), { key: 'c' });
    expect(screen.getByText(/^You are holding cables from 2 devices/)).toBeDefined();
    fireEvent.keyDown(device('d2'), { key: 'Escape' });
    expect(screen.queryByText(/^You are holding/)).toBeNull();
  });
});

describe('the clock and the view', () => {
  it('stands still while paused', () => {
    const studio = open(new Studio(row('router')));
    const { now } = studio;
    fireEvent.click(button('Pause'));
    pass(1000);
    expect(studio.now).toBe(now);
    fireEvent.click(button('Go on'));
    fireEvent.click(button('4×'));
    pass(1000);
    expect(studio.now).toBeGreaterThan(now + 3000);
  });

  it('stands still in a hidden tab', () => {
    const studio = open(new Studio(row('router')));
    const { now } = studio;
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    pass(1000);
    expect(studio.now).toBe(now);
    hidden.mockRestore();
    pass(300);
    expect(studio.now).toBeGreaterThan(now);
  });

  it('shows the traffic on the cables to those who want no moving dots', () => {
    const plan = (connectDevices((connectDevices(row('internet', 'router', 'pc'), 'd1', 'd2') as { plan: Plan }).plan, 'd2', 'd3') as { plan: Plan }).plan;
    open(running(plan), { still: true });
    const busy = () => board().querySelectorAll('[data-busy]').length;
    let most = 0;
    for (let index = 0; index < 20; index += 1) {
      pass(300);
      most = Math.max(most, busy());
    }
    expect(most).toBeGreaterThan(0);
    cleanup();
    open(running(plan));
    pass(3000);
    expect(busy()).toBe(0);
  });

  it('draws dots where there is something to draw with', () => {
    const pen = { setTransform: vi.fn(), clearRect: vi.fn(), beginPath: vi.fn(), arc: vi.fn(), fill: vi.fn(), stroke: vi.fn() };
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue(pen as unknown as null);
    open(running((connectDevices((connectDevices(row('internet', 'router', 'pc'), 'd1', 'd2') as { plan: Plan }).plan, 'd2', 'd3') as { plan: Plan }).plan));
    pass(5000);
    expect(pen.arc).toHaveBeenCalled();
  });

  it('zooms with the wheel, and lets the page scroll on when it was on its way', () => {
    open(new Studio(row('router', 'pc')));
    const scale = () => at({ x: 1, y: 0 }).clientX - at({ x: 0, y: 0 }).clientX;
    const before = scale();
    fireEvent.click(button('Zoom out'));
    expect(scale()).toBeLessThan(before);
    fireEvent.click(button('Show everything'));
    expect(scale()).toBeCloseTo(before);
    const turn = createEvent.wheel(board(), { deltaY: -120, clientX: 300, clientY: 200 });
    fireEvent(board(), turn);
    expect(turn.defaultPrevented).toBe(true);
    expect(scale()).toBeGreaterThan(before);
    fireEvent.wheel(document.body, { deltaY: 120 });
    const late = createEvent.wheel(board(), { deltaY: 120 });
    fireEvent(board(), late);
    expect(late.defaultPrevented).toBe(false);
  });

  it('draws only what is in sight', () => {
    const studio = open(new Studio(dropDevices(EMPTY, 'pc', 200, { x: 0, y: 0 }).plan));
    const drawn = () => board().querySelectorAll('[data-device]').length;
    expect(drawn()).toBe(200);
    for (let index = 0; index < 8; index += 1) fireEvent.click(button('Zoom in'));
    expect(drawn()).toBeLessThan(60);
    expect(studio.plan.devices).toHaveLength(200);
  });
});

it('starts over with another network', () => {
  const props: WorkbenchProps = { studio: new Studio(row('router', 'pc')), reducedMotion: false, onLook: () => {}, work: { label: L('Tasks', 'Nhiệm vụ'), panel: null, now: null } };
  const { rerender } = render(<Workbench {...props} />);
  fireEvent.click(button('Add 1: Printer'));
  expect((button('Undo') as HTMLButtonElement).disabled).toBe(false);
  rerender(<Workbench {...props} studio={new Studio(row('server'))} />);
  expect((button('Undo') as HTMLButtonElement).disabled).toBe(true);
  expect(chosen()).toEqual([]);
  expect(within(board()).getByRole('button', { name: /^Server 1/ })).toBeDefined();
});

it('speaks Vietnamese', () => {
  open(new Studio(row('router')), { locale: 'vi' });
  fireEvent.click(screen.getByRole('button', { name: 'Thêm 1: Máy in' }));
  expect(screen.getByRole('button', { name: /^Máy in 1, Máy in\. / })).toBeDefined();
  expect(screen.getByRole('button', { name: 'Hoàn tác' })).toBeDefined();
});
