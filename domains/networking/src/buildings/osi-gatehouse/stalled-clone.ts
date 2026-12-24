import { L, type LocalizedText } from '@techverse/i18n';
import type { ChallengeDefinition } from '@techverse/lab-engine';
import { APP_PORT, CLIENT_PORT, CLIENT_TIMEOUT, ICMP_ERROR_BYTES, IP_TCP, SITE, transfer, transferTrace, type PathConfig, type Transfer } from './path';
import { DOWNLOAD_BYTES } from './scenarios';

/**
 * The branch office reaches git.internal through a wg-quick tunnel with the
 * default MTU 1420. The server's INPUT chain was "hardened" years ago with a
 * blanket ICMP drop placed above the conntrack rule, so the ICMP
 * fragmentation-needed that Path MTU Discovery depends on never reaches TCP.
 */

type Inbound = 'frag-needed' | 'echo-request' | 'echo-reply' | 'syn' | 'established';
type Match = 'icmp-frag-needed' | 'icmp-echo-request' | 'icmp' | 'related-established' | 'tcp-22' | 'tcp-3000';

interface Rule {
  target: 'ACCEPT' | 'DROP';
  match: Match;
}

const BROKEN_INPUT: Rule[] = [
  { target: 'DROP', match: 'icmp' },
  { target: 'ACCEPT', match: 'related-established' },
  { target: 'ACCEPT', match: 'tcp-22' },
  { target: 'ACCEPT', match: 'tcp-3000' },
];

function matches(match: Match, packet: Inbound): boolean {
  switch (match) {
    case 'icmp-frag-needed':
      return packet === 'frag-needed';
    case 'icmp-echo-request':
      return packet === 'echo-request';
    case 'icmp':
      return packet === 'frag-needed' || packet === 'echo-request' || packet === 'echo-reply';
    case 'related-established':
      // An ICMP error about a tracked connection is RELATED; an echo reply is ESTABLISHED.
      return packet === 'established' || packet === 'frag-needed' || packet === 'echo-reply';
    case 'tcp-22':
      return false;
    case 'tcp-3000':
      return packet === 'syn' || packet === 'established';
  }
}

/** First match wins; the policy is DROP. Returns the index of the matching rule, or -1 for the policy. */
function verdict(chain: Rule[], packet: Inbound): { index: number; accepted: boolean } {
  const index = chain.findIndex((rule) => matches(rule.match, packet));
  return { index, accepted: index >= 0 && chain[index]?.target === 'ACCEPT' };
}

type FixId = 'restart-gitea' | 'raise-tunnel-mtu' | 'allow-echo' | 'laptop-no-pmtu' | 'accept-frag-needed';

interface World {
  path: PathConfig;
  chain: Rule[];
}

function world(fix?: string): World {
  const chain =
    fix === 'accept-frag-needed'
      ? [{ target: 'ACCEPT' as const, match: 'icmp-frag-needed' as const }, ...BROKEN_INPUT]
      : fix === 'allow-echo'
        ? [{ target: 'ACCEPT' as const, match: 'icmp-echo-request' as const }, ...BROKEN_INPUT]
        : BROKEN_INPUT;
  const path: PathConfig = {
    encap: 'wireguard',
    underlayMtu: 1500,
    tunnelMtu: fix === 'raise-tunnel-mtu' ? 1500 : 1420,
    lanMtu: 1500,
    mssClamp: false,
    serverAcceptsFragNeeded: verdict(chain, 'frag-needed').accepted,
    // The internet path between the two sites loses IP fragments, as many NATs and cloud edges do.
    underlayDropsFragments: true,
  };
  return { path, chain };
}

const HEALTH_BYTES = 230;

function download(fix?: string): Transfer {
  return transfer(world(fix).path, DOWNLOAD_BYTES);
}

function attemptTrace(fix?: string) {
  return transferTrace(fix ? `osi-stalled-clone-${fix}` : 'osi-stalled-clone', L('git clone over the tunnel', 'git clone qua tunnel'), download(fix));
}

// --- Diagnostics, computed from the world ----------------------------------------------

function curlHealth(): string {
  const result = transfer(world().path, HEALTH_BYTES);
  const command = `$ curl -sS -w '\\n%{http_code} %{size_download}\\n' http://git.internal:${APP_PORT}/api/healthz`;
  if (result.status !== 'complete') return `${command}\ncurl: (28) Operation timed out after ${CLIENT_TIMEOUT} milliseconds with 0 bytes received`;
  return `${command}\n{"status":"pass"}\n200 17`;
}

