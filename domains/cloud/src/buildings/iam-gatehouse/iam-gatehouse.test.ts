import { describe, expect, test } from 'vitest';
import type { UnitContent } from '@techverse/domain-contracts';
import type { LabConfig, LabDefinition } from '@techverse/lab-engine';
import { content } from './index';
import { actionMatches, evaluate, resourceMatches, type Caller, type Policy } from './policy';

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

const CALLER: Caller = { roleArn: 'arn:aws:iam::123456789012:role/r', sessionArn: 'arn:aws:sts::123456789012:assumed-role/r/s', tags: { team: 'billing' } };

describe('policy evaluation', () => {
  test('wildcards: actions ignore case, resources do not', () => {
    expect(actionMatches('S3:Get*', 's3:GetObject')).toBe(true);
    expect(actionMatches('s3:Get?bject', 's3:GetObject')).toBe(true);
    expect(actionMatches('s3:Get*', 's3:PutObject')).toBe(false);
    expect(resourceMatches('arn:aws:s3:::bucket/*', 'arn:aws:s3:::bucket/a/b.csv')).toBe(true);
    expect(resourceMatches('arn:aws:s3:::bucket/*', 'arn:aws:s3:::bucket')).toBe(false);
    expect(resourceMatches('arn:aws:s3:::Bucket/*', 'arn:aws:s3:::bucket/a')).toBe(false);
  });

  const allowAll: Policy = { id: 'a', name: 'a', kind: 'identity', statements: [{ effect: 'Allow', actions: ['*'], resources: ['*'] }] };
  const request = { action: 's3:GetObject', resource: 'arn:aws:s3:::b/k' };

  test('explicit deny beats allow, default is deny', () => {
    const deny: Policy = { id: 'd', name: 'd', kind: 'resource', statements: [{ effect: 'Deny', principal: '*', actions: ['s3:GetObject'], resources: ['arn:aws:s3:::b/*'] }] };
    expect(evaluate([allowAll, deny], CALLER, request).decision).toBe('explicit-deny');
    expect(evaluate([allowAll], CALLER, request).decision).toBe('allow');
    expect(evaluate([], CALLER, request)).toMatchObject({ decision: 'implicit-deny', reason: 'no-allow' });
  });

  test('a boundary and an SCP limit but never grant', () => {
    const boundary: Policy = { id: 'pb', name: 'pb', kind: 'boundary', statements: [{ effect: 'Allow', actions: ['s3:GetObject'], resources: ['*'] }] };
    expect(evaluate([allowAll, boundary], CALLER, request).decision).toBe('allow');
    expect(evaluate([allowAll, boundary], CALLER, { action: 's3:PutObject', resource: 'arn:aws:s3:::b/k' })).toMatchObject({ decision: 'implicit-deny', reason: 'boundary' });
    expect(evaluate([boundary], CALLER, request).decision).toBe('implicit-deny');
    const scp: Policy = { id: 'scp', name: 'scp', kind: 'scp', statements: [{ effect: 'Allow', actions: ['sqs:*'], resources: ['*'] }] };
    expect(evaluate([allowAll, scp], CALLER, request)).toMatchObject({ decision: 'implicit-deny', reason: 'scp' });
  });

  test('a negated condition matches when the key is missing', () => {
    const deny: Policy = { id: 'd', name: 'd', kind: 'identity', statements: [{ effect: 'Deny', actions: ['*'], resources: ['*'], conditions: [{ operator: 'StringNotEquals', key: 'aws:PrincipalTag/project', values: ['x'] }] }] };
    expect(evaluate([allowAll, deny], CALLER, request).decision).toBe('explicit-deny');
    const equals: Policy = { id: 'e', name: 'e', kind: 'identity', statements: [{ effect: 'Allow', actions: ['*'], resources: ['*'], conditions: [{ operator: 'StringEquals', key: 'aws:PrincipalTag/project', values: ['x'] }] }] };
    expect(evaluate([equals], CALLER, request).decision).toBe('implicit-deny');
  });
});

describe('policy evaluation visualization', () => {
  test('three requests, three verdicts', () => {
    const viz = unit('policy-evaluation');
    if (viz.kind !== 'visualization') throw new Error('not a visualization');
    const codes = Object.fromEntries(viz.scenarios.map((scenario) => [scenario.id, scenario.build().facts?.reason]));
    expect(codes).toEqual({ 'identity-allow': 'identity-allow', 'explicit-deny': 'explicit-deny', 'implicit-deny': 'no-allow' });
  });
});

