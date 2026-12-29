import { L, type LocalizedText } from '@techverse/i18n';
import { describe, expect, it } from 'vitest';
import { parseCidr, parseIp, type Cidr } from '../../../sim/addr';
import { running, type Studio } from '../engine/studio';
import { addBranch, addDepartment, freeVlan, joinByVpn, usualDepartment, type BranchSpec, type DepartmentSpec } from './builders';
import { CATALOG, MODEL_IDS, REACH, type ModelId } from './catalog';
import {
  addArea,
  addDevices,
  allBounds,
  areaAt,
  assignVlan,
  byMac,
  connect,
  connectAll,
  connectDevices,
  dropDevices,
  duplicate,
  duplicateArea,
  freeLanPorts,
  freeRoom,
  giveVlan,
  inside,
  membersOf,
  moveDevices,
  patchBox,
  patchDevice,
  patchHost,
  PITCH,
  removeArea,
  removeDevices,
  setInterface,
  setPortMode,
  settleMoved,
  unplug,
  type Attempt,
  type Box2,
} from './edits';
import { MAX_DEVICES, readPlan, writePlan } from './file';
import { cableAt, cablesOf, deviceOf, EMPTY, farPort, find, freeBlock, gatewayAt, gatewayIn, macOf, modelOf, modeSetting, networksOf, overlap, portName, textOf, type Device, type Plan, type PortRef } from './plan';
import { TEMPLATES } from './templates';

// --- Helpers ---------------------------------------------------------------------------------

const add = (plan: Plan, model: ModelId, amount = 1, area: string | null = null, y = 0) => addDevices(plan, { model, area, at: Array.from({ length: amount }, (_, index) => ({ x: index * PITCH.x, y })) });
function made<T extends object>(result: T | { refusal: LocalizedText }): T {
  if ('refusal' in result) throw new Error((result as { refusal: LocalizedText }).refusal.en);
  return result as T;
}
const wire = (plan: Plan, a: string, b: string) => made<Extract<Attempt, { plan: Plan }>>(connectDevices(plan, a, b));
const refused = (result: object): string => ('refusal' in result ? (result.refusal as LocalizedText).en : '');
const box = (plan: Plan, id: string) => find(plan, id)!.box!;
const leg = (plan: Plan, id: string, key: string) => box(plan, id).interfaces.find((entry) => entry.key === key);
const ofModel = (plan: Plan, model: ModelId, area?: string) => plan.devices.filter((device) => device.model === model && (area === undefined || device.area === area));
const only = (plan: Plan, model: ModelId, area?: string): Device => {
  const found = ofModel(plan, model, area);
  expect(found).toHaveLength(1);
  return found[0];
};
const switchesIn = (plan: Plan, area?: string) => plan.devices.filter((device) => device.model.startsWith('switch') && (area === undefined || device.area === area));
/** The switch port at the other end of the only cable. */
const socketOf = (plan: Plan, id: string): { device: Device; port: string } => {
  const [cable] = cablesOf(plan, id);
  const far = farPort(cable, id);
  return { device: find(plan, deviceOf(far))!, port: portName(far) };
};
const vlanAt = (plan: Plan, id: string) => {
  const { device, port } = socketOf(plan, id);
  return modeSetting(device, port);
};
const apart = (a: Box2, b: Box2) => a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y;

/** What has to be true of any design, whoever made it. */
function sound(plan: Plan): void {
  const devices = new Map(plan.devices.map((device) => [device.id, device]));
  expect(devices.size).toBe(plan.devices.length);
  const names = plan.devices.map((device) => textOf(device.name));
  expect(new Set(names.map(({ en }) => en)).size).toBe(names.length);
  expect(new Set(names.map(({ vi }) => vi)).size).toBe(names.length);
  expect(new Set(plan.devices.map((device) => macOf(device.id))).size).toBe(plan.devices.length);

  const ends = plan.cables.flatMap(({ a, b }) => [a, b]);
  expect(new Set(ends).size).toBe(ends.length);
  for (const end of ends) expect(modelOf(devices.get(deviceOf(end))!).ports.some((port) => port.name === portName(end)), end).toBe(true);

  const areas = new Set(plan.areas.map((area) => area.id));
  for (const { area, host, box: config } of plan.devices) {
    if (area !== null) expect(areas.has(area)).toBe(true);
    for (const use of host?.uses ?? []) expect(use === 'internet' || devices.has(use)).toBe(true);
    for (const { peer } of config?.tunnels ?? []) expect(devices.get(peer)?.box).toBeDefined();
  }

  // Nobody shares addresses with anybody else, except where both stand in the same network on purpose.
  const networks = networksOf(plan).map((entry) => ({ ...entry, parsed: parseCidr(entry.cidr) as Cidr }));
  networks.forEach((one, index) => {
    for (const other of networks.slice(index + 1)) {
      if (!overlap(one.parsed, other.parsed)) continue;
      expect(one.cidr, `${one.device.id} ${one.key} and ${other.device.id} ${other.key}`).toBe(other.cidr);
      const cable = one.key.startsWith('port:') ? cableAt(plan, `${one.device.id}:${one.key.slice(5)}`) : undefined;
      const shared = cable ? farPort(cable, one.device.id) === `${other.device.id}:${other.key.slice(5)}` : one.key === other.key && joined(plan, one.device.id, other.device.id);
      expect(shared, `${one.cidr} at ${one.device.id} and ${other.device.id}`).toBe(true);
    }
  });

  // What is saved can be opened again, and it is the same.
  expect(readPlan(writePlan(plan))).toEqual(plan);
}
const joined = (plan: Plan, a: string, b: string) => cablesOf(plan, a).some((cable) => deviceOf(farPort(cable, a)) === b);

/** What a builder promises on top of that. */
function tidy(plan: Plan): void {
  sound(plan);
  const spots = plan.devices;
  spots.forEach((one, index) => {
    for (const other of spots.slice(index + 1)) {
      if (Math.abs(one.x - other.x) < PITCH.x * 0.85 && Math.abs(one.y - other.y) < PITCH.y * 0.85) throw new Error(`${one.id} stands on ${other.id}`);
    }
  });
  const frames = [...allBounds(plan)];
  frames.forEach(([id, frame], index) => {
    for (const [other, theirs] of frames.slice(index + 1)) expect(apart(frame, theirs), `${id} and ${other}`).toBe(true);
    for (const device of spots) if (device.area !== id) expect(inside(frame, device), `${device.id} in ${id}`).toBe(false);
  });

  const watts = new Map<string, number>();
  for (const device of plan.devices) {
    if (modelOf(device).ports.length > 0 && device.model !== 'laptop') expect(cablesOf(plan, device.id).length, device.id).toBeGreaterThan(0);
    const { draws } = modelOf(device);
    if (draws) watts.set(socketOf(plan, device.id).device.id, (watts.get(socketOf(plan, device.id).device.id) ?? 0) + draws);
    if (device.host && modelOf(device).radio && cablesOf(plan, device.id).length === 0) {
      const near = plan.devices.filter((other) => other.box?.ssids.some((ssid) => device.host?.ssid === '' || ssid.name === device.host?.ssid) && Math.hypot(other.x - device.x, other.y - device.y) <= REACH);
      expect(near.length, `Wi-Fi for ${device.id}`).toBeGreaterThan(0);
    }
  }
  for (const [id, sum] of watts) expect(sum, `watts of ${id}`).toBeLessThanOrEqual(modelOf(find(plan, id)!).poe ?? 0);
}

