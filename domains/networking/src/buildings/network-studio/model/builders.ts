import { L, type LocalizedText } from '@techverse/i18n';
import { contains, parseCidr, parseIp, subnetInfo, type Cidr } from '../../../sim/addr';
import { AREA_COLORS, CATALOG, NATIVE_VLAN, vlanColor, type ModelId, type PortSpec } from './catalog';
import {
  addArea,
  addDevices,
  allBounds,
  boundsOf,
  connect,
  connectDevices,
  freeLanPorts,
  freeRoom,
  isVlan,
  patchBox,
  PITCH,
  rows,
  setInterface,
  setPortMode,
  unplug,
  type Attempt,
  type Point,
} from './edits';
import { MAX_DEVICES, MAX_TEXT } from './file';
import {
  cidrOf,
  deviceOf,
  farPort,
  find,
  freeBlock,
  gatewayAt,
  modelOf,
  modeSetting,
  networksOf,
  overlap,
  portName,
  textOf,
  type Cable,
  type Device,
  type Interface,
  type InterfaceKey,
  type Name,
  type Plan,
  type PortRef,
  type Rule,
} from './plan';

/** Whole departments and branches in one go, set up the way a careful colleague would. Afterwards they are ordinary devices, and everything can be changed by hand. */

export interface DepartmentSpec {
  name: Name;
  /** null: no VLAN of its own. */
  vlan: number | null;
  color?: string;
  pcs: number;
  laptops: number;
  mobiles: number;
  phones: number;
  printers: number;
  cameras: number;
  servers: number;
  /** An access point even when nobody has come with a laptop yet. */
  wifi: boolean;
  /** The box to plug its switches into, or `auto` to look for one, adding a core switch when ports run out. */
  uplink: string;
  /** Its people also work with the servers of the company. */
  usesServers: boolean;
}

export interface BranchSpec {
  name: Name;
  pcs: number;
  laptops: number;
  phones: number;
  /** `vpn`: a tunnel through the internet. `line`: a fibre of its own to head office. */
  link: 'vpn' | 'line';
  /** The router or firewall of head office. */
  head: string;
  usesServers: boolean;
}

export type Built = { plan: Plan; /** The new area. */ area: string } | { refusal: LocalizedText };

export const usualDepartment: Omit<DepartmentSpec, 'name'> = { vlan: null, pcs: 6, laptops: 2, mobiles: 0, phones: 0, printers: 1, cameras: 0, servers: 0, wifi: false, uplink: 'auto', usesServers: false };

type Refused = { refusal: LocalizedText };
type Step = { plan: Plan } | Refused;

const nameOf = (plan: Plan, id: string): LocalizedText => textOf(find(plan, id)?.name ?? id);

// --- Finding the way through a design ----------------------------------------------------------

const isGate = (device: Device): boolean => modelOf(device).wan !== undefined;
/** Fresh core switches have no address yet. Until somebody gives them one they are plain switches. */
const isRouting = (device: Device): boolean => isGate(device) || (modelOf(device).routes === true && (device.box?.interfaces.length ?? 0) > 0);
const isSwitch = (device: Device): boolean => device.box !== undefined && !isGate(device) && device.model !== 'ap';

interface Wiring {
  devices: Map<string, Device>;
  cables: Map<string, Cable[]>;
}

/** The same design, quicker to walk through. */
function wiringOf(plan: Plan): Wiring {
  const cables = new Map<string, Cable[]>(plan.devices.map((device) => [device.id, []]));
  for (const cable of plan.cables) for (const port of [cable.a, cable.b]) cables.get(deviceOf(port))?.push(cable);
  return { devices: new Map(plan.devices.map((device) => [device.id, device])), cables };
}

/** What a port lets through, with `auto` decided. */
function laneOf(device: Device, port: string, peer: Device, peerPort: string): 'trunk' | 'routed' | number {
  const mode = modeSetting(device, port);
  if (mode !== 'auto') return mode;
  const other = peer.box ? modeSetting(peer, peerPort) : undefined;
  return other === 'auto' || other === 'trunk' ? 'trunk' : NATIVE_VLAN;
}

/** The boxes that can be reached, the nearest first, over those cables that `passes` agrees to. */
function walk({ devices, cables }: Wiring, from: string, passes: (near: Device, nearPort: string, far: Device, farPort: string) => boolean): Device[] {
  const start = devices.get(from);
  if (!start) return [];
  const found = new Set([start]);
  // A set may grow while it is walked through, and this walk counts on it.
  for (const near of found) {
    for (const cable of cables.get(near.id) ?? []) {
      const there = farPort(cable, near.id);
      const far = devices.get(deviceOf(there));
      const here = cable.a === there ? cable.b : cable.a;
      if (far?.box && !found.has(far) && passes(near, portName(here), far, portName(there))) found.add(far);
    }
  }
  return [...found];
}

/** Everything that is one piece for the switches, or for one VLAN: up to the first port with an address of its own. */
function segment(wiring: Wiring, from: string, vlan: number | null): Device[] {
  return walk(wiring, from, (near, nearPort, far, theirs) =>
    [laneOf(near, nearPort, far, theirs), laneOf(far, theirs, near, nearPort)].every((lane) => lane !== 'routed' && (vlan === null || lane === 'trunk' || lane === vlan)),
  );
}

const isOutside = (device: Device, port: string): boolean => device.box?.interfaces.some((entry) => entry.key === `port:${port}` && entry.outside) === true;

/** All boxes of a company in one place or on its own lines, however many routers are in between. The street and the tunnels do not count. */
const siteOf = (wiring: Wiring, from: string): Device[] => walk(wiring, from, (near, nearPort, far, theirs) => !isOutside(near, nearPort) && !isOutside(far, theirs));

/** The networks that somebody at this site has an address in, without the small ones between two routers. */
function networksAt(site: readonly Device[]): string[] {
  const legs = site.flatMap((device) => device.box?.interfaces ?? []);
  return [...new Set(legs.flatMap(({ address, outside }) => (address.mode === 'static' && !outside && address.prefix < 30 ? [cidrOf(address.ip, address.prefix)] : [])))];
}

