import { L, type LocalizedText } from '@techverse/i18n';
import { CATALOG, MAX_VLAN, NATIVE_VLAN, type ModelId, type PortSpec } from './catalog';
import {
  cableAt,
  cableId,
  cablesOf,
  cidrOf,
  deviceOf,
  farPort,
  find,
  freeBlock,
  freeNetwork,
  freshBox,
  gatewayAt,
  gatewayIn,
  macOf,
  modelOf,
  modeSetting,
  networksOf,
  portMedia,
  portName,
  textOf,
  usualNeeds,
  type Area,
  type BoxConfig,
  type Cable,
  type Device,
  type HostConfig,
  type Interface,
  type InterfaceKey,
  type Name,
  type Plan,
  type PortMode,
  type PortRef,
} from './plan';

/** Every change to a design is a function from one design to the next. None of them has a limit on how much there may be. */

export interface Point {
  x: number;
  y: number;
}
export interface Box2 extends Point {
  width: number;
  height: number;
}

/** What one device takes up, with room for its name and address. */
export const PITCH = { x: 112, y: 112 };
const MARGIN = { x: 62, top: 88, bottom: 66 };

// --- Where things are ---------------------------------------------------------------

/** The rectangle of an area: whatever stands in it, and some air. */
export function boundsOf(area: Area, members: readonly Point[]): Box2 {
  if (members.length === 0) return { x: area.x, y: area.y, width: 260, height: 180 };
  const xs = members.map((device) => device.x);
  const ys = members.map((device) => device.y);
  const [left, right, top, bottom] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  // Wide enough for its own title.
  const width = Math.max(right - left + 2 * MARGIN.x, 220);
  return { x: (left + right) / 2 - width / 2, y: top - MARGIN.top, width, height: bottom - top + MARGIN.top + MARGIN.bottom };
}

export const membersOf = (plan: Plan, area: string): Device[] => plan.devices.filter((device) => device.area === area);

export function allBounds(plan: Plan): Map<string, Box2> {
  const members = new Map<string, Device[]>(plan.areas.map((area) => [area.id, []]));
  for (const device of plan.devices) if (device.area !== null) members.get(device.area)?.push(device);
  return new Map(plan.areas.map((area) => [area.id, boundsOf(area, members.get(area.id) ?? [])]));
}

export const inside = ({ x, y, width, height }: Box2, point: Point): boolean => point.x >= x && point.x <= x + width && point.y >= y && point.y <= y + height;

/** Rows of machines, wider than high. The first one stands at `from`. */
export function rows(count: number, from: Point, columns = Math.max(1, Math.min(12, Math.ceil(Math.sqrt(count * 1.7))))): Point[] {
  return Array.from({ length: count }, (_, index) => ({ x: from.x + (index % columns) * PITCH.x, y: from.y + Math.floor(index / columns) * PITCH.y }));
}

/** The nearest place around a point where nothing stands yet. */
function spotNear(taken: readonly Point[], { x, y }: Point): Point {
  const free = (point: Point) => taken.every((other) => Math.abs(other.x - point.x) >= PITCH.x * 0.85 || Math.abs(other.y - point.y) >= PITCH.y * 0.85);
  for (let ring = 0; ring < 60; ring += 1) {
    for (let dy = -ring; dy <= ring; dy += 1) {
      for (let dx = -ring; dx <= ring; dx += 1) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
        const point = { x: x + dx * PITCH.x, y: y + dy * PITCH.y };
        if (free(point)) return point;
      }
    }
  }
  return { x, y };
}

/** The upper left corner of a free rectangle for something new: beside what is there, then below it. */
export function freeRoom(plan: Plan, width: number, height: number, from: Point = { x: 0, y: 0 }): Point {
  const gap = 36;
  const taken = [
    ...allBounds(plan).values(),
    ...plan.devices.filter((device) => device.area === null).map(({ x, y }) => ({ x: x - PITCH.x / 2, y: y - PITCH.y / 2, width: PITCH.x, height: PITCH.y })),
  ];
  const covered = taken.reduce((sum, box) => sum + (box.width + gap) * (box.height + gap), width * height);
  const span = Math.max(1500, width, Math.sqrt(covered) * 1.7);
  const clear = (x: number, y: number) => taken.every((box) => x + width + gap <= box.x || box.x + box.width + gap <= x || y + height + gap <= box.y || box.y + box.height + gap <= y);
  for (let y = from.y; ; y += 40) {
    for (let x = from.x; x + width <= from.x + span; x += 40) if (clear(x, y)) return { x, y };
  }
}