const department = (plan: Plan, spec: Partial<DepartmentSpec> = {}) => made<{ plan: Plan; area: string }>(addDepartment(plan, { ...usualDepartment, name: 'Sales', ...spec }));
const branch = (plan: Plan, spec: Partial<BranchSpec> & { head: string }) => made<{ plan: Plan; area: string }>(addBranch(plan, { name: 'Branch', pcs: 4, laptops: 0, phones: 0, link: 'vpn', usesServers: false, ...spec }));
const nobody = { pcs: 0, laptops: 0, printers: 0 };
const failing = (studio: Studio): unknown => studio.tally().bad.slice(0, 5).map((id) => [id, studio.addressOf(id), studio.hosts.get(id)?.needs.map((status) => [status.need.id, status.state, status.why])]);
function well(plan: Plan): Studio {
  const studio = running(plan);
  expect(failing(studio)).toEqual([]);
  expect(studio.allWell()).toBe(true);
  expect(studio.storming).toBe(false);
  return studio;
}

// --- Edits ------------------------------------------------------------------------------------

describe('adding devices', () => {
  it('numbers ids and names, and never uses a number twice', () => {
    const first = add(EMPTY, 'pc', 3);
    expect(first.ids).toEqual(['d1', 'd2', 'd3']);
    expect(first.plan.devices.map((device) => textOf(device.name).en)).toEqual(['PC 1', 'PC 2', 'PC 3']);
    const less = removeDevices(first.plan, new Set(['d2']));
    const more = add(less, 'pc', 2);
    expect(more.ids).toEqual(['d4', 'd5']);
    sound(more.plan);
    expect(textOf(find(more.plan, 'd5')!.name).en).toBe('PC 5');
    expect(EMPTY.devices).toEqual([]);
  });

  it('counts all switches together, whatever their size', () => {
    const { plan } = add(add(add(EMPTY, 'switch-8').plan, 'switch-24').plan, 'switch-48');
    expect(plan.devices.map((device) => textOf(device.name).vi)).toEqual(['Switch 1', 'Switch 2', 'Switch 3']);
  });

  it('can add one of everything', () => {
    const plan = MODEL_IDS.reduce((sofar, model, index) => add(sofar, model, 2, null, index * PITCH.y).plan, EMPTY);
    sound(plan);
    for (const device of plan.devices) {
      expect(device.box !== undefined).toBe(modelOf(device).kind === 'box');
      expect(device.host !== undefined).toBe(modelOf(device).kind === 'host');
    }
  });

  it('gives every router a network of its own', () => {
    const { plan } = add(add(EMPTY, 'router', 3).plan, 'firewall', 2);
    expect(networksOf(plan).map((entry) => entry.cidr)).toEqual(['192.168.1.0/24', '192.168.2.0/24', '192.168.3.0/24', '192.168.4.0/24', '192.168.5.0/24']);
  });

  it('puts a crowd down without two in one place, and into the area it lands in', () => {
    const area = addArea(EMPTY, { name: 'Sales', color: '#ffffff', vlan: null, x: 0, y: 0 });
    let { plan } = area;
    for (let round = 0; round < 3; round += 1) plan = dropDevices(plan, 'pc', 40, { x: 100, y: 100 }).plan;
    expect(membersOf(plan, area.id)).toHaveLength(120);
    const spots = plan.devices;
    for (const one of spots) expect(spots.filter((other) => Math.abs(one.x - other.x) < 90 && Math.abs(one.y - other.y) < 90)).toEqual([one]);
    expect(dropDevices(plan, 'pc', 1, { x: 9000, y: 9000 }).plan.devices.at(-1)?.area).toBeNull();
  });

  it('keeps a group together, beside what stands there already', () => {
    const { plan } = addDevices(addDevices(EMPTY, { model: 'router', at: [{ x: 0, y: 0 }] }).plan, { model: 'switch-24', at: [{ x: -PITCH.x, y: -PITCH.y }] });
    const group = dropDevices(plan, 'pc', 5, { x: 0, y: 0 });
    const spots = group.ids.map((id) => find(group.plan, id) as Device);
    const [left, top] = [Math.min(...spots.map(({ x }) => x)), Math.min(...spots.map(({ y }) => y))];
    expect(spots.map(({ x, y }) => [(x - left) / PITCH.x, (y - top) / PITCH.y])).toEqual([[0, 0], [1, 0], [2, 0], [0, 1], [1, 1]]);
    for (const old of plan.devices) for (const { x, y } of spots) expect(Math.abs(old.x - x) >= PITCH.x * 0.85 || Math.abs(old.y - y) >= PITCH.y * 0.85).toBe(true);
  });
});

describe('cables', () => {
  it('picks the sensible ports', () => {
    const line = add(EMPTY, 'internet');
    const router = add(line.plan, 'router');
    const hub = add(router.plan, 'switch-24');
    const pc = add(hub.plan, 'pc');
    const street = wire(pc.plan, router.ids[0], line.ids[0]);
    expect([street.cable.a, street.cable.b]).toEqual(['d2:wan1', 'd1:1']);
    const up = wire(street.plan, hub.ids[0], router.ids[0]);
    expect(up.cable.media).toBe('fibre');
    const desk = wire(up.plan, pc.ids[0], hub.ids[0]);
    expect(desk.cable).toMatchObject({ a: 'd4:eth0', b: 'd3:1', media: 'copper' });
    sound(desk.plan);
  });

  it('refuses what does not work, and says why', () => {
    const { plan } = add(add(add(EMPTY, 'switch-24', 2).plan, 'pc', 2).plan, 'mobile');
    const one = made<Extract<Attempt, { plan: Plan }>>(connect(plan, 'd3:eth0', 'd1:1')).plan;
    expect(refused(connect(one, 'd4:eth0', 'd1:1'))).toMatch(/already a cable/);
    expect(refused(connect(one, 'd1:s1', 'd2:1'))).toMatch(/does not fit/);
    expect(refused(connect(one, 'd1:2', 'd1:3'))).toMatch(/two different/);
    expect(refused(connect(one, 'd1:99', 'd2:1'))).toMatch(/two different/);
    expect(refused(connectDevices(one, 'd1', 'd1'))).toMatch(/two different/);
    expect(refused(connectDevices(one, 'd1', 'd99'))).toMatch(/two different/);
    expect(refused(connectDevices(one, 'd3', 'd2'))).toMatch(/only one socket/);
    expect(refused(connectDevices(one, 'd5', 'd2'))).toMatch(/only knows Wi-Fi/);
  });

  it('says so when a switch is full', () => {
    const hub = add(EMPTY, 'switch-8');
    const crowd = add(hub.plan, 'pc', 9);
    const full = crowd.ids.slice(0, 8).reduce((plan, id) => wire(plan, id, hub.ids[0]).plan, crowd.plan);
    expect(refused(connectDevices(full, crowd.ids[8], hub.ids[0]))).toMatch(/Switch 1 is taken/);
  });

  it('connects a router to the provider through a WAN port or not at all', () => {
    const { plan } = add(add(EMPTY, 'internet', 3).plan, 'router');
    const two = wire(wire(plan, 'd1', 'd4').plan, 'd2', 'd4').plan;
    expect(cablesOf(two, 'd4').map((cable) => farPort(cable, 'd4')).sort()).toEqual(['d1:1', 'd2:1']);
    expect(refused(connectDevices(two, 'd3', 'd4'))).toMatch(/WAN port/);
  });

  it('gives a line between two routers a small network, and takes it back with the cable', () => {
    const { plan } = add(add(EMPTY, 'router', 2).plan, 'firewall');
    const one = wire(plan, 'd1', 'd2');
    expect(one.cable.media).toBe('fibre');
    expect(leg(one.plan, 'd1', 'port:s1')?.address).toEqual({ mode: 'static', ip: '10.255.0.1', prefix: 30 });
    expect(leg(one.plan, 'd2', 'port:s1')?.address).toEqual({ mode: 'static', ip: '10.255.0.2', prefix: 30 });
    expect(modeSetting(find(one.plan, 'd1')!, 's1')).toBe('routed');
    const two = wire(one.plan, 'd2', 'd3');
    expect(leg(two.plan, 'd3', 'port:s1')?.address).toMatchObject({ ip: '10.255.0.6' });
    sound(two.plan);
    const back = unplug(two.plan, one.cable.id);
    expect(leg(back, 'd1', 'port:s1')).toBeUndefined();
    expect(leg(back, 'd2', 'port:s1')).toBeUndefined();
    expect(modeSetting(find(back, 'd2')!, 's1')).toBe('auto');
    expect(leg(back, 'd2', 'port:s2')).toBeDefined();
    // The numbers that became free are used again.
    expect(leg(wire(back, 'd1', 'd3').plan, 'd1', 'port:s1')?.address).toMatchObject({ ip: '10.255.0.1' });
    expect(unplug(back, 'nothing')).toBe(back);
  });

  it('leaves the settings of ordinary ports alone when a cable is pulled', () => {
    const { plan } = add(add(EMPTY, 'switch-24').plan, 'pc');
    const cabled = wire(plan, 'd2', 'd1');
    const set = setPortMode(cabled.plan, 'd1:1', 20);
    expect(modeSetting(find(unplug(set, cabled.cable.id), 'd1')!, '1')).toBe(20);
  });
});

