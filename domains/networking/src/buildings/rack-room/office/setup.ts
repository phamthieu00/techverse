import { IP, PORT_PLAN, SWITCH_IDS, type DeviceId, type Media, type PortMode, type PortRef, type SwitchId } from './hardware';

export interface Cable {
  id: string;
  a: PortRef;
  b: PortRef;
  media: Media;
}

export type Addressing = { mode: 'dhcp' } | { mode: 'static'; ip: string; prefix: number; gateway: string; dns: string };

/**
 * Everything a person can change by hand: cables, plugs and settings. It is
 * plain data. What follows from it (lights, addresses, who is online) belongs
 * to the `World` and is never stored.
 */
export interface Setup {
  cables: Cable[];
  /** Devices whose power plug is out. */
  unplugged: DeviceId[];
  /** Electricity from the street. */
  mains: boolean;
  /** Spanning Tree, per switch. */
  stp: Record<SwitchId, boolean>;
  ports: Record<SwitchId, Record<string, PortMode>>;
  /** Hosts that are not in the list ask by DHCP. */
  addressing: Partial<Record<DeviceId, Addressing>>;
}

const cableId = (a: PortRef, b: PortRef): string => [a, b].sort().join('~');
export const cable = (a: PortRef, b: PortRef, media: Media = 'copper'): Cable => ({ id: cableId(a, b), a, b, media });

/** Radio links. They exist wherever the access point is running, and nobody can pull them out. */
export const AIR: readonly Cable[] = [cable('ap:air1', 'tablet:wlan0', 'air'), cable('ap:air2', 'guest:wlan0', 'air')];

/** From the desks to the sockets in the wall. */
const DESKS: Cable[] = [
  cable('pc1:eth0', 'panel:j1'),
  cable('pc2:eth0', 'panel:j2'),
  cable('phone:eth0', 'panel:j3'),
  cable('printer:eth0', 'panel:j4'),
  cable('camera:eth0', 'panel:j5'),
  cable('ap:eth0', 'panel:j6'),
];

/** The rack as a careful person would cable it: every VLAN on its own ports, and a ring of three uplinks. */
export const RACK_CABLES: Cable[] = [
  cable('internet:line', 'ont:pon', 'fibre'),
  cable('ont:lan', 'router:wan'),
  cable('router:lan', 'core:7'),
  cable('core:s1', 'acc1:s1', 'fibre'),
  cable('core:s2', 'acc2:s1', 'fibre'),
  cable('acc1:s2', 'acc2:s2', 'fibre'),
  cable('srv:eth0', 'core:1'),
  cable('nas:eth0', 'core:2'),
  cable('panel:1', 'acc1:1'),
  cable('panel:2', 'acc1:2'),
  cable('panel:3', 'acc1:7'),
  cable('panel:4', 'acc2:4'),
  cable('panel:5', 'acc2:9'),
  cable('panel:6', 'acc1:11'),
];

export const staticAddress = (ip: string, gateway: string, dns: string = IP.server): Addressing => ({ mode: 'static', ip, prefix: 24, gateway, dns });

function base(cables: Cable[]): Setup {
  return {
    cables: cables.map((entry) => ({ ...entry })),
    unplugged: [],
    mains: true,
    stp: { core: true, acc1: true, acc2: true },
    ports: Object.fromEntries(SWITCH_IDS.map((id) => [id, { ...PORT_PLAN[id] }])) as Setup['ports'],
    addressing: {
      srv: staticAddress(IP.server, '192.168.20.1'),
      nas: staticAddress(IP.nas, '192.168.20.1'),
      printer: staticAddress(IP.printer, '192.168.10.1'),
    },
  };
}

/** A normal working day. Your laptop is still in its bag. */
export const workingOffice = (): Setup => base([...DESKS, ...RACK_CABLES]);

/** Moving day: everything is screwed into the rack and every desk reaches its wall socket, but no patch cable is in. */
export const emptyRack = (): Setup => base(DESKS);
