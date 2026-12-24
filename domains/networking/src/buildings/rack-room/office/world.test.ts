import { describe, expect, it } from 'vitest';
import type { DeviceId, PortRef } from './hardware';
import { cable, emptyRack, RACK_CABLES, staticAddress, workingOffice } from './setup';
import { blockedPorts, CAPACITY, running, World } from './world';

const SETTLED = 30_000;
const ip = (world: World, id: DeviceId): string => {
  const address = world.hosts.get(id)!.address;
  return 'ip' in address ? address.ip : address.state;
};
const state = (world: World, id: DeviceId, need: string) => world.need(id, need)?.state;
const why = (world: World, id: DeviceId, need: string) => world.need(id, need)?.why;
const wait = (world: World, ms = SETTLED) => world.advance(ms);

describe('a normal day', () => {
  it('gives everyone an address from the right network, and everything works', () => {
    const world = running(workingOffice());
    expect(world.allWell()).toBe(true);
    expect(ip(world, 'pc1')).toMatch(/^192\.168\.10\.2\d$/);
    expect(ip(world, 'phone')).toMatch(/^192\.168\.30\./);
    expect(ip(world, 'camera')).toMatch(/^192\.168\.40\./);
    expect(ip(world, 'tablet')).toMatch(/^192\.168\.10\./);
    expect(ip(world, 'guest')).toMatch(/^192\.168\.50\./);
    expect(ip(world, 'printer')).toBe('192.168.10.50');
    expect(world.storming).toBe(false);
  });

  it('is deterministic', () => {
    const story = () => {
      const world = new World(workingOffice());
      wait(world, 12_345);
      world.pull('panel:2');
      wait(world, 9_000);
      return JSON.stringify([world.log, [...world.activity], [...world.hosts].map(([, host]) => host.address)]);
    };
    expect(story()).toBe(story());
  });

  it('teaches each switch where every machine lives', () => {
    const world = running(workingOffice());
    const table = world.macTables.get('acc1')!;
    expect(table.get('10/02:00:0a:00:0a:01')?.port).toBe('acc1:1');
    expect(table.get('30/02:00:0a:00:1e:01')?.port).toBe('acc1:7');
  });
});

describe('plugging in', () => {
  it('lights up, asks for an address and gets online', () => {
    const world = running(workingOffice());
    world.plug('laptop:eth0', 'panel:j7');
    wait(world);
    // The socket in the wall is only as good as the patch cable behind it.
    expect(world.lamp('laptop:eth0')).toBe('dark');
    expect(world.follow('laptop:eth0')).toMatchObject({ peer: null, end: 'panel:7' });
    world.plug('panel:7', 'acc1:3');
    wait(world);
    expect(world.lamp('acc1:3')).toBe('up');
    expect(ip(world, 'laptop')).toMatch(/^192\.168\.10\./);
    expect(state(world, 'laptop', 'web')).toBe('ok');
  });

  it('gives another address on another VLAN: the address belongs to the place, not to the machine', () => {
    const world = running(workingOffice());
    world.plug('laptop:eth0', 'acc1:3');
    wait(world);
    const first = ip(world, 'laptop');
    world.pull('laptop:eth0');
    expect(ip(world, 'laptop')).toBe('none');
    world.plug('laptop:eth0', 'acc1:8');
    wait(world);
    expect(ip(world, 'laptop')).toMatch(/^192\.168\.30\./);
    world.pull('laptop:eth0');
    world.plug('laptop:eth0', 'acc1:3');
    wait(world);
    expect(ip(world, 'laptop')).toBe(first);
  });

  it('finds nothing on a trunk, and makes up an address', () => {
    const world = running(workingOffice());
    world.plug('laptop:eth0', 'acc1:12');
    wait(world);
    expect(world.hosts.get('laptop')!.address).toMatchObject({ state: 'self', ip: '169.254.10.119' });
    expect(why(world, 'laptop', 'web')).toBe('address');
  });

  it('gets a public address straight from the modem', () => {
    const world = running(workingOffice());
    world.pull('ont:lan');
    world.plug('laptop:eth0', 'ont:lan');
    wait(world);
    expect(ip(world, 'laptop')).toBe('203.0.113.50');
    expect(state(world, 'laptop', 'web')).toBe('ok');
    expect(why(world, 'pc2', 'web')).toBe('no-way-out');
    // Everything inside the building goes on.
    expect(state(world, 'pc1', 'erp')).toBe('ok');
  });

  it('refuses what does not fit', () => {
    const world = running(workingOffice());
    expect(world.plug('laptop:eth0', 'core:s3')?.en).toContain('does not fit');
    expect(world.plug('laptop:eth0', 'acc1:1')?.en).toContain('already a cable');
    expect(world.plug('laptop:eth0', 'laptop:eth0')).not.toBeNull();
    world.plug('laptop:eth0', 'router:con');
    wait(world);
    expect(world.lamp('laptop:eth0')).toBe('dark');
  });
});