describe('connectAll', () => {
  const area = addArea(EMPTY, { name: 'Sales', color: '#ffffff', vlan: 20, x: 0, y: 0 });
  const hub = add(area.plan, 'switch-8');
  const inside20 = add(hub.plan, 'pc', 3, area.id, 200);
  const { plan } = add(inside20.plan, 'pc', 2, null, 400);
  const pcs = ofModel(plan, 'pc').map((device) => device.id);

  it('plugs in everybody, each into the VLAN of its area', () => {
    const all = connectAll(plan, pcs, 'd2');
    expect(all).toMatchObject({ joined: pcs, refusal: null });
    expect(pcs.map((id) => vlanAt(all.plan, id))).toEqual([20, 20, 20, 'auto', 'auto']);
    sound(all.plan);
  });

  it('leaves cables that are there, and the box itself, alone', () => {
    const one = wire(plan, pcs[1], 'd2').plan;
    const rest = connectAll(one, ['d2', ...pcs], 'd2');
    expect(rest.joined).toEqual(pcs.filter((id) => id !== pcs[1]));
    expect(rest.refusal).toBeNull();
    expect(vlanAt(rest.plan, pcs[1])).toBe('auto');
    expect(connectAll(rest.plan, pcs, 'd2').plan).toBe(rest.plan);
  });

  it('stops at the first refusal and keeps what was joined before', () => {
    const more = add(plan, 'pc', 6, null, 600);
    const all = connectAll(more.plan, [...pcs, ...more.ids], 'd2');
    expect(all.joined).toEqual([...pcs, ...more.ids.slice(0, 3)]);
    expect(all.refusal?.en).toMatch(/is taken/);
    expect(all.plan.cables).toHaveLength(8);
    sound(all.plan);
  });

  it('keeps a switch in such an area on a trunk', () => {
    const second = add(plan, 'switch-24', 1, area.id, 800);
    expect(vlanAt(connectAll(second.plan, second.ids, 'd2').plan, second.ids[0])).toBe('auto');
  });
});

describe('VLANs and addresses', () => {
  const area = addArea(EMPTY, { name: 'Sales', color: '#ffffff', vlan: null, x: 0, y: 0 });
  const gear = add(add(area.plan, 'router').plan, 'switch-24');
  const people = add(add(gear.plan, 'pc', 2, area.id).plan, 'ap', 1, area.id);
  const outsider = add(people.plan, 'pc');
  const plan = ofModel(outsider.plan, 'pc').concat(ofModel(outsider.plan, 'ap')).reduce((sofar, device) => wire(sofar, device.id, gear.ids[0]).plan, outsider.plan);

  it('sets a port, and does nothing when it is set already', () => {
    expect(setPortMode(plan, 'd3:1', 'auto')).toBe(plan);
    expect(setPortMode(plan, 'd2:wan1', 'routed')).toBe(plan);
    expect(modeSetting(find(setPortMode(plan, 'd3:1', 30), 'd3')!, '1')).toBe(30);
  });

  it('moves the machines of an area into a VLAN, Wi-Fi included, and nobody else', () => {
    const moved = assignVlan(plan, area.id, 20);
    const pcs = ofModel(moved, 'pc');
    expect(pcs.map((device) => vlanAt(moved, device.id))).toEqual([20, 20, 'auto']);
    expect(only(moved, 'ap').box?.ssids[0].vlan).toBe(20);
    expect(vlanAt(moved, only(moved, 'ap').id)).toBe('auto');
    expect(moved.areas[0].vlan).toBe(20);
    const back = assignVlan(moved, area.id, 1);
    expect(vlanAt(back, pcs[0].id)).toBe('auto');
  });

  it('leaves the guest network of an access point where it is', () => {
    const ap = only(plan, 'ap').id;
    const two = patchBox(plan, ap, { ssids: [{ name: 'Staff', vlan: 1 }, { name: 'Guests', vlan: 90 }] });
    expect(box(assignVlan(two, area.id, 20), ap).ssids).toEqual([{ name: 'Staff', vlan: 20 }, { name: 'Guests', vlan: 90 }]);
  });

  it('gives a router an address in a VLAN once', () => {
    const served = giveVlan(plan, 'd2', 20);
    expect(leg(served, 'd2', 'vlan:20')).toEqual(gatewayIn('192.168.20', 'vlan:20'));
    expect(giveVlan(served, 'd2', 20)).toBe(served);
    // Somebody else has the friendly number already.
    const other = giveVlan(add(served, 'router').plan, 'd8', 20);
    expect(leg(other, 'd8', 'vlan:20')?.address).toMatchObject({ ip: '10.1.1.1' });
    sound(other);
  });

  it('finds free networks of any size', () => {
    expect(freeBlock(EMPTY, 24, 20)).toBe('192.168.20.0');
    expect(freeBlock(EMPTY, 22, 20)).toBe('10.20.0.0');
    const taken = setInterface(plan, 'd2', gatewayAt('10.20.0.0', 23, 'vlan:20'));
    expect(freeBlock(taken, 23, 20)).toBe('10.20.2.0');
    expect(freeBlock(taken, 22, 20)).toBe('10.20.4.0');
    expect(gatewayAt('192.168.7.0', 24, 'vlan:7')).toEqual(gatewayIn('192.168.7', 'vlan:7'));
    expect(gatewayAt('10.20.0.0', 23, 'vlan:20').dhcp).toEqual({ first: '10.20.0.20', last: '10.20.1.250', dns: '' });
  });
});

