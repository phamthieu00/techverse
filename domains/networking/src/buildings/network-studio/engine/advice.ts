import { L, type LocalizedText } from '@techverse/i18n';
import { closedPorts } from '../../../live/spanning-tree';
import { contains, formatIp, parseCidr, parseIp, subnetInfo, type Cidr } from '../../../sim/addr';
import { NATIVE_VLAN, REACH } from '../model/catalog';
import { giveVlan, patchBox, setInterface } from '../model/edits';
import { cidrOf, deviceOf, modelOf, overlap, portName, textOf, type Cable, type Device, type Interface, type Plan, type PortRef } from '../model/plan';
import type { Studio } from './studio';

export interface Advice {
  id: string;
  tone: 'warn' | 'bad' | 'info';
  text: LocalizedText;
  /** What it is about, to be shown when it is clicked. */
  devices: string[];
  /** A repair that can be done with one button. */
  fix?: { label: LocalizedText; apply(plan: Plan): Plan };
}

// --- Who is in one network with whom ---------------------------------------------------

/** Things that belong together, joined pair by pair. */
class Groups {
  private readonly parent = new Map<string, string>();

  find(item: string): string {
    let root = item;
    for (let next = this.parent.get(root); next !== undefined; next = this.parent.get(root)) root = next;
    if (root !== item) this.parent.set(item, root);
    return root;
  }

  /** Says whether this has brought two groups together. */
  join(a: string, b: string): boolean {
    const [left, right] = [this.find(a), this.find(b)];
    if (left === right) return false;
    this.parent.set(right, left);
    return true;
  }
}

/** One network without a router in between: whoever is in it hears the broadcasts of the others. */
interface Segment {
  /** The number it has on the first box that knows it by one. */
  vlan: number | null;
  hosts: Device[];
  legs: { device: Device; spec: Interface }[];
  /** Boxes that are in this VLAN, with or without an address in it. */
  boxes: { device: Device; vlan: number }[];
  /** A provider hands out addresses here. */
  provider: boolean;
}

function segmentsOf(studio: Studio, known: ReadonlyMap<string, Device>): Segment[] {
  const { plan } = studio;
  const vlans = new Set([NATIVE_VLAN]);
  for (const { box } of plan.devices) {
    for (const mode of Object.values(box?.ports ?? {})) if (typeof mode === 'number') vlans.add(mode);
    for (const { vlan } of box?.ssids ?? []) vlans.add(vlan);
    for (const { key } of box?.interfaces ?? []) if (key.startsWith('vlan:')) vlans.add(Number(key.slice(5)));
  }
  const groups = new Groups();
  const used = new Set<string>();
  /** Which network each kind of frame on this end of a cable belongs to. Key 0: frames without a tag. */
  const ends = (port: PortRef): Map<number, string> => {
    const device = known.get(deviceOf(port));
    if (device?.host) return new Map([[0, device.id]]);
    const mode = studio.modeOf(port);
    if (mode === undefined || mode === 'routed') return new Map([[0, port]]);
    if (mode !== 'trunk') return new Map([[0, `${deviceOf(port)}|${mode}`]]);
    return new Map([...vlans].map((vlan) => [vlan === NATIVE_VLAN ? 0 : vlan, `${deviceOf(port)}|${vlan}`]));
  };
  const tie = (a: PortRef, b: PortRef) => {
    const far = ends(b);
    for (const [tag, node] of ends(a)) {
      used.add(node);
      const other = far.get(tag);
      if (other !== undefined) groups.join(node, other);
    }
    for (const node of far.values()) used.add(node);
  };
  for (const { a, b } of plan.cables) if (known.has(deviceOf(a)) && known.has(deviceOf(b))) tie(a, b);
  for (const link of studio.links.values()) if (link.media === 'air') tie(link.a, link.b);

  const segments = new Map<string, Segment>();
  const at = (node: string): Segment => {
    const root = groups.find(node);
    let segment = segments.get(root);
    if (!segment) {
      segment = { vlan: null, hosts: [], legs: [], boxes: [], provider: false };
      segments.set(root, segment);
    }
    return segment;
  };
  for (const node of used) {
    const [id, vlan] = node.split('|');
    const device = known.get(deviceOf(`${id}:`));
    if (vlan !== undefined && device) {
      const segment = at(node);
      segment.vlan ??= Number(vlan);
      segment.boxes.push({ device, vlan: Number(vlan) });
    } else if (known.get(id)?.host) {
      at(node).hosts.push(known.get(id) as Device);
    } else if (known.get(deviceOf(id))?.model === 'internet') {
      at(node).provider = true;
    }
  }
  for (const device of plan.devices) {
    for (const spec of device.box?.interfaces ?? []) {
      const node = spec.key.startsWith('vlan:') ? `${device.id}|${spec.key.slice(5)}` : `${device.id}:${spec.key.slice(5)}`;
      if (used.has(node)) at(node).legs.push({ device, spec });
    }
  }
  return [...segments.values()];
}

