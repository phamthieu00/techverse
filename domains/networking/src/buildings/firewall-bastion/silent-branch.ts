import { L, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type StatePanel, type Trace, type TraceNode } from '@techverse/lab-engine';
import { contains, parseCidr, parseIp, say } from '../../sim';
import { cryptokeyTable, type Peer, peerFor, prefixesOf, type TableEntry } from './wireguard';

/**
 * A hub with two sites. The peer entry of the new warehouse was copied from the
 * branch, prefix included. A prefix has one owner, so the branch lost it the
 * moment the warehouse was added, while its handshake stayed perfectly healthy.
 */
interface Site {
  id: 'branch' | 'warehouse';
  key: string;
  endpoint: string;
  tunnelIp: string;
  lan: string;
  host: string;
  handshake: string;
  transfer: string;
}

export const SITES: Site[] = [
  { id: 'branch', key: 'mX3bq0Zc8tVw1Yk5hJ7uLr2NfPe9sDaG4oTiB6vCxE8=', endpoint: '203.0.113.30:51820', tunnelIp: '10.8.0.10', lan: '10.30.0.0/16', host: '10.30.4.20', handshake: '41 seconds ago', transfer: '64.30 KiB received, 71.85 KiB sent' },
  { id: 'warehouse', key: 'Qp7nR4sKd0Uy6WzHc2Lf9EjTa5MgXb1Vo8IvN3wJrB4=', endpoint: '198.51.100.88:51820', tunnelIp: '10.8.0.20', lan: '10.31.0.0/16', host: '10.31.2.8', handshake: '1 minute, 12 seconds ago', transfer: '58.11 KiB received, 9.74 MiB sent' },
];
const HUB_KEY = 'hT5vA9kYw2Rj7CxQ1mZs4NeLb8UgFo3Pd6XiV0tWqH4=';
const HQ_HOST = '10.20.5.40';

export interface HubWorld {
  peers: Peer[];
  /** Prefixes that the kernel’s routing table sends into wg0. */
  routes: string[];
}

export type BranchFix = 'restart-branch' | 'static-route' | 'readd-branch' | 'wide' | 'correct-warehouse';

const hub = (branch: string[], warehouse: string[]): HubWorld => ({
  peers: [
    { id: 'branch', allowedIps: ['10.8.0.10/32', ...branch] },
    { id: 'warehouse', allowedIps: ['10.8.0.20/32', ...warehouse] },
  ],
  routes: ['10.8.0.0/24', ...new Set([...branch, ...warehouse])],
});

export function worldFor(fix?: string): HubWorld {
  switch (fix) {
    case 'readd-branch': {
      // `wg set` on the running interface: the branch takes the prefix back, the warehouse loses it.
      const world = hub(['10.30.0.0/16'], []);
      return { ...world, routes: ['10.8.0.0/24', '10.30.0.0/16'] };
    }
    case 'wide':
      return hub(['10.30.0.0/15'], ['10.30.0.0/15']);
    case 'correct-warehouse':
      return hub(['10.30.0.0/16'], ['10.31.0.0/16']);
    // Neither a new handshake nor a gateway in the kernel route touches the cryptokey table.
    default:
      return hub(['10.30.0.0/16'], ['10.30.0.0/16']);
  }
}

export interface Flow {
  site: Site;
  /** Headquarters calls the site. */
  out: 'delivered' | 'no-route' | 'wrong-peer';
  sentTo?: string;
  /** The site calls headquarters. */
  in: 'delivered' | 'source-refused';
}

export function flows(world: HubWorld): Flow[] {
  const table: TableEntry[] = cryptokeyTable(world.peers);
  return SITES.map((site) => {
    const routed = world.routes.some((route) => {
      const cidr = parseCidr(route);
      const ip = parseIp(site.host);
      return cidr !== null && ip !== null && contains(cidr, ip);
    });
    const owner = peerFor(table, site.host)?.peer;
    return { site, out: !routed || owner === undefined ? 'no-route' : owner === site.id ? 'delivered' : 'wrong-peer', ...(routed && owner ? { sentTo: owner } : {}), in: owner === site.id ? 'delivered' : 'source-refused' };
  });
}

// --- Trace -------------------------------------------------------------------------------