describe('moving and removing', () => {
  const left = addArea(EMPTY, { name: 'Left', color: '#ffffff', vlan: null, x: 0, y: 0 });
  const right = addArea(left.plan, { name: 'Right', color: '#ffffff', vlan: null, x: 2000, y: 0 });
  const some = add(right.plan, 'pc', 3, left.id, 200);
  const { plan } = addDevices(some.plan, { model: 'pc', at: [{ x: 2100, y: 200 }], area: right.id });

  it('hands a device over to the area it is put down in', () => {
    const ids = new Set([some.ids[0]]);
    const over = settleMoved(moveDevices(plan, ids, 2050, 0), ids);
    expect(find(over, some.ids[0])?.area).toBe(right.id);
    const out = settleMoved(moveDevices(plan, ids, 900, 900), ids);
    expect(find(out, some.ids[0])?.area).toBeNull();
    // At the edge, a nudge outwards is not a farewell.
    const near = moveDevices(plan, ids, -40, -30);
    expect(settleMoved(near, ids)).toBe(near);
  });

  it('keeps an area together that is moved as a whole', () => {
    const ids = new Set(some.ids);
    const away = moveDevices(plan, ids, 500, 900);
    expect(settleMoved(away, ids)).toBe(away);
    expect(moveDevices(plan, ids, 0, 0)).toBe(plan);
  });

  it('leaves nothing dangling', () => {
    const gate = add(add(plan, 'router', 2).plan, 'switch-24');
    let next = wire(gate.plan, 'd7', 'd8').plan;
    for (const id of ['d3', 'd4']) next = wire(next, id, gate.ids[0]).plan;
    next = patchHost(next, 'd4', { uses: ['internet', 'd3'] });
    next = patchBox(next, 'd8', { tunnels: [{ peer: 'd7', networks: ['192.168.1.0/24'] }] });
    sound(next);
    const less = removeDevices(next, new Set(['d3', 'd7']));
    sound(less);
    expect(less.cables).toHaveLength(1);
    expect(find(less, 'd4')?.host?.uses).toEqual(['internet']);
    expect(box(less, 'd8').tunnels).toEqual([]);
    expect(leg(less, 'd8', 'port:s1')).toBeUndefined();
  });

  it('removes an area with or without what stands in it', () => {
    const frame = removeArea(plan, left.id, false);
    expect(frame.devices).toHaveLength(4);
    expect(find(frame, some.ids[0])?.area).toBeNull();
    const all = removeArea(plan, left.id, true);
    expect(all.devices.map((device) => device.area)).toEqual([right.id]);
    sound(all);
  });

  it('leaves an emptied area where it last was', () => {
    const ids = new Set(some.ids);
    const away = moveDevices(plan, ids, 500, 900);
    const before = allBounds(away).get(left.id)!;
    const empty = allBounds(removeDevices(away, ids)).get(left.id)!;
    expect([empty.x, empty.y]).toEqual([before.x, before.y]);
    expect(areaAt(plan, { x: 5000, y: 0 })).toBeNull();
  });
});

describe('copies', () => {
  it('copies devices with the cables between them, and keeps what they use', () => {
    const base = department(EMPTY, { pcs: 3, laptops: 0, printers: 1 }).plan;
    const [hub] = switchesIn(base);
    const printer = only(base, 'printer').id;
    const [pc] = ofModel(base, 'pc');
    const copy = duplicate(base, new Set([hub.id, printer, pc.id]), { x: 0, y: 1500 });
    sound(copy.plan);
    expect(copy.plan.cables).toHaveLength(base.cables.length + 2);
    const twin = copy.ids.map((id) => find(copy.plan, id)!);
    const newPrinter = twin.find((device) => device.model === 'printer')!;
    expect(twin.find((device) => device.model === 'pc')?.host?.uses).toEqual(['internet', newPrinter.id]);
    const alone = duplicate(base, new Set([pc.id]), { x: 0, y: 1500 });
    expect(find(alone.plan, alone.ids[0])?.host?.uses).toEqual(['internet', printer]);
  });

  it('gives a copied router networks of its own, of the same size, and rules that match', () => {
    let { plan } = add(EMPTY, 'firewall', 2);
    plan = wire(plan, 'd1', 'd2').plan;
    plan = setInterface(plan, 'd1', gatewayAt('10.20.0.0', 23, 'vlan:20'));
    plan = setInterface(plan, 'd1', { key: 'port:wan1', address: { mode: 'static', ip: '203.0.113.77', prefix: 24 }, outside: true });
    plan = patchBox(plan, 'd1', { rules: [{ from: '10.20.0.0/23', to: 'any', app: 'any', allow: true }] });
    const copy = duplicate(plan, new Set(['d1']), { x: 0, y: 500 });
    sound(copy.plan);
    const [id] = copy.ids;
    const twenty = leg(copy.plan, id, 'vlan:20')!;
    expect(twenty.address).toMatchObject({ mode: 'static', prefix: 23 });
    expect(box(copy.plan, id).rules[0].from).toBe(networksOf(copy.plan).find((entry) => entry.device.id === id && entry.key === 'vlan:20')?.cidr);
    expect(leg(copy.plan, id, 'port:wan1')).toEqual({ key: 'port:wan1', address: { mode: 'dhcp' }, outside: true });
    // The line to the other router was not copied, so its port is an ordinary one again.
    expect(leg(copy.plan, id, 'port:s1')).toBeUndefined();
    expect(modeSetting(find(copy.plan, id)!, 's1')).toBe('auto');
    const both = duplicate(plan, new Set(['d1', 'd2']), { x: 0, y: 500 });
    sound(both.plan);
    expect(leg(both.plan, both.ids[0], 'port:s1')?.address).toMatchObject({ ip: '10.255.0.5' });
  });

  it('gives a copied machine an address of its own', () => {
    const { plan } = add(EMPTY, 'pc');
    const fixed = patchHost(plan, 'd1', { addressing: { mode: 'static', ip: '192.168.1.9', prefix: 24, gateway: '192.168.1.1', dns: '' } });
    expect(find(duplicate(fixed, new Set(['d1']), { x: 200, y: 0 }).plan, 'd2')?.host?.addressing).toEqual({ mode: 'dhcp' });
  });

  it('copies a whole department, plugged in and working', () => {
    const base = department(EMPTY, { vlan: 20, pcs: 5, laptops: 3, phones: 2 });
    const copy = duplicateArea(base.plan, base.area);
    tidy(copy.plan);
    expect(membersOf(copy.plan, copy.id)).toHaveLength(membersOf(base.plan, base.area).length);
    expect(textOf(copy.plan.areas[1].name)).toEqual(L('Sales (copy)', 'Sales (bản sao)'));
    for (const pc of ofModel(copy.plan, 'pc', copy.id)) expect(vlanAt(copy.plan, pc.id)).toBe(20);
    well(copy.plan);
  });
});