// --- Words ---------------------------------------------------------------------------------

/** `PC 1, PC 2 and 5 more` */
function listOf(devices: readonly Device[]): LocalizedText {
  const shown = devices.slice(0, devices.length > 3 ? 2 : 3).map((device) => textOf(device.name));
  const more = devices.length - shown.length;
  return L(`${shown.map(({ en }) => en).join(', ')}${more > 0 ? ` and ${more} more` : ''}`, `${shown.map(({ vi }) => vi).join(', ')}${more > 0 ? ` và ${more} thiết bị nữa` : ''}`);
}

const idsOf = (devices: readonly Device[]): string[] => [...new Set(devices.map((device) => device.id))];
const networkOf = ({ address }: Interface): string | null => (address.mode === 'static' ? cidrOf(address.ip, address.prefix) : null);
const overlapping = (a: string, b: string): boolean => overlap(parseCidr(a) as Cidr, parseCidr(b) as Cidr);
const rangeSize = ({ dhcp }: Interface): number => (dhcp ? Math.max(0, (parseIp(dhcp.last) ?? -1) - (parseIp(dhcp.first) ?? 0) + 1) : 0);

// --- Advice ------------------------------------------------------------------------------------

/** What an experienced colleague would say about this design. The most important thing first. */
export function adviseOn(studio: Studio): Advice[] {
  const { plan } = studio;
  const known = new Map(plan.devices.map((device) => [device.id, device]));
  const wired = new Set(plan.cables.flatMap(({ a, b }) => [deviceOf(a), deviceOf(b)]));
  const advice: Advice[] = [
    ...aboutInternet(plan, wired),
    ...aboutLooseEnds(studio, wired),
    ...aboutPower(studio, known),
    ...aboutCircles(studio, known),
    ...aboutCables(studio, known),
    ...aboutTunnels(studio, known),
  ];
  const segments = segmentsOf(studio, known);
  advice.push(...aboutAddresses(studio, segments), ...aboutOverlaps(plan, known, segments));
  const order = { bad: 0, warn: 1, info: 2 };
  return advice.map((entry, index) => ({ entry, index })).sort((a, b) => order[a.entry.tone] - order[b.entry.tone] || a.index - b.index).map(({ entry }) => entry);
}

function aboutInternet(plan: Plan, wired: ReadonlySet<string>): Advice[] {
  const lines = plan.devices.filter((device) => device.model === 'internet');
  const users = plan.devices.filter((device) => device.host?.uses.includes('internet'));
  if (lines.length === 0) {
    if (users.length === 0) return [];
    return [{ id: 'no-internet', tone: 'warn', devices: idsOf(users), text: L('There is no internet here yet. Add an internet provider and connect it to a router.', 'Ở đây chưa có Internet. Hãy thêm một nhà mạng rồi nối nó vào router.') }];
  }
  if (lines.some((line) => wired.has(line.id))) return [];
  return [{ id: 'internet-loose', tone: 'warn', devices: idsOf(lines), text: L('The internet provider is there, but no cable leads to it. Connect it to the WAN port of a router.', 'Nhà mạng đã có, nhưng chưa có dây nào dẫn tới. Hãy nối nó vào cổng WAN của router.') }];
}

