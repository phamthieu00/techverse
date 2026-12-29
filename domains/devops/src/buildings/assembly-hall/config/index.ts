import { fresh, specOf } from '../model/parts';
import { has, withPart, type PartId, type Plan } from '../model/plan';
import { CLOUD } from './cloud';
import type { ConfigFile } from './file';
import { ONPREM } from './onprem';

export type { ConfigFile } from './file';

/**
 * The configuration of one part, worked out from the whole design: one to three
 * files. A part that is not placed yet is shown as if it had just been placed.
 * Empty only for a part that this side does not have.
 */
export function configOf(plan: Plan, id: PartId): ConfigFile[] {
  if (!specOf(plan.side, id)) return [];
  const whole = has(plan, id) ? plan : withPart(plan, id, fresh(plan.side, id));
  if (whole.side === 'onprem') return ONPREM[id](whole);
  return id === 'line' || id === 'power' ? [] : CLOUD[id](whole);
}
