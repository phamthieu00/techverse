import { describe, expect, test } from 'vitest';
import { defaultLabConfig, type LabConfig, type LabDefinition } from '@techverse/lab-engine';
import type { UnitContent } from '@techverse/domain-contracts';
import { content } from './index';
import { dfHuman, human, modeString, newNode, octal, unlinkError, percentUsed, type Node, type User } from './fs';
import { GROUPS, MODES, runShared, UMASKS } from './shared-dir-lab';
import { applyFix, brokenState, dfH, dfI, duInodes, nextHour, stats, touchProbe, tune2fs, HOUR_WRITES } from './inode-challenge';

const ID = 'linux.filesystem-library';

function unit(name: string): UnitContent {
  const found = content.units[`${ID}.${name}`];
  if (!found) throw new Error(`missing unit ${name}`);
  return found;
}

describe('filesystem model', () => {
  const alice: User = { name: 'alice', groups: ['alice', 'web'] };
  const bob: User = { name: 'bob', groups: ['bob', 'web'] };

  test('mode strings, including the special bits', () => {
    expect(modeString({ type: 'dir', mode: 0o3770 })).toBe('drwxrws--T');
    expect(modeString({ type: 'dir', mode: 0o1777 })).toBe('drwxrwxrwt');
    expect(modeString({ type: 'file', mode: 0o4755 })).toBe('-rwsr-xr-x');
    expect(modeString({ type: 'file', mode: 0o2644 })).toBe('-rw-r-Sr--');
    expect(octal(0o3770)).toBe('3770');
    expect(octal(0o644)).toBe('644');
  });

  test('umask and setgid shape new files; sticky protects them', () => {
    const shared: Node = { type: 'dir', mode: 0o3770, owner: 'root', group: 'web' };
    expect(newNode(shared, alice, 0o002)).toEqual({ type: 'file', mode: 0o664, owner: 'alice', group: 'web' });
    expect(newNode(shared, alice, 0o027, 'dir')).toEqual({ type: 'dir', mode: 0o2750, owner: 'alice', group: 'web' });
    expect(newNode({ ...shared, mode: 0o770 }, alice, 0o022).group).toBe('alice');
    const file = newNode(shared, alice, 0o002);
    expect(unlinkError(shared, file, bob)).toBe('EPERM');
    expect(unlinkError({ ...shared, mode: 0o2770 }, file, bob)).toBeUndefined();
    expect(unlinkError({ ...shared, mode: 0o755 }, file, bob)).toBe('EACCES');
  });

  test('df rounding follows GNU df', () => {
    expect(human(20 * 1024 ** 3)).toBe('20G');
    expect(human(4096)).toBe('4.0K');
    expect(human(Math.round(6.61 * 1024 ** 3))).toBe('6.7G');
    expect(percentUsed(65, 35)).toBe('65%');
    expect(percentUsed(651, 349)).toBe('66%');
  });
});

describe('filesystem library: visualization', () => {
  test('links, deleted-open and mount-shadow scenarios compute their facts', () => {
    const viz = unit('under-the-names');
    if (viz.kind !== 'visualization') throw new Error('not a visualization');
    const facts = Object.fromEntries(viz.scenarios.map((scenario) => [scenario.id, scenario.build().facts]));
    expect(facts.links).toMatchObject({ linksAfterRm: 1, dangling: true, hardReads: true });
    expect(String(facts.links?.listing)).toContain('1835019 lrwxrwxrwx 1 dev dev   10 Dec 23 10:02 latest -> report.txt');
    const open = facts['deleted-open'] ?? {};
    expect(open.dfAfterRm).toBe(open.dfBefore);
    expect(open.dfAfter).not.toBe(open.dfBefore);
    expect(facts['mount-shadow']).toMatchObject({ hidden: '14G' });
  });
});

