import { L, type LocalizedText } from '@techverse/i18n';
import type { Trace } from '@techverse/lab-engine';
import { ADDR, say } from '../../sim';
import { createHost, LAN, type FilterRule, type HostConfig, type NatRule } from './host';
import { createPlayer, stageBuilder, type Stage } from './render';

/** The bench every example uses: two namespaces on br0, 10.66.0.0/24. */
export const BENCH = { bridge: 'br0', prefix: '10.66.0.0/24', gateway: '10.66.0.1', web: '10.66.0.11', app: '10.66.0.12', webPort: 80, publishedPort: 8080 } as const;

export const OUTSIDE = { ip: ADDR.api, name: 'api.techverse.example', port: 443 } as const;

/** What `iptables` needs for namespaces to reach out and nobody to reach in. */
export const FORWARD_OUT: FilterRule = { in: BENCH.bridge, out: `!${BENCH.bridge}`, target: 'ACCEPT' };
export const FORWARD_REPLIES: FilterRule = { out: BENCH.bridge, established: true, target: 'ACCEPT' };
export const FORWARD_LOCAL: FilterRule = { in: BENCH.bridge, out: BENCH.bridge, target: 'ACCEPT' };
export const MASQUERADE: NatRule = { source: BENCH.prefix, out: `!${BENCH.bridge}`, target: 'MASQUERADE' };

export function bench(overrides: Partial<HostConfig> = {}): HostConfig {
  return {
    bridge: { name: BENCH.bridge, ip: BENCH.gateway, prefix: BENCH.prefix, mac: '02:00:0a:42:00:01' },
    namespaces: [
      { name: 'web', ip: BENCH.web, mac: '02:00:0a:42:00:0b', veth: 'veth-web', attached: true, gateway: BENCH.gateway },
      { name: 'app', ip: BENCH.app, mac: '02:00:0a:42:00:0c', veth: 'veth-app', attached: true, gateway: BENCH.gateway },
    ],
    ipForward: true,
    bridgeNf: false,
    forwardPolicy: 'DROP',
    forward: [FORWARD_OUT, FORWARD_REPLIES],
    prerouting: [],
    postrouting: [MASQUERADE],
    ...overrides,
  };
}

// --- 1: two namespaces on one bridge ------------------------------------------------------------

export function switchedScenario(): Trace {
  const stage: Stage = { config: bench({ ipForward: false }), outside: OUTSIDE, arpInFull: true };
  const sim = createHost(stage.config, OUTSIDE);
  const t = stageBuilder('workshop-switched', L('One bridge, two namespaces', 'Một bridge, hai namespace'), stage, ['web', 'app', 'bridge', 'host']);
  const player = createPlayer(t, sim, stage);
  t.phase(L('netns web pings netns app', 'netns web ping netns app'));
  const probe = sim.ping('web', BENCH.app);
  player.play();
  return t.build(
    {
      ok: probe.ok,
      code: probe.ok ? 'switched' : 'lost',
      summary: L(
        'Answered on layer 2 alone. ip_forward is 0 and the FORWARD policy is DROP, but a frame between two bridge ports never reaches the IP stack.',
        'Được trả lời chỉ bằng tầng 2. ip_forward bằng 0 và chính sách FORWARD là DROP, nhưng một frame đi giữa hai port của bridge không bao giờ lên tới IP stack.',
      ),
    },
    { learned: sim.fdb().length, captured: sim.capture.length },
  );
}

// --- 2: out through the host ----------------------------------------------------------------------