const cidr = (text: string): Cidr => parseCidr(text) ?? { network: 0, prefix: 32 };
const clash = (network: string, others: readonly string[]): boolean => others.some((other) => overlap(cidr(network), cidr(other)));

type Leg = { device: Device; leg: Interface };

/** Who answers for a VLAN here. Two routers may have an address in it, and then it is the one that hands out the others. */
function gatewayFor(around: readonly Device[], vlan: number): Leg | undefined {
  const legs = around.flatMap((device) => (device.box?.interfaces ?? []).flatMap((leg) => (leg.key === `vlan:${vlan}` ? [{ device, leg }] : [])));
  return legs.find(({ leg }) => leg.dhcp) ?? legs[0];
}

/** The VLAN and the switch of a machine with a cable. */
function socketOf({ devices, cables }: Wiring, id: string): { box: Device; vlan: number } | null {
  const [cable] = cables.get(id) ?? [];
  const port = cable && farPort(cable, id);
  const box = port && devices.get(deviceOf(port));
  if (!box?.box) return null;
  const mode = modeSetting(box, portName(port));
  if (mode === 'routed' || mode === 'trunk') return null;
  return { box, vlan: mode === 'auto' ? NATIVE_VLAN : mode };
}

/** The network a machine will get its address from. */
function homeOf(wiring: Wiring, id: string): { network: string; gateway: Device } | null {
  const socket = socketOf(wiring, id);
  const found = socket && gatewayFor(segment(wiring, socket.box.id, socket.vlan), socket.vlan);
  if (!found || found.leg.address.mode !== 'static') return null;
  return { network: cidrOf(found.leg.address.ip, found.leg.address.prefix), gateway: found.device };
}

// --- Cables --------------------------------------------------------------------------------------

const roomAt = (plan: Plan, id: string): number => {
  const device = find(plan, id);
  return device ? freeLanPorts(plan, device).length : 0;
};
const fibresAt = (plan: Plan, id: string): number => {
  const device = find(plan, id);
  return device ? freeLanPorts(plan, device).filter((port) => port.media === 'fibre').length : 0;
};

const otherMedia = (media: PortSpec['media']): PortSpec['media'] => (media === 'fibre' ? 'copper' : 'fibre');

/** A trunk from one box down to another. The sockets for people start at 1, so the way up takes the last one. */
function trunk(plan: Plan, upper: string, lower: string, prefer: PortSpec['media']): Attempt {
  const [above, below] = [find(plan, upper), find(plan, lower)];
  for (const media of [prefer, otherMedia(prefer)]) {
    const up = above && freeLanPorts(plan, above).find((port) => port.media === media);
    const down = below && freeLanPorts(plan, below).filter((port) => port.media === media).at(media === 'copper' ? -1 : 0);
    if (!up || !down) continue;
    const made = connect(plan, `${upper}:${up.name}`, `${lower}:${down.name}`);
    if ('refusal' in made) return made;
    // Whatever these ports were used for before, they carry everything now.
    return { ...made, plan: setPortMode(setPortMode(made.plan, made.cable.a, 'auto'), made.cable.b, 'auto') };
  }
  return { refusal: full(plan, upper) };
}

function full(plan: Plan, id: string): LocalizedText {
  const { en, vi } = nameOf(plan, id);
  return L(`Every port of ${en} is taken. Plug something out, or choose another device to connect to.`, `Mọi cổng của ${vi} đều đã có dây. Hãy rút bớt dây, hoặc chọn thiết bị khác để nối vào.`);
}

/** The place for one more device in the backbone, as near as possible to where it belongs. */
function slot(plan: Plan, at: Point): Point {
  const corner = freeRoom(plan, PITCH.x, PITCH.y, { x: at.x - PITCH.x / 2, y: at.y - PITCH.y / 2 });
  return { x: corner.x + PITCH.x / 2, y: corner.y + PITCH.y / 2 };
}
/** From one row of the backbone to the next: provider, router, core. */
const STOREY = 150;

/** The router of the house. Those inside an area belong to a branch. */
function mainRouter(plan: Plan): Device | undefined {
  const rank = (device: Device) => (device.area === null ? 0 : 2) + (device.model === 'wifi-router' ? 1 : 0);
  return plan.devices.filter(isGate).reduce<Device | undefined>((best, device) => (best && rank(best) <= rank(device) ? best : device), undefined);
}

/** Plugs a router into a provider, unless it has a way out already, over another router for instance. */
function ensureOnline(plan: Plan, router: string, direct = false): Step {
  const wiring = wiringOf(plan);
  const leadsOut = (device: Device) => (wiring.cables.get(device.id) ?? []).some((cable) => wiring.devices.get(deviceOf(farPort(cable, device.id)))?.model === 'internet');
  const self = wiring.devices.get(router);
  if (!self) return { plan };
  if (direct ? leadsOut(self) : walk(wiring, router, () => true).some(leadsOut)) return { plan };
  let next = plan;
  let line = plan.devices.find((device) => device.model === 'internet' && freeLanPorts(plan, device).some((port) => port.media === 'copper'))?.id;
  if (!line) {
    const made = addDevices(plan, { model: 'internet', at: [slot(plan, { x: self.x, y: self.y - STOREY })] });
    next = made.plan;
    line = made.ids[0];
  }
  return connectDevices(next, line, router);
}

/** A provider and a router: whatever of it is missing. */
function groundwork(plan: Plan): { plan: Plan; router: string } | Refused {
  let next = plan;
  let router = mainRouter(plan)?.id;
  if (!router) {
    let line = plan.devices.find((device) => device.model === 'internet');
    if (!line) {
      const boxes = [...allBounds(plan).values(), ...plan.devices.map(({ x, y }) => ({ x, y, width: 0, height: 0 }))];
      // Above everything that is there, with room for the router and a core switch.
      const at = boxes.length === 0 ? { x: 0, y: 0 } : { x: (Math.min(...boxes.map((box) => box.x)) + Math.max(...boxes.map((box) => box.x + box.width))) / 2, y: Math.min(...boxes.map((box) => box.y)) - 4 * STOREY };
      next = addDevices(plan, { model: 'internet', at: [at] }).plan;
      line = next.devices[next.devices.length - 1];
    }
    const made = addDevices(next, { model: 'router', at: [slot(next, { x: line.x, y: line.y + STOREY })] });
    next = made.plan;
    [router] = made.ids;
  }
  const out = ensureOnline(next, router);
  return 'refusal' in out ? out : { plan: out.plan, router };
}