describe('least privilege lab', () => {
  const found = unit('least-privilege');
  if (found.kind !== 'lab') throw new Error('not a lab');
  const lab = found.lab;

  test('the hurried default policy allows far too much', () => {
    expect(run(lab, {}).checks).toEqual({
      'read-invoice': true,
      'write-invoice': true,
      'send-event': true,
      'delete-invoice': false,
      'read-payroll': false,
      'change-bucket-policy': false,
      'purge-queue': false,
    });
  });

  test('exact actions on exact ARNs pass', () => {
    const { trace, checks } = run(lab, {
      statements: [
        { effect: 'Allow', actions: 's3:GetObject, s3:PutObject', resources: 'arn:aws:s3:::techverse-invoices/*' },
        { effect: 'Allow', actions: 'sqs:SendMessage', resources: 'arn:aws:sqs:eu-west-1:123456789012:invoice-events' },
      ],
    });
    expect(Object.values(checks).every(Boolean)).toBe(true);
    expect(trace.outcome.ok).toBe(true);
  });

  test('s3:* on the objects still allows deletes; a Deny statement fixes that', () => {
    const broad = [
      { effect: 'Allow', actions: 's3:*', resources: 'arn:aws:s3:::techverse-invoices/*' },
      { effect: 'Allow', actions: 'sqs:SendMessage', resources: 'arn:aws:sqs:eu-west-1:123456789012:invoice-events' },
    ];
    expect(run(lab, { statements: broad }).checks).toMatchObject({ 'delete-invoice': false, 'change-bucket-policy': true, 'read-payroll': true });
    const withDeny = [...broad, { effect: 'Deny', actions: 's3:DeleteObject', resources: '*' }];
    expect(run(lab, { statements: withDeny }).trace.facts?.['delete-invoice']).toBe('explicit-deny');
    expect(run(lab, { statements: withDeny }).trace.outcome.ok).toBe(true);
  });

  test('the bucket ARN alone grants no object access', () => {
    const { checks } = run(lab, { statements: [{ effect: 'Allow', actions: 's3:GetObject, s3:PutObject', resources: 'arn:aws:s3:::techverse-invoices' }] });
    expect(checks).toMatchObject({ 'read-invoice': false, 'write-invoice': false });
  });

  test('malformed statements are skipped', () => {
    expect(run(lab, { statements: [{ effect: 'Allow', actions: 'GetObject', resources: '*' }, { effect: 'Allow', actions: 's3:GetObject', resources: 'techverse-invoices' }] }).trace.facts?.skipped).toBe(2);
  });
});

describe('access denied challenge', () => {
  const found = unit('access-denied');
  if (found.kind !== 'challenge') throw new Error('not a challenge');
  const challenge = found.challenge;
  const output = (id: string) => String(challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());

  test('the symptom: both reads are explicitly denied', () => {
    expect(challenge.symptom().facts).toEqual({ exportRead: 'explicit-deny', payrollRead: 'explicit-deny' });
  });

  test('only scoping the Deny to payroll/ solves it', () => {
    const solved = Object.fromEntries(challenge.fixes.map((fix) => [fix.id, challenge.attempt(fix.id).solved]));
    expect(solved).toEqual({ 'attach-admin': false, 'bucket-allow': false, 'retag-finance': false, 'remove-deny': false, 'scope-deny': true });
    expect(challenge.attempt('retag-finance').trace.facts).toEqual({ exportRead: 'allow', payrollRead: 'allow' });
    expect(challenge.attempt('scope-deny').trace.facts).toEqual({ exportRead: 'allow', payrollRead: 'explicit-deny' });
  });

  test('diagnostics are computed from the broken account', () => {
    expect(output('logs')).toContain('with an explicit deny in a resource-based policy');
    expect(output('tags')).toContain('"Value": "billing"');
    expect(JSON.parse(output('bucket-policy')).Statement[1]).toMatchObject({ Sid: 'PayrollFinanceOnly', Resource: 'arn:aws:s3:::techverse-reports/*' });
    const simulated = output('simulate');
    expect(simulated).toMatch(/# identity policies only[\s\S]*EvalDecision:\s+allowed/);
    expect(simulated).toMatch(/# with --resource-policy[\s\S]*EvalDecision:\s+explicitDeny/);
  });
});