describe('pulling out', () => {
  it('only hurts the one at the end of the cable', () => {
    const world = running(workingOffice());
    world.pull('panel:2');
    expect(why(world, 'pc2', 'web')).toBe('link');
    wait(world);
    expect(world.allWell(['pc2'])).toBe(true);
  });

  it('takes the other way round when an uplink goes, and saves it for later when it comes back', () => {
    const world = running(workingOffice());
    expect(world.lamp('acc2:s2')).toBe('blocked');
    world.pull('core:s1');
    wait(world, 3_000);
    expect(world.lamp('acc2:s2')).toBe('up');
    wait(world);
    expect(world.allWell()).toBe(true);
    world.plug('core:s1', 'acc1:s1');
    wait(world);
    expect(world.lamp('acc2:s2')).toBe('blocked');
    expect(world.allWell()).toBe(true);
  });

  it('without the router, neighbours still talk and everybody else is alone', () => {
    const world = running(workingOffice());
    world.pull('router:lan');
    wait(world);
    expect(state(world, 'pc1', 'print')).toBe('ok');
    expect(why(world, 'pc1', 'erp')).toBe('gateway');
    expect(why(world, 'camera', 'video')).toBe('gateway');
    // Addresses are leased: they stay until the cable is pulled.
    expect(ip(world, 'pc1')).toMatch(/^192\.168\.10\./);
  });

  it('without the server, names are gone for the staff but not for guests', () => {
    const world = running(workingOffice());
    world.pull('srv:eth0');
    wait(world);
    expect(why(world, 'pc2', 'web')).toBe('dns');
    expect(state(world, 'guest', 'web')).toBe('ok');
    world.ping('pc2', '198.51.100.80');
    wait(world, 12_000);
    expect(world.pings.at(-1)).toMatchObject({ state: 'ok' });
  });
});

describe('electricity', () => {
  it('feeds phones, cameras and Wi-Fi through the cable, but only from a port that gives power', () => {
    const world = running(workingOffice());
    expect(world.poe.get('phone')).toBe('acc1:7');
    world.pull('panel:6');
    expect(world.powerOf('ap')).toBe('off');
    world.plug('panel:6', 'core:8');
    wait(world);
    expect(world.powerOf('ap')).toBe('off');
    expect(why(world, 'guest', 'web')).toBe('link');
  });

  it('gives Wi-Fi power on an ordinary port, but no network', () => {
    const world = running(workingOffice());
    world.pull('panel:6');
    world.plug('panel:6', 'acc1:3');
    wait(world, 45_000);
    expect(world.powerOf('ap')).toBe('on');
    expect(world.hosts.get('guest')!.address.state).toBe('self');
  });

  it('keeps the rack and everything on PoE alive in a power cut, until the battery is empty', () => {
    const world = running(workingOffice());
    world.setMains(false);
    wait(world, 10_000);
    expect(world.powerOf('pc1')).toBe('off');
    expect(why(world, 'pc1', 'erp')).toBe('power');
    expect(state(world, 'phone', 'voice')).toBe('ok');
    expect(state(world, 'tablet', 'web')).toBe('ok');
    const minutes = world.minutesLeft();
    world.setPlug('srv', false);
    expect(world.minutesLeft()).toBeGreaterThan(minutes * 1.3);
    wait(world, 120_000);
    expect(world.battery).toBe(0);
    expect(world.powerOf('core')).toBe('off');
    world.setPlug('srv', true);
    world.setMains(true);
    wait(world, 45_000);
    expect(world.allWell()).toBe(true);
  });
});

