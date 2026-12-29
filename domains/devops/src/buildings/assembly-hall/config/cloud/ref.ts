import { sizeOf } from '../../model/parts';
import { has, type Plan } from '../../model/plan';
import { shards } from '../net';

/** How the Terraform files of the cloud side refer to each other. */

export const REGION = 'ap-southeast-1';
export const SECOND_REGION = 'ap-northeast-1';
const LETTERS = ['a', 'b', 'c'] as const;

/** The zones the servers stand in. */
export const zones = (plan: Plan): string[] => LETTERS.slice(0, plan.zones);
/** Load balancers and database groups insist on two zones, even when the servers stand in one. */
export const atLeastTwo = (plan: Plan): string[] => LETTERS.slice(0, Math.max(2, plan.zones));

export const TIERS = ['lb', 'gateway', 'app', 'worker', 'pooler', 'db', 'cache', 'search'] as const;
export type Tier = (typeof TIERS)[number];
export const group = (tier: Tier): string => `aws_security_group.tier["${tier}"].id`;
export const subnets = (kind: 'public' | 'app' | 'data'): string => `values(aws_subnet.${kind})[*].id`;

/** API Gateway stands in front of the load balancer, a gateway of your own behind it. */
export const managedGateway = (plan: Plan): boolean => has(plan, 'gateway') && sizeOf(plan, 'gateway').id === 'managed';
export const ownGateway = (plan: Plan): boolean => has(plan, 'gateway') && !managedGateway(plan);
/** Nothing stands in front of the application servers. */
export const exposed = (plan: Plan): boolean => !has(plan, 'lb') && !has(plan, 'gateway');

/** One database is called by its name, several by their number. */
export const database = (plan: Plan, attribute: string, shard: string | null = null): string =>
  shards(plan, 'db') > 1 ? `aws_db_instance.shop[${shard ?? '"1"'}].${attribute}` : `aws_db_instance.shop.${attribute}`;
export const each = (plan: Plan): string | false => shards(plan, 'db') > 1 && 'for_each = local.shards';

/** What the names of the shop lead to: a service with a name, or the fixed address of a single server. */
export function entrance(plan: Plan): { name: string; zone: string } | { address: string } {
  if (managedGateway(plan)) {
    const target = 'aws_apigatewayv2_domain_name.shop.domain_name_configuration[0]';
    return { name: `${target}.target_domain_name`, zone: `${target}.hosted_zone_id` };
  }
  if (has(plan, 'lb')) return { name: 'aws_lb.web.dns_name', zone: 'aws_lb.web.zone_id' };
  return { address: `aws_eip.${ownGateway(plan) ? 'gateway' : 'app'}.public_ip` };
}
