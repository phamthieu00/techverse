import type { Job } from '../../../live/job';
import { parseCidr, parseIp, contains, type Cidr } from '../../../sim/addr';
import type { Studio } from '../engine/studio';
import type { ModelId } from '../model/catalog';
import { connectDevices, dropDevices, type Point } from '../model/edits';
import { cablesOf, cidrOf, deviceOf, farPort, find, modelOf, type Device, type Plan } from '../model/plan';

/** A job in the studio starts from a design and is judged from the network that runs it. */
export interface StudioJob extends Job<Studio, Plan> {
  /** Without the forms that build whole departments, where building one is the job. */
  byHand?: boolean;
}

export const edit = (studio: Studio, change: (plan: Plan) => Plan): void => studio.apply(change(studio.plan));

// --- Questions about the network. They never ask how it was built, so every way counts. ---

export const works = (studio: Studio, device: string, need: string): boolean => studio.hosts.get(device)?.needs.some((entry) => entry.need.id === need && entry.state === 'ok') === true;
export const isComputer = (device: Device): boolean => device.model === 'pc' || device.model === 'laptop' || device.model === 'mobile';
/** A box with a door to the street, which excludes core switches. */
export const isGateway = (device: Device): boolean => modelOf(device).wan !== undefined;
/** A provider has given it a public address. Its address inside the house says nothing about that. */
export const isOnline = (studio: Studio, router: string): boolean => [...(studio.boxes.get(router)?.legs.values() ?? [])].some((leg) => leg.outside && leg.ip !== null);
export const isSwitch = (device: Device): boolean => device.model.includes('switch');

export const online = (studio: Studio): Device[] => studio.plan.devices.filter((device) => isComputer(device) && works(studio, device.id, 'internet'));

/** The VLAN of the switch port a machine hangs on. */
export function vlanOf(studio: Studio, id: string): number | null {
  const [cable] = cablesOf(studio.plan, id);
  const mode = cable && studio.modeOf(farPort(cable, id));
  return typeof mode === 'number' ? mode : null;
}

/** The networks that a machine's address belongs to, among all that some box has an address in. */
export function networkOf(studio: Studio, id: string): string | null {
  const ip = parseIp(studio.addressOf(id) ?? '');
  if (ip === null) return null;
  for (const { box } of studio.plan.devices) {
    for (const { address } of box?.interfaces ?? []) {
      if (address.mode !== 'static') continue;
      const cidr = cidrOf(address.ip, address.prefix);
      if (contains(parseCidr(cidr) as Cidr, ip)) return cidr;
    }
  }
  return null;
}

/** Everything a router looks after: where its cables and its Wi-Fi lead, up to the street and to the next router. */
export function siteOf(studio: Studio, router: string): Set<string> {
  const { plan } = studio;
  const found = new Set([router]);
  // A set may grow while it is walked through, and this walk counts on it.
  for (const id of found) {
    for (const cable of cablesOf(plan, id)) {
      const far = find(plan, deviceOf(farPort(cable, id)));
      if (far && far.model !== 'internet' && !isGateway(far)) found.add(far.id);
    }
  }
  for (const id of studio.hosts.keys()) {
    const wifi = studio.wifiOf(id);
    if (wifi && found.has(wifi.ap)) found.add(id);
  }
  return found;
}

/** Whether somebody here has reached somebody there with a ping, at the address in use now. */
export function pinged(studio: Studio, from: ReadonlySet<string>, to: ReadonlySet<string>, state: 'ok' | 'lost'): boolean {
  const addresses = new Set([...to].flatMap((id) => (studio.hosts.has(id) ? [studio.addressOf(id)] : [])));
  return studio.pings.some((ping) => ping.state === state && from.has(ping.from) && addresses.has(ping.to));
}

// --- One way to do it. Asking twice must not build twice. ---

export const joined = (plan: Plan, a: string, b: string): boolean => cablesOf(plan, a).some((cable) => deviceOf(farPort(cable, a)) === b);

export function join(plan: Plan, a: string, b: string): Plan {
  if (joined(plan, a, b)) return plan;
  const made = connectDevices(plan, a, b);
  return 'refusal' in made ? plan : made.plan;
}

/** The first device that will do, or a new one. */
export function have(plan: Plan, test: (device: Device) => boolean, model: ModelId, at: Point): { plan: Plan; id: string } {
  const known = plan.devices.find(test);
  if (known) return { plan, id: known.id };
  const made = dropDevices(plan, model, 1, at);
  return { plan: made.plan, id: made.ids[0] };
}
