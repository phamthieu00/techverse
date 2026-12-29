import { L } from '@techverse/i18n';
import type { Job, Objective } from '../../../live/job';
import type { Blueprint, DeviceSpec, Event, HostSpec, Lab } from '../lab/lab';
import type { Box, Iface } from '../net/model';

export interface ConsoleJob extends Job<Lab, Event[]> {
  plan: Blueprint;
  /** The console that is open at the start. */
  first: string;
}

type JobSpec = Omit<ConsoleJob, 'setup'>;

export const consoleJob = (spec: JobSpec): ConsoleJob => ({ ...spec, setup: () => [] });

export type Step = Objective<Lab>;

// --- Reading a network ------------------------------------------------------------------------------------

export const boxOf = (lab: Lab, id: string): Box => lab.state().fabric.boxes.get(id) as Box;
export const ifaceOf = (lab: Lab, id: string, name: string): Iface | undefined => boxOf(lab, id).ifaces[name];

/** How many OSPF neighbours have the whole picture. */
export const friends = (lab: Lab, id: string): number => (lab.state().neighbors.get(id) ?? []).filter((entry) => entry.state === 'Full').length;

export const allSaved = (lab: Lab, ...ids: string[]): boolean => ids.every((id) => lab.machines.get(id)?.saved === true);

// --- Things every plan needs ---------------------------------------------------------------------------------

export const gi = (port: number): string => `GigabitEthernet1/0/${port}`;
export const te = (port: number): string => `TenGigabitEthernet1/1/${port}`;
export const ge = (port: number): string => `GigabitEthernet0/0/${port}`;

const THEIRS = L('This router belongs to the provider. You only see the cable.', 'Router này của nhà mạng. Bạn chỉ thấy sợi cáp của họ.');

/** A provider: one cable to the customer, and a website behind it. */
export const provider = (id: string, at: readonly [number, number], name: string, ...lines: string[]): DeviceSpec => ({ id, model: 'isr4331', at, locked: THEIRS, boot: [`hostname ${name}`, ...lines] });

/** `198.51.100.10`: a web server somewhere on the internet. */
export const website = (at: readonly [number, number], id = 'web', address = '198.51.100.10/24 via 198.51.100.1', name = 'WEBSITE'): HostSpec => ({ id, name, at, address, kind: 'cloud', services: [{ proto: 'tcp', port: 443 }, { proto: 'tcp', port: 80 }] });

export const port = (name: string, ...lines: string[]): string[] => [`interface ${name}`, ...lines];
