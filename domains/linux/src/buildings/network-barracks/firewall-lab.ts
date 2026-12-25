import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type LabCheckResult, type LabConfig, type LabDefinition, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { accept, ADMIN_NET, decide, ESTABLISHED, LOOPBACK, ND_TYPES, SSH_FROM_ADMIN, tableText, type Packet, type Rule, type Table, type Verdict } from './nft';

/**
 * Lab: an input chain for a web server with IPv4 and IPv6. Every probe is a
 * packet that goes through the rules; closing too much breaks things that
 * nobody thinks of as "open ports".
 */

const choice = <T extends string>(value: unknown, allowed: readonly T[], fallback: T): T => allowed.find((item) => item === value) ?? fallback;

export function tableFrom(config: LabConfig): Table {
  const icmp = choice(config.icmp, ['none', 'echo', 'nd'], 'none');
  const ssh = choice(config.ssh, ['any', 'admin', 'none'], 'any');
  const family = choice(config.family, ['ip', 'inet'], 'ip');
  const rules: Rule[] = [
    ...(config.established === true ? [ESTABLISHED] : []),
    ...(config.loopback === true ? [LOOPBACK] : []),
    ...(icmp === 'none' ? [] : [{ match: [{ on: 'icmpv6', types: icmp === 'nd' ? ['echo-request', ...ND_TYPES] : ['echo-request'] }], verdict: 'accept' } satisfies Rule]),
    ...(ssh === 'none' ? [] : [ssh === 'admin' ? SSH_FROM_ADMIN : accept(22)]),
    accept(443),
  ];
  return { family, name: 'filter', chains: [{ name: 'input', hook: 'input', priority: 0, policy: choice<Verdict>(config.policy, ['accept', 'drop'], 'accept'), rules }] };
}

type ProbeId = 'shop4' | 'nd' | 'shop6' | 'admin' | 'ssh4' | 'ssh6' | 'db4' | 'db6' | 'updates' | 'local';

const V4 = { version: 4, iif: 'eth0', saddr: '203.0.113.50', proto: 'tcp', state: 'new' } as const;
const V6 = { version: 6, iif: 'eth0', saddr: '2001:db8:bad::50', proto: 'tcp', state: 'new' } as const;

interface Probe {
  id: ProbeId;
  from: 'customer' | 'router' | 'admin' | 'scanner' | 'mirror' | 'app';
  packet: Packet;
  wanted: Verdict;
  title: LocalizedText;
  detail: LocalizedText;
}

const PROBES: Probe[] = [
  { id: 'shop4', from: 'customer', packet: { ...V4, dport: 443 }, wanted: 'accept', title: L('A customer on IPv4, port 443', 'Khách dùng IPv4, cổng 443'), detail: L('What the server is there for.', 'Lý do server này tồn tại.') },
  { id: 'nd', from: 'router', packet: { version: 6, iif: 'eth0', saddr: 'fe80::1', proto: 'ipv6-icmp', icmpType: 'nd-neighbor-solicit', state: 'untracked' }, wanted: 'accept', title: L('The router asks for our MAC address (IPv6)', 'Router hỏi địa chỉ MAC của ta (IPv6)'), detail: L('IPv6 has no ARP. It uses ICMPv6, and that passes the input chain. Neighbour discovery is not tracked, so `ct state established` does not match it.', 'IPv6 không có ARP. Nó dùng ICMPv6, và thứ này đi qua chain input. Neighbour discovery không được theo dõi trong conntrack, nên `ct state established` không khớp.') },
  { id: 'shop6', from: 'customer', packet: { ...V6, dport: 443 }, wanted: 'accept', title: L('A customer on IPv6, port 443', 'Khách dùng IPv6, cổng 443'), detail: L('Reaches us only if the router knows our MAC address.', 'Chỉ tới được ta nếu router biết địa chỉ MAC của ta.') },
  { id: 'admin', from: 'admin', packet: { ...V4, saddr: '10.0.9.4', dport: 22 }, wanted: 'accept', title: L('An administrator, port 22', 'Quản trị viên, cổng 22'), detail: L(`From ${ADMIN_NET}, a new connection.`, `Từ ${ADMIN_NET}, một kết nối mới.`) },
  { id: 'ssh4', from: 'scanner', packet: { ...V4, dport: 22 }, wanted: 'drop', title: L('A scanner on IPv4, port 22', 'Máy quét qua IPv4, cổng 22'), detail: L('Looks for weak passwords all day.', 'Cả ngày đi dò mật khẩu yếu.') },
  { id: 'ssh6', from: 'scanner', packet: { ...V6, dport: 22 }, wanted: 'drop', title: L('A scanner on IPv6, port 22', 'Máy quét qua IPv6, cổng 22'), detail: L('The same scanner, the other protocol.', 'Vẫn máy quét đó, giao thức còn lại.') },
  { id: 'db4', from: 'scanner', packet: { ...V4, dport: 5432 }, wanted: 'drop', title: L('A scanner on IPv4, port 5432', 'Máy quét qua IPv4, cổng 5432'), detail: L('PostgreSQL listens on all addresses of this host.', 'PostgreSQL lắng nghe trên mọi địa chỉ của máy này.') },
  { id: 'db6', from: 'scanner', packet: { ...V6, dport: 5432 }, wanted: 'drop', title: L('A scanner on IPv6, port 5432', 'Máy quét qua IPv6, cổng 5432'), detail: L('All addresses includes the IPv6 ones.', 'Mọi địa chỉ có nghĩa là gồm cả địa chỉ IPv6.') },
  { id: 'updates', from: 'mirror', packet: { version: 4, iif: 'eth0', saddr: '198.51.100.80', proto: 'tcp', dport: 51_514, state: 'established' }, wanted: 'accept', title: L('An answer to our own request', 'Câu trả lời cho yêu cầu của chính ta'), detail: L('`apt update` runs on the server. The answer of the mirror comes in like any other packet, to a random port.', '`apt update` chạy trên server. Câu trả lời của mirror đi vào như mọi gói khác, tới một cổng ngẫu nhiên.') },
  { id: 'local', from: 'app', packet: { version: 4, iif: 'lo', saddr: '127.0.0.1', proto: 'tcp', dport: 5432, state: 'new' }, wanted: 'accept', title: L('The application opens its database', 'Ứng dụng mở database của nó'), detail: L('127.0.0.1 passes the input chain as well, on the interface lo.', '127.0.0.1 cũng đi qua chain input, trên interface lo.') },
];

