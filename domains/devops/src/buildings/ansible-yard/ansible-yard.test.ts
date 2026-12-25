import { describe, expect, test } from 'vitest';
import { defaultLabConfig, type LabConfig } from '@techverse/lab-engine';
import { recapLines, runPlay, setting, stale, webServers } from './ansible';
import { oldConfig } from './old-config';
import { rollingLab } from './rolling-lab';
import { handlerSkipped, inBatches, MANY_WORKERS, NEW_DB, runTwice, shipper, template, VERIFY } from './scenarios';

function run(config: LabConfig) {
  const merged = { ...defaultLabConfig(rollingLab), ...config };
  const trace = rollingLab.simulate(merged);
  return { ok: trace.outcome.ok, checks: Object.fromEntries(rollingLab.evaluate(trace, merged).map((check) => [check.id, check.passed])) };
}
const GOOD: LabConfig = { edit: 'template', serial: '3', maxFail: '40', handlers: 'flush', verify: true };

describe('ansible model', () => {
  test('handlers run once, at the end, and only after a change', () => {
    const hosts = webServers(2);
    const play = { tasks: [template(NEW_DB), template([...NEW_DB, 'db_pool = 5'])] };
    expect(runPlay(hosts, play).results.map((result) => result.handler)).toEqual([false, false, true]);
    const settled = { tasks: [template([...NEW_DB, 'db_pool = 5'])] };
    expect(runPlay(hosts, settled).results).toHaveLength(1);
    expect(recapLines(runPlay(hosts, settled))[1]).toBe('web1  : ok=1  changed=0  unreachable=0  failed=0  skipped=0  rescued=0  ignored=0');
  });

  test('a failed host loses its handler, unless handlers are forced or flushed first', () => {
    const left = (forceHandlers: boolean, flush: boolean) => {
      const hosts = webServers(3);
      runPlay(hosts, { forceHandlers, tasks: [template(NEW_DB), ...(flush ? [{ kind: 'flush' } as const] : []), shipper(['web2'], new Set())] });
      return hosts.filter(stale).map((host) => host.name);
    };
    expect(left(false, false)).toEqual(['web2']);
    expect(left(true, false)).toEqual([]);
    expect(left(false, true)).toEqual([]);
  });

  test('the limit must be exceeded, and a batch that fails completely ends the play', () => {
    const tasks = [template(NEW_DB), shipper(['web2'], new Set<string>())];
    expect(runPlay(webServers(4), { tasks, serial: 2, maxFail: 50 }).untouched).toEqual([]);
    expect(runPlay(webServers(4), { tasks, serial: 2, maxFail: 49 }).untouched).toEqual(['web3', 'web4']);
    expect(runPlay(webServers(4), { tasks, serial: 1 }).untouched).toEqual(['web3', 'web4']);
  });

  test('above the limit not even the healthy hosts of the batch get their handlers', () => {
    const hosts = webServers(3);
    runPlay(hosts, { tasks: [template(NEW_DB), shipper(['web2'], new Set())], maxFail: 0 });
    expect(hosts.filter(stale)).toHaveLength(3);
  });

  test('a health check before the handlers sees the old process', () => {
    const hosts = webServers(3);
    const result = runPlay(hosts, { tasks: [template(MANY_WORKERS), VERIFY] });
    expect(result.recap.every((row) => row.failed === 0)).toBe(true);
    expect(hosts.filter((host) => !host.up)).toHaveLength(2);
    expect(setting(hosts[0]?.running ?? [], 'workers')).toBe('16');
  });
});

describe('ansible units', () => {
  test('scenarios: twice, skipped, in batches', () => {
    expect(runTwice().facts).toMatchObject({ second: 0, again: 6 });
    expect(handlerSkipped()).toMatchObject({ outcome: { ok: false, code: 'handler-lost' }, facts: { stale: 1, failedSecond: 0 } });
    expect(inBatches().facts).toMatchObject({ together: 8, careful: 2, untouched: 9 });
  });

  test('rolling lab: the default fails, a sensible playbook passes, no weaker choice does', () => {
    expect(run({}).ok).toBe(false);
    expect(run(GOOD).ok).toBe(true);
    expect(run({ ...GOOD, edit: 'shell' }).checks.quiet).toBe(false);
    expect(run({ ...GOOD, serial: '0' }).checks.capacity).toBe(false);
    expect(run({ ...GOOD, serial: '1' }).checks).toMatchObject({ capacity: true, window: false });
    expect(run({ ...GOOD, maxFail: 'unset' }).checks.capacity).toBe(false);
    expect(run({ ...GOOD, maxFail: '0' }).checks.monday).toBe(false);
    expect(run({ ...GOOD, handlers: 'end' }).checks.monday).toBe(false);
    expect(run({ ...GOOD, handlers: 'force' }).checks).toMatchObject({ monday: true, capacity: false });
    expect(run({ ...GOOD, verify: false }).checks.capacity).toBe(false);
  });

  test('old config: only the restart together with the flush solves it', () => {
    expect(oldConfig.symptom()).toMatchObject({ outcome: { ok: false, code: 'old-database' }, facts: { now: 12 } });
    expect(oldConfig.fixes.filter((fix) => oldConfig.attempt(fix.id).solved).map((fix) => fix.id)).toEqual(['both']);
    for (const id of ['force', 'flush']) expect(oldConfig.attempt(id).trace.facts).toMatchObject({ now: 12, later: 0 });
    for (const id of ['once', 'always']) expect(oldConfig.attempt(id).trace.facts).toMatchObject({ now: 0, later: 4 });
    const output = (id: string) => String(oldConfig.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());
    expect(output('monday')).toContain('fatal: [web12]');
    expect(output('monday') + output('tuesday')).not.toContain('RUNNING HANDLER');
    expect(output('times')).toContain('2026-11-30');
  });
});