function aboutLooseEnds(studio: Studio, wired: ReadonlySet<string>): Advice[] {
  const { devices } = studio.plan;
  const loose = devices.filter((device) => !wired.has(device.id) && device.model !== 'internet' && devices.length > 1);
  const stations = devices.filter((device) => (device.box?.ssids.length ?? 0) > 0);
  const hears = (device: Device, ssid?: string) => stations.some((ap) => Math.hypot(ap.x - device.x, ap.y - device.y) <= REACH && (!ssid || ap.box?.ssids.some((entry) => entry.name === ssid)));
  const radios = loose.filter((device) => device.host && modelOf(device).radio);
  const lonely = loose.filter((device) => !radios.includes(device));
  const deaf = radios.filter((device) => !hears(device));
  const picky = radios.filter((device) => device.host?.ssid && hears(device) && !hears(device, device.host.ssid));
  const advice: Advice[] = [];
  if (lonely.length > 0) {
    const { en, vi } = listOf(lonely);
    advice.push({ id: 'loose', tone: 'warn', devices: idsOf(lonely), text: L(`Not connected to anything: ${en}. Draw a cable to a switch or a router.`, `Chưa nối vào đâu: ${vi}. Hãy kéo dây tới một switch hay router.`) });
  }
  if (deaf.length > 0) {
    const { en, vi } = listOf(deaf);
    advice.push({ id: 'no-wifi', tone: 'warn', devices: idsOf(deaf), text: L(`No Wi-Fi within reach: ${en}. Move closer to an access point, or add one.`, `Không có Wi-Fi trong tầm sóng: ${vi}. Hãy dời lại gần một bộ phát, hoặc thêm một bộ phát.`) });
  }
  for (const ssid of new Set(picky.map((device) => device.host?.ssid ?? ''))) {
    const seekers = picky.filter((device) => device.host?.ssid === ssid);
    const { en, vi } = listOf(seekers);
    advice.push({ id: `ssid-${ssid}`, tone: 'warn', devices: idsOf(seekers), text: L(`Looking for the Wi-Fi “${ssid}”, which no access point nearby offers: ${en}.`, `Đang tìm Wi-Fi “${ssid}”, mà không bộ phát nào gần đó có: ${vi}.`) });
  }
  return advice;
}

function aboutPower(studio: Studio, known: ReadonlyMap<string, Device>): Advice[] {
  const hungry = new Map<string, Device[]>();
  const plain: Device[] = [];
  for (const { a, b } of studio.plan.cables) {
    for (const [one, other] of [[a, b], [b, a]]) {
      const [device, feeder] = [known.get(deviceOf(one)), known.get(deviceOf(other))];
      if (!device?.on || !feeder || modelOf(device).draws === undefined || studio.poe.has(device.id)) continue;
      const box = studio.starved.get(device.id);
      if (box !== undefined) hungry.set(box, [...(hungry.get(box) ?? []), device]);
      else if (modelOf(feeder).poe === undefined) plain.push(device);
    }
  }
  const advice: Advice[] = [];
  if (plain.length > 0) {
    const { en, vi } = listOf(plain);
    advice.push({ id: 'no-poe', tone: 'bad', devices: idsOf(plain), text: L(`No power: ${en}. They have no plug of their own, and what they are connected to gives no power through the cable. Use a switch with PoE.`, `Không có điện: ${vi}. Chúng không có phích cắm riêng, mà thiết bị đầu kia lại không cấp điện qua dây. Hãy dùng switch có PoE.`) });
  }
  for (const [id, devices] of hungry) {
    const box = known.get(id);
    if (!box) continue;
    const [{ en, vi }, who] = [textOf(box.name), listOf(devices)];
    const watts = modelOf(box).poe;
    advice.push({ id: `poe-${id}`, tone: 'bad', devices: [id, ...idsOf(devices)], text: L(`${en} has given away all of its ${watts} W, and nothing is left for ${who.en}. Move something to another PoE switch.`, `${vi} đã cấp hết ${watts} W, không còn điện cho ${who.vi}. Hãy chuyển bớt sang một switch PoE khác.`) });
  }
  return advice;
}

