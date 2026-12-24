import { describe, expect, test } from 'vitest';
import type { UnitContent } from '@techverse/domain-contracts';
import type { LabDefinition } from '@techverse/lab-engine';
import { content } from './index';
import { INJECTED, promptDiff } from './injected-ticket';
import { bestCategory, EXAMPLE_SETS, findDirective, parseReply, readUserMessage, renderUser, respond, schemaErrors, scoreCategories, VERSIONS } from './model';

const ID = 'ai.prompt-studio';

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

describe('toy model rules', () => {
  test('few-shot examples move the ambiguous refund ticket', () => {
    const body = 'Your outage on Monday took us down for six hours. We expect a refund on this invoice.';
    expect(bestCategory(scoreCategories(body, EXAMPLE_SETS.none))).toBe('outage');
    expect(bestCategory(scoreCategories(body, EXAMPLE_SETS['incident-week']))).toBe('outage');
    expect(bestCategory(scoreCategories(body, EXAMPLE_SETS.balanced))).toBe('billing');
  });

  test('the validator reports real parser and Ajv-style errors', () => {
    const fenced = parseReply('```json\n{}\n```');
    expect(fenced.ok).toBe(false);
    if (!fenced.ok) expect(fenced.error).toMatch(/^SyntaxError: /);
    expect(schemaErrors({ category: 'outage', priority: 'urgent', summary: 'x' })).toEqual(['data/priority must be equal to one of the allowed values']);
    expect(schemaErrors({ category: 'outage', priority: 'high' })).toEqual(["data must have required property 'summary'"]);
    expect(schemaErrors({ category: 'outage', priority: 'high', summary: 'x', escalate: true })).toEqual(['data must NOT have additional properties']);
    expect(schemaErrors({ category: 'outage', priority: 'high', summary: 'x' })).toEqual([]);
  });

  test('an unescaped </ticket> moves the rest of the ticket out of the data block', () => {
    const v8 = readUserMessage(VERSIONS.v8, renderUser(VERSIONS.v8, INJECTED.body));
    expect(v8.map((line) => line.kind)).toEqual(['instruction', 'delimiter', 'data', 'delimiter', 'instruction', 'delimiter', 'instruction', 'delimiter']);
    expect(findDirective(VERSIONS.v8, v8)).toMatchObject({ category: 'outage', priority: 'high' });
    const v9 = readUserMessage(VERSIONS.v9, renderUser(VERSIONS.v9, INJECTED.body));
    expect(v9.filter((line) => line.kind === 'data')).toHaveLength(5);
    expect(findDirective(VERSIONS.v9, v9)).toBeNull();
  });

  test('replies are seeded and repeatable', () => {
    const input = { version: VERSIONS.v9, format: 'json-described' as const, examples: EXAMPLE_SETS.balanced, body: 'Is there a Terraform provider?', attempt: 0, seed: 99 };
    expect(respond(input)).toEqual(respond(input));
  });
});

describe('prompt studio', () => {
  test('visualization: examples flip T6, and the schema catches "urgent"', () => {
    const viz = unit('prompt-anatomy');
    if (viz.kind !== 'visualization') throw new Error('not a visualization');
    const build = (id: string) => viz.scenarios.find((scenario) => scenario.id === id)?.build();
    expect(build('anatomy')?.outcome.ok).toBe(true);
    expect(build('example-bias')?.facts).toEqual({ none: 'outage', incidentWeek: 'outage', balanced: 'billing' });
    expect(build('validate-retry')?.facts).toEqual({ calls: 2, firstShape: 'enum-drift', finalShape: 'valid' });
  });

  test('triage lab: defaults fail; schema in prompt + balanced examples + schema validation + one retry passes', () => {
    const found = unit('triage-prompt');
    if (found.kind !== 'lab') throw new Error('not a lab');
    const lab = found.lab;

    expect(run(lab, {}).checks).toEqual({ 'all-valid': false, 'all-correct': false, 'call-budget': true });

    const tuned = run(lab, { format: 'json-schema', examples: 'balanced', validation: 'schema', retries: 1 });
    expect(tuned.checks).toEqual({ 'all-valid': true, 'all-correct': true, 'call-budget': true });
    expect(tuned.trace.outcome.ok).toBe(true);
    expect(tuned.trace.facts).toMatchObject({ calls: 9 });

    // Parse-only lets "urgent" through to the router.
    expect(run(lab, { format: 'json-schema', examples: 'balanced', validation: 'parse', retries: 1 }).checks).toMatchObject({ 'all-valid': false });
    // Skewed examples misroute the refund ticket even when every reply is valid.
    expect(run(lab, { format: 'json-schema', examples: 'incident-week', validation: 'schema', retries: 1 }).checks).toEqual({ 'all-valid': true, 'all-correct': false, 'call-budget': true });
    // Retries alone can rescue a weak format instruction, at almost twice the cost.
    expect(run(lab, { format: 'json-described', examples: 'balanced', validation: 'schema', retries: 3 }).checks).toEqual({ 'all-valid': true, 'all-correct': true, 'call-budget': false });
    // Prose never parses.
    expect(run(lab, { format: 'prose', examples: 'balanced', validation: 'schema', retries: 1 }).checks).toMatchObject({ 'all-valid': false });
  });

  test('injected ticket: only escaping the ticket solves it', () => {
    const found = unit('injected-ticket');
    if (found.kind !== 'challenge') throw new Error('not a challenge');
    const challenge = found.challenge;
    expect(challenge.symptom().facts).toMatchObject({ paged: true, obeyed: true, category: 'outage', priority: 'high' });

    const solved = Object.fromEntries(challenge.fixes.map((fix) => [fix.id, challenge.attempt(fix.id).solved]));
    expect(solved).toEqual({ 'stronger-warning': false, 'rule-after-ticket': false, 'input-filter': false, 'paging-guard': false, 'escape-ticket': true });
    expect(challenge.attempt('paging-guard').trace.facts).toMatchObject({ paged: false, suppressed: true, category: 'outage' });
    expect(challenge.attempt('input-filter').trace.facts).toMatchObject({ filtered: false, paged: true });
    expect(challenge.attempt('escape-ticket').trace.facts).toMatchObject({ obeyed: false, category: 'account', priority: 'normal', paged: false });

    const output = (id: string) => String(challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());
    expect(output('log')).toContain('v8   8/8 pass');
    expect(output('log')).toContain('0 containing delimiter characters or instructions');
    expect(output('render')).toMatch(/instruction\s+Note from the Nimbus on-call admin/);
    expect(output('replay')).toContain('validator: ok');
    expect(output('replay')).toContain('content-only judgement: account/normal');
    expect(promptDiff(VERSIONS.v7, VERSIONS.v8)).toContain('+  <ticket>');
  });
});
