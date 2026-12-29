import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { UnitMeta } from '@techverse/domain-contracts';
import { L, LocaleProvider } from '@techverse/i18n';
import { mondayTickets, theLoop } from '../jobs/challenges';
import { EXPERIMENTS } from '../jobs/experiments';
import { firstPatch } from '../jobs/labs';
import type { Job } from '../jobs/types';
import type { PortRef } from '../office/hardware';
import { HEIGHT, portAt, WIDTH, type Point } from './geometry';
import { ExperimentRoom, JobRoom } from './RackRoom';

const unit = (id: string): UnitMeta => ({ id: `networking.rack-room.${id}`, kind: 'lab', title: L('Unit', 'Bài'), summary: L('s', 't'), minutes: 10 });

// --- A clock and a screen for jsdom: the office only moves when a test lets it. -------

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
  // One unit of the picture is one pixel.
  vi.spyOn(SVGElement.prototype, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: WIDTH, height: HEIGHT } as DOMRect);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function open(job: Job, { onComplete = vi.fn(), locale = 'en' as 'en' | 'vi', still = false } = {}) {
  render(
    <LocaleProvider locale={locale} onLocaleChange={() => {}}>
      <JobRoom job={job} unit={unit(job.id)} reducedMotion={still} onComplete={onComplete} />
    </LocaleProvider>,
  );
  pass(400);
  return onComplete;
}

const scene = () => screen.getByRole('group', { name: /The rack and the office/ });
const at = ({ x, y }: Point) => ({ clientX: x, clientY: y, button: 0, pointerId: 1 });
function drag(from: PortRef, to: PortRef | Point) {
  const [start, end] = [portAt(from), typeof to === 'string' ? portAt(to) : to];
  fireEvent.pointerDown(scene(), at(start));
  fireEvent.pointerMove(scene(), at({ x: start.x + 12, y: start.y + 12 }));
  fireEvent.pointerMove(scene(), at(end));
  fireEvent.pointerUp(scene(), at(end));
  fireEvent.click(scene(), at(end));
}
const clickPort = (port: PortRef) => {
  fireEvent.pointerDown(scene(), at(portAt(port)));
  fireEvent.pointerUp(scene(), at(portAt(port)));
  fireEvent.click(scene(), at(portAt(port)));
};
const device = (name: RegExp) => screen.getByRole('button', { name });
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const cableBetween = (a: PortRef, b: PortRef) => scene().querySelector(`[data-cable="${[a, b].sort().join('~')}"]`);
const tasks = () => fireEvent.click(button('Tasks'));
const ticked = () => within(screen.getByRole('list', { name: '' })).queryAllByText('(done)', { exact: false }).length;

