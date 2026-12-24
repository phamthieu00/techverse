import { isComplete, type LocalizedText } from '@techverse/i18n';
import { sceneSites } from './scene';
import type { Building, District, DomainManifest, Mission, UnitMeta } from './types';

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export interface BuildingRef {
  domain: DomainManifest;
  district: District;
  building: Building;
}

export interface UnitRef extends BuildingRef {
  unit: UnitMeta;
}

export interface DomainRegistry {
  readonly domains: readonly DomainManifest[];
  readonly missions: readonly Mission[];
  domain(id: string): DomainManifest | undefined;
  building(domainId: string, buildingId: string): BuildingRef | undefined;
  unit(unitId: string): UnitRef | undefined;
  mission(id: string): Mission | undefined;
  /** Every unit of a domain, in district and building order. */
  unitsOf(domainId: string): UnitRef[];
  /** Each bridge once, regardless of which side declared it. */
  bridges(): Bridge[];
}

export interface Bridge {
  id: string;
  from: DomainManifest;
  to: DomainManifest;
  title: LocalizedText;
  relation: LocalizedText;
  concepts: LocalizedText[];
}

/** Checks a set of manifests and missions. Returns human-readable problems. */
export function validateRegistry(domains: readonly DomainManifest[], missions: readonly Mission[] = []): string[] {
  const problems: string[] = [];
  const text = (value: LocalizedText, where: string) => {
    if (!isComplete(value)) problems.push(`${where}: text is missing a translation`);
  };
  const domainIds = new Set<string>();
  const unitIds = new Set<string>();

  for (const domain of domains) {
    const here = `domain ${domain.id}`;
    if (!SLUG.test(domain.id)) problems.push(`${here}: id must be a lowercase slug`);
    if (domainIds.has(domain.id)) problems.push(`${here}: duplicate domain id`);
    domainIds.add(domain.id);
    text(domain.name, `${here} name`);
    text(domain.tagline, `${here} tagline`);
    text(domain.description, `${here} description`);

    const sites = sceneSites(domain.scene);
    const buildingIds = new Set<string>();
    const districtIds = new Set<string>();
    for (const district of domain.districts) {
      if (districtIds.has(district.id)) problems.push(`${here}: duplicate district ${district.id}`);
      districtIds.add(district.id);
      text(district.name, `${here} district ${district.id} name`);
      text(district.description, `${here} district ${district.id} description`);

      for (const building of district.buildings) {
        const at = `${here} building ${building.id}`;
        if (!SLUG.test(building.id)) problems.push(`${at}: id must be a lowercase slug`);
        if (buildingIds.has(building.id)) problems.push(`${at}: duplicate building id`);
        buildingIds.add(building.id);
        text(building.name, `${at} name`);
        text(building.summary, `${at} summary`);
        building.topics.forEach((topic, index) => text(topic, `${at} topic ${index}`));
        if (!sites.has(building.site)) problems.push(`${at}: scene has no parts with site "${building.site}"`);
        if (building.status === 'open') {
          if (!building.load) problems.push(`${at}: an open building needs a content loader`);
          if (building.units.length === 0) problems.push(`${at}: an open building needs at least one unit`);
        }
        for (const unit of building.units) {
          const prefix = `${domain.id}.${building.id}.`;
          if (!unit.id.startsWith(prefix) || !SLUG.test(unit.id.slice(prefix.length))) {
            problems.push(`${at}: unit id "${unit.id}" must look like ${prefix}<slug>`);
          }
          if (unitIds.has(unit.id)) problems.push(`${at}: duplicate unit id ${unit.id}`);
          unitIds.add(unit.id);
          text(unit.title, `unit ${unit.id} title`);
          text(unit.summary, `unit ${unit.id} summary`);
        }
      }
    }
    for (const id of domain.learningPath) {
      if (!buildingIds.has(id)) problems.push(`${here}: learning path names unknown building ${id}`);
    }
  }

  for (const domain of domains) {
    for (const link of domain.links) {
      const at = `domain ${domain.id} link to ${link.to}`;
      if (!domainIds.has(link.to)) problems.push(`${at}: unknown domain`);
      if (link.to === domain.id) problems.push(`${at}: a domain cannot link to itself`);
      text(link.title, `${at} title`);
      text(link.relation, `${at} relation`);
      link.concepts.forEach((concept, index) => text(concept, `${at} concept ${index}`));
    }
  }

  const missionIds = new Set<string>();
  for (const mission of missions) {
    const here = `mission ${mission.id}`;
    if (!SLUG.test(mission.id)) problems.push(`${here}: id must be a lowercase slug`);
    if (missionIds.has(mission.id)) problems.push(`${here}: duplicate mission id`);
    missionIds.add(mission.id);
    text(mission.title, `${here} title`);
    text(mission.summary, `${here} summary`);
    text(mission.outcome, `${here} outcome`);
    if (mission.steps.length === 0) problems.push(`${here}: a mission needs steps`);
    for (const step of mission.steps) {
      const at = `${here} step ${step.id}`;
      text(step.title, `${at} title`);
      text(step.description, `${at} description`);
      if (!domainIds.has(step.domainId)) problems.push(`${at}: unknown domain ${step.domainId}`);
      if (step.unitIds.length === 0) problems.push(`${at}: a step needs at least one unit`);
      for (const unitId of step.unitIds) {
        if (!unitIds.has(unitId)) problems.push(`${at}: unknown unit ${unitId}`);
        else if (!unitId.startsWith(`${step.domainId}.`)) problems.push(`${at}: unit ${unitId} is not in ${step.domainId}`);
      }
    }
  }
  return problems;
}

/** Builds the lookup structure the app navigates by. Throws on invalid input. */
export function createRegistry(domains: readonly DomainManifest[], missions: readonly Mission[] = []): DomainRegistry {
  const problems = validateRegistry(domains, missions);
  if (problems.length > 0) {
    throw new Error(`Invalid domain registry:\n- ${problems.join('\n- ')}`);
  }

  const domainById = new Map(domains.map((domain) => [domain.id, domain]));
  const missionById = new Map(missions.map((mission) => [mission.id, mission]));
  const buildings = new Map<string, BuildingRef>();
  const units = new Map<string, UnitRef>();
  const unitsByDomain = new Map<string, UnitRef[]>();

  for (const domain of domains) {
    const list: UnitRef[] = [];
    for (const district of domain.districts) {
      for (const building of district.buildings) {
        const ref: BuildingRef = { domain, district, building };
        buildings.set(`${domain.id}/${building.id}`, ref);
        for (const unit of building.units) {
          const unitRef: UnitRef = { ...ref, unit };
          units.set(unit.id, unitRef);
          list.push(unitRef);
        }
      }
    }
    unitsByDomain.set(domain.id, list);
  }

  const bridgeList: Bridge[] = [];
  const seen = new Set<string>();
  for (const from of domains) {
    for (const link of from.links) {
      const id = [from.id, link.to].sort().join('~');
      const to = domainById.get(link.to);
      if (seen.has(id) || !to) continue;
      seen.add(id);
      bridgeList.push({ id, from, to, title: link.title, relation: link.relation, concepts: link.concepts });
    }
  }

  return {
    domains,
    missions,
    domain: (id) => domainById.get(id),
    building: (domainId, buildingId) => buildings.get(`${domainId}/${buildingId}`),
    unit: (unitId) => units.get(unitId),
    mission: (id) => missionById.get(id),
    unitsOf: (domainId) => unitsByDomain.get(domainId) ?? [],
    bridges: () => bridgeList,
  };
}