describe('mistakes', () => {
  it('two machines with one address: the second one stays off the network', () => {
    const world = running(workingOffice());
    world.plug('laptop:eth0', 'acc1:3');
    world.setAddressing('laptop', staticAddress('192.168.10.50', '192.168.10.1'));
    wait(world);
    expect(world.hosts.get('laptop')!.address).toMatchObject({ state: 'conflict', holder: '02:00:0a:00:0a:32' });
    expect(state(world, 'pc1', 'print')).toBe('ok');
    world.setAddressing('laptop', staticAddress('192.168.10.77', '192.168.10.1'));
    wait(world);
    expect(state(world, 'laptop', 'web')).toBe('ok');
  });

  it('a wrong gateway or a wrong network leaves a machine with an address and no way out', () => {
    const world = running(workingOffice());
    world.plug('laptop:eth0', 'acc1:3');
    world.setAddressing('laptop', staticAddress('192.168.10.77', '192.168.10.254'));
    wait(world);
    expect(why(world, 'laptop', 'web')).toBe('gateway');
    world.setAddressing('laptop', staticAddress('192.168.99.77', '192.168.99.1'));
    wait(world);
    expect(why(world, 'laptop', 'web')).toBe('gateway');
  });

  it('the wrong VLAN gives an address and a closed door', () => {
    const world = running(workingOffice());
    world.pull('panel:2');
    world.plug('panel:2', 'acc1:10');
    wait(world, 45_000);
    expect(ip(world, 'pc2')).toMatch(/^192\.168\.40\./);
    expect(why(world, 'pc2', 'web')).toBe('silence');
    expect(world.log.some((entry) => entry.device === 'router' && entry.text.en.startsWith('Blocked: 192.168.40.'))).toBe(true);
  });

  it('a loop is harmless with Spanning Tree and a storm without', () => {
    const world = running(workingOffice());
    world.plug('acc2:5', 'acc2:6');
    wait(world);
    expect(world.lamp('acc2:6')).toBe('blocked');
    expect(world.allWell()).toBe(true);
    world.setStp('acc2', false);
    wait(world);
    expect(world.storming).toBe(true);
    expect(world.flights.size).toBeGreaterThan(CAPACITY / 2);
    expect(world.allWell()).toBe(false);
    world.pull('acc2:6');
    wait(world);
    expect(world.storming).toBe(false);
    expect(world.allWell()).toBe(true);
  });
});

describe('an empty rack', () => {
  it('comes alive cable by cable', () => {
    const world = new World(emptyRack());
    wait(world);
    expect(world.powerOf('phone')).toBe('off');
    // Somebody who never had a network is not simply waiting.
    expect(why(world, 'phone', 'voice')).toBe('power');
    expect(why(world, 'tablet', 'web')).toBe('link');
    expect(state(world, 'laptop', 'web')).toBe('waiting');
    expect([...world.hosts.values()].every((host) => host.needs.every((need) => need.state !== 'ok'))).toBe(true);
    for (const { a, b } of RACK_CABLES) expect(world.plug(a, b)).toBeNull();
    wait(world, 60_000);
    expect(world.allWell()).toBe(true);
  });
});

describe('Spanning Tree', () => {
  const on = { core: true, acc1: true, acc2: true };
  const links = (...pairs: [PortRef, PortRef][]) => pairs.map(([a, b]) => cable(a, b));

  it('blocks one end of a ring, of a double link and of a cable back into the same switch', () => {
    expect([...blockedPorts(links(['core:s1', 'acc1:s1'], ['core:s2', 'acc2:s1'], ['acc1:s2', 'acc2:s2']), on)]).toEqual(['acc2:s2']);
    expect([...blockedPorts(links(['core:s1', 'acc1:s1'], ['core:s2', 'acc1:s2']), on)]).toEqual(['acc1:s2']);
    expect([...blockedPorts(links(['acc1:4', 'acc1:3']), on)]).toEqual(['acc1:4']);
    expect([...blockedPorts(links(['core:s1', 'acc1:s1'], ['core:s2', 'acc2:s1']), on)]).toEqual([]);
  });

  it('prefers a fast way with one more stop to a slow direct one', () => {
    expect([...blockedPorts(links(['core:8', 'acc2:12'], ['core:s1', 'acc1:s1'], ['acc1:12', 'acc2:11']), on)]).toEqual(['acc2:11']);
  });

  it('leaves the job to the other end when one switch does not take part, and gives up when none does', () => {
    const ring = links(['core:s1', 'acc1:s1'], ['core:s2', 'acc2:s1'], ['acc1:s2', 'acc2:s2']);
    expect([...blockedPorts(ring, { ...on, acc2: false })]).toEqual(['acc1:s2']);
    expect([...blockedPorts(links(['acc2:3', 'acc2:4']), { ...on, acc2: false })]).toEqual([]);
  });
});
