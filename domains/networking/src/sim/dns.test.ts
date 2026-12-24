import { validateTrace, type Trace } from '@techverse/lab-engine';
import { describe, expect, test } from 'vitest';
import {
  answerAddresses,
  authoritativeAnswer,
  cnameChain,
  createDns,
  dig,
  digOutput,
  digStatus,
  digTrace,
  digTraceOutput,
  loadZone,
  lookup,
  snapshotCache,
  standardDns,
  TECHVERSE_RECORDS,
  wireSize,
  type DnsSetup,
  type ZoneEntry,
} from './dns';
import { createSim } from './engine';
import { ADDR, homeNetwork } from './networks';

const title = { en: 't', vi: 't' };
const network = (blackhole?: string) => {
  const net = homeNetwork({ id: 'dns', title, servers: ['resolver', 'root', 'tld', 'auth', 'web'] });
  if (!blackhole) return net;
  return { ...net, devices: net.devices.map((device) => (device.id === 'internet' ? { ...device, routes: [...(device.routes ?? []), { destination: `${blackhole}/32`, blackhole: true }] } : device)) };
};

const run = (setup: DnsSetup = standardDns(), name = 'shop.techverse.example', options: { blackhole?: string; authDown?: boolean } = {}) => {
  const net = network(options.blackhole);
  const sim = createSim(options.authDown ? { ...net, devices: net.devices.map((device) => (device.id === 'auth' ? { ...device, up: false } : device)) } : net);
  const dns = createDns(sim, setup);
  const result = lookup(dns, { name });
  const trace = sim.build({ ok: true, summary: title, code: digStatus(result) });
  return { sim, dns, result, trace };
};

/** `resolver>root` style pairs for the DNS datagrams that left or reached the resolver. */
const resolverLegs = (trace: Trace) =>
  trace.steps.flatMap((step) => {
    if (step.kind !== 'hop' || step.packet?.tone !== 'dns') return [];
    if (step.from === 'resolver') return [`resolver>${step.packet.summary.split(' → ')[1]?.split(' ')[0] ?? ''}`];
    if (step.to === 'resolver') return [`${step.packet.summary.split(' → ')[0] ?? ''}>resolver`];
    return [];
  });

describe('zones', () => {
  test('relative names, the trailing dot and the checks a name server makes', () => {
    const zone = loadZone({ origin: 'techverse.example.', server: ADDR.auth, entries: [{ name: '@', type: 'SOA', value: 'ns1 hostmaster 1 2 3 4 300' }, { name: '@', type: 'NS', value: 'ns1' }, { name: 'www', type: 'CNAME', value: 'shop.techverse.example' }] });
    expect(zone.ok).toBe(true);
    expect(zone.records.find((record) => record.type === 'CNAME')?.data).toBe('shop.techverse.example.techverse.example.');
    const broken = loadZone({
      origin: 'techverse.example.',
      server: ADDR.auth,
      entries: [{ name: 'shop', type: 'A', value: '198.51.100.800' }, { name: 'www', type: 'CNAME', value: 'shop.' }, { name: 'www', type: 'A', value: '198.51.100.80' }, { name: 'x', type: 'A', value: '1.2.3.4', ttl: 'soon' }],
    });
    expect(broken.ok).toBe(false);
    expect(broken.errors).toEqual(expect.arrayContaining(['shop.techverse.example.: bad IPv4 address "198.51.100.800"', 'www.techverse.example.: CNAME and other data', 'x.techverse.example.: bad TTL "soon"', 'techverse.example.: has no SOA record']));
  });

  test('wire sizes use name compression', () => {
    const zones = [loadZone(standardDns().zones[2] ?? { origin: '.', server: '', entries: [] })];
    const query = { id: 1, qr: false, aa: false, rd: true, ra: false, rcode: 'NOERROR' as const, question: { name: 'shop.techverse.example.', type: 'A' as const }, answer: [], authority: [], additional: [], edns: true };
    expect(wireSize(query)).toBe(51);
    expect(wireSize(authoritativeAnswer(zones, query).message)).toBe(67);
  });
});

