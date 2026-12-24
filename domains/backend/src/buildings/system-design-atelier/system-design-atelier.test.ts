import { describe, expect, test } from 'vitest';
import type { UnitContent } from '@techverse/domain-contracts';
import { defaultLabConfig, type LabConfig, type LabDefinition } from '@techverse/lab-engine';
import { content } from './index';
import { NODE_BUDGET, NODE_BYTES, NODE_WRITES, designVerdict, estimate, runDesign, type StoreDesign } from './size-the-store';
import { hashKey, replayQuorum, type PartitionKey } from './store';
import { RaftGroup, lsn } from './three-copies';
import { CUT, GAP_LIMIT, HEAL, runFailover, walFile, type FailoverFix } from './two-primaries';

const ID = 'backend.system-design-atelier';

function unit(name: string): UnitContent {
  const found = content.units[`${ID}.${name}`];
  if (!found) throw new Error(`missing unit ${name}`);
  return found;
}

function run(definition: LabDefinition, config: LabConfig) {
  const merged = { ...defaultLabConfig(definition), ...config };
  const trace = definition.simulate(merged);
  return { trace, checks: Object.fromEntries(definition.evaluate(trace, merged).map((check) => [check.id, check.passed])) };
}

describe('system design atelier: replicated store', () => {
  test('reads are never stale exactly when R + W > N, and the replay does not know the rule', () => {
    for (let n = 1; n <= 5; n += 1) {
      for (let w = 1; w <= n; w += 1) {
        for (let r = 1; r <= n; r += 1) {
          const { stale } = replayQuorum({ n, r, w }, 5);
          expect(stale === 0, `N=${n} W=${w} R=${r} gave ${stale} stale reads`).toBe(r + w > n);
        }
      }
    }
  });

  test('a lost zone refuses operations exactly when a quorum needs more copies than survive', () => {
    // Two copies of some shards sit in the lost zone once N is 4 or 5.
    const worstAlive: Record<number, number> = { 1: 0, 2: 1, 3: 2, 4: 2, 5: 3 };
    for (const n of [1, 2, 3, 4, 5]) {
      for (let q = 1; q <= n; q += 1) {
        const { refusedWrites, refusedReads } = replayQuorum({ n, r: q, w: q }, 5);
        expect(refusedWrites > 0).toBe(q > (worstAlive[n] as number));
        expect(refusedReads).toBe(refusedWrites);
      }
    }
  });

  test('waiting for more copies makes writes slower', () => {
    const mean = (w: number) => replayQuorum({ n: 3, r: 1, w }, 5).meanAckMs;
    expect(mean(1)).toBeLessThan(mean(2));
    expect(mean(2)).toBeLessThan(mean(3));
  });

  test('hash(key) % shards moves about five sixths of the keys from 5 to 6 shards, as the lesson says', () => {
    const keys = Array.from({ length: 20_000 }, (_, i) => hashKey(`ord-${i}`));
    const moved = keys.filter((key) => key % 5 !== key % 6).length / keys.length;
    expect(moved).toBeCloseTo(5 / 6, 1);
  });
});

describe('system design atelier: three copies', () => {
  const viz = (() => {
    const found = unit('three-copies');
    if (found.kind !== 'visualization') throw new Error('not a visualization');
    return found;
  })();
  const traces = Object.fromEntries(viz.scenarios.map((scenario) => [scenario.id, scenario.build()]));

  test('WAL positions print the way PostgreSQL does', () => {
    expect(lsn(0x3a2f1c8)).toBe('0/3A2F1C8');
    expect(lsn(0xa2 * 2 ** 32 + 0xc1000000)).toBe('A2/C1000000');
  });

  test('asynchronous followers: a stale read, then a fresh one, then time runs backwards', () => {
    expect(traces['async-lag']?.outcome).toMatchObject({ ok: false, code: 'stale-read' });
    expect(traces['async-lag']?.facts).toMatchObject({ stale: 2, backwards: 1, skipped: 0 });
  });

  test('remembering the WAL position skips the lagging standby and never shows the old value', () => {
    expect(traces['read-your-writes']?.outcome).toMatchObject({ ok: true, code: 'read-your-writes' });
    expect(traces['read-your-writes']?.facts).toMatchObject({ stale: 0, skipped: 2 });
  });

  test('the minority refuses, the majority goes on, and no acknowledged write is lost', () => {
    expect(traces.partition?.outcome).toMatchObject({ ok: true, code: 'consistent' });
    expect(traces.partition?.facts).toMatchObject({ acknowledged: 2, lost: 0, refused: 1, dropped: 1, term: 4, leaders: 1 });
  });

  test('a member with an older log cannot win an election', () => {
    const group = new RaftGroup([{ index: 1, term: 1, value: 'x' }], 'n1');
    group.isolate('n3');
    expect(group.propose('n1', 'y').committed).toBe(true);
    group.heal();
    group.isolate('n1');
    expect(group.campaign('n3')).toMatchObject({ won: false, votes: ['n3'] });
    expect(group.campaign('n2').won).toBe(true);
  });
});

