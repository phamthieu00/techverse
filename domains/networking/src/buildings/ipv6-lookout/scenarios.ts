import { L, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type Packet, type StatePanel, type Trace, type TraceNode } from '@techverse/lab-engine';
import { say } from '../../sim';
import { eui64, fromNat64, opaqueId, solicitedNode, toNat64, withInterfaceId } from './ipv6';

const LAN = '2001:db8:4100:10::';
const MAC = '52:54:00:9c:1e:27';
const ROUTER = 'fe80::1';
const LINK_LOCAL = withInterfaceId('fe80::', opaqueId(`link/${MAC}`));
const STABLE = withInterfaceId(LAN, opaqueId(`stable/${LAN}`));
const TEMPORARY = withInterfaceId(LAN, opaqueId('temporary/day-1'));
const WEB = '2001:db8:80::443';

const terminal = (id: string, nodeId: string, title: LocalizedText, lines: string[]): StatePanel => ({ id, nodeId, title, rows: lines.map((line) => [line]) });
const icmp6 = (id: string, src: string, dst: string, text: string, fields: [string, string][] = []): Packet => ({
  id,
  summary: `IP6 ${src} > ${dst}: ICMP6, ${text}`,
  tone: 'icmp',
  layers: [
    { name: 'IPv6', fields: [{ name: 'Source', value: src }, { name: 'Destination', value: dst }] },
    { name: 'ICMPv6', summary: text, fields: fields.map(([name, value]) => ({ name, value })) },
  ],
});
const tcp6 = (id: string, src: string, dst: string, flags: string, bytes: number): Packet => ({
  id,
  summary: `IP6 ${src}.50112 > ${dst}.443: Flags [${flags}]`,
  tone: 'tcp',
  layers: [{ name: 'IPv6', summary: `${bytes} bytes`, fields: [{ name: 'Source', value: src }, { name: 'Destination', value: dst }] }, { name: 'TCP', fields: [{ name: 'Destination port', value: '443' }, { name: 'Flags', value: flags }] }],
});

// --- A laptop joins a network --------------------------------------------------------------