describe('filesystem library: shared directory lab', () => {
  const found = unit('shared-dir-lab');
  if (found.kind !== 'lab') throw new Error('not a lab');
  const lab: LabDefinition = found.lab;
  const run = (config: Partial<LabConfig>) => {
    const merged = { ...defaultLabConfig(lab), ...config } as LabConfig;
    const trace = lab.simulate(merged);
    return { ok: trace.outcome.ok, checks: Object.fromEntries(lab.evaluate(trace, merged).map((check) => [check.id, check.passed])) };
  };

  test('defaults fail: alice cannot even create the file', () => {
    expect(run({})).toEqual({ ok: false, checks: { 'alice-create': false, 'group-web': false, 'bob-edit': false, 'bob-no-delete': false, 'carol-no-read': false } });
  });

  test('each missing piece fails one specific check', () => {
    // No setgid: the file lands in alice's private group, so bob cannot write it.
    expect(run({ group: 'web', mode: '1777', umask: '002' }).checks).toMatchObject({ 'alice-create': true, 'group-web': false, 'bob-edit': false, 'bob-no-delete': true, 'carol-no-read': false });
    // No sticky bit: bob may delete alice's file.
    expect(run({ group: 'web', mode: '2770', umask: '002' }).checks).toMatchObject({ 'bob-edit': true, 'bob-no-delete': false });
    // umask 022: the file is 644, group cannot write.
    expect(run({ group: 'web', mode: '3770', umask: '022' }).checks).toMatchObject({ 'group-web': true, 'bob-edit': false, 'bob-no-delete': true });
    // Directory still group root: alice is "other" and has no access.
    expect(run({ group: 'root', mode: '3770', umask: '002' }).checks).toMatchObject({ 'alice-create': false });
  });

  test('exactly the setgid + sticky + 770 directory with a group-writable umask passes', () => {
    const passing: string[] = [];
    for (const group of GROUPS) for (const mode of MODES) for (const umask of UMASKS) if (run({ group, mode, umask }).ok) passing.push(`${group} ${mode} ${umask}`);
    expect(passing).toEqual(['web 3770 002', 'web 3770 007']);
    expect(runShared({ group: 'web', mode: '3770', umask: '002' })).toMatchObject({ bobRemove: 'EPERM', carolRead: 'EACCES', survives: true });
  });
});

describe('filesystem library: no-space-left challenge', () => {
  const found = unit('no-space-left');
  if (found.kind !== 'challenge') throw new Error('not a challenge');
  const challenge = found.challenge;
  const output = (id: string) => String(challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());

  test('the broken state is out of inodes but not of blocks', () => {
    const fs = stats(brokenState());
    expect(fs.usedInodes).toBe(fs.inodes);
    expect(nextHour(brokenState()).written).toBe(0);
    expect(dfHuman(fs)[1]).toBe('/dev/nvme1n1     20G   13G  6.6G  66% /var');
    expect(dfI(brokenState())).toContain('/dev/nvme1n1    1310720 1310720       0  100% /var');
    expect(dfH(brokenState())).toContain(' 6.6G ');
    expect(touchProbe(brokenState())).toContain("touch: cannot touch '/var/tmp/probe': No space left on device");
  });

  test('diagnostics agree with each other', () => {
    const du = duInodes(brokenState()).split('\n');
    const total = Number(du[du.length - 1]?.split('\t')[0]);
    // df counts the 9 other reserved inodes and the deleted-but-open log that du cannot see.
    expect(stats(brokenState()).usedInodes - total).toBe(10);
    expect(du[du.length - 2]).toMatch(/\t\/var\/cache$/);
    expect(tune2fs(brokenState())).toMatch(/^Free inodes: {14}0$/m);
    expect(output('lsof')).toContain('access.log.1 (deleted)');
    expect(output('journal')).toContain('[Errno 28] No space left on device');
  });

  test('only find -delete solves it, and each wrong fix fails for its own reason', () => {
    const solved = Object.fromEntries(challenge.fixes.map((fix) => [fix.id, challenge.attempt(fix.id).solved]));
    expect(solved).toEqual({ archive: false, 'restart-nginx': false, reserved: false, 'rm-glob': false, 'find-delete': true });
    expect(nextHour(applyFix('archive', brokenState()).state).written).toBe(1);
    expect(nextHour(applyFix('restart-nginx', brokenState()).state).written).toBe(1);
    expect(nextHour(applyFix('reserved', brokenState()).state).written).toBe(0);
    expect(applyFix('rm-glob', brokenState()).output).toBe('-bash: /usr/bin/rm: Argument list too long');
    expect(challenge.attempt('find-delete').trace.facts).toMatchObject({ written: HOUR_WRITES });
  });
});