// --- Devices ---------------------------------------------------------------------------

/** `Switch 4`: the next number after the highest one there is. */
function numbered(plan: Plan, model: ModelId, step: number): LocalizedText {
  const { short } = CATALOG[model];
  let highest = 0;
  for (const { name } of plan.devices) {
    const text = textOf(name);
    if (text.en.startsWith(`${short.en} `)) highest = Math.max(highest, Number(text.en.slice(short.en.length + 1)) || 0);
    if (text.vi.startsWith(`${short.vi} `)) highest = Math.max(highest, Number(text.vi.slice(short.vi.length + 1)) || 0);
  }
  return L(`${short.en} ${highest + step}`, `${short.vi} ${highest + step}`);
}

export interface NewDevices {
  model: ModelId;
  /** One device for every point. */
  at: Point[];
  area?: string | null;
  name?: Name;
  box?: Partial<BoxConfig>;
  host?: Partial<HostConfig>;
}

export function addDevices(plan: Plan, { model, at, area = null, name, box, host }: NewDevices): { plan: Plan; ids: string[] } {
  const spec = CATALOG[model];
  const devices = [...plan.devices];
  let { counter } = plan;
  const ids = at.map((point, index) => {
    counter += 1;
    const id = `d${counter}`;
    const sofar = { ...plan, devices };
    devices.push({
      id,
      model,
      name: name !== undefined && at.length === 1 ? name : numbered(plan, model, index + 1),
      x: point.x,
      y: point.y,
      area,
      on: true,
      ...(spec.kind === 'box' && { box: { ...freshBox(sofar, spec), ...box } }),
      ...(spec.kind === 'host' && { host: { addressing: { mode: 'dhcp' }, uses: usualNeeds(sofar, spec), ssid: '', ...host } }),
    });
    return id;
  });
  return { plan: { ...plan, counter, devices }, ids };
}

/** The nearest place where a whole block fits, so that a group stays together and does not mix with what is there. */
function blockNear(plan: Plan, block: readonly Point[], home: string | null): Point[] | null {
  const others = [...allBounds(plan)].filter(([id]) => id !== home).map(([, box]) => box);
  const free = ({ x, y }: Point) =>
    plan.devices.every((other) => Math.abs(other.x - x) >= PITCH.x * 0.85 || Math.abs(other.y - y) >= PITCH.y * 0.85) &&
    others.every((box) => x + PITCH.x / 2 <= box.x || x - PITCH.x / 2 >= box.x + box.width || y + PITCH.y / 2 <= box.y || y - PITCH.y / 2 >= box.y + box.height);
  const hops = Array.from({ length: 21 * 21 }, (_, index) => ({ x: ((index % 21) - 10) * PITCH.x, y: (Math.floor(index / 21) - 10) * PITCH.y }));
  // People read downwards, so below comes before above.
  const far = ({ x, y }: Point) => Math.hypot(x, y) + (y < 0 ? 1 : 0);
  for (const hop of hops.sort((a, b) => far(a) - far(b))) {
    const moved = block.map(({ x, y }) => ({ x: x + hop.x, y: y + hop.y }));
    if (moved.every(free)) return moved;
  }
  return null;
}

/** Puts devices down around a point, where there is room, and into the area they land in. */
export function dropDevices(plan: Plan, model: ModelId, amount: number, around: Point): { plan: Plan; ids: string[] } {
  const area = areaAt(plan, around);
  const columns = Math.min(amount, 12, Math.ceil(Math.sqrt(amount * 1.7)));
  const block = rows(amount, { x: around.x - ((columns - 1) * PITCH.x) / 2, y: around.y }, columns);
  const taken: Point[] = [...plan.devices];
  const scattered = () => block.map((point) => {
    const spot = spotNear(taken, point);
    taken.push(spot);
    return spot;
  });
  return addDevices(plan, { model, at: blockNear(plan, block, area) ?? scattered(), area });
}

