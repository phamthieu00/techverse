import { describe, expect, test } from 'vitest';
import { defaultLabConfig, type LabConfig } from '@techverse/lab-engine';
import { content } from './index';
import { firewallLab } from './firewall-lab';
import { acceptScenario, familyScenario, reloadScenario } from './firewall-scenarios';
import { accept, decide, load, ruleText, within, type Command, type Packet, type Table } from './nft';
import { publishedPort } from './published-challenge';

const syn = (dport: number, patch: Partial<Packet> = {}): Packet => ({ version: 4, iif: 'eth0', saddr: '203.0.113.50', proto: 'tcp', dport, state: 'new', ...patch });
const table = (priority: number, policy: 'accept' | 'drop', ...ports: number[]): Table => ({ family: 'inet', name: `t${priority}`, chains: [{ name: 'input', hook: 'input', priority, policy, rules: ports.length ? [accept(...ports)] : [] }] });

describe('nftables model', () => {
  test('prefixes', () => {
    expect(within('10.0.9.4', '10.0.9.0/24')).toBe(true);
    expect(within('10.0.10.4', '10.0.9.0/24')).toBe(false);
    expect(within('2001:db8:9::4', '2001:db8:9::/48')).toBe(true);
    expect(within('10.0.9.4', '2001:db8:9::/48')).toBe(false);
  });

  test('accept ends one chain, drop ends everything', () => {
    expect(decide([table(0, 'drop', 443), table(10, 'accept')], 'input', syn(443)).log).toHaveLength(2);
    expect(decide([table(10, 'drop'), table(0, 'drop', 443)], 'input', syn(443)).verdict).toBe('drop');
    expect(decide([table(-10, 'drop'), table(0, 'accept', 443)], 'input', syn(443)).log).toHaveLength(1);
  });

  test('a table of the family ip does not see IPv6', () => {
    expect(decide([{ ...table(0, 'drop'), family: 'ip' }], 'input', syn(22, { version: 6, saddr: '2001:db8:bad::50' }))).toMatchObject({ verdict: 'accept', log: [] });
  });

  test('a transaction with an error changes nothing, a script stops nowhere', () => {
    const commands: Command[] = [{ text: 'flush ruleset', apply: () => [] }, { text: 'typo' }, { text: 'add', apply: (tables) => [...tables, table(0, 'drop')] }];
    const before = [table(0, 'drop', 22)];
    expect(load(before, commands, 'transaction')).toBe(before);
    expect(load(before, commands, 'script')).toEqual([table(0, 'drop')]);
  });

  test('rules are printed the way nft prints them', () => {
    expect(ruleText({ match: [{ on: 'iifname', name: 'eth0' }, { on: 'saddr', prefix: '10.0.9.0/24', not: true }, { on: 'original-dport', port: 8081 }], counter: true, verdict: 'drop' }, 3)).toBe('iifname "eth0" ip saddr != 10.0.9.0/24 ct direction original ct original proto-dst 8081 counter packets 3 bytes 180 drop');
  });
});

describe('firewall-surprises', () => {
  test('outcomes', () => {
    expect(familyScenario()).toMatchObject({ outcome: { ok: false, code: 'ipv6-was-open' }, facts: { closed: true } });
    expect(acceptScenario().outcome.ok).toBe(true);
    expect(reloadScenario('script')).toMatchObject({ outcome: { ok: false, code: 'locked-out' } });
    expect(reloadScenario('transaction')).toMatchObject({ outcome: { ok: true, code: 'unchanged' } });
  });
});

describe('close-the-host lab', () => {
  const run = (config: Partial<LabConfig>) => {
    const merged = { ...defaultLabConfig(firewallLab), ...config } as LabConfig;
    const trace = firewallLab.simulate(merged);
    const checks = firewallLab.evaluate(trace, merged);
    expect(checks.every((check) => check.passed)).toBe(trace.outcome.ok);
    return checks.filter((check) => !check.passed).map((check) => check.id);
  };
  const GOOD: Partial<LabConfig> = { family: 'inet', policy: 'drop', established: true, loopback: true, icmp: 'nd', ssh: 'admin' };

  test('the solution passes and the default does not', () => {
    expect(run(GOOD)).toEqual([]);
    expect(run({})).toEqual(['closed4', 'closed6']);
  });

  test('each omission breaks something else', () => {
    expect(run({ ...GOOD, family: 'ip' })).toEqual(['closed6']);
    expect(run({ ...GOOD, icmp: 'echo' })).toEqual(['customers']);
    expect(run({ ...GOOD, established: false })).toEqual(['own']);
    expect(run({ ...GOOD, loopback: false })).toEqual(['own']);
    expect(run({ ...GOOD, ssh: 'none' })).toEqual(['admin']);
    expect(run({ ...GOOD, ssh: 'any' })).toEqual(['closed4', 'closed6']);
    expect(run({ family: 'inet', policy: 'drop', ssh: 'none' })).toEqual(['customers', 'admin', 'own']);
  });
});

describe('published-port challenge', () => {
  const output = (id: string) => String(publishedPort.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());

  test('diagnostics follow from the model', () => {
    expect(output('curl')).toMatch(/200$/);
    expect(output('input')).toContain('tcp dport 8081 counter packets 0 bytes 0 drop');
    expect(output('trace')).toContain('dnat to 172.17.0.3:8080');
    expect(output('trace')).not.toContain('inet filter input');
    expect(output('conntrack')).toContain('dport=8081 src=172.17.0.3');
  });

  test('only the original port in the forward hook solves it', () => {
    expect(publishedPort.symptom().outcome).toMatchObject({ ok: false, code: 'exposed' });
    expect(Object.fromEntries(publishedPort.fixes.map((fix) => [fix.id, publishedPort.attempt(fix.id).trace.outcome.code]))).toEqual({ 'input-first': 'exposed', 'forward-8081': 'exposed', original: 'closed', 'forward-8080': 'shop-down', 'forward-policy': 'shop-down' });
    expect(publishedPort.fixes.filter((fix) => publishedPort.attempt(fix.id).solved).map((fix) => fix.id)).toEqual(['original']);
  });

  test('the units are wired', () => {
    for (const slug of ['nftables-on-a-host', 'firewall-surprises', 'close-the-host', 'published-anyway']) expect(content.units[`linux.network-barracks.${slug}`]).toBeDefined();
  });
});
