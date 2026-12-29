import { auditDomainContent, type Building, type DomainManifest } from '@techverse/domain-contracts';

/** Runs the content audit of the platform on one building, for the tests of that building. */
export function auditBuilding(building: Building): Promise<string[]> {
  return auditDomainContent({ id: 'ai', districts: [{ buildings: [building] }] } as unknown as DomainManifest);
}
