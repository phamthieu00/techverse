import { describe, expect, test } from 'vitest';
import { defaultLabConfig, type LabConfig } from '@techverse/lab-engine';
import { classify, fetchUrl, hostOf, NAKED, questionsFor, IMPORTER_DIAGRAM, riskiest, unmap } from './fetcher';
import { fiveSpellings, redirectDetour, SPELLINGS, strideWalk } from './fetcher-scenarios';
import { photoImporterLab } from './import-lab';
import { webhookInside } from './webhook-challenge';

describe('fetcher model', () => {
  test('every spelling is the same link-local address', () => {
    expect(SPELLINGS.map((url) => unmap(hostOf(url)))).toEqual(SPELLINGS.map(() => '169.254.169.254'));
    expect(SPELLINGS.map((url) => classify(hostOf(url)))).toEqual(SPELLINGS.map(() => 'link-local'));
  });

  test('address classes for both families', () => {
    expect(['10.1.2.3', '172.20.0.1', '172.32.0.1', '100.64.0.1', '127.0.0.1', '203.0.113.9'].map(classify)).toEqual(['private', 'private', 'public', 'private', 'loopback', 'public']);
    expect(['::1', 'fd00:3::15', 'fe80::1', '2001:db8::1'].map(classify)).toEqual(['loopback', 'private', 'link-local', 'public']);
  });

  test('a check before the request misses redirects, second lookups and the other family', () => {
    const before = { ...NAKED, address: 'before' as const };
    expect(fetchUrl(before, 'http://go.attacker.example/').leaked).toBe('credentials');
    expect(fetchUrl(before, 'http://flip.attacker.example/').leaked).toBe('internal-page');
    expect(fetchUrl(before, 'http://hooks.tidy.example/').verdict).toBe('refused-address');
    expect(fetchUrl({ ...before, families: 'a-only' }, 'http://hooks.tidy.example/').touchedInside).toBe('fd00:3::15');
  });

  test('the diagram has one flow towards a place the user picks', () => {
    expect(riskiest(IMPORTER_DIAGRAM)).toHaveLength(1);
    expect(questionsFor(IMPORTER_DIAGRAM)).toBe(21);
  });
});

test('visualization outcomes', () => {
  expect(redirectDetour()).toMatchObject({ outcome: { ok: false, code: 'went-inside' }, facts: { before: 'credentials', connect: 'nothing' } });
  expect(fiveSpellings()).toMatchObject({ outcome: { ok: true }, facts: { passedList: 3, passedRule: 0 } });
  expect(strideWalk().outcome).toMatchObject({ ok: true, code: 'found-on-paper' });
});

describe('photo importer lab', () => {
  const GOOD = { names: 'none', address: 'connect', redirects: 'follow', egress: 'database-and-internet', imds: 'v2-required' };
  const failed = (config: Partial<LabConfig>) => {
    const merged = { ...defaultLabConfig(photoImporterLab), ...config } as LabConfig;
    return photoImporterLab.evaluate(photoImporterLab.simulate(merged), merged).filter((check) => !check.passed).map((check) => check.id);
  };

  test('the default fails, the intended configuration passes', () => {
    expect(failed({})).toEqual(['attacks', 'credentials', 'pages']);
    expect(failed(GOOD)).toEqual([]);
  });

  test('tempting configurations fail for their own reason', () => {
    expect(failed({ ...GOOD, names: 'allow-list' })).toEqual(['sellers']);
    expect(failed({ ...GOOD, redirects: 'refuse' })).toEqual(['sellers']);
    expect(failed({ ...GOOD, address: 'before' })).toEqual(['attacks']);
    expect(failed({ ...GOOD, address: 'none' })).toEqual(['attacks']);
    expect(failed({ ...GOOD, egress: 'open' })).toEqual(['pages']);
    expect(failed({ ...GOOD, egress: 'internet-only' })).toEqual(['saved']);
    expect(failed({ ...GOOD, imds: 'disabled' })).toEqual(['saved']);
    expect(failed({ ...GOOD, imds: 'v1-allowed' })).toEqual(['credentials']);
  });
});

describe('webhook inside', () => {
  const output = (id: string) => String(webhookInside.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());

  test('only the check at the connection solves it', () => {
    expect(Object.fromEntries(webhookInside.fixes.map((fix) => [fix.id, webhookInside.attempt(fix.id).solved]))).toEqual({ 'block-host': false, 'no-redirects': false, imdsv2: false, 'both-families': false, 'at-connect': true });
    expect(webhookInside.attempt('both-families').trace.facts).toMatchObject({ inside: 1, delivered: 2 });
  });

  test('diagnostics are computed', () => {
    expect(output('log')).toContain('checked=198.51.100.67 class=public');
    expect(output('flow')).toContain('fd00:3::15 9000');
    expect(output('getent').split('\n')).toHaveLength(2);
    expect(output('dig')).not.toContain('fd00');
  });
});
