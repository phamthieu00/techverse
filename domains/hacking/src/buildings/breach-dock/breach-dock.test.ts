import { describe, expect, test } from 'vitest';
import { auditDomainContent, type UnitContent } from '@techverse/domain-contracts';
import { defaultLabConfig, type LabConfig, type LabDefinition } from '@techverse/lab-engine';
import { manifest } from '../../manifest';
import { attempt, download, leaks, LEGITIMATE, resolvePath, type Guard } from './download';
import { content } from './index';
import { checkAddress, ENV_PATH, parseCommandLine } from './shell';
import { CHECKS, customerSeesOwnPicture, NAMES, normalize, runGauntlet, STORES } from './uploads';

const ID = 'hacking.breach-dock';

function unit(name: string): UnitContent {
  const found = content.units[`${ID}.${name}`];
  if (!found) throw new Error(`missing unit ${name}`);
  return found;
}

test('the building honours the domain contract', async () => {
  const districts = manifest.districts
    .map((district) => ({ ...district, buildings: district.buildings.filter((building) => building.id === 'breach-dock') }))
    .filter((district) => district.buildings.length > 0);
  expect(await auditDomainContent({ ...manifest, districts })).toEqual([]);
});

describe('shell model', () => {
  test('separators split commands, quotes protect them', () => {
    expect(parseCommandLine('ping -c 1 10.10.5.30; cat /etc/hosts')).toEqual([['ping', '-c', '1', '10.10.5.30'], ['cat', '/etc/hosts']]);
    expect(parseCommandLine("ping '10.10.5.30; cat x' && cat y | cat z")).toEqual([['ping', '10.10.5.30; cat x'], ['cat', 'y'], ['cat', 'z']]);
    expect(parseCommandLine('')).toEqual([]);
  });

  test('the same input is two programs with a shell and one without', () => {
    const input = `10.10.5.30; cat ${ENV_PATH}`;
    expect(checkAddress('shell', input).map((run) => run.argv[0])).toEqual(['ping', 'cat']);
    const [only, ...rest] = checkAddress('argv', input);
    expect(rest).toEqual([]);
    expect(only).toMatchObject({ exitCode: 2, output: [`ping: ${input}: Name or service not known`] });
  });

  test('a leading dash is an option for the shell version and a host name after --', () => {
    expect(checkAddress('shell', '-V')[0]?.output[0]).toContain('invalid option');
    expect(checkAddress('argv', '-V')[0]?.output[0]).not.toContain('invalid option');
  });

  test('only the injected scenario leaks', () => {
    const viz = unit('injected-command');
    if (viz.kind !== 'visualization') throw new Error('not a visualization');
    expect(Object.fromEntries(viz.scenarios.map((scenario) => [scenario.id, scenario.build().outcome.code]))).toEqual({ normal: 'checked', injected: 'command-injected', 'argument-list': 'harmless' });
  });
});

describe('upload gauntlet', () => {
  const content = unit('upload-gauntlet');
  const lab: LabDefinition = content.kind === 'lab' ? content.lab : (() => { throw new Error('not a lab'); })();
  const failing = (config: LabConfig) => lab.evaluate(lab.simulate(config), config).filter((check) => !check.passed).map((check) => check.id);

  test('path normalisation', () => {
    expect(normalize('/srv/club/public/avatars/../theme/logo.png')).toBe('/srv/club/public/theme/logo.png');
    expect(normalize('/a/../../b')).toBe('/b');
  });

  test('the default form lets code run', () => {
    expect(failing(defaultLabConfig(lab))).toEqual(['server', 'browser', 'outside', 'leftovers']);
    expect(lab.simulate(defaultLabConfig(lab)).outcome).toMatchObject({ ok: false, code: 'code-execution' });
  });

  test('exactly three of the 36 configurations pass', () => {
    const passing: string[] = [];
    for (const check of CHECKS) for (const naming of NAMES) for (const store of STORES) {
      const config = { check, naming, store };
      const trace = lab.simulate(config);
      const failed = failing(config);
      expect(trace.outcome.ok, `${check} ${naming} ${store}`).toBe(failed.length === 0);
      if (failed.length === 0) passing.push(`${check} ${naming} ${store}`);
    }
    expect(passing).toEqual(['decode random media', 'reencode random webroot', 'reencode random media']);
  });

  test('each weaker choice fails for its own reason', () => {
    // Keeping the base name lets the second logo.png replace a customer's file.
    expect(failing({ check: 'reencode', naming: 'basename', store: 'media' })).toEqual(['own']);
    expect(customerSeesOwnPicture(runGauntlet({ check: 'reencode', naming: 'basename', store: 'media' }), 'logo')).toBe(false);
    expect(failing({ check: 'reencode', naming: 'original', store: 'media' })).toEqual(['outside']);
    // Forged first bytes are enough to be stored and handed out again.
    expect(failing({ check: 'magic', naming: 'random', store: 'media' })).toEqual(['pictures']);
    // The polyglot is a real picture, so its code stays on disk unless the file is encoded again.
    expect(failing({ check: 'decode', naming: 'random', store: 'webroot' })).toEqual(['leftovers']);
    expect(failing({ check: 'decode', naming: 'original', store: 'webroot' })).toContain('server');
    expect(failing({ check: 'content-type', naming: 'random', store: 'media' })).toEqual(['browser', 'pictures']);
  });
});

