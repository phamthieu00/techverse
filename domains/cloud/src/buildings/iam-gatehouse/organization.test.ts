import { describe, expect, test } from 'vitest';
import type { UnitContent } from '@techverse/domain-contracts';
import type { LabConfig, LabDefinition } from '@techverse/lab-engine';
import { organization, PROD_ID, TOOLING_ID, VENDOR } from './accounts';
import { content } from './index';
import { accountPrincipal, assumeRequest, authorize, refusal, role } from './organization';
import type { Policy, Statement } from './policy';

const ID = 'cloud.iam-gatehouse';

function unit(name: string): UnitContent {
  const found = content.units[`${ID}.${name}`];
  if (!found) throw new Error(`missing unit ${name}`);
  return found;
}

function run(definition: LabDefinition, config: LabConfig) {
  const defaults = Object.fromEntries(definition.params.map((param) => [param.id, param.default])) as LabConfig;
  const merged = { ...defaults, ...config };
  const trace = definition.simulate(merged);
  return { trace, checks: Object.fromEntries(definition.evaluate(trace, merged).map((check) => [check.id, check.passed])) };
}

const policy = (kind: Policy['kind'], statement: Partial<Statement>): Policy => ({ id: kind, name: kind, kind, statements: [{ effect: 'Allow', actions: ['*'], resources: ['*'], ...statement }] });
const ADMIN = policy('identity', {});
const READ = { action: 's3:GetObject', resource: 'arn:aws:s3:::b/k' };

describe('the organization model', () => {
  const { prod, tooling } = organization();
  const insider = role(prod, 'app', 's', 'AROA1', []);
  const outsider = role(tooling, 'ci', 's', 'AROA2', []);

  test('one Allow is enough inside an account, two are needed across', () => {
    const names = (arn: string) => ({ arn: 'b', account: prod, policy: policy('resource', { principal: arn }) });
    expect(authorize(insider, names(insider.roleArn), READ).allowed).toBe(true);
    expect(authorize(outsider, names(outsider.roleArn), READ)).toMatchObject({ allowed: false, crossAccount: true, failed: { id: 'identity' } });
    expect(authorize({ ...outsider, identity: [ADMIN] }, names(outsider.roleArn), READ).allowed).toBe(true);
    expect(authorize({ ...outsider, identity: [ADMIN] }, { arn: 'b', account: prod }, READ)).toMatchObject({ allowed: false, failed: { id: 'resource' } });
    expect(authorize({ ...insider, identity: [ADMIN] }, { arn: 'b', account: prod }, READ).allowed).toBe(true);
  });

  test('an SCP needs an Allow at every level and stops administrators', () => {
    const broken = organization({ workloadsFullAccess: false }).prod;
    const admin = role(broken, 'admin', 's', 'AROA3', [ADMIN]);
    const verdict = authorize(admin, { arn: 'b', account: broken }, READ);
    expect(verdict.failed).toMatchObject({ id: 'scp', verdict: 'silent', by: 'Workloads OU' });
    expect(refusal(admin, READ, verdict)).toContain('because no service control policy allows the s3:GetObject action');
    const management = { ...broken, management: true };
    expect(authorize({ ...admin, account: management }, { arn: 'b', account: management }, READ).allowed).toBe(true);
  });

  test('SCPs follow the caller, RCPs follow the resource', () => {
    const deny = (kind: 'scp' | 'rcp') => policy(kind, { effect: 'Deny', actions: ['s3:*'] });
    const target = { arn: 'b', policy: policy('resource', { principal: '*' }) };
    const caller = { ...outsider, identity: [ADMIN] };
    const withScp = organization({ workloads: [deny('scp')] }).prod;
    const withRcp = organization({ workloadsRcps: [deny('rcp')] }).prod;
    expect(authorize(caller, { ...target, account: withScp }, READ).allowed).toBe(true);
    expect(authorize(caller, { ...target, account: withRcp }, READ)).toMatchObject({ allowed: false, failed: { id: 'rcp', verdict: 'deny' } });
  });

  test('trust policies: a role by unique ID, or an account that decides for itself', () => {
    const arn = `arn:aws:iam::${PROD_ID}:role/x`;
    const trust = (principal: string) => ({ arn, account: prod, policy: policy('trust', { principal, actions: ['sts:AssumeRole'] }) });
    const caller = { ...outsider, identity: [ADMIN] };
    expect(authorize(caller, trust('AROA2'), assumeRequest(arn)).allowed).toBe(true);
    expect(authorize({ ...caller, roleId: 'AROA9' }, trust('AROA2'), assumeRequest(arn))).toMatchObject({ allowed: false, failed: { id: 'trust', verdict: 'silent' } });
    expect(authorize(caller, trust(accountPrincipal(TOOLING_ID)), assumeRequest(arn)).allowed).toBe(true);
    expect(authorize(outsider, trust(accountPrincipal(TOOLING_ID)), assumeRequest(arn)).allowed).toBe(false);
    // Inside one account an identity policy cannot replace the trust policy.
    expect(authorize({ ...insider, identity: [ADMIN] }, trust('AROA2'), assumeRequest(arn)).allowed).toBe(false);
    expect(authorize(role(VENDOR, 'v', 's', 'AROA5', [ADMIN]), trust(accountPrincipal(TOOLING_ID)), assumeRequest(arn)).allowed).toBe(false);
  });
});

