import { describe, expect, test } from 'vitest';
import type { UnitContent } from '@techverse/domain-contracts';
import type { LabConfig } from '@techverse/lab-engine';
import { applyTo, clean, type LogRecord } from './compaction';
import { evolveLab } from './evolve-lab';
import { content } from './index';
import { careless, incompatibility, resolve, V1, V2, version3 } from './schemas';

function unit(name: string): UnitContent {
  const found = content.units[`backend.kafka-junction.${name}`];
  if (!found) throw new Error(`missing unit ${name}`);
  return found;
}

describe('compaction model', () => {
  const log: LogRecord[] = [
    { offset: 0, key: 'a', value: '1', at: 0 },
    { offset: 1, key: 'b', value: '1', at: 1 },
    { offset: 2, key: 'a', value: null, at: 2 },
    { offset: 3, key: 'b', value: '2', at: 20 },
  ];
  const offsets = (records: LogRecord[]) => records.map((record) => record.offset);

  test('the active segment is neither cleaned nor consulted', () => {
    expect(offsets(clean(log, 3, 30, { deleteRetention: 24 }))).toEqual([1, 2, 3]);
    expect(offsets(clean(log, 4, 30, { deleteRetention: 24 }))).toEqual([2, 3]);
  });

  test('a tombstone goes only after delete.retention.ms from its first pass', () => {
    const first = clean(log, 4, 30, { deleteRetention: 24 });
    expect(offsets(clean(first, 4, 53, { deleteRetention: 24 }))).toEqual([2, 3]);
    expect(offsets(clean(first, 4, 54, { deleteRetention: 24 }))).toEqual([3]);
  });

  test('min.compaction.lag.ms protects young records', () => {
    expect(offsets(clean(log, 4, 30, { deleteRetention: 24, minLag: 29 }))).toEqual([0, 1, 2, 3]);
  });

  test('replaying the compacted log gives the same state', () => {
    expect([...applyTo(new Map(), clean(log, 4, 30, { deleteRetention: 24 }))]).toEqual([...applyTo(new Map(), log)]);
  });

  test('three scenarios, three endings', () => {
    const viz = unit('compaction-pass');
    if (viz.kind !== 'visualization') throw new Error('not a visualization');
    expect(Object.fromEntries(viz.scenarios.map((scenario) => [scenario.id, scenario.build().outcome.code]))).toEqual({ latest: 'state-complete', tombstone: 'deleted', late: 'ghost' });
  });
});

describe('schema rules', () => {
  const good = version3({ cents: 'long', currency: 'default', channel: 'keep' });

  test('int is readable as long, not the other way round', () => {
    expect(resolve(V2, good)).toBeUndefined();
    expect(resolve(good, V2)).toMatchObject({ kind: 'type', field: 'cents' });
  });

  test('only a transitive level sees the oldest version', () => {
    const dropped = careless(V2);
    expect(incompatibility('BACKWARD', dropped, [V1, V2])).toBeUndefined();
    expect(incompatibility('BACKWARD_TRANSITIVE', dropped, [V1, V2])).toMatchObject({ kind: 'missing-default', writer: 1 });
  });

  test('a required new field is forward but not backward compatible', () => {
    const required = version3({ cents: 'int', currency: 'required', channel: 'keep' });
    expect(incompatibility('FORWARD', required, [V1, V2])).toBeUndefined();
    expect(incompatibility('BACKWARD', required, [V1, V2])).toMatchObject({ field: 'currency' });
  });
});

describe('schema lab', () => {
  const run = (config: LabConfig) => {
    const merged = { ...Object.fromEntries(evolveLab.params.map((param) => [param.id, param.default])), ...config } as LabConfig;
    const trace = evolveLab.simulate(merged);
    return { trace, checks: Object.fromEntries(evolveLab.evaluate(trace, merged).map((check) => [check.id, check.passed])) };
  };
  const good = { currency: 'default', cents: 'long', channel: 'keep', level: 'BACKWARD_TRANSITIVE', order: 'consumers' };

  test('the default is refused by the registry', () => {
    const { trace, checks } = run({});
    expect(trace.outcome.code).toBe('refused');
    expect(Object.values(checks).some((passed) => passed)).toBe(false);
  });

  test('exactly one of the 216 combinations passes', () => {
    const passing: LabConfig[] = [];
    for (const currency of ['required', 'default']) for (const cents of ['int', 'long', 'string']) for (const channel of ['keep', 'drop']) for (const level of ['NONE', 'BACKWARD', 'BACKWARD_TRANSITIVE', 'FORWARD', 'FULL', 'FULL_TRANSITIVE']) for (const order of ['producers', 'together', 'consumers']) {
      const config = { currency, cents, channel, level, order };
      if (Object.values(run(config).checks).every(Boolean)) passing.push(config);
    }
    expect(passing).toEqual([good]);
  });

  test('every tempting shortcut fails for its own reason', () => {
    expect(run({ ...good, level: 'FULL_TRANSITIVE' }).trace.outcome.code).toBe('refused');
    expect(run({ ...good, level: 'BACKWARD' }).checks).toEqual({ accepted: true, live: true, replay: true, large: true, guarded: false });
    expect(run({ ...good, order: 'producers' }).checks.live).toBe(false);
    expect(run({ ...good, cents: 'int' }).checks.large).toBe(false);
    expect(run({ ...good, level: 'BACKWARD', channel: 'drop' }).checks).toMatchObject({ live: true, replay: false });
    expect(run({ ...good, level: 'NONE', cents: 'string' }).checks).toMatchObject({ accepted: true, live: false, replay: false });
  });
});

describe('lost consents challenge', () => {
  const found = unit('lost-consents');
  if (found.kind !== 'challenge') throw new Error('not a challenge');
  const { challenge } = found;
  const output = (id: string) => String(challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());

  test('half of the email consents are missing, without an error', () => {
    expect(challenge.symptom().facts).toMatchObject({ mails: 3, expected: 6 });
    expect(output('restore')).toContain('email=3');
    expect(output('restore')).toContain('0 deserialization errors');
    expect(output('table')).toMatch(/email\s+\|\s+6/);
    expect(output('records')).not.toContain('email');
  });

  test('only the key that names customer and channel solves it', () => {
    const attempts = Object.fromEntries(challenge.fixes.map((fix) => [fix.id, challenge.attempt(fix.id)]));
    expect(Object.fromEntries(Object.entries(attempts).map(([id, attempt]) => [id, attempt.solved]))).toEqual({ retention: false, 'min-lag': false, 'policy-delete': false, partitions: false, 'composite-key': true });
    expect(attempts['policy-delete']?.trace.facts?.mails).toBe(0);
    expect(attempts['min-lag']?.trace.facts?.mails).toBe(4);
    expect(Number(attempts['composite-key']?.trace.facts?.records)).toBeLessThan(14);
  });
});
