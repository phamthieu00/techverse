import { describe, expect, test } from 'vitest';
import { defaultLabConfig, type LabConfig, type LabDefinition } from '@techverse/lab-engine';
import type { UnitContent } from '@techverse/domain-contracts';
import { content } from './index';
import { journalFor, outcomeFor } from './restart-lab';
import { simulateDays } from './backup-challenge';

const ID = 'linux.systemd-clockworks';

function unit(name: string): UnitContent {
  const found = content.units[`${ID}.${name}`];
  if (!found) throw new Error(`missing unit ${name}`);
  return found;
}

function lab(): LabDefinition {
  const found = unit('restart-policy');
  if (found.kind !== 'lab') throw new Error('not a lab');
  return found.lab;
}

function run(config: Partial<LabConfig>) {
  const definition = lab();
  const merged = { ...defaultLabConfig(definition), ...config } as LabConfig;
  const trace = definition.simulate(merged);
  return { trace, checks: Object.fromEntries(definition.evaluate(trace, merged).map((check) => [check.id, check.passed])) };
}

describe('systemd clockworks: restart-policy lab', () => {
  const good = { restart: 'on-failure', restartSec: 5, startLimitIntervalSec: 10, startLimitBurst: 5 };

  test('the defaults fail: 100 ms restarts hit the start limit on the sixth restart', () => {
    const { trace, checks } = run({});
    expect(trace.outcome.ok).toBe(false);
    expect(trace.facts).toMatchObject({ result: 'start-limit-hit', failedStarts: 5, startLimitHit: true, recoveredMs: -1 });
    expect(checks).toEqual({ running: false, fast: false, 'no-start-limit': false, gentle: true });
    const journal = journalFor(defaultLabConfig(lab()));
    expect(journal.at(-3)).toBe('Dec 23 03:00:02 web01 systemd[1]: orders.service: Start request repeated too quickly.');
    expect(journal).toContain('Dec 23 03:00:02 web01 systemd[1]: orders.service: Scheduled restart job, restart counter is at 6.');
  });

  test('restarts spaced 5 s apart ride out the outage', () => {
    const { trace, checks } = run(good);
    expect(trace.outcome.ok).toBe(true);
    expect(trace.facts).toMatchObject({ result: 'running', startLimitHit: false, failedStarts: 4, recoveredMs: 26_500 });
    expect(Object.values(checks).every(Boolean)).toBe(true);
    // Other passing configurations.
    expect(run({ ...good, restartSec: 2 }).trace.outcome.ok).toBe(true);
    expect(run({ ...good, restart: 'always', restartSec: 3 }).trace.outcome.ok).toBe(true);
  });

  test('wrong settings fail for the right reason', () => {
    for (const restart of ['no', 'on-success', 'on-abnormal']) {
      expect(run({ ...good, restart }).trace.facts).toMatchObject({ result: 'exit-code', failedStarts: 0, startLimitHit: false });
    }
    // 1.3 s per cycle: the sixth start falls inside the first 10 s window.
    expect(run({ ...good, restartSec: 1 }).checks).toMatchObject({ 'no-start-limit': false, running: false });
    // No limit at all: it recovers, but only after ~60 failed starts.
    expect(run({ ...good, restartSec: 0.1, startLimitIntervalSec: 0 }).checks).toEqual({ running: true, fast: true, 'no-start-limit': true, gentle: false });
    // Too patient: back, but 11.9 s after the database.
    expect(run({ ...good, restartSec: 12 }).trace.facts).toMatchObject({ result: 'running', recoveryDelayMs: 11_900 });
    expect(run({ ...good, restartSec: 12 }).checks).toMatchObject({ running: true, fast: false });
  });

  test('the limit is a fixed window that opens at the first counted start', () => {
    const outcome = outcomeFor({ restart: 'on-failure', restartSec: 2, startLimitIntervalSec: 10, startLimitBurst: 5 });
    expect(outcome.result).toBe('running');
    expect(outcome.attempts.map((attempt) => attempt.at)).toEqual([2000, 4300, 6600, 8900, 11_200, 13_500, 15_800, 18_100, 20_400, 22_700, 25_000]);
  });
});

describe('systemd clockworks: missed-backups challenge', () => {
  const found = unit('missed-backups');
  if (found.kind !== 'challenge') throw new Error('not a challenge');
  const challenge = found.challenge;
  const output = (id: string) => String(challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());

  test('the symptom: seven boots, no backups', () => {
    const trace = challenge.symptom();
    expect(trace.outcome.ok).toBe(false);
    expect(trace.facts).toMatchObject({ covered: 0, missed: 7 });
  });

  test('only a loaded Persistent=true solves it', () => {
    const solved = Object.fromEntries(challenge.fixes.map((fix) => [fix.id, challenge.attempt(fix.id).solved]));
    expect(solved).toEqual({ 'restart-no-reload': false, 'wake-system': false, cron: false, 'run-now': false, persistent: true });
    expect(challenge.attempt('persistent').trace.facts).toMatchObject({ covered: 7, missed: 0 });
    for (const id of ['restart-no-reload', 'wake-system', 'cron', 'run-now']) {
      expect(challenge.attempt(id).trace.facts).toMatchObject({ covered: 0 });
    }
  });

  test('a persistent timer catches up at boot only if the stamp predates 03:00', () => {
    const setup = { scheduler: 'timer' as const, persistent: true, persistentOnDisk: true, wakeSystem: false };
    const results = simulateDays(setup, [24, 25], 22 * 86400 + 36005);
    expect(results.map((result) => result.run?.reason)).toEqual(['catch-up', 'catch-up']);
  });

  test('diagnostics are computed from the model', () => {
    expect(output('status')).toContain('Active: active (waiting) since Wed 2026-12-23 07:00:21 UTC; 2h 59min ago');
    expect(output('status')).toContain('Trigger: Thu 2026-12-24 03:00:00 UTC; 17h left');
    expect(output('list-timers')).toMatch(/^Thu 2026-12-24 03:00:00 UTC 17h left -\s+-\s+backup\.timer backup\.service$/m);
    expect(output('cat')).not.toContain('Persistent');
    expect(output('journal')).toContain('Dec 09 03:14:07 devdb01 systemd[1]: Finished backup.service - Nightly database backup.');
    expect(output('journal').trim().endsWith('-- No entries --')).toBe(true);
    expect(output('boots')).toMatch(/^\s+0 [0-9a-f]{32} Wed 2026-12-23 07:00:01 UTC Wed 2026-12-23 10:00:00 UTC$/m);
    expect(output('ls')).toContain('Dec  9 03:14 devdb-2026-12-09.sql.zst');
  });
});
