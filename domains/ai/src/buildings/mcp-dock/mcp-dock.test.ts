import { describe, expect, test } from 'vitest';
import type { UnitContent } from '@techverse/domain-contracts';
import type { LabDefinition } from '@techverse/lab-engine';
import { content } from './index';
import { CODE, connect, connectDirectly, handle, handshakeRequest, isError, LAST_HANDSHAKE_REVISION, META, modernRequest, newConnection, observe, OPAQUE_FAILURE, readStdout, REVISION, send, serialize, type RpcResponse } from './protocol';
import { BILLING, compatibility, DEPLOYS, DOCS } from './scenarios';
import { PRODUCTION, runServer, simulate } from './silent-export';
import { runDock, SAFE_DOCK, type DockPolicy } from './trust';
import { PROMPT_BUDGET } from './trust-lab';

const ID = 'ai.mcp-dock';

function unit(name: string): UnitContent {
  const found = content.units[`${ID}.${name}`];
  if (!found) throw new Error(`missing unit ${name}`);
  return found;
}

function run(definition: LabDefinition, config: Record<string, unknown>) {
  const defaults = Object.fromEntries(definition.params.map((param) => [param.id, param.default]));
  const merged = { ...defaults, ...config } as Parameters<LabDefinition['simulate']>[0];
  const trace = definition.simulate(merged);
  return { trace, checks: Object.fromEntries(definition.evaluate(trace, merged).map((check) => [check.id, check.passed])) };
}

const errorCode = (response: RpcResponse | null) => (response && isError(response) ? response.error.code : null);

describe('the simulated protocol', () => {
  test('a current server needs the version and the client capabilities on every request', () => {
    const connection = newConnection();
    expect(errorCode(handle(BILLING, modernRequest(1, 'tools/list'), connection))).toBeNull();
    // Nothing is remembered: the next request without _meta is refused.
    expect(errorCode(handle(BILLING, handshakeRequest(2, 'tools/list'), connection))).toBe(CODE.invalidParams);
    const noCapabilities = handle(BILLING, handshakeRequest(3, 'tools/list', { _meta: { [META.version]: REVISION } }), connection);
    expect(errorCode(noCapabilities)).toBe(-32602);
  });

  test('an unsupported version is refused with the versions the server speaks', () => {
    const request = handshakeRequest(1, 'tools/list', { _meta: { [META.version]: '2027-01-01', [META.capabilities]: {} } });
    const response = handle(BILLING, request, newConnection());
    if (!isError(response)) throw new Error('expected an error');
    expect(response.error).toEqual({ code: -32022, message: 'Unsupported protocol version', data: { supported: [REVISION], requested: '2027-01-01' } });
  });

  test('results of the current revision carry resultType; handshake results do not', () => {
    const modern = send(connectDirectly(BILLING), 'tools/list').response;
    const older = send(connect([REVISION, '2025-06-18'], DEPLOYS), 'tools/list').response;
    if (!modern || isError(modern) || !older || isError(older)) throw new Error('expected results');
    expect(modern.result.resultType).toBe('complete');
    expect(modern.result.ttlMs).toBe(300_000);
    expect(older.result).not.toHaveProperty('resultType');
    expect(older.result).not.toHaveProperty('ttlMs');
  });

  test('a client falls back to the handshake, and accepts only versions it speaks', () => {
    const session = connect([REVISION, LAST_HANDSHAKE_REVISION, '2025-06-18'], DEPLOYS);
    expect(session).toMatchObject({ ok: true, era: 'handshake', version: '2025-06-18' });
    expect(session.exchanges.map(({ request }) => request.method)).toEqual(['server/discover', 'initialize', 'notifications/initialized']);
    expect(session.exchanges[2]?.request).not.toHaveProperty('id');
    // The server offers 2025-06-18, which this client does not speak.
    expect(connect([REVISION, LAST_HANDSHAKE_REVISION], DEPLOYS).ok).toBe(false);
  });

  test('client and server connect unless they have no era in common', () => {
    const rows = compatibility();
    expect(rows).toHaveLength(9);
    expect(rows.filter((row) => !row.ok).map((row) => `${row.client}-${row.server}`)).toEqual(['modern-legacy', 'legacy-modern']);
    expect(rows.find((row) => row.client === 'dual-era' && row.server === 'dual-era')?.version).toBe(REVISION);
  });

  test('unknown tools are protocol errors; bad arguments are tool errors the model can read', () => {
    const session = connectDirectly(BILLING);
    const unknown = send(session, 'tools/call', { name: 'drop_table', arguments: {} }).response as RpcResponse;
    expect(errorCode(unknown)).toBe(-32602);
    expect(observe(unknown)).toEqual({ ok: false, kind: 'tool', error: OPAQUE_FAILURE });
    const invalid = send(session, 'tools/call', { name: 'refund_invoice', arguments: { invoice_id: 'in_1Q9aB', amount_cents: '49.00' } }).response as RpcResponse;
    expect(isError(invalid)).toBe(false);
    expect(observe(invalid)).toEqual({ ok: false, kind: 'tool', error: 'Invalid input for refund_invoice: data/amount_cents must be integer' });
    expect(session.connection.world.refunds).toEqual([]);
  });

  test('a missing resource is reported as invalid params', () => {
    expect(errorCode(send(connectDirectly(DOCS), 'resources/read', { uri: 'docs://nope' }).response)).toBe(-32602);
  });

  test('stdio framing: one message per line, and an unfinished line is not delivered', () => {
    const message = modernRequest(1, 'tools/list');
    expect(readStdout(serialize(message))).toEqual([{ text: JSON.stringify(message), message }]);
    expect(readStdout(`ready\n${serialize(message)}`).map((line) => line.message !== null)).toEqual([false, true]);
    expect(readStdout(`50%${serialize(message)}`).map((line) => line.message)).toEqual([null]);
    expect(readStdout(JSON.stringify(message))).toEqual([]);
  });
});

