import type { Policy } from './policy';
import { FULL_ACCESS, ORG_ID, type Account, type OrgLevel } from './organization';

/** The shop's organization, and two accounts outside it. All numbers are fictional. */

export const TOOLING_ID = '444455556666';
export const AUDIT_ID = '777788889999';
export const PROD_ID = '123456789012';
export const VENDOR_ID = '222233334444';
export const STRANGER_ID = '555566667777';

export interface Attachments {
  root?: Policy[];
  workloads?: Policy[];
  /** Without it the Workloads OU has no Allow and everything below it stops. */
  workloadsFullAccess?: boolean;
  workloadsRcps?: Policy[];
}

export interface Organization {
  tooling: Account;
  audit: Account;
  prod: Account;
}

export function organization(attached: Attachments = {}): Organization {
  const root: OrgLevel = { name: 'Root', scps: [FULL_ACCESS, ...(attached.root ?? [])] };
  const ou = (name: string, scps: Policy[] = [], full = true, rcps: Policy[] = []): OrgLevel => ({ name: `${name} OU`, scps: [...(full ? [FULL_ACCESS] : []), ...scps], rcps });
  const account = (id: string, name: string, unit: OrgLevel): Account => ({ id, name, orgId: ORG_ID, levels: [root, unit, { name, scps: [FULL_ACCESS] }] });
  return {
    tooling: account(TOOLING_ID, 'tooling', ou('Infrastructure')),
    audit: account(AUDIT_ID, 'audit', ou('Security')),
    prod: account(PROD_ID, 'orders-prod', ou('Workloads', attached.workloads, attached.workloadsFullAccess ?? true, attached.workloadsRcps)),
  };
}

export const VENDOR: Account = { id: VENDOR_ID, name: 'costwatch', levels: [] };
export const STRANGER: Account = { id: STRANGER_ID, name: 'stranger', levels: [] };
/** CostWatch gives every customer an external ID of its own. */
export const OUR_EXTERNAL_ID = 'cw-7f3a91c2e4';
export const OTHER_EXTERNAL_ID = 'cw-19be04d8a7';
