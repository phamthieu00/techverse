import { describe, expect, test } from 'vitest';
import type { LabDefinition } from '@techverse/lab-engine';
import type { UnitContent } from '@techverse/domain-contracts';
import { createHost, LAN, ruleSpec, type HostConfig } from './host';
import { content } from './index';
import { bench, BENCH, FORWARD_LOCAL, FORWARD_OUT, FORWARD_PUBLISHED, FORWARD_REPLIES, MASQUERADE, OUTSIDE, PUBLISH } from './scenarios';
import { worldFor } from './silent-sandboxes';

const ID = 'networking.linux-networking-workshop';

function unit(name: string): UnitContent {
  const found = content.units[`${ID}.${name}`];
  if (!found) throw new Error(`missing unit ${name}`);
  return found;
}

function run(definition: LabDefinition, config: Record<string, unknown>) {
  const defaults = Object.fromEntries(definition.params.map((param) => [param.id, param.default]));
  const merged = { ...defaults, ...config } as Parameters<LabDefinition['simulate']>[0];
  const trace = definition.simulate(merged);
  const checks = Object.fromEntries(definition.evaluate(trace, merged).map((check) => [check.id, check.passed]));
  return { trace, checks, passed: Object.values(checks).every(Boolean) };
}

const host = (overrides: Partial<HostConfig> = {}) => createHost(bench(overrides), OUTSIDE);
const seen = (sim: ReturnType<typeof host>) => sim.capture.map((line) => `${line.iface} ${line.dir} ${line.pkt.src}>${line.pkt.dst}`);

describe('linux networking workshop: the host model', () => {
  test('a frame between two ports is switched: no forwarding, no FORWARD chain, not visible on br0', () => {
    const sim = host({ ipForward: false, forward: [] });
    expect(sim.ping('web', BENCH.app).ok).toBe(true);
    expect(seen(sim)).toEqual([`veth-web P ${BENCH.web}>${BENCH.app}`, `veth-app Out ${BENCH.web}>${BENCH.app}`, `veth-app P ${BENCH.app}>${BENCH.web}`, `veth-web Out ${BENCH.app}>${BENCH.web}`]);
    expect(sim.fdb()).toEqual([['02:00:0a:42:00:0b', 'veth-web'], ['02:00:0a:42:00:0c', 'veth-app']]);
    expect(sim.policyCounter().packets).toBe(0);
  });

  test('br_netfilter sends the same frame through FORWARD with br0 as both interfaces', () => {
    const blocked = host({ bridgeNf: true });
    const probe = blocked.ping('web', BENCH.app);
    expect(probe).toMatchObject({ ok: false, reached: false });
    expect(probe.drop).toMatchObject({ reason: 'forward', in: 'br0', out: 'br0', rule: '-P FORWARD DROP', bridged: true, lastSeen: 'veth-web' });
    // ARP is not IP: the neighbour resolves although the ping is dropped.
    expect(blocked.neighbours('web')).toEqual([{ ip: BENCH.app, mac: '02:00:0a:42:00:0c' }]);
    expect(host({ bridgeNf: true, forward: [FORWARD_LOCAL] }).ping('web', BENCH.app).ok).toBe(true);
  });

  test('outbound: masqueraded in POSTROUTING, un-masqueraded for the reply, nat counts one packet per connection', () => {
    const sim = host();
    const probe = sim.connect('web', OUTSIDE.ip, OUTSIDE.port);
    expect(probe).toMatchObject({ ok: true, sent: 1 });
    expect(seen(sim).slice(0, 6)).toEqual([
      `veth-web P ${BENCH.web}>${OUTSIDE.ip}`,
      `br0 In ${BENCH.web}>${OUTSIDE.ip}`,
      `eth0 Out ${LAN.host}>${OUTSIDE.ip}`,
      `eth0 In ${OUTSIDE.ip}>${LAN.host}`,
      `br0 Out ${OUTSIDE.ip}>${BENCH.web}`,
      `veth-web Out ${OUTSIDE.ip}>${BENCH.web}`,
    ]);
    expect(sim.counter(MASQUERADE)).toEqual({ packets: 1, bytes: 60 });
    // SYN and ACK.
    expect(sim.counter(FORWARD_OUT)).toEqual({ packets: 2, bytes: 112 });
    expect(sim.counter(FORWARD_REPLIES).packets).toBe(1);
  });

  test('every way to lose a packet leaves it on a different interface', () => {
    const outbound = (overrides: Partial<HostConfig>) => {
      const { drop, reached } = host(overrides).connect('web', OUTSIDE.ip, OUTSIDE.port);
      return [drop?.reason, drop?.lastSeen, reached];
    };
    const unplugged = bench().namespaces.map((ns) => ({ ...ns, attached: false }));
    const noRoute = bench().namespaces.map((ns) => ({ ...ns, gateway: null }));
    expect(outbound({ namespaces: noRoute })).toEqual(['no-route', null, false]);
    expect(outbound({ namespaces: unplugged })).toEqual(['no-arp', null, false]);
    expect(outbound({ ipForward: false })).toEqual(['no-forwarding', 'br0', false]);
    expect(outbound({ forward: [] })).toEqual(['forward', 'br0', false]);
    expect(outbound({ postrouting: [] })).toEqual(['no-way-back', 'eth0', false]);
    expect(outbound({ forward: [FORWARD_OUT] })).toEqual(['forward', 'eth0', true]);
  });

  test('a dropped SYN is never confirmed by conntrack, and is retransmitted as NEW', () => {
    const sim = host({ forward: [] });
    expect(sim.connect('web', OUTSIDE.ip, OUTSIDE.port, 2).sent).toBe(2);
    expect(sim.connections).toHaveLength(0);
    expect(sim.policyCounter()).toEqual({ packets: 2, bytes: 120 });
  });

  test('published port: FORWARD matches the translated port, never the published one', () => {
    const open = host({ prerouting: [PUBLISH], forward: [FORWARD_OUT, FORWARD_REPLIES, FORWARD_PUBLISHED] });
    expect(open.connect('laptop', LAN.host, BENCH.publishedPort).ok).toBe(true);
    expect(seen(open)).toContain(`eth0 Out ${LAN.host}>${LAN.laptop}`);
    const wrong = host({ prerouting: [PUBLISH], forward: [FORWARD_OUT, FORWARD_REPLIES, { ...FORWARD_PUBLISHED, dport: BENCH.publishedPort }] });
    expect(wrong.connect('laptop', LAN.host, BENCH.publishedPort)).toMatchObject({ ok: false, reached: false });
  });

  test('rules print in iptables -S syntax', () => {
    expect(ruleSpec('POSTROUTING', MASQUERADE)).toBe('-A POSTROUTING -s 10.66.0.0/24 ! -o br0 -j MASQUERADE');
    expect(ruleSpec('PREROUTING', PUBLISH)).toBe('-A PREROUTING ! -i br0 -p tcp -m tcp --dport 8080 -j DNAT --to-destination 10.66.0.11:80');
    expect(ruleSpec('FORWARD', FORWARD_REPLIES)).toBe('-A FORWARD -o br0 -m conntrack --ctstate RELATED,ESTABLISHED -j ACCEPT');
  });
});

