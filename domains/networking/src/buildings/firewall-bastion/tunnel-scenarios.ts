import { L, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type Packet, type StatePanel, type Trace, type TraceBuilder, type TraceNode } from '@techverse/lab-engine';
import { say } from '../../sim';
import { cryptokeyTable, HANDSHAKE_BYTES, outerSize, peerFor, type Peer, prefixesOf, TIMERS } from './wireguard';

const HUB = '203.0.113.10:51820';
const WIFI = '198.51.100.23:41641';
const MOBILE = '192.0.2.77:20931';
const LAPTOP = '10.8.0.2';
const GIT = '10.20.5.10';
const MTU = 1420;

const LAPTOP_PEERS: Peer[] = [{ id: 'hub', allowedIps: ['10.8.0.1/32', '10.20.0.0/16'] }];
const HUB_PEERS: Peer[] = [
  { id: 'laptop', allowedIps: ['10.8.0.2/32'] },
  { id: 'phone', allowedIps: ['10.8.0.3/32'] },
];

const NODES: TraceNode[] = [
  { id: 'laptop', kind: 'client', label: L('Laptop', 'Laptop'), caption: 'wg0 10.8.0.2', position: { x: 0, y: 140 } },
  { id: 'net', kind: 'internet', label: L('Internet', 'Internet'), caption: L('sees UDP only', 'chỉ thấy UDP'), position: { x: 240, y: 140 } },
  { id: 'hub', kind: 'firewall', label: L('VPN gateway', 'VPN gateway'), caption: 'wg0 10.8.0.1', position: { x: 480, y: 140 } },
  { id: 'git', kind: 'server', label: L('git.internal', 'git.internal'), caption: GIT, position: { x: 720, y: 140 } },
];
const LINKS = [
  { id: 'laptop-net', a: 'laptop', b: 'net' },
  { id: 'net-hub', a: 'net', b: 'hub' },
  { id: 'hub-git', a: 'hub', b: 'git', label: '10.20.0.0/16' },
];

const peerPanel = (node: 'laptop' | 'hub', peers: Peer[], endpoints: Record<string, string>): StatePanel => ({
  id: `peers-${node}`,
  nodeId: node,
  title: node === 'hub' ? L('Peers on the gateway', 'Các peer trên gateway') : L('Peers on the laptop', 'Các peer trên laptop'),
  columns: ['peer', 'AllowedIPs', 'endpoint'],
  rows: peers.map((peer) => [peer.id, prefixesOf(cryptokeyTable(peers), peer.id).join(', '), endpoints[peer.id] ?? L('(none)', '(chưa có)')]),
});

const tunnelled = (id: string, src: string, dst: string, inner: { src: string; dst: string; bytes: number; text: string }): Packet => ({
  id,
  summary: `IP ${src} > ${dst}: UDP, length ${outerSize(inner.bytes, MTU) - 28}`,
  tone: 'udp',
  layers: [
    { name: 'IPv4', summary: 'outer', fields: [{ name: 'Source', value: src.split(':')[0] ?? '' }, { name: 'Destination', value: dst.split(':')[0] ?? '' }] },
    { name: 'UDP', fields: [{ name: 'Source port', value: src.split(':')[1] ?? '' }, { name: 'Destination port', value: dst.split(':')[1] ?? '' }] },
    { name: 'WireGuard', summary: 'type 4, transport data', fields: [{ name: 'Receiver index', value: '0x5d1f07a2', note: L('Tells the receiver which session, and so which peer, this belongs to.', 'Cho bên nhận biết gói thuộc phiên nào, tức là của peer nào.') }, { name: 'Counter', value: '1', note: L('Nonce and replay protection in one.', 'Vừa là nonce vừa chống gửi lại.') }] },
    { name: 'IPv4 (encrypted)', summary: inner.text, fields: [{ name: 'Source', value: inner.src }, { name: 'Destination', value: inner.dst }] },
  ],
});

const plainPacket = (id: string, src: string, dst: string, text: string): Packet => ({ id, summary: `IP ${src} > ${dst}: ${text}`, tone: 'icmp', layers: [{ name: 'IPv4', fields: [{ name: 'Source', value: src }, { name: 'Destination', value: dst }] }] });

function across(t: TraceBuilder, from: 'laptop' | 'hub', step: { title: LocalizedText; detail: LocalizedText; packet?: Packet }) {
  t.hop(from, 'net', step);
  t.hop('net', from === 'laptop' ? 'hub' : 'laptop', step);
}

