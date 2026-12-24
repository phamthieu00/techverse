import { auditDomainContent, type UnitContent } from '@techverse/domain-contracts';
import { defaultLabConfig, type LabConfig, type LabDefinition } from '@techverse/lab-engine';
import { describe, expect, test } from 'vitest';
import { manifest } from '../../manifest';
import { execute, internIn, replay, TODAY, WRAPPER } from './docker';
import { settingsFor } from './docker-challenge';
import { content } from './index';
import { can, idText, modeText, normalizePath, resolveProgram, ROOT, SHADOW, startAs, type FileMeta, type Identity } from './linux';
import { commandLine, parseRule, ruleAllows, sudo } from './sudoers';
import { ENV_KEEP, RULES } from './sudoers-lab';

const ID = 'hacking.root-stairs';

function unit(name: string): UnitContent {
  const found = content.units[`${ID}.${name}`];
  if (!found) throw new Error(`missing unit ${name}`);
  return found;
}

test('the building honours the domain contract', async () => {
  const districts = manifest.districts.map((district) => ({ ...district, buildings: district.buildings.filter((building) => building.id === 'root-stairs') }));
  expect(await auditDomainContent({ ...manifest, districts })).toEqual([]);
});

describe('the Linux model', () => {
  const web: Identity = { user: 'web', uid: 1002, groups: ['web', 'staff'] };

  test('one class of permission bits applies, and root skips the check', () => {
    const file: FileMeta = { path: '/x', owner: 'web', group: 'staff', mode: 0o070 };
    // The owner is refused although the group, of which they are a member, may do everything.
    expect(can(web, 'read', file)).toBe(false);
    expect(can({ ...web, user: 'other' }, 'write', file)).toBe(true);
    expect(can(web, 'read', SHADOW)).toBe(false);
    expect(can(ROOT, 'read', { ...SHADOW, mode: 0 })).toBe(true);
    expect(can(ROOT, 'execute', { ...SHADOW, mode: 0o600 })).toBe(false);
  });

  test('SUID changes the user and keeps the groups', () => {
    const file: FileMeta = { path: '/x', owner: 'root', group: 'root', mode: 0o4755 };
    expect(modeText(file)).toBe('-rwsr-xr-x');
    expect(idText(startAs(web, file))).toBe('uid=0(root) gid=1002(web) groups=1002(web),50(staff)');
    expect(startAs(web, { ...file, mode: 0o755 })).toBe(web);
  });

  test('a bare name follows PATH, a full path does not', () => {
    const files: FileMeta[] = ['/tmp/bin/tar', '/usr/bin/tar'].map((path) => ({ path, owner: 'root', group: 'root', mode: 0o755 }));
    expect(resolveProgram('tar', ['/tmp/bin', '/usr/bin'], files, web)).toBe('/tmp/bin/tar');
    expect(resolveProgram('/usr/bin/tar', ['/tmp/bin'], files, web)).toBe('/usr/bin/tar');
    expect(resolveProgram('zip', ['/tmp/bin'], files, web)).toBeNull();
    expect(normalizePath('/srv/releases/../../home/deploy/x')).toBe('/home/deploy/x');
  });
});

describe('sudo-to-root', () => {
  test('three ways up, and the same three after the repair', () => {
    const viz = unit('sudo-to-root');
    if (viz.kind !== 'visualization') throw new Error('not a visualization');
    expect(viz.scenarios.map((scenario) => [scenario.id, scenario.build().outcome.code])).toEqual([
      ['less', 'root'],
      ['less-fixed', 'contained'],
      ['suid', 'root'],
      ['suid-fixed', 'contained'],
      ['cron', 'root'],
      ['cron-fixed', 'contained'],
    ]);
  });
});

