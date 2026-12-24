import { describe, expect, test } from 'vitest';
import type { LabDefinition, LabTableRow } from '@techverse/lab-engine';
import type { UnitContent } from '@techverse/domain-contracts';
import { content } from './index';

const ID = 'networking.firewall-bastion';

function unit(name: string): UnitContent {
  const found = content.units[`${ID}.${name}`];
  if (!found) throw new Error(`missing unit ${name}`);
  return found;
}

function run(definition: LabDefinition, config: Record<string, unknown>) {
  const defaults = Object.fromEntries(definition.params.map((param) => [param.id, param.default]));
  const merged = { ...defaults, ...config } as Parameters<LabDefinition['simulate']>[0];
  const trace = definition.simulate(merged);
  return { trace, checks: Object.fromEntries(definition.evaluate(trace, merged).map((check) => [check.id, check.passed])) };
}

describe('firewall bastion', () => {
  test('allow, drop and reject each produce their own client experience', () => {
    const viz = unit('allow-vs-drop');
    if (viz.kind !== 'visualization') throw new Error('not a visualization');
    const codes = Object.fromEntries(viz.scenarios.map((scenario) => {
      const trace = scenario.build();
      expect(trace.outcome.ok, `${scenario.id}: ${trace.outcome.summary.en}`).toBe(true);
      return [scenario.id, trace.outcome.code];
    }));
    expect(codes).toEqual({ allowed: 'established', dropped: 'timeout', rejected: 'refused' });
  });

  test('rule editor: the shadowing rule blocks all TCP; removing it gives exactly the intended access', () => {
    const found = unit('rule-editor');
    if (found.kind !== 'lab') throw new Error('not a lab');
    const lab = found.lab;
    expect(run(lab, {}).checks).toEqual({ 'office-https': false, 'office-ssh': false, 'public-https': false, 'public-ssh': true, 'default-deny': true });

    const defaults = lab.params.find((param) => param.id === 'rules')?.default as LabTableRow[];
    const fixed = run(lab, { rules: defaults.filter((_, index) => index !== 1) });
    expect(fixed.checks).toEqual({ 'office-https': true, 'office-ssh': true, 'public-https': true, 'public-ssh': true, 'default-deny': true });
    expect(fixed.trace.outcome.ok).toBe(true);

    const allowAll = run(lab, { rules: [], policy: 'allow' });
    expect(allowAll.checks).toMatchObject({ 'public-ssh': false, 'default-deny': false });

    const invalid = run(lab, { rules: [{ action: 'allow', protocol: 'tcp', source: '10.0.0.0/40', port: '443', state: 'any' }] });
    expect(invalid.trace.facts?.skipped).toBe(1);
  });

  test('who blocked 443: only opening rule 2 to any source fixes the shop for everyone', () => {
    const found = unit('who-blocked-443');
    if (found.kind !== 'challenge') throw new Error('not a challenge');
    const challenge = found.challenge;
    expect(challenge.symptom().facts).toMatchObject({ office: 'timeout', customer: 'timeout' });

    const solved = Object.fromEntries(challenge.fixes.map((fix) => [fix.id, challenge.attempt(fix.id).solved]));
    expect(solved).toEqual({ 'restart-nginx': false, 'open-edge': false, 'allow-laptop': false, 'source-office-public': false, 'source-any': true });
    expect(challenge.attempt('source-office-public').trace.facts).toMatchObject({ office: 'established', customer: 'timeout' });

    const output = (id: string) => String(challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());
    expect(output('nc22')).toContain('succeeded');
    expect(output('ping')).toContain(' 0% packet loss');
    const input = output('web-input');
    expect(input).toMatch(/^\s*2\s+0\s+0\s+ACCEPT\s+tcp/m);
    expect(input).toMatch(/policy DROP [1-9]\d* packets/);
  });
});