function start(kind: TunnelCase, title: LocalizedText) {
  return traceBuilder({ id: `wireguard-${kind}`, title, nodes: NODES, links: LINKS, lanes: NODES.map((node) => node.id) });
}

export type TunnelCase = 'ping' | 'roaming' | 'filtered';

function pingScenario(): Trace {
  const t = start('ping', L('A first packet through the tunnel', 'Gói tin đầu tiên qua tunnel'));
  const out = peerFor(cryptokeyTable(LAPTOP_PEERS), GIT);
  t.phase(L('Which peer?', 'Peer nào?'));
  t.local('laptop', { title: say('Destination {ip}', 'Đích {ip}', { ip: GIT }), detail: say('The routing table sends the packet to wg0. WireGuard then looks for the peer whose AllowedIPs contain {ip}: `{p}` belongs to the gateway.', 'Bảng định tuyến gửi gói tin vào wg0. Sau đó WireGuard tìm peer có AllowedIPs chứa {ip}: `{p}` thuộc về gateway.', { ip: GIT, p: out?.prefix ?? '-' }), state: [peerPanel('laptop', LAPTOP_PEERS, { hub: HUB })] });
  t.phase(L('Handshake', 'Handshake'));
  across(t, 'laptop', { title: L('Handshake initiation', 'Handshake initiation'), detail: say('{b} bytes of UDP. It holds a fresh ephemeral key, the laptop’s public key in encrypted form and a timestamp against replay. Only the owner of the gateway’s private key can open it.', '{b} byte UDP. Nó chứa một khoá tạm thời mới, public key của laptop ở dạng mã hoá và một dấu thời gian chống gửi lại. Chỉ chủ của private key trên gateway mới mở được.', { b: HANDSHAKE_BYTES.initiation }) });
  t.local('hub', { title: L('A known public key', 'Một public key quen thuộc'), detail: L('The key inside is in the peer list, so the gateway answers, and it notes where the packet came from. For an unknown key it would stay silent: from outside, the port looks filtered.', 'Khoá bên trong có trong danh sách peer, nên gateway trả lời, đồng thời ghi lại nơi gói tin xuất phát. Với khoá lạ nó sẽ im lặng: nhìn từ ngoài, cổng này trông như bị lọc.'), state: [peerPanel('hub', HUB_PEERS, { laptop: WIFI })] });
  across(t, 'hub', { title: L('Handshake response', 'Handshake response'), detail: say('{b} bytes. After one round trip both sides have session keys, and they repeat this about every {s} s while traffic flows.', '{b} byte. Sau một lượt đi về, hai bên đã có khoá phiên, và lặp lại việc này khoảng mỗi {s} s khi còn lưu lượng.', { b: HANDSHAKE_BYTES.response, s: TIMERS.rekeyAfter }) });
  t.phase(L('Encapsulation', 'Đóng gói'));
  across(t, 'laptop', { title: L('The ping, inside UDP', 'Gói ping, nằm trong UDP'), detail: say('The 84-byte ping becomes a UDP packet of {n} bytes on the wire. The internet sees two public addresses and encrypted bytes.', 'Gói ping 84 byte trở thành gói UDP {n} byte trên đường truyền. Internet chỉ thấy hai địa chỉ công khai và các byte đã mã hoá.', { n: outerSize(84, MTU) }), packet: tunnelled('data', WIFI, HUB, { src: LAPTOP, dst: GIT, bytes: 84, text: 'ICMP echo request' }) });
  const source = peerFor(cryptokeyTable(HUB_PEERS), LAPTOP);
  t.local('hub', { title: L('Decrypt, then check the source', 'Giải mã, rồi kiểm tra nguồn'), detail: say('The packet came from peer {peer} and carries source {ip}. The table says that {ip} belongs to {owner}. They match, so the packet enters the normal network stack, where forwarding and firewall rules apply.', 'Gói tin tới từ peer {peer} và mang địa chỉ nguồn {ip}. Bảng cho biết {ip} thuộc về {owner}. Hai bên khớp nhau, nên gói tin đi vào ngăn xếp mạng bình thường, nơi forwarding và luật firewall được áp dụng.', { peer: 'laptop', ip: LAPTOP, owner: source?.peer ?? '-' }), status: 'success' });
  t.hop('hub', 'git', { title: L('ICMP echo request', 'ICMP echo request'), detail: L('Unwrapped, on the office LAN.', 'Đã mở gói, trên LAN văn phòng.'), packet: plainPacket('plain', LAPTOP, GIT, 'ICMP echo request') });
  t.hop('git', 'hub', { title: L('ICMP echo reply', 'ICMP echo reply'), detail: L('The office router has a route for 10.8.0.0/24 to the VPN gateway, so the reply finds its way back.', 'Router văn phòng có route cho 10.8.0.0/24 về VPN gateway, nên gói trả lời tìm được đường về.'), packet: plainPacket('reply', GIT, LAPTOP, 'ICMP echo reply') });
  across(t, 'hub', { title: L('The reply, encrypted', 'Gói trả lời, đã mã hoá'), detail: say('Destination {ip} belongs to peer laptop, whose endpoint is {e}.', 'Đích {ip} thuộc về peer laptop, có endpoint là {e}.', { ip: LAPTOP, e: WIFI }), packet: tunnelled('data-back', HUB, WIFI, { src: GIT, dst: LAPTOP, bytes: 84, text: 'ICMP echo reply' }) });
  return t.build({ ok: true, code: 'delivered', summary: L('One round trip for keys, then every packet is looked up by destination on the way out and by source on the way in.', 'Một lượt đi về để có khoá, sau đó mỗi gói tin được tra theo đích khi đi ra và theo nguồn khi đi vào.') }, { outer: outerSize(84, MTU) });
}