function aboutCircles(studio: Studio, known: ReadonlyMap<string, Device>): Advice[] {
  const { plan } = studio;
  const switches = plan.devices.filter((device) => device.box).map((device) => device.id);
  const switched = (port: PortRef) => {
    const mode = studio.modeOf(port);
    return mode !== undefined && mode !== 'routed';
  };
  const between = plan.cables.filter(({ a, b }) => switched(a) && switched(b));
  const place = (port: PortRef) => modelOf(known.get(deviceOf(port)) as Device).ports.findIndex(({ name }) => name === portName(port));
  const closed = closedPorts<PortRef>(between, { switches, guarded: (id) => known.get(id)?.box?.stp ?? false, price: (link) => ((link as Cable).media === 'fibre' ? 2 : 4), order: place });
  const groups = new Groups();
  const circle = between.filter(({ a, b }) => !closed.has(a) && !closed.has(b)).filter(({ a, b }) => !groups.join(deviceOf(a), deviceOf(b)));
  if (circle.length === 0) return [];
  const devices = idsOf(circle.flatMap(({ a, b }) => [known.get(deviceOf(a)) as Device, known.get(deviceOf(b)) as Device]));
  return [
    {
      id: 'circle',
      tone: 'bad',
      devices,
      text: L('Some cables form a circle, and Spanning Tree is off. A single broadcast goes round for ever and brings everything down.', 'Có những sợi dây tạo thành vòng tròn, mà Spanning Tree lại tắt. Chỉ một khung tin broadcast cũng chạy vòng mãi và làm sập tất cả.'),
      fix: {
        label: L('Turn Spanning Tree on', 'Bật Spanning Tree'),
        apply: (current) => current.devices.reduce((sofar, device) => (device.box && !device.box.stp ? patchBox(sofar, device.id, { stp: true }) : sofar), current),
      },
    },
  ];
}

function aboutCables(studio: Studio, known: ReadonlyMap<string, Device>): Advice[] {
  const advice: Advice[] = [];
  for (const { id, a, b } of studio.plan.cables) {
    const [left, right] = [known.get(deviceOf(a)), known.get(deviceOf(b))];
    if (!left || !right) continue;
    for (const [device, port] of [[left, a], [right, b]] as const) {
      if (studio.modeOf(port) !== 'routed' || device.box?.interfaces.some((entry) => entry.key === `port:${portName(port)}`)) continue;
      const { en, vi } = textOf(device.name);
      const name = portName(port).toUpperCase();
      advice.push({ id: `bare-${port}`, tone: 'warn', devices: [device.id], text: L(`Port ${name} of ${en} works on its own (routed) but has no address, so nothing gets through. Give it one, or let it switch again.`, `Cổng ${name} của ${vi} đang chạy riêng (routed) mà chưa có địa chỉ, nên không gì qua được. Hãy đặt địa chỉ cho nó, hoặc cho nó chuyển mạch lại.`) });
    }
    const [one, other] = [studio.modeOf(a), studio.modeOf(b)];
    const plain = (mode: typeof one) => (mode === 'trunk' ? NATIVE_VLAN : typeof mode === 'number' ? mode : null);
    if (plain(one) === null || plain(other) === null || plain(one) === plain(other)) continue;
    const [from, to] = [textOf(left.name), textOf(right.name)];
    advice.push({ id: `mismatch-${id}`, tone: 'warn', devices: [left.id, right.id], text: L(`The cable between ${from.en} and ${to.en} is in VLAN ${plain(one)} at one end and in VLAN ${plain(other)} at the other. Set both ports the same.`, `Sợi dây giữa ${from.vi} và ${to.vi} thuộc VLAN ${plain(one)} ở đầu này và VLAN ${plain(other)} ở đầu kia. Hãy đặt hai cổng giống nhau.`) });
  }
  return advice;
}

