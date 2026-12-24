import { describe, expect, it } from 'vitest';
import { heldBack, noNet } from './bad-release';

describe('one broken release, twice', () => {
  const [net, none] = [heldBack(), noNet()];

  it('does not reach a customer behind a rolling update', () => {
    expect(net.outcome).toMatchObject({ ok: true });
    expect(net.facts).toMatchObject({ success: 100 });
  });

  it('is an outage with Recreate', () => {
    expect(none.outcome).toMatchObject({ ok: false });
    expect(none.facts?.success).toBeLessThanOrEqual(50);
  });
});
