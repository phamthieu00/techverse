import { L, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type LabConfig, type LabDefinition, type StatePanel, type Trace, type TraceNode } from '@techverse/lab-engine';
import { say } from '../../sim';
import { badEntries, cryptokeyTable, outerSize, OVER_IPV4, type Peer, peerFor, prefixesOf, splitList } from './wireguard';

/** The mobile path between laptop and gateway, and what the check list allows. */
export const PATH = { mtu: 1440, natTimeoutS: 30 } as const;
export const LIMITS = { keepalivesPerHour: 200, ipv6Minimum: 1280 } as const;
const IDLE_MINUTES = 10;

const LAPTOP = '10.8.0.2';
const PHONE = '10.8.0.3';
const GIT = '10.20.5.10';
const BACKUP = '10.20.5.30';
const VIDEO = '203.0.113.50';
/** Addresses a stolen laptop could claim to be: the phone, and an unused tunnel address. */
const FOREIGN = [PHONE, '10.8.0.50'];

export interface TunnelConfig {
  /** AllowedIPs for the gateway, on the laptop. */
  laptopAllowed: string[];
  /** AllowedIPs for the laptop, on the gateway. */
  hubAllowed: string[];
  keepalive: number;
  mtu: number;
  lanReturn: 'none' | 'route' | 'masquerade';
}

const whole = (value: unknown, min: number, max: number, fallback: number) => (typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, Math.round(value))) : fallback);

export function labTunnel(config: LabConfig): TunnelConfig {
  return {
    laptopAllowed: splitList(String(config.laptopAllowed ?? '')),
    hubAllowed: splitList(String(config.hubAllowed ?? '')),
    keepalive: whole(config.keepalive, 0, 120, 0),
    mtu: whole(config.mtu, 1200, 1500, 1420),
    lanReturn: config.lanReturn === 'route' || config.lanReturn === 'masquerade' ? config.lanReturn : 'none',
  };
}

export type Stop = 'not-in-tunnel' | 'source-refused' | 'no-return-route' | 'wrong-peer' | 'laptop-refuses' | 'too-big' | 'nat-closed' | 'hidden';

export interface TunnelResult {
  bad: string[];
  /** Where a small request to git.internal ends, or null if it is answered. */
  request: Stop | null;
  /** The same for a full-size packet. */
  download: Stop | null;
  /** The backup server calls the laptop after ten idle minutes. */
  callback: Stop | null;
  videoDirect: boolean;
  /** Foreign addresses the gateway accepts from the laptop. */
  spoofable: string[];
  phoneReachable: boolean;
  keepalivesPerHour: number;
  outer: number;
}

export function runTunnel(config: TunnelConfig): TunnelResult {
  const laptop = cryptokeyTable([{ id: 'hub', allowedIps: config.laptopAllowed }]);
  const hub = hubTable(config);
  const outer = outerSize(config.mtu, config.mtu);

  const request = ((): Stop | null => {
    if (!peerFor(laptop, GIT)) return 'not-in-tunnel';
    if (peerFor(hub, LAPTOP)?.peer !== 'laptop') return 'source-refused';
    if (config.lanReturn === 'none') return 'no-return-route';
    return null;
  })();
  const natOpen = config.keepalive > 0 && config.keepalive < PATH.natTimeoutS;
  const callback = ((): Stop | null => {
    if (config.lanReturn === 'none') return 'no-return-route';
    // Masquerading lets the laptop out. Nothing on the LAN learns a way in.
    if (config.lanReturn === 'masquerade') return 'hidden';
    if (peerFor(hub, LAPTOP)?.peer !== 'laptop') return 'wrong-peer';
    if (!natOpen) return 'nat-closed';
    if (!peerFor(laptop, BACKUP)) return 'laptop-refuses';
    return null;
  })();
  return {
    bad: [...badEntries(config.laptopAllowed), ...badEntries(config.hubAllowed)],
    request,
    download: request ?? (outer > PATH.mtu ? 'too-big' : null),
    callback,
    videoDirect: peerFor(laptop, VIDEO) === null,
    spoofable: FOREIGN.filter((address) => peerFor(hub, address)?.peer === 'laptop'),
    phoneReachable: peerFor(hub, PHONE)?.peer === 'phone',
    keepalivesPerHour: config.keepalive === 0 ? 0 : Math.floor(3600 / config.keepalive),
    outer,
  };
}

