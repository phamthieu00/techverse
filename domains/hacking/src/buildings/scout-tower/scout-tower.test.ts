import { describe, expect, test } from 'vitest';
import { auditDomainContent, type UnitContent } from '@techverse/domain-contracts';
import { defaultLabConfig, type LabConfig, type LabDefinition } from '@techverse/lab-engine';
import { manifest } from '../../manifest';
import { httpStatus, stagingFor } from './forgotten-challenge';
import { content } from './index';
import { AS_INSTALLED, BACKUP, HARDENED, LAB_IP, LAB_NET, matchesSource, openPorts, probe, PUBLIC_IP, scan, TESTER, WORKBENCH } from './scan';
import { assess, hostFor, NEIGHBOUR, PORTS } from './surface-lab';

const ID = 'hacking.scout-tower';

function unit(name: string): UnitContent {
  const found = content.units[`${ID}.${name}`];
  if (!found) throw new Error(`missing unit ${name}`);
  return found;
}

test('the building honours the domain contract', async () => {
  const districts = manifest.districts
    .map((district) => ({ ...district, buildings: district.buildings.filter((building) => building.id === 'scout-tower') }))
    .filter((district) => district.buildings.length > 0);
  expect(await auditDomainContent({ ...manifest, districts })).toEqual([]);
});

describe('scan model', () => {
  test('source matching', () => {
    expect(matchesSource(WORKBENCH, LAB_NET)).toBe(true);
    expect(matchesSource(TESTER, LAB_NET)).toBe(false);
    expect(matchesSource(WORKBENCH, WORKBENCH)).toBe(true);
    expect(matchesSource(BACKUP, WORKBENCH)).toBe(false);
    expect(matchesSource(TESTER, 'any')).toBe(true);
  });

  test('open, closed and filtered', () => {
    expect(probe(AS_INSTALLED, TESTER, PUBLIC_IP, 6379)).toBe('open');
    expect(probe(AS_INSTALLED, TESTER, PUBLIC_IP, 3000)).toBe('closed');
    expect(probe(AS_INSTALLED, TESTER, PUBLIC_IP, 5432)).toBe('filtered');
    // On the machine itself the loopback-only application answers.
    expect(probe(AS_INSTALLED, '127.0.0.1', '127.0.0.1', 3000)).toBe('open');
  });

  test('hardening leaves the shop to strangers and SSH to the lab', () => {
    const ports = [22, 80, 443, 3000, 5432, 6379];
    expect(openPorts(HARDENED, TESTER, PUBLIC_IP, ports)).toEqual([80, 443]);
    expect(openPorts(HARDENED, WORKBENCH, LAB_IP, ports)).toEqual([22, 80, 443]);
    expect(scan(HARDENED, TESTER, PUBLIC_IP, [22])[0]).toEqual({ port: 22, state: 'filtered', service: 'ssh', version: '' });
  });
});

test('the two scans tell different stories', () => {
  const viz = unit('port-scan');
  if (viz.kind !== 'visualization') throw new Error('not a visualization');
  const facts = Object.fromEntries(viz.scenarios.map((scenario) => [scenario.id, scenario.build().facts]));
  expect(facts).toEqual({ 'as-installed': { open: 4, closed: 1, filtered: 1 }, hardened: { open: 2, closed: 0, filtered: 4 } });
});