function aboutTunnels(studio: Studio, known: ReadonlyMap<string, Device>): Advice[] {
  return studio.plan.devices.flatMap((device) =>
    (device.box?.tunnels ?? []).flatMap(({ peer }): Advice[] => {
      const other = known.get(peer);
      if (!other || other.box?.tunnels.some((tunnel) => tunnel.peer === device.id)) return [];
      const [mine, theirs] = [textOf(device.name), textOf(other.name)];
      return [{ id: `tunnel-${device.id}-${peer}`, tone: 'warn', devices: [device.id, peer], text: L(`${mine.en} has a VPN tunnel to ${theirs.en}, but ${theirs.en} has none back. A tunnel needs both ends.`, `${mine.vi} có đường hầm VPN tới ${theirs.vi}, nhưng ${theirs.vi} chưa có chiều ngược lại. Đường hầm phải có đủ hai đầu.`) }];
    }),
  );
}

/** Addresses: who hands them out, whether there are enough, and whether those typed in by hand fit. */
function aboutAddresses(studio: Studio, segments: readonly Segment[]): Advice[] {
  const advice: Advice[] = [];
  for (const { vlan, hosts, legs, boxes, provider } of segments) {
    const askers = hosts.filter((host) => host.host?.addressing.mode === 'dhcp');
    const servers = legs.filter(({ spec }) => spec.dhcp && spec.address.mode === 'static');
    const key = vlan === null ? hosts.map(({ id }) => id).join() : `${boxes[0].device.id}-${vlan}`;
    const [en, vi] = vlan === null ? ['this network', 'mạng này'] : [`VLAN ${vlan}`, `VLAN ${vlan}`];
    if (askers.length > 0 && servers.length === 0 && !provider) {
      const { apply, router } = whoCanServe(boxes, legs);
      const who = listOf(askers);
      const name = router && textOf(router.name);
      advice.push({
        id: `dhcp-${key}`,
        tone: 'bad',
        devices: idsOf(router ? [router, ...askers] : askers),
        text: name
          ? L(`Nobody hands out addresses in ${en}, so ${who.en} cannot start. ${name.en} could do it.`, `Trong ${vi} không ai phát địa chỉ, nên ${who.vi} không bắt đầu được. ${name.vi} làm được việc đó.`)
          : L(`Nobody hands out addresses in ${en}, so ${who.en} cannot start. A router has to be connected to it.`, `Trong ${vi} không ai phát địa chỉ, nên ${who.vi} không bắt đầu được. Phải có một router nối vào đó.`),
        ...(apply && name && { fix: { label: L(`Let ${name.en} do it`, `Để ${name.vi} làm`), apply } }),
      });
    }
    const room = servers.reduce((sum, { spec }) => sum + rangeSize(spec), 0);
    if (servers.length > 0 && askers.length > room) {
      const [{ device, spec }] = servers;
      const { en: box, vi: hop } = textOf(device.name);
      const wider = widen(spec);
      advice.push({
        id: `range-${key}`,
        tone: 'bad',
        devices: [device.id],
        text: L(`${askers.length} machines in ${en} ask for an address, and ${box} has only ${room} to give.`, `${askers.length} máy trong ${vi} cần địa chỉ, mà ${hop} chỉ có ${room} địa chỉ để cấp.`),
        ...(wider && { fix: { label: L('Hand out the whole network', 'Phát hết cả mạng'), apply: (plan) => setInterface(plan, device.id, wider) } }),
      });
    }
    const [first, second] = [...new Map(servers.map((entry) => [networkOf(entry.spec), entry])).values()];
    if (second) {
      const [one, other] = [textOf(first.device.name), textOf(second.device.name)];
      advice.push({ id: `servers-${key}`, tone: 'bad', devices: idsOf([first.device, second.device]), text: L(`${one.en} and ${other.en} both hand out addresses in ${en}, each for a different network. Whoever answers first wins, and half of the machines end up in the wrong one.`, `${one.vi} và ${other.vi} cùng phát địa chỉ trong ${vi}, mỗi bên một mạng khác nhau. Ai trả lời trước thì thắng, và một nửa số máy sẽ rơi vào sai mạng.`) });
    }
    const holders = new Map<string, Device>();
    for (const host of hosts) {
      const ip = studio.hosts.get(host.id)?.ip;
      const holder = ip ? holders.get(ip) : undefined;
      if (ip && !holder) holders.set(ip, host);
      if (!ip || !holder) continue;
      const [one, other] = [textOf(holder.name), textOf(host.name)];
      advice.push({ id: `same-${host.id}`, tone: 'bad', devices: [holder.id, host.id], text: L(`${one.en} and ${other.en} both use ${ip}, so each of them gets only a part of its answers. Let one of them ask the router for an address.`, `${one.vi} và ${other.vi} cùng dùng ${ip}, nên mỗi máy chỉ nhận được một phần câu trả lời. Hãy để một máy tự xin địa chỉ từ router.`) });
    }
    const networks = legs.flatMap(({ spec }) => networkOf(spec) ?? []);
    for (const host of hosts) {
      const addressing = host.host?.addressing;
      const ip = addressing?.mode === 'static' ? parseIp(addressing.ip) : null;
      if (addressing?.mode !== 'static' || ip === null || networks.length === 0 || networks.some((network) => contains(parseCidr(network) as Cidr, ip))) continue;
      const name = textOf(host.name);
      advice.push({ id: `stranger-${host.id}`, tone: 'bad', devices: [host.id], text: L(`${name.en} has the address ${addressing.ip} typed in, but its network is ${networks[0]}. It cannot talk to anybody there.`, `${name.vi} được gõ tay địa chỉ ${addressing.ip}, nhưng mạng của nó là ${networks[0]}. Nó không nói chuyện được với ai ở đó.`) });
    }
  }
  for (const [id, { address }] of studio.hosts) {
    if (address.state !== 'conflict') continue;
    const { en, vi } = studio.nameOf(id);
    advice.push({ id: `conflict-${id}`, tone: 'bad', devices: [id], text: L(`${en} wants to use ${address.ip}, but another machine already has that address.`, `${vi} muốn dùng ${address.ip}, nhưng một máy khác đã giữ địa chỉ đó.`) });
  }
  return advice;
}