it('finds whose MAC address it is', () => {
  const { plan } = add(EMPTY, 'pc', 300);
  expect(byMac(plan, macOf('d300'))?.id).toBe('d300');
  expect(macOf('d300')).toBe('02:4e:53:00:01:2c');
});

it('always finds room', () => {
  const { plan } = add(EMPTY, 'pc', 30);
  const corner = freeRoom(plan, 5000, 300);
  expect(plan.devices.every((device) => !inside({ ...corner, width: 5000, height: 300 }, device))).toBe(true);
});

// --- Builders ------------------------------------------------------------------------------------

describe('addDepartment', () => {
  it('starts from nothing', () => {
    const { plan, area } = department(EMPTY);
    tidy(plan);
    expect(joined(plan, only(plan, 'internet').id, only(plan, 'router').id)).toBe(true);
    expect(switchesIn(plan, area).map((device) => device.model)).toEqual(['switch-24']);
    expect(only(plan, 'ap', area).box?.ssids).toEqual([{ name: 'Sales', vlan: 1 }]);
    const printer = only(plan, 'printer').id;
    for (const device of [...ofModel(plan, 'pc'), ...ofModel(plan, 'laptop')]) expect(device.host?.uses).toEqual(['internet', printer]);
    well(plan);
  });

  it.each<[string, Partial<DepartmentSpec>, ModelId[]]>([
    ['nobody', nobody, ['switch-8']],
    ['one person', { ...nobody, pcs: 1 }, ['switch-8']],
    ['seven without power', { ...nobody, pcs: 7 }, ['switch-8']],
    ['one phone', { ...nobody, phones: 1 }, ['switch-24']],
    ['eight', { ...nobody, pcs: 8 }, ['switch-24']],
    ['47', { ...nobody, pcs: 47 }, ['switch-48']],
    ['48', { ...nobody, pcs: 48 }, ['switch-48']],
    ['49', { ...nobody, pcs: 49 }, ['switch-48', 'switch-24']],
    ['200', { ...nobody, pcs: 200 }, ['switch-48', 'switch-48', 'switch-48', 'switch-48', 'switch-24']],
    ['many phones', { ...nobody, phones: 90 }, ['switch-48', 'switch-48']],
    ['many cameras', { ...nobody, cameras: 60 }, ['switch-48', 'switch-24']],
  ])('buys the right switches for %s', (_name, spec, models) => {
    for (const vlan of [null, 20]) {
      const { plan, area } = department(EMPTY, { ...spec, vlan });
      tidy(plan);
      expect(switchesIn(plan, area).map((device) => device.model)).toEqual(models);
      const people = ['pc', 'phone', 'camera'].flatMap((model) => ofModel(plan, model as ModelId, area));
      expect(people).toHaveLength((spec.pcs ?? 0) + (spec.phones ?? 0) + (spec.cameras ?? 0));
      expect(new Set(people.map((device) => vlanAt(plan, device.id))).size).toBeLessThanOrEqual(1);
      if (people.length > 0) expect(vlanAt(plan, people[0].id)).toBe(vlan ?? 'auto');
    }
  });

  it('works with 200 people, and with a floor full of radios', () => {
    well(department(EMPTY, { pcs: 200, laptops: 0, vlan: 20 }).plan);
    const radios = department(EMPTY, { ...nobody, laptops: 70, mobiles: 50 }).plan;
    tidy(radios);
    expect(ofModel(radios, 'ap')).toHaveLength(5);
    well(radios);
  });

  it('puts everybody into the VLAN and tells the router about it', () => {
    const { plan, area } = department(EMPTY, { vlan: 30, phones: 2, cameras: 1, servers: 1 });
    expect(plan.areas[0].vlan).toBe(30);
    for (const device of membersOf(plan, area)) if (device.host && cablesOf(plan, device.id).length > 0) expect(vlanAt(plan, device.id)).toBe(30);
    expect(only(plan, 'ap').box?.ssids[0].vlan).toBe(30);
    expect(leg(plan, only(plan, 'router').id, 'vlan:30')).toEqual(gatewayIn('192.168.30', 'vlan:30'));
    const server = only(plan, 'server').id;
    for (const device of [...ofModel(plan, 'phone'), ...ofModel(plan, 'camera')]) expect(device.host?.uses).toEqual([server]);
    well(plan);
  });

  it('makes the network large enough for a crowd', () => {
    const { plan } = department(EMPTY, { ...nobody, pcs: 600, vlan: 40 });
    tidy(plan);
    const wide = leg(plan, only(plan, 'router').id, 'vlan:40')!;
    expect(wide.address).toMatchObject({ ip: '10.40.0.1', prefix: 22 });
    // Without a VLAN the network of the router itself grows, as long as nobody is in the way.
    const grown = department(EMPTY, { ...nobody, pcs: 300 }).plan;
    tidy(grown);
    const { first, last } = leg(grown, only(grown, 'router').id, 'vlan:1')!.dhcp!;
    expect(parseIp(last)! - parseIp(first)! + 1).toBeGreaterThanOrEqual(300);
  });

  it('says so when a network cannot grow', () => {
    const first = department(EMPTY, { ...nobody, pcs: 200 }).plan;
    const crowded = giveVlan(giveVlan(first, only(first, 'router').id, 2), only(first, 'router').id, 3);
    expect(refused(addDepartment(giveVlan(crowded, only(first, 'router').id, 4), { ...usualDepartment, name: 'More', pcs: 400, printers: 0, laptops: 0 }))).toMatch(/too few addresses/);
  });

  it('goes on for as long as somebody likes, with core switches where ports run out', () => {
    let plan = EMPTY;
    for (let index = 0; index < 14; index += 1) plan = department(plan, { name: `Team ${index + 1}`, vlan: freeVlan(plan), pcs: 4, laptops: 1, printers: 1 }).plan;
    tidy(plan);
    expect(ofModel(plan, 'router')).toHaveLength(1);
    expect(ofModel(plan, 'l3-switch').map((device) => textOf(device.name).en)).toEqual(['Core switch']);
    expect(plan.areas.map((area) => area.vlan)).toEqual(Array.from({ length: 14 }, (_, index) => (index + 1) * 10));
    well(plan);
  });

  it('prefers a core switch that is there', () => {
    const base = department(EMPTY).plan;
    const core = add(base, 'l3-switch', 1, null, -400);
    const plan = wire(core.plan, only(base, 'router').id, core.ids[0]).plan;
    const next = department(plan, { name: 'More', vlan: 20 });
    expect(switchesIn(next.plan, next.area).every((device) => joined(next.plan, device.id, core.ids[0]))).toBe(true);
    well(next.plan);
  });

  it('moves a cable when the router has no port left', () => {
    let plan = department(EMPTY, { pcs: 2, laptops: 0 }).plan;
    const router = only(plan, 'router').id;
    while (freeLanPorts(plan, find(plan, router)!).some((port) => port.media === 'copper')) {
      const pc = add(plan, 'pc', 1, null, 3000 + plan.counter * 200);
      plan = wire(pc.plan, pc.ids[0], router).plan;
    }
    for (let index = 0; index < 4; index += 1) plan = department(plan, { name: `Team ${index}`, vlan: freeVlan(plan) }).plan;
    sound(plan);
    expect(ofModel(plan, 'l3-switch')).toHaveLength(1);
    well(plan);
  });

  it('plugs into the box that was asked for', () => {
    const base = department(EMPTY, { pcs: 3, laptops: 0 });
    const [hub] = switchesIn(base.plan);
    const next = department(base.plan, { name: 'Annex', uplink: hub.id, vlan: 20, pcs: 60, laptops: 0 });
    tidy(next.plan);
    expect(joined(next.plan, switchesIn(next.plan, next.area)[0].id, hub.id)).toBe(true);
    well(next.plan);
    const lonely = add(next.plan, 'switch-24', 1, null, -900);
    well(department(lonely.plan, { name: 'Attic', uplink: lonely.ids[0], vlan: 30 }).plan);
  });

  it('refuses in plain words', () => {
    const { plan } = add(add(EMPTY, 'pc').plan, 'internet');
    const ask = (from: Plan, spec: Partial<DepartmentSpec>) => refused(addDepartment(from, { ...usualDepartment, name: 'X', ...spec }));
    expect(ask(plan, { uplink: 'd1' })).toMatch(/only be plugged into/);
    expect(ask(plan, { uplink: 'd2' })).toMatch(/only be plugged into/);
    expect(ask(plan, { uplink: 'gone' })).toMatch(/only be plugged into/);
    expect(ask(EMPTY, { vlan: 5000 })).toMatch(/between 1 and 4094/);
    expect(ask(EMPTY, { usesServers: true })).toMatch(/no server yet/);
    expect(ask(EMPTY, { pcs: MAX_DEVICES + 1 })).toMatch(/more than 5000/);
    const hub = add(EMPTY, 'switch-8');
    const full = connectAll(add(hub.plan, 'pc', 8, null, 300).plan, ofModel(add(hub.plan, 'pc', 8, null, 300).plan, 'pc').map((device) => device.id), hub.ids[0]).plan;
    expect(ask(full, { uplink: hub.ids[0] })).toMatch(/is taken/);
  });

  it('survives whatever a form hands over', () => {
    const { plan } = department(EMPTY, { name: '  ', pcs: NaN, laptops: -3, mobiles: 1.9, phones: Infinity });
    tidy(plan);
    expect(ofModel(plan, 'mobile')).toHaveLength(1);
    expect(plan.devices.filter((device) => device.host)).toHaveLength(2);
    expect(textOf(plan.areas[0].name).en).toBe('New department');
  });

  it('keeps the Wi-Fi of two departments of the same name apart', () => {
    const { plan } = department(department(EMPTY, { vlan: 10 }).plan, { vlan: 20 });
    expect(ofModel(plan, 'ap').map((device) => device.box?.ssids[0])).toEqual([{ name: 'Sales', vlan: 10 }, { name: 'Sales 2', vlan: 20 }]);
    tidy(plan);
    well(plan);
  });

  it('opens a firewall for people and servers, and for nobody else', () => {
    const base = add(add(EMPTY, 'internet').plan, 'firewall', 1, null, 150);
    const start = wire(base.plan, 'd1', 'd2').plan;
    const machines = department(start, { ...nobody, name: 'Servers', vlan: 50, servers: 1 }).plan;
    const sales = department(machines, { name: 'Sales', vlan: 10, usesServers: true, phones: 1 });
    const { plan } = department(sales.plan, { name: 'Lab', vlan: 20 });
    expect(box(plan, 'd2').rules).toEqual([
      { from: 'any', to: 'internet', app: 'any', allow: true },
      { from: '192.168.10.0/24', to: '192.168.50.0/24', app: 'any', allow: true },
      { from: 'any', to: 'any', app: 'any', allow: false },
    ]);
    const studio = well(plan);
    const server = studio.addressOf(only(plan, 'server').id)!;
    const [stranger] = ofModel(plan, 'pc', plan.areas[2].id);
    studio.ping(stranger.id, server);
    studio.advance(15_000);
    expect(studio.pings.at(-1)?.state).toBe('lost');
  });
});

