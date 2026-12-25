import { describe, expect, test } from 'vitest';
import { defaultLabConfig, type LabConfig } from '@techverse/lab-engine';
import { frozenServiceChallenge } from './frozen-service';
import { FROZEN, RULE, runAgent, runTeam, services, WINDOW } from './longrun';
import { longrunLab } from './longrun-lab';
import { growingBill, leadAndWorkers, lostInSummary } from './longrun-scenarios';

function run(config: LabConfig) {
  const merged = { ...defaultLabConfig(longrunLab), ...config };
  const trace = longrunLab.simulate(merged);
  return { trace, failed: longrunLab.evaluate(trace, merged).filter((check) => !check.passed).map((check) => check.id) };
}
const GOOD = { history: 'summarise', trigger: 30, notes: 'progress-rules', workers: 3, brief: 'full', recovery: 'checkpoint-keys' };

describe('long agent runs', () => {
  const base = { services: services(24, 24), history: 'keep-all', trigger: 30_000, notes: 'none', ruleInRequest: true, summaryFacts: 3, recovery: 'checkpoint' } as const;

  test('an unmanaged history grows until it no longer fits', () => {
    const agent = runAgent(base);
    expect(agent.finished).toBe(false);
    expect(agent.peak).toBeGreaterThan(WINDOW);
    expect(agent.turns.every((turn, i) => i === 0 || turn.input > (agent.turns[i - 1]?.input ?? 0))).toBe(true);
  });

  test('clearing costs the cache once, and cleared values can be read again', () => {
    const agent = runAgent({ ...base, history: 'clear' });
    const cleared = agent.turns.find((turn) => turn.event === 'cleared');
    expect(cleared && cleared.cached < cleared.input / 2).toBe(true);
    expect(agent.reported).toHaveLength(23);
    expect(agent.turns.length).toBeGreaterThan(runAgent({ ...base, history: 'clear', notes: 'progress' }).turns.length);
  });

  test('a summary drops the oldest detail first, and notes bring it back', () => {
    const lost = runAgent({ ...base, history: 'summarise' });
    expect(lost.firstSummary?.dropped).toContain(RULE);
    expect(lost.changes).toContain(FROZEN);
    expect(runAgent({ ...base, history: 'summarise', notes: 'progress-rules' }).changes).not.toContain(FROZEN);
  });

  test('a restart repeats everything, a checkpoint repeats one change, a key makes both harmless', () => {
    const team = { services: services(24, 24), history: 'clear', trigger: 30_000, notes: 'progress-rules', workers: 3, brief: 'full', crashAfter: 5, summaryFacts: 3 } as const;
    expect(runTeam({ ...team, recovery: 'restart' }).duplicates).toBe(5);
    expect(runTeam({ ...team, recovery: 'checkpoint' }).duplicates).toBe(1);
    expect(runTeam({ ...team, recovery: 'restart-keys' }).duplicates).toBe(0);
  });

  test('visualization: the overflow, the lost rule, and the vague brief', () => {
    expect(growingBill().facts).toMatchObject({ clearReported: 23 });
    expect(lostInSummary().outcome).toMatchObject({ ok: false, code: 'rule-lost' });
    expect(lostInSummary().facts?.ruleKept).toBe(false);
    const team = leadAndWorkers().facts;
    expect(team).toMatchObject({ vagueBroke: true, goodBroke: false, duplicates: 0 });
    expect(Number(team?.teamCost)).toBeGreaterThan(Number(team?.aloneCost));
  });

  test('lab: the default overflows, a balanced plan passes, and the extremes do not', () => {
    expect(run({}).trace.outcome.code).toBe('overflow');
    expect(run(GOOD).failed).toEqual([]);
    expect(run({ ...GOOD, history: 'clear' }).failed).toEqual([]);
    expect(run({ ...GOOD, workers: 8 }).failed).toEqual(['cost']);
    expect(run({ ...GOOD, workers: 1 }).failed).toEqual(['time']);
    expect(run({ ...GOOD, notes: 'progress' }).failed).toEqual(['rule']);
    expect(run({ ...GOOD, brief: 'one-line' }).failed).toEqual(['rule', 'report']);
    expect(run({ ...GOOD, recovery: 'checkpoint' }).failed).toEqual(['once']);
    expect(run({ ...GOOD, recovery: 'restart-keys' }).failed).toContain('time');
    expect(run({ ...GOOD, trigger: 60 }).failed).toEqual(['cost']);
  });

  test('challenge: only a rule outside the summarised history survives every length', () => {
    const challenge = frozenServiceChallenge;
    const solved = Object.fromEntries(challenge.fixes.map((fix) => [fix.id, challenge.attempt(fix.id).solved]));
    expect(solved).toEqual({ later: false, 'longer-summary': false, 'repeat-back': false, 'pin-rules': true, 'system-line': false });
    expect(challenge.symptom().facts?.jobs).toBe('job-318,job-324');
    expect(challenge.attempt('longer-summary').trace.facts?.jobs).toBe('job-324');
    const output = (id: string) => String(challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());
    expect(output('grep')).toMatch(/turn 16 +1 match[\s\S]*turn 17 +0 matches/);
    expect(output('summary')).not.toContain(FROZEN);
  });
});
