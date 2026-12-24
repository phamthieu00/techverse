import { expect, test } from 'vitest';
import { formatSimTime } from './tones';

test('simulated time reads well from milliseconds to days', () => {
  expect(formatSimTime(0)).toBe('0 ms');
  expect(formatSimTime(38.4)).toBe('38 ms');
  expect(formatSimTime(1500)).toBe('1.5 s');
  expect(formatSimTime(75_000)).toBe('75 s');
  expect(formatSimTime(600_000)).toBe('10m');
  expect(formatSimTime(606_000)).toBe('10m 06s');
  expect(formatSimTime(10_920_000)).toBe('3h 02m');
  expect(formatSimTime(26 * 3_600_000)).toBe('26h');
  expect(formatSimTime(76 * 3_600_000)).toBe('3d 04h');
});