describe('sudo matching', () => {
  const allows = (rule: string, line: string) => {
    const [path = '', ...args] = line.split(' ');
    return ruleAllows(parseRule(rule), path, args);
  };

  test('a wildcard in the arguments crosses spaces and slashes', () => {
    expect(allows('/usr/bin/cat /var/log/app/*', '/usr/bin/cat /var/log/app/x /etc/shadow')).toBe(true);
    expect(allows('/usr/bin/cat /var/log/app/*', '/usr/bin/cat /etc/shadow')).toBe(false);
  });

  test('no arguments, empty arguments, exact arguments, regular expression', () => {
    expect(allows('/usr/bin/x', '/usr/bin/x a b')).toBe(true);
    expect(allows('/usr/bin/x ""', '/usr/bin/x')).toBe(true);
    expect(allows('/usr/bin/x ""', '/usr/bin/x a')).toBe(false);
    expect(allows('/usr/bin/x a.c', '/usr/bin/x abc')).toBe(false);
    expect(allows('/usr/bin/x ^v[0-9]+$', '/usr/bin/x v12')).toBe(true);
    expect(allows('/usr/bin/x ^v[0-9]+$', '/usr/bin/x v12 ../y')).toBe(false);
  });

  test('variables pass only if env_keep names them, and NOEXEC does not stop systemd', () => {
    const rules = [parseRule('NOEXEC: /usr/bin/systemctl *')];
    const enable = { path: '/usr/bin/systemctl', args: ['enable', '--now', '/home/deploy/x.service'] };
    const status = { path: '/usr/bin/systemctl', args: ['status', 'shop.service'], env: { SYSTEMD_PAGERSECURE: '0' }, keys: '!sh' };
    expect(sudo({ rules, envKeep: [] }, enable).effect).toBe('root');
    expect(sudo({ rules, envKeep: [] }, status)).toEqual({ effect: 'refused', reason: 'environment' });
    expect(sudo({ rules, envKeep: ['SYSTEMD_*'] }, status).effect).toBe('blocked');
    expect(sudo({ rules: [parseRule('/usr/bin/systemctl *')], envKeep: ['SYSTEMD_*'] }, status).effect).toBe('root');
    expect(commandLine(status)).toBe('sudo SYSTEMD_PAGERSECURE=0 systemctl status shop.service');
  });
});

describe('tame-sudoers', () => {
  const lab = ((): LabDefinition => {
    const found = unit('tame-sudoers');
    if (found.kind !== 'lab') throw new Error('not a lab');
    return found.lab;
  })();
  const good = { restart: RULES.restart[3] ?? '', journal: RULES.journal[3] ?? '', nginx: RULES.nginx[3] ?? '', release: RULES.release[3] ?? '', env: 'default' };
  const run = (config: LabConfig) => {
    const full = { ...defaultLabConfig(lab), ...config };
    const trace = lab.simulate(full);
    return { code: trace.outcome.code, failed: lab.evaluate(trace, full).filter((check) => !check.passed).map((check) => check.id) };
  };

  test('the rules as they are today give root away', () => {
    expect(run({})).toEqual({ code: 'root', failed: ['no-root', 'nothing-extra'] });
  });

  test('exactly six of all 768 combinations pass', () => {
    const passing: string[] = [];
    for (const restart of RULES.restart) for (const journal of RULES.journal) for (const nginx of RULES.nginx) for (const release of RULES.release) for (const env of Object.keys(ENV_KEEP)) {
      if (run({ restart, journal, nginx, release, env }).failed.length === 0) passing.push([RULES.restart.indexOf(restart), RULES.journal.indexOf(journal), RULES.nginx.indexOf(nginx), RULES.release.indexOf(release), env].join(' '));
    }
    expect(passing.sort()).toEqual(['3 2 2 3 default', '3 2 3 3 default', '3 3 2 3 default', '3 3 2 3 pager', '3 3 3 3 default', '3 3 3 3 pager']);
  });

  test('one bad rule among good ones is enough', () => {
    expect(run(good)).toEqual({ code: 'tamed', failed: [] });
    expect(run({ ...good, restart: RULES.restart[1] ?? '' }).failed).toEqual(['no-root', 'nothing-extra']);
    expect(run({ ...good, restart: RULES.restart[2] ?? '' })).toEqual({ code: 'too-much', failed: ['nothing-extra'] });
    expect(run({ ...good, journal: RULES.journal[1] ?? '' }).failed).toEqual(['no-root']);
    expect(run({ ...good, journal: RULES.journal[2] ?? '', env: 'pager' }).failed).toEqual(['no-root']);
    expect(run({ ...good, nginx: RULES.nginx[0] ?? '' }).failed).toEqual(['no-root']);
    expect(run({ ...good, nginx: RULES.nginx[1] ?? '' }).failed).toEqual(['nothing-extra']);
    expect(run({ ...good, release: RULES.release[0] ?? '' }).failed).toEqual(['no-root']);
    expect(run({ ...good, release: RULES.release[1] ?? '' }).failed).toEqual(['no-root']);
    expect(run({ ...good, release: RULES.release[2] ?? '' })).toEqual({ code: 'too-strict', failed: ['jobs'] });
    expect(run({ ...good, env: 'preload' }).failed).toEqual(['no-root']);
  });
});