describe('system design atelier: size the store', () => {
  const lab = (() => {
    const found = unit('size-the-store');
    if (found.kind !== 'lab') throw new Error('not a lab');
    return found.lab;
  })();

  test('the estimate matches the lesson', () => {
    expect(Math.round(estimate.averageWrites)).toBe(833);
    expect(Math.round(estimate.peakWrites)).toBe(4_167);
    expect(Math.round(estimate.peakReads)).toBe(13_889);
    expect(estimate.bytes / 1e12).toBeCloseTo(6.48, 5);
    expect(Math.ceil(estimate.peakWrites / NODE_WRITES)).toBe(5);
    expect(Math.ceil(estimate.bytes / NODE_BYTES)).toBe(5);
  });

  test('the defaults fail on staleness and on the hot merchant', () => {
    const { checks, trace } = run(lab, {});
    expect(checks).toEqual({ fresh: false, survives: true, fits: false, budget: true });
    expect(trace.outcome).toMatchObject({ ok: false, code: 'hot-shard' });
  });

  test('no number of shards rescues a hot key or a growing key', () => {
    for (const key of ['merchant', 'day']) {
      for (let shards = 1; shards <= 12; shards += 1) expect(run(lab, { key, shards, w: 2, r: 2 }).checks.fits, `${key} with ${shards} shards`).toBe(false);
    }
  });

  test('four shards are one too few, seven are over the budget', () => {
    expect(run(lab, { key: 'order', shards: 4, w: 2, r: 2 }).checks).toEqual({ fresh: true, survives: true, fits: false, budget: true });
    expect(run(lab, { key: 'order', shards: 7, w: 2, r: 2 }).checks).toEqual({ fresh: true, survives: true, fits: true, budget: false });
  });

  test('each wrong quorum fails for its own reason', () => {
    const good = { key: 'order', shards: 5 };
    expect(run(lab, { ...good, w: 1, r: 1 }).checks).toEqual({ fresh: false, survives: true, fits: true, budget: true });
    expect(run(lab, { ...good, w: 1, r: 2 }).checks).toEqual({ fresh: false, survives: true, fits: true, budget: true });
    expect(run(lab, { ...good, w: 3, r: 1 }).checks).toEqual({ fresh: true, survives: false, fits: true, budget: true });
    expect(run(lab, { ...good, w: 1, r: 3 }).checks).toEqual({ fresh: true, survives: false, fits: true, budget: true });
    expect(run(lab, { ...good, n: 5, w: 3, r: 3 }).checks).toEqual({ fresh: true, survives: true, fits: true, budget: false });
  });

  test('a quorum larger than N refuses everything and does not count as fresh', () => {
    expect(run(lab, { key: 'order', shards: 5, n: 2, w: 3, r: 1 }).checks).toMatchObject({ fresh: false, survives: false });
  });

  test('exactly three designs within the budget pass, all with N=3, W=2, R=2', { timeout: 30_000 }, () => {
    const passing: StoreDesign[] = [];
    for (const key of ['merchant', 'day', 'order', 'merchant-bucket'] as PartitionKey[]) {
      for (let shards = 1; shards <= 12; shards += 1) {
        for (let n = 1; n * shards <= NODE_BUDGET && n <= 5; n += 1) {
          // Quorums larger than N refuse everything; the test above covers them.
          for (let w = 1; w <= n; w += 1) {
            for (let r = 1; r <= n; r += 1) {
              const design = { key, shards, n, w, r };
              if (designVerdict(runDesign(design)).ok) passing.push(design);
            }
          }
        }
      }
    }
    expect(passing).toEqual([
      { key: 'order', shards: 5, n: 3, w: 2, r: 2 },
      { key: 'order', shards: 6, n: 3, w: 2, r: 2 },
      { key: 'merchant-bucket', shards: 6, n: 3, w: 2, r: 2 },
    ]);
    for (const { key, shards, n, w, r } of passing) {
      const { checks, trace } = run(lab, { key, shards, n, w, r });
      expect(Object.values(checks).every(Boolean)).toBe(true);
      expect(trace.outcome).toMatchObject({ ok: true, code: 'sound' });
    }
  });
});