function roamingScenario(): Trace {
  const t = start('roaming', L('The laptop changes networks', 'Laptop đổi mạng'));
  t.phase(L('On Wi-Fi', 'Trên Wi-Fi'));
  t.local('hub', { title: L('Current endpoint', 'Endpoint hiện tại'), detail: L('The gateway’s configuration contains no address for the laptop. It learned this one from the last valid packet.', 'Cấu hình của gateway không có địa chỉ nào cho laptop. Nó học địa chỉ này từ gói tin hợp lệ gần nhất.'), state: [peerPanel('hub', HUB_PEERS, { laptop: WIFI })] });
  t.phase(L('Out of the door', 'Ra khỏi cửa'));
  t.local('laptop', { title: L('Wi-Fi is gone, mobile data takes over', 'Mất Wi-Fi, chuyển sang mạng di động'), detail: say('The public address changes from {a} to {b}. The tunnel address {ip} stays.', 'Địa chỉ công khai đổi từ {a} sang {b}. Địa chỉ trong tunnel {ip} giữ nguyên.', { a: WIFI, b: MOBILE, ip: LAPTOP }) });
  t.hop('hub', 'net', { title: L('A packet to the old address', 'Một gói tới địa chỉ cũ'), detail: L('The gateway does not know about the move yet, so this one is lost. TCP inside the tunnel will resend it.', 'Gateway chưa biết về việc đổi mạng nên gói này bị mất. TCP bên trong tunnel sẽ gửi lại.'), status: 'dropped' });
  t.hop('laptop', 'net', { title: L('The next packet from the laptop', 'Gói tiếp theo từ laptop'), detail: L('Same session, same keys, new outer source address. No new handshake is needed.', 'Vẫn phiên cũ, khoá cũ, chỉ địa chỉ nguồn bên ngoài là mới. Không cần handshake lại.'), packet: tunnelled('roam', MOBILE, HUB, { src: LAPTOP, dst: GIT, bytes: 84, text: 'TCP' }) });
  t.hop('net', 'hub', { title: L('The next packet from the laptop', 'Gói tiếp theo từ laptop'), detail: L('It decrypts correctly, so it must come from the laptop.', 'Nó giải mã đúng, nên chắc chắn là của laptop.'), packet: tunnelled('roam-2', MOBILE, HUB, { src: LAPTOP, dst: GIT, bytes: 84, text: 'TCP' }) });
  t.local('hub', { title: L('Endpoint updated', 'Cập nhật endpoint'), detail: L('WireGuard follows the key, not the address. A forged packet from another address cannot move the endpoint, because it would fail authentication.', 'WireGuard bám theo khoá, không bám theo địa chỉ. Gói giả mạo từ một địa chỉ khác không thể dời endpoint, vì nó không qua được bước xác thực.'), status: 'success', state: [peerPanel('hub', HUB_PEERS, { laptop: MOBILE })] });
  across(t, 'hub', { title: L('Replies go to the new address', 'Gói trả lời tới địa chỉ mới'), detail: L('The SSH session inside the tunnel never noticed. This only works when the laptop speaks first: if it has nothing to send, the gateway keeps using the old address.', 'Phiên SSH bên trong tunnel không hề hay biết. Điều này chỉ xảy ra khi laptop lên tiếng trước: nếu nó không có gì để gửi, gateway vẫn dùng địa chỉ cũ.') });
  return t.build({ ok: true, code: 'roamed', summary: L('One authenticated packet from the new network was enough to move the tunnel.', 'Chỉ một gói tin đã xác thực từ mạng mới là đủ để dời tunnel.') });
}