/** A junction for other boxes: a core switch, or a large switch that stands alone and has no machines of its own beside it. */
function isCore({ devices, cables }: Wiring, device: Device): boolean {
  if (device.model === 'l3-switch') return true;
  if (!isSwitch(device) || device.model === 'switch-8' || device.area !== null) return false;
  return (cables.get(device.id) ?? []).every((cable) => {
    const far = devices.get(deviceOf(farPort(cable, device.id)));
    return !far?.host || far.area !== null;
  });
}

/** A cable of a router that may just as well hang on a switch below it: no line to another router, and not the way to a core switch. */
function movable(plan: Plan, router: string): Cable | undefined {
  const wiring = wiringOf(plan);
  const self = wiring.devices.get(router);
  if (!self) return undefined;
  const candidates = (wiring.cables.get(router) ?? []).filter((cable) => {
    const there = farPort(cable, router);
    const far = wiring.devices.get(deviceOf(there));
    const here = portName(cable.a === there ? cable.b : cable.a);
    return far !== undefined && modelOf(self).wan?.includes(here) !== true && modeSetting(self, here) !== 'routed' && far.model !== 'internet' && !isGate(far) && !isCore(wiring, far);
  });
  return candidates.find((cable) => wiring.devices.get(deviceOf(farPort(cable, router)))?.box) ?? candidates[0];
}

/** Hangs a cable on another box, into a port with the same settings. */
function rehang(plan: Plan, cable: Cable, from: string, to: string): Plan | null {
  const far = farPort(cable, from);
  const near = (cable.a === far ? cable.b : cable.a) as PortRef;
  const [old, target] = [find(plan, from), find(plan, to)];
  const free = target && freeLanPorts(plan, target).find((port) => port.media === cable.media);
  if (!old || !free) return null;
  const mode = modeSetting(old, portName(near));
  const made = connect(unplug(plan, cable.id), `${to}:${free.name}`, far);
  return 'refusal' in made ? null : setPortMode(setPortMode(made.plan, near, 'auto'), `${to}:${free.name}`, mode);
}

/** One more core switch under a router. When the router has no free port, something that hangs on it moves over. */
function addCore(plan: Plan, router: string): { plan: Plan; core: string } | Refused {
  const self = find(plan, router) as Device;
  const known = new Set(plan.devices.map((device) => textOf(device.name).en));
  let number = 1;
  while (known.has(number === 1 ? 'Core switch' : `Core switch ${number}`)) number += 1;
  const suffix = number === 1 ? '' : ` ${number}`;
  const made = addDevices(plan, { model: 'l3-switch', at: [slot(plan, { x: self.x, y: self.y + STOREY })], name: L(`Core switch${suffix}`, `Switch lõi${suffix}`) });
  const [core] = made.ids;
  let next = made.plan;
  if (roomAt(next, router) === 0) {
    const cable = movable(next, router);
    const moved = cable && rehang(next, cable, router, core);
    if (!moved) return { refusal: full(plan, router) };
    next = moved;
  }
  const linked = trunk(next, router, core, 'copper');
  return 'refusal' in linked ? linked : { plan: linked.plan, core };
}

/** Where to plug in so many switches. One port always stays free, for the day when a core switch has to go there. */
function roomFor(plan: Plan, router: string, wanted: number): { plan: Plan; uplink: string } | Refused {
  const wiring = wiringOf(plan);
  const cores = segment(wiring, router, null).filter((device) => isCore(wiring, device));
  const known = [...cores.map((device) => device.id), router].find((id) => roomAt(plan, id) > wanted);
  if (known) return { plan, uplink: known };
  const made = addCore(plan, router);
  return 'refusal' in made ? made : { plan: made.plan, uplink: made.core };
}

// --- People and machines -------------------------------------------------------------------------

/** How many machines there are of each kind. */
type Crowd = Pick<DepartmentSpec, 'pcs' | 'laptops' | 'mobiles' | 'phones' | 'printers' | 'cameras' | 'servers' | 'wifi'>;
/** Their ids. */
type Crew = Record<'ap' | 'pc' | 'laptop' | 'mobile' | 'phone' | 'printer' | 'camera' | 'server', string[]>;

const whole = (value: number): number => (Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0);
/** Forms hand over whatever was typed into them. */
const sane = (crowd: Crowd): Crowd => ({
  pcs: whole(crowd.pcs),
  laptops: whole(crowd.laptops),
  mobiles: whole(crowd.mobiles),
  phones: whole(crowd.phones),
  printers: whole(crowd.printers),
  cameras: whole(crowd.cameras),
  servers: whole(crowd.servers),
  wifi: crowd.wifi,
});
const headcount = ({ pcs, laptops, mobiles, phones, printers, cameras, servers }: Crowd): number => pcs + laptops + mobiles + phones + printers + cameras + servers;

/** One access point in the middle of five by five: everybody around it is well within reach. */
const BLOCK = 5;
const PER_AP = BLOCK * BLOCK - 1;

interface Shelf {
  model: ModelId;
  load: (keyof Crew)[];
}

