import { auditDomainContent, type DomainManifest, type UnitContent } from '@techverse/domain-contracts';
import { defaultLabConfig, type LabConfig } from '@techverse/lab-engine';
import { describe, expect, test } from 'vitest';
import { manifest } from '../../manifest';
import { DEADLINE_MINUTES } from './alarm-lab';
import { content } from './index';
import { PLAN, play, RESPONSE_MINUTES } from './intrusion';
import { BACKUP_IP, BRUTE_IP, detect, grade, loginLog, MEASURES, OFFICE_IP, peaks, SPRAY_IP, type LoginEvent, type Rule } from './logins';
import { applyFix, callApi, EXPORT_IP, INTRUDER_TOKEN, NEXT_IP, probe, shopAdmin } from './shop-admin';

const BUILDING = 'night-watch';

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

describe('one intrusion, two endings', () => {
  test('without a copy of the logs the whole plan succeeds and nothing is left to read', () => {
    expect(play(false)).toEqual({ done: PLAN.map((step) => step.id), prevented: [], evidence: 0 });
  });

  test('with a copy and a rule, everything after the containment is prevented', () => {
    const ending = play(true);
    expect(ending.done).toEqual(['scan', 'guess', 'login']);
    expect(ending.prevented).toEqual(['root', 'collect', 'upload', 'erase']);
    expect(ending.evidence).toBe(3);
    expect((ending.containedAt ?? 0) - (ending.detectedAt ?? 0)).toBe(RESPONSE_MINUTES);
  });

  test('the visualization reports the same endings', () => {
    const viz = unit('intrusion-timeline');
    if (viz.kind !== 'visualization') throw new Error('not a visualization');
    const results = Object.fromEntries(viz.scenarios.map((scenario) => {
      const trace = scenario.build();
      return [scenario.id, { ok: trace.outcome.ok, code: trace.outcome.code, ...trace.facts }];
    }));
    expect(results).toEqual({
      alone: { ok: false, code: 'data-lost', stepsDone: 7, stepsPrevented: 0, dataLeft: true, evidence: 0 },
      watched: { ok: true, code: 'contained', stepsDone: 3, stepsPrevented: 4, dataLeft: false, evidence: 3 },
    });
  });
});

describe('detection rules', () => {
  const failure = (minute: number, account: string, ip: string, cause: LoginEvent['cause'] = 'office'): LoginEvent => ({ at: minute * 60, account, ip, ok: false, cause });

  test('a window slides, and a rule stays quiet for one window after ringing', () => {
    const steady = Array.from({ length: 21 }, (_, minute) => failure(minute, 'a', '192.0.2.1'));
    const rule: Rule = { measure: 'failures-account', windowMinutes: 5, threshold: 3 };
    expect(detect(steady, rule).map((alert) => alert.at / 60)).toEqual([2, 7, 12, 17]);
    // Two failures six minutes apart never share a window of five.
    expect(detect([failure(0, 'a', '192.0.2.1'), failure(6, 'a', '192.0.2.1')], { ...rule, threshold: 2 })).toEqual([]);
  });

  test('counting accounts ignores repeated failures of the same one', () => {
    const events = [failure(0, 'a', '192.0.2.1'), failure(1, 'a', '192.0.2.1'), failure(2, 'b', '192.0.2.1')];
    expect(peaks(events, { measure: 'accounts-ip', windowMinutes: 10, threshold: 2 })).toMatchObject([{ key: '192.0.2.1', peak: 2 }]);
    expect(peaks(events, { measure: 'failures-ip', windowMinutes: 10, threshold: 2 })).toMatchObject([{ key: '192.0.2.1', peak: 3 }]);
  });

  test('the log is the same every time and holds what the lab promises', () => {
    const log = loginLog();
    expect(loginLog()).toEqual(log);
    expect(log.every((event, index) => index === 0 || event.at >= (log[index - 1]?.at ?? 0))).toBe(true);
    const spray = log.filter((event) => event.cause === 'spray');
    expect(new Set(spray.map((event) => event.account)).size).toBe(40);
    expect(spray.filter((event) => event.ok)).toHaveLength(1);
    expect(new Set(log.filter((event) => event.cause === 'office').map((event) => event.ip))).toEqual(new Set([OFFICE_IP]));
    expect(log.filter((event) => event.cause === 'broken-job').every((event) => !event.ok && event.ip === BACKUP_IP)).toBe(true);
  });

  test('per account the spray is invisible, per address it stands out', () => {
    const log = loginLog();
    const sprayed = new Set(log.filter((event) => event.cause === 'spray').map((event) => event.account));
    const perAccount = peaks(log.filter((event) => event.cause === 'spray'), { measure: 'failures-account', windowMinutes: 60, threshold: 2 });
    expect(perAccount.every((entry) => sprayed.has(entry.key) && entry.peak === 1)).toBe(true);
    const perAddress = peaks(log, { measure: 'accounts-ip', windowMinutes: 10, threshold: 2 });
    expect(perAddress[0]).toMatchObject({ key: SPRAY_IP, peak: 10 });
    expect(perAddress.find((entry) => entry.key === BRUTE_IP)?.peak).toBe(1);
  });

  test('precision and recall', () => {
    const log = loginLog();
    expect(grade(log, [])).toEqual({ alerts: [], minutesToDetect: {}, falseAlarms: [], recall: 0 });
    expect(grade(log, [{ measure: 'failures-account', windowMinutes: 10, threshold: 5 }])).toMatchObject({ precision: 0.5, recall: 0.5 });
  });
});

