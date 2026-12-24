import { auditDomainContent, type DomainManifest, type UnitContent } from '@techverse/domain-contracts';
import { defaultLabConfig, type LabConfig } from '@techverse/lab-engine';
import { describe, expect, test } from 'vitest';
import { manifest } from '../../manifest';
import { publish, judgeAll, SPF_CHOICES } from './dmarc-lab';
import { applyFix, cookieAccepted, FAKE_LOGIN, inspectAccount, INTRUDER_NEXT_IP, passkeyOffered, REAL_LOGIN } from './identity';
import { content } from './index';
import { aligned, checkDkim, checkSpf, findDmarc, inCidr, judge, organizationalDomain, type Zone } from './mail';
import { MESSAGES, PUBLIC_DNS } from './scenarios';

const BUILDING = 'phishing-pier';

function unit(name: string): UnitContent {
  const found = content.units[`hacking.${BUILDING}.${name}`];
  if (!found) throw new Error(`missing unit ${name}`);
  return found;
}

test('the building honours the content contract', async () => {
  const only: DomainManifest = {
    ...manifest,
    districts: manifest.districts.map((district) => ({
      ...district,
      buildings: district.buildings.filter((building) => building.id === BUILDING).map((building) => ({ ...building, load: () => Promise.resolve(content) })),
    })),
  };
  expect(await auditDomainContent(only)).toEqual([]);
});

describe('mail authentication', () => {
  const zone = (txt: Zone['txt'], mx: Zone['mx'] = {}): Zone => ({ txt, mx });

  test('addresses and organizational domains', () => {
    expect(inCidr('192.0.2.140', '192.0.2.128/26')).toBe(true);
    expect(inCidr('192.0.2.200', '192.0.2.128/26')).toBe(false);
    expect(inCidr('192.0.2.10', '192.0.2.10')).toBe(true);
    expect(organizationalDomain('news.paperboat.example')).toBe('paperboat.example');
    expect(aligned('paperboat.example', 'news.paperboat.example', 'r')).toBe(true);
    expect(aligned('paperboat.example', 'news.paperboat.example', 's')).toBe(false);
  });

  test('SPF qualifiers, and an include that only contributes a pass', () => {
    const records = zone({
      'a.example': ['v=spf1 include:b.example ~all'],
      'b.example': ['v=spf1 ip4:192.0.2.0/28 -all'],
      'strict.example': ['v=spf1 ip4:192.0.2.1 -all'],
      'open.example': ['v=spf1 ip4:192.0.2.1'],
    });
    expect(checkSpf(records, '192.0.2.5', 'a.example')).toEqual({ result: 'pass', matched: 'include:b.example', lookups: 1 });
    // The -all of the included record does not fail the outer one.
    expect(checkSpf(records, '192.0.2.99', 'a.example')).toMatchObject({ result: 'softfail' });
    expect(checkSpf(records, '192.0.2.9', 'strict.example').result).toBe('fail');
    expect(checkSpf(records, '192.0.2.9', 'open.example').result).toBe('neutral');
    expect(checkSpf(records, '192.0.2.9', 'nothing.example').result).toBe('none');
  });

  test('SPF permanent errors: two records, a dangling include, more than ten lookups', () => {
    expect(checkSpf(zone({ 'x.example': ['v=spf1 -all', 'v=spf1 mx -all'] }), '192.0.2.1', 'x.example').result).toBe('permerror');
    expect(checkSpf(zone({ 'x.example': ['v=spf1 include:gone.example -all'] }), '192.0.2.1', 'x.example').result).toBe('permerror');
    const includes = (count: number) =>
      zone({
        'x.example': [`v=spf1 ${Array.from({ length: count }, (_, index) => `include:i${index}.example`).join(' ')} ip4:192.0.2.1 -all`],
        ...Object.fromEntries(Array.from({ length: count }, (_, index) => [`i${index}.example`, ['v=spf1 ip4:198.18.0.1 -all']])),
      });
    expect(checkSpf(includes(10), '192.0.2.1', 'x.example')).toMatchObject({ result: 'pass', lookups: 10 });
    expect(checkSpf(includes(11), '192.0.2.1', 'x.example').result).toBe('permerror');
  });

  test('DKIM needs the right key and an unchanged message', () => {
    const signature = MESSAGES.genuine.signature;
    expect(checkDkim(PUBLIC_DNS, signature)).toBe('pass');
    expect(checkDkim(PUBLIC_DNS, signature, true)).toBe('fail');
    expect(checkDkim(PUBLIC_DNS, signature && { ...signature, key: 'OTHER' })).toBe('fail');
    expect(checkDkim(PUBLIC_DNS, undefined)).toBe('none');
  });

  test('a subdomain falls back to the policy of the organization, or to its sp tag', () => {
    expect(findDmarc(PUBLIC_DNS, 'billing.paperboat.example')).toMatchObject({ policy: 'reject', at: '_dmarc.paperboat.example' });
    expect(findDmarc(zone({ '_dmarc.x.example': ['v=DMARC1; p=reject; sp=none'] }), 'a.x.example')?.policy).toBe('none');
    expect(findDmarc(PUBLIC_DNS, 'bulk-post.example')).toBeUndefined();
    expect(judge(PUBLIC_DNS, { from: 'a@bulk-post.example', mailFrom: 'a@bulk-post.example', ip: '192.0.2.1' })).toMatchObject({ dmarc: 'none', disposition: 'inbox' });
  });
});