/** Which switches it takes. Ports and watts both have to be enough, and without fibre the way up costs a socket too. */
function shelvesFor(wired: readonly (keyof Crew)[], fibres: number): Shelf[] {
  const watts = (load: readonly (keyof Crew)[]) => load.reduce((sum, id) => sum + (CATALOG[id].draws ?? 0), 0);
  const fits = (model: ModelId, load: readonly (keyof Crew)[], spare: number) => {
    const { ports, poe = 0 } = CATALOG[model];
    return load.length <= ports.filter((port) => port.media === 'copper').length - spare && watts(load) <= poe;
  };
  const shelves: Shelf[] = [];
  let at = 0;
  do {
    const spare = shelves.length < fibres ? 0 : 1;
    let end = at;
    while (end < wired.length && fits('switch-48', wired.slice(at, end + 1), spare)) end += 1;
    const load = wired.slice(at, end);
    const alone = at === 0 && end === wired.length;
    shelves.push({ model: alone && fits('switch-8', load, 1) ? 'switch-8' : fits('switch-24', load, spare) ? 'switch-24' : 'switch-48', load });
    at = end;
  } while (at < wired.length);
  return shelves;
}

interface Layout {
  width: number;
  height: number;
  /** Measured from the upper left corner of the area. */
  gear: Point[];
  desks: Point[];
  aps: Point[];
  wireless: Point[];
}

/** Rows by kind: what everybody shares, then the desks, then a square around every access point. */
function layOut(gear: number, desks: number, wireless: number, aps: number): Layout {
  const all = gear + desks + wireless + aps;
  const columns = Math.max(3, Math.min(BLOCK, wireless + aps), Math.min(24, Math.ceil(Math.sqrt(all * 1.7))));
  const rowsOf = (count: number) => Math.ceil(count / columns);
  const place = (count: number, row: number) => rows(count, { x: 0, y: row * PITCH.y }, columns);
  // A short row stands in the middle, so that the cables of its switches fan out to both sides.
  const middle = gear < columns ? Math.floor((columns - gear) / 2) * PITCH.x : 0;
  const layout = { gear: place(gear, 0).map(({ x, y }) => ({ x: x + middle, y })), desks: place(desks, rowsOf(gear)), aps: [] as Point[], wireless: [] as Point[] };
  const top = rowsOf(gear) + rowsOf(desks);
  const across = Math.max(1, Math.floor(columns / BLOCK));
  for (let block = 0; block < aps; block += 1) {
    const guests = Math.min(PER_AP, wireless - block * PER_AP);
    const wide = Math.min(BLOCK, columns, guests + 1);
    const deep = Math.ceil((guests + 1) / wide);
    const cells = rows(guests + 1, { x: (block % across) * BLOCK * PITCH.x, y: (top + Math.floor(block / across) * BLOCK) * PITCH.y }, wide);
    const [centre] = cells.splice(Math.floor((deep - 1) / 2) * wide + Math.floor((wide - 1) / 2), 1);
    layout.aps.push(centre);
    layout.wireless.push(...cells);
  }
  const points = [...layout.gear, ...layout.desks, ...layout.aps, ...layout.wireless];
  const frame = boundsOf({ id: '', name: '', color: '', vlan: null, x: 0, y: 0 }, points);
  const shift = (list: Point[]) => list.map(({ x, y }) => ({ x: x - frame.x, y: y - frame.y }));
  return { width: frame.width, height: frame.height, gear: shift(layout.gear), desks: shift(layout.desks), aps: shift(layout.aps), wireless: shift(layout.wireless) };
}

/** A name for a Wi-Fi network that no other access point sends out yet. Everybody would join the nearest one of that name. */
function wifiName(plan: Plan, name: Name): string {
  const taken = new Set(plan.devices.flatMap((device) => device.box?.ssids.map((ssid) => ssid.name) ?? []));
  const base = textOf(name).en.slice(0, 26);
  let ssid = base;
  for (let number = 2; taken.has(ssid); number += 1) ssid = `${base} ${number}`;
  return ssid;
}

const cleanName = (name: Name, fallback: LocalizedText): Name => {
  if (typeof name === 'string') return name.trim().slice(0, MAX_TEXT / 2) || fallback;
  return name.en.trim() && name.vi.trim() ? name : fallback;
};

interface Room {
  name: Name;
  color: string;
  vlan: number | null;
  crowd: Crowd;
  /** Where to look for room for it. */
  from(width: number): Point;
  /** What its switches are plugged into. A branch brings its own router and says so here. */
  uplink: string | { router: LocalizedText };
}

interface Furnished {
  plan: Plan;
  area: string;
  uplink: string;
  crew: Crew;
  switches: string[];
}

