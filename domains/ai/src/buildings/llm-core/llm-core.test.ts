import { describe, expect, test } from 'vitest';
import type { UnitContent } from '@techverse/domain-contracts';
import type { LabDefinition } from '@techverse/lab-engine';
import { conversation, messageTokens, planContext } from './context';
import { content } from './index';
import { CREATIVE, distribution, FACTUAL, sampleRuns, seededRandom, softmax } from './model';

const ID = 'ai.llm-core';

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

describe('toy model arithmetic', () => {
  test('softmax with temperature matches the worked example in the lesson', () => {
    const round = (values: number[]) => values.map((value) => Number(value.toFixed(3)));
    expect(round(softmax([2, 1, 0.1], 1))).toEqual([0.659, 0.242, 0.099]);
    expect(round(softmax([2, 1, 0.1], 0.5))).toEqual([0.864, 0.117, 0.019]);
    expect(round(softmax([2, 1, 0.1], 2))).toEqual([0.502, 0.304, 0.194]);
    expect(softmax([2, 1, 0.1], 0)).toEqual([1, 0, 0]);
    expect(softmax([1002, 1001, 1000.1], 1).reduce((sum, p) => sum + p, 0)).toBeCloseTo(1, 12);
  });

  test('top-p keeps the smallest prefix that reaches p', () => {
    const factual = distribution(FACTUAL, 1, 0.9);
    expect(factual.filter((row) => row.inNucleus).map((row) => row.token)).toEqual([' Canberra']);
    expect(factual[0]?.q).toBe(1);
    const creative = distribution(CREATIVE, 1, 0.9);
    const nucleus = creative.filter((row) => row.inNucleus);
    expect(nucleus).toHaveLength(7);
    expect(nucleus.some((row) => row.junk)).toBe(false);
    expect(nucleus.reduce((sum, row) => sum + row.q, 0)).toBeCloseTo(1, 12);
  });

  test('sampling is seeded and repeatable', () => {
    expect(seededRandom(42)()).toBe(seededRandom(42)());
    expect(sampleRuns(CREATIVE, 1, 1, 20)).toEqual(sampleRuns(CREATIVE, 1, 1, 20));
  });
});

describe('llm core', () => {
  test('next-token visualization: greedy decoding writes " Canberra." and stops', () => {
    const viz = unit('next-token');
    if (viz.kind !== 'visualization') throw new Error('not a visualization');
    const greedy = viz.scenarios.find((scenario) => scenario.id === 'greedy')?.build();
    expect(greedy?.facts).toMatchObject({ output: 'Canberra.', steps: 3 });
    const nucleus = viz.scenarios.find((scenario) => scenario.id === 'nucleus')?.build();
    expect(nucleus?.facts).toMatchObject({ nucleus: 7 });
  });

  test('sampling lab: the defaults sample junk and wrong answers; top-p 0.9 passes; greedy is too repetitive', () => {
    const found = unit('sampling-controls');
    if (found.kind !== 'lab') throw new Error('not a lab');
    const lab = found.lab;

    const defaults = run(lab, {});
    expect(defaults.checks).toEqual({ 'factual-reliable': false, 'creative-varied': true, 'no-junk': false });

    const tuned = run(lab, { temperature: 1, topP: 0.9 });
    expect(tuned.checks).toEqual({ 'factual-reliable': true, 'creative-varied': true, 'no-junk': true });
    expect(tuned.trace.outcome.ok).toBe(true);

    expect(run(lab, { temperature: 0, topP: 1 }).checks).toEqual({ 'factual-reliable': true, 'creative-varied': false, 'no-junk': true });
    expect(run(lab, { temperature: 1.8, topP: 0.9 }).checks).toMatchObject({ 'factual-reliable': false });
  });

  test('forgotten rules: the history overflows, and only pinning the system prompt fixes the reply', () => {
    const messages = conversation();
    const history = messages.reduce((sum, message) => sum + messageTokens(message), 0);
    expect(history).toBe(1398);
    const plan = planContext(messages, 'drop-oldest', 256);
    expect(plan.inputBudget).toBe(1280);
    expect(plan.included.map((message) => message.n)).toEqual([4, 5, 6, 7]);

    const found = unit('forgotten-rules');
    if (found.kind !== 'challenge') throw new Error('not a challenge');
    const challenge = found.challenge;
    expect(challenge.symptom().facts).toMatchObject({ systemSent: false, promisesRefund: true, firstToken: 'Yes' });

    const solved = Object.fromEntries(challenge.fixes.map((fix) => [fix.id, challenge.attempt(fix.id).solved]));
    expect(solved).toEqual({ 'lower-temperature': false, 'raise-max-output': false, 'shorter-system-prompt': false, 'drop-newest': false, 'pin-system': true });
    expect(challenge.attempt('drop-newest').trace.outcome.code).toBe('wrong-message');
    expect(challenge.attempt('pin-system').trace.facts).toMatchObject({ systemSent: true, promisesRefund: false, inputTokens: 649 });

    const output = (id: string) => String(challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());
    expect(output('tokens')).toContain('total history          1398');
    expect(output('context')).toMatch(/^4 messages/);
    expect(output('context')).not.toContain('system');
    expect(output('replay-early')).toContain('billing review');
  });
});
