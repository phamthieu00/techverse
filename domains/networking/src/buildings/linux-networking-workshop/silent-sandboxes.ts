import { L, type LocalizedText } from '@techverse/i18n';
import type { ChallengeDefinition, Trace } from '@techverse/lab-engine';
import { say } from '../../sim';
import { createHost, type Counter, type FilterRule, type HostConfig, type HostSim, type NatRule, type Probe } from './host';
import { createPlayer, stageBuilder, tcpdumpAny, type Stage } from './render';

/**
 * A build server runs every CI job in a hand-made network namespace on the
 * bridge br-ci. Docker 26 was installed next to it a week ago. While
 * `ip_forward` was already 1 when dockerd started, dockerd left the FORWARD
 * policy alone; after last night's reboot dockerd started before the CI
 * network script, found `ip_forward` at 0, turned it on and set the policy to
 * DROP. dockerd 26 also loads br_netfilter, so even frames between two ports
 * of br-ci now have to pass the iptables FORWARD chain.
 */

const BRIDGE = 'br-ci';
const SUBNET = '10.66.0.0/24';
const GATEWAY = '10.66.0.1';
const JOB_A = { name: 'job-a', ip: '10.66.0.11', mac: '02:00:0a:42:00:0b', veth: 'veth-a' } as const;
const JOB_B = { name: 'job-b', ip: '10.66.0.12', mac: '02:00:0a:42:00:0c', veth: 'veth-b' } as const;
const BRIDGE_MAC = '02:00:0a:42:00:01';
const MIRROR = { ip: '198.51.100.90', name: 'mirror.techverse.example', port: 443 } as const;
/** The capture starts at 09:14:02. */
const CAPTURE_START = 9 * 3600 + 14 * 60 + 2;

const CI_MASQUERADE: NatRule = { source: SUBNET, out: 'eth0', target: 'MASQUERADE' };
const DOCKER_MASQUERADE: NatRule = { source: '172.17.0.0/16', out: '!docker0', target: 'MASQUERADE' };

/** The FORWARD chain as Docker Engine up to 27 lays it out for its default bridge. */
const DOCKER_FORWARD: FilterRule[] = [
  { target: 'DOCKER-USER' },
  { target: 'DOCKER-ISOLATION-STAGE-1' },
  { target: 'ACCEPT', out: 'docker0', established: true },
  { target: 'DOCKER', out: 'docker0' },
  { target: 'ACCEPT', in: 'docker0', out: '!docker0' },
  { target: 'ACCEPT', in: 'docker0', out: 'docker0' },
];
const DOCKER_USER_RETURN: FilterRule = { target: 'RETURN' };
const DOCKER_CHAINS: Record<string, FilterRule[]> = {
  'DOCKER-ISOLATION-STAGE-1': [{ target: 'DOCKER-ISOLATION-STAGE-2', in: 'docker0', out: '!docker0' }, { target: 'RETURN' }],
  'DOCKER-ISOLATION-STAGE-2': [{ target: 'DROP', out: 'docker0' }, { target: 'RETURN' }],
  DOCKER: [],
};

const ACCEPT_FROM_CI: FilterRule = { in: BRIDGE, target: 'ACCEPT' };
const ACCEPT_REPLIES_TO_CI: FilterRule = { out: BRIDGE, established: true, target: 'ACCEPT' };

type FixId = 'ip-forward' | 'masquerade' | 'bridge-nf' | 'accept-out' | 'accept-both';

export function worldFor(fix?: string): HostConfig {
  const user = fix === 'accept-out' ? [ACCEPT_FROM_CI] : fix === 'accept-both' ? [ACCEPT_REPLIES_TO_CI, ACCEPT_FROM_CI] : [];
  return {
    bridge: { name: BRIDGE, ip: GATEWAY, prefix: SUBNET, mac: BRIDGE_MAC },
    namespaces: [JOB_A, JOB_B].map((job) => ({ ...job, attached: true, gateway: GATEWAY })),
    // Already 1: `sysctl -w net.ipv4.ip_forward=1` changes nothing.
    ipForward: true,
    bridgeNf: fix !== 'bridge-nf',
    forwardPolicy: 'DROP',
    forward: DOCKER_FORWARD,
    chains: { ...DOCKER_CHAINS, 'DOCKER-USER': [...user, DOCKER_USER_RETURN] },
    prerouting: [],
    postrouting: fix === 'masquerade' ? [DOCKER_MASQUERADE, CI_MASQUERADE, { ...CI_MASQUERADE }] : [DOCKER_MASQUERADE, CI_MASQUERADE],
  };
}

