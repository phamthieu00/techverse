import type { PartId, Plan } from '../../model/plan';
import type { ConfigFile } from '../file';
import { app, cluster, worker } from './app';
import { gateway, lb } from './balance';
import { cache, pooler, queue, search, storage } from './data';
import { cdn, dns, waf } from './edge';
import { firewall, line } from './entry';
import { monitoring } from './monitoring';
import { backup, cicd, secrets } from './ops';
import { db, replica } from './postgres';
import { access, dr, power } from './site';

export const ONPREM: Record<PartId, (plan: Plan) => ConfigFile[]> = {
  dns, cdn, waf, line, firewall, lb, gateway, app, worker, cluster, cache, pooler, db, replica, search, queue, storage, monitoring, backup, cicd, secrets, access, power, dr,
};