describe('freeVlan', () => {
  it('takes the first round number that nobody uses for anything', () => {
    expect(freeVlan(EMPTY)).toBe(10);
    let { plan } = add(add(add(EMPTY, 'switch-24').plan, 'router').plan, 'ap');
    plan = addArea(plan, { name: 'A', color: '#ffffff', vlan: 10, x: 0, y: 0 }).plan;
    plan = setPortMode(plan, 'd1:3', 20);
    plan = giveVlan(plan, 'd2', 30);
    plan = patchBox(plan, 'd3', { ssids: [{ name: 'X', vlan: 40 }] });
    expect(freeVlan(plan)).toBe(50);
  });
});

describe('branches', () => {
  const base = department(department(EMPTY, { ...nobody, name: 'Servers', vlan: 50, servers: 1 }).plan, { vlan: 10 }).plan;
  const head = only(base, 'router').id;
  const server = only(base, 'server').id;

  it('joins one by VPN', () => {
    const { plan, area } = branch(base, { head, laptops: 2, phones: 1, usesServers: true });
    tidy(plan);
    const router = only(plan, 'router', area).id;
    expect(leg(plan, router, 'vlan:1')?.address).toMatchObject({ ip: '192.168.2.1' });
    expect(box(plan, router).tunnels).toEqual([{ peer: head, networks: ['192.168.1.0/24', '192.168.50.0/24', '192.168.10.0/24'] }]);
    expect(box(plan, head).tunnels).toEqual([{ peer: router, networks: ['192.168.2.0/24'] }]);
    for (const pc of ofModel(plan, 'pc', area)) expect(pc.host?.uses).toEqual(['internet', server]);
    well(plan);
  });

  it('joins one by a line of its own', () => {
    const { plan, area } = branch(base, { head, link: 'line', usesServers: true });
    tidy(plan);
    const router = only(plan, 'router', area).id;
    const line = cablesOf(plan, head).find((cable) => deviceOf(farPort(cable, head)) === router)!;
    expect(line.media).toBe('fibre');
    expect(cablesOf(plan, router).every((cable) => find(plan, deviceOf(farPort(cable, router)))?.model !== 'internet')).toBe(true);
    well(plan);
  });

  it('lets branches reach each other over head office, and later departments too', () => {
    let plan = branch(base, { head, name: 'North' }).plan;
    plan = branch(plan, { head, name: 'South' }).plan;
    plan = branch(plan, { head, name: 'West', link: 'line' }).plan;
    plan = department(plan, { name: 'Late', vlan: 60 }).plan;
    tidy(plan);
    const [north, south, west] = plan.areas.slice(2, 5).map((area) => only(plan, 'router', area.id).id);
    expect(box(plan, north).tunnels).toHaveLength(1);
    expect(box(plan, north).tunnels[0].networks).toEqual(expect.arrayContaining(['192.168.3.0/24', '192.168.4.0/24', '192.168.60.0/24']));
    const studio = well(plan);
    const someone = (router: string) => ofModel(plan, 'pc', find(plan, router)!.area!)[0].id;
    for (const [from, to] of [[north, south], [south, west], [west, north]]) studio.ping(someone(from), studio.addressOf(someone(to))!);
    studio.advance(20_000);
    expect(studio.pings.map((ping) => ping.state)).toEqual(['ok', 'ok', 'ok']);
  });

  it('gets through a firewall at head office, both ways, but not to the guests', () => {
    const start = wire(add(add(EMPTY, 'internet').plan, 'firewall', 1, null, 150).plan, 'd1', 'd2').plan;
    const guests = department(start, { name: 'Guests', vlan: 90, pcs: 1, laptops: 0, printers: 0 });
    const closed = patchBox(guests.plan, 'd2', { rules: [{ from: '192.168.90.0/24', to: 'internet', app: 'any', allow: true }, { from: '192.168.90.0/24', to: 'any', app: 'any', allow: false }, ...box(guests.plan, 'd2').rules] });
    const machines = department(closed, { ...nobody, name: 'Servers', vlan: 50, servers: 1 }).plan;
    for (const link of ['vpn', 'line'] as const) {
      const { plan, area } = branch(machines, { head: 'd2', link, usesServers: true });
      const studio = well(plan);
      const [clerk] = ofModel(plan, 'pc', area);
      studio.ping(ofModel(plan, 'pc', guests.area)[0].id, studio.addressOf(clerk.id)!);
      studio.advance(15_000);
      expect(studio.pings.at(-1)?.state, link).toBe('lost');
    }
  });

  it('frees a port at head office when it has to', () => {
    let plan = base;
    while (freeLanPorts(plan, find(plan, head)!).length > 0) {
      const pc = add(plan, freeLanPorts(plan, find(plan, head)!)[0].media === 'copper' ? 'pc' : 'switch-24', 1, null, 3000 + plan.counter * 200);
      plan = wire(pc.plan, pc.ids[0], head).plan;
    }
    const { plan: next, area } = branch(plan, { head, link: 'line' });
    sound(next);
    expect(joined(next, head, only(next, 'router', area).id)).toBe(true);
    expect(next.cables.length).toBeGreaterThan(plan.cables.length);
    well(next);
  });

  it('refuses in plain words', () => {
    const ask = (from: Plan, spec: Partial<BranchSpec> & { head: string }) => refused(addBranch(from, { name: 'X', pcs: 1, laptops: 0, phones: 0, link: 'vpn', usesServers: false, ...spec }));
    expect(ask(base, { head: server })).toMatch(/needs a router or a firewall/);
    expect(ask(add(EMPTY, 'wifi-router').plan, { head: 'd1', link: 'line' })).toMatch(/no port for a line/);
    expect(ask(add(EMPTY, 'router').plan, { head: 'd1', usesServers: true })).toMatch(/no server yet/);
  });
});