const mapDevice = (plan: Plan, id: string, change: (device: Device) => Device): Plan => ({ ...plan, devices: plan.devices.map((device) => (device.id === id ? change(device) : device)) });

export const patchDevice = (plan: Plan, id: string, patch: Partial<Pick<Device, 'name' | 'on' | 'area'>>): Plan => mapDevice(plan, id, (device) => ({ ...device, ...patch }));
export const patchBox = (plan: Plan, id: string, patch: Partial<BoxConfig>): Plan => mapDevice(plan, id, (device) => (device.box ? { ...device, box: { ...device.box, ...patch } } : device));
export const patchHost = (plan: Plan, id: string, patch: Partial<HostConfig>): Plan => mapDevice(plan, id, (device) => (device.host ? { ...device, host: { ...device.host, ...patch } } : device));

/** Which area a point lies in. The smallest one wins where two overlap. */
export function areaAt(plan: Plan, point: Point): string | null {
  const hits = [...allBounds(plan)].filter(([, box]) => inside(box, point)).sort(([, a], [, b]) => a.width * a.height - b.width * b.height);
  return hits[0]?.[0] ?? null;
}

export function moveDevices(plan: Plan, ids: ReadonlySet<string>, dx: number, dy: number): Plan {
  if (dx === 0 && dy === 0) return plan;
  return { ...plan, devices: plan.devices.map((device) => (ids.has(device.id) ? { ...device, x: device.x + dx, y: device.y + dy } : device)) };
}

/**
 * After a move: whatever was put down inside another area belongs to it now, and
 * whatever was carried out of its own belongs nowhere. The rectangle of the old
 * area is measured without the things that were moved, or nothing could ever leave.
 */
export function settleMoved(plan: Plan, ids: ReadonlySet<string>): Plan {
  const still = { ...plan, devices: plan.devices.filter((device) => !ids.has(device.id)) };
  const moved = plan.devices.filter((device) => ids.has(device.id));
  // Areas that were moved as a whole have nothing left to measure them by, and nobody left them.
  const emptied = new Set(plan.areas.filter((area) => !still.devices.some((device) => device.area === area.id) && moved.some((device) => device.area === area.id)).map((area) => area.id));
  const measured = { ...still, areas: plan.areas.filter((area) => !emptied.has(area.id)) };
  const frames = allBounds(measured);
  // Whoever stood at the edge and was only nudged is still beside the others, and has not left them.
  const beside = (device: Device) => {
    const frame = frames.get(device.area ?? '');
    return frame !== undefined && inside({ x: frame.x - PITCH.x, y: frame.y - PITCH.y, width: frame.width + 2 * PITCH.x, height: frame.height + 2 * PITCH.y }, device);
  };
  const home = new Map(moved.map((device) => [device.id, areaAt(measured, device) ?? (device.area !== null && (emptied.has(device.area) || beside(device)) ? device.area : null)]));
  if (moved.every((device) => home.get(device.id) === device.area)) return plan;
  return { ...plan, devices: plan.devices.map((device) => (home.has(device.id) ? { ...device, area: home.get(device.id) ?? null } : device)) };
}

/** Takes devices away, with their cables and with everything that spoke of them. */
export function removeDevices(plan: Plan, ids: ReadonlySet<string>): Plan {
  const gone = plan.cables.filter((cable) => ids.has(deviceOf(cable.a)) || ids.has(deviceOf(cable.b)));
  const next = gone.reduce((sofar, cable) => unplug(sofar, cable.id), plan);
  // An area that loses the last thing in it stays where it is now, and not where it was once drawn.
  const emptied = new Set(plan.devices.filter((device) => ids.has(device.id)).map((device) => device.area));
  for (const device of plan.devices) if (!ids.has(device.id)) emptied.delete(device.area);
  const frames = allBounds(plan);
  return {
    ...next,
    areas: next.areas.map((area) => (emptied.has(area.id) ? { ...area, x: frames.get(area.id)?.x ?? area.x, y: frames.get(area.id)?.y ?? area.y } : area)),
    devices: next.devices
      .filter((device) => !ids.has(device.id))
      .map((device) => {
        if (device.host?.uses.some((use) => ids.has(use))) return { ...device, host: { ...device.host, uses: device.host.uses.filter((use) => !ids.has(use)) } };
        if (device.box?.tunnels.some((tunnel) => ids.has(tunnel.peer))) return { ...device, box: { ...device.box, tunnels: device.box.tunnels.filter((tunnel) => !ids.has(tunnel.peer)) } };
        return device;
      }),
  };
}

