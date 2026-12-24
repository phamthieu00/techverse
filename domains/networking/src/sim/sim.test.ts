import { validateTrace, type Trace } from '@techverse/lab-engine';
import { describe, expect, test } from 'vitest';
import { contains, formatIp, parseCidr, parseIp, parsePortMatch, subnetInfo, toBits } from './addr';
import { createSim } from './engine';
import { ADDR, CAMPUS_EDGE_ROUTES, campusNetwork, homeNetwork, WEB_INPUT } from './networks';
import { ping } from './ping';
import { close, connect, send } from './tcp';

const ip = (text: string) => {
  const value = parseIp(text);
  if (value === null) throw new Error(text);
  return value;
};
const title = { en: 't', vi: 't' };
const hops = (trace: Trace) => trace.steps.flatMap((step) => (step.kind === 'hop' ? [`${step.from}>${step.to}`] : []));

describe('addresses', () => {
  test('parses and formats IPv4', () => {
    expect(formatIp(ip('192.168.10.20'))).toBe('192.168.10.20');
    expect(parseIp('256.1.1.1')).toBeNull();
    expect(parseIp('1.2.3')).toBeNull();
    expect(parseIp('01.2.3.4')).toBeNull();
  });

  test('normalises prefixes and tests membership', () => {
    const cidr = parseCidr('10.20.30.77/24');
    expect(cidr).toEqual({ network: ip('10.20.30.0'), prefix: 24 });
    expect(contains(cidr ?? { network: 0, prefix: 0 }, ip('10.20.30.40'))).toBe(true);
    expect(contains(cidr ?? { network: 0, prefix: 0 }, ip('10.20.31.1'))).toBe(false);
    expect(parseCidr('any')).toEqual({ network: 0, prefix: 0 });
    expect(parseCidr('10.0.0.0/33')).toBeNull();
  });

  test('computes subnets like the subnetting lesson', () => {
    const info = subnetInfo(ip('192.168.10.70'), 26);
    expect(formatIp(info.network)).toBe('192.168.10.64');
    expect(formatIp(info.broadcast)).toBe('192.168.10.127');
    expect(formatIp(info.mask)).toBe('255.255.255.192');
    expect(info.usable).toBe(62);
    expect(subnetInfo(ip('10.0.0.0'), 31).usable).toBe(2);
    expect(subnetInfo(ip('10.0.0.1'), 32).usable).toBe(1);
    expect(toBits(ip('192.168.10.70'))).toBe('11000000.10101000.00001010.01000110');
  });

  test('parses port matches', () => {
    expect(parsePortMatch('any')).toEqual({ from: 0, to: 65535 });
    expect(parsePortMatch('8000-8099')).toEqual({ from: 8000, to: 8099 });
    expect(parsePortMatch('99999')).toBeNull();
    expect(parsePortMatch('90-80')).toBeNull();
  });
});

const home = (overrides?: Parameters<typeof homeNetwork>[0]['overrides']) => homeNetwork({ id: 'home', title, servers: ['web'], ...(overrides ? { overrides } : {}) });

