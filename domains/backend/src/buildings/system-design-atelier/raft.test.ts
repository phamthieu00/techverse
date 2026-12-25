import { describe, expect, test } from 'vitest';
import type { UnitContent } from '@techverse/domain-contracts';
import type { LabConfig } from '@techverse/lab-engine';
import { consensusLab } from './consensus-lab';
import { content } from './index';
import { majorityOf, Raft, upToDate } from './raft';

function unit(name: string): UnitContent {
  const found = content.units[`backend.system-design-atelier.${name}`];
  if (!found) throw new Error(`missing unit ${name}`);
  return found;
}

describe('the Raft model', () => {
  test('majorities: an even group tolerates no more than the odd one below it', () => {
    expect([1, 2, 3, 4, 5, 6, 7].map((n) => n - majorityOf(n))).toEqual([0, 0, 1, 1, 2, 2, 3]);
  });

  test('a later last term beats a longer log', () => {
    const entry = (term: number) => ({ term, command: 'x' });
    expect(upToDate([entry(1), entry(3)], [entry(1), entry(2), entry(2)])).toBe(true);
    expect(upToDate([entry(1), entry(2)], [entry(1), entry(2), entry(2)])).toBe(false);
  });

  test('one vote per term', () => {
    const raft = new Raft();
    expect(raft.campaign('s1', ['s2', 's3'], 2).won).toBe(true);
    expect(raft.campaign('s5', ['s2', 's3', 's4'], 2)).toMatchObject({ votes: ['s5', 's4'], won: false });
  });

  test('a follower repairs its log and drops what was never committed', () => {
    const raft = new Raft();
    raft.campaign('s1');
    raft.append('s1', 'only here');
    raft.crash('s1');
    raft.campaign('s2');
    raft.append('s2', 'new');
    raft.replicate('s2', 's3');
    raft.replicate('s2', 's4');
    expect(raft.advance('s2')).toBe(2);
    raft.restart('s1');
    expect(raft.replicate('s2', 's1')).toEqual([{ term: 2, command: 'only here' }]);
    expect(raft.members.s1).toMatchObject({ term: 3, commit: 2, log: raft.members.s2.log });
  });
});

test('raft-elections visualization: split vote, lost write, safe write', () => {
  const viz = unit('raft-elections');
  if (viz.kind !== 'visualization') throw new Error('not a visualization');
  const traces = viz.scenarios.map((scenario) => scenario.build());
  expect(traces.map((trace) => trace.outcome.code)).toEqual(['elected', 'lost-write', 'safe']);
  expect(traces[0]?.facts).toMatchObject({ firstRound: 2, votes: 4, leaders: 1 });
  expect(traces[1]?.facts).toMatchObject({ acknowledged: true, kept: false, leader: 's5' });
  expect(traces[2]?.facts).toMatchObject({ acknowledged: true, kept: true, leader: 's2' });
  for (const trace of traces) expect(trace.steps.length).toBeLessThanOrEqual(14);
});

describe('consensus lab', () => {
  const run = (config: LabConfig) => {
    const merged = { ...Object.fromEntries(consensusLab.params.map((param) => [param.id, param.default])), ...config } as LabConfig;
    const trace = consensusLab.simulate(merged);
    return { trace, checks: Object.fromEntries(consensusLab.evaluate(trace, merged).map((check) => [check.id, check.passed])) };
  };
  const pass = { members: 5, sites: 'three-zones', heartbeat: 100, election: 1_000, reads: 'read-index' };

  test('four members in one zone fail', () => {
    const { trace, checks } = run({});
    expect(trace.outcome.ok).toBe(false);
    expect(checks).toMatchObject({ write: true, two: false, site: false, calm: false, fresh: false });
  });

  test('five members in three zones pass', () => {
    expect(Object.values(run(pass).checks).every(Boolean)).toBe(true);
    expect(run(pass).trace.outcome.ok).toBe(true);
  });

  test('every other choice fails for its own reason', () => {
    for (const members of [3, 4]) expect(run({ ...pass, members }).checks.two).toBe(false);
    expect(run({ ...pass, members: 7 }).checks).toMatchObject({ two: true, site: true, traffic: false });
    expect(run({ ...pass, sites: 'one-zone' }).checks.site).toBe(false);
    expect(run({ ...pass, sites: 'three-regions' }).checks.write).toBe(false);
    expect(run({ ...pass, election: 700 }).checks.calm).toBe(false);
    expect(run({ ...pass, election: 5_000 }).checks.recovery).toBe(false);
    expect(run({ ...pass, heartbeat: 500 }).trace.outcome.code).toBe('refused');
    for (const reads of ['local', 'lease']) expect(run({ ...pass, reads }).checks.fresh).toBe(false);
  });
});

describe('elections at two o’clock', () => {
  const found = unit('two-oclock-elections');
  if (found.kind !== 'challenge') throw new Error('not a challenge');
  const { challenge } = found;
  const output = (id: string) => String(challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());

  test('elections happen only while the job runs', () => {
    const lines = output('elections').split('\n');
    expect(lines.length).toBeGreaterThan(3);
    for (const line of lines) expect(line).toMatch(/"ts":"2026-12-21T02:0[0-7]:\d\dZ","msg":"raft\.node: \w{16} elected leader/);
    expect(output('warnings')).toContain('"msg":"slow fdatasync"');
    expect(output('fsync')).toMatch(/etcd-1 {2}0\.00\d+[\s\S]+etcd-1 {2}[1-3]\./);
  });

  test('only a disk of its own solves it', () => {
    expect(Object.fromEntries(challenge.fixes.map((fix) => [fix.id, challenge.attempt(fix.id).trace.outcome.code]))).toEqual({
      'longer-timeout': 'slow-writes',
      'five-members': 'elections',
      'move-leader': 'elections',
      ionice: 'elections',
      'own-disk': 'quiet',
    });
  });
});
