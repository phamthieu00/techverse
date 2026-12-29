import type { Machine, Model, PortSpec, World } from '../cli/console';
import { FortiMachine } from '../os/fortios';
import { IosMachine } from '../os/ios';
import { JunosMachine } from '../os/junos';
import { RosMachine } from '../os/routeros';
import { VrpMachine } from '../os/vrp';

/** Boxes that people really find in a rack, with the names their ports really have. */

const row = (count: number, name: (index: number) => string, speed = 1000): PortSpec[] => Array.from({ length: count }, (_, index) => ({ name: name(index), speed }));

export const MODELS = {
  c9300: { os: 'ios', name: 'C9300-24T', role: 'switch', ports: [...row(24, (n) => `GigabitEthernet1/0/${n + 1}`), ...row(4, (n) => `TenGigabitEthernet1/1/${n + 1}`, 10000)] },
  c9200: { os: 'ios', name: 'C9200L-24T-4G', role: 'switch', ports: row(28, (n) => `GigabitEthernet1/0/${n + 1}`) },
  isr4331: { os: 'ios', name: 'ISR4331/K9', role: 'router', ports: row(3, (n) => `GigabitEthernet0/0/${n}`) },
  s5735: { os: 'vrp', name: 'S5735-S24T4X', role: 'switch', ports: [...row(24, (n) => `GigabitEthernet0/0/${n + 1}`), ...row(4, (n) => `XGigabitEthernet0/0/${n + 1}`, 10000)] },
  ar651: { os: 'vrp', name: 'AR651', role: 'router', ports: row(6, (n) => `GigabitEthernet0/0/${n}`) },
  ex2300: { os: 'junos', name: 'EX2300-24T', role: 'switch', ports: row(24, (n) => `ge-0/0/${n}`) },
  mx150: { os: 'junos', name: 'MX150', role: 'router', ports: row(10, (n) => `ge-0/0/${n}`) },
  rb5009: { os: 'routeros', name: 'RB5009UG+S+', role: 'router', ports: row(8, (n) => `ether${n + 1}`) },
  fg100f: { os: 'fortios', name: 'FortiGate-100F', role: 'firewall', ports: [...['wan1', 'wan2', 'dmz'].map((name) => ({ name, speed: 1000 })), ...row(12, (n) => `port${n + 1}`)] },
} as const satisfies Record<string, Model>;

export type ModelId = keyof typeof MODELS;

/** The first half of a MAC address says who made the card. */
const MAKER: Record<Model['os'], string> = { ios: '00:1b:0d', vrp: '00:e0:fc', junos: '2c:6b:f5', routeros: '48:8f:5a', fortios: '00:09:0f' };
const twoDigits = (value: number): string => value.toString(16).padStart(2, '0');

export const macOf = (os: Model['os'] | 'host', index: number): string => `${os === 'host' ? '3c:52:82' : MAKER[os]}:${twoDigits((index * 37 + 16) % 256)}:${twoDigits((index * 91 + 74) % 256)}:${twoDigits((index * 53 + 11) % 256)}`;

export function build(model: Model, id: string, mac: string, world: World): Machine {
  switch (model.os) {
    case 'ios':
      return new IosMachine(id, model, mac, world);
    case 'vrp':
      return new VrpMachine(id, model, mac, world);
    case 'junos':
      return new JunosMachine(id, model, mac, world);
    case 'routeros':
      return new RosMachine(id, model, mac, world);
    case 'fortios':
      return new FortiMachine(id, model, mac, world);
  }
}