describe('TCP through NAT', () => {
  test('the handshake and data use the lesson numbers and follow the routed path', () => {
    const sim = createSim(home());
    const result = connect(sim, { client: 'laptop', serverIp: ip(ADDR.web), port: 443 });
    expect(result.status).toBe('established');
    if (result.status !== 'established') return;
    send(result.conn, 'client', { bytes: 100 });
    const trace = sim.build({ ok: true, summary: title, code: 'ok' });
    expect(validateTrace(trace)).toEqual([]);
    expect(hops(trace).slice(0, 3)).toEqual(['laptop>edge', 'edge>internet', 'internet>web']);
    const summaries = trace.steps.flatMap((step) => (step.kind === 'hop' && step.packet ? [step.packet.summary] : []));
    // On the LAN the laptop's own address; past the edge router, the NAT address.
    expect(summaries[0]).toContain('192.168.10.20:51514 → 198.51.100.80:443 TCP [SYN] seq=1000');
    expect(summaries[1]).toContain('203.0.113.10:51514 → 198.51.100.80:443');
    expect(summaries.some((line) => line.includes('[SYN, ACK] seq=5000 ack=1001'))).toBe(true);
    expect(summaries.some((line) => line.includes('[ACK] seq=1001 ack=5001'))).toBe(true);
    expect(summaries.some((line) => line.includes('[PSH, ACK] seq=1001 ack=5001') && line.includes('len=100'))).toBe(true);
    // TTL drops by one at each router.
    const ttl = (index: number) => trace.steps[index]?.packet?.layers.find((layer) => layer.name === 'IPv4')?.fields.find((field) => field.name === 'TTL')?.value;
    expect([ttl(0), ttl(1), ttl(2)]).toEqual(['64', '63', '62']);
    expect(sim.natTable()).toEqual([{ device: 'edge', proto: 'TCP', inside: '192.168.10.20:51514', outside: '203.0.113.10:51514', remote: '198.51.100.80:443' }]);
  });

  test('a clean close ends in TIME_WAIT with the lesson numbers', () => {
    const sim = createSim(home());
    const result = connect(sim, { client: 'laptop', serverIp: ip(ADDR.web), port: 443 });
    if (result.status !== 'established') throw new Error('not established');
    send(result.conn, 'client', { bytes: 100 });
    expect(close(result.conn, 'client')).toBe(true);
    const trace = sim.build({ ok: true, summary: title, code: 'ok' });
    const summaries = trace.steps.flatMap((step) => (step.kind === 'hop' && step.packet && step.to === 'web' ? [step.packet.summary] : []));
    expect(summaries.some((line) => line.includes('[FIN, ACK] seq=1101'))).toBe(true);
    expect(summaries.some((line) => line.includes('[ACK] seq=1102 ack=5002'))).toBe(true);
    expect(trace.steps.at(-1)?.title.en).toBe('TIME_WAIT → CLOSED');
  });

  test('a closed port is refused with a RST', () => {
    const sim = createSim(home({ web: { listen: { tcp: [] } } }));
    const result = connect(sim, { client: 'laptop', serverIp: ip(ADDR.web), port: 443 });
    expect(result).toMatchObject({ status: 'refused', by: 'rst' });
    expect(result.elapsed).toBeLessThan(100);
  });

  test('a service bound to 127.0.0.1 refuses outside connections', () => {
    const sim = createSim(home({ web: { listen: { tcp: [{ port: 443, address: '127.0.0.1', service: 'nginx' }] } } }));
    expect(connect(sim, { client: 'laptop', serverIp: ip(ADDR.web), port: 443 }).status).toBe('refused');
  });

  test('a DROP rule makes the client retransmit and time out after about 127 s', () => {
    const sim = createSim(home({ web: { firewall: { input: WEB_INPUT } } }));
    const result = connect(sim, { client: 'laptop', serverIp: ip(ADDR.web), port: 3306 });
    expect(result.status).toBe('timeout');
    expect(result.elapsed).toBeGreaterThanOrEqual(127000);
    const counters = sim.counters('web', 'input');
    expect(counters.policy.packets).toBe(3);
    // Unanswered, the flow stays NEW in conntrack: the retransmitted SYNs do not match ESTABLISHED on the edge router.
    const forward = sim.counters('edge', 'forward');
    expect(forward.rules.map((rule) => rule.packets)).toEqual([0, 3]);
  });

  test('a REJECT rule answers with ICMP port unreachable and connect() fails at once', () => {
    const input = { policy: 'drop' as const, rules: [...WEB_INPUT.rules, { action: 'reject' as const, protocol: 'tcp' as const, source: 'any', port: '25' }] };
    const sim = createSim(home({ web: { firewall: { input } } }));
    const result = connect(sim, { client: 'laptop', serverIp: ip(ADDR.web), port: 25 });
    expect(result).toMatchObject({ status: 'refused', by: 'icmp' });
    expect(result.elapsed).toBeLessThan(100);
    const trace = sim.build({ ok: false, summary: title, code: 'refused' });
    expect(validateTrace(trace)).toEqual([]);
    // The ICMP error travels back through NAT to the laptop's private address.
    const back = trace.steps.filter((step) => step.kind === 'hop' && step.to === 'laptop');
    expect(back.at(-1)?.packet?.summary).toContain('198.51.100.80 → 192.168.10.20 ICMP destination unreachable (port unreachable)');
  });

  test('a router with no listener answers an inbound SYN with a RST', () => {
    const sim = createSim(homeNetwork({ id: 'in', title, servers: ['web', 'outsider'] }));
    const result = connect(sim, { client: 'outsider', serverIp: ip(ADDR.edgeWan), port: 22 });
    expect(result.status).toBe('refused');
  });
});