/** The router that is closest to handing out addresses here, and the change that makes it do so. */
function whoCanServe(boxes: Segment['boxes'], legs: Segment['legs']): { router?: Device; apply?: (plan: Plan) => Plan } {
  const ready = legs.find(({ spec }) => spec.address.mode === 'static' && !spec.outside);
  if (ready) {
    const wider = widen(ready.spec);
    return { router: ready.device, apply: wider && ((plan) => setInterface(plan, ready.device.id, wider)) };
  }
  const routers = boxes.filter(({ device }) => modelOf(device).routes);
  const pick = routers.find(({ device }) => device.box?.interfaces.some((entry) => entry.dhcp)) ?? routers[0];
  return pick ? { router: pick.device, apply: (plan) => giveVlan(plan, pick.device.id, pick.vlan) } : {};
}

/** The same address with a range that takes in the whole network, or undefined when that is what it has. */
function widen(spec: Interface): Interface | undefined {
  if (spec.address.mode !== 'static') return undefined;
  const { firstHost, lastHost } = subnetInfo(parseIp(spec.address.ip) ?? 0, spec.address.prefix);
  const [first, last] = [formatIp(firstHost), formatIp(lastHost)];
  if (spec.dhcp?.first === first && spec.dhcp.last === last) return undefined;
  return { ...spec, dhcp: { first, last, dns: spec.dhcp?.dns ?? '' } };
}

