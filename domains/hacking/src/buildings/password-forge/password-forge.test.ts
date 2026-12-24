import * as crypto from 'node:crypto';
import { auditDomainContent, type UnitContent } from '@techverse/domain-contracts';
import { defaultLabConfig, type LabConfig, type LabDefinition } from '@techverse/lab-engine';
import { describe, expect, test } from 'vitest';
import { manifest } from '../../manifest';
import { bytesBcryptIgnores, guessesPerSecond, humanCount, humanDuration, secondsToRank, verifyMs, type Scheme } from './forge';
import { crackedShare, HABITS, habitUnderPolicy, mondayPeak, signUp, SIGNUPS, VIETNAMESE_PHRASE } from './hash-lab';
import { content } from './index';
import { crackTable, USERS, visibleTwins } from './scenarios';
import { clock, runNight, sprayAddress, TODAY } from './spray';
import { nightWith } from './spray-challenge';

const ID = 'hacking.password-forge';

function unit(name: string): UnitContent {
  const found = content.units[`${ID}.${name}`];
  if (!found) throw new Error(`missing unit ${name}`);
  return found;
}

test('the building honours the domain contract', async () => {
  const districts = manifest.districts.map((district) => ({ ...district, buildings: district.buildings.filter((building) => building.id === 'password-forge') }));
  expect(await auditDomainContent({ ...manifest, districts })).toEqual([]);
});

describe('the stolen table', () => {
  test('the hashes shown are the real ones', () => {
    for (const user of USERS) {
      expect(crypto.createHash('md5').update(user.password).digest('hex'), user.name).toBe(user.md5);
      expect(crypto.createHash('sha256').update(user.password + user.sha256Salt).digest('hex'), user.name).toBe(user.sha256);
    }
    // Argon2 reached node:crypto in 24.7, so an older runtime skips this part.
    if (typeof crypto.argon2Sync !== 'function') return;
    for (const user of USERS) {
      const tag = crypto.argon2Sync('argon2id', { message: user.password, nonce: Buffer.from(user.argonSalt, 'base64'), parallelism: 1, tagLength: 32, memory: 19_456, passes: 2 });
      expect(tag.toString('base64').replace(/=+$/, ''), user.name).toBe(user.argon);
    }
  });

  test('only a table without salts shows who shares a password', () => {
    expect(visibleTwins({ kind: 'md5' })).toEqual(['chi', 'dung']);
    expect(visibleTwins({ kind: 'sha256' })).toEqual([]);
    expect(visibleTwins({ kind: 'argon2id', memoryMiB: 19, passes: 2 })).toEqual([]);
  });

  test('a salt multiplies the work by the number of accounts, a slow hash by far more', () => {
    expect(secondsToRank({ kind: 'md5' }, 1e9, 40_000)).toBe(secondsToRank({ kind: 'md5' }, 1e9, 1));
    expect(secondsToRank({ kind: 'sha256' }, 1e9, 40_000)).toBeCloseTo(40_000 * secondsToRank({ kind: 'sha256' }, 1e9, 1));
    const names = (scheme: Scheme) => crackTable(scheme).filter((row) => row.cracked).map((row) => row.user.name);
    expect(names({ kind: 'md5' })).toEqual(['an', 'binh', 'chi', 'dung']);
    expect(names({ kind: 'sha256' })).toEqual(['an', 'binh', 'chi', 'dung']);
    expect(names({ kind: 'argon2id', memoryMiB: 19, passes: 2 })).toEqual(['an', 'binh']);
  });

  test('costs scale the way the lesson says', () => {
    expect(guessesPerSecond({ kind: 'bcrypt', cost: 10 })).toBe(5_750);
    expect(guessesPerSecond({ kind: 'bcrypt', cost: 11 })).toBe(5_750 / 2);
    expect(verifyMs({ kind: 'bcrypt', cost: 12 })).toBe(240);
    expect(guessesPerSecond({ kind: 'argon2id', memoryMiB: 19, passes: 2 })).toBe(4_000);
    expect(guessesPerSecond({ kind: 'argon2id', memoryMiB: 38, passes: 2 })).toBe(2_000);
  });

  test('numbers read naturally in both languages', () => {
    expect(humanDuration(0.006)).toEqual({ en: '6 ms', vi: '6 ms' });
    expect(humanDuration(29_000)).toEqual({ en: '8.1 hours', vi: '8,1 giờ' });
    expect(humanDuration(1)).toEqual({ en: '1 second', vi: '1 giây' });
    expect(humanCount(1.28e12)).toEqual({ en: '1.3 trillion', vi: '1,3 nghìn tỷ' });
    expect(humanCount(32_000)).toEqual({ en: '32,000', vi: '32.000' });
  });
});

describe('cracking-a-dump', () => {
  test('each scenario ends as its label promises', () => {
    const viz = unit('cracking-a-dump');
    if (viz.kind !== 'visualization') throw new Error('not a visualization');
    expect(viz.scenarios.map((scenario) => scenario.build()).map((trace) => [trace.outcome.code, trace.facts?.cracked, trace.outcome.ok])).toEqual([
      ['md5', 4, false],
      ['sha256', 4, false],
      ['argon2id', 2, true],
    ]);
  });
});