function curlArchive(): string {
  const result = download();
  const command = `$ curl -sS -m 30 -o main.tar.gz http://git.internal:${APP_PORT}/platform/monorepo/archive/main.tar.gz`;
  if (result.status === 'complete') return `${command}\n$ ls -l main.tar.gz\n-rw-r--r-- 1 dev dev ${DOWNLOAD_BYTES} main.tar.gz`;
  return `${command}\ncurl: (28) Operation timed out after ${result.elapsed} milliseconds with 0 bytes received`;
}

/** `ping -M do -s 1472` from the laptop to the datacenter router, which answers ping. */
function pingDf(): string {
  const { path } = world();
  const size = 1472;
  const total = size + 28;
  const target = SITE.dcLan;
  const lines = [`$ ping -M do -s ${size} -c 2 ${target}`, `PING ${target} (${target}) ${size}(${total}) bytes of data.`];
  if (total > path.tunnelMtu) {
    // The branch router cannot put it into wg0 and says so; the laptop accepts ICMP, caches the MTU, and refuses the second one locally.
    lines.push(`From ${SITE.branchLan} icmp_seq=1 Frag needed and DF set (mtu = ${path.tunnelMtu})`, `ping: local error: message too long, mtu=${path.tunnelMtu}`, '', `--- ${target} ping statistics ---`, '2 packets transmitted, 0 received, +2 errors, 100% packet loss, time 1001ms');
  } else {
    lines.push(`${size + 8} bytes from ${target}: icmp_seq=1 ttl=63 time=22.4 ms`, `${size + 8} bytes from ${target}: icmp_seq=2 ttl=63 time=22.1 ms`, '', `--- ${target} ping statistics ---`, '2 packets transmitted, 2 received, 0% packet loss, time 1001ms');
  }
  return lines.join('\n');
}

function ipLinkWg0(): string {
  const { path } = world();
  return [`# datacenter router`, `$ ip link show wg0`, `5: wg0: <POINTOPOINT,NOARP,UP,LOWER_UP> mtu ${path.tunnelMtu} qdisc noqueue state UNKNOWN mode DEFAULT group default qlen 1000`, '    link/none'].join('\n');
}

function ipRouteGet(): string {
  const result = download();
  const cache = result.pmtu < result.config.lanMtu ? `    cache expires 597sec mtu ${result.pmtu}` : '    cache';
  return [`# git.internal, right after the attempt`, `$ ip route get ${SITE.laptop}`, `${SITE.laptop} via ${SITE.dcLan} dev eth0 src ${SITE.server} uid 0 `, cache].join('\n');
}

const stamp = (ms: number) => {
  const whole = Math.floor(ms / 1000);
  return `00:00:${String(whole).padStart(2, '0')}.${String((ms % 1000) * 1000).padStart(6, '0')}`;
};

/** What `tcpdump` on git.internal's eth0 records: it captures before netfilter, so it sees ICMP that INPUT then drops. */
function tcpdump(): string {
  const result = download();
  const isn = { laptop: 2873014255, server: 1180320771 };
  const [first] = result.events;
  const base = first ? first.at + 11 : 0;
  const lines = [`# git.internal`, `$ sudo tcpdump -ni eth0 -ttttt 'host ${SITE.laptop} or icmp'`];
  const up = `IP ${SITE.laptop}.${CLIENT_PORT} > ${SITE.server}.${APP_PORT}`;
  const down = `IP ${SITE.server}.${APP_PORT} > ${SITE.laptop}.${CLIENT_PORT}`;
  for (const event of result.events) {
    switch (event.kind) {
      case 'syn':
        lines.push(`${stamp(event.at + 11 - base)} ${up}: Flags [S], seq ${isn.laptop}, win 64240, options [mss ${event.arrived}], length 0`);
        break;
      case 'synack':
        lines.push(`${stamp(event.at - base)} ${down}: Flags [S.], seq ${isn.server}, ack ${isn.laptop + 1}, win 65160, options [mss ${event.advertised}], length 0`);
        break;
      case 'request':
        lines.push(`${stamp(event.at + 11 - base)} ${up}: Flags [P.], seq 1:${event.bytes + 1}, ack 1, win 502, length ${event.bytes}`);
        break;
      case 'data': {
        const length = event.total - IP_TCP;
        lines.push(`${stamp(event.at - base)} ${down}: Flags [.], seq 1:${length + 1}, ack 121, win 509, length ${length}`);
        break;
      }
      case 'icmp':
        lines.push(`${stamp(event.at - base)} IP ${SITE.dcLan} > ${SITE.server}: ICMP ${SITE.laptop} unreachable - need to frag (mtu ${event.mtu}), length ${ICMP_ERROR_BYTES - 20}`);
        break;
      case 'ack':
        lines.push(`${stamp(event.at + 11 - base)} ${up}: Flags [.], ack ${result.lastPacket - IP_TCP + 1}, win 501, length 0`);
        break;
      case 'gave-up':
        break;
    }
  }
  const captured = lines.length - 2;
  lines.push(`^C`, `${captured} packets captured`, `${captured} packets received by filter`, '0 packets dropped by kernel');
  return lines.join('\n');
}