function filteredScenario(): Trace {
  const t = start('filtered', L('The right key, the wrong source address', 'Đúng khoá, sai địa chỉ nguồn'));
  const source = '192.168.56.12';
  const owner = peerFor(cryptokeyTable(HUB_PEERS), source);
  t.phase(L('A virtual machine behind the laptop', 'Một máy ảo phía sau laptop'));
  t.local('laptop', { title: say('The VM {ip} pings git.internal', 'Máy ảo {ip} ping git.internal', { ip: source }), detail: L('The laptop forwards for a virtual machine without translating its address. The destination matches the gateway’s AllowedIPs, so the packet is encrypted and sent.', 'Laptop chuyển tiếp cho một máy ảo mà không dịch địa chỉ của nó. Đích khớp với AllowedIPs của gateway, nên gói tin được mã hoá và gửi đi.'), state: [peerPanel('laptop', LAPTOP_PEERS, { hub: HUB })] });
  across(t, 'laptop', { title: L('Encrypted and valid', 'Đã mã hoá và hợp lệ'), detail: L('Nothing is wrong with this packet on the way.', 'Trên đường đi, gói tin này không có gì sai.'), packet: tunnelled('vm', WIFI, HUB, { src: source, dst: GIT, bytes: 84, text: 'ICMP echo request' }) });
  t.phase(L('Two checks on the gateway', 'Hai bước kiểm tra trên gateway'));
  t.local('hub', { title: L('First check: the key', 'Bước một: khoá'), detail: L('The receiver index leads to the session of peer laptop, and the packet decrypts correctly. The gateway even refreshes the endpoint of the laptop. A valid key gets a packet this far, and no further.', 'Receiver index dẫn tới phiên của peer laptop, và gói tin giải mã đúng. Gateway còn cập nhật cả endpoint của laptop. Khoá hợp lệ chỉ đưa gói tin tới được đây.'), status: 'success' });
  t.local('hub', { title: L('Second check: the source address', 'Bước hai: địa chỉ nguồn'), detail: say('The session belongs to peer laptop, but {ip} belongs to {owner}. The packet is dropped without a reply. By default nothing is logged; only the error counter of wg0 grows.', 'Phiên này thuộc về peer laptop, nhưng {ip} thì thuộc về {owner}. Gói tin bị bỏ mà không có hồi âm. Mặc định không có log nào; chỉ bộ đếm lỗi của wg0 tăng lên.', { ip: source, owner: owner ? owner.peer : L('nobody', 'không peer nào') }), status: 'error', state: [peerPanel('hub', HUB_PEERS, { laptop: WIFI }), { id: 'dmesg', nodeId: 'hub', title: L('Kernel log with dynamic debug switched on', 'Log kernel khi đã bật dynamic debug'), rows: [[`wireguard: wg0: Packet has unallowed src IP (${source}) from peer 1 (${WIFI})`]] }] });
  t.local('laptop', { title: L('The VM sees a timeout', 'Máy ảo thấy timeout'), detail: L('`wg show` still reports a fresh handshake, so the tunnel looks healthy. Either add 192.168.56.0/24 to the laptop’s AllowedIPs on the gateway and give the office a route back, or translate the address on the laptop.', '`wg show` vẫn báo handshake mới, nên tunnel trông khoẻ mạnh. Hoặc thêm 192.168.56.0/24 vào AllowedIPs của laptop trên gateway và cho văn phòng một route về, hoặc dịch địa chỉ ngay trên laptop.'), status: 'error', duration: 3000 });
  return t.build({ ok: false, code: 'unallowed-source', summary: L('The gateway trusted the key, checked the inner source address, and dropped the packet.', 'Gateway tin khoá, kiểm tra địa chỉ nguồn bên trong, rồi bỏ gói tin.') });
}

export const tunnelScenario = (kind: TunnelCase): Trace => (kind === 'ping' ? pingScenario() : kind === 'roaming' ? roamingScenario() : filteredScenario());