const SITE_NAME: Record<Site['id'], LocalizedText> = { branch: L('Branch', 'Chi nhánh'), warehouse: L('Warehouse', 'Nhà kho') };
const NODES: TraceNode[] = [
  { id: 'hq', kind: 'server', label: L('Headquarters', 'Trụ sở'), caption: '10.20.0.0/16', position: { x: 0, y: 140 } },
  { id: 'hub', kind: 'firewall', label: L('VPN hub', 'VPN hub'), caption: 'wg0 10.8.0.1', position: { x: 260, y: 140 } },
  ...SITES.map((site, index): TraceNode => ({ id: site.id, kind: 'router', label: SITE_NAME[site.id], caption: site.lan, position: { x: 540, y: 20 + index * 240 } })),
];
const LINKS = [
  { id: 'hq-hub', a: 'hq', b: 'hub' },
  ...SITES.map((site) => ({ id: `hub-${site.id}`, a: 'hub', b: site.id, label: 'WireGuard' })),
];

const ownerPanel = (world: HubWorld): StatePanel => ({ id: 'owners', nodeId: 'hub', title: L('AllowedIPs in the running kernel', 'AllowedIPs trong kernel đang chạy'), columns: ['peer', 'AllowedIPs'], rows: SITES.map((site) => [SITE_NAME[site.id], prefixesOf(cryptokeyTable(world.peers), site.id).join(', ') || '(none)']) });

export function branchTrace(fix?: string): Trace {
  const world = worldFor(fix);
  const t = traceBuilder({ id: `wireguard-silent-branch${fix ? `-${fix}` : ''}`, title: L('Headquarters and two sites', 'Trụ sở và hai cơ sở'), nodes: NODES, links: LINKS, lanes: NODES.map((node) => node.id) });
  const results = flows(world);
  for (const flow of results) {
    const { site } = flow;
    t.phase(SITE_NAME[site.id]);
    t.hop('hq', 'hub', { title: say('Connection to {h}', 'Kết nối tới {h}', { h: site.host }), detail: say('From {hq}.', 'Từ {hq}.', { hq: HQ_HOST }) });
    if (flow.out === 'no-route') t.local('hub', { title: L('Nowhere to send it', 'Không có nơi để gửi'), detail: say('No tunnel route and no peer for {h}. The packet follows the default route to the internet and is lost.', 'Không có route vào tunnel và không peer nào cho {h}. Gói tin đi theo default route ra Internet và mất hút.', { h: site.host }), status: 'error' });
    else t.hop('hub', flow.sentTo ?? site.id, { title: flow.out === 'delivered' ? L('Encrypted for the right site', 'Mã hoá cho đúng cơ sở') : L('Encrypted for the wrong site', 'Mã hoá cho sai cơ sở'), detail: flow.out === 'delivered' ? L('The host answers.', 'Máy đích trả lời.') : L('This router has no such network behind it. The packet ends here.', 'Router này không có mạng nào như vậy phía sau. Gói tin dừng ở đây.'), status: flow.out === 'delivered' ? 'success' : 'error' });
    t.hop(site.id, 'hub', { title: say('Connection from {h}', 'Kết nối từ {h}', { h: site.host }), detail: flow.in === 'delivered' ? L('The source belongs to this peer.', 'Địa chỉ nguồn thuộc về peer này.') : L('Decrypted correctly, then dropped, because the source does not belong to this peer.', 'Giải mã đúng, rồi bị bỏ, vì địa chỉ nguồn không thuộc về peer này.'), status: flow.in === 'delivered' ? 'delivered' : 'dropped' });
  }
  const working = results.filter((flow) => flow.out === 'delivered' && flow.in === 'delivered').length;
  const ok = working === SITES.length;
  t.phase(undefined);
  t.local('hub', { title: say('{n} of 2 sites work', '{n}/2 cơ sở hoạt động', { n: working }), detail: L('Both handshakes are fresh the whole time.', 'Suốt thời gian đó cả hai handshake đều mới.'), status: ok ? 'success' : 'error', state: [ownerPanel(world)] });
  const list = (key: 'branch' | 'warehouse') => results.some((flow) => flow.site.id === key && flow.out === 'delivered' && flow.in === 'delivered');
  return t.build({ ok, code: ok ? 'both-sites' : working === 1 ? 'one-site' : 'no-site', summary: ok ? L('Headquarters reaches both sites, and both reach headquarters.', 'Trụ sở tới được cả hai cơ sở, và cả hai đều tới được trụ sở.') : say('{n} of 2 sites can exchange traffic with headquarters.', '{n}/2 cơ sở trao đổi được lưu lượng với trụ sở.', { n: working }) }, { branch: list('branch'), warehouse: list('warehouse') });
}

