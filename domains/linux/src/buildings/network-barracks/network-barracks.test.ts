import { describe, expect, test } from 'vitest';
import type { UnitContent } from '@techverse/domain-contracts';
import { localize } from '@techverse/i18n';
import { defaultLabConfig, type Label, type LabConfig, type LabDefinition } from '@techverse/lab-engine';
import { BACKLOG, playBurst, SOMAXCONN, WORKERS } from './accept-queue-lab';
import { content } from './index';
import { bindConflict, dig, findListener, getentHosts, listenRow, lookup, nstat, RESOLVED_STUB, ssTable, type Listener } from './net';
import { applyFix, brokenHost, playLoad, portCount, RATE_BEFORE, RATE_NOW, RATE_PEAK, sustainable } from './ports-challenge';
import { CLEANED, STALE } from './scenarios';

const ID = 'linux.network-barracks';

function unit(name: string): UnitContent {
  const found = content.units[`${ID}.${name}`];
  if (!found) throw new Error(`missing unit ${name}`);
  return found;
}

const socket = (addr: string, port = 8080, v6only = false): Listener => ({ addr, port, v6only, backlog: 128, name: 'api', pid: 10, fd: 3 });

describe('host network model', () => {
  test('a SYN is delivered to a listener on that address or on a wildcard of the right family', () => {
    expect(findListener([socket('127.0.0.1')], '10.0.1.20', 8080)).toBeUndefined();
    expect(findListener([socket('0.0.0.0')], '10.0.1.20', 8080)).toBeDefined();
    expect(findListener([socket('0.0.0.0')], '2001:db8::1', 8080)).toBeUndefined();
    expect(findListener([socket('::')], '10.0.1.20', 8080)).toBeDefined();
    expect(findListener([socket('::', 8080, true)], '10.0.1.20', 8080)).toBeUndefined();
    // The most specific socket wins over a wildcard.
    expect(findListener([socket('0.0.0.0'), socket('10.0.1.20')], '10.0.1.20', 8080)?.addr).toBe('10.0.1.20');
  });

  test('bind() conflicts follow the kernel: overlap on the same port is EADDRINUSE', () => {
    expect(bindConflict([socket('127.0.0.1')], socket('0.0.0.0'))).toBeDefined();
    expect(bindConflict([socket('::')], socket('127.0.0.1'))).toBeDefined();
    expect(bindConflict([socket('::', 22, true)], socket('0.0.0.0', 22))).toBeUndefined();
    expect(bindConflict([socket('127.0.0.1')], socket('10.0.1.20'))).toBeUndefined();
    expect(bindConflict([socket('127.0.0.1')], socket('0.0.0.0', 9090))).toBeUndefined();
  });

  test('ss and nstat print the way iproute2 does', () => {
    expect(ssTable([listenRow(socket('0.0.0.0', 22)), listenRow(socket('::', 22, true)), listenRow(socket('::'), 4)])).toEqual([
      'State  Recv-Q Send-Q Local Address:Port Peer Address:Port Process',
      'LISTEN 0      128          0.0.0.0:22        0.0.0.0:*    users:(("api",pid=10,fd=3))',
      'LISTEN 0      128             [::]:22           [::]:*    users:(("api",pid=10,fd=3))',
      'LISTEN 4      128                *:8080            *:*    users:(("api",pid=10,fd=3))',
    ]);
    expect(nstat([['TcpExtListenOverflows', 3]])).toEqual(['#kernel', 'TcpExtListenOverflows           3                  0.0']);
  });

  test('getent follows nsswitch.conf, dig does not, and the resolved stub reads /etc/hosts', () => {
    expect(lookup(STALE, 'db.internal')).toEqual({ addr: '10.0.2.15', source: 'files' });
    expect(dig(STALE, 'db.internal')).toBe('10.0.2.16');
    expect(dig({ ...STALE, nameserver: RESOLVED_STUB }, 'db.internal')).toBe('10.0.2.15');
    expect(dig({ ...STALE, nameserver: RESOLVED_STUB }, 'db.internal', '10.0.0.2')).toBe('10.0.2.16');
    expect(getentHosts(STALE, 'db.internal')).toEqual(['10.0.2.15       db.internal db']);
    expect(getentHosts(CLEANED, 'db.internal')).toEqual(['10.0.2.16       db.internal']);
    expect(getentHosts(STALE, 'nope.internal')).toEqual([]);
  });
});

describe('network barracks: visualization', () => {
  test('scenarios compute their facts', () => {
    const viz = unit('sockets-and-names');
    if (viz.kind !== 'visualization') throw new Error('not a visualization');
    const traces = Object.fromEntries(viz.scenarios.map((scenario) => [scenario.id, scenario.build()]));
    expect(traces.bind?.facts).toEqual({ localhost: true, lanBefore: false, rebind: 'EADDRINUSE', lanAfter: true });
    expect(traces.close?.facts).toEqual({ timeWaitSeconds: 60, minutesToEmfile: 168, leaked: 1008 });
    expect(traces.names?.facts).toEqual({ dig: '10.0.2.16', getent: '10.0.2.15', source: 'files', digViaStub: '10.0.2.15' });
  });

  test('the bind matrix: loopback, one address, any IPv4, dual-stack, IPv6 only', () => {
    const viz = unit('sockets-and-names');
    if (viz.kind !== 'visualization') throw new Error('not a visualization');
    const panels = viz.scenarios.find((scenario) => scenario.id === 'bind')?.build().steps.flatMap((step) => step.state ?? []);
    const rows = (panels?.find((panel) => panel.id === 'bind-matrix')?.rows ?? []) as Label[][];
    expect(rows.map((row) => row.map((cell) => localize(cell, 'en')))).toEqual([
      ['127.0.0.1:8080', 'accept', 'RST', 'RST'],
      ['10.0.1.20:8080', 'RST', 'accept', 'RST'],
      ['0.0.0.0:8080', 'accept', 'accept', 'RST'],
      ['*:8080', 'accept', 'accept', 'accept'],
      ['[::]:8080', 'RST', 'RST', 'accept'],
    ]);
  });
});

