import { createHash, createHmac, hkdfSync } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import { defaultLabConfig, type LabConfig } from '@techverse/lab-engine';
import { drawNonce, flip, hkdf, open, sameBytes, seal, type Mode } from './cipher';
import { nonceTwice, patternsAndFlips, sealedRecord } from './cipher-scenarios';
import { columnLab, RANDOM_LIMIT, WRITES_PER_DAY } from './column-lab';
import { hex, hmac, sha256, text, utf8 } from './sha256';
import { signatureMismatch } from './signature-challenge';

describe('SHA-256, HMAC and HKDF', () => {
  test('agree with Node.js at every padding boundary', () => {
    for (const length of [0, 1, 55, 56, 63, 64, 65, 119, 120, 1000]) {
      const message = new Uint8Array(length).map((_, index) => index % 251);
      expect(hex(sha256(message))).toBe(createHash('sha256').update(message).digest('hex'));
      for (const key of [utf8('k'), new Uint8Array(64).fill(7), new Uint8Array(65).fill(9)]) expect(hex(hmac(key, message))).toBe(createHmac('sha256', key).update(message).digest('hex'));
    }
    expect(hex(hkdf(utf8('root'), 'shop', 'column'))).toBe(Buffer.from(hkdfSync('sha256', utf8('root'), utf8('shop'), utf8('column'), 32)).toString('hex'));
  });
});

describe('toy cipher', () => {
  const key = sha256(utf8('test'));

  test('every mode opens what it sealed', () => {
    for (const mode of ['ecb', 'cbc', 'ctr', 'gcm'] as Mode[]) {
      for (const value of ['', 'short', 'exactly8', 'a longer value than thirty-two bytes, for the keystream']) {
        const plain = open(key, seal(mode, key, drawNonce(1), utf8(value), utf8('row 1')), utf8('row 1'));
        expect(plain && text(plain)).toBe(value);
      }
    }
  });

  test('only the authenticated mode notices a change', () => {
    const changed = (mode: Mode) => {
      const sealed = seal(mode, key, drawNonce(1), utf8('VAT-0301442918'));
      return open(key, { ...sealed, ciphertext: flip(sealed.ciphertext, 1, 1) });
    };
    expect(changed('gcm')).toBeUndefined();
    expect(changed('ctr')).toBeDefined();
    expect(changed('cbc')).toBeDefined();
  });

  test('comparison', () => {
    expect(sameBytes(utf8('abc'), utf8('abc'))).toBe(true);
    expect(sameBytes(utf8('abc'), utf8('abd'))).toBe(false);
    expect(sameBytes(utf8('abc'), utf8('abcd'))).toBe(false);
  });
});

test('visualization outcomes', () => {
  expect(sealedRecord()).toMatchObject({ outcome: { ok: true, code: 'sealed' }, facts: { tampered: false, moved: false } });
  expect(nonceTwice()).toMatchObject({ outcome: { ok: false, code: 'keystream-reused' }, facts: { recovered: 'total=8450.00;to=bank', freshSafe: true } });
  expect(patternsAndFlips()).toMatchObject({ outcome: { ok: false }, facts: { result: 'refund=0900;order=881', refused: true, repeated: 5 } });
});

describe('column lab', () => {
  const GOOD = { mode: 'gcm', nonce: 'random', aad: 'row', source: 'hkdf', keyId: 'kid', rotate: '90' };
  const failed = (config: Partial<LabConfig>) => {
    const merged = { ...defaultLabConfig(columnLab), ...config } as LabConfig;
    return columnLab.evaluate(columnLab.simulate(merged), merged).filter((check) => !check.passed).map((check) => check.id);
  };

  test('the default fails, the intended configurations pass', () => {
    expect(failed({})).toEqual(['equal', 'changed', 'moved', 'dump', 'old']);
    expect(failed(GOOD)).toEqual([]);
    expect(failed({ ...GOOD, rotate: '30' })).toEqual([]);
    expect(Math.floor(RANDOM_LIMIT / WRITES_PER_DAY)).toBe(107);
  });

  test('tempting configurations fail for their own reason', () => {
    expect(failed({ ...GOOD, mode: 'ecb' })).toEqual(['equal', 'changed', 'moved']);
    expect(failed({ ...GOOD, mode: 'cbc' })).toEqual(['changed', 'moved']);
    expect(failed({ ...GOOD, mode: 'ctr' })).toEqual(['changed', 'moved']);
    expect(failed({ ...GOOD, nonce: 'counter' })).toEqual(['equal']);
    expect(failed({ ...GOOD, aad: 'none' })).toEqual(['moved']);
    expect(failed({ ...GOOD, source: 'passphrase' })).toEqual(['dump']);
    expect(failed({ ...GOOD, source: 'argon2' })).toEqual(['load']);
    expect(failed({ ...GOOD, keyId: 'replace' })).toEqual(['old']);
    expect(failed({ ...GOOD, rotate: '365' })).toEqual(['limit']);
  });
});

describe('signature mismatch', () => {
  const output = (id: string) => String(signatureMismatch.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());

  test('only the raw bytes solve it', () => {
    expect(Object.fromEntries(signatureMismatch.fixes.map((fix) => [fix.id, signatureMismatch.attempt(fix.id).solved]))).toEqual({ 'rotate-again': false, tolerance: false, 'sort-keys': false, 'trust-source': false, 'raw-bytes': true });
    expect(signatureMismatch.symptom().facts).toMatchObject({ accepted: 5, forged: 'mismatch', replayed: 'too-old' });
    expect(signatureMismatch.attempt('tolerance').trace.facts).toMatchObject({ replayed: 'accepted' });
    expect(signatureMismatch.attempt('trust-source').trace.facts).toMatchObject({ accepted: 8, forged: 'accepted' });
  });

  test('diagnostics are computed', () => {
    expect(output('log').split('\n').map((line) => line.slice(0, 7))).toEqual(['evt_702', 'evt_704', 'evt_706']);
    expect(output('body')).toContain('19.90');
    expect(output('length')).toMatch(/evt_701 {2}received=(\d+) {2}signed=\1 {2}accepted/);
  });
});
