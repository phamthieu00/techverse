import { expect, test } from 'vitest';
import { hasInlineMarks, plainText } from './marks';

test('plainText keeps the words and drops the marks', () => {
  expect(plainText('Set `mtu 1420` on **every** peer')).toBe('Set mtu 1420 on every peer');
  expect(plainText('`balance leastconn`')).toBe('balance leastconn');
  expect(plainText('Send **`Retry-After`** and `429`')).toBe('Send Retry-After and 429');
  expect(plainText('2 * 3 * 4 is not bold')).toBe('2 * 3 * 4 is not bold');
});

test('hasInlineMarks also catches a backtick that was never closed', () => {
  expect(hasInlineMarks('Run `ss -tlnp`')).toBe(true);
  expect(hasInlineMarks('Run `ss -tlnp')).toBe(true);
  expect(hasInlineMarks('**Listen** queue')).toBe(true);
  expect(hasInlineMarks('5 * 4 = 20')).toBe(false);
});
