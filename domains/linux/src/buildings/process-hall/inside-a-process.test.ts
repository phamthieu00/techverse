import { describe, expect, test } from 'vitest';
import { defaultLabConfig, type LabConfig } from '@techverse/lab-engine';
import { fdLab } from './fd-lab';
import { sleepingExport } from './hang-challenge';
import { content } from './index';
import { pipeHolds, runBudget, runExport } from './inspect';
import { dStateScenario, leakScenario, straceMs, straceScenario } from './inspect-scenarios';

describe('descriptor and pipe models', () => {
  test('the leak is 2% of the traffic', () => {
    const base = { limit: 65_536, closeOnError: false, keepAliveS: 75, restartEveryH: 0 };
    expect(runBudget(base).leakPerHour).toBe(10_800);
    expect(runBudget({ ...base, closeOnError: true }).emfileAtH).toBeUndefined();
    expect(runBudget({ ...base, limit: 524_288 }).emfileAtH).toBeGreaterThan(24);
  });

  test('a small write needs room in the last page', () => {
    expect(pipeHolds(65_536, 4096)).toBe(16);
    expect(pipeHolds(65_536, 108)).toBe(592);
    expect(pipeHolds(65_536, 3000)).toBe(16);
  });

  test('few warnings never fill the pipe, many always do unless somebody reads', () => {
    const warns = (row: number) => row % 10 === 0;
    expect(runExport({ rows: 1000, warns, warningBytes: 108 }, 65_536, false).finished).toBe(true);
    expect(runExport({ rows: 10_000, warns, warningBytes: 108 }, 65_536, false).finished).toBe(false);
    expect(runExport({ rows: 10_000, warns, warningBytes: 108 }, 65_536, true).finished).toBe(true);
  });
});

describe('asking-the-kernel', () => {
  test('the leak fills the table to exactly its limit', () => {
    expect(leakScenario().facts).toMatchObject({ open: 1024, failures: 1019, refused: -1 });
    expect(leakScenario().outcome).toMatchObject({ ok: false, code: 'emfile' });
  });

  test('SIGKILL is bit 9 of the pending mask', () => {
    expect(dStateScenario().facts).toMatchObject({ pendingMask: '0000000000000100', exitStatus: 137 });
  });

  test('tracing turns a comfortable worker into an overloaded one', () => {
    expect(straceMs(0)).toBeCloseTo(2.3);
    expect(straceMs(900)).toBeCloseTo(29.3);
    expect(straceScenario().facts).toEqual({ before: 434, after: 34 });
    expect(straceScenario().outcome.ok).toBe(false);
  });
});

describe('descriptor-budget lab', () => {
  const run = (config: Partial<LabConfig>) => {
    const merged = { ...defaultLabConfig(fdLab), ...config } as LabConfig;
    const trace = fdLab.simulate(merged);
    return { trace, checks: Object.fromEntries(fdLab.evaluate(trace, merged).map((check) => [check.id, check.passed])) };
  };

  test('every passing configuration has the code fix, no restart and a limit that fits', () => {
    const passing = new Set<string>();
    for (const limit of ['1024', '8192', '65536', '524288', 'infinity']) for (const keepAlive of [0, 5, 10, 75, 300]) for (const closeOnError of [false, true]) for (const restart of ['0', '4', '12', '24']) {
      const { trace, checks } = run({ limit, keepAlive, closeOnError, restart });
      expect(Object.values(checks).every(Boolean)).toBe(trace.outcome.ok);
      if (trace.outcome.ok) passing.add(`${limit} ${keepAlive} ${String(closeOnError)} ${restart}`);
    }
    expect([...passing]).toEqual(['8192 10 true 0', '8192 75 true 0', '65536 10 true 0', '65536 75 true 0', '65536 300 true 0', '524288 10 true 0', '524288 75 true 0', '524288 300 true 0']);
  });

  test('the default and the tempting settings fail for their own reasons', () => {
    expect(run({}).trace.outcome).toMatchObject({ ok: false, code: 'emfile' });
    expect(run({ limit: '524288' }).checks['no-emfile']).toBe(false);
    expect(run({ limit: 'infinity' }).checks).toMatchObject({ 'no-emfile': true, helper: false });
    expect(run({ limit: '65536', restart: '4' }).checks).toEqual({ 'no-emfile': true, headroom: true, reuse: true, helper: true, 'no-restart': false });
    expect(run({ limit: '1024', keepAlive: 0, closeOnError: true }).checks.reuse).toBe(false);
  });
});

describe('sleeping-export challenge', () => {
  const output = (id: string) => String(sleepingExport.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());

  test('diagnostics follow from the model', () => {
    const all = sleepingExport.diagnostics.map((diagnostic) => output(diagnostic.id)).join('\n');
    expect(all).toContain('pipe_write');
    expect(all).toContain('pipe_read');
    expect(sleepingExport.symptom().outcome).toMatchObject({ ok: false, code: 'deadlock' });
  });

  test('only reading both pipes solves it', () => {
    expect(Object.fromEntries(sleepingExport.fixes.map((fix) => [fix.id, sleepingExport.attempt(fix.id).solved]))).toEqual({ renice: false, nofile: false, 'pipe-size': false, timeout: false, drain: true });
  });

  test('the units are wired', () => {
    for (const slug of ['inside-a-process', 'asking-the-kernel', 'descriptor-budget', 'the-sleeping-export']) expect(content.units[`linux.process-hall.${slug}`]).toBeDefined();
  });
});