describe('crossing-accounts visualization', () => {
  test('two yeses, one yes, and a deputy', () => {
    const viz = unit('crossing-accounts');
    if (viz.kind !== 'visualization') throw new Error('not a visualization');
    const traces = viz.scenarios.map((scenario) => scenario.build());
    expect(traces.map((trace) => [trace.outcome.code, trace.outcome.ok])).toEqual([['deployed', true], ['one-side-only', false], ['deputy-guarded', true]]);
    for (const trace of traces) {
      expect(trace.steps.length).toBeGreaterThanOrEqual(6);
      expect(trace.steps.length).toBeLessThanOrEqual(14);
    }
    expect(traces[1]?.facts).toMatchObject({ worker: true, ci: false, missing: 'identity' });
  });
});

describe('organization guardrails lab', () => {
  const found = unit('organization-guardrails');
  if (found.kind !== 'lab') throw new Error('not a lab');
  const lab = found.lab;
  const passing = { regionRule: 'exempt-global', attachTo: 'workloads', fullAccess: true, roleRule: 'require-boundary', trust: 'external-id', rcp: 'org-and-services' };
  const failing = (config: LabConfig) => Object.entries(run(lab, { ...passing, ...config }).checks).filter(([, passed]) => !passed).map(([id]) => id);

  test('the defaults fail and the named solution passes', () => {
    expect(run(lab, {}).trace.outcome).toMatchObject({ ok: false, code: 'gaps' });
    expect(run(lab, passing).trace.outcome).toMatchObject({ ok: true, code: 'guarded' });
    expect(failing({})).toEqual([]);
  });

  test('every tempting alternative breaks something specific', () => {
    expect(failing({ regionRule: 'none' })).toEqual(['region']);
    expect(failing({ regionRule: 'strict' })).toEqual(['roles']);
    expect(failing({ attachTo: 'management' })).toEqual(['region']);
    expect(failing({ attachTo: 'root' })).toEqual(['audit']);
    expect(failing({ fullAccess: false })).toEqual(['deploy', 'roles']);
    expect(failing({ roleRule: 'none' })).toEqual(['escalation']);
    expect(failing({ roleRule: 'cap-developers' })).toEqual(['escalation']);
    expect(failing({ roleRule: 'deny-create' })).toEqual(['roles']);
    expect(failing({ trust: 'account' })).toEqual(['deputy']);
    expect(failing({ trust: 'anyone-external-id' })).toEqual(['deputy']);
    expect(failing({ trust: 'org-only' })).toEqual(['vendor']);
    expect(failing({ rcp: 'none' })).toEqual(['perimeter']);
    expect(failing({ rcp: 'org-only' })).toEqual(['trail']);
  });
});

describe('stranger role challenge', () => {
  const found = unit('stranger-role');
  if (found.kind !== 'challenge') throw new Error('not a challenge');
  const challenge = found.challenge;
  const output = (id: string) => String(challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());

  test('the symptom fails on the trust policy, not on the caller', () => {
    expect(challenge.symptom().facts).toEqual({ pipeline: false, sandbox: false, failedAt: 'trust' });
  });

  test('only saving the trust policy again solves it', () => {
    const solved = Object.fromEntries(challenge.fixes.map((fix) => [fix.id, challenge.attempt(fix.id).solved]));
    expect(solved).toEqual({ 'widen-identity': false, 'detach-scp': false, 'recreate-role': false, 'trust-account': false, 'rename-trust': true });
    expect(challenge.attempt('trust-account').trace.outcome.code).toBe('too-open');
  });

  test('the diagnostics show two different unique IDs', () => {
    const trusted = /AROA\w+/.exec(output('trust'))?.[0];
    const caller = /AROA\w+/.exec(output('whoami'))?.[0];
    expect(trusted).toBeDefined();
    expect(caller).toBeDefined();
    expect(trusted).not.toBe(caller);
    expect(output('history')).toContain(String(caller));
    expect(output('trust')).not.toContain('Resource');
    expect(output('scps')).toContain('workloads-region-guard');
    expect(output('job')).toContain('is not authorized to perform: sts:AssumeRole');
  });
});
