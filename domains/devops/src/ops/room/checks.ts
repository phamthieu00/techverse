import { isRolledOut } from '../cluster/controllers';
import { parseRef } from '../cluster/registry';
import type { Deployment, Pod } from '../cluster/types';
import { decode } from '../cluster/units';
import type { OpsLab } from '../lab';

/**
 * Questions a job asks about the lab. They look at the state of the cluster,
 * so every way to reach that state counts, whatever was typed.
 */
export const SHOP = 'shop';

/** Whether one of these things has happened. A name that ends in a star stands for everything that begins like it. */
export const did = (lab: OpsLab, ...facts: string[]): boolean => facts.some((name) => (name.endsWith('*') ? [...lab.world.facts].some((fact) => fact.startsWith(name.slice(0, -1))) : lab.world.facts.has(name)));

/** Whether the learner has looked at such things: listed them, or read one closely. */
export const looked = (lab: OpsLab, kind: string, namespace = SHOP): boolean => did(lab, `look:${kind}:${namespace}`, `look:${kind}:*`, `describe:${kind}/${namespace}/*`);

/** The words on a file of the learner; empty when there is none. */
export function fileOf(lab: OpsLab, path: string): string {
  const { fs } = lab.bastion;
  return fs.exists(`/home/ops/${path}`) ? fs.read(`/home/ops/${path}`) : '';
}

export const deployment = (lab: OpsLab, name: string, namespace = SHOP): Deployment | undefined => lab.cluster.api.get('Deployment', name, namespace);

/** The tag a deployment asks for. */
export const tagOf = (lab: OpsLab, name: string, namespace = SHOP): string => parseRef(deployment(lab, name, namespace)?.spec.template.spec.containers[0].image ?? '').tag;

/** Every wanted replica runs the newest template and is available. */
export function rolledOut(lab: OpsLab, name: string, namespace = SHOP): boolean {
  const found = deployment(lab, name, namespace);
  return found !== undefined && found.spec.replicas > 0 && isRolledOut(found);
}

/** Customers get good answers, for this many seconds already. */
export const serving = (lab: OpsLab, seconds = 20): boolean => (lab.cluster.success(seconds) ?? 0) >= 0.99;

export const podsOf = (lab: OpsLab, labels: Record<string, string>, namespace = SHOP): Pod[] => lab.cluster.api.podsOf(namespace, labels).filter((pod) => !pod.metadata.deletionTimestamp && pod.status.phase !== 'Succeeded' && pod.status.phase !== 'Failed');

/** What a container really has in its environment, which is not always what its ConfigMap says by now. */
export const envOf = (lab: OpsLab, pod: Pod): Readonly<Record<string, string>> => lab.cluster.runs.get(pod.metadata.uid)?.main[0]?.process?.env ?? {};

/** A value of a Secret, decoded. */
export const secretOf = (lab: OpsLab, name: string, key: string, namespace = SHOP): string | null => decode(lab.cluster.api.get('Secret', name, namespace)?.data?.[key] ?? '');

/** What the database of the shop keeps on its disk; null when the disk is gone. */
export function database(lab: OpsLab): Record<string, string> | null {
  const claim = lab.cluster.api.get('PersistentVolumeClaim', 'data-postgres-0', SHOP);
  return claim ? lab.cluster.diskOf(claim).data : null;
}

export const ORDERS = 20_417;
/** How many orders the database holds. */
export const ordersIn = (lab: OpsLab): number => Number(database(lab)?.['table:shop:orders'] ?? 0);
/** The orders of the customers are still there. */
export const dataSafe = (lab: OpsLab): boolean => ordersIn(lab) >= ORDERS;

/** Nothing that anybody would be woken for. */
export const quiet = (lab: OpsLab): boolean => lab.cluster.alerts.every((alert) => !alert.firing);

export const nodeReady = (lab: OpsLab, name: string): boolean => lab.cluster.api.get('Node', name)?.status.conditions.find((condition) => condition.type === 'Ready')?.status === 'True';

/** Puts a file on the bastion, in the home of the learner. */
export function put(lab: OpsLab, path: string, content: string): void {
  const parts = path.split('/').slice(0, -1);
  lab.bastion.fs.seed({ ...Object.fromEntries(parts.map((_, index) => [`/home/ops/${parts.slice(0, index + 1).join('/')}`, { dir: true, owner: 'ops' }])), [`/home/ops/${path}`]: { content, owner: 'ops', mode: 0o644, mtime: lab.world.now } });
}

/** Types a line at the bastion for somebody else: a colleague, a pipeline, or the past. */
export function asSomebody(lab: OpsLab, ...lines: string[]): void {
  for (const line of lines) {
    const { code = 0, err } = lab.session.runAs(lab.bastion, 'ops', line);
    if (code !== 0) throw new Error(`${line}\n${err ?? ''}`);
  }
}