const human = (bytes: number) => (bytes >= 10_000 ? `${Math.round(bytes / 1000)}K` : String(bytes));

function describe(rule: Rule): string {
  const columns: Record<Match, [string, string]> = {
    'icmp-frag-needed': ['icmp', 'icmptype 3 code 4'],
    'icmp-echo-request': ['icmp', 'icmptype 8'],
    icmp: ['icmp', ''],
    'related-established': ['all', 'ctstate RELATED,ESTABLISHED'],
    'tcp-22': ['tcp', 'tcp dpt:22'],
    'tcp-3000': ['tcp', `tcp dpt:${APP_PORT}`],
  };
  const [prot, extra] = columns[rule.match];
  return `${rule.target.padEnd(7)} ${prot.padEnd(5)} 0.0.0.0/0        0.0.0.0/0        ${extra}`.trimEnd();
}

/** `iptables -L INPUT -n -v` on git.internal, counting the packets of one download attempt. */
function iptablesInput(): string {
  const { chain } = world();
  const result = download();
  const counters = chain.map(() => ({ packets: 0, bytes: 0 }));
  const policy = { packets: 0, bytes: 0 };
  const count = (packet: Inbound, bytes: number) => {
    const { index } = verdict(chain, packet);
    const counter = index >= 0 ? counters[index] : policy;
    if (!counter) return;
    counter.packets += 1;
    counter.bytes += bytes;
  };
  for (const event of result.events) {
    if (event.kind === 'syn') count('syn', IP_TCP + 4);
    if (event.kind === 'request') count('established', IP_TCP + event.bytes);
    if (event.kind === 'ack') count('established', IP_TCP);
    if (event.kind === 'icmp') count('frag-needed', ICMP_ERROR_BYTES);
  }
  const lines = [
    '# git.internal, counters zeroed before the attempt',
    '$ sudo iptables -L INPUT -n -v --line-numbers',
    `Chain INPUT (policy DROP ${policy.packets} packets, ${policy.bytes} bytes)`,
    'num  pkts bytes target  prot  source           destination',
  ];
  chain.forEach((rule, index) => {
    const counter = counters[index] ?? { packets: 0, bytes: 0 };
    lines.push(`${String(index + 1).padEnd(3)}${String(counter.packets).padStart(5)} ${human(counter.bytes).padStart(5)} ${describe(rule)}`);
  });
  return lines.join('\n');
}

// --- Fixes ------------------------------------------------------------------------------

const FEEDBACK: Record<FixId, LocalizedText> = {
  'accept-frag-needed': L(
    'The new rule 1 accepts ICMP type 3 code 4 before the blanket drop. The next oversized segment triggers one fragmentation-needed, the kernel caches MTU 1420 for the laptop, and TCP resends in 1380-byte segments. The clone completes.',
    'Luật 1 mới nhận ICMP type 3 code 4 trước luật bỏ tất cả. Segment quá cỡ tiếp theo kích hoạt một fragmentation-needed, kernel lưu MTU 1420 cho laptop, và TCP gửi lại bằng các segment 1380 byte. Lệnh clone hoàn tất.',
  ),
  'restart-gitea': L(
    'Gitea was never the problem: it answered the health check and handed the response to TCP. The 1500-byte packets carrying it die at the tunnel router, which is a layer-3 problem a restart cannot touch.',
    'Gitea chưa bao giờ là vấn đề: nó đã trả lời health check và giao phản hồi cho TCP. Các gói 1500 byte mang phản hồi chết ở router tunnel, đó là vấn đề tầng 3 mà khởi động lại không chạm tới được.',
  ),
  'raise-tunnel-mtu': L(
    'Now 1500-byte packets enter wg0, but WireGuard adds 60 bytes: 1560 bytes cannot cross the 1500-byte underlay in one piece. The outer packets are fragmented and this path drops fragments, so the loss moves from the router to the internet and nobody even gets an ICMP any more.',
    'Giờ gói 1500 byte vào được wg0, nhưng WireGuard thêm 60 byte: 1560 byte không thể băng qua underlay 1500 byte trong một mảnh. Gói bên ngoài bị phân mảnh và đường này bỏ các mảnh, nên chỗ mất gói chỉ dời từ router ra Internet, và giờ thì chẳng ai nhận được ICMP nào nữa.',
  ),
  'allow-echo': L(
    'ping to git.internal answers now, which proves only that small packets get through. Path MTU Discovery uses ICMP type 3 code 4, not echo (type 8). Rule 2 still drops it and the download stalls exactly as before.',
    'Giờ ping tới git.internal đã có trả lời, nhưng điều đó chỉ chứng minh gói nhỏ đi qua được. Path MTU Discovery dùng ICMP type 3 code 4, không phải echo (type 8). Luật 2 vẫn bỏ nó và việc tải vẫn treo y như cũ.',
  ),
  'laptop-no-pmtu': L(
    '`net.ipv4.ip_no_pmtu_disc` only changes the packets the laptop sends. In a download the big packets come from git.internal, which still sets DF, still sends 1500 bytes and still never hears the ICMP.',
    '`net.ipv4.ip_no_pmtu_disc` chỉ thay đổi các gói laptop gửi đi. Khi tải xuống, gói lớn đến từ git.internal, vốn vẫn bật DF, vẫn gửi 1500 byte và vẫn không bao giờ nghe thấy ICMP.',
  ),
};