// --- Areas --------------------------------------------------------------------------------

export function addArea(plan: Plan, area: Omit<Area, 'id'>): { plan: Plan; id: string } {
  const counter = plan.counter + 1;
  const id = `a${counter}`;
  return { plan: { ...plan, counter, areas: [...plan.areas, { ...area, id }] }, id };
}

export const patchArea = (plan: Plan, id: string, patch: Partial<Omit<Area, 'id'>>): Plan => ({ ...plan, areas: plan.areas.map((area) => (area.id === id ? { ...area, ...patch } : area)) });

/** Without its contents only the frame goes, and the devices stay where they are. */
export function removeArea(plan: Plan, id: string, contents: boolean): Plan {
  const next = contents ? removeDevices(plan, new Set(membersOf(plan, id).map((device) => device.id))) : plan;
  return { ...next, areas: next.areas.filter((area) => area.id !== id), devices: next.devices.map((device) => (device.area === id ? { ...device, area: null } : device)) };
}

// --- Cables --------------------------------------------------------------------------------

export type Attempt = { plan: Plan; cable: Cable } | { refusal: LocalizedText };

export function connect(plan: Plan, a: PortRef, b: PortRef): Attempt {
  const [left, right] = [find(plan, deviceOf(a)), find(plan, deviceOf(b))];
  const media = left && portMedia(left, portName(a));
  const other = right && portMedia(right, portName(b));
  if (!left || !right || !media || !other || left.id === right.id) return { refusal: L('A cable joins two different devices.', 'Một sợi dây nối hai thiết bị khác nhau.') };
  if (cableAt(plan, a) || cableAt(plan, b)) return { refusal: L('There is already a cable in that port.', 'Cổng đó đã có dây rồi.') };
  if (media !== other) return { refusal: L('It does not fit: one port is for copper (RJ45), the other for fibre (SFP).', 'Không vừa: một cổng cho dây đồng (RJ45), một cổng cho cáp quang (SFP).') };
  const cable: Cable = { id: cableId(a, b), a, b, media };
  return { plan: { ...plan, cables: [...plan.cables, cable] }, cable };
}

export function freePorts(plan: Plan, device: Device): PortSpec[] {
  const used = new Set(cablesOf(plan, device.id).flatMap(({ a, b }) => [a, b]).filter((port) => deviceOf(port) === device.id).map(portName));
  return modelOf(device).ports.filter((port) => !used.has(port.name));
}

/** Ports for the machines of the house, not for the provider. */
export const freeLanPorts = (plan: Plan, device: Device): PortSpec[] => freePorts(plan, device).filter((port) => !modelOf(device).wan?.includes(port.name));

/** Two of these get a small network of their own when a cable joins them. */
const isRouter = (device: Device): boolean => device.model === 'router' || device.model === 'firewall';

/** The free ports of a device, the most suitable one for this neighbour first. */
function suitable(plan: Plan, device: Device, other: Device): PortSpec[] {
  const wan = modelOf(device).wan ?? [];
  const outward = other.model === 'internet' || (device.model === 'wifi-router' && modelOf(other).kind === 'box' && other.model !== 'ap');
  const backbone = modelOf(device).kind === 'box' && modelOf(other).kind === 'box';
  const rank = ({ name, media }: PortSpec) => (wan.includes(name) === outward ? 0 : 10) + (media === (backbone ? 'fibre' : 'copper') ? 0 : 1);
  // A router reaches its provider through a WAN port or not at all: behind any other port it would ask for no address.
  const fits = (name: string) => (other.model === 'internet' && wan.length > 0 ? wan.includes(name) : outward || !wan.includes(name));
  const free = freePorts(plan, device).filter(({ name }) => fits(name));
  return free.map((port, index) => ({ port, index })).sort((x, y) => rank(x.port) - rank(y.port) || x.index - y.index).map(({ port }) => port);
}