/** An area with everything in it, cabled up to one box. Nobody has told a router about it yet. */
function furnish(plan: Plan, { name, color, vlan, crowd, from, uplink }: Room): Furnished | Refused {
  const wireless = crowd.laptops + crowd.mobiles;
  const aps = Math.max(crowd.wifi ? 1 : 0, Math.ceil(wireless / PER_AP));
  const amounts: [keyof Crew, number][] = [['ap', aps], ['phone', crowd.phones], ['camera', crowd.cameras], ['printer', crowd.printers], ['server', crowd.servers], ['pc', crowd.pcs]];
  // Whatever lives on power from the cable comes first, because the first ports are fed first.
  const wired = amounts.flatMap(([kind, amount]) => Array.from({ length: amount }, () => kind));
  const own = typeof uplink === 'object';
  const fibres = own ? CATALOG.router.ports.filter((port) => port.media === 'fibre').length : fibresAt(plan, uplink);
  const shelves = shelvesFor(wired, fibres);

  const layout = layOut((own ? 1 : 0) + shelves.length + crowd.servers + crowd.printers + crowd.cameras, crowd.pcs + crowd.phones, wireless, aps);
  const corner = freeRoom(plan, layout.width, layout.height, from(layout.width));
  const spots = (list: Point[]) => list.map(({ x, y }) => ({ x: x + corner.x, y: y + corner.y }));
  const [gear, desks] = [spots(layout.gear), spots(layout.desks)];

  const made = addArea(plan, { name, color, vlan, x: corner.x, y: corner.y });
  const area = made.id;
  let next = made.plan;
  const add = (model: ModelId, at: Point[], more: Omit<Parameters<typeof addDevices>[1], 'model' | 'at' | 'area'> = {}): string[] => {
    const added = addDevices(next, { model, at, area, ...more });
    next = added.plan;
    return added.ids;
  };

  const top = own ? add('router', gear.splice(0, 1), { name: uplink.router })[0] : uplink;
  const switches = shelves.flatMap(({ model }) => add(model, gear.splice(0, 1)));
  const ssid = aps > 0 ? wifiName(next, name) : '';
  const crew: Crew = {
    ap: add('ap', spots(layout.aps), { box: { ssids: [{ name: ssid, vlan: vlan ?? NATIVE_VLAN }] } }),
    server: add('server', gear.splice(0, crowd.servers)),
    printer: add('printer', gear.splice(0, crowd.printers)),
    camera: add('camera', gear.splice(0, crowd.cameras)),
    pc: add('pc', desks.splice(0, crowd.pcs)),
    phone: add('phone', desks.splice(0, crowd.phones)),
    laptop: add('laptop', spots(layout.wireless.slice(0, crowd.laptops)), { host: { ssid } }),
    mobile: add('mobile', spots(layout.wireless.slice(crowd.laptops)), { host: { ssid } }),
  };

  const queue: Record<string, string[]> = Object.fromEntries(Object.entries(crew).map(([kind, ids]) => [kind, [...ids]]));
  const mode = vlan === null || vlan === NATIVE_VLAN ? 'auto' : vlan;
  const gate = find(next, top);
  for (const [index, { model, load }] of shelves.entries()) {
    const id = switches[index];
    const sockets = CATALOG[model].ports.filter((port) => port.media === 'copper').length;
    // Routers have only a few fibre ports, and a line to a branch will want one of them.
    const prefer = load.length < sockets && gate && isGate(gate) ? 'copper' : 'fibre';
    // When the uplink is full, the next switch hangs on the one before it.
    const above = [top, ...switches.slice(0, index)].find((box) => (box === top ? roomAt(next, box) : fibresAt(next, box)) > 0) ?? top;
    const linked = trunk(next, above, id, prefer);
    if ('refusal' in linked) return linked;
    next = linked.plan;
    load.forEach((kind, socket) => {
      const joined = connect(next, `${id}:${socket + 1}`, `${queue[kind].shift()}:eth0`);
      if ('refusal' in joined) throw new Error(joined.refusal.en);
      next = joined.plan;
    });
    if (mode !== 'auto') next = patchBox(next, id, { ports: Object.fromEntries(load.flatMap((kind, socket) => (kind === 'ap' ? [] : [[`${socket + 1}`, mode]]))) });
  }
  return { plan: next, area, uplink: top, crew, switches };
}

/** The servers and storage boxes that belong to everybody. */
function companyServers(plan: Plan): { servers: string[]; stores: string[] } {
  const all = (model: ModelId) => plan.devices.filter((device) => device.model === model).map((device) => device.id);
  return { servers: all('server'), stores: all('nas') };
}

/** Tells everybody what they work with, and says which machines elsewhere are among it. */
function giveWork(plan: Plan, crew: Crew, company: ReturnType<typeof companyServers> | null): { plan: Plan; far: string[] } {
  const turn = (list: readonly string[], index: number): string[] => (list.length > 0 ? [list[index % list.length]] : []);
  const shared = company ? (company.servers.length > 0 ? company.servers : company.stores) : [];
  const uses = new Map<string, string[]>();
  [...crew.pc, ...crew.laptop].forEach((id, index) => uses.set(id, ['internet', ...turn(crew.printer, index), ...turn(crew.server, index), ...turn(shared, index)]));
  for (const id of crew.mobile) uses.set(id, ['internet']);
  const exchange = crew.server[0] ?? company?.servers[0] ?? 'internet';
  for (const id of crew.phone) uses.set(id, [exchange]);
  const recorder = crew.server[0] ?? company?.stores[0] ?? company?.servers[0] ?? 'internet';
  for (const id of crew.camera) uses.set(id, [recorder]);
  const known = new Set(company ? [...company.servers, ...company.stores] : []);
  return {
    plan: { ...plan, devices: plan.devices.map((device) => (device.host && uses.has(device.id) ? { ...device, host: { ...device.host, uses: uses.get(device.id) ?? [] } } : device)) },
    far: [...new Set([...uses.values()].flat())].filter((id) => known.has(id)),
  };
}

const NO_SERVERS = L('There is no server yet that they could work with. Build a department with a server first, or leave this choice off.', 'Chưa có máy chủ nào để họ làm việc cùng. Hãy dựng một phòng ban có máy chủ trước, hoặc bỏ chọn mục này.');

function tooMany(plan: Plan, more: number): Refused | null {
  if (plan.devices.length + more <= MAX_DEVICES) return null;
  return { refusal: L(`That would make more than ${MAX_DEVICES} devices, and no browser could keep up. Try a smaller number.`, `Như vậy sẽ có hơn ${MAX_DEVICES} thiết bị, và không trình duyệt nào chạy kịp. Hãy thử số nhỏ hơn.`) };
}

// --- Addresses --------------------------------------------------------------------------------------

/** The smallest network from a /24 on that has addresses for so many machines, beside those that are kept free. */
function prefixFor(machines: number): number {
  let prefix = 24;
  while (prefix > 16 && 2 ** (32 - prefix) - 25 < machines) prefix -= 1;
  return prefix;
}

/** How many machines will ask for an address in this VLAN. */
function machinesIn(wiring: Wiring, around: readonly Device[], vlan: number): number {
  const here = new Set(around);
  const waves = new Set(around.flatMap((device) => device.box?.ssids.filter((ssid) => ssid.vlan === vlan).map((ssid) => ssid.name) ?? []));
  let count = 0;
  for (const device of wiring.devices.values()) {
    if (!device.host) continue;
    if ((wiring.cables.get(device.id) ?? []).length > 0) {
      const socket = socketOf(wiring, device.id);
      if (socket && here.has(socket.box) && socket.vlan === vlan) count += 1;
    } else if (modelOf(device).radio && (device.host.ssid === '' ? waves.size > 0 : waves.has(device.host.ssid))) count += 1;
  }
  return count;
}

const sizeOf = ({ first, last }: { first: string; last: string }): number => (parseIp(last) ?? 0) - (parseIp(first) ?? 0) + 1;