const hubPeers = (config: TunnelConfig): Peer[] => [
  { id: 'phone', allowedIps: [`${PHONE}/32`] },
  { id: 'laptop', allowedIps: config.hubAllowed },
];
const hubTable = (config: TunnelConfig) => cryptokeyTable(hubPeers(config));

const STOP_TEXT: Record<Stop, LocalizedText> = {
  'not-in-tunnel': L('The laptop’s AllowedIPs do not cover 10.20.5.10, so wg-quick made no route for it and the packet leaves through the café network, where nobody knows that address.', 'AllowedIPs trên laptop không phủ 10.20.5.10, nên wg-quick không tạo route cho nó và gói tin đi ra mạng quán cà phê, nơi không ai biết địa chỉ này.'),
  'source-refused': L('The gateway decrypts the packet and drops it: source 10.8.0.2 is not in the AllowedIPs of the laptop’s peer entry.', 'Gateway giải mã gói tin rồi bỏ: nguồn 10.8.0.2 không nằm trong AllowedIPs của peer laptop.'),
  'no-return-route': L('git.internal answers to 10.8.0.2, but the office router has no route for 10.8.0.0/24 and sends the reply towards the internet.', 'git.internal trả lời về 10.8.0.2, nhưng router văn phòng không có route cho 10.8.0.0/24 và gửi gói trả lời ra Internet.'),
  'wrong-peer': L('On the gateway 10.8.0.2 does not belong to the laptop, so the packet cannot be encrypted for it.', 'Trên gateway, 10.8.0.2 không thuộc về laptop, nên không thể mã hoá gói tin cho nó.'),
  'laptop-refuses': L('The laptop decrypts the packet and drops it: source 10.20.5.30 is not in the gateway’s AllowedIPs.', 'Laptop giải mã gói tin rồi bỏ: nguồn 10.20.5.30 không nằm trong AllowedIPs của gateway.'),
  'too-big': L('The encrypted packet is larger than the mobile path allows. It is cut into fragments, and this carrier drops fragments.', 'Gói đã mã hoá lớn hơn mức đường truyền di động cho phép. Nó bị cắt thành fragment, và nhà mạng này bỏ các fragment.'),
  'nat-closed': L('The gateway sends to the last known endpoint, but the carrier’s NAT forgot that mapping after 30 seconds of silence.', 'Gateway gửi tới endpoint cuối cùng nó biết, nhưng NAT của nhà mạng đã quên ánh xạ đó sau 30 giây im lặng.'),
  hidden: L('Behind masquerading the laptop has no address on the LAN. The office router has no route for 10.8.0.2.', 'Đứng sau masquerade, laptop không có địa chỉ nào trên LAN. Router văn phòng không có route tới 10.8.0.2.'),
};

const NODES: TraceNode[] = [
  { id: 'laptop', kind: 'client', label: L('Laptop', 'Laptop'), caption: 'wg0 10.8.0.2', position: { x: 0, y: 100 } },
  { id: 'nat', kind: 'nat', label: L('Carrier NAT', 'NAT nhà mạng'), caption: `MTU ${PATH.mtu}, UDP ${PATH.natTimeoutS} s`, position: { x: 230, y: 100 } },
  { id: 'hub', kind: 'firewall', label: L('VPN gateway', 'VPN gateway'), caption: 'wg0 10.8.0.1', position: { x: 460, y: 100 } },
  { id: 'lan', kind: 'server', label: L('Office LAN', 'LAN văn phòng'), caption: '10.20.0.0/16', position: { x: 690, y: 100 } },
  { id: 'video', kind: 'internet', label: L('Video service', 'Dịch vụ họp video'), caption: VIDEO, position: { x: 460, y: 280 } },
];
const LINKS = [
  { id: 'l-n', a: 'laptop', b: 'nat' },
  { id: 'n-h', a: 'nat', b: 'hub' },
  { id: 'h-l', a: 'hub', b: 'lan' },
  { id: 'n-v', a: 'nat', b: 'video' },
  { id: 'h-v', a: 'hub', b: 'video' },
];