export function joinScenario(): Trace {
  const nodes: TraceNode[] = [
    { id: 'laptop', kind: 'client', label: L('Laptop', 'Laptop'), caption: MAC, position: { x: 0, y: 120 } },
    { id: 'lan', kind: 'switch', label: L('LAN', 'LAN'), caption: `${LAN}/64`, position: { x: 230, y: 120 } },
    { id: 'router', kind: 'router', label: L('Router', 'Router'), caption: ROUTER, position: { x: 460, y: 120 } },
    { id: 'web', kind: 'server', label: L('shop.example', 'shop.example'), caption: WEB, position: { x: 700, y: 120 } },
  ];
  const links = [{ id: 'l-s', a: 'laptop', b: 'lan' }, { id: 's-r', a: 'lan', b: 'router' }, { id: 'r-w', a: 'router', b: 'web' }];
  const t = traceBuilder({ id: 'ipv6-join', title: L('From no address to the first packet', 'Từ chưa có địa chỉ tới gói tin đầu tiên'), nodes, links, lanes: nodes.map((node) => node.id) });
  const addresses = (lines: string[]) => terminal('addr', 'laptop', L('laptop$ ip -6 addr show dev eth0', 'laptop$ ip -6 addr show dev eth0'), lines);
  const linkLine = `inet6 ${LINK_LOCAL}/64 scope link`;

  t.phase(L('An address for this cable', 'Một địa chỉ cho sợi cáp này'));
  t.local('laptop', { title: L('A link-local address, without asking anybody', 'Một địa chỉ link-local, không cần hỏi ai'), detail: L('Every IPv6 interface gives itself an address in `fe80::/10` as soon as the cable is in. It is valid on this link only, no router forwards it, and everything that follows is built on it.', 'Mọi interface IPv6 tự cấp cho mình một địa chỉ trong `fe80::/10` ngay khi cắm cáp. Địa chỉ này chỉ có giá trị trên liên kết đó, không router nào chuyển tiếp nó, và mọi bước sau đều dựa vào nó.'), state: [addresses([`${linkLine} tentative`])] });
  t.hop('laptop', 'lan', { title: L('Is somebody using it already?', 'Có ai đang dùng nó chưa?'), detail: L('Duplicate address detection: a **neighbour solicitation** for its own address. Silence for one second means that the address is free.', 'Phát hiện trùng địa chỉ (DAD): một **neighbour solicitation** hỏi chính địa chỉ của mình. Im lặng trong một giây nghĩa là địa chỉ còn trống.'), duration: 1000, packet: icmp6('dad', '::', solicitedNode(LINK_LOCAL), `neighbor solicitation, who has ${LINK_LOCAL}`, [['Type', '135']]) });
  t.phase(L('An address for the internet', 'Một địa chỉ cho Internet'));
  t.hop('laptop', 'lan', { title: L('Router solicitation', 'Router solicitation'), detail: L('To ff02::2, the group of all routers on the link.', 'Gửi tới ff02::2, nhóm gồm mọi router trên liên kết.'), packet: icmp6('rs', LINK_LOCAL, 'ff02::2', 'router solicitation', [['Type', '133']]) });
  t.hop('lan', 'router', { title: L('Router solicitation', 'Router solicitation'), detail: L('Without the question, the laptop would have to wait for the next regular announcement.', 'Nếu không hỏi, laptop sẽ phải chờ tới lần thông báo định kỳ kế tiếp.'), packet: icmp6('rs2', LINK_LOCAL, 'ff02::2', 'router solicitation', [['Type', '133']]) });
  t.hop('router', 'lan', { title: L('Router advertisement', 'Router advertisement'), detail: L('One message with everything a host needs: “I am a router”, the prefix, permission to make addresses from it (flag A), and a DNS server.', 'Một thông điệp chứa mọi thứ một máy cần: “tôi là router”, prefix, quyền tự tạo địa chỉ từ đó (cờ A), và một máy chủ DNS.'), packet: icmp6('ra', ROUTER, 'ff02::1', 'router advertisement', [['Type', '134'], ['Router lifetime', '1800 s'], ['Prefix', `${LAN}/64, flags L A`], ['RDNSS', '2001:db8:4100:10::53']]) });
  t.hop('lan', 'laptop', { title: L('Router advertisement', 'Router advertisement'), detail: L('To ff02::1, all nodes. There is no broadcast in IPv6; everything of this kind is multicast.', 'Gửi tới ff02::1, mọi node. IPv6 không có broadcast; mọi thứ kiểu này đều là multicast.'), packet: icmp6('ra2', ROUTER, 'ff02::1', 'router advertisement', [['Type', '134']]) });
  t.local('laptop', { title: L('SLAAC: two addresses, no server involved', 'SLAAC: hai địa chỉ, không cần máy chủ'), detail: say('The laptop appends 64 bits of its own to the prefix. One address is **stable** in this network, the other is **temporary** and changes daily; outgoing connections use the temporary one. In the past the 64 bits came from the MAC address, `{e}`, and every website could recognise the device in any network.', 'Laptop tự nối 64 bit của mình vào sau prefix. Một địa chỉ **ổn định** trong mạng này, địa chỉ kia là **tạm thời** và đổi mỗi ngày; kết nối đi ra dùng địa chỉ tạm thời. Trước đây 64 bit này lấy từ địa chỉ MAC, `{e}`, nên trang web nào cũng nhận ra thiết bị ở bất kỳ mạng nào.', { e: withInterfaceId(LAN, eui64(MAC)) }), status: 'success', state: [addresses([linkLine, `inet6 ${STABLE}/64 scope global dynamic mngtmpaddr noprefixroute`, `inet6 ${TEMPORARY}/64 scope global temporary dynamic`]), terminal('route', 'laptop', L('laptop$ ip -6 route', 'laptop$ ip -6 route'), [`${LAN}/64 dev eth0 proto ra metric 100`, `default via ${ROUTER} dev eth0 proto ra metric 100`])] });
  t.phase(L('The first packet and its answer', 'Gói đầu tiên và câu trả lời'));
  t.hop('laptop', 'lan', { title: L('SYN to shop.example', 'SYN tới shop.example'), detail: L('The gateway is a link-local address, and its MAC address came with the router advertisement.', 'Gateway là một địa chỉ link-local, và địa chỉ MAC của nó đi kèm trong router advertisement.'), packet: tcp6('syn', TEMPORARY, WEB, 'S', 80) });
  t.hop('lan', 'router', { title: L('SYN to shop.example', 'SYN tới shop.example'), detail: L('The router forwards it. It translates nothing: the server will see the address of the laptop.', 'Router chuyển tiếp. Nó không dịch gì cả: máy chủ sẽ thấy địa chỉ của chính laptop.'), packet: tcp6('syn2', TEMPORARY, WEB, 'S', 80) });
  t.hop('router', 'web', { title: L('No NAT', 'Không có NAT'), detail: L('End to end with one address.', 'Từ đầu tới cuối chỉ một địa chỉ.'), packet: tcp6('syn3', TEMPORARY, WEB, 'S', 80) });
  t.hop('web', 'router', { title: L('SYN-ACK', 'SYN-ACK'), detail: L('The answer reaches the router of the LAN.', 'Câu trả lời tới router của LAN.'), packet: tcp6('synack', WEB, TEMPORARY, 'S.', 80) });
  t.hop('router', 'lan', { title: L('Who has this address?', 'Ai giữ địa chỉ này?'), detail: say('The job of ARP is done by a **neighbour solicitation**, to the group {g}. It contains the last 24 bits of the address, so practically only the laptop is listening.', 'Việc của ARP do **neighbour solicitation** đảm nhiệm, gửi tới nhóm {g}. Nhóm này chứa 24 bit cuối của địa chỉ, nên gần như chỉ có laptop lắng nghe.', { g: solicitedNode(TEMPORARY) }), packet: icmp6('ns', ROUTER, solicitedNode(TEMPORARY), `neighbor solicitation, who has ${TEMPORARY}`, [['Type', '135']]) });
  t.hop('lan', 'router', { title: L('Neighbour advertisement', 'Neighbour advertisement'), detail: say('“{a} is at {m}.” If a firewall on the laptop dropped ICMPv6, this exchange would fail, and with it **every** connection.', '“{a} ở {m}.” Nếu firewall trên laptop bỏ ICMPv6, bước trao đổi này sẽ thất bại, và **mọi** kết nối cũng vậy.', { a: TEMPORARY, m: MAC }), status: 'success', packet: icmp6('na', TEMPORARY, ROUTER, `neighbor advertisement, tgt is ${TEMPORARY}`, [['Type', '136']]) });
  return t.build({ ok: true, code: 'online', summary: L('One router advertisement was enough. Address, gateway, DNS and address resolution all travelled as ICMPv6.', 'Chỉ cần một router advertisement. Địa chỉ, gateway, DNS và việc tìm địa chỉ MAC đều đi bằng ICMPv6.') }, { stable: STABLE, temporary: TEMPORARY });
}

