import type { UnitContent } from '@techverse/domain-contracts';
import type { LabDefinition } from '@techverse/lab-engine';
import { describe, expect, test } from 'vitest';
import { BROKEN, runWorld, USERS, worldFor } from './dropped-uploads';
import { content } from './index';
import { CHAINS, connectionId, finished, handshake, PACKETS, readable, serverDatagrams } from './quic';
import { LOST } from './quic-scenes';

function unit(name: string): UnitContent {
  const found = content.units[`networking.udp-outpost.${name}`];
  if (!found) throw new Error(`missing unit ${name}`);
  return found;
}

function run(definition: LabDefinition, config: Record<string, unknown>) {
  const defaults = Object.fromEntries(definition.params.map((param) => [param.id, param.default]));
  const merged = { ...defaults, ...config } as Parameters<LabDefinition['simulate']>[0];
  const trace = definition.simulate(merged);
  const checks = Object.fromEntries(definition.evaluate(trace, merged).map((check) => [check.id, check.passed]));
  return { trace, checks, passed: Object.values(checks).every(Boolean) };
}

describe('the QUIC model', () => {
  test('a loss blocks one stream in QUIC and everything behind it in TCP', () => {
    const arrived = new Set(PACKETS.filter((packet) => packet.number !== LOST).map((packet) => packet.number));
    expect(readable(arrived, 'quic')).toEqual([1, 3, 4, 6, 7]);
    expect(readable(arrived, 'tcp')).toEqual([1]);
    expect(finished(arrived, 'quic')).toEqual([0, 8]);
    expect(finished(arrived, 'tcp')).toEqual([]);
  });

  test('the 3x limit costs a round trip only when the chain is too long, and Retry always costs one', () => {
    expect(serverDatagrams(CHAINS.long)).toBe(5);
    expect(serverDatagrams(CHAINS.short)).toBe(3);
    expect(handshake(CHAINS.long, false)).toMatchObject({ roundTrips: 2, blocked: true });
    expect(handshake(CHAINS.short, false)).toMatchObject({ roundTrips: 1, blocked: false });
    expect(handshake(CHAINS.long, true).roundTrips).toBe(2);
    expect(handshake(CHAINS.short, true).roundTrips).toBe(2);
  });

  test('a routable connection ID carries the server ID, and all have 8 bytes', () => {
    expect(connectionId('a', 2)).toMatch(/^4002[0-9a-f]{12}$/);
    expect(connectionId('a', null)).toMatch(/^[0-9a-f]{16}$/);
  });
});

describe('udp outpost: QUIC and HTTP/3', () => {
  test('visualization outcomes', () => {
    const viz = unit('inside-quic');
    if (viz.kind !== 'visualization') throw new Error('not a visualization');
    const traces = viz.scenarios.map((scenario) => scenario.build());
    expect(traces.map((trace) => [trace.outcome.code, trace.outcome.ok])).toEqual([['one-stream-waited', true], ['amplification-blocked', false], ['migrated', true]]);
    for (const trace of traces) {
      expect(trace.steps.length).toBeGreaterThanOrEqual(6);
      expect(trace.steps.length).toBeLessThanOrEqual(14);
    }
  });

  test('the rollout lab: the defaults fail, one careful configuration passes, extremes do not', () => {
    const found = unit('http3-rollout-lab');
    if (found.kind !== 'lab') throw new Error('not a lab');
    const { lab } = found;
    expect(run(lab, {}).checks).toEqual({ fresh: false, returning: false, office: true, replay: true, flood: false });

    const good = { discovery: 'https', tcp: true, chain: 'short', earlyData: 'safe', retry: 'under-load' };
    expect(run(lab, good).passed).toBe(true);
    expect(run(lab, { ...good, discovery: 'both' }).passed).toBe(true);

    const failing = (change: Record<string, unknown>) => Object.entries(run(lab, { ...good, ...change }).checks).filter(([, passed]) => !passed).map(([id]) => id);
    expect(failing({ discovery: 'alt-svc' })).toEqual(['fresh']);
    expect(failing({ tcp: false })).toEqual(['office']);
    expect(failing({ chain: 'long' })).toEqual(['fresh']);
    expect(failing({ earlyData: 'off' })).toEqual(['returning']);
    expect(failing({ earlyData: 'all' })).toEqual(['replay']);
    expect(failing({ retry: 'never' })).toEqual(['flood']);
    expect(failing({ retry: 'always' })).toEqual(['fresh']);
  });

  test('the dropped uploads: some moves are lucky, and only connection ID routing saves all of them', () => {
    const results = Object.fromEntries(runWorld(BROKEN).map((entry) => [entry.user.name, entry.result]));
    expect(results).toEqual({ Lan: 'completed', Minh: 'timed-out', Hoa: 'timed-out', Quang: 'completed', Thu: 'completed' });
    // Hashing the address alone saves the rebinding, not every move.
    const bySource = Object.fromEntries(runWorld(worldFor('source-ip')).map((entry) => [entry.user.name, entry.result]));
    expect(bySource).toMatchObject({ Hoa: 'completed', Quang: 'timed-out' });
    expect(runWorld(worldFor('connection-id')).every((entry) => entry.target === entry.owner)).toBe(true);
    expect(USERS).toHaveLength(5);

    const found = unit('the-dropped-uploads');
    if (found.kind !== 'challenge') throw new Error('not a challenge');
    const { challenge } = found;
    expect(challenge.hints).toHaveLength(3);
    const solved = Object.fromEntries(challenge.fixes.map((fix) => [fix.id, challenge.attempt(fix.id).solved]));
    expect(solved).toEqual({ idle: false, 'source-ip': false, 'connection-id': true, 'no-migration': false, http2: false });
  });

  test('the diagnostics tell one consistent story', () => {
    const found = unit('the-dropped-uploads');
    if (found.kind !== 'challenge') throw new Error('not a challenge');
    const output = (id: string) => String(found.challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());
    // The connection ID the client uses after the move was issued by one edge and refused by another.
    const cid = /path_changed[^]*?dcid=([0-9a-f]{16})/.exec(output('qlog'))?.[1] ?? '';
    expect(cid).not.toBe('');
    const logs = output('edge-logs').split('\n');
    const issuer = logs.find((line) => line.includes('accepted') && line.includes(cid))?.slice(0, 6);
    const refuser = logs.find((line) => line.includes('no such connection') && line.includes(cid))?.slice(0, 6);
    expect(issuer).toMatch(/^edge-\d$/);
    expect(refuser).toMatch(/^edge-\d$/);
    expect(issuer).not.toBe(refuser);
    expect(output('flows')).toContain(String(refuser));
  });
});