// --- One check of the sandbox network: nc to the mirror, ping to the bridge, ping to the other job ---

interface Check {
  sim: HostSim;
  mirror: Probe;
  gateway: Probe;
  peer: Probe;
}

function check(config: HostConfig): Check {
  const sim = createHost(config, MIRROR);
  const mirror = sim.connect(JOB_A.name, MIRROR.ip, MIRROR.port, 2);
  const gateway = sim.ping(JOB_A.name, GATEWAY, 2);
  const peer = sim.ping(JOB_A.name, JOB_B.ip, 2);
  return { sim, mirror, gateway, peer };
}

function attemptTrace(fix?: string): Trace {
  const stage: Stage = { config: worldFor(fix), outside: MIRROR };
  const sim = createHost(stage.config, MIRROR);
  const t = stageBuilder(fix ? `workshop-sandboxes-${fix}` : 'workshop-sandboxes', L('A CI job on forge', 'Một CI job trên forge'), stage, [JOB_A.name, JOB_B.name, 'bridge', 'host', 'router', 'outside']);
  const player = createPlayer(t, sim, stage);
  t.phase(say('job-a connects to {name}:{port}', 'job-a kết nối tới {name}:{port}', { name: MIRROR.name, port: MIRROR.port }));
  const mirror = sim.connect(JOB_A.name, MIRROR.ip, MIRROR.port, 2);
  player.play();
  t.phase(L('job-a pings job-b', 'job-a ping job-b'));
  const peer = sim.ping(JOB_A.name, JOB_B.ip);
  player.play();
  const ok = mirror.ok && peer.ok;
  const works = (probe: Probe) => (probe.ok ? L('works', 'chạy') : L('times out', 'hết giờ'));
  return t.build(
    {
      ok,
      code: ok ? 'restored' : mirror.ok || peer.ok ? 'half-restored' : 'silent',
      summary: ok
        ? L('job-a reaches the mirror and job-b again.', 'job-a lại tới được mirror và job-b.')
        : say('job-a → mirror: {a}. job-a → job-b: {b}.', 'job-a → mirror: {a}. job-a → job-b: {b}.', { a: works(mirror), b: works(peer) }),
    },
    { mirror: mirror.ok, requestReachedMirror: mirror.reached, peer: peer.ok, lastSeen: mirror.drop?.lastSeen ?? '' },
  );
}

// --- Diagnostics, computed from the broken world -----------------------------------------------------

const IN_A = `sudo ip netns exec ${JOB_A.name}`;

function ncMirror(): string {
  const { mirror } = check(worldFor());
  return [
    `$ ${IN_A} nc -vz -w 2 ${MIRROR.ip} ${MIRROR.port}`,
    mirror.ok ? `Connection to ${MIRROR.ip} ${MIRROR.port} port [tcp/*] succeeded!` : `nc: connect to ${MIRROR.ip} port ${MIRROR.port} (tcp) timed out: Operation now in progress`,
  ].join('\n');
}

function pingOutput(target: string, probe: Probe): string[] {
  const ms = (micros: number) => (micros / 1000).toFixed(3);
  const { sent, rtts } = probe;
  const lines = [`$ ${IN_A} ping -n -c ${sent} -W 1 ${target}`, `PING ${target} (${target}) 56(84) bytes of data.`];
  rtts.forEach((rtt, index) => lines.push(`64 bytes from ${target}: icmp_seq=${index + 1} ttl=64 time=${ms(rtt)} ms`));
  lines.push('', `--- ${target} ping statistics ---`, `${sent} packets transmitted, ${rtts.length} received, ${Math.round(((sent - rtts.length) / sent) * 100)}% packet loss, time ${(sent - 1) * 1000 + 14}ms`);
  if (rtts.length > 0) {
    const mean = rtts.reduce((sum, rtt) => sum + rtt, 0) / rtts.length;
    const deviation = Math.sqrt(rtts.reduce((sum, rtt) => sum + (rtt - mean) ** 2, 0) / rtts.length);
    lines.push(`rtt min/avg/max/mdev = ${[Math.min(...rtts), mean, Math.max(...rtts), deviation].map(ms).join('/')} ms`);
  }
  return lines;
}