// --- An IPv6-only phone and an IPv4-only server ---------------------------------------------

export function nat64Scenario(): Trace {
  const bank = '198.51.100.7';
  const phone = withInterfaceId('2001:db8:6400:1::', opaqueId('phone'));
  const mapped = toNat64(bank);
  const pool = '203.0.113.64';
  const nodes: TraceNode[] = [
    { id: 'phone', kind: 'client', label: L('Phone', 'Điện thoại'), caption: L('IPv6 only', 'chỉ có IPv6'), position: { x: 0, y: 140 } },
    { id: 'dns', kind: 'dns', label: L('Resolver with DNS64', 'Resolver có DNS64'), position: { x: 280, y: 0 } },
    { id: 'nat64', kind: 'nat', label: L('NAT64', 'NAT64'), caption: '64:ff9b::/96', position: { x: 280, y: 200 } },
    { id: 'bank', kind: 'server', label: L('bank.example', 'bank.example'), caption: bank, position: { x: 580, y: 200 } },
  ];
  const links = [{ id: 'p-d', a: 'phone', b: 'dns' }, { id: 'p-n', a: 'phone', b: 'nat64' }, { id: 'n-b', a: 'nat64', b: 'bank' }];
  const t = traceBuilder({ id: 'ipv6-nat64', title: L('An IPv6-only phone meets an IPv4-only server', 'Điện thoại chỉ có IPv6 gặp máy chủ chỉ có IPv4'), nodes, links, lanes: nodes.map((node) => node.id) });
  const question = (id: string, summary: string): Packet => ({ id, summary, tone: 'dns', layers: [{ name: 'DNS', fields: [{ name: 'Message', value: summary }] }] });

  t.phase(L('The name', 'Cái tên'));
  t.hop('phone', 'dns', { title: L('bank.example, AAAA?', 'bank.example, AAAA?'), detail: L('An IPv6-only device needs an IPv6 address.', 'Thiết bị chỉ có IPv6 cần một địa chỉ IPv6.'), packet: question('q', 'AAAA? bank.example.') });
  t.local('dns', { title: L('There is no AAAA record', 'Không có bản ghi AAAA'), detail: say('So the resolver asks for the A record, gets {v4}, and writes its 32 bits behind the prefix `64:ff9b::/96`. This is **DNS64**.', 'Vì vậy resolver hỏi bản ghi A, nhận được {v4}, rồi viết 32 bit đó vào sau prefix `64:ff9b::/96`. Đây là **DNS64**.', { v4: bank }), state: [{ id: 'synth', nodeId: 'dns', title: L('Building the address', 'Ghép địa chỉ'), rows: [{ label: 'A', value: bank }, { label: L('In hexadecimal', 'Dạng thập lục phân'), value: mapped.replace('64:ff9b::', '') }, { label: 'AAAA', value: mapped, changed: true }] }] });
  t.hop('dns', 'phone', { title: say('AAAA {a}', 'AAAA {a}', { a: mapped }), detail: L('To the phone this is an address like any other. It does not know that nobody owns it.', 'Với điện thoại, đây là một địa chỉ như mọi địa chỉ khác. Nó không biết rằng chẳng máy nào sở hữu địa chỉ này.'), packet: question('a', `AAAA ${mapped}`) });
  t.phase(L('The connection', 'Kết nối'));
  t.hop('phone', 'nat64', { title: L('SYN, IPv6', 'SYN, IPv6'), detail: L('The route for 64:ff9b::/96 leads to the translator.', 'Route cho 64:ff9b::/96 dẫn tới bộ chuyển đổi.'), packet: tcp6('syn', phone, mapped, 'S', 80) });
  t.local('nat64', { title: L('Two headers, one connection', 'Hai header, một kết nối'), detail: L('**NAT64** takes the IPv4 address out of the last 32 bits and lends the phone one port of its own IPv4 address, like any NAT. The entry has to be kept for the whole connection.', '**NAT64** lấy địa chỉ IPv4 từ 32 bit cuối và cho điện thoại mượn một cổng trên địa chỉ IPv4 của mình, như mọi loại NAT. Mục này phải được giữ suốt kết nối.'), state: [{ id: 'state', nodeId: 'nat64', title: L('Translation table', 'Bảng chuyển đổi'), columns: ['IPv6', 'IPv4'], rows: [[`${phone} : 50112`, `${pool} : 21734`], [`${mapped} : 443`, `${fromNat64(mapped) ?? '-'} : 443`]] }] });
  t.hop('nat64', 'bank', { title: L('SYN, IPv4', 'SYN, IPv4'), detail: say('The bank sees {p} and has no idea that IPv6 was involved.', 'Ngân hàng thấy {p} và không hề biết có IPv6 tham gia.', { p: pool }), packet: { id: 'syn4', summary: `IP ${pool}.21734 > ${bank}.443: Flags [S]`, tone: 'tcp', layers: [{ name: 'IPv4', fields: [{ name: 'Source', value: pool }, { name: 'Destination', value: bank }] }] } });
  t.hop('bank', 'nat64', { title: L('SYN-ACK, IPv4', 'SYN-ACK, IPv4'), detail: L('Back to the translator.', 'Quay về bộ chuyển đổi.') });
  t.hop('nat64', 'phone', { title: L('SYN-ACK, IPv6', 'SYN-ACK, IPv6'), detail: L('The connection is open.', 'Kết nối đã mở.'), status: 'success', packet: tcp6('synack', mapped, phone, 'S.', 80) });
  t.phase(L('What does not work', 'Thứ không chạy được'));
  t.local('phone', { title: say('An app connects to {ip} directly', 'Một app kết nối thẳng tới {ip}', { ip: bank }), detail: L('An address written into the program never passes DNS, so nobody can translate it: `Network is unreachable`. Phones help themselves with **464XLAT**, a small translator on the device that offers old apps an IPv4 address. Do not rely on it: use names, and test on an IPv6-only network.', 'Địa chỉ viết cứng trong chương trình không bao giờ đi qua DNS, nên không ai chuyển đổi giúp được: `Network is unreachable`. Điện thoại tự xoay xở bằng **464XLAT**, một bộ chuyển đổi nhỏ trên máy, cấp cho app cũ một địa chỉ IPv4. Đừng trông cậy vào nó: hãy dùng tên miền, và thử trên một mạng chỉ có IPv6.'), status: 'error' });
  return t.build({ ok: true, code: 'translated', summary: L('Names work through DNS64 and NAT64. Addresses written into programs do not.', 'Tên miền chạy được nhờ DNS64 và NAT64. Địa chỉ viết cứng trong chương trình thì không.') }, { mapped });
}

