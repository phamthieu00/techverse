import { auditDomainContent } from '@techverse/domain-contracts';
import { expect, test } from 'vitest';
import { manifest } from './manifest';

test('data content honours the domain contract', async () => {
  expect(await auditDomainContent(manifest)).toEqual([]);
});
