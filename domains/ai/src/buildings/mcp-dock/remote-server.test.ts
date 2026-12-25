import { describe, expect, test } from 'vitest';
import { defaultLabConfig, type LabConfig } from '@techverse/lab-engine';
import { borrowedTokenChallenge } from './borrowed-token';
import { API, ISSUER, judge, ORDERS, WISHLIST, type TokenRules } from './remote-token';
import { OPEN_ORDERS, pickTool, runDesign, type ServerDesign } from './server-build';
import { serverLab } from './server-lab';
import { confusedDeputy, findingTheDoor, resultsForAReader } from './server-scenarios';

function run(config: LabConfig) {
  const merged = { ...defaultLabConfig(serverLab), ...config };
  const trace = serverLab.simulate(merged);
  return { trace, failed: serverLab.evaluate(trace, merged).filter((check) => !check.passed).map((check) => check.id) };
}
const GOOD = { tools: 'tasks', results: 'fields', page: 120, errors: 'actionable', audience: 'exact', upstream: 'user-token' };

describe('a remote MCP server', () => {
  const rules: TokenRules = { audience: 'exact', scopes: true, blockedClients: [] };
  const token = { iss: ISSUER, sub: 'linh', aud: ORDERS, client_id: 'desk-host', scope: 'orders:read', iat: 0, exp: 900 };

  test('401 for a token that is not valid here, 403 for one that may not do this', () => {
    expect(judge(null, 'orders:read', rules, 10).status).toBe(401);
    expect(judge(token, 'orders:read', rules, 900)).toEqual({ status: 401, why: 'expired' });
    expect(judge({ ...token, aud: API }, 'orders:read', rules, 10)).toEqual({ status: 401, why: 'audience' });
    expect(judge(token, 'orders:write', rules, 10)).toEqual({ status: 403, why: 'scope' });
    expect(judge(token, 'orders:read', rules, 10).status).toBe(200);
  });

  test('a prefix of the address lets a neighbour in', () => {
    expect(judge({ ...token, aud: WISHLIST }, 'orders:read', { ...rules, audience: 'prefix' }, 10).status).toBe(200);
  });

  test('the closest tool decides whether an order is cancelled or deleted', () => {
    expect(pickTool('mirror', ['cancel', 'order']).name).toBe('delete_order');
    expect(pickTool('tasks', ['cancel', 'order']).name).toBe('orders_cancel');
  });

  test('a cut result loses rows and cursor', () => {
    const design: ServerDesign = { tools: 'tasks', results: 'fields', page: 200, errors: 'actionable', audience: 'exact', upstream: 'user-token' };
    expect(runDesign(design).list).toMatchObject({ truncated: true });
    expect(runDesign(design).list.calls).toHaveLength(1);
    expect(runDesign({ ...design, page: 80 }).list.rows).toBe(OPEN_ORDERS);
  });

  test('visualization: audience, deputy and results', () => {
    expect(findingTheDoor().facts).toEqual({ first: 200, write: 403, stepped: 200, stray: 401 });
    expect(confusedDeputy().facts).toEqual({ askedFirst: true, askedAttack: false });
    expect(confusedDeputy().outcome.ok).toBe(false);
    expect(resultsForAReader().facts).toMatchObject({ before: 20, after: OPEN_ORDERS, cancelBefore: 'nothing', cancelAfter: 'cancelled' });
  });

  test('lab: the default fails, a designed server passes, and shortcuts do not', () => {
    expect(run({}).failed.length).toBeGreaterThan(2);
    expect(run(GOOD).failed).toEqual([]);
    expect(run({ ...GOOD, upstream: 'service-check' }).failed).toEqual([]);
    expect(run({ ...GOOD, page: 200 }).failed).toEqual(['list']);
    expect(run({ ...GOOD, page: 20 }).failed).toEqual(['list']);
    expect(run({ ...GOOD, page: 40 }).failed).toEqual(['tokens']);
    expect(run({ ...GOOD, results: 'raw' }).failed).toContain('list');
    expect(run({ ...GOOD, tools: 'mirror' }).failed).toContain('cancel');
    expect(run({ ...GOOD, tools: 'generic' }).failed).toEqual(['cancel']);
    expect(run({ ...GOOD, errors: 'internals' }).failed).toEqual(['cancel', 'leak']);
    expect(run({ ...GOOD, audience: 'none' }).failed).toEqual(['audience']);
    expect(run({ ...GOOD, upstream: 'service' }).failed).toEqual(['owner']);
    // Forwarding tokens and checking the audience exclude each other.
    expect(run({ ...GOOD, upstream: 'forward' }).trace.outcome.code).toBe('locked-out');
    expect(run({ ...GOOD, upstream: 'forward', audience: 'none' }).failed).toEqual(['audience']);
  });

  test('challenge: only the exact audience keeps the intruder out and the customers in', () => {
    const challenge = borrowedTokenChallenge;
    const solved = Object.fromEntries(challenge.fixes.map((fix) => [fix.id, challenge.attempt(fix.id).solved]));
    expect(solved).toEqual({ 'short-life': false, scope: false, 'block-client': false, 'audience-prefix': false, 'audience-exact': true });
    expect(challenge.symptom().facts).toEqual({ stolen: 3, lockedOut: 0 });
    expect(challenge.attempt('block-client').trace.facts).toEqual({ stolen: 0, lockedOut: 2 });
    const output = (id: string) => String(challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());
    expect(output('night')).toContain(WISHLIST);
    expect(output('day')).not.toContain(WISHLIST);
    expect(output('access')).not.toMatch(/ 40[13]/);
  });
});