// --- Packet Too Big, delivered and dropped -----------------------------------------------------

const PATH = { lan: 1500, tunnel: 1480 } as const;

export function tooBigScenario(): Trace {
  const relay = '2001:db8:ffff::1';
  const nodes: TraceNode[] = [
    { id: 'laptop', kind: 'client', label: L('Laptop', 'Laptop'), caption: 'MTU 1500', position: { x: 0, y: 120 } },
    { id: 'fw', kind: 'firewall', label: L('Office firewall', 'Firewall văn phòng'), position: { x: 230, y: 120 } },
    { id: 'relay', kind: 'router', label: L('Router with a tunnel', 'Router có tunnel'), caption: `MTU ${PATH.tunnel}`, position: { x: 460, y: 120 } },
    { id: 'store', kind: 'storage', label: L('Upload server', 'Máy chủ nhận file'), caption: '2001:db8:80::77', position: { x: 690, y: 120 } },
  ];
  const links = [{ id: 'l-f', a: 'laptop', b: 'fw' }, { id: 'f-r', a: 'fw', b: 'relay' }, { id: 'r-s', a: 'relay', b: 'store', label: `MTU ${PATH.tunnel}` }];
  const t = traceBuilder({ id: 'ipv6-too-big', title: L('An upload and one ICMPv6 message', 'Một lần tải lên và một thông điệp ICMPv6'), nodes, links, lanes: nodes.map((node) => node.id) });
  const cache = (mtu: number) => terminal('pmtu', 'laptop', L('laptop$ ip -6 route get 2001:db8:80::77', 'laptop$ ip -6 route get 2001:db8:80::77'), [`2001:db8:80::77 via ${ROUTER} dev eth0 src ${TEMPORARY} metric 100${mtu < PATH.lan ? ` expires 599sec mtu ${mtu}` : ''}`]);
  const ptb = (id: string) => icmp6(id, relay, TEMPORARY, `packet too big, mtu ${PATH.tunnel}`, [['Type', '2'], ['MTU', String(PATH.tunnel)]]);

  t.phase(L('ICMPv6 errors are allowed', 'Cho phép lỗi ICMPv6'));
  t.hop('laptop', 'fw', { title: L('1500 bytes of upload', '1500 byte dữ liệu tải lên'), detail: L('The handshake is done. This is the first full-size packet.', 'Bắt tay đã xong. Đây là gói cỡ đầy đủ đầu tiên.'), packet: tcp6('d1', TEMPORARY, '2001:db8:80::77', '.', 1500) });
  t.hop('fw', 'relay', { title: L('1500 bytes of upload', '1500 byte dữ liệu tải lên'), detail: L('Still fine up to here.', 'Tới đây vẫn ổn.'), packet: tcp6('d2', TEMPORARY, '2001:db8:80::77', '.', 1500) });
  t.local('relay', { title: L('Too big, and no router may cut it', 'Quá lớn, và không router nào được cắt nó'), detail: L('In IPv6 only the sender fragments. The router drops the packet and has to say so.', 'Trong IPv6 chỉ bên gửi mới được phân mảnh. Router bỏ gói tin và phải báo lại.'), status: 'error' });
  t.hop('relay', 'fw', { title: say('Packet Too Big, mtu {m}', 'Packet Too Big, mtu {m}', { m: PATH.tunnel }), detail: L('A stateful firewall recognises that it belongs to an open connection.', 'Firewall có trạng thái nhận ra nó thuộc về một kết nối đang mở.'), packet: ptb('p1') });
  t.hop('fw', 'laptop', { title: say('Packet Too Big, mtu {m}', 'Packet Too Big, mtu {m}', { m: PATH.tunnel }), detail: L('The laptop remembers the smaller path MTU for this destination and sends the data again.', 'Laptop ghi nhớ path MTU nhỏ hơn cho đích này và gửi lại dữ liệu.'), status: 'success', packet: ptb('p2'), state: [cache(PATH.tunnel)] });

  t.phase(L('“Block ICMP, it is safer”', '“Chặn ICMP cho an toàn”'));
  t.hop('laptop', 'fw', { title: L('SYN and SYN-ACK: 30 ms', 'SYN và SYN-ACK: 30 ms'), detail: L('Small packets pass. Happy Eyeballs sees a fast IPv6 connection and does not even try IPv4.', 'Gói nhỏ đi lọt. Happy Eyeballs thấy một kết nối IPv6 nhanh và không thử IPv4 nữa.'), packet: tcp6('s2', TEMPORARY, '2001:db8:80::77', 'S', 80) });
  t.hop('laptop', 'fw', { title: L('1500 bytes of upload', '1500 byte dữ liệu tải lên'), detail: L('The same packet as before.', 'Vẫn gói tin như lúc nãy.'), packet: tcp6('d3', TEMPORARY, '2001:db8:80::77', '.', 1500) });
  t.hop('fw', 'relay', { title: L('1500 bytes of upload', '1500 byte dữ liệu tải lên'), detail: L('Dropped at the tunnel, as before.', 'Bị bỏ ở tunnel, như lúc nãy.'), status: 'dropped', packet: tcp6('d4', TEMPORARY, '2001:db8:80::77', '.', 1500) });
  t.hop('relay', 'fw', { title: say('Packet Too Big, mtu {m}', 'Packet Too Big, mtu {m}', { m: PATH.tunnel }), detail: L('The firewall drops all ICMPv6 from outside. The one message that could help ends here.', 'Firewall bỏ mọi ICMPv6 từ bên ngoài. Thông điệp duy nhất có thể giúp được dừng lại ở đây.'), status: 'dropped', packet: ptb('p3') });
  t.local('laptop', { title: L('The upload stands at 0%', 'Lần tải lên đứng ở 0%'), detail: L('The laptop repeats the same 1500 bytes until it gives up. The connection counts as established, so nothing falls back to IPv4. Users without the tunnel on their path notice nothing.', 'Laptop lặp lại đúng 1500 byte đó cho tới khi bỏ cuộc. Kết nối được coi là đã thiết lập, nên không có gì lùi về IPv4. Người dùng không có tunnel trên đường đi thì chẳng nhận ra gì.'), status: 'error', duration: 15_000, state: [cache(PATH.lan)] });
  return t.build({ ok: false, code: 'black-hole', summary: L('The same upload works or hangs, depending on one ICMPv6 message.', 'Cùng một lần tải lên, chạy được hay bị treo chỉ do một thông điệp ICMPv6.') }, { tunnel: PATH.tunnel });
}

export const SCENARIO_TEXT: Record<'join' | 'nat64' | 'tooBig', { label: LocalizedText; description: LocalizedText }> = {
  join: { label: L('Joining a network', 'Vào một mạng'), description: L('SLAAC, two addresses, and neighbour discovery.', 'SLAAC, hai địa chỉ, và neighbour discovery.') },
  nat64: { label: L('IPv6 only, and an old server', 'Chỉ có IPv6, và một máy chủ cũ'), description: L('DNS64 invents an address, NAT64 translates.', 'DNS64 tạo ra địa chỉ, NAT64 chuyển đổi.') },
  tooBig: { label: L('One blocked message', 'Một thông điệp bị chặn'), description: L('Packet Too Big, delivered and dropped.', 'Packet Too Big, khi tới nơi và khi bị bỏ.') },
};
