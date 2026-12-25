import { describe, expect, test } from 'vitest';
import { defaultLabConfig, type LabConfig } from '@techverse/lab-engine';
import { chatTemplate, loraParameters, memoryGb, PARAMETERS, tune, type Run } from './tuning';
import { tuningLab } from './tuning-lab';
import { EXAMPLE, factsInTheWeights, lossTokens, oneExample, tooManyPasses } from './tuning-scenarios';
import { compare, servedPrompt, twoPromptsChallenge } from './two-prompts';

function run(config: LabConfig) {
  const merged = { ...defaultLabConfig(tuningLab), ...config };
  const trace = tuningLab.simulate(merged);
  return { trace, failed: tuningLab.evaluate(trace, merged).filter((check) => !check.passed).map((check) => check.id) };
}
const GOOD = { method: 'qlora', rank: 16, source: 'curated', examples: 800, split: 'grouped', epochs: 3 };

describe('Tuning Forge', () => {
  const plan: Run = { method: 'lora', rank: 16, source: 'curated', examples: 800, split: 'grouped', epochs: 3 };

  test('an adapter is a small fraction of the model, and its size grows with the rank', () => {
    expect(loraParameters(16)).toBe(39_976_960);
    expect(loraParameters(16) / PARAMETERS).toBeLessThan(0.006);
    expect(loraParameters(32)).toBe(2 * loraParameters(16));
    expect(memoryGb('full', 16).total).toBeGreaterThan(4 * memoryGb('lora', 16).total);
    expect(memoryGb('qlora', 16).frozen).toBeCloseTo(3.6, 1);
  });

  test('only the answer counts for the loss, and serving opens the next message', () => {
    const { answer, all } = lossTokens(chatTemplate(EXAMPLE, false));
    expect(answer).toBeGreaterThan(5);
    expect(answer).toBeLessThan(all / 2);
    expect(chatTemplate(EXAMPLE.slice(0, 2), true).text.endsWith('<|im_start|>assistant\n')).toBe(true);
  });

  test('few clean examples beat many sloppy ones, and a random split flatters', () => {
    expect(tune(plan).truth).toBeGreaterThan(tune({ ...plan, source: 'logs', examples: 5000 }).truth);
    const random = tune({ ...plan, split: 'random' });
    expect(random.measured - random.truth).toBeGreaterThan(0.02);
    expect(random.truth).toBe(tune(plan).truth);
  });

  test('visualization: stale facts, one example, overfitting', () => {
    expect(factsInTheWeights().facts).toEqual({ tuned: 39, looked: 45 });
    expect(factsInTheWeights().outcome.ok).toBe(false);
    expect(oneExample().outcome.ok).toBe(true);
    const epochs = tooManyPasses().facts;
    expect(epochs?.best).toBe(3);
    expect(Number(epochs?.lastTruth)).toBeLessThan(Number(epochs?.bestTruth) - 0.03);
  });

  test('lab: the default fails, a modest plan passes, and more is not better', () => {
    expect(run({}).failed).toEqual(expect.arrayContaining(['quality', 'honest', 'memory']));
    expect(run(GOOD).failed).toEqual([]);
    expect(run({ ...GOOD, method: 'lora' }).failed).toEqual([]);
    expect(run({ ...GOOD, method: 'full' }).failed).toEqual(['general', 'memory']);
    expect(run({ ...GOOD, rank: 2 }).failed).toEqual(['quality']);
    expect(run({ ...GOOD, rank: 128 }).failed).toEqual(['general']);
    expect(run({ ...GOOD, source: 'logs', examples: 5000 }).failed).toEqual(['quality']);
    expect(run({ ...GOOD, examples: 5000 }).failed).toEqual(['hours']);
    expect(run({ ...GOOD, split: 'random' }).failed).toEqual(['honest']);
    expect(run({ ...GOOD, epochs: 10 }).failed).toEqual(['quality', 'general']);
    expect(run({ ...GOOD, epochs: 1 }).failed).toEqual(['quality']);
  });

  test('challenge: only the shared template makes both prompts equal', () => {
    expect(compare(servedPrompt('template'))).toEqual({ marks: false, doubleStart: false, closed: false });
    expect(compare(servedPrompt('copied-tokens'))).toEqual({ marks: false, doubleStart: true, closed: true });
    const challenge = twoPromptsChallenge;
    const solved = Object.fromEntries(challenge.fixes.map((fix) => [fix.id, challenge.attempt(fix.id).solved]));
    expect(solved).toEqual({ 'more-data': false, 'copied-tokens': false, 'new-split': false, template: true, cooler: false });
    const symptom = challenge.symptom();
    expect(symptom.outcome.ok).toBe(false);
    expect(Number(symptom.facts?.validation) - Number(symptom.facts?.production)).toBeGreaterThan(0.2);
    const output = (id: string) => String(challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());
    expect(output('trained')).toContain('<|im_start|>');
    expect(output('served')).not.toContain('<|im_start|>');
  });
});
