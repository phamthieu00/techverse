import { describe, expect, test } from 'vitest';
import type { UnitContent } from '@techverse/domain-contracts';
import type { LabConfig } from '@techverse/lab-engine';
import { hashed, keySlot, shardOf, shards, SLOTS } from './cluster';
import { content } from './index';
import { judge, type Setup } from './sentinel';
import { sentinelLab } from './sentinel-lab';

function unit(name: string): UnitContent {
  const found = content.units[`backend.redis-depot.${name}`];
  if (!found) throw new Error(`missing unit ${name}`);
  return found;
}

describe('cluster slots', () => {
  test('CRC16 slots match Redis', () => {
    // The check value of CRC16/XMODEM, and CLUSTER KEYSLOT foo on a real server.
    expect(keySlot('123456789')).toBe(0x31c3 % SLOTS);
    expect(keySlot('foo')).toBe(12_182);
    expect(keySlot('cart:48213')).toBe(3_534);
    expect(keySlot('cart:{48213}')).toBe(keySlot('hold:{48213}'));
  });

  test('hash tags follow the rules of the specification', () => {
    expect(hashed('{user1000}.following')).toBe('user1000');
    expect(hashed('foo{}{bar}')).toBe('foo{}{bar}');
    expect(hashed('foo{{bar}}zap')).toBe('{bar');
    expect(hashed('foo{bar}{zap}')).toBe('bar');
  });

  test('the shards cover all slots without overlap', () => {
    for (const count of [3, 6]) {
      const cluster = shards(count);
      expect(cluster[0]?.from).toBe(0);
      expect(cluster.at(-1)?.to).toBe(SLOTS - 1);
      expect(cluster.reduce((sum, shard) => sum + shard.to - shard.from + 1, 0)).toBe(SLOTS);
      expect(shardOf(cluster, 0).name).toBe('redis-1');
    }
  });
});

describe('sentinel model', () => {
  const base: Setup = { sentinels: 3, quorum: 2, downAfterMs: 5_000, minReplicas: 1, maxLag: 5, discovers: true };

  test('a failover needs the quorum and a majority outside the lost zone', () => {
    expect(judge(base).failover).toBe(true);
    expect(judge({ ...base, sentinels: 2, quorum: 1 }).failover).toBe(false);
    expect(judge({ ...base, quorum: 3 }).failover).toBe(false);
    expect(judge({ ...base, sentinels: 5, quorum: 3 }).failover).toBe(true);
    expect(judge({ ...base, sentinels: 5, quorum: 4 }).failover).toBe(false);
  });

  test('the fence limits what the isolated primary can lose', () => {
    expect(judge({ ...base, minReplicas: 0 }).lostWrites).toBe(3_000);
    expect(judge(base).lostWrites).toBe(300);
  });

  test('three scenarios, three endings', () => {
    const viz = unit('failover-lost-writes');
    if (viz.kind !== 'visualization') throw new Error('not a visualization');
    expect(Object.fromEntries(viz.scenarios.map((scenario) => [scenario.id, scenario.build().outcome.code]))).toEqual({ crash: 'lost-write', 'split-brain': 'split-brain', fenced: 'fenced' });
  });
});

describe('sentinel lab', () => {
  const run = (config: LabConfig) => {
    const merged = { ...Object.fromEntries(sentinelLab.params.map((param) => [param.id, param.default])), ...config } as LabConfig;
    const trace = sentinelLab.simulate(merged);
    return { trace, checks: Object.fromEntries(sentinelLab.evaluate(trace, merged).map((check) => [check.id, check.passed])) };
  };
  const good = { sentinels: '3', quorum: 2, downAfter: 5_000, minReplicas: 1, maxLag: 5, client: 'sentinel' };

  test('the default never fails over', () => {
    const { trace, checks } = run({});
    expect(trace.outcome.code).toBe('no-failover');
    expect(checks).toEqual({ failover: false, recovery: false, lost: false, calm: true, writable: true });
  });

  test('three Sentinels, quorum 2, five seconds and one good replica pass', () => {
    expect(Object.values(run(good).checks).every(Boolean)).toBe(true);
    expect(run(good).trace.outcome.ok).toBe(true);
    expect(run({ ...good, sentinels: '5', quorum: 3, downAfter: 10_000 }).trace.outcome.ok).toBe(true);
  });

  test('every extreme fails for its own reason', () => {
    expect(run({ ...good, downAfter: 1_000 }).checks.calm).toBe(false);
    expect(run({ ...good, downAfter: 30_000 }).checks.recovery).toBe(false);
    expect(run({ ...good, quorum: 1 }).checks.calm).toBe(false);
    expect(run({ ...good, quorum: 3 }).checks.failover).toBe(false);
    expect(run({ ...good, minReplicas: 0 }).checks.lost).toBe(false);
    expect(run({ ...good, minReplicas: 2 }).checks.writable).toBe(false);
    expect(run({ ...good, maxLag: 1 }).checks.writable).toBe(false);
    expect(run({ ...good, maxLag: 30 }).checks.lost).toBe(false);
    expect(run({ ...good, client: 'fixed' }).trace.outcome.code).toBe('stranded');
  });
});

describe('cross-slot challenge', () => {
  const found = unit('cross-slot');
  if (found.kind !== 'challenge') throw new Error('not a challenge');
  const { challenge } = found;
  const output = (id: string) => String(challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());

  test('every checkout is refused although the cluster is healthy', () => {
    expect(challenge.symptom().facts).toMatchObject({ ok: 0, failed: 5 });
    expect(output('log').match(/CROSSSLOT/g)).toHaveLength(5);
    expect(output('keyslot')).toContain('(integer) 3534');
    expect(output('check')).toContain('All 16384 slots covered');
  });

  test('only a tag per cart is atomic and spread', () => {
    const solved = Object.fromEntries(challenge.fixes.map((fix) => [fix.id, challenge.attempt(fix.id).solved]));
    expect(solved).toEqual({ 'more-shards': false, 'full-coverage': false, 'one-tag': false, pipeline: false, 'cart-tag': true });
    expect(challenge.attempt('one-tag').trace.facts).toMatchObject({ largest: 15 });
    expect(challenge.attempt('pipeline').trace.facts).toMatchObject({ ok: 4, halfDone: 1 });
  });
});
