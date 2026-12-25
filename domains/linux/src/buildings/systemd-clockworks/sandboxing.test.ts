import { describe, expect, test } from 'vitest';
import { defaultLabConfig, type LabConfig } from '@techverse/lab-engine';
import { content } from './index';
import { readOnlyFeed } from './readonly-challenge';
import { mergeUnit, mountedReadOnly } from './sandbox';
import { sandboxLab } from './sandbox-lab';
import { breakInScenario, socketScenario } from './sandbox-scenarios';

describe('unit model', () => {
  test('ProtectSystem= levels', () => {
    expect(['no', 'yes', 'full', 'strict'].map((mode) => mountedReadOnly('/etc/passwd', mode as 'no', []))).toEqual([false, false, true, true]);
    expect(mountedReadOnly('/usr/bin/env', 'yes', [])).toBe(true);
    expect(mountedReadOnly('/proc/sys/kernel/core_pattern', 'strict', [])).toBe(false);
    expect(mountedReadOnly('/srv/exports/a', 'strict', ['/srv/exports'])).toBe(false);
    expect(mountedReadOnly('/srv/exports-old/a', 'strict', ['/srv/exports'])).toBe(true);
  });

  test('drop-ins merge by file name, lists append, an empty value resets', () => {
    const file = (path: string, ...lines: string[]) => ({ path, lines });
    const merged = mergeUnit([file('a.service', 'User=x', 'P=/a'), file('d/50.conf', 'P=', 'P=/c'), file('d/10.conf', 'P=/b', 'User=y'), file('d/90.conf', 'P=/d')], ['P']);
    expect(merged.get('P')).toEqual(['/c', '/d']);
    expect(merged.get('User')).toEqual(['y']);
  });
});

describe('two-break-ins', () => {
  test('outcomes', () => {
    expect(breakInScenario(false)).toMatchObject({ outcome: { ok: false, code: 'host-lost' }, facts: { reached: 5 } });
    expect(breakInScenario(true)).toMatchObject({ outcome: { ok: true }, facts: { reached: 0 } });
    expect(socketScenario()).toMatchObject({ outcome: { ok: true }, facts: { refused: 0, served: 3 } });
  });
});

describe('harden-the-unit lab', () => {
  const run = (config: Partial<LabConfig>) => {
    const merged = { ...defaultLabConfig(sandboxLab), ...config } as LabConfig;
    const trace = sandboxLab.simulate(merged);
    return { trace, checks: Object.fromEntries(sandboxLab.evaluate(trace, merged).map((check) => [check.id, check.passed])) };
  };
  const GOOD: Partial<LabConfig> = { user: 'static', protectSystem: 'strict', protectHome: true, storage: 'state', port: 'cap', filter: 'service' };

  test('the passing configurations', () => {
    const passing: string[] = [];
    for (const user of ['root', 'static', 'dynamic']) for (const protectSystem of ['no', 'yes', 'full', 'strict']) for (const protectHome of [false, true]) for (const storage of ['none', 'paths', 'state']) for (const port of ['default', 'cap', 'none', 'socket']) for (const filter of ['none', 'service', 'tight']) {
      const { trace, checks } = run({ user, protectSystem, protectHome, storage, port, filter });
      expect(Object.values(checks).every(Boolean)).toBe(trace.outcome.ok);
      if (trace.outcome.ok) passing.push([user, protectSystem, protectHome, storage, port, filter].join(' '));
    }
    expect(passing).toEqual([
      'static strict true paths cap service',
      'static strict true paths socket service',
      'static strict true state cap service',
      'static strict true state socket service',
      ...['no', 'yes', 'full', 'strict'].flatMap((mode) => [`dynamic ${mode} true state cap service`, `dynamic ${mode} true state socket service`]),
    ]);
  });

  test('the default and the tempting settings fail for their own reasons', () => {
    expect(run({}).checks).toEqual({ listens: true, saves: true, files: false, homes: false, kernel: false });
    expect(run({ user: 'dynamic', protectSystem: 'strict', protectHome: true, storage: 'none', port: 'none', filter: 'tight' }).checks).toEqual({ listens: false, saves: false, files: true, homes: true, kernel: true });
    expect(run({ ...GOOD, port: 'default' }).trace.outcome.code).toBe('not-listening');
    expect(run({ ...GOOD, storage: 'none' }).trace.outcome.code).toBe('not-saving');
    expect(run({ ...GOOD, user: 'dynamic', storage: 'paths' }).trace.outcome.code).toBe('not-saving');
    expect(run({ ...GOOD, user: 'root' }).checks).toEqual({ listens: true, saves: true, files: true, homes: true, kernel: false });
    expect(run({ ...GOOD, protectSystem: 'full' }).checks.files).toBe(false);
  });
});

describe('read-only-feed challenge', () => {
  const output = (id: string) => String(readOnlyFeed.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());

  test('diagnostics follow from the model', () => {
    expect(output('journal')).toContain('Errno 30');
    expect(output('show')).toContain('\nReadWritePaths=/var/lib/feeds\n');
    expect(output('namespace')).toContain('ro,relatime');
    expect(output('shell')).toContain('rw,relatime');
  });

  test('only a later drop-in with a restart solves it', () => {
    expect(readOnlyFeed.symptom().outcome).toMatchObject({ ok: false, code: 'read-only' });
    expect(Object.fromEntries(readOnlyFeed.fixes.map((fix) => [fix.id, readOnlyFeed.attempt(fix.id).trace.outcome.code]))).toEqual({ chmod: 'read-only', early: 'read-only', 'no-restart': 'read-only', full: 'unprotected', late: 'exported' });
    expect(readOnlyFeed.fixes.filter((fix) => readOnlyFeed.attempt(fix.id).solved).map((fix) => fix.id)).toEqual(['late']);
  });

  test('the units are wired', () => {
    for (const slug of ['sandboxing', 'two-break-ins', 'harden-the-unit', 'read-only-for-one']) expect(content.units[`linux.systemd-clockworks.${slug}`]).toBeDefined();
  });
});
