import { describe, expect, test } from 'vitest';
import type { UnitContent } from '@techverse/domain-contracts';
import type { LabDefinition } from '@techverse/lab-engine';
import { outcome } from './backfill-challenge';
import { content } from './index';

const ID = 'data.airflow-windmill';

function unit(name: string): UnitContent {
  const found = content.units[`${ID}.${name}`];
  if (!found) throw new Error(`missing unit ${name}`);
  return found;
}

function lab(): LabDefinition {
  const found = unit('clear-the-backlog');
  if (found.kind !== 'lab') throw new Error('not a lab');
  return found.lab;
}

function run(config: Record<string, string | boolean>) {
  const definition = lab();
  const defaults = Object.fromEntries(definition.params.map((param) => [param.id, param.default]));
  const merged = { ...defaults, ...config } as Parameters<LabDefinition['simulate']>[0];
  const trace = definition.simulate(merged);
  return { trace, facts: trace.facts ?? {}, checks: Object.fromEntries(definition.evaluate(trace, merged).map((check) => [check.id, check.passed])) };
}

describe('airflow windmill: clearing the backlog', () => {
  test('the defaults (catchup, 16 runs, poke, 7-day timeout) load every day but miss the SLA', () => {
    const { trace, facts, checks } = run({});
    expect(trace.outcome.ok).toBe(false);
    expect(facts).toMatchObject({ created: 5, loaded: 5, missing: 0, slaMet: false, timedOut: 0, pokeSlotMinutes: 120, latestLoadedAt: '04:40' });
    expect(checks).toEqual({ 'all-days': true, sla: false, 'no-timeout': true });
  });

  test('only catchup with 16 active runs and a rescheduling sensor with a sane timeout passes', () => {
    const passing: string[] = [];
    for (const catchup of [true, false]) {
      for (const maxActiveRuns of ['1', '4', '16']) {
        for (const mode of ['poke', 'reschedule']) {
          for (const timeout of ['3600', '21600', '604800']) {
            const { trace, checks } = run({ catchup, maxActiveRuns, mode, timeout });
            const all = Object.values(checks).every(Boolean);
            expect(all, `${catchup}/${maxActiveRuns}/${mode}/${timeout}`).toBe(trace.outcome.ok);
            if (all) passing.push(`${catchup}/${maxActiveRuns}/${mode}/${timeout}`);
          }
        }
      }
    }
    expect(passing).toEqual(['true/16/reschedule/21600', 'true/16/reschedule/604800']);
    expect(run({ mode: 'reschedule', timeout: '21600' }).facts).toMatchObject({ loaded: 5, latestLoadedAt: '03:50', pokeSlotMinutes: 0 });
  });

  test('each wrong choice fails for its own reason', () => {
    // catchup=False skips the four missed intervals instead of queueing them.
    expect(run({ catchup: false, mode: 'reschedule' }).facts).toMatchObject({ created: 1, loaded: 1, missing: 4, slaMet: true });
    // Runs start oldest first: with one active run the newest day waits behind the whole backlog.
    expect(run({ maxActiveRuns: '1', mode: 'reschedule' }).facts).toMatchObject({ loaded: 5, slaMet: false, latestLoadedAt: '06:50' });
    expect(run({ maxActiveRuns: '4', mode: 'reschedule' }).facts).toMatchObject({ loaded: 5, slaMet: false, latestLoadedAt: '04:10' });
    // The timeout counts from the first poke, across reschedules: 01:00 to 02:30 is more than an hour.
    expect(run({ mode: 'reschedule', timeout: '3600' }).facts).toMatchObject({ loaded: 4, missing: 1, timedOut: 1 });
  });

  test('the trace shows the pool running dry in poke mode', () => {
    const steps = run({}).trace.steps.map((step) => step.detail.en);
    expect(steps.some((detail) => detail.startsWith('Not scheduling since there are 0 open slots in pool default_pool'))).toBe(true);
    const rescheduled = run({ mode: 'reschedule', timeout: '21600' }).trace.steps.map((step) => step.title.en);
    expect(rescheduled).toContain('2026-03-15: not there yet, rescheduled');
  });
});

describe('airflow windmill: the backfill that fixed nothing', () => {
  const found = unit('backfill-wrong-day');
  if (found.kind !== 'challenge') throw new Error('not a challenge');
  const challenge = found.challenge;

  test('the symptom: three green runs all reloaded 15 March', () => {
    const symptom = challenge.symptom();
    expect(symptom.outcome.ok).toBe(false);
    expect(symptom.facts).toMatchObject({ wrongDays: 3, targets: '2026-03-15,2026-03-15,2026-03-15' });
    expect(outcome()).toEqual({ targets: ['2026-03-15', '2026-03-15', '2026-03-15'], wrong: ['2026-03-10', '2026-03-11', '2026-03-12'] });
  });

  test('only taking the day from the run’s logical date repairs the data', () => {
    const solved = Object.fromEntries(challenge.fixes.map((fix) => [fix.id, challenge.attempt(fix.id).solved]));
    expect(solved).toEqual({ clear: false, catchup: false, 'run-start': false, 'ds-minus-one': false, ds: true });
    expect(outcome('ds-minus-one')).toEqual({ targets: ['2026-03-09', '2026-03-10', '2026-03-11'], wrong: ['2026-03-12'] });
    expect(outcome('run-start').targets).toEqual(['2026-03-15', '2026-03-15', '2026-03-15']);
    expect(outcome('ds')).toEqual({ targets: ['2026-03-10', '2026-03-11', '2026-03-12'], wrong: [] });
  });

  test('diagnostics are computed from the broken DAG', () => {
    const output = (id: string) => String(challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());
    expect(output('list-runs')).toMatch(/scheduled__2026-03-10T00:00:00\+00:00 \| success \| 2026-03-10T00:00:00\+00:00 \| 2026-03-16T09:00:02\+00:00/);
    expect(output('list-runs')).toMatch(/scheduled__2026-03-13T00:00:00\+00:00 \| success \| 2026-03-13T00:00:00\+00:00 \| 2026-03-14T00:05:02\+00:00/);
    expect(output('task-log')).toContain('Reading s3://exports/orders/dt=2026-03-15/');
    expect(output('task-log')).toContain('Done. Returned value was: 2026-03-15');
    expect(output('task-log')).toContain('Starting attempt 2 of 4');
    const xcom = output('xcom');
    expect(xcom).toContain('(7 rows)');
    expect(xcom).toMatch(/scheduled__2026-03-11T00:00:00\+00:00 \| extract_orders \| return_value \| "2026-03-15"/);
    expect(xcom).toMatch(/scheduled__2026-03-13T00:00:00\+00:00 \| extract_orders \| return_value \| "2026-03-13"/);
    expect(output('render')).toContain("WHERE order_date = '2026-03-15'");
    expect(output('warehouse')).toMatch(/2026-03-11 \|\s+988 \|\s+227940000 \| 2026-03-12 00:09\+00 \|\s+1877/);
    expect(output('warehouse')).toMatch(/2026-03-15 \|\s+1874 \|\s+436010000 \| 2026-03-16 09:17\+00/);
    expect(output('dag-file')).toContain('datetime.now(timezone.utc) - timedelta(days=1)');
  });
});
