import type { UnitContent } from '@techverse/domain-contracts';
import type { LabDefinition } from '@techverse/lab-engine';
import { describe, expect, test } from 'vitest';
import { BROKEN, measure, worldFor } from './breaking-calls';
import { content } from './index';
import { pageLoad, propagationMs, runUplink, serializationMs } from './latency';
import { FAR, HOME, NEAR } from './latency-scenes';

function unit(name: string): UnitContent {
  const found = content.units[`networking.osi-gatehouse.${name}`];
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

describe('the page model', () => {
  test('the numbers the lesson uses', () => {
    expect(propagationMs(14_000)).toBe(70);
    expect(serializationMs(1500, 1)).toBe(12);
    expect(serializationMs(1500, 1000)).toBeCloseTo(0.012, 6);
    expect(serializationMs(1_000_000, 20)).toBe(400);
    const times = pageLoad(FAR);
    expect(times).toMatchObject({ namelookup: 12, connect: 162, appconnect: 312, starttransfer: 522, extraRounds: 3 });
    // The lesson prints 0.985 as the total.
    expect(Math.round(times.total)).toBe(985);
  });

  test('ten times the bandwidth saves little, a nearby edge saves a lot but not the origin', () => {
    const far = pageLoad(FAR).total;
    expect(pageLoad({ ...FAR, mbps: 500 }).total).toBeGreaterThan(far * 0.95);
    expect(pageLoad(NEAR).total).toBeLessThan(far / 2);
    expect(pageLoad(NEAR).starttransfer).toBeGreaterThan(NEAR.thinkMs);
  });
});

describe('the uplink model', () => {
  test('without a shaper the queue is in the modem, with one it is in the router', () => {
    const open = runUplink(HOME);
    expect(open.routerDrops).toBe(0);
    expect(Math.max(...open.queues.map((queue) => queue.modem))).toBeGreaterThan(800_000);
    const shaped = runUplink({ ...HOME, shaperMbps: 19 });
    expect(shaped.modemDrops).toBe(0);
    expect(Math.max(...shaped.queues.slice(4).map((queue) => queue.modem))).toBeLessThan(5_000);
    expect(shaped.routerDrops).toBeGreaterThan(0);
  });

  test('visualization outcomes', () => {
    const viz = unit('latency-up-close');
    if (viz.kind !== 'visualization') throw new Error('not a visualization');
    const traces = viz.scenarios.map((scenario) => scenario.build());
    expect(traces.map((trace) => [trace.outcome.code, trace.outcome.ok])).toEqual([['loaded', true], ['loaded', true], ['bufferbloat', false]]);
    expect(Number(traces[2]?.facts?.p95Ms)).toBeGreaterThan(300);
    expect(Number(traces[2]?.facts?.curedMs)).toBeLessThan(5);
    for (const trace of traces) {
      expect(trace.steps.length).toBeGreaterThanOrEqual(6);
      expect(trace.steps.length).toBeLessThanOrEqual(14);
    }
  });

  test('the lab: defaults fail, owning the queue and managing it passes, one without the other does not', () => {
    const found = unit('queue-control-lab');
    if (found.kind !== 'lab') throw new Error('not a lab');
    const lab = found.lab;
    expect(run(lab, {}).checks).toEqual({ delay: false, gaps: false, upload: true });

    expect(run(lab, { shaper: '95', discipline: 'fq_codel' }).passed).toBe(true);
    expect(run(lab, { shaper: '95', discipline: 'codel' }).passed).toBe(true);
    expect(run(lab, { shaper: '100', discipline: 'fq_codel', framing: true }).passed).toBe(true);

    for (const single of [{ discipline: 'fq_codel' }, { shaper: '95' }, { line: '50' }, { buffer: '32000' }, { framing: true }]) expect(run(lab, single).passed).toBe(false);
    // Exactly the contract speed forgets the framing: the queue creeps back into the modem.
    expect(run(lab, { shaper: '100', discipline: 'fq_codel' }).checks.delay).toBe(false);
    expect(run(lab, { shaper: '80', discipline: 'fq_codel' }).checks).toEqual({ delay: true, gaps: true, upload: false });
    // The biggest of everything.
    expect(run(lab, { line: '50', shaper: '120', discipline: 'fq_codel', framing: true }).passed).toBe(false);
  });
});

describe('the breaking calls', () => {
  test('only a shaper below the line rate solves it', () => {
    const found = unit('the-breaking-calls');
    if (found.kind !== 'challenge') throw new Error('not a challenge');
    const { challenge } = found;
    expect(challenge.hints).toHaveLength(3);
    const solved = Object.fromEntries(challenge.fixes.map((fix) => [fix.id, challenge.attempt(fix.id).solved]));
    expect(solved).toEqual({ 'faster-line': false, 'mark-ef': false, 'plain-cake': false, 'jitter-buffer': false, shape: true });
    // The big jitter buffer closes the gaps and fails on delay instead.
    const patient = measure(worldFor('jitter-buffer')).call;
    expect(patient.lost + patient.late).toBeLessThan(0.01);
    expect(patient.mouthToEarMs).toBeGreaterThan(400);
    expect(measure(worldFor('shape')).run.uploadMbps).toBeGreaterThan(BROKEN.link.lineMbps * 0.9);

    const output = (id: string) => String(challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());
    expect(output('ping')).toMatch(/= 24\.\d+\/[\s\S]*0% packet loss[\s\S]*= \d{3}\.\d+\/\d{3}/);
    expect(output('mtr')).toMatch(/203\.0\.113\.1 +80\.0%/);
    expect(output('mtr')).toMatch(/198\.51\.100\.40 +0\.0%/);
    expect(output('qdisc')).toMatch(/dropped 0,[\s\S]*backlog 0b/);
    expect(output('throughput')).toMatch(/3[78]\.\d Mbits/);
  });
});