// --- Diagnostics -------------------------------------------------------------------------

const broken = () => worldFor();

function wgShow(): string {
  const table = cryptokeyTable(broken().peers);
  const lines = ['hub# wg show wg0', 'interface: wg0', `  public key: ${HUB_KEY}`, '  private key: (hidden)', '  listening port: 51820'];
  for (const site of SITES) lines.push('', `peer: ${site.key}`, `  endpoint: ${site.endpoint}`, `  allowed ips: ${prefixesOf(table, site.id).join(', ') || '(none)'}`, `  latest handshake: ${site.handshake}`, `  transfer: ${site.transfer}`);
  return lines.join('\n');
}

function ping(): string {
  const [flow] = flows(broken());
  const target = flow?.site.host ?? '';
  const ok = flow?.out === 'delivered';
  return [`hq$ ping -c 3 -W 1 ${target}`, `PING ${target} (${target}) 56(84) bytes of data.`, ...(ok ? [1, 2, 3].map((n) => `64 bytes from ${target}: icmp_seq=${n} ttl=62 time=11.4 ms`) : []), '', `--- ${target} ping statistics ---`, ok ? '3 packets transmitted, 3 received, 0% packet loss, time 2003ms' : '3 packets transmitted, 0 received, 100% packet loss, time 2047ms'].join('\n');
}

function routes(): string {
  const world = broken();
  return SITES.flatMap((site) => {
    const flow = flows(world).find((item) => item.site.id === site.id);
    return [`hub$ ip route get ${site.host}`, flow?.out === 'no-route' ? `${site.host} via 203.0.113.1 dev eth0 src 203.0.113.10 uid 1000` : `${site.host} dev wg0 src 10.8.0.1 uid 1000`, '    cache'];
  }).join('\n');
}

/** What arrives on the tunnel interface of each site while headquarters pings the branch. */
function siteCaptures(): string {
  const world = broken();
  const [branchFlow] = flows(world);
  return SITES.map((site) => {
    const seen = branchFlow?.sentTo === site.id ? [1, 2, 3].map((n) => `14:07:0${n}.118204 IP ${HQ_HOST} > ${branchFlow.site.host}: ICMP echo request, id 4121, seq ${n}, length 64`) : [];
    return [`${site.id}-router# timeout 5 tcpdump -ni wg0 icmp`, ...seen, `${seen.length} packets captured`].join('\n');
  }).join('\n\n');
}

function kernelLog(): string {
  const lines = ['hub# echo module wireguard +p > /sys/kernel/debug/dynamic_debug/control', 'hub# dmesg | tail -n 4'];
  flows(broken()).forEach((flow, index) => {
    if (flow.in === 'source-refused') for (const n of [0, 1]) lines.push(`[81224.${310 + index * 40 + n * 511}077] wireguard: wg0: Packet has unallowed src IP (${flow.site.host}) from peer ${index + 7} (${flow.site.endpoint})`);
  });
  return lines.join('\n');
}

const lanAddresses = () => SITES.map((site) => [`${site.id}-router$ ip -br -4 addr`, 'lo               UNKNOWN        127.0.0.1/8', `lan0             UP             ${site.lan.replace('.0.0/16', '.0.1/16')}`, `wg0              UNKNOWN        ${site.tunnelIp}/32`].join('\n')).join('\n\n');