/** Joins two devices by whichever ports suit them best. */
export function connectDevices(plan: Plan, a: string, b: string): Attempt {
  const [left, right] = [find(plan, a), find(plan, b)];
  if (!left || !right || a === b) return { refusal: L('A cable joins two different devices.', 'Một sợi dây nối hai thiết bị khác nhau.') };
  for (const device of [left, right]) {
    const { en, vi } = textOf(device.name);
    if (modelOf(device).ports.length === 0) return { refusal: L(`${en} has no socket. It only knows Wi-Fi: put it near an access point.`, `${vi} không có cổng cắm. Nó chỉ dùng Wi-Fi: hãy đặt nó gần một bộ phát.`) };
    const other = device === left ? right : left;
    if (suitable(plan, device, other).length === 0) {
      if (other.model === 'internet' && modelOf(device).wan) return { refusal: L(`Every WAN port of ${en} is taken already.`, `Mọi cổng WAN của ${vi} đều đã có dây.`) };
      return { refusal: modelOf(device).kind === 'host' ? L(`${en} has only one socket, and it is taken.`, `${vi} chỉ có một cổng, và cổng đó đã có dây.`) : L(`Every suitable port of ${en} is taken. Add another switch.`, `Mọi cổng phù hợp của ${vi} đều đã có dây. Hãy thêm một switch.`) };
    }
  }
  const theirs = suitable(plan, right, left);
  for (const mine of suitable(plan, left, right)) {
    const match = theirs.find((port) => port.media === mine.media);
    if (!match) continue;
    const made = connect(plan, `${a}:${mine.name}`, `${b}:${match.name}`);
    if ('refusal' in made || !isRouter(left) || !isRouter(right)) return made;
    return { ...made, plan: lineBetween(made.plan, made.cable) };
  }
  return { refusal: L('No two free ports fit together: one side has only copper left, the other only fibre.', 'Không còn hai cổng nào vừa nhau: một bên chỉ còn cổng đồng, bên kia chỉ còn cổng quang.') };
}

/**
 * Plugs a whole selection into one box. Whatever has a cable already keeps it,
 * and the first refusal ends the work: what was joined before it stays joined.
 */
export function connectAll(plan: Plan, ids: readonly string[], to: string): { plan: Plan; joined: string[]; refusal: LocalizedText | null } {
  let next = plan;
  const joined: string[] = [];
  for (const id of ids) {
    if (id === to || cablesOf(next, id).length > 0) continue;
    const made = connectDevices(next, id, to);
    if ('refusal' in made) return { plan: next, joined, refusal: made.refusal };
    next = made.plan;
    joined.push(id);
    const device = find(plan, id);
    const vlan = plan.areas.find((area) => area.id === device?.area)?.vlan ?? null;
    if (device?.host && vlan !== null) next = setPortMode(next, farPort(made.cable, id), vlan === NATIVE_VLAN ? 'auto' : vlan);
  }
  return { plan: next, joined, refusal: null };
}

const LINE = '10.255.';
const isLine = ({ address }: Interface): boolean => address.mode === 'static' && address.ip.startsWith(LINE);

/** Two routers with a cable between them need a network for it. A /30 has exactly two addresses to give. */
function lineBetween(plan: Plan, cable: Cable): Plan {
  const taken = new Set(networksOf(plan).map(({ cidr }) => cidr));
  let n = 0;
  while (taken.has(cidrOf(`${LINE}${n >> 6}.${(n & 63) * 4}`, 30))) n += 1;
  return [cable.a, cable.b].reduce((sofar, port, index) => {
    const device = find(sofar, deviceOf(port));
    if (!device?.box) return sofar;
    const key: InterfaceKey = `port:${portName(port)}`;
    const address: Interface = { key, address: { mode: 'static', ip: `${LINE}${n >> 6}.${(n & 63) * 4 + index + 1}`, prefix: 30 } };
    return patchBox(sofar, device.id, { ports: { ...device.box.ports, [portName(port)]: 'routed' }, interfaces: [...device.box.interfaces.filter((entry) => entry.key !== key), address], ospf: true });
  }, plan);
}