/** The same network in two places. Two companies that never meet may both have it; two that are joined may not. */
function aboutOverlaps(plan: Plan, known: ReadonlyMap<string, Device>, segments: readonly Segment[]): Advice[] {
  const companies = new Groups();
  const outward = (port: PortRef) => {
    const device = known.get(deviceOf(port));
    return !device?.box || device.box.interfaces.some((entry) => entry.outside && entry.key === `port:${portName(port)}`);
  };
  for (const { a, b } of plan.cables) if (!outward(a) && !outward(b)) companies.join(deviceOf(a), deviceOf(b));
  for (const { id, box } of plan.devices) for (const { peer } of box?.tunnels ?? []) companies.join(id, peer);
  const home = new Map(segments.flatMap((segment) => segment.legs.map(({ device, spec }) => [`${device.id} ${spec.key}`, segment] as const)));
  const nets = plan.devices.flatMap((device) => (device.box?.interfaces ?? []).flatMap((spec) => (spec.address.mode === 'static' ? [{ device, spec, ip: spec.address.ip, cidr: networkOf(spec) as string, company: companies.find(device.id), segment: home.get(`${device.id} ${spec.key}`) }] : [])));
  const advice: Advice[] = [];
  nets.forEach((one, index) => {
    for (const other of nets.slice(index + 1)) {
      if (one.company !== other.company || !overlapping(one.cidr, other.cidr)) continue;
      const [mine, theirs] = [textOf(one.device.name), textOf(other.device.name)];
      const id = `${one.device.id}.${one.spec.key}-${other.device.id}.${other.spec.key}`;
      const devices = idsOf([one.device, other.device]);
      if (one.device === other.device) {
        advice.push({ id: `overlap-${id}`, tone: 'bad', devices, text: L(`${mine.en} has the network ${one.cidr} on two sides at once and cannot know which one is meant. Give one of them other addresses.`, `${mine.vi} có mạng ${one.cidr} ở cả hai phía nên không biết phải gửi về phía nào. Hãy đổi địa chỉ của một phía.`) });
      } else if (one.segment !== undefined && one.segment === other.segment) {
        if (one.ip === other.ip) advice.push({ id: `twins-${id}`, tone: 'bad', devices, text: L(`${mine.en} and ${theirs.en} both have the address ${one.ip} in the same network. Only one of them can.`, `${mine.vi} và ${theirs.vi} cùng mang địa chỉ ${one.ip} trong một mạng. Chỉ một trong hai được giữ nó.`) });
      } else {
        advice.push({ id: `overlap-${id}`, tone: 'bad', devices, text: L(`${mine.en} and ${theirs.en} are joined, and both use ${one.cidr}. A computer there looks for the other side in its own room and never finds it. One of them needs other addresses.`, `${mine.vi} và ${theirs.vi} đã nối với nhau mà cùng dùng ${one.cidr}. Máy ở đó đi tìm phía bên kia ngay trong phòng mình nên không bao giờ thấy. Một bên phải đổi địa chỉ.`) });
      }
    }
  });
  return advice;
}

// --- What hangs on what --------------------------------------------------------------------------

/** Machines that lose their way to the internet when this device goes down. */
export function dependants(plan: Plan, id: string): string[] {
  const usual = reached(plan, null);
  const without = reached(plan, id);
  return plan.devices.filter((device) => device.id !== id && usual.has(device.id) && !without.has(device.id)).map((device) => device.id);
}

/** Every device that a cable, or the air at the end of one, joins to a provider. */
function reached(plan: Plan, gone: string | null): Set<string> {
  const alive = new Map(plan.devices.filter((device) => device.on && device.id !== gone).map((device) => [device.id, device]));
  const cables = new Map<string, string[]>();
  for (const { a, b } of plan.cables) {
    const [from, to] = [deviceOf(a), deviceOf(b)];
    if (!alive.has(from) || !alive.has(to)) continue;
    cables.set(from, [...(cables.get(from) ?? []), to]);
    cables.set(to, [...(cables.get(to) ?? []), from]);
  }
  const found = new Set([...alive.values()].filter((device) => device.model === 'internet').map((device) => device.id));
  // A set may grow while it is walked through, and this walk counts on it.
  for (const next of found) {
    // Nothing goes through a computer.
    if (!alive.get(next)?.host) for (const far of cables.get(next) ?? []) found.add(far);
  }
  const wired = new Set(plan.cables.flatMap(({ a, b }) => [deviceOf(a), deviceOf(b)]));
  const stations = [...found].flatMap((entry) => alive.get(entry) ?? []).filter((device) => (device.box?.ssids.length ?? 0) > 0);
  for (const device of alive.values()) {
    if (!device.host || !modelOf(device).radio || wired.has(device.id)) continue;
    const { ssid } = device.host;
    if (stations.some((ap) => Math.hypot(ap.x - device.x, ap.y - device.y) <= REACH && (ssid === '' || ap.box?.ssids.some((entry) => entry.name === ssid)))) found.add(device.id);
  }
  return found;
}