describe('account-without-sudo', () => {
  const challenge = (() => {
    const found = unit('account-without-sudo');
    if (found.kind !== 'challenge') throw new Error('not a challenge');
    return found.challenge;
  })();
  const open = (fix?: string) => replay(settingsFor(fix)).probes.filter((probe) => probe.result.ok).map((probe) => probe.id);

  test('the file itself was never readable; the daemon was the way in', () => {
    expect(open()).toEqual(['container', 'socket']);
    expect(challenge.symptom().outcome).toMatchObject({ ok: false, code: 'root' });
  });

  test('each wrong fix leaves its own way open', () => {
    expect(open('sudoers-deny')).toEqual(['container', 'socket']);
    expect(open('shadow-mode')).toEqual(['container', 'socket']);
    expect(open('remove-client')).toEqual(['socket']);
    expect(replay(settingsFor('remove-client')).job.works).toBe(false);
    expect(open('group-only')).toEqual(['container', 'socket']);
    expect(replay(settingsFor('group-only')).job.works).toBe(false);
    expect(open('sudo-docker')).toEqual(['sudo-container']);
    expect(replay(settingsFor('sudo-docker')).job.works).toBe(true);
    expect(open('narrow')).toEqual([]);
  });

  test('only the narrow rule solves it', () => {
    expect(challenge.fixes.filter((fix) => challenge.attempt(fix.id).solved).map((fix) => fix.id)).toEqual(['narrow']);
  });

  test('a session keeps its groups, and the tool takes two words', () => {
    const settings = settingsFor('narrow');
    expect(internIn('open', settings).groups).toContain('docker');
    expect(internIn('new', settings).groups).toEqual(['intern']);
    const intern = internIn('new', settings);
    expect(execute(intern, { sudo: true, path: WRAPPER, args: ['logs'] }, settings).ok).toBe(true);
    expect(execute(intern, { sudo: true, path: WRAPPER, args: ['logs', '--help'] }, settings).ok).toBe(false);
    expect(execute(intern, { path: WRAPPER, args: ['restart'] }, settings).ok).toBe(false);
  });

  test('the evidence points at the group, not at sudo', () => {
    const output = (id: string) => challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run() ?? '';
    expect(output('groups')).toBe('uid=1004(intern) gid=1004(intern) groups=1004(intern),998(docker)');
    expect(output('files')).toContain('srw-rw---- root docker /var/run/docker.sock');
    expect(output('audit-shadow')).toContain('auid=unset');
    expect(output('audit-intern')).toContain('docker run --rm -v /:/host');
    expect(TODAY.sudo).toEqual([]);
  });
});