function configPanels(config: TunnelConfig): StatePanel[] {
  const terminal = (id: string, nodeId: string, title: LocalizedText, lines: string[]): StatePanel => ({ id, nodeId, title, rows: lines.map((line) => [line]) });
  return [
    terminal('laptop-conf', 'laptop', L('Laptop: /etc/wireguard/wg0.conf', 'Laptop: /etc/wireguard/wg0.conf'), ['[Interface]', `Address = ${LAPTOP}/32`, `MTU = ${config.mtu}`, '', '[Peer]', '# gateway', 'Endpoint = vpn.shop.example:51820', `AllowedIPs = ${config.laptopAllowed.join(', ')}`, ...(config.keepalive > 0 ? [`PersistentKeepalive = ${config.keepalive}`] : [])]),
    terminal('hub-conf', 'hub', L('Gateway: the peers', 'Gateway: các peer'), hubPeers(config).flatMap((peer) => ['[Peer]', `# ${peer.id}`, `AllowedIPs = ${peer.allowedIps.join(', ')}`, ''])),
  ];
}

export function tunnelTrace(config: TunnelConfig): Trace {
  const result = runTunnel(config);
  const t = traceBuilder({ id: 'wireguard-lab', title: L('A laptop on mobile data', 'Laptop dùng mạng di động'), nodes: NODES, links: LINKS, lanes: NODES.map((node) => node.id) });
  t.phase(L('Configuration', 'Cấu hình'));
  t.local('laptop', { title: L('wg-quick up wg0', 'wg-quick up wg0'), detail: result.bad.length > 0 ? say('These entries are not valid prefixes: {b}. The tunnel does not come up.', 'Các mục này không phải prefix hợp lệ: {b}. Tunnel không khởi động được.', { b: result.bad.join(', ') }) : L('Both ends load their peers. wg-quick also adds a route for every prefix in AllowedIPs.', 'Hai đầu nạp danh sách peer. wg-quick cũng thêm một route cho mỗi prefix trong AllowedIPs.'), status: result.bad.length > 0 ? 'error' : 'info', state: configPanels(config) });
  if (result.bad.length > 0) {
    return t.build({ ok: false, code: 'bad-config', summary: L('The configuration could not be parsed.', 'Không đọc được cấu hình.') }, { bad: result.bad.length, request: 'bad-config', download: 'bad-config', callback: 'bad-config', videoDirect: false, spoofable: 0, phoneReachable: false, keepalivesPerHour: 0, mtu: config.mtu });
  }

  t.phase(L('git fetch from the office', 'git fetch từ văn phòng'));
  t.hop('laptop', 'nat', { title: L('Request to 10.20.5.10', 'Yêu cầu tới 10.20.5.10'), detail: result.request === 'not-in-tunnel' ? L('Not in the tunnel, in the clear.', 'Không vào tunnel, đi ở dạng rõ.') : L('Encrypted, inside UDP.', 'Đã mã hoá, nằm trong UDP.'), status: result.request === 'not-in-tunnel' ? 'dropped' : 'delivered' });
  if (result.request !== 'not-in-tunnel') t.hop('nat', 'hub', { title: L('Request to 10.20.5.10', 'Yêu cầu tới 10.20.5.10'), detail: L('The carrier’s NAT rewrites the outer source address.', 'NAT của nhà mạng viết lại địa chỉ nguồn bên ngoài.') });
  if (result.request === null || result.request === 'no-return-route') t.hop('hub', 'lan', { title: L('Forwarded to git.internal', 'Chuyển tới git.internal'), detail: config.lanReturn === 'masquerade' ? L('The gateway replaces the source with its own LAN address.', 'Gateway thay địa chỉ nguồn bằng địa chỉ LAN của chính nó.') : L('Source 10.8.0.2, unchanged.', 'Nguồn 10.8.0.2, giữ nguyên.') });
  t.local(result.request === 'no-return-route' ? 'lan' : result.request === 'source-refused' ? 'hub' : 'laptop', { title: result.request ? L('No answer', 'Không có hồi âm') : L('Answered', 'Có hồi âm'), detail: result.request ? STOP_TEXT[result.request] : L('The small request and its answer both fit.', 'Yêu cầu nhỏ và gói trả lời đều đi lọt.'), status: result.request ? 'error' : 'success' });
  if (result.request === null) {
    t.hop('hub', 'nat', { title: L('A full-size packet of the download', 'Một gói cỡ đầy đủ của lần tải'), detail: say('{m} bytes inside, {o} bytes outside, path MTU {p}.', '{m} byte bên trong, {o} byte bên ngoài, path MTU {p}.', { m: config.mtu, o: result.outer, p: PATH.mtu }), status: result.download ? 'dropped' : 'delivered' });
    if (result.download) t.local('laptop', { title: L('The fetch hangs', 'Lần fetch bị treo'), detail: STOP_TEXT[result.download], status: 'error' });
  }

  t.phase(L('Meanwhile: a video call', 'Cùng lúc đó: một cuộc họp video'));
  t.hop('laptop', 'nat', { title: L('Video packets', 'Gói video'), detail: result.videoDirect ? L('No AllowedIPs entry covers this address, so it leaves directly.', 'Không mục AllowedIPs nào phủ địa chỉ này, nên nó đi thẳng ra ngoài.') : L('AllowedIPs cover this address too, so the call goes into the tunnel.', 'AllowedIPs cũng phủ địa chỉ này, nên cuộc họp đi vào tunnel.') });
  if (result.videoDirect) t.hop('nat', 'video', { title: L('Direct', 'Đi thẳng'), detail: L('One short path.', 'Một đường ngắn.'), status: 'success' });
  else {
    t.hop('nat', 'hub', { title: L('A detour', 'Đi đường vòng'), detail: L('The office pays for this traffic twice: once in, once out.', 'Văn phòng trả cho lưu lượng này hai lần: một lần vào, một lần ra.'), status: 'error' });
    t.hop('hub', 'video', { title: L('Out through the office', 'Ra ngoài qua văn phòng'), detail: L('Every call of every remote worker shares the office’s line.', 'Mọi cuộc họp của mọi người làm từ xa dùng chung đường truyền của văn phòng.'), status: 'error' });
  }

  t.phase(say('After {n} idle minutes', 'Sau {n} phút không hoạt động', { n: IDLE_MINUTES }));
  t.local('nat', { title: L('Keepalives', 'Keepalive'), detail: config.keepalive === 0 ? L('The laptop is silent. WireGuard sends nothing when there is nothing to send.', 'Laptop im lặng. WireGuard không gửi gì khi không có gì để gửi.') : say('One small packet every {k} s, {n} per hour.', 'Một gói nhỏ mỗi {k} s, {n} gói mỗi giờ.', { k: config.keepalive, n: result.keepalivesPerHour }), wait: IDLE_MINUTES * 60_000 });
  t.hop('lan', 'hub', { title: L('The backup server calls the laptop', 'Máy chủ backup gọi laptop'), detail: L('From 10.20.5.30 to 10.8.0.2.', 'Từ 10.20.5.30 tới 10.8.0.2.'), status: result.callback === 'no-return-route' || result.callback === 'hidden' ? 'dropped' : 'delivered' });
  t.local('hub', { title: result.callback ? L('The laptop does not hear it', 'Laptop không nghe thấy') : L('The laptop answers', 'Laptop trả lời'), detail: result.callback ? STOP_TEXT[result.callback] : L('The NAT mapping is still open, so the packet gets through.', 'Ánh xạ NAT vẫn mở, nên gói tin đi lọt.'), status: result.callback ? 'error' : 'success' });

  t.phase(L('If the laptop is stolen', 'Nếu laptop bị đánh cắp'));
  t.local('hub', { title: result.spoofable.length > 0 ? L('It can pose as others', 'Nó có thể giả làm máy khác') : L('It can only be itself', 'Nó chỉ có thể là chính nó'), detail: result.spoofable.length > 0 ? say('The gateway accepts these source addresses with the laptop’s key: {s}.', 'Gateway chấp nhận các địa chỉ nguồn này với khoá của laptop: {s}.', { s: result.spoofable.join(', ') }) : L('Any source address outside its AllowedIPs is dropped after decryption.', 'Mọi địa chỉ nguồn ngoài AllowedIPs của nó đều bị bỏ sau khi giải mã.'), status: result.spoofable.length > 0 || !result.phoneReachable ? 'error' : 'success', state: [{ id: 'owners', nodeId: 'hub', title: L('Who owns which prefix', 'Prefix nào thuộc về ai'), columns: ['peer', 'AllowedIPs'], rows: ['phone', 'laptop'].map((peer) => [peer, prefixesOf(hubTable(config), peer).join(', ') || '(none)']) }] });

  const quiet = result.keepalivesPerHour <= LIMITS.keepalivesPerHour;
  const ok = result.request === null && result.download === null && result.callback === null && result.videoDirect && result.spoofable.length === 0 && result.phoneReachable && quiet && config.mtu >= LIMITS.ipv6Minimum;
  return t.build(
    { ok, code: ok ? 'tunnel-works' : (result.request ?? result.download ?? result.callback ?? 'policy'), summary: ok ? L('The laptop reaches the office, the office reaches the laptop, and nothing else uses the tunnel.', 'Laptop tới được văn phòng, văn phòng tới được laptop, và không gì khác dùng tunnel.') : L('The tunnel is up, but not everything works as it should.', 'Tunnel đã lên, nhưng chưa phải mọi thứ đều chạy đúng.') },
    { bad: 0, request: result.request ?? 'ok', download: result.download ?? 'ok', callback: result.callback ?? 'ok', videoDirect: result.videoDirect, spoofable: result.spoofable.length, phoneReachable: result.phoneReachable, keepalivesPerHour: result.keepalivesPerHour, mtu: config.mtu },
  );
}