describe('the alarm lab', () => {
  const found = unit('tune-the-alarm');
  if (found.kind !== 'lab') throw new Error('not a lab');
  const { lab } = found;
  const solution: LabConfig = { measure1: 'failures-account', window1: 10, threshold1: 10, measure2: 'accounts-ip', window2: 10, threshold2: 8 };
  const run = (config: Partial<LabConfig>) => {
    const merged = { ...defaultLabConfig(lab), ...config } as LabConfig;
    const trace = lab.simulate(merged);
    return { trace, checks: Object.fromEntries(lab.evaluate(trace, merged).map((check) => [check.id, check.passed])) };
  };

  test('the default hears one attack and one forgetful colleague', () => {
    const { checks, trace } = run({});
    expect(checks).toEqual({ brute: true, spray: false, 'false-people': false, 'false-job': true });
    expect(trace.outcome).toMatchObject({ ok: false, code: 'not-yet' });
  });

  test('one rule per attack passes, in either order', () => {
    const { checks, trace } = run(solution);
    expect(Object.values(checks).every(Boolean)).toBe(true);
    expect(trace.outcome).toMatchObject({ ok: true, code: 'tuned' });
    expect(trace.facts).toMatchObject({ precision: 1, recall: 1, brute: 1.5, spray: 7 });
    const swapped = run({ measure1: 'accounts-ip', window1: 10, threshold1: 8, measure2: 'failures-account', window2: 10, threshold2: 10 });
    expect(swapped.trace.outcome.ok).toBe(true);
    // Failures per address also work for the brute force, above the office rush.
    expect(run({ ...solution, measure1: 'failures-ip', threshold1: 20 }).trace.outcome.ok).toBe(true);
  });

  test('each way of getting it wrong fails its own check', () => {
    expect(run({ ...solution, measure2: 'off' }).checks).toEqual({ brute: true, spray: false, 'false-people': true, 'false-job': true });
    // The colleague at home fails seven times.
    expect(run({ ...solution, threshold1: 7 }).checks).toMatchObject({ 'false-people': false });
    // Five people in the office mistype within ten minutes.
    expect(run({ ...solution, threshold2: 5 }).checks).toMatchObject({ spray: true, 'false-people': false });
    // The backup job collects twelve failures in an hour.
    expect(run({ ...solution, window1: 60 }).checks).toMatchObject({ 'false-job': false });
    // Never more than ten accounts in ten minutes.
    expect(run({ ...solution, threshold2: 11 }).checks).toMatchObject({ spray: false });
    // It rings, but after nineteen minutes.
    const late = run({ ...solution, window2: 30, threshold2: 20 });
    expect(late.checks).toMatchObject({ spray: false, 'false-people': true });
    expect(late.trace.facts?.spray).toBeGreaterThan(DEADLINE_MINUTES);
  });

  test('no single rule is enough', () => {
    const log = loginLog();
    const passing: Rule[] = [];
    for (const measure of MEASURES) {
      for (let windowMinutes = 1; windowMinutes <= 60; windowMinutes += 1) {
        const highest = peaks(log, { measure, windowMinutes, threshold: 2 })[0]?.peak ?? 0;
        for (let threshold = 2; threshold <= Math.min(60, highest); threshold += 1) {
          const { minutesToDetect, falseAlarms } = grade(log, [{ measure, windowMinutes, threshold }]);
          const inTime = (['brute-force', 'spray'] as const).every((attack) => (minutesToDetect[attack] ?? Infinity) <= DEADLINE_MINUTES);
          if (inTime && falseAlarms.length === 0) passing.push({ measure, windowMinutes, threshold });
        }
      }
    }
    expect(passing).toEqual([]);
  }, 30_000);
});