const NODES: TraceNode[] = [
  { id: 'customer', kind: 'client', label: L('Customers', 'Khách hàng'), caption: L('IPv4 and IPv6', 'IPv4 và IPv6'), position: { x: 0, y: 0 } },
  { id: 'router', kind: 'router', label: L('Router', 'Router'), caption: 'fe80::1', position: { x: 0, y: 90 } },
  { id: 'admin', kind: 'user', label: L('Administrator', 'Quản trị viên'), caption: '10.0.9.4', position: { x: 0, y: 180 } },
  { id: 'scanner', kind: 'internet', label: L('Scanner', 'Máy quét'), position: { x: 0, y: 270 } },
  { id: 'mirror', kind: 'server', label: L('Package mirror', 'Mirror gói phần mềm'), caption: '198.51.100.80', position: { x: 0, y: 360 } },
  { id: 'input', kind: 'firewall', label: L('Chain input', 'Chain input'), caption: 'web-1', position: { x: 340, y: 180 } },
  { id: 'app', kind: 'process', label: L('Programs on web-1', 'Chương trình trên web-1'), caption: ':22, :443, :5432', position: { x: 640, y: 180 } },
];
const LINKS: TraceLink[] = [
  ...['customer', 'router', 'admin', 'scanner', 'mirror'].map((id) => ({ id: `${id}-input`, a: id, b: 'input' })),
  { id: 'input-app', a: 'input', b: 'app', label: 'lo' },
];

function simulate(config: LabConfig): Trace {
  const table = tableFrom(config);
  const t = traceBuilder({ id: 'linux-host-firewall', title: L('Ten packets for web-1', 'Mười gói tin gửi tới web-1'), nodes: NODES, links: LINKS, lanes: ['customer', 'router', 'admin', 'scanner', 'mirror', 'input', 'app'] });
  t.local('input', { title: same('nft -f /etc/nftables.conf'), detail: L('The rules are loaded as one transaction.', 'Bộ quy tắc được nạp trong một transaction.'), state: [{ id: 'rules', nodeId: 'input', title: same('nft list ruleset'), rows: tableText(table).map((line) => [line]) }] });
  const results: Partial<Record<ProbeId, boolean>> = {};
  let unresolved = false;
  for (const probe of PROBES) {
    const decision = decide([table], 'input', probe.packet);
    const lost: boolean = probe.id === 'shop6' && unresolved;
    const verdict: Verdict = lost ? 'drop' : decision.verdict;
    if (probe.id === 'nd') unresolved = verdict === 'drop';
    const right = verdict === probe.wanted;
    results[probe.id] = right;
    const reason = lost
      ? L('The router got no answer about our MAC address, so it cannot even send the packet.', 'Router không nhận được câu trả lời về địa chỉ MAC của ta, nên thậm chí không gửi được gói tin.')
      : decision.droppedBy
        ? L(`Dropped by \`${decision.droppedBy}\`.`, `Bị bỏ bởi \`${decision.droppedBy}\`.`)
        : decision.log.length === 0
          ? L('No chain sees this packet: a table of the family ip covers only IPv4.', 'Không chain nào thấy gói này: table thuộc family ip chỉ bao gồm IPv4.')
          : L(`Accepted: \`${decision.log[0]?.replace('inet filter input ', '').replace('ip filter input ', '') ?? ''}\`.`, `Được chấp nhận: \`${decision.log[0]?.replace('inet filter input ', '').replace('ip filter input ', '') ?? ''}\`.`);
    t.hop(probe.from, 'input', {
      status: right ? (verdict === 'accept' ? 'success' : 'dropped') : 'error',
      title: probe.title,
      detail: L(`${probe.detail.en} ${reason.en}`, `${probe.detail.vi} ${reason.vi}`),
    });
  }
  const wrong = PROBES.filter((probe) => !results[probe.id]);
  const exposed = wrong.some((probe) => probe.wanted === 'drop');
  const broken = wrong.some((probe) => probe.wanted === 'accept');
  return t.build(
    {
      ok: wrong.length === 0,
      code: wrong.length === 0 ? 'guarded' : broken ? 'broken' : 'exposed',
      summary: wrong.length === 0 ? L('Everything needed gets in, and nothing else.', 'Mọi thứ cần thiết đều vào được, và không gì khác.') : L(`${wrong.length} of ${PROBES.length} packets were treated wrongly${exposed && broken ? ', in both directions' : ''}.`, `${wrong.length} trên ${PROBES.length} gói bị xử lý sai${exposed && broken ? ', cả hai kiểu: bỏ nhầm và cho nhầm' : ''}.`),
    },
    results as Record<ProbeId, boolean>,
  );
}

