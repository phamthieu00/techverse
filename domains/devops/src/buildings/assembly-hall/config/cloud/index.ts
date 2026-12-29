import type { PartId, Plan } from '../../model/plan';
import type { ConfigFile } from '../file';
import { cluster } from './cluster';
import { app, worker } from './compute';
import { cache, pooler, queue, search, storage } from './data';
import { dr } from './dr';
import { cdn, dns, waf } from './edge';
import { gateway } from './gateway';
import { monitoring } from './monitoring';
import { firewall, lb } from './network';
import { access, backup, cicd, secrets } from './ops';
import { db, replica } from './postgres';

/** Without `line` and `power`: there is nothing to set up for them in the cloud. */
export const CLOUD: Record<Exclude<PartId, 'line' | 'power'>, (plan: Plan) => ConfigFile[]> = {
  dns, cdn, waf, firewall, lb, gateway, app, worker, cluster, cache, pooler, db, replica, search, queue, storage, monitoring, backup, cicd, secrets, access, dr,
};