function pings(): string {
  const { gateway, peer } = check(worldFor());
  return [...pingOutput(GATEWAY, gateway), '', ...pingOutput(JOB_B.ip, peer)].join('\n');
}

function layerTwo(): string {
  const { sim } = check(worldFor());
  return [
    `$ ip -n ${JOB_A.name} neigh`,
    ...sim.neighbours(JOB_A.name).map((entry) => `${entry.ip} dev eth0 lladdr ${entry.mac} REACHABLE`),
    '',
    `$ ip -n ${JOB_A.name} route`,
    ...sim.config.namespaces.filter((ns) => ns.name === JOB_A.name).flatMap((ns) => [...(ns.gateway ? [`default via ${ns.gateway} dev eth0`] : []), `${SUBNET} dev eth0 proto kernel scope link src ${ns.ip}`]),
    '',
    `$ bridge fdb show br ${BRIDGE} | grep -v permanent`,
    ...sim.fdb().map(([mac, port]) => `${mac} dev ${port} master ${BRIDGE}`),
  ].join('\n');
}

function capture(): string {
  const { sim } = check(worldFor());
  // The pings of the bridge address prove nothing new, so the filter leaves them out.
  const lines = sim.capture.filter((line) => line.pkt.src !== GATEWAY && line.pkt.dst !== GATEWAY);
  return tcpdumpAny(lines, `host ${MIRROR.ip} or (icmp and host ${JOB_B.ip})`, CAPTURE_START);
}

function sysctls(): string {
  const { ipForward, bridgeNf } = worldFor();
  return [
    '$ sysctl net.ipv4.ip_forward net.bridge.bridge-nf-call-iptables',
    `net.ipv4.ip_forward = ${ipForward ? 1 : 0}`,
    `net.bridge.bridge-nf-call-iptables = ${bridgeNf ? 1 : 0}`,
    '',
    '$ lsmod | grep br_netfilter',
    'br_netfilter           32768  0',
    'bridge                421888  1 br_netfilter',
  ].join('\n');
}

function ruleRow(rule: FilterRule | NatRule, counter: Counter): string {
  const iface = (value: string | undefined) => (value ?? '*').padEnd(7);
  const filter = rule as FilterRule;
  return `${String(counter.packets).padStart(5)} ${String(counter.bytes).padStart(5)} ${rule.target.padEnd(24)} all  --  ${iface(rule.in)} ${iface(rule.out)}  ${(rule.source ?? '0.0.0.0/0').padEnd(16)} 0.0.0.0/0${filter.established ? '   ctstate RELATED,ESTABLISHED' : ''}`;
}

const HEADER = ` pkts bytes ${'target'.padEnd(24)} prot opt ${'in'.padEnd(7)} ${'out'.padEnd(7)}  ${'source'.padEnd(16)} destination`;

function iptablesForward(): string {
  const { sim } = check(worldFor());
  const policy = sim.policyCounter();
  const { forward, chains, forwardPolicy } = sim.config;
  return [
    '# counters zeroed, then: nc to the mirror (2 s), 2 pings to the bridge, 2 pings to job-b',
    '$ sudo iptables -L FORWARD -n -v',
    `Chain FORWARD (policy ${forwardPolicy} ${policy.packets} packets, ${policy.bytes} bytes)`,
    HEADER,
    ...forward.map((rule) => ruleRow(rule, sim.counter(rule))),
    '',
    '$ sudo iptables -L DOCKER-USER -n -v',
    'Chain DOCKER-USER (1 references)',
    HEADER,
    ...(chains?.['DOCKER-USER'] ?? []).map((rule) => ruleRow(rule, sim.counter(rule))),
  ].join('\n');
}

function iptablesNat(): string {
  const { sim } = check(worldFor());
  return ['# same counters, same traffic', '$ sudo iptables -t nat -L POSTROUTING -n -v', 'Chain POSTROUTING (policy ACCEPT 0 packets, 0 bytes)', HEADER, ...sim.config.postrouting.map((rule) => ruleRow(rule, sim.counter(rule)))].join('\n');
}

// --- Fixes -----------------------------------------------------------------------------------------