export const stalledClone: ChallengeDefinition = {
  brief: L(
    'Last week the branch office was joined to the datacenter with a WireGuard site-to-site tunnel, set up with wg-quick and its default MTU of 1420. Since then, from the branch, `ssh git.internal` works and Gitea’s health check answers, but `git clone` over HTTP and every archive download hang at 0 bytes. The datacenter team says the network is fine because the TCP handshake completes. Servers have blocked ping for years; the datacenter router still answers it.',
    'Tuần trước văn phòng chi nhánh được nối với datacenter bằng một tunnel WireGuard site-to-site, dựng bằng wg-quick với MTU mặc định 1420. Từ đó, ở chi nhánh, `ssh git.internal` vẫn chạy và health check của Gitea vẫn trả lời, nhưng `git clone` qua HTTP và mọi lần tải archive đều treo ở 0 byte. Đội datacenter nói mạng vẫn ổn vì bắt tay TCP vẫn hoàn tất. Các máy chủ đã chặn ping từ nhiều năm nay; router datacenter thì vẫn trả lời ping.',
  ),
  objective: L('A full-size download from git.internal completes from the branch office.', 'Một lần tải đầy đủ từ git.internal hoàn tất từ văn phòng chi nhánh.'),
  symptom: () => attemptTrace(),
  diagnostics: [
    { id: 'curl-health', label: L('Fetch the health check from the laptop', 'Gọi health check từ laptop'), command: `curl -sS http://git.internal:${APP_PORT}/api/healthz`, run: curlHealth },
    { id: 'curl-archive', label: L('Download an archive from the laptop', 'Tải một archive từ laptop'), command: `curl -sS -m 30 -o main.tar.gz http://git.internal:${APP_PORT}/…/main.tar.gz`, run: curlArchive },
    { id: 'ping-df', label: L('Send a full-size ping with DF set, from the laptop', 'Gửi ping đầy kích thước có DF, từ laptop'), command: `ping -M do -s 1472 -c 2 ${SITE.dcLan}`, run: pingDf },
    { id: 'wg0', label: L('Tunnel interface on the datacenter router', 'Interface tunnel trên router datacenter'), command: 'ip link show wg0', run: ipLinkWg0 },
    { id: 'route-cache', label: L('Path MTU the server has learned', 'Path MTU mà máy chủ đã học được'), command: `ip route get ${SITE.laptop}`, run: ipRouteGet },
    { id: 'tcpdump', label: L('Capture on git.internal during a download', 'Bắt gói trên git.internal trong lúc tải'), command: `tcpdump -ni eth0 'host ${SITE.laptop} or icmp'`, run: tcpdump },
    { id: 'iptables', label: L('git.internal INPUT chain, after a download attempt', 'Chain INPUT của git.internal, sau một lần thử tải'), command: 'iptables -L INPUT -n -v --line-numbers', run: iptablesInput },
  ],
  fixes: [
    { id: 'restart-gitea', label: L('Restart Gitea on git.internal', 'Khởi động lại Gitea trên git.internal') },
    { id: 'raise-tunnel-mtu', label: L('Set `MTU = 1500` on wg0 on both tunnel routers', 'Đặt `MTU = 1500` cho wg0 trên cả hai router tunnel') },
    { id: 'allow-echo', label: L('On git.internal, accept ICMP echo-request above the ICMP drop', 'Trên git.internal, nhận ICMP echo-request ở trên luật bỏ ICMP') },
    { id: 'laptop-no-pmtu', label: L('On the laptop, set `net.ipv4.ip_no_pmtu_disc=1`', 'Trên laptop, đặt `net.ipv4.ip_no_pmtu_disc=1`') },
    { id: 'accept-frag-needed', label: L('On git.internal, insert `-p icmp --icmp-type fragmentation-needed -j ACCEPT` as rule 1', 'Trên git.internal, chèn `-p icmp --icmp-type fragmentation-needed -j ACCEPT` làm luật 1') },
  ],
  attempt(fixId) {
    const trace = attemptTrace(fixId);
    const feedback = FEEDBACK[fixId as FixId] ?? L('Nothing changed.', 'Không có gì thay đổi.');
    return { solved: trace.outcome.ok, trace, feedback };
  },
  hints: [
    L('The handshake, SSH and the health check are all small packets. The archive needs full-size ones. Which layer cares about the size of a packet?', 'Bắt tay, SSH và health check đều là gói nhỏ. Archive thì cần gói đầy kích thước. Tầng nào quan tâm đến kích thước của một gói?'),
    L('`ping -M do` tells the laptop the path MTU because the laptop accepts ICMP. Has git.internal learned the same thing? Compare `ip route get` on the server with what tcpdump sees arriving.', '`ping -M do` cho laptop biết path MTU vì laptop nhận ICMP. git.internal có học được điều tương tự không? So sánh `ip route get` trên máy chủ với những gì tcpdump thấy đi tới.'),
    L('tcpdump captures before netfilter: a packet it shows can still be dropped by the INPUT chain. Which rule’s counter moves, and does it come before the conntrack rule?', 'tcpdump bắt gói trước netfilter: một gói nó hiện ra vẫn có thể bị chain INPUT bỏ. Bộ đếm của luật nào nhảy, và luật đó có đứng trước luật conntrack không?'),
  ],
  solution: L(
    'A PMTU black hole. wg0 carries at most 1420 bytes, but both LANs run MTU 1500, so git.internal sends 1500-byte segments with DF set. The datacenter router drops each one and sends ICMP “fragmentation needed, mtu 1420” back, exactly as RFC 1191 intends. tcpdump on the server shows those messages arriving, yet `ip route get` shows no cached MTU, because rule 1 of the INPUT chain drops all ICMP before the `RELATED,ESTABLISHED` rule could accept it. TCP never learns the size and retransmits the same 1500 bytes until the client gives up. Accepting type 3 code 4 (and ICMPv6 type 2, Packet Too Big, for IPv6) repairs discovery. Two habits prevent the next one: never filter all ICMP, and add MSS clamping (`TCPMSS --clamp-mss-to-pmtu`) on tunnel routers so TCP does not depend on ICMP at all. Raising the tunnel MTU is the wrong direction: 1500 + 60 does not fit a 1500-byte underlay. With HTTPS instead of plain HTTP even the TLS handshake would hang, because the certificate chain fills full-size segments.',
    'Một PMTU black hole. wg0 mang tối đa 1420 byte, nhưng cả hai LAN chạy MTU 1500, nên git.internal gửi segment 1500 byte có bật DF. Router datacenter bỏ từng gói và gửi lại ICMP “fragmentation needed, mtu 1420”, đúng như RFC 1191 dự định. tcpdump trên máy chủ cho thấy các thông điệp đó có tới, vậy mà `ip route get` không có MTU nào được lưu, vì luật 1 của chain INPUT bỏ mọi ICMP trước khi luật `RELATED,ESTABLISHED` kịp nhận nó. TCP không bao giờ biết kích thước đúng và cứ gửi lại cùng 1500 byte cho tới khi client bỏ cuộc. Nhận type 3 code 4 (và ICMPv6 type 2, Packet Too Big, cho IPv6) sẽ sửa được cơ chế dò tìm. Hai thói quen ngăn lần sau: đừng bao giờ lọc toàn bộ ICMP, và thêm MSS clamping (`TCPMSS --clamp-mss-to-pmtu`) trên router tunnel để TCP hoàn toàn không phụ thuộc vào ICMP. Tăng MTU của tunnel là đi sai hướng: 1500 + 60 không vừa underlay 1500 byte. Nếu dùng HTTPS thay vì HTTP thường, ngay cả bắt tay TLS cũng sẽ treo, vì chuỗi chứng chỉ lấp đầy các segment đầy kích thước.',
  ),
};
