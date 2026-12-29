import type { LocalizedText } from '@techverse/i18n';
import { JobRun as LiveRun, type Job as LiveJob, type Objective as LiveObjective } from '../../../live/job';
import type { Addressing } from '../../../live/packets';
import { deviceOf, type DeviceId, type PortRef } from '../office/hardware';
import type { Setup } from '../office/setup';
import type { World } from '../office/world';

/** Who works on a port, straight through the patch panel: the switch port behind a wall socket, for example. */
export const farEnd = (world: World, port: PortRef): PortRef | null => world.follow(port).peer;
export const works = (world: World, id: DeviceId, need: string): boolean => world.need(id, need)?.state === 'ok';
/** The address a host really uses at this moment. */
export function addressOf(world: World, id: DeviceId): { ip: string; by: 'dhcp' | 'hand' } | null {
  const address = world.hosts.get(id)?.address;
  return address?.state === 'bound' ? { ip: address.ip, by: address.by } : null;
}
export const joined = (world: World, a: PortRef, b: DeviceId): boolean => {
  const peer = farEnd(world, a);
  return peer !== null && deviceOf(peer) === b && world.isUp(a);
};
/** Pulls whatever is in either hole, then joins the two. A cable that is there already is left in peace. */
export function patch(world: World, a: PortRef, b: PortRef): void {
  const there = world.cableAt(a);
  if (there && there === world.cableAt(b)) return;
  world.pull(a);
  world.pull(b);
  world.plug(a, b);
}

/** Settings that are right already are left in peace too: applying them again would start the host all over. */
export function configure(world: World, id: DeviceId, addressing: Addressing): void {
  if (JSON.stringify(world.addressing(id)) !== JSON.stringify(addressing)) world.setAddressing(id, addressing);
}

export type Objective = LiveObjective<World>;
export type Job = LiveJob<World, Setup>;
export class JobRun extends LiveRun<World, Setup> {}

/** One question for the office: guess first, then let it happen. */
export interface Experiment {
  id: string;
  title: LocalizedText;
  question: LocalizedText;
  options: LocalizedText[];
  answer: number;
  /** What the learner's hands would do. */
  run(world: World): void;
  /** The outcome has become visible. */
  shown(world: World): boolean;
  explanation: LocalizedText;
  /** Which device to keep an eye on. */
  watch: DeviceId;
}
