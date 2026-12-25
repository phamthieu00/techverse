import type { UnitContent } from '@techverse/domain-contracts';
import { defaultLabConfig, type LabConfig } from '@techverse/lab-engine';
import { describe, expect, test } from 'vitest';
import { ATTACK_REQUESTS, judgeShop } from './channel-lab';
import { content } from './index';
import { askForCharacter, canRead, featureWorks, FIRST_CODE, LAST_CODE, QUESTIONS_PER_CHARACTER, requestsFor, visitorTextIsParsed } from './oracle';
import { NIGHT_REQUESTS } from './quiet-challenge';

function unit(name: string): UnitContent {
  const found = content.units[`hacking.breach-dock.${name}`];
  if (!found) throw new Error(`missing unit ${name}`);
  return found;
}

describe('one bit at a time', () => {
  test('every printable character is found within seven answers', () => {
    expect(QUESTIONS_PER_CHARACTER).toBe(7);
    for (let code = FIRST_CODE; code <= LAST_CODE; code += 1) {
      const character = String.fromCharCode(code);
      const { questions, found } = askForCharacter(character);
      expect(found).toBe(character);
      expect(questions.length).toBeLessThanOrEqual(QUESTIONS_PER_CHARACTER);
    }
    expect(requestsFor(12)).toBe(84);
    expect(requestsFor(1000 * 25)).toBe(175_000);
    expect(NIGHT_REQUESTS).toBe(3360);
    expect(ATTACK_REQUESTS).toBe(3360);
  });

  test('the first two answers of the lesson', () => {
    const [first] = askForCharacter('Z').questions;
    expect(first).toMatchObject({ pivot: 'O', answer: true });
    expect(first!.high - first!.low + 1).toBe(47);
  });

  test('each position needs its own tool', () => {
    expect(visitorTextIsParsed('escape', 'text')).toBe(false);
    expect(visitorTextIsParsed('escape', 'number')).toBe(true);
    expect(visitorTextIsParsed('escape', 'identifier')).toBe(true);
    expect(visitorTextIsParsed('parameter', 'number')).toBe(false);
    expect(featureWorks('parameter', 'identifier')).toBe(false);
    expect(featureWorks('allow-list', 'identifier')).toBe(true);
    expect([canRead('read-only', 'vouchers'), canRead('scoped', 'vouchers')]).toEqual([true, false]);
  });
});

test('two channels leak, a bound value does not', () => {
  const viz = unit('yes-no-leak');
  if (viz.kind !== 'visualization') throw new Error('not a visualization');
  const results = viz.scenarios.map((scenario) => {
    const trace = scenario.build();
    expect(trace.steps.length).toBeGreaterThanOrEqual(6);
    expect(trace.steps.length).toBeLessThanOrEqual(14);
    return [scenario.id, trace.outcome.ok, trace.outcome.code, trace.facts?.charactersLeaked];
  });
  expect(results).toEqual([
    ['difference', false, 'leaked-by-difference', 1],
    ['delay', false, 'leaked-by-time', 1],
    ['parameter', true, 'no-oracle', 0],
  ]);
});

describe('close the channel lab', () => {
  const found = unit('close-the-channel');
  if (found.kind !== 'lab') throw new Error('not a lab');
  const { lab } = found;
  const solution: LabConfig = { lookup: 'parameter', sort: 'allow-list', dbUser: 'scoped', timeout: 2_000, filter: 'log', watch: 'per-visitor' };
  const failed = (config: Partial<LabConfig>) => {
    const merged = { ...defaultLabConfig(lab), ...config } as LabConfig;
    const trace = lab.simulate(merged);
    const checks = lab.evaluate(trace, merged);
    expect(checks.every((check) => check.passed)).toBe(trace.outcome.ok);
    return checks.filter((check) => !check.passed).map((check) => check.id);
  };

  test('the default answers every question, the solution none', () => {
    expect(failed({})).toEqual(['lookup', 'sort', 'report', 'open', 'noticed']);
    expect(failed(solution)).toEqual([]);
    expect(failed({ ...solution, filter: 'off' })).toEqual([]);
  });

  test('every part is needed', () => {
    expect(failed({ ...solution, lookup: 'escape' })).toEqual(['lookup']);
    expect(failed({ ...solution, sort: 'escape' })).toEqual(['sort']);
    expect(failed({ ...solution, sort: 'parameter' })).toEqual(['sort']);
    expect(failed({ ...solution, dbUser: 'owner' })).toEqual(['report']);
    expect(failed({ ...solution, dbUser: 'read-only' })).toEqual(['report', 'business']);
    expect(failed({ ...solution, timeout: 0 })).toEqual(['open']);
    expect(failed({ ...solution, timeout: 1_000 })).toEqual(['business']);
    expect(failed({ ...solution, watch: 'errors' })).toEqual(['noticed']);
  });

  test('a strict filter repairs nothing and blocks customers', () => {
    expect(failed({ ...solution, filter: 'block' })).toEqual(['business']);
    expect(judgeShop({ ...defaultLabConfig(lab), filter: 'block' })).toMatchObject({ lookupLeaks: true, sortLeaks: true });
  });
});

describe('the quiet night', () => {
  const found = unit('quiet-night');
  if (found.kind !== 'challenge') throw new Error('not a challenge');
  const { challenge } = found;

  test('only the allow-list closes the leak and keeps sorting', () => {
    const outcomes = Object.fromEntries(challenge.fixes.map((fix) => [fix.id, challenge.attempt(fix.id).trace.outcome.code]));
    expect(outcomes).toEqual({ 'filter-rule': 'leaking', 'generic-errors': 'leaking', timeout: 'leaking', 'read-only-user': 'leaking', 'bind-sort': 'sorting-broken', 'allow-list': 'silent' });
  });

  test('diagnostics show the clues', () => {
    const output = (id: string) => String(challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());
    expect(output('visitors')).toContain('3366');
    expect(output('errors')).toMatch(/ERROR\s+0/);
    expect(output('statements')).toContain('CASE WHEN');
    expect(output('code')).toContain('escapeQuotes');
    expect(output('rights')).toMatch(/vouchers\s+SELECT/);
  });
});