/** The same address with a DHCP range for at least so many machines, in a larger network if need be. Null when the neighbours are in the way. */
function widened(plan: Plan, { device, leg }: Leg, machines: number): Interface | null {
  const { address, dhcp } = leg;
  if (address.mode !== 'static' || (dhcp && sizeOf(dhcp) >= machines)) return leg;
  const others = networksOf(plan).filter((entry) => entry.device.id !== device.id || entry.key !== leg.key);
  const byHand = plan.devices.flatMap(({ host }) => (host?.addressing.mode === 'static' ? [parseIp(host.addressing.ip) ?? 0] : []));
  for (let { prefix } = address; prefix >= 16; prefix -= 1) {
    const { network } = subnetInfo(parseIp(address.ip) ?? 0, prefix);
    const block = { network, prefix };
    // Somebody with an address typed in by hand would not hear that the network has grown.
    if (prefix < address.prefix && (others.some((entry) => overlap(cidr(entry.cidr), block)) || byHand.some((ip) => contains(block, ip)))) return null;
    const range = gatewayAt(cidrOf(address.ip, prefix).split('/')[0], prefix, leg.key).dhcp;
    if (range && sizeOf(range) >= machines) return { ...leg, address: { ...address, prefix }, dhcp: { ...range, dns: dhcp?.dns ?? '' } };
  }
  return null;
}

/** Somebody has to answer in this VLAN and hand out enough addresses: whoever does it already, or else the nearest router. */
function serve(plan: Plan, from: string, vlan: number): Step {
  const wiring = wiringOf(plan);
  const around = segment(wiring, from, vlan);
  const machines = machinesIn(wiring, around, vlan);
  const key: InterfaceKey = `vlan:${vlan}`;
  const known = gatewayFor(around, vlan);
  if (known) {
    const leg = widened(plan, known, machines);
    if (!leg) return { refusal: L(`The network of VLAN ${vlan} has too few addresses for ${machines} machines, and it cannot grow. Give the new ones a VLAN of their own.`, `Mạng của VLAN ${vlan} không đủ địa chỉ cho ${machines} máy, và không nới rộng được nữa. Hãy cho các máy mới một VLAN riêng.`) };
    return { plan: leg === known.leg ? plan : setInterface(plan, known.device.id, leg) };
  }
  const router = around.find(isRouting);
  if (!router) {
    const { en, vi } = nameOf(plan, from);
    return { refusal: L(`No router can be reached from ${en} through VLAN ${vlan}. Look at the ports in between: do they carry this VLAN?`, `Từ ${vi} không tới được router nào qua VLAN ${vlan}. Hãy xem các cổng ở giữa: chúng có cho VLAN này đi qua không?`) };
  }
  const prefix = prefixFor(machines);
  return { plan: setInterface(plan, router.id, gatewayAt(freeBlock(plan, prefix, vlan), prefix, key)) };
}

// --- Rules ----------------------------------------------------------------------------------------------

/**
 * New rules go right before the last word, `any` to `any`. Whatever somebody has
 * forbidden above it stays forbidden, and without such a last word everything is
 * allowed anyway.
 */
function allow(plan: Plan, id: string, ends: readonly Pick<Rule, 'from' | 'to'>[]): Plan {
  const rules = find(plan, id)?.box?.rules ?? [];
  const wall = rules.findIndex((rule) => !rule.allow && rule.from === 'any' && rule.to === 'any' && rule.app === 'any');
  const fresh = ends.filter(({ from, to }) => !rules.some((rule) => rule.allow && rule.app === 'any' && rule.from === from && rule.to === to));
  if (wall < 0 || fresh.length === 0) return plan;
  return patchBox(plan, id, { rules: [...rules.slice(0, wall), ...fresh.map((rule): Rule => ({ ...rule, app: 'any', allow: true })), ...rules.slice(wall)] });
}

/** Between the networks of another office and everybody here. */
const welcome = (plan: Plan, id: string, networks: readonly string[]): Plan => allow(plan, id, networks.flatMap((network) => [{ from: network, to: 'any' }, { from: 'any', to: network }]));

/** Opens every firewall on the way from one network to the machines its people work with. */
function openWay(plan: Plan, network: string, gateway: string, machines: readonly string[]): Plan {
  const wiring = wiringOf(plan);
  const homes = machines.flatMap((id) => homeOf(wiring, id) ?? []).filter((home) => home.network !== network);
  const targets = [...new Set(homes.map((home) => home.network))];
  const boxes = new Set([gateway, ...homes.map((home) => home.gateway.id)].flatMap((id) => siteOf(wiring, id).map((device) => device.id)));
  return [...boxes].reduce((sofar, id) => allow(sofar, id, targets.map((to) => ({ from: network, to }))), plan);
}

// --- Tunnels ----------------------------------------------------------------------------------------------

const tunnelTo = (plan: Plan, id: string, peer: string): string[] | undefined => find(plan, id)?.box?.tunnels.find((tunnel) => tunnel.peer === peer)?.networks;

function setTunnel(plan: Plan, id: string, peer: string, networks: string[]): Plan {
  const tunnels = find(plan, id)?.box?.tunnels ?? [];
  const old = tunnelTo(plan, id, peer);
  if (old && old.length === networks.length && old.every((network) => networks.includes(network))) return plan;
  return patchBox(plan, id, { tunnels: old ? tunnels.map((tunnel) => (tunnel.peer === peer ? { peer, networks } : tunnel)) : [...tunnels, { peer, networks }] });
}

/**
 * Lets every office with a tunnel know what lies behind all the others, over as
 * many offices in between as it takes. It only ever adds: whatever somebody has
 * entered by hand stays.
 */