export function outboundScenario(): Trace {
  const stage: Stage = { config: bench(), outside: OUTSIDE };
  const sim = createHost(stage.config, OUTSIDE);
  const t = stageBuilder('workshop-outbound', L('Out through the host', 'Ra ngoài qua host'), stage, ['web', 'bridge', 'host', 'router', 'outside']);
  const player = createPlayer(t, sim, stage);
  t.phase(say('netns web connects to {name}:{port}', 'netns web kết nối tới {name}:{port}', { name: OUTSIDE.name, port: OUTSIDE.port }));
  const probe = sim.connect('web', OUTSIDE.ip, OUTSIDE.port);
  player.play();
  return t.build(
    {
      ok: probe.ok,
      code: probe.ok ? 'masqueraded' : 'lost',
      summary: say(
        'Connected. The same packet was {web} on veth-web and br0 and {host} on eth0: FORWARD saw the first, the outside only the second.',
        'Đã kết nối. Cùng một gói là {web} trên veth-web và br0, và là {host} trên eth0: FORWARD thấy địa chỉ đầu, bên ngoài chỉ thấy địa chỉ sau.',
        { web: BENCH.web, host: LAN.host },
      ),
    },
    { translated: sim.connections[0]?.reply.dst ?? '', forwarded: sim.counter(FORWARD_OUT).packets },
  );
}

// --- 3: in through a published port -------------------------------------------------------------------

export const PUBLISH: NatRule = { in: `!${BENCH.bridge}`, dport: BENCH.publishedPort, target: 'DNAT', to: { ip: BENCH.web, port: BENCH.webPort } };
/** FORWARD runs after DNAT, so the rule names the namespace's address and port, not the published ones. */
export const FORWARD_PUBLISHED: FilterRule = { destination: `${BENCH.web}/32`, in: `!${BENCH.bridge}`, out: BENCH.bridge, dport: BENCH.webPort, target: 'ACCEPT' };

export function publishedScenario(): Trace {
  const stage: Stage = { config: bench({ prerouting: [PUBLISH], forward: [FORWARD_OUT, FORWARD_REPLIES, FORWARD_PUBLISHED] }), outside: OUTSIDE };
  const sim = createHost(stage.config, OUTSIDE);
  const t = stageBuilder('workshop-published', L('In through a published port', 'Vào qua một cổng được publish'), stage, ['web', 'bridge', 'host', 'laptop']);
  const player = createPlayer(t, sim, stage);
  t.phase(say('The laptop connects to {host}:{port}', 'Laptop kết nối tới {host}:{port}', { host: LAN.host, port: BENCH.publishedPort }));
  const probe = sim.connect('laptop', LAN.host, BENCH.publishedPort);
  player.play();
  return t.build(
    {
      ok: probe.ok,
      code: probe.ok ? 'published' : 'lost',
      summary: say(
        'Connected. DNAT in PREROUTING turned {host}:{port} into {web}:{webPort} before routing, so the FORWARD rule had to match port {webPort}. This is what `docker run -p {port}:{webPort}` sets up.',
        'Đã kết nối. DNAT ở PREROUTING đổi {host}:{port} thành {web}:{webPort} trước khi định tuyến, nên luật FORWARD phải khớp cổng {webPort}. Đây chính là thứ `docker run -p {port}:{webPort}` dựng lên.',
        { host: LAN.host, port: BENCH.publishedPort, web: BENCH.web, webPort: BENCH.webPort },
      ),
    },
    { accepted: sim.counter(FORWARD_PUBLISHED).packets, dnat: sim.counter(PUBLISH).packets },
  );
}

export const SCENARIO_TEXT: Record<'switched' | 'outbound' | 'published', { label: LocalizedText; description: LocalizedText }> = {
  switched: { label: L('Across the bridge', 'Qua bridge'), description: L('ARP, a learned MAC address and a ping that never touches the IP stack.', 'ARP, một địa chỉ MAC được học và một lần ping không hề chạm tới IP stack.') },
  outbound: { label: L('Out with MASQUERADE', 'Ra ngoài với MASQUERADE'), description: L('One SYN and its reply through PREROUTING, FORWARD and POSTROUTING.', 'Một SYN và gói trả lời của nó đi qua PREROUTING, FORWARD và POSTROUTING.') },
  published: { label: L('In with DNAT', 'Đi vào với DNAT'), description: L('What `-p 8080:80` really is.', 'Thực chất của `-p 8080:80`.') },
};