describe('thrown out, and back again', () => {
  const found = unit('back-again');
  if (found.kind !== 'challenge') throw new Error('not a challenge');
  const { challenge } = found;

  test('a token works without the password, from any address', () => {
    expect(callApi(applyFix('reset-again'), INTRUDER_TOKEN, 'customers:read', EXPORT_IP)).toBe(200);
    expect(callApi(applyFix('block-ip'), INTRUDER_TOKEN, 'customers:read', EXPORT_IP)).toBe(403);
    expect(callApi(applyFix('block-ip'), INTRUDER_TOKEN, 'customers:read', NEXT_IP)).toBe(200);
    expect(callApi(applyFix('revoke-seen'), INTRUDER_TOKEN, 'customers:read', NEXT_IP)).toBe(401);
    expect(callApi(shopAdmin(), INTRUDER_TOKEN, 'stock:write', EXPORT_IP)).toBe(403);
  });

  test('only cleaning up the intrusion window gets the intruder out and keeps the shop running', () => {
    const outcomes = Object.fromEntries(challenge.fixes.map((fix) => {
      const { exportFrom, copied, newsletter, stock, labels } = probe(applyFix(fix.id));
      return [fix.id, { leaks: [exportFrom !== undefined, copied], works: [newsletter, stock, labels] }];
    }));
    expect(outcomes).toEqual({
      'reset-again': { leaks: [true, true], works: [true, true, true] },
      'block-ip': { leaks: [true, true], works: [true, true, true] },
      'revoke-seen': { leaks: [false, true], works: [true, true, true] },
      'revoke-user': { leaks: [false, true], works: [false, true, true] },
      'revoke-all': { leaks: [false, false], works: [false, false, false] },
      'revoke-window': { leaks: [false, false], works: [true, true, true] },
    });
    expect(challenge.symptom().outcome).toMatchObject({ ok: false, code: 'still-inside' });
    expect(challenge.fixes.filter((fix) => challenge.attempt(fix.id).solved).map((fix) => fix.id)).toEqual(['revoke-window']);
    expect(challenge.attempt('revoke-all').trace.outcome.code).toBe('business-broken');
  });

  test('diagnostics show the clues', () => {
    const output = (id: string) => String(challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());
    expect(output('logins')).not.toMatch(/^S(at|un)/m);
    expect(output('export')).toMatch(/Sun 03:12\s+198\.51\.100\.91\s+GET \/customers\s+200\s+token tok_e90d/);
    expect(output('tokens')).toMatch(/tok_e90d.*Tue 02:14\s+203\.0\.113\.66/);
    expect(output('webhooks')).toMatch(/customer\.created\s+https:\/\/198\.51\.100\.80\/in\s+Tue 02:19\s+203\.0\.113\.66/);
    expect(output('changes').split('\n')).toHaveLength(4);
  });
});