const FEEDBACK: Record<FixId, LocalizedText> = {
  'ip-forward': L(
    'It was already 1, as `sysctl` showed, so nothing changed. If it were 0, the SYNs would vanish before FORWARD, and the chain would count only the two pings that `br_netfilter` hands it; here it counts the SYNs as well. Setting it in `/etc/sysctl.d/` so that it is on before dockerd starts would keep Docker from setting the DROP policy at the next boot, but it does not undo the policy that is in force now.',
    'Nó vốn đã bằng 1, như `sysctl` cho thấy, nên không có gì thay đổi. Nếu nó bằng 0, các SYN sẽ biến mất trước FORWARD, và chain chỉ đếm hai gói ping mà `br_netfilter` đưa vào; ở đây nó đếm cả các SYN. Đặt nó trong `/etc/sysctl.d/` để nó bật trước khi dockerd khởi động sẽ khiến Docker không đặt chính sách DROP ở lần boot tới, nhưng không gỡ được chính sách đang có hiệu lực.',
  ),
  masquerade: L(
    'Now there are two identical rules, both at zero packets. POSTROUTING comes after FORWARD, and the packet never gets that far. A missing MASQUERADE looks different: the SYN does leave `eth0`, with a 10.66.0.x source, and no answer comes back.',
    'Giờ có hai luật giống hệt nhau, cả hai đều đếm 0 gói. POSTROUTING đứng sau FORWARD, và gói không bao giờ đi tới đó. Thiếu MASQUERADE trông khác hẳn: SYN vẫn rời `eth0`, với nguồn 10.66.0.x, và không có trả lời nào quay về.',
  ),
  'bridge-nf': L(
    'Half of it is back: frames between two ports of `br-ci` no longer pass iptables, so the jobs reach each other. Traffic to the mirror is not switched but routed, from `br-ci` to `eth0`, and routed packets always go through FORWARD, where the policy still drops them. The setting is also host-wide, and Docker relies on it when inter-container communication is disabled (`icc=false`).',
    'Mới được một nửa: frame giữa hai port của `br-ci` không còn đi qua iptables, nên các job tới được nhau. Lưu lượng tới mirror không được chuyển mạch mà được định tuyến, từ `br-ci` sang `eth0`, và gói được định tuyến luôn đi qua FORWARD, nơi chính sách vẫn bỏ chúng. Thiết lập này còn áp dụng cho cả host, và Docker cần tới nó khi tắt liên lạc giữa các container (`icc=false`).',
  ),
  'accept-out': L(
    'The jobs reach each other, and the SYN now leaves `eth0`, masqueraded. But its SYN-ACK comes back as `-i eth0 -o br-ci`, which no rule accepts, so the policy drops the answer. A stateful firewall needs a rule for the replies too; one direction is not a connection.',
    'Các job tới được nhau, và SYN giờ đã rời `eth0`, được masquerade. Nhưng SYN-ACK của nó quay về dưới dạng `-i eth0 -o br-ci`, không luật nào nhận, nên chính sách bỏ câu trả lời. Tường lửa có trạng thái cũng cần một luật cho gói trả lời; một chiều thì chưa thành kết nối.',
  ),
  'accept-both': L(
    'Everything that comes from `br-ci` is accepted, to the mirror and to the other job, and replies are let back in. New connections from the LAN into the sandboxes still hit the DROP policy. DOCKER-USER is the chain Docker reserves for your rules: it is checked first and dockerd does not rewrite it. Now make the two rules part of the CI network script, or they will be gone after the next reboot.',
    'Mọi thứ đến từ `br-ci` đều được nhận, dù tới mirror hay tới job kia, và gói trả lời được cho vào. Kết nối mới từ LAN vào các sandbox vẫn gặp chính sách DROP. DOCKER-USER là chain Docker dành riêng cho luật của bạn: nó được xét trước tiên và dockerd không ghi đè nó. Giờ hãy đưa hai luật này vào script mạng CI, nếu không chúng sẽ mất sau lần khởi động lại tiếp theo.',
  ),
};