/** Pulls a cable out. A line between two routers takes its small network with it. */
export function unplug(plan: Plan, id: string): Plan {
  const cable = plan.cables.find((entry) => entry.id === id);
  if (!cable) return plan;
  const rest = { ...plan, cables: plan.cables.filter((entry) => entry !== cable) };
  return [cable.a, cable.b].reduce((sofar, port) => {
    const device = find(sofar, deviceOf(port));
    const line = device?.box?.interfaces.find((entry) => entry.key === `port:${portName(port)}` && isLine(entry));
    if (!device?.box || !line) return sofar;
    const ports = Object.fromEntries(Object.entries(device.box.ports).filter(([name]) => name !== portName(port)));
    return patchBox(sofar, device.id, { ports, interfaces: device.box.interfaces.filter((entry) => entry !== line) });
  }, rest);
}

// --- VLANs and addresses -----------------------------------------------------------------------

export const isVlan = (vlan: number): boolean => Number.isInteger(vlan) && vlan >= 1 && vlan <= MAX_VLAN;

export function setPortMode(plan: Plan, port: PortRef, mode: PortMode): Plan {
  const device = find(plan, deviceOf(port));
  if (!device?.box || modeSetting(device, portName(port)) === mode) return plan;
  return patchBox(plan, device.id, { ports: { ...device.box.ports, [portName(port)]: mode } });
}

export function setInterface(plan: Plan, id: string, next: Interface): Plan {
  const box = find(plan, id)?.box;
  if (!box) return plan;
  const known = box.interfaces.some((entry) => entry.key === next.key);
  return patchBox(plan, id, { interfaces: known ? box.interfaces.map((entry) => (entry.key === next.key ? next : entry)) : [...box.interfaces, next] });
}

/** Gives a router an address in a VLAN, with DHCP, unless it has one already. */
export function giveVlan(plan: Plan, id: string, vlan: number, base = freeNetwork(plan, vlan)): Plan {
  if (find(plan, id)?.box?.interfaces.some((entry) => entry.key === `vlan:${vlan}`)) return plan;
  return setInterface(plan, id, gatewayIn(base, `vlan:${vlan}`));
}

/** Puts every wired machine of an area into its VLAN, by setting the switch ports they hang on. The Wi-Fi of the area follows. */
export function assignVlan(plan: Plan, area: string, vlan: number): Plan {
  let next = patchArea(plan, area, { vlan });
  const members = membersOf(plan, area);
  const old = plan.areas.find((entry) => entry.id === area)?.vlan ?? NATIVE_VLAN;
  for (const device of members) {
    if (device.box && device.model === 'ap') {
      // An access point with several networks has some for others, such as guests. Those stay as they are.
      const { ssids } = device.box;
      next = patchBox(next, device.id, { ssids: ssids.map((ssid) => (ssids.length === 1 || ssid.vlan === old ? { ...ssid, vlan } : ssid)) });
    }
    if (!device.host) continue;
    for (const cable of cablesOf(plan, device.id)) {
      next = setPortMode(next, farPort(cable, device.id), vlan === NATIVE_VLAN ? 'auto' : vlan);
    }
  }
  return next;
}

// --- Copies -------------------------------------------------------------------------------------

/**
 * The same things once more, with the cables between them. A copied router gets
 * networks of its own, because the same network in two places would never work.
 */