describe('tune-the-hash', () => {
  const lab = ((): LabDefinition => {
    const found = unit('tune-the-hash');
    if (found.kind !== 'lab') throw new Error('not a lab');
    return found.lab;
  })();
  const failed = (config: LabConfig) => {
    const full = { ...defaultLabConfig(lab), ...config };
    return lab.evaluate(lab.simulate(full), full).filter((check) => !check.passed).map((check) => check.id);
  };
  const policy = { minLength: 15, blocklist: true };

  test('the default is what the shop has today, and it fails', () => {
    expect(failed({})).toEqual(['cracked', 'owner', 'weak-refused']);
  });

  test('OWASP parameters with a good sign-up policy pass', () => {
    for (const [memory, passes] of [[46, 1], [19, 2], [12, 3], [9, 4], [7, 5], [64, 3], [128, 2]]) {
      expect(failed({ algorithm: 'argon2id', memory: memory ?? 0, passes: passes ?? 0, ...policy }), `${memory} MiB x ${passes}`).toEqual([]);
    }
    for (const cost of [10, 11, 12]) expect(failed({ algorithm: 'bcrypt', cost, ...policy }), `cost ${cost}`).toEqual([]);
  });

  test('a fast hash fails whatever the policy', () => {
    for (let minLength = 6; minLength <= 24; minLength += 1) {
      for (const algorithm of ['md5', 'sha256']) expect(failed({ algorithm, minLength, blocklist: true })).toContain('owner');
    }
  });

  test('too cheap, too slow and too much memory each fail their own check', () => {
    expect(failed({ algorithm: 'bcrypt', cost: 9, ...policy })).toEqual(['owner']);
    expect(failed({ algorithm: 'bcrypt', cost: 13, ...policy })).toEqual(['peak']);
    expect(failed({ algorithm: 'argon2id', memory: 19, passes: 1, ...policy })).toEqual(['owner']);
    expect(failed({ algorithm: 'argon2id', memory: 200, passes: 2, ...policy })).toEqual(['peak']);
    expect(mondayPeak({ kind: 'argon2id', memoryMiB: 200, passes: 2 })).toMatchObject({ outOfMemory: true, waitSeconds: 0 });
  });

  test('sign-up rules: length alone and the blocklist alone are not enough', () => {
    const good = { algorithm: 'argon2id', memory: 19, passes: 2 };
    expect(failed({ ...good, minLength: 15 })).toEqual(['weak-refused']);
    expect(failed({ ...good, blocklist: true, minLength: 14 })).toEqual(['weak-refused']);
    expect(failed({ ...good, blocklist: true, minLength: 24 })).toEqual([]);
    expect(failed({ ...good, blocklist: true, minLength: 25 })).toEqual(['phrase-accepted']);
    expect(failed({ ...good })).toEqual(['cracked', 'weak-refused']);
    expect(SIGNUPS.map((candidate) => signUp(candidate, policy))).toEqual(['listed', 'too-short', 'accepted']);
  });

  test('the population adds up, and policy never makes a password easier', () => {
    expect(HABITS.reduce((sum, habit) => sum + habit.share, 0)).toBeCloseTo(1);
    for (const habit of HABITS) {
      for (const minLength of [6, 8, 15, 30]) expect(habitUnderPolicy(habit, { minLength, blocklist: true })).toBeGreaterThanOrEqual(habit.log10);
    }
    expect(crackedShare({ kind: 'md5' }, { minLength: 8, blocklist: false })).toBe(0.9);
  });

  test('bcrypt cuts a long Vietnamese passphrase', () => {
    expect([...VIETNAMESE_PHRASE].length).toBe(63);
    expect(bytesBcryptIgnores(VIETNAMESE_PHRASE)).toBeGreaterThan(0);
    expect(bytesBcryptIgnores('lantern river velvet oak')).toBe(0);
  });
});

describe('low-and-slow', () => {
  const challenge = (() => {
    const found = unit('low-and-slow');
    if (found.kind !== 'challenge') throw new Error('not a challenge');
    return found.challenge;
  })();

  test('the night: eleven accounts, no lockout, nothing visible per account or address', () => {
    const night = runNight(TODAY);
    expect(night.opened).toHaveLength(11);
    expect(night.staffShutOut).toEqual([]);
    expect(night.lockouts).toBe(0);
    const attack = night.events.filter((event) => event.who === 'attacker');
    expect(attack).toHaveLength(1_260);
    expect(attack.filter((event) => event.address === sprayAddress(0))).toHaveLength(5);
    expect(clock(0)).toBe('21:00:00');
    expect(clock(attack.at(-1)?.at ?? 0)).toMatch(/^05:0/);
  });

  test('each wrong fix fails for its own reason', () => {
    const result = (fix: string) => {
      const night = nightWith(fix);
      return { opened: night.opened.length, shutOut: night.staffShutOut.length };
    };
    expect(result('lockout-3')).toEqual({ opened: 11, shutOut: 12 });
    expect(result('block-address')).toEqual({ opened: 11, shutOut: 0 });
    expect(result('per-address-limit').opened).toBe(11);
    expect(result('per-address-limit').shutOut).toBeGreaterThan(0);
    expect(result('rotate-passwords')).toEqual({ opened: 9, shutOut: 0 });
    expect(result('mfa-admins')).toEqual({ opened: 10, shutOut: 0 });
    expect(result('layered')).toEqual({ opened: 0, shutOut: 0 });
  });

  test('only the layered fix solves it', () => {
    expect(challenge.symptom().outcome.ok).toBe(false);
    expect(challenge.fixes.filter((fix) => challenge.attempt(fix.id).solved).map((fix) => fix.id)).toEqual(['layered']);
  });

  test('diagnostics show the pattern without naming it', () => {
    const output = (id: string) => challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run() ?? '';
    expect(output('by-account')).toContain('lockouts triggered: 0');
    expect(output('by-hour')).toContain('22:00       157');
    expect(output('successes').split('\n')).toHaveLength(12);
    for (const diagnostic of challenge.diagnostics) expect(diagnostic.run()).not.toMatch(/spray/i);
  });
});