test('the three senders end where the visualization says', () => {
  const viz = unit('spoofed-sender');
  if (viz.kind !== 'visualization') throw new Error('not a visualization');
  const results = Object.fromEntries(viz.scenarios.map((scenario) => {
    const trace = scenario.build();
    return [scenario.id, { ok: trace.outcome.ok, code: trace.outcome.code, ...trace.facts }];
  }));
  expect(results).toEqual({
    genuine: { ok: true, code: 'delivered', spf: 'pass', dkim: 'pass', dmarc: 'pass' },
    forged: { ok: true, code: 'rejected', spf: 'pass', dkim: 'none', dmarc: 'fail' },
    lookalike: { ok: false, code: 'lookalike-delivered', spf: 'pass', dkim: 'pass', dmarc: 'pass' },
  });
});

describe('DMARC rollout lab', () => {
  const found = unit('dmarc-rollout');
  if (found.kind !== 'lab') throw new Error('not a lab');
  const { lab } = found;
  const solution: LabConfig = { spf: 'tickets', dkimOwn: true, newsletter: 'custom', policy: 'reject', alignment: 'relaxed' };
  const run = (config: Partial<LabConfig>) => {
    const merged = { ...defaultLabConfig(lab), ...config } as LabConfig;
    const trace = lab.simulate(merged);
    return { trace, checks: Object.fromEntries(lab.evaluate(trace, merged).map((check) => [check.id, check.passed])) };
  };

  test('the default blocks nothing at all', () => {
    const { checks, trace } = run({});
    expect(checks).toEqual({ own: true, forwarded: true, newsletter: true, tickets: true, forged: false });
    expect(trace.outcome.ok).toBe(false);
  });

  test('rejecting before the senders are ready loses genuine mail', () => {
    expect(run({ policy: 'reject' }).checks).toEqual({ own: true, forwarded: false, newsletter: false, tickets: false, forged: true });
  });

  test('exactly one configuration passes, and each part of it is needed', () => {
    expect(run(solution).trace.outcome).toMatchObject({ ok: true, code: 'enforced' });
    expect(run({ ...solution, dkimOwn: false }).checks).toMatchObject({ own: true, forwarded: false });
    expect(run({ ...solution, newsletter: 'provider' }).checks).toMatchObject({ newsletter: false });
    expect(run({ ...solution, alignment: 'strict' }).checks).toMatchObject({ own: true, newsletter: false });
    expect(run({ ...solution, policy: 'quarantine' }).checks).toMatchObject({ forged: false });
    expect(run({ ...solution, spf: 'own' }).checks).toMatchObject({ tickets: false });
    // Eleven lookups: Deskhand is listed last and never gets evaluated.
    const everyone = run({ ...solution, spf: 'everyone' });
    expect(everyone.checks).toMatchObject({ own: true, tickets: false });
    expect(everyone.trace.facts?.['spf-tickets']).toBe('permerror');
    expect(run({ ...solution, spf: 'anyone' }).checks).toMatchObject({ tickets: true, forged: false });

    const passing: LabConfig[] = [];
    for (const spf of Object.keys(SPF_CHOICES)) {
      for (const dkimOwn of [false, true]) {
        for (const newsletter of ['provider', 'custom']) {
          for (const policy of ['none', 'quarantine', 'reject']) {
            for (const alignment of ['relaxed', 'strict']) {
              const config = { spf, dkimOwn, newsletter, policy, alignment };
              const result = run(config);
              const all = Object.values(result.checks).every(Boolean);
              expect(all).toBe(result.trace.outcome.ok);
              if (all) passing.push(config);
            }
          }
        }
      }
    }
    expect(passing).toEqual([solution]);
  });

  test('forwarding breaks SPF and leaves DKIM intact', () => {
    const verdicts = judgeAll(solution);
    expect(verdicts.forwarded).toMatchObject({ dkim: 'pass', dkimAligned: true, dmarc: 'pass' });
    expect(verdicts.forwarded.spf.result).toBe('softfail');
    expect(verdicts['forged-header']).toMatchObject({ dkim: 'pass', dkimAligned: false, spfAligned: false, dmarc: 'fail', disposition: 'rejected' });
  });

  test('the published zone follows the settings', () => {
    const zone = publish({ spf: 'tickets', dkimOwn: true, newsletter: 'custom', policy: 'reject', alignment: 'strict' });
    expect(zone.txt['_dmarc.paperboat.example']?.[0]).toContain('p=reject; adkim=s; aspf=s');
    expect(Object.keys(zone.txt)).toContain('lp1._domainkey.news.paperboat.example');
  });
});