describe('network barracks: accept queue lab', () => {
  const found = unit('accept-queue');
  if (found.kind !== 'lab') throw new Error('not a lab');
  const lab: LabDefinition = found.lab;
  const run = (config: Partial<LabConfig>) => {
    const merged = { ...defaultLabConfig(lab), ...config } as LabConfig;
    const trace = lab.simulate(merged);
    return { trace, ok: trace.outcome.ok, checks: Object.fromEntries(lab.evaluate(trace, merged).map((check) => [check.id, check.passed])) };
  };

  test('defaults fail: somaxconn caps the backlog and the queue overflows', () => {
    const { ok, trace, checks } = run({});
    expect(ok).toBe(false);
    // The queue holds one more than its limit, because the kernel tests len > limit.
    expect(trace.facts).toMatchObject({ limit: 128, peak: 129, neverConnected: 522 });
    expect(checks).toEqual({ 'no-overflow': false, 'all-served': false, 'no-waste': true });
  });

  test('raising only one of the two limits changes nothing', () => {
    expect(run({ backlog: '2048' }).trace.facts).toEqual(run({}).trace.facts);
    expect(run({ somaxconn: '4096', backlog: '128' }).trace.facts).toEqual(run({}).trace.facts);
  });

  test('a long queue without capacity turns drops into useless work', () => {
    const { ok, trace, checks } = run({ somaxconn: '4096', backlog: '2048' });
    expect(ok).toBe(false);
    expect(trace.facts).toMatchObject({ drops: 0, late: 260, wastedMs: 10_400 });
    expect(checks).toEqual({ 'no-overflow': true, 'all-served': false, 'no-waste': false });
  });

  test('more workers alone still drop connections', () => {
    expect(run({ workers: '32' }).checks).toMatchObject({ 'no-overflow': false, 'all-served': false });
    // 511 is nearly enough: everyone is served, but some only after a retransmission.
    expect(run({ somaxconn: '4096', workers: '32' }).checks).toEqual({ 'no-overflow': false, 'all-served': true, 'no-waste': true });
  });

  test('exactly the configurations with both limits raised and enough workers pass', () => {
    const passing: string[] = [];
    for (const somaxconn of SOMAXCONN) for (const backlog of BACKLOG) for (const workers of WORKERS) if (run({ somaxconn, backlog, workers }).ok) passing.push(`${somaxconn} ${backlog} ${workers}`);
    expect(passing).toEqual(['1024 2048 16', '1024 2048 32', '4096 2048 16', '4096 2048 32']);
  });

  test('every till is accounted for', () => {
    for (const workers of WORKERS) {
      const burst = playBurst({ somaxconn: 1024, backlog: 511, workers: Number(workers) });
      expect(burst.served + burst.late + burst.neverConnected).toBe(900);
    }
  });
});

describe('network barracks: out-of-ports challenge', () => {
  const found = unit('out-of-ports');
  if (found.kind !== 'challenge') throw new Error('not a challenge');
  const challenge = found.challenge;
  const output = (id: string) => String(challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());

  test('28232 ports for 60 s sustain 470 connections a second', () => {
    expect(portCount(brokenHost())).toBe(28_232);
    expect(sustainable(brokenHost())).toBe(470);
    expect(playLoad(brokenHost(), RATE_BEFORE, RATE_BEFORE).failed).toBe(0);
    const sale = playLoad(brokenHost(), RATE_BEFORE, RATE_NOW);
    expect(sale.firstError).toBe(22);
    expect(sale.timeWait).toBe(28_232);
  });

  test('diagnostics are computed from the host', () => {
    expect(output('log')).toContain('[Errno 99] Cannot assign requested address');
    expect(output('log').split('\n')[1]).toBe(String(playLoad(brokenHost(), RATE_BEFORE, RATE_NOW).failed));
    expect(output('cross-check').split('\n').filter((line) => /^\d{3}$/.test(line))).toEqual(['000', '200', '200']);
    expect(output('summary')).toContain('timewait 28232)');
    expect(output('time-wait').split('\n')[1]).toBe('  28232 10.0.2.30:8080');
    expect(output('sysctl')).toContain('net.ipv4.ip_local_port_range = 32768\t60999');
    expect(output('fds').split('\n').slice(1, 6)).toEqual(['11', '17', '17', '17', '17']);
    expect(output('code')).toContain('requests.get(');
  });

  test('only a session that outlives the request solves it', () => {
    const solved = Object.fromEntries(challenge.fixes.map((fix) => [fix.id, challenge.attempt(fix.id).solved]));
    expect(solved).toEqual({ 'fin-timeout': false, 'port-range': false, nofile: false, 'session-per-request': false, 'shared-session': true });
  });

  test('the wider port range holds now and fails at the peak', () => {
    const wide = applyFix('port-range', brokenHost());
    expect(sustainable(wide)).toBe(1075);
    expect(sustainable(wide)).toBeLessThan(RATE_PEAK);
    expect(challenge.attempt('port-range').trace.facts).toMatchObject({ failedNow: 0 });
    expect(Number(challenge.attempt('port-range').trace.facts?.failedPeak)).toBeGreaterThan(0);
  });
});