const FEEDBACK: Record<BranchFix, LocalizedText> = {
  'restart-branch': L(
    'A new handshake gives both ends new session keys. The old ones were fine: the last handshake was seconds ago. The table that says which prefix belongs to which peer lives on the hub, and it has not changed.',
    'Handshake mới cho hai đầu khoá phiên mới. Khoá cũ vốn vẫn tốt: handshake gần nhất mới cách đây vài giây. Bảng cho biết prefix nào thuộc peer nào nằm trên hub, và nó không hề thay đổi.',
  ),
  'static-route': L(
    'The kernel already sends 10.30.0.0/16 to wg0. A gateway address in the route does not help, because WireGuard has no neighbours and no ARP. It looks at the destination of the packet, not at the next hop, and picks the peer from AllowedIPs.',
    'Kernel vốn đã gửi 10.30.0.0/16 vào wg0. Thêm địa chỉ gateway vào route không giúp được gì, vì WireGuard không có láng giềng cũng không có ARP. Nó nhìn vào đích của gói tin, không nhìn next hop, rồi chọn peer theo AllowedIPs.',
  ),
  'readd-branch': L(
    'The branch is back, and that proves what went wrong: setting the prefix on one peer removes it from the other. But the warehouse is still cut off, since its real network was never listed anywhere. And the change lives in the kernel only. The next restart loads the file, where the warehouse comes last and wins again.',
    'Chi nhánh đã hoạt động lại, và điều đó cho thấy lỗi nằm ở đâu: đặt prefix cho peer này sẽ gỡ nó khỏi peer kia. Nhưng nhà kho vẫn bị cắt, vì mạng thật của nó chưa từng được khai báo ở đâu. Hơn nữa thay đổi này chỉ nằm trong kernel. Lần khởi động lại sau sẽ nạp file, nơi nhà kho đứng cuối và lại thắng.',
  ),
  wide: L(
    'The /15 covers both networks, but it is again the same prefix on two peers, and only the last one keeps it. Now the warehouse works and the branch does not. Two peers can overlap only when one prefix is more specific than the other.',
    '/15 phủ cả hai mạng, nhưng vẫn lại là cùng một prefix trên hai peer, và chỉ peer cuối giữ được nó. Giờ nhà kho hoạt động còn chi nhánh thì không. Hai peer chỉ có thể chồng lấn khi prefix của bên này cụ thể hơn của bên kia.',
  ),
  'correct-warehouse': L(
    'Every prefix now has the owner that really stands behind it. The branch gets 10.30.0.0/16 back, and the warehouse can use its own 10.31.0.0/16 for the first time. Restarting wg-quick also adds the missing kernel route for 10.31.0.0/16; `wg syncconf` alone would not.',
    'Giờ mỗi prefix thuộc đúng về nơi thật sự đứng sau nó. Chi nhánh lấy lại 10.30.0.0/16, và nhà kho lần đầu dùng được 10.31.0.0/16 của chính mình. Khởi động lại wg-quick cũng thêm route còn thiếu cho 10.31.0.0/16 vào kernel; chỉ chạy `wg syncconf` thì không.',
  ),
};