function spreadNetworks(plan: Plan): Plan {
  const ends = plan.devices.filter((device) => device.box && device.box.tunnels.length > 0).map((device) => device.id);
  if (ends.length === 0) return plan;
  const wiring = wiringOf(plan);
  const behind = new Map(ends.map((id) => [id, networksAt(siteOf(wiring, id))]));
  const peers = (id: string) => (find(plan, id)?.box?.tunnels ?? []).map((tunnel) => tunnel.peer).filter((peer) => tunnelTo(plan, peer, id) !== undefined);
  let next = plan;
  for (const id of ends) {
    const own = behind.get(id) ?? [];
    // The first step towards everybody, found by asking the nearest ones first.
    const first = new Map<string, string>([[id, '']]);
    for (const [office, door] of first) for (const peer of peers(office)) if (!first.has(peer)) first.set(peer, door || peer);
    for (const [office, door] of first) {
      if (!door) continue;
      const known = (find(next, id)?.box?.tunnels ?? []).flatMap((tunnel) => tunnel.networks).map(cidr);
      const news = (behind.get(office) ?? []).filter((network) => !clash(network, own) && !known.some((entry) => entry.prefix <= cidr(network).prefix && contains(entry, cidr(network).network)));
      if (news.length === 0) continue;
      next = welcome(setTunnel(next, id, door, [...(tunnelTo(next, id, door) ?? []), ...news]), id, news);
    }
  }
  return next;
}

/** Sets up both ends of a tunnel between two routers that can reach the internet. Networks that exist on both sides are left out: there is no way to tell them apart. */
export function joinByVpn(plan: Plan, a: string, b: string): Plan {
  const [left, right] = [find(plan, a), find(plan, b)];
  if (!left?.box || !right?.box || a === b || !isGate(left) || !isGate(right)) return plan;
  const wiring = wiringOf(plan);
  const sites = [siteOf(wiring, a), siteOf(wiring, b)];
  // With a line of their own between them they are one network already.
  if (sites[0].includes(right)) return plan;
  const [near, far] = sites.map(networksAt);
  const everywhere = networksOf(plan).map((entry) => entry.cidr);
  let next = plan;
  for (const [id, peer, own, theirs] of [[a, b, near, far], [b, a, far, near]] as const) {
    const direct = theirs.filter((network) => !clash(network, own));
    const custom = (tunnelTo(plan, id, peer) ?? []).filter((network) => !direct.includes(network) && !clash(network, own) && clash(network, everywhere));
    // Until now these may have been reached over a third office.
    for (const tunnel of find(next, id)?.box?.tunnels ?? []) {
      if (tunnel.peer !== peer) next = setTunnel(next, id, tunnel.peer, tunnel.networks.filter((network) => !direct.includes(network)));
    }
    next = welcome(setTunnel(next, id, peer, [...direct, ...custom]), id, direct);
  }
  return spreadNetworks(next);
}

// --- Departments --------------------------------------------------------------------------------------------

/** A VLAN number that nobody uses yet: 10, 20, 30, … */
export function freeVlan(plan: Plan): number {
  const used = new Set<number>(plan.areas.flatMap((area) => area.vlan ?? []));
  for (const { box } of plan.devices) {
    for (const { key } of box?.interfaces ?? []) if (key.startsWith('vlan:')) used.add(Number(key.slice(5)));
    for (const mode of Object.values(box?.ports ?? {})) if (typeof mode === 'number') used.add(mode);
    for (const ssid of box?.ssids ?? []) used.add(ssid.vlan);
  }
  for (let vlan = 10; isVlan(vlan); vlan += 10) if (!used.has(vlan)) return vlan;
  for (let vlan = NATIVE_VLAN + 1; isVlan(vlan); vlan += 1) if (!used.has(vlan)) return vlan;
  return NATIVE_VLAN;
}

/** The box an explicit choice stands for, with a way to a router. */
function chosenUplink(plan: Plan, id: string, vlan: number): Step {
  const box = find(plan, id);
  if (!box?.box || box.model === 'ap') return { refusal: L('A department can only be plugged into a switch, a router or a firewall.', 'Chỉ có thể nối phòng ban vào switch, router hoặc tường lửa.') };
  if (roomAt(plan, id) === 0) return { refusal: full(plan, id) };
  const router = segment(wiringOf(plan), id, vlan).find(isRouting);
  if (router) return ensureOnline(plan, router.id);
  const base = groundwork(plan);
  if ('refusal' in base) return base;
  if (segment(wiringOf(plan), id, null).some(isRouting)) return { plan: base.plan };
  const linked = trunk(base.plan, base.router, id, 'fibre');
  return 'refusal' in linked ? linked : roomAt(linked.plan, id) === 0 ? { refusal: full(plan, id) } : linked;
}

/** Departments stand below the backbone of their house, beside each other. */
function below(plan: Plan, uplink: string): (width: number) => Point {
  const wiring = wiringOf(plan);
  const boxes = segment(wiring, uplink, null);
  const bounds = allBounds(plan);
  const frames = [...new Set(boxes.flatMap((box) => box.area ?? []))].flatMap((area) => bounds.get(area) ?? []);
  const loose = boxes.filter((box) => box.area === null);
  const router = loose.find(isGate);
  const anchor = router ?? loose[0];
  if (!anchor) return () => ({ x: Math.min(...frames.map((frame) => frame.x)), y: Math.max(...frames.map((frame) => frame.y + frame.height)) + 40 });
  // There is always a storey left for a core switch, even if nobody needs one yet.
  const y = Math.max(anchor.y + (router ? STOREY : 0), ...loose.filter((box) => isCore(wiring, box)).map((box) => box.y)) + 100;
  return (width) => ({ x: frames.length > 0 ? Math.min(...frames.map((frame) => frame.x)) : anchor.x - width / 2, y });
}