describe('hands', () => {
  it('plugs a cable in by dragging, and the laptop comes online with an address', () => {
    open(firstPatch);
    expect(device(/^Your laptop\. no IP address/)).toBeDefined();
    drag('laptop:eth0', 'panel:j7');
    expect(cableBetween('laptop:eth0', 'panel:j7')).not.toBeNull();
    drag('panel:7', 'acc1:3');
    pass(16_000);
    expect(device(/^Your laptop\. 192\.168\.10\./)).toBeDefined();
    tasks();
    expect(ticked()).toBe(3);
  });

  it('pulls a cable out by dragging its end away, and somebody complains', () => {
    open(mondayTickets);
    expect(device(/^Lan, accounting\. 192\.168\.10\.\d+, Printing: not working$/)).toBeDefined();
    drag('panel:1', { x: 420, y: 560 });
    expect(cableBetween('panel:1', 'acc1:1')).toBeNull();
    pass(500);
    expect(device(/^Lan, accounting\. no IP address, Accounting: not working/)).toBeDefined();
  });

  it('moves the end of a cable to another hole in one go', () => {
    open(mondayTickets);
    drag('acc1:10', 'acc1:4');
    expect(cableBetween('panel:2', 'acc1:10')).toBeNull();
    expect(cableBetween('panel:2', 'acc1:4')).not.toBeNull();
  });

  it('explains what does not fit, keeps the cable in the hand, and lets go with Escape', () => {
    open(firstPatch);
    clickPort('laptop:eth0');
    fireEvent.click(button('Plug a cable in here'));
    clickPort('core:s3');
    expect(screen.getByText(/It does not fit/)).toBeDefined();
    clickPort('acc1:1');
    expect(screen.getByText(/already a cable in that hole/)).toBeDefined();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByText(/You are holding a cable/)).toBeNull();
    clickPort('acc1:3');
    expect(cableBetween('laptop:eth0', 'acc1:3')).toBeNull();
  });

  it('works without a mouse', () => {
    open(firstPatch);
    fireEvent.keyDown(device(/^Your laptop/), { key: 'Enter' });
    fireEvent.click(button('Plug a cable in here'));
    const rack = device(/^Access switch 1/);
    for (let step = 0; step < 3; step += 1) fireEvent.keyDown(rack, { key: 'ArrowRight' });
    fireEvent.keyDown(rack, { key: 'Enter' });
    expect(cableBetween('laptop:eth0', 'acc1:3')).not.toBeNull();
    fireEvent.keyDown(rack, { key: 'Delete' });
    expect(cableBetween('laptop:eth0', 'acc1:3')).toBeNull();
    fireEvent.keyDown(rack, { key: 'ArrowLeft' });
    expect(screen.getByRole('heading', { name: 'Access switch 1, port 2' })).toBeDefined();
  });

  it('pulls power plugs and throws the breaker', () => {
    open(firstPatch);
    fireEvent.click(button('Pull the power plug: Router and firewall'));
    pass(400);
    expect(device(/^Router and firewall\. off/)).toBeDefined();
    fireEvent.click(button('Put the power plug back: Router and firewall'));
    fireEvent.keyDown(button('Cut the power of the building'), { key: 'Enter' });
    pass(400);
    expect(screen.getByText('Power cut')).toBeDefined();
    expect(device(/^Printer\. off/)).toBeDefined();
    expect(device(/^Reception phone\. 192\.168\.30\./)).toBeDefined();
  });
});

describe('the clock', () => {
  it('stands still while paused, and leaves the dots out for those who want less motion', () => {
    open(theLoop);
    const dots = () => [...scene().querySelectorAll<SVGElement>('.rr-traffic circle')].filter((dot) => dot.style.display !== 'none').map((dot) => dot.getAttribute('transform'));
    expect(dots().length).toBeGreaterThan(50);
    expect(scene().querySelectorAll('.rr-busy').length).toBeGreaterThan(0);
    fireEvent.click(button('Pause'));
    const frozen = dots();
    pass(1000);
    expect(dots()).toEqual(frozen);
    fireEvent.click(button('Go on'));
    pass(300);
    expect(dots()).not.toEqual(frozen);
    cleanup();
    sessionStorage.clear();
    open(theLoop, { still: true });
    expect(dots()).toEqual([]);
    expect(scene().querySelectorAll('.rr-busy')).toHaveLength(0);
  });
});

describe('the device card', () => {
  it('takes an address apart and says where it came from', () => {
    open(firstPatch);
    fireEvent.keyDown(device(/^Lan/), { key: 'Enter' });
    expect(screen.getByText('255.255.255.0 (/24)')).toBeDefined();
    expect(screen.getByText('given out by 192.168.10.1 (DHCP)')).toBeDefined();
    expect(screen.getByText(/192\.168\.10\.x is the network/)).toBeDefined();
  });

  it('changes the VLAN of a port, and an address typed in by hand', () => {
    open(mondayTickets);
    clickPort('core:2');
    fireEvent.change(screen.getByRole('combobox'), { target: { value: '20' } });
    fireEvent.keyDown(device(/^Printer/), { key: 'Enter' });
    const field = screen.getByRole('textbox', { name: 'IP address' });
    expect((field as HTMLInputElement).value).toBe('192.168.1.50');
    fireEvent.change(field, { target: { value: '192.168.10.500' } });
    fireEvent.click(button('Apply'));
    expect(screen.getByRole('alert').textContent).toContain('That is not an IPv4 address');
    fireEvent.change(field, { target: { value: '192.168.10.50' } });
    fireEvent.click(button('Apply'));
    pass(20_000);
    tasks();
    expect(ticked()).toBe(2);
  });

  it('pings, and says why when nothing comes back', () => {
    open(mondayTickets);
    fireEvent.keyDown(device(/^Lan/), { key: 'Enter' });
    const send = (target: string) => {
      fireEvent.change(screen.getByRole('textbox', { name: 'Address to ping' }), { target: { value: target } });
      fireEvent.click(button('Ping'));
      pass(11_000);
    };
    send('192.168.20.10');
    expect(screen.getByText('answered')).toBeDefined();
    send('192.168.10.99');
    expect(screen.getAllByText(/It should be on the same network/).length).toBeGreaterThan(0);
  });

  it('shows what switch, router and battery know', () => {
    open(firstPatch);
    fireEvent.keyDown(device(/^Access switch 1/), { key: 'Enter' });
    expect(screen.getByText('21 / 60 W')).toBeDefined();
    expect(screen.getByRole('table').textContent).toContain('Lan');
    fireEvent.keyDown(device(/^Router/), { key: 'Enter' });
    expect(screen.getByText('Addresses given out (DHCP)')).toBeDefined();
    fireEvent.keyDown(device(/^Battery \(UPS\)/), { key: 'Enter' });
    expect(screen.getByText(/30 times faster/)).toBeDefined();
  });
});