describe('the stolen session', () => {
  const found = unit('stolen-session');
  if (found.kind !== 'challenge') throw new Error('not a challenge');
  const { challenge } = found;

  test('a cookie outlives the password, and a passkey stays with its domain', () => {
    expect(cookieAccepted(applyFix('longer-password'), 's-9f2e', INTRUDER_NEXT_IP)).toBe(true);
    expect(cookieAccepted(applyFix('revoke-only'), 's-9f2e', INTRUDER_NEXT_IP)).toBe(false);
    expect(passkeyOffered(REAL_LOGIN)).toBe(true);
    expect(passkeyOffered(FAKE_LOGIN)).toBe(false);
  });

  test('every fix but the full one leaves something open', () => {
    const open = Object.fromEntries(challenge.fixes.map((fix) => {
      const { intruderReads, forwards, phishedAgain, colleagueWorks } = inspectAccount(applyFix(fix.id));
      expect(colleagueWorks).toBe(true);
      return [fix.id, [intruderReads, forwards, phishedAgain]];
    }));
    expect(open).toEqual({
      'longer-password': [true, true, true],
      'sms-codes': [true, true, true],
      'block-ip': [true, true, true],
      'passkey-only': [true, true, false],
      'revoke-only': [false, true, true],
      'full-cleanup': [false, false, false],
    });
    expect(challenge.fixes.filter((fix) => challenge.attempt(fix.id).solved).map((fix) => fix.id)).toEqual(['full-cleanup']);
  });

  test('diagnostics show the clues', () => {
    const output = (id: string) => String(challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());
    expect(output('sessions')).toMatch(/s-9f2e\s+Tue 09:12\s+203\.0\.113\.40/);
    expect(output('sessions')).toContain('end sessions on password change: no');
    expect(output('methods')).toMatch(/authenticator app \(2\)\s+totp\s+Tue 09:21\s+198\.51\.100\.77/);
    expect(output('rules')).toContain('forward to');
    expect(output('page')).toContain(FAKE_LOGIN);
  });
});