describe('download handler', () => {
  test('path resolution: dots climb, an absolute name wins', () => {
    expect(resolvePath('/srv/shop/downloads', '../.env')).toBe('/srv/shop/.env');
    expect(resolvePath('/srv/shop/downloads', '/etc/hosts')).toBe('/etc/hosts');
    expect(resolvePath('/srv/shop/downloads', 'guides/./x.pdf')).toBe('/srv/shop/downloads/guides/x.pdf');
  });

  test('what each guard lets through', () => {
    const tricks = (guard: Guard) => [...new Set(leaks(guard).map((leak) => leak.trick))];
    expect(tricks('strip-once')).toEqual(['nested', 'encoded', 'absolute']);
    expect(tricks('strip-loop')).toEqual(['encoded', 'absolute']);
    expect(tricks('strip-more')).toEqual(['nested', 'absolute']);
    expect(leaks('deny-names').every((leak) => leak.secret !== '.env')).toBe(true);
    expect(tricks('deny-names')).toEqual(['nested', 'encoded', 'absolute']);
    expect(leaks('prefix').every((leak) => leak.secret.startsWith('downloads-internal/'))).toBe(true);
    expect(tricks('prefix')).toEqual(['plain', 'encoded', 'absolute']);
    expect(leaks('resolve')).toEqual([]);
  });

  test('honest links survive every guard', () => {
    for (const guard of ['strip-once', 'strip-loop', 'strip-more', 'deny-names', 'prefix', 'resolve'] as const) {
      for (const link of LEGITIMATE) expect(download(guard, link.raw), `${guard} ${link.raw}`).toMatchObject({ status: 200, leaked: false });
    }
  });

  test('the reported string alone is blocked, which is why the ticket was closed', () => {
    expect(download('strip-once', attempt('plain', '.env'))).toMatchObject({ status: 404, leaked: false });
    expect(download('strip-once', attempt('nested', '.env'))).toMatchObject({ status: 200, leaked: true });
  });
});

describe('the filter that removes ../', () => {
  const content = unit('filter-bypass');
  if (content.kind !== 'challenge') throw new Error('not a challenge');
  const { challenge } = content;

  test('only checking the resolved path with its separator solves it', () => {
    expect(challenge.symptom()).toMatchObject({ outcome: { ok: false, code: 'leaking' }, facts: { leaked: 'nested,encoded,absolute', served: 2 } });
    expect(challenge.fixes.filter((fix) => challenge.attempt(fix.id).solved).map((fix) => fix.id)).toEqual(['resolve']);
    expect(challenge.attempt('prefix').trace.facts).toEqual({ leaked: 'plain,encoded,absolute', served: 2 });
  });

  test('the diagnostics show the leak and the test that missed it', () => {
    const output = (id: string) => challenge.diagnostics.find((entry) => entry.id === id)?.run() ?? '';
    expect(output('log').split('\n').slice(1).map((line) => / (\d{3}) \d+ "-"/.exec(line)?.[1])).toEqual(['404', '200', '200']);
    expect(output('test')).toContain('✓');
    expect(output('follow')).toContain('filter   ../.env');
    expect(output('listing').split('\n').slice(1)).toEqual(['/srv/shop/.env', '/srv/shop/downloads', '/srv/shop/downloads-internal']);
  });
});