/** A whole department: area, switches, machines, cables, VLAN, addresses. Adds the internet and a router when there is none. */
export function addDepartment(plan: Plan, spec: DepartmentSpec): Built {
  const crowd = sane(spec);
  if (spec.vlan !== null && !isVlan(spec.vlan)) return { refusal: L('A VLAN number lies between 1 and 4094.', 'Số VLAN nằm trong khoảng từ 1 tới 4094.') };
  const crowded = tooMany(plan, headcount(crowd));
  if (crowded) return crowded;
  const company = spec.usesServers ? companyServers(plan) : null;
  if (company && crowd.servers + company.servers.length + company.stores.length === 0) return { refusal: NO_SERVERS };
  const vlan = spec.vlan ?? NATIVE_VLAN;

  let next: Plan;
  let { uplink } = spec;
  if (uplink === 'auto') {
    const base = groundwork(plan);
    if ('refusal' in base) return base;
    // How many switches it takes depends a little on the uplink, but never by more than one.
    const wireless = crowd.laptops + crowd.mobiles;
    const sockets = headcount(crowd) - wireless + Math.ceil(wireless / PER_AP);
    const room = roomFor(base.plan, base.router, Math.max(1, Math.ceil(sockets / 47)));
    if ('refusal' in room) return room;
    ({ plan: next, uplink } = room);
  } else {
    const chosen = chosenUplink(plan, uplink, vlan);
    if ('refusal' in chosen) return chosen;
    next = chosen.plan;
  }

  const name = cleanName(spec.name, L('New department', 'Phòng ban mới'));
  const color = spec.color ?? (vlan === NATIVE_VLAN ? AREA_COLORS[plan.areas.length % AREA_COLORS.length] : vlanColor(vlan));
  const built = furnish(next, { name, color, vlan: spec.vlan, crowd, from: below(next, uplink), uplink });
  if ('refusal' in built) return built;
  const served = serve(built.plan, built.switches[0], vlan);
  if ('refusal' in served) return served;
  const work = giveWork(served.plan, built.crew, company);
  next = spreadNetworks(work.plan);
  const home = gatewayFor(segment(wiringOf(next), built.switches[0], vlan), vlan);
  if (home?.leg.address.mode === 'static' && work.far.length > 0) next = openWay(next, cidrOf(home.leg.address.ip, home.leg.address.prefix), home.device.id, work.far);
  return { plan: next, area: built.area };
}

// --- Branches ------------------------------------------------------------------------------------------------

/** Frees a port of a router by moving something that hangs on it to a core switch. */
function freeUp(plan: Plan, router: string): Step {
  let next = plan;
  while (roomAt(next, router) === 0) {
    const wiring = wiringOf(next);
    const core = segment(wiring, router, null).find((device) => isCore(wiring, device) && roomAt(next, device.id) > 1);
    const cable = movable(next, router);
    if (!cable) return { refusal: full(plan, router) };
    const moved = core && rehang(next, cable, router, core.id);
    if (moved) next = moved;
    else {
      // The new switch takes the port that it frees itself, so this goes round once more.
      const made = addCore(next, router);
      if ('refusal' in made) return made;
      next = made.plan;
    }
  }
  return { plan: next };
}

/** Branches stand to the right of head office with a clear gap, because they are in another town, and one below the other, so that no line runs through somebody else's office. */
function outOfTown(plan: Plan, head: Device): Point {
  const bounds = allBounds(plan);
  const house = segment(wiringOf(plan), head.id, null);
  const right = Math.max(...house.map(({ area, x }) => (area === null ? x + PITCH.x / 2 : (bounds.get(area)?.x ?? 0) + (bounds.get(area)?.width ?? 0)))) + 160;
  const top = head.y - PITCH.y / 2;
  const others = [...bounds.values()].filter((frame) => frame.x >= right - 1);
  if (others.length === 0) return { x: right, y: top };
  const column = Math.max(...others.map((frame) => frame.x));
  const bottom = Math.max(...others.filter((frame) => frame.x === column).map((frame) => frame.y + frame.height));
  return bottom - top < 1800 ? { x: column, y: bottom + 40 } : { x: Math.max(...others.map((frame) => frame.x + frame.width)) + 80, y: top };
}

/** Another site with a router of its own, joined to head office. */
export function addBranch(plan: Plan, spec: BranchSpec): Built {
  const crowd = sane({ ...spec, mobiles: 0, printers: 0, cameras: 0, servers: 0, wifi: false });
  const head = find(plan, spec.head);
  if (!head || !isGate(head)) return { refusal: L('A branch needs a router or a firewall at head office to talk to.', 'Chi nhánh cần một router hoặc tường lửa ở trụ sở để nối về.') };
  const { en, vi } = textOf(head.name);
  if (spec.link === 'line' && head.model === 'wifi-router') return { refusal: L(`${en} has no port for a line to another office. Use a VPN, or a proper router.`, `${vi} không có cổng cho đường nối sang văn phòng khác. Hãy dùng VPN, hoặc một router thực thụ.`) };
  const crowded = tooMany(plan, headcount(crowd));
  if (crowded) return crowded;
  const company = spec.usesServers ? companyServers(plan) : null;
  if (company && company.servers.length + company.stores.length === 0) return { refusal: NO_SERVERS };

  const ready = spec.link === 'vpn' ? ensureOnline(plan, head.id, true) : freeUp(plan, head.id);
  if ('refusal' in ready) return ready;

  const name = cleanName(spec.name, L('New branch', 'Chi nhánh mới'));
  const label = textOf(name);
  const built = furnish(ready.plan, {
    name,
    color: AREA_COLORS[plan.areas.length % AREA_COLORS.length],
    vlan: null,
    crowd,
    from: () => outOfTown(ready.plan, head),
    uplink: { router: L(`${label.en} router`, `Router ${label.vi}`) },
  });
  if ('refusal' in built) return built;
  const { uplink: router } = built;

  const linked = spec.link === 'vpn' ? ensureOnline(built.plan, router, true) : connectDevices(built.plan, head.id, router);
  if ('refusal' in linked) return linked;
  const served = serve(linked.plan, router, NATIVE_VLAN);
  if ('refusal' in served) return served;
  let next = served.plan;
  if (spec.link === 'vpn') next = joinByVpn(next, head.id, router);
  else next = spreadNetworks(welcome(next, head.id, networksAt([find(next, router) as Device])));
  const work = giveWork(next, built.crew, company);
  next = work.plan;
  const home = find(next, router)?.box?.interfaces.find((entry) => entry.key === `vlan:${NATIVE_VLAN}`);
  if (home?.address.mode === 'static' && work.far.length > 0) next = openWay(next, cidrOf(home.address.ip, home.address.prefix), router, work.far);
  return { plan: next, area: built.area };
}