describe('routing', () => {
  test('longest-prefix match picks the /24 route via R3 over the /16 via R2', () => {
    const sim = createSim(campusNetwork({ id: 'lpm', title }), { explain: true, arp: 'cold' });
    const [result] = ping(sim, 'laptop', ip(ADDR.host40));
    expect(result?.outcome).toBe('reply');
    expect(sim.routeGet('edge', ip(ADDR.host40))?.route).toBe('10.20.30.0/24 via 192.168.10.3 dev lan0');
    expect(sim.routeGet('edge', ip(ADDR.far99))?.route).toBe('10.20.0.0/16 via 192.168.10.2 dev lan0');
    const trace = sim.build({ ok: true, summary: title, code: 'ok' });
    expect(validateTrace(trace)).toEqual([]);
    expect(trace.steps.some((step) => step.title.en === 'ARP request')).toBe(true);
    expect(hops(trace)).toContain('r3>switch2');
  });

  test('a missing /24 route loops between the edge and R2 until the TTL expires', () => {
    const sim = createSim(campusNetwork({ id: 'loop', title, edgeRoutes: CAMPUS_EDGE_ROUTES.filter((route) => route.destination !== '10.20.30.0/24') }));
    const [result] = ping(sim, 'laptop', ip(ADDR.host40));
    expect(result?.outcome).toBe('ttl-exceeded');
    const trace = sim.build({ ok: false, summary: title, code: 'loop' });
    expect(validateTrace(trace)).toEqual([]);
    expect(trace.steps.length).toBeLessThan(40);
    expect(trace.steps.some((step) => step.detail.en.includes('routing loop'))).toBe(true);
  });

  test('a blackhole route drops silently: no reply and no error', () => {
    const sim = createSim(campusNetwork({ id: 'bh', title, edgeRoutes: [...CAMPUS_EDGE_ROUTES, { destination: '10.20.30.32/27', blackhole: true }] }));
    const [bad] = ping(sim, 'laptop', ip(ADDR.host40));
    const [good] = ping(sim, 'laptop', ip(ADDR.host12));
    expect(bad?.outcome).toBe('timeout');
    expect(bad?.request.code).toBe('blackhole');
    expect(good?.outcome).toBe('reply');
  });

  test('a powered-off neighbour makes the router report host unreachable', () => {
    const sim = createSim(campusNetwork({ id: 'down', title, overrides: { r3: { up: false } } }));
    const [result] = ping(sim, 'laptop', ip(ADDR.host40));
    expect(result?.outcome).toBe('unreachable');
    expect(formatIp(result?.from ?? 0)).toBe(ADDR.gatewayLan);
  });

  test('the same calls always produce the same trace', () => {
    const run = () => {
      const sim = createSim(home(), { explain: true, arp: 'cold' });
      connect(sim, { client: 'laptop', serverIp: ip(ADDR.web), port: 443 });
      return JSON.stringify(sim.build({ ok: true, summary: title, code: 'ok' }));
    };
    expect(run()).toBe(run());
  });
});

test.runIf(process.env.DUMP_TRACE === '1')('dump', () => {
  const sim = createSim(home({ web: { firewall: { input: WEB_INPUT } } }), { explain: true, arp: 'cold' });
  const result = connect(sim, { client: 'laptop', serverIp: ip(ADDR.web), port: 443 });
  if (result.status === 'established') close(result.conn, 'client');
  connect(sim, { client: 'laptop', serverIp: ip(ADDR.web), port: 3306 });
  for (const step of sim.build({ ok: true, summary: title, code: 'ok' }).steps) {
    console.log(`${step.at}ms ${step.kind === 'hop' ? `${step.from}>${step.to}` : step.nodeId} [${step.status}] ${step.title.en}\n   EN ${step.detail.en}\n   VI ${step.detail.vi}${step.packet ? `\n   ${step.packet.summary}` : ''}`);
  }
});
