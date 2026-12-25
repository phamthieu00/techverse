import type { UnitContent } from '@techverse/domain-contracts';
import type { LabDefinition } from '@techverse/lab-engine';
import { describe, expect, test } from 'vitest';
import { content } from './index';
import { bdpBytes, bdpSegments, runTransfer, usableWindow, windowMbps } from './long-path';
import { compareRuns, LONG_PATH, MiB, recover } from './long-path-scenes';
import { BROKEN, jobHours, PATH, receiveBuffer, runWorld, windowScale, worldFor } from './overseas-copy';

function unit(name: string): UnitContent {
  const found = content.units[`networking.tcp-castle.${name}`];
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

describe('the long path model', () => {
  const big = { streams: 1, rcvWindow: usableWindow(64 * MiB), sndWindow: usableWindow(64 * MiB), paceMbps: null } as const;

  test('bandwidth-delay product and the window formula', () => {
    expect(bdpBytes(LONG_PATH)).toBe(20_000_000);
    expect(Math.round(bdpSegments(LONG_PATH))).toBe(13_812);
    expect(windowMbps(65_535, 160)).toBeCloseTo(3.28, 2);
  });

  test('slow start doubles the window until the receive window stops it', () => {
    const result = runTransfer({ ...LONG_PATH, lossEvery: 0 }, { ...big, algorithm: 'cubic', rcvWindow: 3 * MiB }, { maxSeconds: 20 });
    expect(result.rounds.slice(0, 5).map((round) => round.inflight)).toEqual([10, 20, 40, 80, 160]);
    expect(result.retransmitted).toBe(0);
    expect(result.steadyMbps).toBeCloseTo(windowMbps(3 * MiB, 160), 0);
  });

  test('with random loss CUBIC settles near the RFC 9438 response function, Reno below it, BBR near the link rate', () => {
    const long = { maxSeconds: 1200 };
    const cubic = runTransfer(LONG_PATH, { ...big, algorithm: 'cubic' }, long);
    const predicted = (1.054 * 0.16 ** 0.75 * LONG_PATH.lossEvery ** 0.75 * 1448 * 8) / 0.16 / 1e6;
    expect(cubic.steadyMbps / predicted).toBeGreaterThan(0.85);
    expect(cubic.steadyMbps / predicted).toBeLessThan(1.15);
    expect(runTransfer(LONG_PATH, { ...big, algorithm: 'reno' }, long).steadyMbps).toBeLessThan(cubic.steadyMbps / 2);
    expect(compareRuns().bbr.averageMbps).toBeGreaterThan(900);
  });

  test('duplicate ACKs repeat the hole and SACK describes what is behind it', () => {
    const recovery = recover(10, 4);
    expect(recovery.acks.filter((entry) => entry.sack).map((entry) => entry.ack)).toEqual(Array(6).fill(4345));
    expect(recovery.acks.at(-1)?.sack).toEqual([5793, 14481]);
    expect(recovery.finalAck).toBe(14481);
  });
});

describe('tcp castle: flow and congestion control', () => {
  test('visualization outcomes', () => {
    const viz = unit('windows-in-motion');
    if (viz.kind !== 'visualization') throw new Error('not a visualization');
    const traces = viz.scenarios.map((scenario) => scenario.build());
    expect(traces.map((trace) => [trace.outcome.code, trace.outcome.ok])).toEqual([['rwnd-limited', false], ['recovered', true], ['compared', true]]);
    expect(traces[0]?.facts).toEqual({ mbps: 157, limit: 'rwnd' });
    for (const trace of traces) {
      expect(trace.steps.length).toBeGreaterThanOrEqual(6);
      expect(trace.steps.length).toBeLessThanOrEqual(14);
    }
  });

  test('the lab: defaults fail, two different answers pass, single changes and maximum settings do not', () => {
    const found = unit('long-fat-path-lab');
    if (found.kind !== 'lab') throw new Error('not a lab');
    const lab = found.lab;
    expect(run(lab, {}).checks).toEqual({ fast: false, polite: true, clean: true });

    expect(run(lab, { rmem: '64', wmem: '64', algorithm: 'bbr', pacing: '900' }).passed).toBe(true);
    // Sixteen paced streams need so little window each that the default buffers are enough.
    expect(run(lab, { streams: '16', pacing: '55' }).passed).toBe(true);

    for (const single of [{ rmem: '256' }, { wmem: '256' }, { algorithm: 'bbr' }, { pacing: '900' }, { streams: '16' }]) expect(run(lab, single).passed).toBe(false);
    // Large buffers alone: random loss keeps CUBIC slow.
    expect(run(lab, { rmem: '256', wmem: '256' }).checks.fast).toBe(false);
    // Everything at its maximum is fast and fills the queue.
    expect(run(lab, { rmem: '256', wmem: '256', algorithm: 'bbr', streams: '16' }).checks).toEqual({ fast: true, polite: false, clean: false });
    // BBR without a cap keeps probing into the queue.
    expect(run(lab, { rmem: '64', wmem: '64', algorithm: 'bbr' }).checks.polite).toBe(false);
  });

  test('the overseas copy: the socket is clamped and locked', () => {
    expect(receiveBuffer(BROKEN)).toBe(425_984);
    expect(receiveBuffer(worldFor('bigger-rcvbuf'))).toBe(425_984);
    expect(receiveBuffer(worldFor('autotune'))).toBe(64 * MiB);
    expect(windowScale(212_992)).toBe(2);
    expect(windowScale(64 * MiB)).toBe(11);
    expect(runWorld(BROKEN).steadyMbps).toBeCloseTo(windowMbps(212_992, PATH.rttMs), 1);
    expect(jobHours(runWorld(BROKEN))).toBeGreaterThan(40);
  });

  test('the overseas copy: only giving the socket back to autotuning solves it', () => {
    const found = unit('the-overseas-copy');
    if (found.kind !== 'challenge') throw new Error('not a challenge');
    const { challenge } = found;
    expect(challenge.hints).toHaveLength(3);
    const solved = Object.fromEntries(challenge.fixes.map((fix) => [fix.id, challenge.attempt(fix.id).solved]));
    expect(solved).toEqual({ bbr: false, sysctl: false, autotune: true, 'bigger-rcvbuf': false, shards: false });

    const output = (id: string) => String(challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());
    expect(output('ss-sender')).toMatch(/cwnd:320 .*rwnd_limited:\d+ms\(9\d\.\d%\) unacked:147 .*snd_wnd:212992/);
    expect(output('ss-receiver')).toContain('rb425984');
    expect(output('sysctl')).toContain('net.core.rmem_max = 212992');
    expect(output('iperf')).toMatch(/[89]\d\d Mbits\/sec/);
  });
});
