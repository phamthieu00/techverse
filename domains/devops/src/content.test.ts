import { auditDomainContent } from '@techverse/domain-contracts';
import { expect, test } from 'vitest';
import { manifest } from './manifest';

test('devops content honours the domain contract', async () => {
  expect(await auditDomainContent(manifest)).toEqual([]);
});