describe('linux networking workshop: units', () => {
  test('every visualization scenario succeeds', () => {
    const viz = unit('inside-the-host');
    if (viz.kind !== 'visualization') throw new Error('not a visualization');
    const codes = Object.fromEntries(
      viz.scenarios.map((scenario) => {
        const trace = scenario.build();
        expect(trace.outcome.ok, `${scenario.id}: ${trace.outcome.summary.en}`).toBe(true);
        return [scenario.id, trace.outcome.code];
      }),
    );
    expect(codes).toEqual({ switched: 'switched', outbound: 'masqueraded', published: 'published' });
  });

  test('the capture panel starts with the first packet and never loses a line, not even when NAT rewrites the port', () => {
    const viz = unit('inside-the-host');
    if (viz.kind !== 'visualization') throw new Error('not a visualization');
    for (const scenario of viz.scenarios) {
      const captures = scenario.build().steps.flatMap((step) => (step.state ?? []).filter((panel) => panel.id === 'capture').map((panel) => panel.rows));
      expect(captures[0], scenario.id).toHaveLength(1);
      captures.reduce((before, after) => {
        expect(after.slice(0, before.length), scenario.id).toEqual(before);
        return after;
      });
    }
  });

  test('wiring lab: the defaults fail, and exactly the complete wirings pass', () => {
    const found = unit('wiring-lab');
    if (found.kind !== 'lab') throw new Error('not a lab');
    const lab = found.lab;

    // Nothing plugged in: no peer, no route, and the LAN is kept out only because nothing is forwarded at all.
    expect(run(lab, {}).checks).toEqual({ bridged: false, outbound: false, isolated: true });

    const good = { attach: true, gateway: 'bridge', ipForward: true, masquerade: 'not-bridge', forward: 'out-replies-local', bridgeNf: true };
    expect(run(lab, good).passed).toBe(true);
    expect(run(lab, { ...good, bridgeNf: false }).passed).toBe(true);

    expect(run(lab, { ...good, attach: false }).checks).toEqual({ bridged: false, outbound: true, isolated: true });
    expect(run(lab, { ...good, gateway: 'office' }).checks.outbound).toBe(false);
    expect(run(lab, { ...good, ipForward: false }).checks.outbound).toBe(false);
    expect(run(lab, { ...good, masquerade: 'ens3' }).checks.outbound).toBe(false);
    // The open router: everything works, for the laptop as well.
    expect(run(lab, { ...good, forward: 'accept' }).checks).toEqual({ bridged: true, outbound: true, isolated: false });
    // Requests get out, replies do not get back in.
    expect(run(lab, { ...good, forward: 'out' }).checks.outbound).toBe(false);
    // Enough for routed traffic, but br_netfilter also filters what the bridge switches.
    expect(run(lab, { ...good, forward: 'out-replies' }).checks).toEqual({ bridged: false, outbound: true, isolated: true });
    expect(run(lab, { ...good, forward: 'out-replies', bridgeNf: false }).passed).toBe(true);

    // Exhaustively: three of all the combinations pass.
    const values = lab.params.map((param) => (param.kind === 'select' ? param.options.map((option) => option.value) : [false, true]));
    const combinations = values.reduce<unknown[][]>((all, options) => all.flatMap((head) => options.map((value) => [...head, value])), [[]]);
    expect(combinations).toHaveLength(360);
    const passing = combinations.filter((combination) => run(lab, Object.fromEntries(lab.params.map((param, index) => [param.id, combination[index]]))).passed);
    expect(passing).toHaveLength(3);
  });

  test('the silent sandboxes: only accepting both directions brings everything back', () => {
    const found = unit('the-silent-sandboxes');
    if (found.kind !== 'challenge') throw new Error('not a challenge');
    const challenge = found.challenge;
    expect(challenge.symptom().facts).toMatchObject({ mirror: false, peer: false, lastSeen: 'br-ci' });
    expect(challenge.diagnostics.length).toBeGreaterThanOrEqual(4);
    expect(challenge.diagnostics.length).toBeLessThanOrEqual(7);
    expect(challenge.hints).toHaveLength(3);
    expect(challenge.fixes).toHaveLength(5);

    const solved = Object.fromEntries(challenge.fixes.map((fix) => [fix.id, challenge.attempt(fix.id).solved]));
    expect(solved).toEqual({ 'ip-forward': false, masquerade: false, 'bridge-nf': false, 'accept-out': false, 'accept-both': true });
    // The two half fixes fail in the way their feedback says.
    expect(challenge.attempt('bridge-nf').trace.facts).toMatchObject({ mirror: false, peer: true, lastSeen: 'br-ci' });
    expect(challenge.attempt('accept-out').trace.facts).toMatchObject({ mirror: false, requestReachedMirror: true, peer: true, lastSeen: 'eth0' });
    // What the feedback on `ip_forward` claims: at 0, FORWARD would see the bridged pings but not the routed SYNs.
    const notForwarding = createHost({ ...worldFor(), ipForward: false }, { ip: '198.51.100.90' });
    notForwarding.connect('job-a', '198.51.100.90', 443, 2);
    notForwarding.ping('job-a', '10.66.0.12', 2);
    expect(notForwarding.policyCounter()).toEqual({ packets: 2, bytes: 168 });
    // The solution keeps the LAN out.
    expect(createHost(worldFor('accept-both'), { ip: '198.51.100.90' }).connect('laptop', '10.66.0.11', 80).reached).toBe(false);
  });

  test('the silent sandboxes: diagnostics are computed from the broken host', () => {
    const found = unit('the-silent-sandboxes');
    if (found.kind !== 'challenge') throw new Error('not a challenge');
    const output = (id: string) => String(found.challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());
    expect(output('nc')).toContain('timed out: Operation now in progress');
    expect(output('ping')).toContain('2 packets transmitted, 2 received, 0% packet loss');
    expect(output('ping')).toContain('2 packets transmitted, 0 received, 100% packet loss');
    expect(output('layer2')).toContain('10.66.0.12 dev eth0 lladdr 02:00:0a:42:00:0c REACHABLE');
    expect(output('layer2')).toContain('02:00:0a:42:00:0c dev veth-b master br-ci');
    const capture = output('tcpdump');
    expect(capture).toMatch(/09:14:02\.\d{6} br-ci In {2}IP 10\.66\.0\.11\.\d+ > 198\.51\.100\.90\.443: Flags \[S\]/);
    expect(capture).toMatch(/veth-a P {3}IP 10\.66\.0\.11 > 10\.66\.0\.12: ICMP echo request/);
    expect(capture).not.toContain('eth0');
    expect(output('sysctl')).toContain('net.ipv4.ip_forward = 1');
    // Two SYNs of 60 bytes and two echo requests of 84.
    expect(output('forward')).toContain('Chain FORWARD (policy DROP 4 packets, 288 bytes)');
    expect(output('forward')).toMatch(/^\s+4\s+288 DOCKER-USER/m);
    expect(output('nat')).toMatch(/^\s+0\s+0 MASQUERADE\s+all\s+--\s+\*\s+eth0\s+10\.66\.0\.0\/24/m);
  });
});