describe('resolution', () => {
  test('a cold cache walks root, then .example, then ns1, using the glue for each next server', () => {
    const { result, trace, dns } = run();
    expect(validateTrace(trace)).toEqual([]);
    expect(digStatus(result)).toBe('NOERROR');
    expect(answerAddresses(result)).toEqual([ADDR.web]);
    expect(dns.stats.upstream).toBe(3);
    expect(resolverLegs(trace)).toEqual([
      '203.0.113.10:51783>resolver',
      'resolver>192.0.2.1:53',
      `${ADDR.root}:53>resolver`,
      'resolver>192.0.2.10:53',
      `${ADDR.tld}:53>resolver`,
      'resolver>192.0.2.53:53',
      `${ADDR.auth}:53>resolver`,
      'resolver>203.0.113.10:51783',
    ]);
    const summaries = trace.steps.flatMap((step) => (step.kind === 'hop' && step.packet ? [step.packet.summary] : []));
    // The stub asks with RD; the resolver asks without; the referrals carry glue; the answer is authoritative.
    expect(summaries[0]).toContain('192.168.10.20:51783 → 198.51.100.53:53 UDP len=51 · DNS 40213+ [1au] A? shop.techverse.example. (51)');
    expect(summaries.some((line) => line.includes('ns: example. NS ns.nic.example.'))).toBe(true);
    expect(summaries.some((line) => line.includes('ns: techverse.example. NS ns1.techverse.example.'))).toBe(true);
    expect(summaries.some((line) => line.includes('*- 1/0/1 A 198.51.100.80'))).toBe(true);
    const tldReply = trace.steps.find((step) => step.kind === 'hop' && step.packet?.summary.includes('ns: techverse.example.'));
    expect(tldReply?.packet?.layers.find((layer) => layer.name === 'DNS')?.fields.some((field) => field.value === 'ns1.techverse.example. 172800 IN A 192.0.2.53')).toBe(true);
    // The final answer to the laptop arrives through NAT with RA set.
    const toLaptop = trace.steps.filter((step) => step.kind === 'hop' && step.to === 'laptop').at(-1);
    expect(toLaptop?.packet?.summary).toContain('198.51.100.53:53 → 192.168.10.20:51783');
    expect(result.response?.ra).toBe(true);
    expect(result.response?.answer[0]?.ttl).toBe(300);
    expect(trace.steps.length).toBeLessThanOrEqual(40);
  });

  test('a warm cache answers at once with the TTL counted down, as in the lesson (287)', () => {
    const first = run();
    const sim = createSim(network());
    const dns = createDns(sim, standardDns(), { cache: snapshotCache(first.dns), after: 13000 });
    const result = lookup(dns, { name: 'shop.techverse.example' });
    expect(dns.stats.upstream).toBe(0);
    expect(result.response?.answer[0]?.ttl).toBe(287);
    const output = digOutput(result);
    expect(output).toContain(';; ->>HEADER<<- opcode: QUERY, status: NOERROR, id: 40213');
    expect(output).toContain(';; flags: qr rd ra; QUERY: 1, ANSWER: 1, AUTHORITY: 0, ADDITIONAL: 1');
    expect(output).toContain(';shop.techverse.example.        IN      A');
    expect(output).toContain('shop.techverse.example. 287     IN      A       198.51.100.80');
    expect(output).toContain(';; SERVER: 198.51.100.53#53(198.51.100.53) (UDP)');
    expect(validateTrace(sim.build({ ok: true, summary: title, code: 'ok' }))).toEqual([]);
  });

  test('a cached referral sends the resolver straight to ns1', () => {
    const first = run();
    const sim = createSim(network());
    const dns = createDns(sim, standardDns(), { cache: snapshotCache(first.dns), after: 13000 });
    lookup(dns, { name: 'api.techverse.example' });
    expect(dns.stats.upstream).toBe(1);
  });

  test('a CNAME is chased inside the zone, and an alias that leaves the zone restarts the lookup', () => {
    const { result } = run(standardDns(), 'www.techverse.example');
    expect(cnameChain(result).map((record) => record.data)).toEqual(['shop.techverse.example.']);
    expect(answerAddresses(result)).toEqual([ADDR.web]);
    const outside: ZoneEntry[] = [...TECHVERSE_RECORDS.filter((record) => record.name !== 'www'), { name: 'www', type: 'CNAME', value: 'ns.nic.example.' }];
    const second = run(standardDns({ techverse: outside }), 'www.techverse.example');
    expect(answerAddresses(second.result)).toEqual([ADDR.tld]);
    expect(second.dns.stats.upstream).toBe(4);
  });

  test('NXDOMAIN comes with the SOA, its TTL lowered to the SOA minimum, and is cached', () => {
    const { result, dns } = run(standardDns(), 'shpo.techverse.example');
    expect(digStatus(result)).toBe('NXDOMAIN');
    expect(result.response?.aa).toBe(false);
    expect(result.response?.authority[0]).toMatchObject({ name: 'techverse.example.', type: 'SOA', ttl: 300 });
    const sim = createSim(network());
    const again = createDns(sim, standardDns(), { cache: snapshotCache(dns), after: 1000 });
    expect(digStatus(lookup(again, { name: 'shpo.techverse.example' }))).toBe('NXDOMAIN');
    expect(again.stats.upstream).toBe(0);
  });

  test('NODATA: the name exists, the type does not', () => {
    const { result } = run(standardDns(), 'api.techverse.example');
    expect(digStatus(result)).toBe('NOERROR');
    const sim = createSim(network());
    const dns = createDns(sim, standardDns());
    const aaaa = lookup(dns, { name: 'api.techverse.example', type: 'AAAA' });
    expect(digStatus(aaaa)).toBe('NOERROR');
    expect(aaaa.response?.answer).toEqual([]);
    expect(aaaa.response?.authority[0]?.type).toBe('SOA');
  });

  test('a silent name server: the resolver waits 1 s, retries with 2 s, then answers SERVFAIL', () => {
    const { result, trace } = run(standardDns({ glue: '192.0.2.54' }), 'shop.techverse.example', { blackhole: '192.0.2.54' });
    expect(validateTrace(trace)).toEqual([]);
    expect(digStatus(result)).toBe('SERVFAIL');
    expect(result.response?.ede?.code).toBe(22);
    expect(result.elapsed).toBeGreaterThanOrEqual(3000);
    expect(result.elapsed).toBeLessThan(3200);
    expect(trace.steps.filter((step) => step.title.en === 'No answer')).toHaveLength(2);
    expect(trace.steps.length).toBeLessThanOrEqual(40);
  });

  test('an unreachable name server: an ICMP error ends the wait at once', () => {
    const { result, trace } = run(standardDns(), 'shop.techverse.example', { authDown: true });
    expect(validateTrace(trace)).toEqual([]);
    expect(digStatus(result)).toBe('SERVFAIL');
    expect(trace.steps.some((step) => step.title.en === 'Error: host unreachable')).toBe(true);
  });

  test('a zone that fails to load is served as SERVFAIL; a CNAME loop ends in SERVFAIL', () => {
    const bad = run(standardDns({ techverse: [{ name: 'shop', type: 'A', value: '198.51.100.800' }] }));
    expect(digStatus(bad.result)).toBe('SERVFAIL');
    const loop = run(standardDns({ techverse: [{ name: 'www', type: 'CNAME', value: 'shop' }, { name: 'shop', type: 'CNAME', value: 'www' }] }), 'www.techverse.example');
    expect(digStatus(loop.result)).toBe('SERVFAIL');
    expect(validateTrace(loop.trace)).toEqual([]);
  });

  test('the same calls always produce the same trace', () => {
    const once = () => JSON.stringify(run(standardDns({ glue: '192.0.2.54' }), 'shop.techverse.example', { blackhole: '192.0.2.54' }).trace);
    expect(once()).toBe(once());
    expect(JSON.stringify(run().trace)).toBe(JSON.stringify(run().trace));
  });
});

