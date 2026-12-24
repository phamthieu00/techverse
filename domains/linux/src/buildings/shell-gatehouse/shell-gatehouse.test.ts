import { describe, expect, test } from 'vitest';
import { defaultLabConfig, type LabConfig, type LabDefinition } from '@techverse/lab-engine';
import type { UnitContent } from '@techverse/domain-contracts';
import { content } from './index';
import { parsePathInput, DEFAULT_PATH } from './path-lab';
import { canExecute, DEV, modeString, resolveCommand, unsafeEntries, type FileEntry } from './shell';
import { gzipList, runScript, scriptText } from './backup-challenge';
import { APP_LOG, grep, uniqCount } from './scenarios';

const ID = 'linux.shell-gatehouse';

function unit(name: string): UnitContent {
  const found = content.units[`${ID}.${name}`];
  if (!found) throw new Error(`missing unit ${name}`);
  return found;
}

describe('shell model', () => {
  const file = (path: string, mode: number, owner = 'root'): FileEntry => ({ path, mode, owner, group: owner, size: 1, prints: path });

  test('mode bits and the execute check', () => {
    expect(modeString(0o755)).toBe('-rwxr-xr-x');
    expect(modeString(0o644)).toBe('-rw-r--r--');
    expect(canExecute(file('/a', 0o744), DEV)).toBe(false);
    expect(canExecute(file('/a', 0o744, 'dev'), DEV)).toBe(true);
    expect(canExecute(file('/a', 0o755), DEV)).toBe(true);
  });

  test('PATH search: first executable wins, non-executable is skipped, 126 and 127', () => {
    const files = [file('/opt/bin/x', 0o644), file('/usr/bin/x', 0o755), file('/only/y', 0o644)];
    expect(resolveCommand('x', '/opt/bin:/usr/bin', '/tmp', files, DEV).file?.path).toBe('/usr/bin/x');
    expect(resolveCommand('y', '/only:/usr/bin', '/tmp', files, DEV)).toMatchObject({ outcome: 'permission-denied', status: 126, output: 'bash: /only/y: Permission denied' });
    expect(resolveCommand('z', '/usr/bin', '/tmp', files, DEV)).toMatchObject({ status: 127, output: 'bash: z: command not found' });
    // An empty entry is the current directory.
    expect(resolveCommand('x', ':/usr/bin', '/opt/bin', [file('/opt/bin/x', 0o755)], DEV).file?.path).toBe('/opt/bin/x');
    expect(unsafeEntries('/usr/bin::.:bin:/bin')).toEqual(['', '.', 'bin']);
  });
});

describe('shell gatehouse: pipeline visualization', () => {
  test('the data is really filtered and the statuses are right', () => {
    const viz = unit('pipeline-anatomy');
    if (viz.kind !== 'visualization') throw new Error('not a visualization');
    const facts = Object.fromEntries(viz.scenarios.map((scenario) => [scenario.id, scenario.build().facts]));
    expect(facts.pipeline).toMatchObject({ status: 0, matched: 6, distinct: 3 });
    expect(facts['not-found']).toMatchObject({ status: 127 });
    expect(facts.pipefail).toMatchObject({ status: 0, grepStatus: 1, pipefailStatus: 1 });
    expect(uniqCount([...grep('ERROR', APP_LOG)].sort())).toEqual([
      '      3 ERROR db: connection refused',
      '      1 ERROR disk: no space left on device',
      '      2 ERROR upstream: timeout',
    ]);
  });
});