const reason = (fact: unknown, fine: LocalizedText): LocalizedText => STOP_TEXT[fact as Stop] ?? (fact === 'ok' ? fine : L('The tunnel did not come up.', 'Tunnel không khởi động được.'));

export const tunnelLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L(
    'Connect a laptop on mobile data to the office LAN, in both directions, without pulling its other traffic into the tunnel or giving it more rights than it needs.',
    'Nối một laptop dùng mạng di động với LAN văn phòng, theo cả hai chiều, mà không kéo lưu lượng khác của nó vào tunnel hay cho nó nhiều quyền hơn mức cần.',
  ),
  brief: say(
    'The gateway `vpn.shop.example` stands in the office network `10.20.0.0/16`. The tunnel network is `10.8.0.0/24`: gateway `.1`, laptop `.2`, phone `.3`. The mobile path has MTU {mtu}, drops fragments, and its NAT forgets a silent UDP flow after {nat} s. The office’s default router is another machine than the gateway. IP forwarding is on, and the firewall on the gateway allows everything between wg0 and the LAN. The laptop runs `wg-quick`, and both ends use the same MTU. WireGuard over IPv4 adds {o} bytes to every packet.',
    'Gateway `vpn.shop.example` đứng trong mạng văn phòng `10.20.0.0/16`. Mạng tunnel là `10.8.0.0/24`: gateway `.1`, laptop `.2`, điện thoại `.3`. Đường truyền di động có MTU {mtu}, bỏ các fragment, và NAT của nó quên một luồng UDP im lặng sau {nat} s. Router mặc định của văn phòng là một máy khác, không phải gateway. IP forwarding đã bật, và firewall trên gateway cho phép mọi thứ giữa wg0 và LAN. Laptop chạy `wg-quick`, và hai đầu dùng cùng một MTU. WireGuard trên IPv4 thêm {o} byte vào mỗi gói.',
    { mtu: PATH.mtu, nat: PATH.natTimeoutS, o: OVER_IPV4 },
  ),
  params: [
    { id: 'laptopAllowed', kind: 'text', label: L('On the laptop: AllowedIPs of the gateway', 'Trên laptop: AllowedIPs của gateway'), help: L('Prefixes separated by commas.', 'Các prefix cách nhau bằng dấu phẩy.'), placeholder: '192.0.2.0/24, 198.51.100.7/32', default: '10.8.0.0/24' },
    { id: 'hubAllowed', kind: 'text', label: L('On the gateway: AllowedIPs of the laptop', 'Trên gateway: AllowedIPs của laptop'), help: L('Prefixes separated by commas.', 'Các prefix cách nhau bằng dấu phẩy.'), placeholder: '192.0.2.0/24', default: '10.8.0.0/24' },
    { id: 'keepalive', kind: 'number', label: L('PersistentKeepalive on the laptop', 'PersistentKeepalive trên laptop'), help: L('0 switches it off, which is the default.', '0 là tắt, cũng là mặc định.'), min: 0, max: 120, step: 1, unit: 's', default: 0 },
    { id: 'mtu', kind: 'number', label: L('MTU of wg0', 'MTU của wg0'), min: 1200, max: 1500, step: 10, unit: 'bytes', default: 1420 },
    {
      id: 'lanReturn',
      kind: 'select',
      label: L('How the office finds the way back', 'Văn phòng tìm đường về thế nào'),
      options: [
        { value: 'none', label: L('Nothing special', 'Không làm gì') },
        { value: 'masquerade', label: L('Masquerade on the gateway', 'Masquerade trên gateway') },
        { value: 'route', label: L('Route for 10.8.0.0/24 on the office router', 'Route cho 10.8.0.0/24 trên router văn phòng') },
      ],
      default: 'none',
    },
  ],
  simulate: (config) => tunnelTrace(labTunnel(config)),
  evaluate(trace) {
    const facts = trace.facts ?? {};
    const up = facts.bad === 0;
    const perHour = Number(facts.keepalivesPerHour);
    const mtu = Number(facts.mtu);
    return [
      { id: 'request', label: L('The laptop gets an answer from git.internal', 'Laptop nhận được hồi âm từ git.internal'), passed: facts.request === 'ok', detail: reason(facts.request, L('Request and answer passed both AllowedIPs checks.', 'Yêu cầu và gói trả lời đều qua được hai lần kiểm tra AllowedIPs.')) },
      { id: 'download', label: L('A large download completes, and the tunnel can carry IPv6', 'Tải được tệp lớn, và tunnel mang được IPv6'), passed: facts.download === 'ok' && mtu >= LIMITS.ipv6Minimum, detail: facts.download === 'ok' && mtu < LIMITS.ipv6Minimum ? say('IPv6 needs an MTU of at least {n}.', 'IPv6 cần MTU tối thiểu {n}.', { n: LIMITS.ipv6Minimum }) : reason(facts.download, L('Full-size packets fit into the path.', 'Gói cỡ đầy đủ vừa với đường truyền.')) },
      { id: 'callback', label: say('After {n} idle minutes the office can still reach the laptop', 'Sau {n} phút không hoạt động, văn phòng vẫn tới được laptop', { n: IDLE_MINUTES }), passed: facts.callback === 'ok', detail: reason(facts.callback, L('Route, peer and NAT mapping are all in place.', 'Route, peer và ánh xạ NAT đều sẵn sàng.')) },
      { id: 'battery', label: say('At most {n} keepalives per hour', 'Tối đa {n} keepalive mỗi giờ', { n: LIMITS.keepalivesPerHour }), passed: up && perHour <= LIMITS.keepalivesPerHour, detail: say('{n} per hour. Each one wakes the radio of a battery-powered device.', '{n} gói mỗi giờ. Mỗi gói lại đánh thức sóng radio của một thiết bị chạy pin.', { n: perHour }) },
      { id: 'split', label: L('The video call does not go through the office', 'Cuộc họp video không đi vòng qua văn phòng'), passed: up && facts.videoDirect === true, detail: L('AllowedIPs on the laptop decide what enters the tunnel. `0.0.0.0/0` means everything.', 'AllowedIPs trên laptop quyết định thứ gì vào tunnel. `0.0.0.0/0` nghĩa là tất cả.') },
      { id: 'identity', label: L('With the laptop’s key only the laptop’s address can be used, and the phone keeps its own', 'Khoá của laptop chỉ dùng được với địa chỉ của laptop, và điện thoại giữ được địa chỉ của mình'), passed: up && Number(facts.spoofable) === 0 && facts.phoneReachable === true, detail: say('{n} foreign addresses are accepted from the laptop.', '{n} địa chỉ của máy khác được chấp nhận từ laptop.', { n: Number(facts.spoofable) }) },
    ];
  },
};
