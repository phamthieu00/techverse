import { act, cleanup, createEvent, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LocaleProvider, localize, type Locale } from '@techverse/i18n';
import { World } from '../engine/world';
import { catalogOf, fresh, PARTS } from '../model/parts';
import { has, partsOf, SIDES, withPart, type PartId, type Plan, type Side } from '../model/plan';
import { STAGES, startPlan } from '../model/stages';
import { Diagram, type DiagramProps } from './Diagram';
import { culpritOf, wiresOf } from './diagram-look';
import { percent, portion, rate, short } from './format';
import { along, cornersOf, layoutOf, placeOf, trackOf, type Box, type End } from './geometry';

let frames = new Map<number, FrameRequestCallback>();
let ids = 0;
let clock = 0;
const pass = (ms: number) => {
  for (let done = 0; done < ms; done += 50) {
    clock += 50;
    const due = [...frames.values()];
    frames = new Map();
    act(() => due.forEach((run) => run(clock)));
  }
};

beforeEach(() => {
  frames = new Map();
  vi.stubGlobal('requestAnimationFrame', (run: FrameRequestCallback) => {
    frames.set((ids += 1), run);
    return ids;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const show = (world: World, props: Partial<DiagramProps> = {}, locale: Locale = 'en') =>
  render(
    <LocaleProvider locale={locale} onLocaleChange={() => {}}>
      <Diagram world={world} version={0} focus={null} reducedMotion={false} onFocus={() => {}} {...props} />
    </LocaleProvider>,
  );
const cards = (box: HTMLElement) => [...box.querySelectorAll<SVGElement>('[data-part]')].map((node) => node.dataset.part);
const card = (id: PartId) => document.querySelector<SVGElement>(`[data-part="${id}"]`)!;
const nameOf = (id: PartId) => card(id).getAttribute('aria-label') ?? '';
const dots = () => [...document.querySelectorAll('.ah-dots circle')];
const cases = SIDES.flatMap((side) => STAGES.map((stage) => ({ side, stage, name: `${side}, ${stage.id}` })));

describe('what is in the picture', () => {
  it.each(cases)('has a card with a name for every part: $name', ({ side, stage }) => {
    for (const locale of ['en', 'vi'] as const) {
      for (const compact of [false, true]) {
        const { container, unmount } = show(new World(stage.plans[side], stage.rps), { compact }, locale);
        expect(cards(container)).toEqual(partsOf(stage.plans[side]));
        for (const id of partsOf(stage.plans[side])) {
          expect(nameOf(id)).toContain(localize(PARTS[id].name, locale));
          expect(nameOf(id)).not.toMatch(/undefined|NaN|\{|Infinity/);
        }
        expect(container.textContent).not.toMatch(/undefined|NaN|\{|Infinity/);
        unmount();
      }
    }
  });

  it.each(cases)('joins only what is there: $name', ({ side, stage }) => {
    const world = new World(stage.plans[side], stage.rps);
    const { container } = show(world);
    const wires = [...container.querySelectorAll<SVGElement>('[data-wire]')];
    expect(wires.length).toBeGreaterThan(0);
    for (const wire of wires) {
      for (const end of wire.dataset.wire!.split('~')) {
        // On-premises there is always a line: that of the office.
        expect(end === 'users' || has(world.plan, end as PartId) || (end === 'line' && side === 'onprem')).toBe(true);
      }
    }
  });

  it('gives every part of a side a place that does not touch another one', () => {
    for (const side of SIDES) {
      for (const compact of [false, true]) {
        const layout = layoutOf(side, compact);
        const boxes = catalogOf(side).map((id) => ({ id, ...placeOf(layout, id) }));
        for (const a of boxes) {
          expect(a.x >= 0 && a.y >= 0 && a.x + a.w <= layout.width && a.y + a.h <= layout.height).toBe(true);
          for (const b of boxes) if (a !== b) expect(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y, `${a.id} and ${b.id}`).toBe(true);
        }
      }
    }
  });
});

describe('wires', () => {
  const crosses = (a: { x: number; y: number }, b: { x: number; y: number }, box: Box) =>
    Math.max(a.x, b.x) > box.x + 1 && Math.min(a.x, b.x) < box.x + box.w - 1 && Math.max(a.y, b.y) > box.y + 1 && Math.min(a.y, b.y) < box.y + box.h - 1;

  /** Every design that wires differently: with and without each part that traffic passes. */
  function* designs(side: Side): Generator<Plan> {
    const door: PartId[] = ['cdn', 'waf', 'line', 'firewall', 'lb', 'gateway', 'storage'];
    const back: PartId[] = ['db', 'pooler', 'replica', 'cache', 'search', 'queue', 'worker', 'dns', 'dr'];
    const add = (plan: Plan, id: PartId) => (catalogOf(side).includes(id) ? withPart(plan, id, fresh(side, id)) : plan);
    for (let mask = 0; mask < 2 ** door.length; mask += 1) yield door.filter((_, bit) => mask & (1 << bit)).reduce(add, back.reduce(add, startPlan(side)));
    for (let mask = 0; mask < 2 ** 6; mask += 1) yield back.filter((_, bit) => bit > 5 || mask & (1 << bit)).reduce(add, startPlan(side));
  }

  it.each(SIDES)('run beside the parts and never on top of each other: %s', (side) => {
    for (const compact of [false, true]) {
      const layout = layoutOf(side, compact);
      const places: [End, Box][] = [['users', layout.users], ...catalogOf(side).map((id): [End, Box] => [id, placeOf(layout, id)])];
      for (const plan of designs(side)) {
        const world = new World(plan, 500);
        for (const site of ['here', 'away'] as const) {
          world.site = site;
          const pieces = wiresOf(world).flatMap(({ from, to }) => {
            const points = cornersOf(layout, from, to);
            return points.slice(1).map((point, index) => ({ wire: `${from}~${to}`, a: points[index], b: point }));
          });
          for (const { wire, a, b } of pieces) {
            expect(Math.abs(a.x - b.x) < 0.01 || Math.abs(a.y - b.y) < 0.01, `${wire} is straight`).toBe(true);
            for (const [id, box] of places) if (crosses(a, b, box)) throw new Error(`${wire} runs through ${id}`);
          }
          for (const [index, one] of pieces.entries()) {
            for (const two of pieces.slice(index + 1)) {
              if (one.wire === two.wire) continue;
              for (const [along, across] of [['x', 'y'], ['y', 'x']] as const) {
                if (one.a[across] !== one.b[across] || two.a[across] !== two.b[across] || Math.abs(one.a[across] - two.a[across]) > 2) continue;
                const shared = Math.min(Math.max(one.a[along], one.b[along]), Math.max(two.a[along], two.b[along])) - Math.max(Math.min(one.a[along], one.b[along]), Math.min(two.a[along], two.b[along]));
                if (shared > 4) throw new Error(`${one.wire} lies on ${two.wire} for ${shared}`);
              }
            }
          }
        }
      }
    }
  });

  it('begin and end at the edge of a part', () => {
    const layout = layoutOf('onprem');
    const track = trackOf(layout, 'app', 'replica');
    expect(along(track, 0)).toMatchObject({ x: placeOf(layout, 'app').x + placeOf(layout, 'app').w });
    expect(along(track, track.length + 5)).toEqual(track.end);
    expect(track.end.x).toBe(placeOf(layout, 'replica').x);
  });
});

describe('what has happened', () => {
  const world = (stage: number, side: Side = 'onprem', rps = STAGES[stage].rps) => new World(STAGES[stage].plans[side], rps);

  it('names an overload and shows where requests are turned away', () => {
    const busy = world(2, 'cloud', 60_000);
    show(busy);
    expect(nameOf('app')).toMatch(/\d{3}% of its limit, overloaded/);
    expect(culpritOf(busy)).toBe('app');
    expect(screen.getByRole('group', { name: /60k rps from customers, \d+% of them fail/ })).toBeTruthy();
  });

  it('names a dead machine, and the spare that waits', () => {
    const broken = world(2);
    broken.cause({ kind: 'machine', part: 'worker' });
    broken.cause({ kind: 'machine', part: 'db' });
    const { container, unmount } = show(broken);
    expect(nameOf('worker')).toContain('1 of 2 machines working');
    expect(nameOf('worker')).toContain('1 of 2 down');
    expect(card('db').dataset.state).toBe('dead');
    expect(nameOf('db')).toMatch(/down, spare waits, 1 of 2 machines working, 1 waiting as spare/);
    expect(within(container).getByText('down, spare waits')).toBeTruthy();
    unmount();
    show(broken, {}, 'vi');
    expect(nameOf('worker')).toContain('1 trên 2 máy đang chạy');
  });

  it('marks a lost room, a lost building and the site that takes over', () => {
    const three = world(4);
    three.cause({ kind: 'zone' });
    const room = show(three);
    expect(room.container.querySelector('[data-lost]')?.textContent).toContain('Room A lost');
    room.unmount();

    const gone = world(4);
    gone.cause({ kind: 'site' });
    const lost = show(gone);
    expect(screen.getByText(/The building is lost\. The second site is getting ready/)).toBeTruthy();
    expect(card('app').dataset.state).toBe('lost');
    expect(card('cdn').dataset.state).toBe('works');
    lost.unmount();

    gone.advance(1000);
    expect(gone.site).toBe('away');
    const away = show(gone);
    expect(nameOf('dr')).toContain('Serves the customers now');
    expect(away.container.querySelector('[data-wire="waf~dr"]')).toBeTruthy();
    expect(away.container.querySelector('[data-wire$="~app"]')).toBeNull();
  });

  it('shows a dark street, a cold cache and a growing queue', () => {
    const night = world(2);
    night.cause({ kind: 'mains' });
    const first = show(night);
    expect(screen.getByText('No mains, on batteries')).toBeTruthy();
    first.unmount();
    night.advance(1000);
    const second = show(night);
    expect(screen.getByText('No power. Everything is off.')).toBeTruthy();
    second.unmount();

    const slow = world(2);
    slow.cause({ kind: 'flush' });
    slow.backlog = 12_400;
    const { container } = show(slow);
    expect(nameOf('cache')).toContain('only 0% warm');
    expect(nameOf('queue')).toContain('12.4k jobs waiting');
    expect(container.querySelector('.ah-pile')?.children.length).toBe(9);
  });

  it('shows the office line, which nobody has placed', () => {
    const start = new World(startPlan('onprem'), 2500);
    const { container } = show(start);
    expect(cards(container)).toEqual(['app']);
    expect(screen.getByRole('img', { name: /line of the office, 200 Mbps, \d+% of its limit, overloaded/ })).toBeTruthy();
    expect(culpritOf(start)).toBe('line');
  });
});

describe('hands', () => {
  it('chooses a part by click and by keyboard', () => {
    const onFocus = vi.fn();
    show(new World(startPlan('cloud'), 100), { onFocus, focus: 'app' });
    const app = screen.getByRole('button', { name: /Application servers/ });
    expect(app.getAttribute('aria-pressed')).toBe('true');
    expect(app.getAttribute('tabindex')).toBe('0');
    fireEvent.click(app);
    fireEvent.keyDown(app, { key: 'Enter' });
    fireEvent.keyDown(app, { key: ' ' });
    fireEvent.keyDown(app, { key: 'a' });
    expect(onFocus.mock.calls).toEqual([['app'], ['app'], ['app']]);
  });

  it('fills an empty place by click, by keyboard and by dropping', () => {
    const onAdd = vi.fn();
    const plan = startPlan('onprem');
    const { container } = show(new World(plan, 100), { onAdd, offers: catalogOf('onprem').filter((id) => id !== 'app'), dragging: 'cache' });
    expect(screen.getAllByRole('button', { name: /^Add / })).toHaveLength(catalogOf('onprem').length - 1);
    fireEvent.click(screen.getByRole('button', { name: 'Add Load balancer' }));
    fireEvent.keyDown(screen.getByRole('button', { name: 'Add Message queue' }), { key: 'Enter' });
    fireEvent.keyDown(screen.getByRole('button', { name: /^Add Internet line/ }), { key: ' ' });
    expect(container.querySelectorAll('.ah-lit')).toHaveLength(1);
    const over = createEvent.dragOver(container.firstElementChild!);
    fireEvent(container.firstElementChild!, over);
    expect(over.defaultPrevented).toBe(true);
    fireEvent.drop(container.firstElementChild!);
    expect(onAdd.mock.calls).toEqual([['lb'], ['queue'], ['line'], ['cache']]);
  });

  it('takes nothing that is already there, and offers nothing on the small picture', () => {
    const onAdd = vi.fn();
    const world = new World(STAGES[1].plans.cloud, 100);
    const { container, unmount } = show(world, { onAdd, dragging: 'db' });
    fireEvent.drop(container.firstElementChild!);
    expect(onAdd).not.toHaveBeenCalled();
    unmount();
    show(world, { onAdd, offers: ['cache'], compact: true });
    expect(screen.queryByRole('button', { name: /^Add / })).toBeNull();
  });

  it('points out what is new', () => {
    show(new World(STAGES[1].plans.cloud, 100), { compact: true, fresh: ['cdn'] });
    expect(nameOf('cdn')).toMatch(/, new$/);
    expect(nameOf('app')).not.toMatch(/, new$/);
  });
});

describe('dots', () => {
  it('move with the load, in red where requests are turned away', () => {
    show(new World(startPlan('onprem'), 4000));
    const seen = new Set<string | null>();
    for (let step = 0; step < 120; step += 1) {
      pass(50);
      for (const dot of dots()) seen.add(dot.getAttribute('fill'));
    }
    expect(dots().length).toBeGreaterThan(3);
    expect(seen).toContain('#ff6b6b');
  });

  it('are never red while everything gets through', () => {
    show(new World(STAGES[2].plans.onprem, STAGES[2].rps));
    pass(3000);
    expect(dots().length).toBeGreaterThan(10);
    expect(dots().every((dot) => dot.getAttribute('fill') !== '#ff6b6b')).toBe(true);
  });

  it('are gone without traffic, in a pause and with reduced motion, where numbers take their place', () => {
    const quiet = show(new World(startPlan('cloud'), 0));
    pass(500);
    expect(dots()).toHaveLength(0);
    quiet.unmount();
    for (const props of [{ paused: true }, { reducedMotion: true }]) {
      const { container, unmount } = show(new World(STAGES[3].plans.cloud, 20_000), props);
      pass(500);
      expect(dots()).toHaveLength(0);
      expect([...container.querySelectorAll('.ah-flow')].map((node) => node.textContent)).toContain('6.7k/s');
      unmount();
    }
    expect(frames.size).toBe(0);
  });
});

describe('numbers', () => {
  it('are short, in both languages', () => {
    expect([0, 0.4, 7, 300, 999.6, 1240, 6000, 99_960, 100_000, 1_250_000].map((value) => short(value))).toEqual(['0', '0.4', '7', '300', '1k', '1.2k', '6k', '100k', '100k', '1.3M']);
    expect(rate(1240, 'en')).toBe('1.2k rps');
    expect(rate(1240, 'vi')).toBe('1,2k rps');
    expect([0, 0.678, 1.39, 99].map(percent)).toEqual(['0%', '68%', '139%', '>999%']);
    expect([0, 0.0004, 0.0123, 0.3].map((value) => portion(value, 'vi'))).toEqual(['0%', '<0,1%', '1,2%', '30%']);
  });
});