describe('joinByVpn', () => {
  const two = branch(department(EMPTY, { pcs: 2, laptops: 0 }).plan, { head: 'd2' });
  const other = only(two.plan, 'router', two.area).id;
  const bare = patchBox(patchBox(two.plan, 'd2', { tunnels: [] }), other, { tunnels: [] });

  it('sets up both ends, and only once', () => {
    const once = joinByVpn(bare, 'd2', other);
    expect(box(once, 'd2').tunnels).toEqual([{ peer: other, networks: ['192.168.2.0/24'] }]);
    expect(box(once, other).tunnels).toEqual([{ peer: 'd2', networks: ['192.168.1.0/24'] }]);
    expect(joinByVpn(once, 'd2', other)).toBe(once);
    expect(joinByVpn(once, other, 'd2')).toBe(once);
  });

  it('leaves out networks that exist on both sides, and picks them up once they are different', () => {
    const same = setInterface(bare, other, gatewayIn('192.168.1', 'vlan:1'));
    const clash = joinByVpn(same, 'd2', other);
    expect(box(clash, 'd2').tunnels).toEqual([{ peer: other, networks: [] }]);
    const moved = joinByVpn(setInterface(clash, other, gatewayIn('192.168.7', 'vlan:1')), 'd2', other);
    expect(box(moved, 'd2').tunnels).toEqual([{ peer: other, networks: ['192.168.7.0/24'] }]);
    expect(box(moved, other).tunnels).toEqual([{ peer: 'd2', networks: ['192.168.1.0/24'] }]);
  });

  it('goes straight from now on where it went over head office before', () => {
    const three = branch(two.plan, { head: 'd2', name: 'Third' });
    const third = only(three.plan, 'router', three.area).id;
    expect(box(three.plan, other).tunnels[0].networks).toContain('192.168.3.0/24');
    const mesh = joinByVpn(three.plan, other, third);
    expect(box(mesh, other).tunnels).toEqual([{ peer: 'd2', networks: ['192.168.1.0/24'] }, { peer: third, networks: ['192.168.3.0/24'] }]);
    well(mesh);
  });

  it('does nothing where there is nothing to join', () => {
    expect(joinByVpn(two.plan, 'd2', 'd2')).toBe(two.plan);
    expect(joinByVpn(two.plan, 'd2', 'd1')).toBe(two.plan);
    const line = branch(two.plan, { head: 'd2', link: 'line' });
    expect(joinByVpn(line.plan, 'd2', only(line.plan, 'router', line.area).id)).toBe(line.plan);
  });
});

// --- Templates --------------------------------------------------------------------------------------

describe('templates', () => {
  it('have different ids and names, and a sentence about each', () => {
    expect(TEMPLATES.map((template) => template.id)).toEqual(['empty', 'home', 'small-office', 'company', 'branches', 'campus', 'enterprise']);
    for (const { name, what } of TEMPLATES) for (const text of [name.en, name.vi, what.en, what.vi]) expect(text.length).toBeGreaterThan(5);
    expect(TEMPLATES[0].build()).toBe(EMPTY);
  });

  it.each(TEMPLATES.filter((template) => template.id !== 'empty').map((template) => [template.id, template] as const))('%s is tidy and comes up well', (_id, template) => {
    const plan = template.build();
    tidy(plan);
    expect(textOf(plan.name)).toEqual(template.name);
    // The same every time: an exercise that begins with a template can rely on its ids.
    expect(template.build()).toEqual(plan);
    well(plan);
  });

  const build = (id: string) => TEMPLATES.find((template) => template.id === id)!.build();

  it('enterprise is as large as it says', () => {
    expect(build('enterprise').devices.filter((device) => device.host).length).toBeGreaterThan(300);
  });

  it('company keeps its guests out of everything but the internet', () => {
    const plan = build('company');
    const studio = well(plan);
    const area = (name: string) => plan.areas.find((entry) => textOf(entry.name).en === name)!.id;
    const [guest] = ofModel(plan, 'laptop', area('Guests'));
    const [seller] = ofModel(plan, 'pc', area('Sales'));
    for (const target of [ofModel(plan, 'server')[0], seller]) studio.ping(guest.id, studio.addressOf(target.id)!);
    studio.ping(seller.id, studio.addressOf(ofModel(plan, 'server')[0].id)!);
    studio.advance(15_000);
    expect(studio.pings.map((ping) => ping.state)).toEqual(['lost', 'lost', 'ok']);
  });

  it('campus survives the loss of either core switch', () => {
    const plan = build('campus');
    for (const core of ofModel(plan, 'l3-switch')) {
      const studio = well(plan);
      studio.apply(patchDevice(plan, core.id, { on: false }));
      studio.advance(60_000);
      expect(failing(studio), textOf(core.name).en).toEqual([]);
      expect(studio.storming).toBe(false);
    }
  });
});

// --- Files --------------------------------------------------------------------------------------------

