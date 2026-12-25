import { apply, cloneCloud, cloneState, findObject, plan, type Change, type Cloud, type Config, type Plan, type StateFile } from './terraform';
import { AMI_NEW, AMI_OLD, provision, WEB_SG, webInstance } from './story';

/**
 * A delivery pipeline around the Terraform model of this building: a plan is
 * reviewed in the pull request, time passes, and something is applied. What
 * moves in between is what `init` and data sources look up on every run: the
 * newest module version in a range, and the newest machine image.
 *
 * The database module publishes 2.5.0 while the pull request is open. It
 * turns on storage encryption, which RDS cannot do in place.
 */

export const DATABASE = 'module.database.aws_db_instance.this';
export const WEB = 'aws_instance.web';
export const MODULE_OLD = '2.4.1';
export const MODULE_NEW = '2.5.0';

/** What "the newest one" means at a given moment. */
export interface Outside {
  module: string;
  ami: string;
}
export const AT_REVIEW: Outside = { module: MODULE_OLD, ami: AMI_OLD };
export const AT_APPLY: Outside = { module: MODULE_NEW, ami: AMI_NEW };

export interface Versions {
  /** `version = "2.4.1"` instead of `"~> 2.4"`. */
  moduleExact: boolean;
  preventDestroy: boolean;
}
export const FLOATING: Versions = { moduleExact: false, preventDestroy: false };

export function prodConfig(instanceType: string, outside: Outside, versions: Versions = FLOATING): Config {
  const module = versions.moduleExact ? MODULE_OLD : outside.module;
  return {
    resources: [
      WEB_SG,
      webInstance({ ami: outside.ami, instance_type: instanceType }),
      {
        address: DATABASE,
        attrs: { identifier: 'shop-orders', engine: 'postgres', instance_class: 'db.m7g.large', storage_encrypted: module === MODULE_NEW },
        ...(versions.preventDestroy ? { lifecycle: { preventDestroy: true } } : {}),
      },
    ],
  };
}

export interface Production {
  cloud: Cloud;
  state: StateFile;
}

export function production(): Production {
  return provision(prodConfig('t3.medium', AT_REVIEW), 41, 'pipeline');
}

export const cloneProduction = ({ cloud, state }: Production): Production => ({ cloud: cloneCloud(cloud), state: cloneState(state) });

/** Terraform refuses a plan file whose state has been written since. It does not look at the real objects again. */
export function isStale(saved: Plan, state: StateFile): boolean {
  return saved.prior.serial !== state.serial || saved.prior.lineage !== state.lineage;
}

export const STALE_ERROR = ['Saved plan is stale', '', 'The given plan file can no longer be applied because the state was changed by', 'another operation after the plan was created.'];

const actionKey = (change: Change) => `${change.address} ${change.action} ${change.diffs.map((diff) => `${diff.key}=${String(diff.after)}`).join()}`;

/** Changes in `applied` that a reader of `reviewed` could not have known about. */
export function unseen(reviewed: Plan, applied: Plan): Change[] {
  const known = new Set(reviewed.changes.map(actionKey));
  return applied.changes.filter((change) => change.action !== 'noop' && !known.has(actionKey(change)));
}

/** Types whose destruction loses data. */
const DATA_TYPES = ['aws_db_instance', 'aws_s3_bucket'];
export type Policy = 'off' | 'data' | 'all';

/** Addresses a policy check on the plan would stop. */
export function denied(p: Plan, policy: Policy): string[] {
  if (policy === 'off') return [];
  return p.changes.filter((change) => (change.action === 'delete' || change.action === 'replace') && (policy === 'all' || DATA_TYPES.includes(change.type))).map((change) => change.address);
}

/** Real objects that no state knows: nobody will ever update or delete them again. */
export function orphans({ cloud, state }: Production): string[] {
  return cloud.objects.filter((object) => !state.resources.some((entry) => entry.type === object.type && entry.id === object.id)).map((object) => object.id);
}

/**
 * Two pipelines, each adding one resource. Without a lock both start from the
 * same serial, and the state written last does not contain the other's work.
 */
export function twoAtOnce(start: Production, locking: boolean): Production {
  const world = cloneProduction(start);
  const base = prodConfig('t3.medium', AT_REVIEW).resources;
  const bucket = { address: 'aws_s3_bucket.invoices', attrs: { bucket: 'shop-prod-invoices' } };
  const partners = { address: 'aws_wafv2_ip_set.partners', attrs: { name: 'partners', scope: 'REGIONAL' } };
  const first = plan({ resources: [...base, bucket] }, world.state, world.cloud);
  if (!locking) {
    const second = plan({ resources: [...base, partners] }, world.state, world.cloud);
    apply(first, world.cloud);
    return { cloud: world.cloud, state: apply(second, world.cloud).state };
  }
  const after = apply(first, world.cloud).state;
  return { cloud: world.cloud, state: apply(plan({ resources: [...base, bucket, partners] }, after, world.cloud), world.cloud).state };
}

export function instanceType({ cloud, state }: Production): string {
  const entry = state.resources.find((resource) => resource.address === WEB);
  return String((entry && findObject(cloud, entry.type, entry.id))?.attrs.instance_type ?? 'gone');
}