describe('shrink the attack surface', () => {
  const content = unit('shrink-surface');
  const lab: LabDefinition = content.kind === 'lab' ? content.lab : (() => { throw new Error('not a lab'); })();
  const failing = (config: LabConfig) => lab.evaluate(lab.simulate(config), config).filter((check) => !check.passed).map((check) => check.id);
  const WEB = [{ port: '80', from: 'any' }, { port: '443', from: 'any' }];
  const SSH = { port: '22', from: WORKBENCH };
  const DUMP = { port: '5432', from: BACKUP };
  const good: LabConfig = { nginx: 'all', sshd: 'lab', redis: 'loopback', postgres: 'lab', debug: 'loopback', firewall: true, rules: [...WEB, SSH, DUMP] };

  test('the defaults expose everything', () => {
    expect(failing(defaultLabConfig(lab))).toEqual(['outside', 'inside', 'bare']);
  });

  test('narrow binding plus narrow rules passes, however SSH is allowed', () => {
    for (const from of ['any', LAB_NET, WORKBENCH]) expect(failing({ ...good, rules: [...WEB, { port: '22', from }, DUMP] }), from).toEqual([]);
    expect(lab.simulate(good).outcome).toMatchObject({ ok: true, code: 'minimal' });
  });

  test('either layer alone is not enough', () => {
    expect(failing({ ...good, firewall: false })).toEqual(['inside']);
    expect(failing({ ...good, sshd: 'all', redis: 'all', postgres: 'all', debug: 'all' })).toEqual(['bare']);
  });

  test('being too strict breaks somebody', () => {
    expect(failing({ ...good, rules: [...WEB, DUMP] })).toEqual(['admin']);
    expect(failing({ ...good, rules: [...WEB, SSH] })).toEqual(['backup']);
    expect(failing({ ...good, postgres: 'loopback' })).toEqual(['backup']);
    expect(failing({ ...good, sshd: 'loopback' })).toEqual(['admin']);
    expect(failing({ ...good, rules: [WEB[1], SSH, DUMP] })).toEqual(['customers']);
    expect(failing({ ...good, nginx: 'lab' })).toEqual(['customers']);
  });

  test('a broad Postgres rule shows it to the neighbour', () => {
    for (const from of ['any', LAB_NET]) expect(failing({ ...good, rules: [...WEB, SSH, { port: '5432', from }] }), from).toEqual(['inside']);
  });

  test('every bind choice: only one combination passes with these rules', () => {
    const binds = ['all', 'lab', 'loopback'];
    const passing: string[] = [];
    for (const nginx of binds) for (const sshd of binds) for (const redis of binds) for (const postgres of binds) for (const debug of binds) {
      if (failing({ ...good, nginx, sshd, redis, postgres, debug }).length === 0) passing.push([nginx, sshd, redis, postgres, debug].join(' '));
    }
    expect(passing).toEqual(['all lab loopback lab loopback']);
  });

  test('rules for unknown ports or sources are ignored', () => {
    const host = hostFor({ ...good, rules: [{ port: '31337', from: 'any' }, { port: '80', from: '0.0.0.0/0; rm' }] });
    expect(host.firewall).toEqual({ policy: 'deny', rules: [] });
    expect(assess(host).outside).toEqual([]);
    expect(openPorts(host, NEIGHBOUR, LAB_IP, PORTS)).toEqual([]);
  });
});

describe('the server nobody remembers', () => {
  const content = unit('forgotten-server');
  if (content.kind !== 'challenge') throw new Error('not a challenge');
  const { challenge } = content;

  test('only retiring the server and rotating its secrets solves it', () => {
    expect(challenge.symptom().outcome.ok).toBe(false);
    expect(challenge.fixes.filter((fix) => challenge.attempt(fix.id).solved).map((fix) => fix.id)).toEqual(['retire']);
  });

  test('each partial fix leaves what its feedback says', () => {
    const facts = (id: string) => challenge.attempt(id).trace.facts;
    expect(facts('remove-dns')).toEqual({ debugLeak: true, exportLeak: true, keyValid: true, dns: false });
    expect(facts('robots')).toMatchObject({ debugLeak: true, exportLeak: true });
    expect(facts('debug-password')).toMatchObject({ debugLeak: false, exportLeak: true, keyValid: true });
    expect(facts('lab-only')).toMatchObject({ debugLeak: false, exportLeak: false, keyValid: true });
  });

  test('HTTP answers follow the state of the server', () => {
    expect(httpStatus(stagingFor(), '/debug/env')).toBe(200);
    expect(httpStatus(stagingFor('debug-password'), '/debug/env')).toBe(401);
    expect(httpStatus(stagingFor('lab-only'), '/')).toBeNull();
    expect(httpStatus(stagingFor(), '/robots.txt')).toBe(404);
  });

  test('the diagnostics lead to the missing host', () => {
    const output = (id: string) => challenge.diagnostics.find((entry) => entry.id === id)?.run() ?? '';
    expect(output('inventory')).not.toContain('staging-2025');
    expect(output('ct')).toContain('2026-12-03  staging-2025.paperboat.example');
    expect(output('compare').split('\n').slice(1)).toEqual(['staging-2025.paperboat.example', '', '$ dig +short staging-2025.paperboat.example', '192.0.2.44']);
    expect(output('key')).toMatch(/^ +2 /m);
  });
});