describe('shell gatehouse: PATH lab', () => {
  const found = unit('path-lab');
  if (found.kind !== 'lab') throw new Error('not a lab');
  const lab: LabDefinition = found.lab;
  const run = (config: Partial<LabConfig>) => {
    const merged = { ...defaultLabConfig(lab), ...config } as LabConfig;
    const trace = lab.simulate(merged);
    return { trace, checks: Object.fromEntries(lab.evaluate(trace, merged).map((check) => [check.id, check.passed])) };
  };

  test('parsing accepts export, quotes and $PATH', () => {
    expect(parsePathInput('export PATH="/opt/tools/bin:$PATH"')).toBe(`/opt/tools/bin:${DEFAULT_PATH}`);
    expect(parsePathInput("PATH='/a:$PATH'")).toBe('/a:$PATH');
  });

  test('defaults: the old release runs', () => {
    expect(run({}).trace.facts).toMatchObject({ deployPath: '/usr/local/bin/deploy', deployOutput: 'deploy 1.4.2', lsPath: '/usr/bin/ls' });
    expect(run({}).checks).toEqual({ 'deploy-v2': false, 'ls-system': true, 'path-safe': true });
  });

  test('PATH first but mode 644: still the old release; 744 is not enough for dev', () => {
    expect(run({ path: '/opt/tools/bin:$PATH' }).trace.facts).toMatchObject({ deployOutput: 'deploy 1.4.2' });
    expect(run({ path: '/opt/tools/bin:$PATH', deployMode: '744' }).trace.facts).toMatchObject({ deployOutput: 'deploy 1.4.2' });
    expect(run({ path: '/opt/tools/bin:/usr/bin' }).trace.facts).toMatchObject({ deployStatus: 126 });
  });

  test('the intended configuration passes; "." or an empty entry fails', () => {
    const good = run({ path: '/opt/tools/bin:$PATH', deployMode: '755' });
    expect(good.trace.outcome.ok).toBe(true);
    expect(good.checks).toEqual({ 'deploy-v2': true, 'ls-system': true, 'path-safe': true });
    const dot = run({ path: '.:/opt/tools/bin:$PATH', deployMode: '755' });
    expect(dot.trace.facts).toMatchObject({ lsPath: '/srv/uploads/ls' });
    expect(dot.checks).toMatchObject({ 'ls-system': false, 'path-safe': false });
    expect(run({ path: '/opt/tools/bin:$PATH:', deployMode: '755' }).checks).toMatchObject({ 'ls-system': true, 'path-safe': false });
    expect(run({ path: '/opt/tools/bin', deployMode: '755' }).checks).toMatchObject({ 'deploy-v2': true, 'ls-system': false });
  });
});

describe('shell gatehouse: always-succeeds challenge', () => {
  const found = unit('always-succeeds');
  if (found.kind !== 'challenge') throw new Error('not a challenge');
  const challenge = found.challenge;
  const output = (id: string) => String(challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());

  test('the broken script exits 0 and uploads a 20-byte gzip', () => {
    expect(challenge.symptom().facts).toMatchObject({ tonightExit: 0, tonightUploaded: true, tonightBytes: 20, controlExit: 0, controlUploaded: true });
    expect(runScript({ errexit: false, nounset: false, pipefail: false, orExit: false, sizeGuard: false, mergeStderr: false }, 22)).toMatchObject({ pgStatus: 1, gzipStatus: 0, pipelineStatus: 0 });
  });

  test('only pipefail solves it', () => {
    const solved = Object.fromEntries(challenge.fixes.map((fix) => [fix.id, challenge.attempt(fix.id).solved]));
    expect(solved).toEqual({ 'set-e': false, 'or-exit': false, 'size-guard': false, 'merge-stderr': false, pipefail: true });
    expect(challenge.attempt('pipefail').trace.facts).toMatchObject({ tonightExit: 1, tonightUploaded: false, controlExit: 0, controlUploaded: true });
  });

  test('diagnostics come from the simulated runs', () => {
    expect(output('ls')).toMatch(/ 9118407 Dec 13 02:34 shop-2026-12-13\.sql\.gz$/m);
    expect(output('ls')).toMatch(/ {6}20 Dec 22 02:30 shop-2026-12-22\.sql\.gz$/m);
    expect(output('ls').match(/ 20 Dec /g)).toHaveLength(9);
    expect(output('gzip-l')).toMatch(/^\s+20\s+0\s+0\.0% \/var\/backups\/shop-2026-12-22\.sql$/m);
    expect(output('bash-x')).toContain('password authentication failed');
    expect(output('bash-x').trim().endsWith('exit=0')).toBe(true);
    expect(output('log')).toContain('backup ok: /var/backups/shop-2026-12-22.sql.gz');
    expect(scriptText({ errexit: true, nounset: true, pipefail: true, orExit: false, sizeGuard: false, mergeStderr: false })).toContain('set -euo pipefail');
    expect(gzipList({ errexit: false, nounset: false, pipefail: false, orExit: false, sizeGuard: false, mergeStderr: true })).not.toMatch(/\s0\.0%/);
  });
});