export function duplicate(plan: Plan, ids: ReadonlySet<string>, by: Point, area?: { from: string; to: string }): { plan: Plan; ids: string[] } {
  const originals = plan.devices.filter((device) => ids.has(device.id));
  let next = plan;
  const twin = new Map<string, string>();
  for (const device of originals) {
    const added = addDevices(next, { model: device.model, at: [{ x: device.x + by.x, y: device.y + by.y }], area: area && device.area === area.from ? area.to : device.area });
    next = added.plan;
    twin.set(device.id, added.ids[0]);
  }
  for (const device of originals) {
    const id = twin.get(device.id) as string;
    if (device.host) {
      const { addressing, uses, ssid } = device.host;
      // An address typed in by hand belongs to one machine only.
      next = patchHost(next, id, { addressing: addressing.mode === 'static' ? { mode: 'dhcp' } : addressing, uses: uses.map((use) => twin.get(use) ?? use), ssid });
    } else if (device.box) {
      const { interfaces, rules } = device.box;
      const lines = interfaces.filter(isLine).map(({ key }) => key);
      // Without the cable, the port of a line is an ordinary port again.
      const ports = Object.fromEntries(Object.entries(device.box.ports).filter(([name]) => !lines.includes(`port:${name}`)));
      next = patchBox(next, id, { ...device.box, ports, interfaces: [], tunnels: [] });
      const moved = new Map<string, string>();
      for (const entry of interfaces) {
        if (lines.includes(entry.key)) continue;
        // A public address belongs to one customer: the copy asks the provider for its own.
        if (entry.address.mode === 'dhcp' || entry.outside) {
          next = setInterface(next, id, { ...entry, address: { mode: 'dhcp' } });
          continue;
        }
        const prefix = Math.max(16, entry.address.prefix);
        const network = freeBlock(next, prefix);
        moved.set(cidrOf(entry.address.ip, entry.address.prefix), `${network}/${prefix}`);
        next = setInterface(next, id, gatewayAt(network, prefix, entry.key, entry.dhcp !== undefined));
      }
      // Rules that spoke of the old networks mean the new ones here.
      next = patchBox(next, id, { rules: rules.map((rule) => ({ ...rule, from: moved.get(rule.from) ?? rule.from, to: moved.get(rule.to) ?? rule.to })) });
    }
  }
  for (const cable of plan.cables) {
    const [a, b] = [twin.get(deviceOf(cable.a)), twin.get(deviceOf(cable.b))];
    if (!a || !b) continue;
    const made = connect(next, `${a}:${portName(cable.a)}`, `${b}:${portName(cable.b)}`);
    if ('refusal' in made) continue;
    const line = [cable.a, cable.b].every((port) => find(plan, deviceOf(port))?.box?.interfaces.some((entry) => entry.key === `port:${portName(port)}` && isLine(entry)));
    next = line ? lineBetween(made.plan, made.cable) : made.plan;
  }
  return { plan: next, ids: [...twin.values()] };
}

/** A whole department once more: its machines, its cables, and its cables to the rest of the house where ports are free. */
export function duplicateArea(plan: Plan, id: string): { plan: Plan; id: string; ids: string[] } {
  const area = plan.areas.find((entry) => entry.id === id) as Area;
  const members = membersOf(plan, id);
  const box = boundsOf(area, members);
  const corner = freeRoom(plan, box.width, box.height, { x: Math.min(...[...allBounds(plan).values()].map((entry) => entry.x)), y: box.y });
  const by = { x: corner.x - box.x, y: corner.y - box.y };
  const { en, vi } = textOf(area.name);
  const made = addArea(plan, { ...area, name: L(`${en} (copy)`, `${vi} (bản sao)`), x: corner.x, y: corner.y });
  const copy = duplicate(made.plan, new Set(members.map((device) => device.id)), by, { from: id, to: made.id });
  let next = copy.plan;
  members.forEach((device, index) => {
    for (const cable of cablesOf(plan, device.id)) {
      const far = farPort(cable, device.id);
      if (members.some((entry) => entry.id === deviceOf(far))) continue;
      const attempt = connectDevices(next, copy.ids[index], deviceOf(far));
      if ('refusal' in attempt) continue;
      next = attempt.plan;
      // Whatever the port at the other end was set to, this one is meant for the same.
      const other = find(plan, deviceOf(far));
      const end = deviceOf(attempt.cable.a) === copy.ids[index] ? attempt.cable.b : attempt.cable.a;
      const mode = other && modeSetting(other, portName(far));
      if (mode !== undefined && mode !== 'routed') next = setPortMode(next, end, mode);
    }
  });
  return { plan: next, id: made.id, ids: copy.ids };
}

/** Whose MAC address this is. */
export const byMac = (plan: Plan, mac: string): Device | undefined => plan.devices.find((device) => macOf(device.id) === mac);