describe('dig', () => {
  test('dig @ns1 gets an authoritative answer and the recursion warning', () => {
    const dns = createDns(createSim(network()), standardDns());
    const output = digOutput(dig(dns, { name: 'shop.techverse.example', server: ADDR.auth }));
    expect(output).toContain(';; flags: qr aa rd; QUERY: 1, ANSWER: 1, AUTHORITY: 0, ADDITIONAL: 1');
    expect(output).toContain(';; WARNING: recursion requested but not available');
  });

  test('dig NS at the TLD shows the delegation and its glue', () => {
    const dns = createDns(createSim(network()), standardDns({ glue: '192.0.2.54' }));
    const output = digOutput(dig(dns, { name: 'techverse.example', type: 'NS', server: ADDR.tld }));
    expect(output).toContain(';; AUTHORITY SECTION:\ntechverse.example. 172800  IN      NS      ns1.techverse.example.');
    expect(output).toContain(';; ADDITIONAL SECTION:\nns1.techverse.example. 172800  IN      A       192.0.2.54');
  });

  test('dig +trace walks the referrals and stops where nothing answers', () => {
    const good = digTraceOutput(digTrace(createDns(createSim(network()), standardDns()), { name: 'shop.techverse.example' }));
    expect(good).toContain(';; Received');
    expect(good).toContain('(a.root-servers.net)');
    expect(good).toContain('shop.techverse.example. 300     IN      A       198.51.100.80');
    const bad = digTraceOutput(digTrace(createDns(createSim(network('192.0.2.54')), standardDns({ glue: '192.0.2.54' })), { name: 'shop.techverse.example' }));
    expect(bad).toContain(';; communications error to 192.0.2.54#53: timed out');
    expect(bad).toContain(';; no servers could be reached');
  });
});

test.runIf(process.env.DUMP_TRACE === '1')('dump', () => {
  const { trace, result } = run(standardDns({ glue: '192.0.2.54' }), 'shop.techverse.example', { blackhole: '192.0.2.54' });
  for (const step of trace.steps) {
    console.log(`${step.at}ms ${step.kind === 'hop' ? `${step.from}>${step.to}` : step.nodeId} [${step.status}] ${step.title.en}\n   EN ${step.detail.en}\n   VI ${step.detail.vi}${step.packet ? `\n   ${step.packet.summary}` : ''}`);
  }
  console.log(digOutput(result));
});
