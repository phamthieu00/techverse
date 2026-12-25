import { describe, expect, test } from 'vitest';
import type { LabDefinition } from '@techverse/lab-engine';
import { CLIENT_SHARE, helloBytes, segments, SERVER_SHARE } from './hello';
import { sessionLab } from './session-lab';
import { sessionScenario } from './session-scenarios';
import { assess, openTicket, type SessionPolicy, VISITS } from './sessions';
import { CLIENTS, connect, silentHello, worldFor } from './silent-hello';

function run(definition: LabDefinition, config: Record<string, unknown>) {
  const defaults = Object.fromEntries(definition.params.map((param) => [param.id, param.default]));
  const merged = { ...defaults, ...config } as Parameters<LabDefinition['simulate']>[0];
  const trace = definition.simulate(merged);
  const checks = Object.fromEntries(definition.evaluate(trace, merged).map((check) => [check.id, check.passed]));
  return { trace, checks, passed: Object.values(checks).every(Boolean) };
}

const PASSING = { ticketKeys: 'shared', rotate: '12', lifetime: 24, pskMode: 'psk_dhe_ke', earlyData: 'safe', group: 'X25519MLKEM768' };
const POLICY: SessionPolicy = { ticketKeys: 'shared', rotateHours: 12, lifetimeHours: 24, pskMode: 'psk_dhe_ke', earlyData: 'safe', group: 'X25519MLKEM768' };

describe('keys and sessions', () => {
  test('key share sizes and segmentation', () => {
    expect(CLIENT_SHARE.X25519MLKEM768).toBe(1216);
    expect(SERVER_SHARE.X25519MLKEM768).toBe(1120);
    expect(helloBytes(480, ['X25519'])).toBe(516);
    expect(helloBytes(480, ['X25519MLKEM768', 'X25519'])).toBe(1736);
    expect(segments(1736, 1448)).toEqual([1448, 288]);
    expect(segments(516, 1448)).toEqual([516]);
  });

  test('a ticket opens only with a live key on the right server', () => {
    const visit = { issued: 10, gap: 8, otherServer: true, method: 'GET' } as const;
    expect(openTicket(POLICY, visit)).toBeNull();
    expect(openTicket({ ...POLICY, ticketKeys: 'per-server' }, visit)).toBe('unknown-key');
    expect(openTicket({ ...POLICY, rotateHours: 1 }, visit)).toBe('key-rotated');
    expect(openTicket({ ...POLICY, lifetimeHours: 6 }, visit)).toBe('expired');
    expect(assess({ ...POLICY, rotateHours: 0 }).exposedHours).toBe(720);
    expect(VISITS.filter((item) => item.method === 'POST')).toHaveLength(2);
  });

  test('visualization outcomes', () => {
    expect(sessionScenario('full').outcome).toMatchObject({ ok: true, code: 'established' });
    expect(sessionScenario('resumed').outcome).toMatchObject({ ok: true, code: 'resumed' });
    const replay = sessionScenario('replay');
    expect(replay.outcome).toMatchObject({ ok: false, code: 'replayed' });
    expect(replay.facts?.orders).toBe(2);
  });

  test('lab: the defaults fail, the sound configuration passes', () => {
    expect(run(sessionLab, {}).passed).toBe(false);
    expect(run(sessionLab, PASSING).checks).toEqual({ resumed: true, early: true, 'no-replay': true, secrecy: true, harvest: true });
  });

  test('lab: each shortcut fails for its own reason', () => {
    expect(run(sessionLab, { ...PASSING, earlyData: 'all' }).checks).toMatchObject({ early: true, 'no-replay': false });
    expect(run(sessionLab, { ...PASSING, rotate: '0', lifetime: 168 }).checks).toMatchObject({ resumed: true, secrecy: false });
    expect(run(sessionLab, { ...PASSING, rotate: '24' }).checks.secrecy).toBe(false);
    expect(run(sessionLab, { ...PASSING, rotate: '1' }).checks.resumed).toBe(false);
    expect(run(sessionLab, { ...PASSING, rotate: '6' }).checks.resumed).toBe(false);
    expect(run(sessionLab, { ...PASSING, ticketKeys: 'per-server' }).checks.resumed).toBe(false);
    expect(run(sessionLab, { ...PASSING, pskMode: 'psk_ke' }).checks.secrecy).toBe(false);
    expect(run(sessionLab, { ...PASSING, earlyData: 'off' }).checks).toMatchObject({ resumed: true, early: false });
    expect(run(sessionLab, { ...PASSING, group: 'X25519' }).checks.harvest).toBe(false);
  });

  test('challenge: only reading the whole record serves every client', () => {
    expect(silentHello.symptom().facts).toEqual({ failing: 44 });
    expect(Object.fromEntries(silentHello.fixes.map((fix) => [fix.id, silentHello.attempt(fix.id).trace.facts?.failing]))).toEqual({ timeout: 44, 'origin-groups': 44, 'mss-clamp': 44, 'browser-policy': 38, 'read-record': 0 });
    expect(CLIENTS.map((client) => connect(worldFor('read-record'), client).group)).toEqual(['X25519MLKEM768', 'X25519MLKEM768', 'X25519', 'secp256r1']);
    const output = (id: string) => String(silentHello.diagnostics.find((item) => item.id === id)?.run());
    expect(output('openssl-gate')).toContain('Negotiated TLS1.3 group: X25519\n');
    expect(output('openssl-gate')).toContain('read 0 bytes and written 1510 bytes');
    expect(output('openssl-origin')).toContain('Negotiated TLS1.3 group: X25519MLKEM768');
    expect(output('tcpdump')).toContain('seq 1449:1737, ack 1, length 288');
    expect(output('log')).toContain('read=1448 sni=- err="unexpected EOF"');
  });
});