function evaluate(trace: Trace): LabCheckResult[] {
  const facts = trace.facts ?? {};
  const all = (...ids: ProbeId[]) => ids.every((id) => facts[id] === true);
  return [
    { id: 'customers', label: L('Customers reach port 443 over IPv4 and IPv6', 'Khách vào được cổng 443 qua cả IPv4 lẫn IPv6'), passed: all('shop4', 'shop6') },
    { id: 'admin', label: L(`Administrators in ${ADMIN_NET} can open a new SSH session`, `Quản trị viên trong ${ADMIN_NET} mở được phiên SSH mới`), passed: all('admin') },
    { id: 'closed4', label: L('SSH and the database are closed to the internet over IPv4', 'SSH và database đóng với internet qua IPv4'), passed: all('ssh4', 'db4') },
    { id: 'closed6', label: L('SSH and the database are closed to the internet over IPv6', 'SSH và database đóng với internet qua IPv6'), passed: all('ssh6', 'db6') },
    { id: 'own', label: L('The server gets answers to its own requests, and the application reaches its database', 'Server nhận được câu trả lời cho yêu cầu của chính nó, và ứng dụng vào được database'), passed: all('updates', 'local') },
  ];
}

export const firewallLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L('Close `web-1` to everything except the shop and your own administrators, without cutting off the server itself.', 'Đóng `web-1` với mọi thứ trừ trang shop và quản trị viên của bạn, mà không cắt đứt chính server.'),
  brief: L(
    '`web-1` has one IPv4 and one IPv6 address. nginx serves the shop on port 443. PostgreSQL listens on all addresses, because somebody once needed that, and only the application on the same host uses it, over 127.0.0.1. Administrators come from `10.0.9.0/24`. The rule `tcp dport 443 accept` is already there. Ten packets will test your ruleset. Look at every one of them, not only at the ones from outside.',
    '`web-1` có một địa chỉ IPv4 và một địa chỉ IPv6. nginx phục vụ trang shop ở cổng 443. PostgreSQL lắng nghe trên mọi địa chỉ, vì từng có ai đó cần thế, nhưng chỉ ứng dụng trên cùng máy dùng nó, qua 127.0.0.1. Quản trị viên đến từ `10.0.9.0/24`. Quy tắc `tcp dport 443 accept` đã có sẵn. Mười gói tin sẽ kiểm tra bộ quy tắc của bạn. Hãy xem từng gói một, không chỉ những gói đến từ bên ngoài.',
  ),
  params: [
    { id: 'family', kind: 'select', label: L('Family of the table', 'Family của table'), options: [{ value: 'ip', label: same('table ip filter') }, { value: 'inet', label: same('table inet filter') }], default: 'ip' },
    { id: 'policy', kind: 'select', label: L('Policy of the chain', 'Policy của chain'), options: [{ value: 'accept', label: same('policy accept') }, { value: 'drop', label: same('policy drop') }], default: 'accept' },
    { id: 'established', kind: 'toggle', label: same('ct state established,related accept'), default: false },
    { id: 'loopback', kind: 'toggle', label: same('iifname "lo" accept'), default: false },
    { id: 'icmp', kind: 'select', label: same('ICMPv6'), help: L('ICMP for IPv4 is left out here.', 'Phần ICMP cho IPv4 được lược bớt ở đây.'), options: [{ value: 'none', label: L('No rule', 'Không có quy tắc') }, { value: 'echo', label: L('Accept ping only', 'Chỉ chấp nhận ping') }, { value: 'nd', label: L('Accept ping, neighbour discovery and packet-too-big', 'Chấp nhận ping, neighbour discovery và packet-too-big') }], default: 'none' },
    { id: 'ssh', kind: 'select', label: same('SSH'), options: [{ value: 'any', label: same('tcp dport 22 accept') }, { value: 'admin', label: same(`ip saddr ${ADMIN_NET} tcp dport 22 accept`) }, { value: 'none', label: L('No rule', 'Không có quy tắc') }], default: 'any' },
  ],
  simulate,
  evaluate,
};
