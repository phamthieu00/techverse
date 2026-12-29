import { describe, expect, test } from 'vitest';
import { validateRegistry } from '@techverse/domain-contracts';
import { missions } from '@techverse/missions';
import { DOMAINS, registry } from './registry';
import { parseRoute, paths } from './route';
import { buildSearchIndex, fold, searchIndex } from './search';

describe('registry', () => {
  test('all nine territories and every mission honour the contract', () => {
    expect(DOMAINS.map((domain) => domain.id).sort()).toEqual(['ai', 'backend', 'cloud', 'data', 'devops', 'hacking', 'linux', 'networking', 'security']);
    expect(validateRegistry(DOMAINS, missions)).toEqual([]);
  });

  test('every open building can load its content, and every planned one names its topics', () => {
    for (const domain of DOMAINS) {
      for (const building of domain.districts.flatMap((district) => district.buildings)) {
        if (building.status === 'open') expect(building.load, `${domain.id}/${building.id}`).toBeTypeOf('function');
        else expect(building.topics.length, `${domain.id}/${building.id}`).toBeGreaterThan(0);
      }
    }
  });

  test('a live island has every building open and all four kinds of unit', () => {
    for (const domain of DOMAINS.filter((entry) => entry.status === 'live')) {
      const buildings = domain.districts.flatMap((district) => district.buildings);
      expect(buildings.filter((building) => building.status !== 'open').map((building) => building.id), domain.id).toEqual([]);
      const kinds = new Set(buildings.flatMap((building) => building.units.map((unit) => unit.kind)));
      expect([...kinds].sort(), domain.id).toEqual(['challenge', 'lab', 'theory', 'visualization']);
    }
  });

  test('the flagship mission crosses six territories using open units only', () => {
    const [flagship] = registry.missions;
    expect(flagship?.id).toBe('deploy-backend-api');
    expect(new Set(flagship?.steps.map((step) => step.domainId)).size).toBe(6);
    for (const unitId of flagship?.steps.flatMap((step) => step.unitIds) ?? []) {
      expect(registry.unit(unitId)?.building.status, unitId).toBe('open');
    }
  });

  test('every mission uses open units, each once, on the island its step names', () => {
    for (const mission of registry.missions) {
      const steps = mission.steps.flatMap((step) => step.unitIds.map((unitId) => ({ unitId, domainId: step.domainId })));
      expect(new Set(steps.map((step) => step.unitId)).size, mission.id).toBe(steps.length);
      for (const { unitId, domainId } of steps) {
        expect(registry.unit(unitId)?.building.status, unitId).toBe('open');
        expect(unitId.split('.')[0], unitId).toBe(domainId);
      }
    }
  });

  test('bridges are listed once whichever side declares them', () => {
    const ids = registry.bridges().map((bridge) => bridge.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.length).toBeGreaterThanOrEqual(10);
  });
});

describe('routes', () => {
  test('parses the four shapes and rejects anything else', () => {
    expect(parseRoute('/')).toEqual({ domainId: null, buildingId: null, unitSlug: null });
    expect(parseRoute('/d/networking')).toEqual({ domainId: 'networking', buildingId: null, unitSlug: null });
    expect(parseRoute('/d/networking/b/tcp-castle/')).toEqual({ domainId: 'networking', buildingId: 'tcp-castle', unitSlug: null });
    expect(parseRoute('/d/networking/b/tcp-castle/u/three-way-handshake')).toEqual({ domainId: 'networking', buildingId: 'tcp-castle', unitSlug: 'three-way-handshake' });
    for (const bad of ['/x', '/d', '/d/networking/x/y', '/d/Networking', '/d/networking/b/tcp-castle/u/a/b', '/d/net%20working']) {
      expect(parseRoute(bad), bad).toBeNull();
    }
  });

  test('a unit path round-trips', () => {
    const id = 'networking.routing-mountain.black-hole-route';
    const route = parseRoute(paths.unit(id));
    expect(`${route?.domainId}.${route?.buildingId}.${route?.unitSlug}`).toBe(id);
  });
});

describe('search', () => {
  const index = buildSearchIndex(registry);

  test('folds Vietnamese diacritics', () => {
    expect(fold('Định tuyến')).toBe('dinh tuyen');
  });

  test('finds units in either language and ranks title matches first', () => {
    expect(searchIndex(index, 'handshake')[0]?.id).toMatch(/handshake/);
    expect(searchIndex(index, 'dinh tuyen').some((entry) => entry.id.startsWith('networking.routing-mountain'))).toBe(true);
    expect(searchIndex(index, 'tcp castle')[0]).toMatchObject({ kind: 'building', id: 'networking.tcp-castle' });
    expect(searchIndex(index, 'zzzz-nothing')).toEqual([]);
    expect(searchIndex(index, '   ')).toEqual([]);
  });

  test('every entry points somewhere the router understands', () => {
    for (const entry of index) {
      if (entry.kind === 'mission') continue;
      expect(parseRoute(entry.path), entry.id).not.toBeNull();
    }
  });
});
