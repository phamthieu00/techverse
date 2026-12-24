import { blockedBy, endpoints } from '../cluster/network';
import type { Pod } from '../cluster/types';
import type { OpsLab } from '../lab';
import { podsOf, SHOP } from './checks';

/** Whether an address has answered, or refused to, in a certain way. */
export const heard = (lab: OpsLab, pattern: RegExp): boolean => [...lab.world.facts].some((fact) => pattern.test(fact));

/** How many pods stand ready behind a Service. */
export function ready(lab: OpsLab, service: string, namespace = SHOP): number {
  const found = lab.cluster.api.get('Service', service, namespace);
  const [port] = found?.spec.ports ?? [];
  return found && port ? endpoints(lab.cluster, found, port).filter((entry) => entry.ready).length : 0;
}

/** The rule that keeps two pods apart, null when they may talk, undefined when one of them is missing. */
export function wall(lab: OpsLab, from: Pod | undefined, to: Pod | undefined, port: number): string | null | undefined {
  const [caller, called] = [from, to].map((pod) => pod && lab.cluster.runs.get(pod.metadata.uid));
  return caller && called ? blockedBy(lab.cluster, { kind: 'pod', run: caller }, called, port) : undefined;
}

/** The first pod of a program of the shop. */
export const oneOf = (lab: OpsLab, app: string): Pod | undefined => podsOf(lab, { app })[0];