export const silentSandboxes: ChallengeDefinition = {
  brief: L(
    'The build server `forge` runs every CI job in its own network namespace. A script, `ci-net`, creates the bridge `br-ci` (10.66.0.1/24), plugs in one veth pair per job, turns on `ip_forward` and masquerades 10.66.0.0/24 behind `eth0`. It has worked for two years. Last week somebody installed Docker 26 on the same machine for one container, and nothing broke. Last night forge rebooted for a kernel update, and since then every job hangs: package downloads from `mirror.techverse.example` time out, and integration tests cannot reach the job next door. The Docker container works perfectly, and nobody has touched `ci-net`.',
    'Máy chủ build `forge` chạy mỗi CI job trong một network namespace riêng. Script `ci-net` tạo bridge `br-ci` (10.66.0.1/24), cắm cho mỗi job một cặp veth, bật `ip_forward` và masquerade 10.66.0.0/24 sau `eth0`. Nó đã chạy tốt suốt hai năm. Tuần trước có người cài Docker 26 trên cùng máy để chạy một container, và không có gì hỏng. Đêm qua forge khởi động lại để cập nhật kernel, và từ đó mọi job đều treo: tải gói từ `mirror.techverse.example` hết giờ, và integration test không tới được job bên cạnh. Container Docker vẫn chạy hoàn hảo, và không ai động vào `ci-net`.',
  ),
  objective: L('A job can connect to the mirror, and two jobs can reach each other.', 'Một job kết nối được tới mirror, và hai job tới được nhau.'),
  symptom: () => attemptTrace(),
  diagnostics: [
    { id: 'nc', label: L('Connect to the mirror from job-a', 'Kết nối tới mirror từ job-a'), command: `ip netns exec ${JOB_A.name} nc -vz -w 2 ${MIRROR.ip} ${MIRROR.port}`, run: ncMirror },
    { id: 'ping', label: L('Ping the bridge address, then job-b, from job-a', 'Ping địa chỉ của bridge, rồi job-b, từ job-a'), command: `ip netns exec ${JOB_A.name} ping -c 2 …`, run: pings },
    { id: 'layer2', label: L('Neighbours, routes and the bridge’s forwarding table', 'Láng giềng, tuyến và bảng chuyển tiếp của bridge'), command: `ip -n ${JOB_A.name} neigh; bridge fdb show br ${BRIDGE}`, run: layerTwo },
    { id: 'tcpdump', label: L('Capture on every interface of forge', 'Bắt gói trên mọi interface của forge'), command: `tcpdump -ni any 'host ${MIRROR.ip} or (icmp and host ${JOB_B.ip})'`, run: capture },
    { id: 'sysctl', label: L('Forwarding and bridge netfilter settings', 'Thiết lập forwarding và bridge netfilter'), command: 'sysctl net.ipv4.ip_forward net.bridge.bridge-nf-call-iptables', run: sysctls },
    { id: 'forward', label: L('The FORWARD chain, after one round of tests', 'Chain FORWARD, sau một lượt thử'), command: 'iptables -L FORWARD -n -v', run: iptablesForward },
    { id: 'nat', label: L('The nat POSTROUTING chain, after the same tests', 'Chain POSTROUTING của bảng nat, sau cùng lượt thử'), command: 'iptables -t nat -L POSTROUTING -n -v', run: iptablesNat },
  ],
  fixes: [
    { id: 'ip-forward', label: L('`sysctl -w net.ipv4.ip_forward=1`', '`sysctl -w net.ipv4.ip_forward=1`') },
    { id: 'masquerade', label: L('`iptables -t nat -A POSTROUTING -s 10.66.0.0/24 -o eth0 -j MASQUERADE`', '`iptables -t nat -A POSTROUTING -s 10.66.0.0/24 -o eth0 -j MASQUERADE`') },
    { id: 'bridge-nf', label: L('`sysctl -w net.bridge.bridge-nf-call-iptables=0`', '`sysctl -w net.bridge.bridge-nf-call-iptables=0`') },
    { id: 'accept-out', label: L('`iptables -I DOCKER-USER -i br-ci -j ACCEPT`', '`iptables -I DOCKER-USER -i br-ci -j ACCEPT`') },
    {
      id: 'accept-both',
      label: L('`iptables -I DOCKER-USER -i br-ci -j ACCEPT` and `iptables -I DOCKER-USER -o br-ci -m conntrack --ctstate RELATED,ESTABLISHED -j ACCEPT`', '`iptables -I DOCKER-USER -i br-ci -j ACCEPT` và `iptables -I DOCKER-USER -o br-ci -m conntrack --ctstate RELATED,ESTABLISHED -j ACCEPT`'),
    },
  ],
  attempt(fixId) {
    const trace = attemptTrace(fixId);
    const feedback = FEEDBACK[fixId as FixId] ?? L('Nothing changed.', 'Không có gì thay đổi.');
    return { solved: trace.outcome.ok, trace, feedback };
  },
  hints: [
    L('Follow one SYN through the capture: on which interface does it appear last, and on which one should it appear next? What does the kernel do with a packet between those two?', 'Lần theo một SYN trong bản bắt gói: nó xuất hiện lần cuối trên interface nào, và đáng lẽ phải xuất hiện tiếp ở interface nào? Kernel làm gì với gói ở giữa hai interface đó?'),
    L('The hooks run in a fixed order: PREROUTING, FORWARD, POSTROUTING. One of the two counters you can read moves and the other stays at zero. Between them is the place where the packets die.', 'Các hook chạy theo thứ tự cố định: PREROUTING, FORWARD, POSTROUTING. Trong hai bộ đếm bạn đọc được, một cái nhảy còn một cái đứng ở 0. Nơi gói chết nằm giữa hai chỗ đó.'),
    L('job-a and job-b are on the same bridge, and ARP between them works, yet ping does not. Which setting makes a switched frame pass an IP firewall? And once a rule lets the request out, which `-i` and `-o` does the reply have?', 'job-a và job-b ở trên cùng một bridge, và ARP giữa chúng vẫn chạy, vậy mà ping thì không. Thiết lập nào khiến một frame được chuyển mạch phải đi qua tường lửa IP? Và khi một luật đã cho yêu cầu đi ra, gói trả lời có `-i` và `-o` nào?'),
  ],
  solution: L(
    'The FORWARD policy is DROP, and nothing in the chain accepts traffic of `br-ci`. The capture shows it: SYNs appear on `veth-a` and `br-ci` but never on `eth0`, and the MASQUERADE rule, one hook later, counts zero. Why only since the reboot? dockerd turns on `ip_forward` when it finds it off, and in that case it also sets the FORWARD policy to DROP, so that the machine does not become an open router. Last week `ci-net` had already turned forwarding on, so dockerd left the policy alone. At boot, dockerd started first. The jobs also lost each other because dockerd 26 loads `br_netfilter`, whose `bridge-nf-call-iptables` defaults to 1: frames that are only switched between two ports of `br-ci` pass the FORWARD chain as well, while ARP, which is not IP, does not; that is why `ip neigh` looked healthy. The two DOCKER-USER rules accept what comes from `br-ci` and the replies that go back to it, and keep new connections from the LAN out. `iptables -P FORWARD ACCEPT` would also bring the jobs back, but it would let any machine on the LAN route into the sandboxes and into Docker’s networks. Newer Docker releases load `br_netfilter` only when a network needs it, and from version 28 `"ip-forward-no-drop": true` in `daemon.json` keeps the policy untouched. The LXD documentation describes the same breakage, and the same two rules, for containers on its own bridge.',
    'Chính sách của FORWARD là DROP, và không có gì trong chain nhận lưu lượng của `br-ci`. Bản bắt gói cho thấy điều đó: SYN xuất hiện trên `veth-a` và `br-ci` nhưng không bao giờ trên `eth0`, và luật MASQUERADE, nằm sau đó một hook, đếm 0. Vì sao chỉ từ lúc khởi động lại? dockerd bật `ip_forward` khi thấy nó đang tắt, và trong trường hợp đó nó cũng đặt chính sách FORWARD thành DROP, để máy không trở thành một router mở. Tuần trước `ci-net` đã bật forwarding từ trước, nên dockerd để yên chính sách. Khi boot, dockerd khởi động trước. Các job cũng mất nhau vì dockerd 26 nạp `br_netfilter`, với `bridge-nf-call-iptables` mặc định bằng 1: frame chỉ được chuyển giữa hai port của `br-ci` cũng phải qua chain FORWARD, còn ARP không phải IP nên không bị; vì thế `ip neigh` trông vẫn khoẻ mạnh. Hai luật DOCKER-USER nhận những gì đến từ `br-ci` và gói trả lời quay về nó, đồng thời chặn kết nối mới từ LAN. `iptables -P FORWARD ACCEPT` cũng làm các job sống lại, nhưng nó cho mọi máy trong LAN định tuyến vào các sandbox và cả các mạng của Docker. Các bản Docker mới chỉ nạp `br_netfilter` khi có mạng cần tới nó, và từ bản 28, `"ip-forward-no-drop": true` trong `daemon.json` giữ nguyên chính sách. Tài liệu của LXD mô tả đúng sự cố này, và cũng hai luật này, cho các container trên bridge riêng của nó.',
  ),
};
