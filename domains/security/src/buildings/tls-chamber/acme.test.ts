import { describe, expect, test } from 'vitest';
import { defaultLabConfig, type LabConfig } from '@techverse/lab-engine';
import { ACCOUNT_URI, caaAllows, canProve, type CaaRecord, type IssuanceRequest } from './acme';
import { caaRefusal, CAA_ZONE, httpOrder, wildcardOrder } from './acme-scenarios';
import { renewalAutopilotLab } from './renewal-lab';
import { silentRenewal } from './silent-renewal-challenge';

function run(config: Partial<LabConfig>) {
  const merged = { ...defaultLabConfig(renewalAutopilotLab), ...config } as LabConfig;
  const trace = renewalAutopilotLab.simulate(merged);
  return { trace, failed: renewalAutopilotLab.evaluate(trace, merged).filter((check) => !check.passed).map((check) => check.id) };
}

const GOOD = { proof: 'dns-01-delegated', trigger: 'ari', everyHours: 12, reload: 'hook', watch: 'served', alertDays: 10 };

describe('acme model', () => {
  const request: IssuanceRequest = { ca: 'letsencrypt.org', identifier: 'www.shop.example', challenge: 'http-01', account: ACCOUNT_URI };
  const zone = (...records: CaaRecord[]) => ({ 'shop.example': records });

  test('only dns-01 proves a wildcard', () => {
    expect((['http-01', 'dns-01', 'tls-alpn-01'] as const).filter((challenge) => canProve(challenge, '*.shop.example'))).toEqual(['dns-01']);
  });

  test('CAA: no record allows everyone, the closest record set decides', () => {
    expect(caaAllows({}, request)).toBe(true);
    expect(caaAllows(CAA_ZONE, request)).toBe(false);
    expect(caaAllows({ ...CAA_ZONE, 'www.shop.example': [{ tag: 'issue', value: 'letsencrypt.org' }] }, request)).toBe(true);
  });

  test('CAA: issuewild replaces issue for wildcards only, parameters narrow it', () => {
    const wild = { ...request, identifier: '*.shop.example', challenge: 'dns-01' as const };
    expect(caaAllows(zone({ tag: 'issue', value: 'letsencrypt.org' }, { tag: 'issuewild', value: ';' }), wild)).toBe(false);
    expect(caaAllows(zone({ tag: 'issue', value: 'letsencrypt.org' }), wild)).toBe(true);
    expect(caaAllows(zone({ tag: 'issue', value: 'letsencrypt.org; validationmethods=dns-01' }), request)).toBe(false);
    expect(caaAllows(zone({ tag: 'issue', value: `letsencrypt.org; accounturi=${ACCOUNT_URI}` }), request)).toBe(true);
    expect(caaAllows(zone({ tag: 'issue', value: 'letsencrypt.org; accounturi=https://other' }), request)).toBe(false);
  });
});

test('visualization outcomes', () => {
  expect(httpOrder().outcome).toMatchObject({ ok: true, code: 'issued' });
  expect(wildcardOrder().outcome).toMatchObject({ ok: true, code: 'issued' });
  expect(caaRefusal().outcome).toMatchObject({ ok: false, code: 'caa-refused' });
});

describe('renewal lab', () => {
  test('the default fails, the intended configuration passes', () => {
    expect(run({}).trace.outcome.code).toBe('not-issued');
    expect(run({}).failed).toHaveLength(6);
    expect(run(GOOD).failed).toEqual([]);
    expect(run(GOOD).trace.outcome.ok).toBe(true);
  });

  test('tempting configurations fail for their own reason', () => {
    expect(run({ ...GOOD, proof: 'dns-01-zone' }).failed).toEqual(['zone']);
    expect(run({ ...GOOD, trigger: 'third' }).failed).toEqual(['revocation']);
    expect(run({ ...GOOD, trigger: 'fixed-60' }).failed).toContain('never-expired');
    expect(run({ ...GOOD, trigger: 'every-run' }).failed).toEqual(['never-expired', 'revocation']);
    expect(run({ ...GOOD, trigger: 'every-run', everyHours: 48 }).failed).toEqual(['revocation']);
    expect(run({ ...GOOD, everyHours: 48 }).failed).toEqual(['revocation']);
    expect(run({ ...GOOD, reload: 'none' }).failed).toEqual(['never-expired']);
    expect(run({ ...GOOD, watch: 'file' }).failed).toEqual(['warning']);
    expect(run({ ...GOOD, watch: 'job-mail' }).failed).toEqual(['warning']);
    expect(run({ ...GOOD, alertDays: 3 }).failed).toEqual(['warning']);
    expect(run({ ...GOOD, alertDays: 30 }).failed).toEqual(['false-alarm']);
  });
});

describe('silent renewal', () => {
  test('only pointing the client at the public DNS solves it', () => {
    expect(silentRenewal.symptom().facts).toEqual({ renews: false, daysLeft: 4, probe: false });
    expect(Object.fromEntries(silentRenewal.fixes.map((fix) => [fix.id, silentRenewal.attempt(fix.id).solved]))).toEqual({ force: false, propagation: false, caa: false, 'by-hand': false, repoint: true });
    expect(silentRenewal.attempt('by-hand').trace.facts).toMatchObject({ renews: false, daysLeft: 90 });
  });

  test('diagnostics are computed', () => {
    const output = (id: string) => String(silentRenewal.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());
    expect(output('served')).toContain('notAfter=Dec 25 03:00:00 2026 GMT');
    expect(output('journal')).toMatch(/52 .*NXDOMAIN looking up TXT/);
    expect(output('txt')).toMatch(/old-dns\.example\n.*NOERROR[\s\S]*new-dns\.example\n.*NXDOMAIN/);
    expect(output('delegation')).toContain('ns1.new-dns.example.');
    expect(output('timer')).toContain('2026-12-21 15:00:00 UTC');
  });
});
