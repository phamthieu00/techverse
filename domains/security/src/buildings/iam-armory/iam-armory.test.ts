import { describe, expect, test } from 'vitest';
import type { UnitContent } from '@techverse/domain-contracts';
import { defaultLabConfig, type LabConfig, type LabDefinition } from '@techverse/lab-engine';
import { evaluate, globMatch, type Principal } from './iam';
import { content } from './index';

const ID = 'security.iam-armory';

function unit(name: string): UnitContent {
  const found = content.units[`${ID}.${name}`];
  if (!found) throw new Error(`missing unit ${name}`);
  return found;
}

describe('policy evaluation', () => {
  test('wildcards: actions ignore case, resources do not', () => {
    expect(globMatch('s3:Get*', 's3:getobject', true)).toBe(true);
    expect(globMatch('arn:aws:s3:::b/incoming/*', 'arn:aws:s3:::b/Incoming/x', false)).toBe(false);
    expect(globMatch('arn:aws:s3:::b/2026-1?.csv', 'arn:aws:s3:::b/2026-12.csv', false)).toBe(true);
  });

  test('explicit deny wins, a boundary intersects, and nothing else allows', () => {
    const principal: Principal = {
      role: 'r',
      policies: [
        { name: 'p', statements: [{ sid: 'All', effect: 'Allow', action: ['s3:*'], resource: ['arn:aws:s3:::b/*'] }, { sid: 'No', effect: 'Deny', action: ['s3:DeleteObject'], resource: ['*'] }] },
      ],
      boundary: { name: 'bnd', statements: [{ sid: 'Read', effect: 'Allow', action: ['s3:GetObject', 's3:DeleteObject'], resource: ['*'] }] },
    };
    expect(evaluate(principal, 's3:GetObject', 'arn:aws:s3:::b/x').decision).toBe('allow');
    expect(evaluate(principal, 's3:PutObject', 'arn:aws:s3:::b/x')).toMatchObject({ decision: 'implicit-deny', identityAllows: true, boundaryAllows: false });
    expect(evaluate(principal, 's3:DeleteObject', 'arn:aws:s3:::b/x').decision).toBe('explicit-deny');
    expect(evaluate(principal, 's3:GetObject', 'arn:aws:s3:::other/x').decision).toBe('implicit-deny');
  });

  test('the three scenarios produce allow, implicit deny and explicit deny', () => {
    const viz = unit('policy-evaluation');
    if (viz.kind !== 'visualization') throw new Error('not a visualization');
    const codes = Object.fromEntries(viz.scenarios.map((scenario) => {
      const trace = scenario.build();
      expect(trace.outcome.ok).toBe(true);
      return [scenario.id, [trace.outcome.code, trace.facts?.status]];
    }));
    expect(codes).toEqual({ allowed: ['allow', 200], 'implicit-deny': ['implicit-deny', 403], 'explicit-deny': ['explicit-deny', 403] });
  });
});

describe('least-privilege lab', () => {
  const found = unit('least-privilege');
  if (found.kind !== 'lab') throw new Error('not a lab');
  const lab: LabDefinition = found.lab;
  const run = (statements: Record<string, string>[]) => {
    const config = { ...defaultLabConfig(lab), statements } as LabConfig;
    const trace = lab.simulate(config);
    return { trace, checks: Object.fromEntries(lab.evaluate(trace, config).map((check) => [check.id, check.passed])) };
  };

  test('Allow * on * does the job and everything else too', () => {
    const { checks } = run([{ effect: 'Allow', action: '*', resource: '*' }]);
    expect(checks).toEqual({ 'get-incoming': true, 'put-processed': true, 'put-incoming': false, 'delete-incoming': false, 'get-payroll': false, 'iam-key': false });
  });

  test('two scoped statements pass every check', () => {
    const { checks, trace } = run([
      { effect: 'Allow', action: 's3:GetObject', resource: 'arn:aws:s3:::invoices-prod/incoming/*' },
      { effect: 'Allow', action: 's3:PutObject', resource: 'arn:aws:s3:::invoices-prod/processed/*' },
    ]);
    expect(Object.values(checks).every(Boolean)).toBe(true);
    expect(trace.outcome).toMatchObject({ ok: true, code: 'least-privilege' });
  });

  test('s3:* on the bucket is still too broad', () => {
    const { checks, trace } = run([{ effect: 'Allow', action: 's3:*', resource: 'arn:aws:s3:::invoices-prod/*' }]);
    expect(checks).toMatchObject({ 'delete-incoming': false, 'get-payroll': false, 'iam-key': true });
    expect(trace.outcome.ok).toBe(false);
  });

  test('invalid rows are skipped and reported', () => {
    const { trace } = run([{ effect: 'Allow', action: 'GetObject', resource: 'invoices-prod/*' }]);
    expect(trace.facts).toMatchObject({ skipped: 1, statements: 0 });
  });
});

describe('export job gets AccessDenied', () => {
  const found = unit('export-access-denied');
  if (found.kind !== 'challenge') throw new Error('not a challenge');
  const challenge = found.challenge;

  test('the symptom: the read works, the write is denied', () => {
    expect(challenge.symptom().facts).toMatchObject({ 'read-raw': 'allow', 'write-export': 'deny', 'write-export-status': 403, 'delete-export': 'deny' });
  });

  test('only allowing PutObject on exports/ in the boundary solves it', () => {
    const solved = Object.fromEntries(challenge.fixes.map((fix) => [fix.id, challenge.attempt(fix.id).solved]));
    expect(solved).toEqual({ 'restart-job': false, 'attach-admin': false, 'remove-boundary': false, 'boundary-s3-all': false, 'boundary-put-exports': true });
    expect(challenge.attempt('attach-admin').trace.facts).toMatchObject({ 'write-export': 'deny' });
    expect(challenge.attempt('remove-boundary').trace.facts).toMatchObject({ 'write-export': 'allow', 'delete-export': 'allow' });
  });

  test('diagnostics are computed from the role and its boundary', () => {
    const output = (id: string) => String(challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());
    expect(output('simulate')).toContain('"EvalDecision": "implicitDeny"');
    expect(output('simulate')).toContain('"AllowedByPermissionsBoundary": false');
    expect(output('get-role')).toContain('policy/data-jobs-boundary');
    expect(output('logs')).toMatch(/PUT s3:\/\/reports-prod\/exports\/2026-12-22\.csv failed: AccessDenied/);
    expect(output('boundary')).not.toContain('PutObject');
  });
});