describe('system design atelier: two primaries', () => {
  const challenge = (() => {
    const found = unit('two-primaries');
    if (found.kind !== 'challenge') throw new Error('not a challenge');
    return found.challenge;
  })();
  const output = (id: string) => String(challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());

  test('the symptom: two primaries, shared ids and an oversold item', () => {
    const trace = challenge.symptom();
    expect(trace.outcome).toMatchObject({ ok: false, code: 'split-brain' });
    const incident = runFailover('partition');
    expect(incident.twoPrimaries).toBeGreaterThan(HEAL - CUT);
    expect(incident.oversold).toBeGreaterThan(0);
    // Every id pg-b handed out is also used on pg-a.
    expect(incident.sharedIds?.count).toBe(incident.onlyB);
  });

  test('only a majority-held lease with synchronous replication solves it', () => {
    const solved = Object.fromEntries(challenge.fixes.map((fix) => [fix.id, challenge.attempt(fix.id).solved]));
    expect(solved).toEqual({ 'more-checks': false, 'ssh-stop': false, 'uuid-ids': false, 'two-votes': false, 'quorum-lease': true });
  });

  test('each wrong fix fails for its own reason', () => {
    const partition = (fix: FailoverFix) => runFailover('partition', fix);
    const zone = (fix: FailoverFix) => runFailover('zone-loss', fix);
    expect(partition('more-checks').twoPrimaries).toBeGreaterThan(0);
    expect(zone('more-checks').gap).toBeGreaterThan(GAP_LIMIT);
    expect(partition('ssh-stop').twoPrimaries).toBeGreaterThan(0);
    expect(partition('uuid-ids')).toMatchObject({ sharedIds: undefined });
    expect(partition('uuid-ids').oversold).toBeGreaterThan(0);
    expect(partition('two-votes')).toMatchObject({ twoPrimaries: 0, lost: 0, promotedAt: undefined });
    expect(zone('two-votes').gap).toBeUndefined();
  });

  test('the old primary steps down before the lease can pass to the new one', () => {
    for (const incident of ['partition', 'zone-loss'] as const) {
      expect(runFailover(incident, 'quorum-lease')).toMatchObject({ twoPrimaries: 0, lost: 0, oversold: 0 });
      expect(runFailover(incident, 'quorum-lease').gap).toBeLessThanOrEqual(GAP_LIMIT);
    }
    const fixed = runFailover('partition', 'quorum-lease');
    expect(fixed.demotedAt).toBeLessThan(fixed.keyExpiresAt as number);
    expect(fixed.keyExpiresAt).toBeLessThan(fixed.promotedAt as number);
  });

  test('the diagnostics show two timelines and a primary that never went down', () => {
    expect(walFile(2, 0xa2 * 2 ** 32 + 0xc2ffffff)).toBe('00000002000000A2000000C2');
    expect(output('roles')).toMatch(/pg-a \| f {10}\| 00000001[0-9A-F]{16}/);
    expect(output('roles')).toMatch(/pg-b \| f {10}\| 00000002[0-9A-F]{16}/);
    expect(output('monitor').match(/no response/g)).toHaveLength(3);
    expect(output('logs')).toContain('selected new timeline ID: 2');
    expect(output('probes')).toContain('{instance="pg-a:5432", job="blackbox-tcp", prober="az-a"} => 1 ');
    expect(output('probes')).toContain('{instance="pg-a:5432", job="blackbox-tcp", prober="az-b"} => 0.4 ');
    expect(output('writers')).toContain('target_session_attrs=read-write');
    expect(output('overlap')).toContain(`\n${runFailover('partition').sharedIds?.count}\n`);
    // The same id names two different orders.
    const rows = output('overlap').match(/^ \d{7} \| az-[ab] .*$/gm) ?? [];
    expect(rows).toHaveLength(2);
    expect(new Set(rows).size).toBe(2);
  });
});