describe('a challenge', () => {
  it('charges for hints, completes once, and is still solved after leaving the page', () => {
    const onComplete = open(theLoop);
    fireEvent.click(screen.getAllByRole('button', { name: 'Give me a hint' })[0]);
    fireEvent.click(button('Do this step for me'));
    fireEvent.keyDown(device(/^Access switch 2/), { key: 'Enter' });
    fireEvent.click(button('Turn on: Spanning Tree'));
    pass(40_000);
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(onComplete.mock.calls[0][0]).toMatchObject({ hintsUsed: 2, attempts: 1 });
    expect(onComplete.mock.calls[0][0].score).toBeLessThan(100);
    tasks();
    expect(screen.getByRole('heading', { name: 'Done' })).toBeDefined();
    cleanup();
    const again = open(theLoop);
    pass(2000);
    expect(screen.getByRole('heading', { name: 'Done' })).toBeDefined();
    expect(again).not.toHaveBeenCalled();
  });

  it('counts what was broken on the way, and starts over only after asking', () => {
    open(mondayTickets);
    drag('router:lan', { x: 420, y: 560 });
    pass(20_000);
    tasks();
    expect(screen.getByText(/^Broken on the way: \d/)).toBeDefined();
    fireEvent.click(button('Start over'));
    expect(cableBetween('router:lan', 'core:7')).toBeNull();
    fireEvent.click(button('Yes, start over'));
    pass(400);
    expect(cableBetween('router:lan', 'core:7')).not.toBeNull();
    expect(screen.queryByText(/^Broken on the way/)).toBeNull();
  });
});

describe('experiments', () => {
  const start = (onComplete = vi.fn()) => {
    render(
      <LocaleProvider locale="en" onLocaleChange={() => {}}>
        <ExperimentRoom unit={unit('plug-and-pull')} reducedMotion={false} onComplete={onComplete} />
      </LocaleProvider>,
    );
    pass(400);
    return onComplete;
  };

  it('wants a guess first, then shows what happens and why', () => {
    start();
    fireEvent.click(button('Pull out one desk'));
    expect((button('Do it') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('radio', { name: 'Everybody on that switch.' }));
    fireEvent.click(button('Do it'));
    pass(1000);
    expect(screen.getByText('Not what you expected: “Everybody on that switch.”')).toBeDefined();
    expect(screen.getByText('1 of 7 tried')).toBeDefined();
    fireEvent.click(button('Put the office back in order'));
    pass(400);
    expect(cableBetween('panel:1', 'acc1:1')).not.toBeNull();
  });

  // Four minutes in the office, drawn frame by frame: too long for the usual limit on a busy computer.
  it('is complete when every one of them was tried', { timeout: 30_000 }, () => {
    const onComplete = start();
    for (const experiment of EXPERIMENTS) {
      fireEvent.click(button(experiment.title.en));
      fireEvent.click(screen.getAllByRole('radio')[experiment.answer]);
      fireEvent.click(button('Do it'));
      pass(35_000);
      expect(screen.getByText('That is what you said.')).toBeDefined();
    }
    expect(onComplete).toHaveBeenCalledTimes(1);
  });
});

it('speaks Vietnamese', () => {
  open(mondayTickets, { locale: 'vi' });
  expect(screen.getByRole('heading', { name: 'Việc của bạn' })).toBeDefined();
  expect(screen.getByRole('button', { name: /^Minh, kinh doanh\. 192\.168\.40\.\d+, Trang web: đang hỏng$/ })).toBeDefined();
  expect(screen.getByText('Đang trục trặc: 5')).toBeDefined();
});