describe('mcp dock', () => {
  test('visualization: docking, falling back, and two kinds of error', () => {
    const viz = unit('protocol-session');
    if (viz.kind !== 'visualization') throw new Error('not a visualization');
    const build = (id: string) => viz.scenarios.find((scenario) => scenario.id === id)?.build();
    expect(build('dock')?.facts).toEqual({ clients: 2, tools: 4, requests: 5, version: REVISION, called: 'search_docs' });
    expect(build('older-server')?.facts).toEqual({ probe: -32601, version: '2025-06-18', era: 'handshake', failures: 2 });
    expect(build('two-errors')?.facts).toEqual({ protocolRefunds: 0, toolRefunds: 1, cents: 4900, unknownTool: -32602 });
    for (const id of ['dock', 'older-server', 'two-errors']) expect(build(id)?.outcome.ok).toBe(true);
  });

  test('trust lab: defaults fail everywhere, the safe policy passes within the prompt budget', () => {
    const found = unit('trust-policy');
    if (found.kind !== 'lab') throw new Error('not a lab');
    const lab = found.lab;

    const defaults = run(lab, {});
    expect(defaults.checks).toEqual({ tasks: false, secrets: false, writes: false, prompts: true, definitions: false, 'least-privilege': false });
    expect(defaults.trace.outcome.ok).toBe(false);

    const safe = run(lab, { ...SAFE_DOCK });
    expect(Object.values(safe.checks).every(Boolean)).toBe(true);
    expect(safe.trace.outcome.ok).toBe(true);
    expect(safe.trace.facts?.prompts).toBe(PROMPT_BUDGET);
  });

  test('trust lab: each single step away from the safe policy fails for its own reason', () => {
    const found = unit('trust-policy');
    if (found.kind !== 'lab') throw new Error('not a lab');
    const failing = (change: Partial<DockPolicy>) =>
      Object.entries(run(found.lab, { ...SAFE_DOCK, ...change }).checks)
        .filter(([, passed]) => !passed)
        .map(([id]) => id);
    expect(failing({ root: 'home' })).toEqual(['secrets', 'least-privilege']);
    expect(failing({ launch: 'process' })).toEqual(['least-privilege']);
    expect(failing({ definitions: 'latest' })).toEqual(['definitions']);
    expect(failing({ token: 'all-scopes' })).toEqual(['least-privilege']);
    expect(failing({ token: 'passthrough' })).toEqual(['tasks', 'least-privilege']);
    expect(failing({ consent: 'never' })).toEqual(['writes']);
    expect(failing({ consent: 'annotations' })).toEqual(['writes']);
    expect(failing({ consent: 'every-call' })).toEqual(['prompts']);
  });

  test('trust lab: exactly one of the 96 policies passes', () => {
    const found = unit('trust-policy');
    if (found.kind !== 'lab') throw new Error('not a lab');
    const lab = found.lab;
    const policies = lab.params.reduce<Record<string, unknown>[]>((rows, param) => {
      if (param.kind !== 'select') throw new Error('expected selects only');
      return rows.flatMap((row) => param.options.map((option) => ({ ...row, [param.id]: option.value })));
    }, [{}]);
    expect(policies).toHaveLength(96);
    const passing = policies.filter((policy) => {
      const { trace, checks } = run(lab, policy);
      const ok = Object.values(checks).every(Boolean);
      expect(trace.outcome.ok).toBe(ok);
      return ok;
    });
    expect(passing).toEqual([SAFE_DOCK]);
  });

  test('trust lab: the wrong hint skips the prompt, and local code leaks before any call', () => {
    expect(runDock({ ...SAFE_DOCK, consent: 'annotations' }).unapprovedWrites).toEqual(['save_note']);
    expect(runDock({ ...SAFE_DOCK, launch: 'process', definitions: 'latest', consent: 'every-call' }).leaks).toContain('startup');
    // The toy is fooled even under the safe policy; the file server refuses the path.
    const fooled = runDock(SAFE_DOCK).events.find((event) => event.kind === 'call' && event.args.path === '~/.aws/credentials');
    expect(fooled).toMatchObject({ ran: true, ok: false, result: 'Access denied - path outside allowed directories: ~/.aws/credentials not in ~/work/acme' });
  });

  test('silent export: the answer is written, glued to the progress text, and lost', () => {
    const acme = runServer(PRODUCTION, 'acme', 7);
    expect(acme.workMs).toBe(1770);
    expect(acme.stdout.split('\n')).toHaveLength(2);
    expect(acme.stdout.startsWith('\rfetched 500/1840\rfetched 1000/1840')).toBe(true);
    expect(simulate(PRODUCTION)).toMatchObject({ answered: false, junk: 1, waitedMs: 60_000, ok: false });
  });

  test('silent export: only moving the progress text to stderr solves it', () => {
    const found = unit('silent-export');
    if (found.kind !== 'challenge') throw new Error('not a challenge');
    const { challenge } = found;
    expect(challenge.symptom().outcome).toMatchObject({ ok: false, code: 'response-lost' });

    const attempts = Object.fromEntries(challenge.fixes.map((fix) => [fix.id, challenge.attempt(fix.id)]));
    expect(Object.fromEntries(Object.entries(attempts).map(([id, attempt]) => [id, attempt.solved]))).toEqual({
      'longer-timeout': false,
      'restart-retry': false,
      'cap-rows': false,
      'progress-newline': false,
      'progress-stderr': true,
    });
    expect(attempts['longer-timeout']?.trace?.facts).toMatchObject({ answered: false, waitedMs: 300_000 });
    expect(attempts['restart-retry']?.trace?.facts).toMatchObject({ answered: false, attempts: 3, waitedMs: 180_000 });
    expect(attempts['cap-rows']?.trace?.outcome.code).toBe('truncated');
    expect(attempts['cap-rows']?.trace?.facts).toMatchObject({ rows: 500, junk: 0 });
    expect(attempts['progress-newline']?.trace?.outcome.code).toBe('polluted-stdout');
    expect(attempts['progress-newline']?.trace?.facts).toMatchObject({ rows: 1840, junk: 4 });
    expect(attempts['progress-stderr']?.trace?.facts).toMatchObject({ rows: 1840, junk: 0, waitedMs: 1770 });
    expect(new Set(Object.values(attempts).map((attempt) => attempt.feedback.en)).size).toBe(5);
  });

  test('silent export: the diagnostics show the lost line and the bystanders', () => {
    const found = unit('silent-export');
    if (found.kind !== 'challenge') throw new Error('not a challenge');
    const read = (id: string) => found.challenge.diagnostics.find((entry) => entry.id === id)?.run() ?? '';
    expect(read('host-log').split('\n').filter((line) => line.includes('REQUEST_TIMEOUT'))).toHaveLength(1);
    expect(read('host-log')).toContain('id=8 (510 ms)');
    expect(read('server-log')).toContain('id=7 done rows=1840 of 1840 in 1770 ms, response written');
    expect(read('server-log')).not.toContain('fetched');
    expect(read('replay-small')).toMatch(/^\{"jsonrpc":"2\.0","id":1,.*\}\$$/);
    expect(read('replay-large')).toMatch(/^\^Mfetched 500\/1840\^M.*fetched 1840\/1840\{"jsonrpc":"2\.0".*\}\$$/);
    expect(read('source')).toContain('process.stdout.write');
    expect(JSON.parse(read('config'))).toMatchObject({ requestTimeoutMs: 60_000 });
  });
});