export const silentBranch: ChallengeDefinition = {
  brief: L(
    'All sites connect to a WireGuard hub at headquarters. Yesterday evening a colleague added the new warehouse to `/etc/wireguard/wg0.conf` on the hub, restarted the tunnel, saw a handshake and went home. This morning the branch office, which has worked for two years, cannot reach the ERP server, and headquarters cannot reach the branch’s printers. The warehouse reports that “the VPN is connected but nothing loads”. The internet lines of all sites are fine.',
    'Mọi cơ sở đều nối tới một WireGuard hub ở trụ sở. Tối qua một đồng nghiệp thêm nhà kho mới vào `/etc/wireguard/wg0.conf` trên hub, khởi động lại tunnel, thấy có handshake rồi về nhà. Sáng nay chi nhánh, vốn chạy tốt suốt hai năm, không tới được máy chủ ERP, còn trụ sở không tới được các máy in của chi nhánh. Nhà kho thì báo “VPN đã kết nối nhưng không tải được gì”. Đường Internet của mọi cơ sở đều ổn.',
  ),
  objective: L('Headquarters and both sites reach each other, and it stays that way after a restart.', 'Trụ sở và cả hai cơ sở tới được nhau, và vẫn như vậy sau khi khởi động lại.'),
  symptom: () => branchTrace(),
  diagnostics: [
    { id: 'ping', label: L('Ping a host in the branch from headquarters', 'Ping một máy ở chi nhánh từ trụ sở'), command: 'ping -c 3 -W 1 10.30.4.20', run: ping },
    { id: 'wg-show', label: L('State of the tunnel on the hub', 'Trạng thái tunnel trên hub'), command: 'wg show wg0', run: wgShow },
    { id: 'routes', label: L('Kernel routes on the hub', 'Route trong kernel của hub'), command: 'ip route get …', run: routes },
    { id: 'captures', label: L('Captures at both sites while headquarters pings the branch', 'Bắt gói tại hai cơ sở trong lúc trụ sở ping chi nhánh'), command: 'tcpdump -ni wg0 icmp', run: siteCaptures },
    { id: 'dmesg', label: L('Debug messages of the kernel module on the hub', 'Thông điệp debug của kernel module trên hub'), command: 'dmesg | tail', run: kernelLog },
    { id: 'addresses', label: L('Addresses of the two site routers', 'Địa chỉ trên router của hai cơ sở'), command: 'ip -br -4 addr', run: lanAddresses },
  ],
  fixes: [
    { id: 'restart-branch', label: L('Restart WireGuard on the branch router to force a new handshake', 'Khởi động lại WireGuard trên router chi nhánh để buộc handshake lại') },
    { id: 'static-route', label: L('On the hub: `ip route replace 10.30.0.0/16 via 10.8.0.10 dev wg0 onlink`', 'Trên hub: `ip route replace 10.30.0.0/16 via 10.8.0.10 dev wg0 onlink`') },
    { id: 'readd-branch', label: L('On the hub: `wg set wg0 peer <branch> allowed-ips 10.8.0.10/32,10.30.0.0/16`', 'Trên hub: `wg set wg0 peer <chi nhánh> allowed-ips 10.8.0.10/32,10.30.0.0/16`') },
    { id: 'wide', label: L('Give both peers `10.30.0.0/15`, which covers both networks, and restart', 'Cho cả hai peer `10.30.0.0/15`, phủ cả hai mạng, rồi khởi động lại') },
    { id: 'correct-warehouse', label: L('In `wg0.conf`, change the warehouse’s AllowedIPs from `10.30.0.0/16` to `10.31.0.0/16`, and restart `wg-quick@wg0`', 'Trong `wg0.conf`, đổi AllowedIPs của nhà kho từ `10.30.0.0/16` thành `10.31.0.0/16`, rồi khởi động lại `wg-quick@wg0`') },
  ],
  attempt(fixId) {
    const trace = branchTrace(fixId);
    return { solved: trace.outcome.ok, trace, feedback: FEEDBACK[fixId as BranchFix] ?? L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L('A fresh handshake says that keys and UDP work. It says nothing about which inner addresses a peer may use. What else does `wg show` print for each peer?', 'Handshake mới cho biết khoá và UDP hoạt động. Nó không nói gì về việc một peer được dùng những địa chỉ bên trong nào. `wg show` còn in ra gì cho mỗi peer?'),
    L('Follow one ping from headquarters to 10.30.4.20. At which of the two sites does it arrive?', 'Lần theo một gói ping từ trụ sở tới 10.30.4.20. Nó tới cơ sở nào trong hai nơi?'),
    L('Compare each site’s AllowedIPs on the hub with the address of `lan0` on that site’s router.', 'So AllowedIPs của từng cơ sở trên hub với địa chỉ của `lan0` trên router ở cơ sở đó.'),
  ],
  solution: L(
    'The warehouse’s peer entry was copied from the branch, and its AllowedIPs still said 10.30.0.0/16. In WireGuard a prefix belongs to exactly one peer. When the same prefix is configured again, it moves to the later peer without an error or a warning. Packets for the branch were encrypted for the warehouse, and packets from the branch were decrypted and dropped, because their source now belonged to somebody else. The warehouse’s real network, 10.31.0.0/16, was not listed at all, so it did not work either. Correcting the file fixes both sites, and it lasts. As a safeguard, keep one table of all sites with their networks and generate the peer entries from it, and after each change compare `wg show wg0 allowed-ips` with that table. A handshake alone is no test: ping one host in **every** site.',
    'Mục peer của nhà kho được chép từ chi nhánh, và AllowedIPs của nó vẫn ghi 10.30.0.0/16. Trong WireGuard, một prefix thuộc về đúng một peer. Khi cùng một prefix được khai báo lần nữa, nó chuyển sang peer đứng sau mà không có lỗi hay cảnh báo nào. Gói tin gửi cho chi nhánh bị mã hoá cho nhà kho, còn gói tin từ chi nhánh được giải mã rồi bị bỏ, vì địa chỉ nguồn giờ thuộc về bên khác. Mạng thật của nhà kho, 10.31.0.0/16, hoàn toàn không được khai báo nên nó cũng không chạy. Sửa file sẽ chữa cả hai cơ sở, và giữ được lâu dài. Để phòng ngừa, hãy giữ một bảng duy nhất ghi mọi cơ sở và mạng của chúng rồi sinh các mục peer từ đó, và sau mỗi thay đổi hãy so `wg show wg0 allowed-ips` với bảng ấy. Chỉ có handshake thì chưa phải là kiểm thử: hãy ping một máy ở **mọi** cơ sở.',
  ),
};