describe('files', () => {
  const plan = TEMPLATES.find((template) => template.id === 'branches')!.build();
  /** A copy of the file with one thing changed. */
  const but = (change: (file: Plan & Record<string, unknown>) => void): unknown => {
    const file = JSON.parse(writePlan(plan)) as Plan & Record<string, unknown>;
    change(file);
    return file;
  };
  const boxed = (file: Plan) => file.devices.find((device) => device.model === 'router')!.box!;
  const hosted = (file: Plan) => file.devices.find((device) => device.host)!.host!;

  it('come back as they were, as text or as an object', () => {
    expect(readPlan(writePlan(plan))).toEqual(plan);
    expect(readPlan(JSON.parse(writePlan(plan)))).toEqual(plan);
    expect(readPlan(writePlan(EMPTY))).toEqual(EMPTY);
    expect(writePlan(plan).split('\n').length).toBeGreaterThan(100);
  });

  it('lose whatever does not belong in them', () => {
    const more = but((file) => {
      file.extra = '<script>';
      Object.assign(file.devices[0], { onclick: 'x', box: {} });
      Object.assign(file.cables[0], { id: 'wrong', color: 'red' });
      Object.assign(boxed(file), { admin: true });
    });
    expect(readPlan(more)).toEqual(plan);
  });

  it.each<[string, unknown]>([
    ['nothing', undefined],
    ['null', null],
    ['a number', 7],
    ['a list', []],
    ['an empty object', {}],
    ['text that is no JSON', '{"version": 1,'],
    ['empty text', ''],
    ['another version', but((file) => Object.assign(file, { version: 2 }))],
    ['no devices', but((file) => Object.assign(file, { devices: undefined }))],
    ['devices that are no list', but((file) => Object.assign(file, { devices: { length: 3 } }))],
    ['a counter that would give out an id twice', but((file) => { file.counter = 3; })],
    ['an unknown model', but((file) => Object.assign(file.devices[1], { model: 'toaster' }))],
    ['a model from the prototype', but((file) => Object.assign(file.devices[1], { model: 'constructor' }))],
    ['an id twice', but((file) => { file.devices[1].id = file.devices[0].id; })],
    ['two ids with the same number', but((file) => { file.devices[0].id = `x${file.devices[1].id.slice(1)}`; })],
    ['an id with a colon', but((file) => { file.devices[0].id = 'd:1'; })],
    ['a place that is no number', but((file) => Object.assign(file.devices[0], { x: null }))],
    ['a place beyond everything', but((file) => { file.devices[0].x = 1e300; })],
    ['an area that is not there', but((file) => { file.devices[0].area = 'a999'; })],
    ['a name without end', but((file) => { file.devices[0].name = 'x'.repeat(5000); })],
    ['a name in one language', but((file) => Object.assign(file.devices[0], { name: { en: 'x' } }))],
    ['power that is a word', but((file) => Object.assign(file.devices[0], { on: 'yes' }))],
    ['a box without settings', but((file) => { delete file.devices[1].box; })],
    ['a port that the model does not have', but((file) => { boxed(file).ports.wan9 = 'auto'; })],
    ['a VLAN beyond 4094', but((file) => { boxed(file).ports['1'] = 4095; })],
    ['a VLAN and a half', but((file) => { boxed(file).ports['1'] = 1.5; })],
    ['an unknown port mode', but((file) => Object.assign(boxed(file).ports, { 1: 'hybrid' }))],
    ['an interface on no port', but((file) => { boxed(file).interfaces[0].key = 'port:x'; })],
    ['an interface with a strange VLAN', but((file) => { boxed(file).interfaces[0].key = 'vlan:010' as 'vlan:10'; })],
    ['an interface twice', but((file) => { boxed(file).interfaces.push(boxed(file).interfaces[0]); })],
    ['an address that is none', but((file) => { boxed(file).interfaces[0].address = { mode: 'static', ip: '300.1.1.1', prefix: 24 }; })],
    ['a prefix that is none', but((file) => { boxed(file).interfaces[0].address = { mode: 'static', ip: '10.1.1.1', prefix: 33 }; })],
    ['a DHCP range that is none', but((file) => { boxed(file).interfaces[0].dhcp = { first: 'a', last: 'b', dns: '' }; })],
    ['a route to nowhere', but((file) => { boxed(file).routes = [{ to: 'home', via: '10.0.0.1' }]; })],
    ['a rule about nothing', but((file) => { boxed(file).rules = [{ from: 'everybody', to: 'any', app: 'any', allow: true }]; })],
    ['a rule for an unknown app', but((file) => Object.assign(boxed(file), { rules: [{ from: 'any', to: 'any', app: 'games', allow: true }] }))],
    ['a tunnel to a stranger', but((file) => { boxed(file).tunnels = [{ peer: 'd9999', networks: [] }]; })],
    ['a tunnel to a computer', but((file) => { boxed(file).tunnels = [{ peer: file.devices.find((device) => device.host)!.id, networks: [] }]; })],
    ['a Wi-Fi without a name', but((file) => { boxed(file).ssids = [{ name: '', vlan: 1 }]; })],
    ['a use of a stranger', but((file) => { hosted(file).uses = ['d9999']; })],
    ['a use twice', but((file) => { hosted(file).uses = ['internet', 'internet']; })],
    ['an address without a mode', but((file) => Object.assign(hosted(file), { addressing: {} }))],
    ['a colour that is more than a colour', but((file) => { file.areas[0].color = 'url(x)'; })],
    ['a cable to nowhere', but((file) => { file.cables[0].a = 'd9999:1'; })],
    ['a cable into a port that is not there', but((file) => { file.cables[0].a = `${deviceOf(file.cables[0].a)}:99` as PortRef; })],
    ['two cables in one port', but((file) => { file.cables.push({ ...file.cables[0], b: 'd1:8' }); })],
    ['a cable of the wrong kind', but((file) => { file.cables[0].media = file.cables[0].media === 'fibre' ? 'copper' : 'fibre'; })],
    ['a cable made of air', but((file) => { file.cables[0].media = 'air'; })],
    ['too many devices', { ...EMPTY, counter: 6000, devices: add(EMPTY, 'pc', MAX_DEVICES + 1).plan.devices }],
  ])('are refused with %s', (_what, value) => {
    expect(readPlan(value)).toBeNull();
  });

  it('never throw, not even at an object that does', () => {
    const trap = new Proxy({}, { get: () => { throw new Error('trap'); } });
    expect(readPlan(trap)).toBeNull();
    const circle: Record<string, unknown> = { version: 1 };
    circle.devices = [circle];
    expect(readPlan(circle)).toBeNull();
  });

  it('may hold as many devices as the limit says', () => {
    const { plan: many } = add(EMPTY, 'pc', MAX_DEVICES);
    expect(readPlan(writePlan(many))).toEqual(many);
  });

  it('keep a machine with an address typed in by hand and no gateway', () => {
    const typed = patchHost(add(EMPTY, 'pc').plan, 'd1', { addressing: { mode: 'static', ip: '10.0.0.5', prefix: 8, gateway: '', dns: '' } });
    expect(readPlan(writePlan(typed))).toEqual(typed);
  });
});

it('has a model for every machine the builders use', () => {
  expect(CATALOG['l3-switch'].ports.length).toBe(32);
});
