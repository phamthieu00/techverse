import { L, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type LabConfig, type LabDefinition, type StatePanel, type Trace, type TraceNode } from '@techverse/lab-engine';
import { say } from '../../sim';
import { eui64, formatIp6, opaqueId, parseIp6, toNat64, withInterfaceId } from './ipv6';

/**
 * An office LAN without IPv4. The devices differ in what they understand: the
 * phone takes addresses and DNS servers from router advertisements only, which
 * is how Android behaves.
 */
const NETS = { '56': '2001:db8:4100::', '64': '2001:db8:4100:10::', '72': '2001:db8:4100:10::' } as const;
const PATH_MTU = 1480;
const BANK = '198.51.100.7';

export interface LanConfig {
  prefix: keyof typeof NETS;
  addresses: 'slaac' | 'dhcpv6' | 'both';
  dns: 'none' | 'dhcpv6' | 'rdnss';
  ids: 'eui64' | 'stable' | 'temporary';
  firewall: 'open' | 'no-icmp' | 'echo-only' | 'stateful';
  v4: 'none' | 'nat64' | 'dns64';
}

const oneOf = <T extends string>(value: unknown, options: readonly T[], fallback: T): T => options.find((option) => option === value) ?? fallback;

export const readLan = (config: LabConfig): LanConfig => ({
  prefix: oneOf(config.prefix, ['56', '64', '72'], '72'),
  addresses: oneOf(config.addresses, ['slaac', 'dhcpv6', 'both'], 'dhcpv6'),
  dns: oneOf(config.dns, ['none', 'dhcpv6', 'rdnss'], 'dhcpv6'),
  ids: oneOf(config.ids, ['eui64', 'stable', 'temporary'], 'eui64'),
  firewall: oneOf(config.firewall, ['open', 'no-icmp', 'echo-only', 'stateful'], 'no-icmp'),
  v4: oneOf(config.v4, ['none', 'nat64', 'dns64'], 'none'),
});

interface Device {
  id: 'laptop' | 'phone' | 'printer';
  name: LocalizedText;
  mac: string;
  dhcpv6: boolean;
}

const DEVICES: readonly Device[] = [
  { id: 'laptop', name: L('Laptop', 'Laptop'), mac: '52:54:00:9c:1e:27', dhcpv6: true },
  { id: 'phone', name: L('Android phone', 'Điện thoại Android'), mac: '52:54:00:41:7a:02', dhcpv6: false },
  { id: 'printer', name: L('Printer', 'Máy in'), mac: '52:54:00:d3:55:90', dhcpv6: true },
];

/** The global address of a device, or null. SLAAC needs a prefix of exactly 64 bits; DHCPv6 can hand out any address. */
export function addressOf(device: Device, config: LanConfig): string | null {
  const net = NETS[config.prefix];
  if (config.addresses !== 'dhcpv6' && config.prefix === '64') {
    return withInterfaceId(net, config.ids === 'eui64' ? eui64(device.mac) : opaqueId(`${config.ids}/${device.id}`));
  }
  if (config.addresses === 'slaac' || !device.dhcpv6) return null;
  const base = parseIp6(net);
  return base ? formatIp6([...base.slice(0, 7), 0x100 + DEVICES.indexOf(device)]) : null;
}

const hasDns = (device: Device, config: LanConfig) => config.dns === 'rdnss' || (config.dns === 'dhcpv6' && device.dhcpv6);

export interface LanResult {
  withoutAddress: Device[];
  withoutDns: Device[];
  /** Where the way to the IPv4-only bank ends, or null if it works. */
  bank: 'device' | 'no-name' | 'no-translator' | null;
  uploadHangs: boolean;
  printerExposed: boolean;
  tracking: 'device' | 'network' | 'none';
}

export function runLan(config: LanConfig): LanResult {
  const withoutAddress = DEVICES.filter((device) => addressOf(device, config) === null);
  const withoutDns = DEVICES.filter((device) => !hasDns(device, config));
  const autoconf = config.addresses !== 'dhcpv6' && config.prefix === '64';
  return {
    withoutAddress,
    withoutDns,
    bank: withoutAddress.length > 0 || withoutDns.length > 0 ? 'device' : config.v4 === 'none' ? 'no-translator' : config.v4 === 'nat64' ? 'no-name' : null,
    // Packet Too Big comes from a router outside. Only these two rule sets let it in.
    uploadHangs: config.firewall === 'no-icmp' || config.firewall === 'echo-only',
    printerExposed: config.firewall === 'open' && addressOf(DEVICES[2] as Device, config) !== null,
    tracking: !autoconf ? 'network' : config.ids === 'eui64' ? 'device' : config.ids === 'stable' ? 'network' : 'none',
  };
}

const NODES: TraceNode[] = [
  ...DEVICES.map((device, index): TraceNode => ({ id: device.id, kind: device.id === 'printer' ? 'service' : 'client', label: device.name, position: { x: 0, y: 30 + index * 130 } })),
  { id: 'router', kind: 'router', label: L('Office router', 'Router văn phòng'), caption: L('firewall, DNS, NAT64', 'firewall, DNS, NAT64'), position: { x: 260, y: 160 } },
  { id: 'isp', kind: 'router', label: L('Provider', 'Nhà mạng'), caption: `MTU ${PATH_MTU}`, position: { x: 500, y: 160 } },
  { id: 'bank', kind: 'server', label: L('bank.example', 'bank.example'), caption: L('IPv4 only', 'chỉ có IPv4'), position: { x: 740, y: 40 } },
  { id: 'scanner', kind: 'internet', label: L('Somebody on the internet', 'Ai đó trên Internet'), position: { x: 740, y: 280 } },
];
const LINKS = [
  ...DEVICES.map((device) => ({ id: `${device.id}-r`, a: device.id, b: 'router' })),
  { id: 'r-i', a: 'router', b: 'isp' },
  { id: 'i-b', a: 'isp', b: 'bank' },
  { id: 'i-s', a: 'isp', b: 'scanner' },
];

const names = (devices: readonly Device[]): LocalizedText => ({ en: devices.map((device) => device.name.en).join(', '), vi: devices.map((device) => device.name.vi).join(', ') });

const BANK_TEXT: Record<'device' | 'no-name' | 'no-translator', LocalizedText> = {
  device: L('Some devices have no address or no DNS server, so they do not get as far as asking.', 'Một số thiết bị chưa có địa chỉ hoặc chưa có máy chủ DNS, nên chưa tới bước hỏi.'),
  'no-translator': L('The bank has an A record only, and nothing here translates between IPv6 and IPv4.', 'Ngân hàng chỉ có bản ghi A, và ở đây không có gì chuyển đổi giữa IPv6 và IPv4.'),
  'no-name': L('The translator is ready, but nobody sends it anything: the resolver answers “no AAAA record”, and the devices give up.', 'Bộ chuyển đổi đã sẵn sàng, nhưng không ai gửi gì cho nó: resolver trả lời “không có bản ghi AAAA”, và các thiết bị bỏ cuộc.'),
};

export function lanTrace(config: LanConfig): Trace {
  const result = runLan(config);
  const net = `${NETS[config.prefix]}/${config.prefix}`;
  const t = traceBuilder({ id: 'ipv6-lan-lab', title: L('A morning in an office without IPv4', 'Một buổi sáng ở văn phòng không có IPv4'), nodes: NODES, links: LINKS, lanes: NODES.map((node) => node.id) });
  const autonomous = config.addresses !== 'dhcpv6';

  t.phase(L('Router advertisement', 'Router advertisement'));
  const advertisement: StatePanel = { id: 'ra', nodeId: 'router', title: L('What the router announces', 'Router thông báo những gì'), rows: [
    { label: L('Prefix', 'Prefix'), value: net },
    { label: L('A: make your own address', 'A: tự tạo địa chỉ'), value: autonomous ? '1' : '0' },
    { label: L('M: ask DHCPv6 for an address', 'M: xin địa chỉ từ DHCPv6'), value: config.addresses === 'slaac' ? '0' : '1' },
    { label: L('O: ask DHCPv6 for DNS', 'O: hỏi DHCPv6 về DNS'), value: config.dns === 'dhcpv6' ? '1' : '0' },
    { label: 'RDNSS', value: config.dns === 'rdnss' ? '2001:db8:4100:10::53' : '-' },
  ] };
  DEVICES.forEach((device, index) => {
    const address = addressOf(device, config);
    t.hop('router', device.id, { title: address ? say('{d}: {a}', '{d}: {a}', { d: device.name, a: address }) : say('{d}: no global address', '{d}: không có địa chỉ toàn cục', { d: device.name }), detail: address ? L('The default gateway comes from the same advertisement. DHCPv6 has no option for it.', 'Default gateway cũng tới từ chính thông báo này. DHCPv6 không có tuỳ chọn nào cho nó.') : autonomous && config.prefix !== '64' ? say('SLAAC appends 64 bits, so it ignores a /{p}.', 'SLAAC nối thêm 64 bit, nên nó bỏ qua một prefix /{p}.', { p: config.prefix }) : L('This device does not ask DHCPv6 for addresses.', 'Thiết bị này không xin địa chỉ từ DHCPv6.'), status: address ? 'success' : 'error', ...(index === 0 ? { state: [advertisement] } : {}) });
  });
  t.local('router', { title: result.withoutDns.length === 0 ? L('Everybody knows a DNS server', 'Mọi thiết bị đều biết một máy chủ DNS') : say('No DNS server: {d}', 'Không có máy chủ DNS: {d}', { d: names(result.withoutDns) }), detail: config.dns === 'rdnss' ? L('It is part of the router advertisement (RFC 8106).', 'Nó nằm ngay trong router advertisement (RFC 8106).') : config.dns === 'dhcpv6' ? L('Only devices with a DHCPv6 client learn it this way.', 'Chỉ thiết bị có DHCPv6 client mới biết được theo cách này.') : L('Nobody told them.', 'Không ai nói cho chúng biết.'), status: result.withoutDns.length === 0 ? 'success' : 'error' });

  t.phase(L('A service with IPv4 only', 'Một dịch vụ chỉ có IPv4'));
  t.local('router', { title: L('bank.example, AAAA?', 'bank.example, AAAA?'), detail: result.bank ? BANK_TEXT[result.bank] : say('DNS64 answers with {a}, and NAT64 passes the connection on to {b}.', 'DNS64 trả lời bằng {a}, và NAT64 chuyển kết nối tiếp tới {b}.', { a: toNat64(BANK), b: BANK }), status: result.bank ? 'error' : 'success' });
  if (!result.bank) {
    t.hop('router', 'isp', { title: L('Translated to IPv4', 'Đã chuyển sang IPv4'), detail: L('The office needs one public IPv4 address for this, at the translator.', 'Văn phòng chỉ cần một địa chỉ IPv4 công cộng cho việc này, đặt ở bộ chuyển đổi.') });
    t.hop('isp', 'bank', { title: L('The bank answers', 'Ngân hàng trả lời'), detail: L('It sees an ordinary IPv4 client.', 'Nó thấy một client IPv4 bình thường.'), status: 'success' });
  }

  t.phase(L('A large upload', 'Một lần tải lên lớn'));
  t.hop('router', 'isp', { title: L('1500 bytes from the laptop', '1500 byte từ laptop'), detail: say('A tunnel at the provider carries {n} bytes only.', 'Một tunnel của nhà mạng chỉ chở được {n} byte.', { n: PATH_MTU }), status: 'dropped' });
  t.hop('isp', 'router', { title: say('ICMPv6 Packet Too Big, mtu {n}', 'ICMPv6 Packet Too Big, mtu {n}', { n: PATH_MTU }), detail: result.uploadHangs ? (config.firewall === 'echo-only' ? L('The firewall lets echo requests in and drops every other ICMPv6 message. Ping works, the upload hangs.', 'Firewall cho echo request vào và bỏ mọi thông điệp ICMPv6 khác. Ping chạy, còn lần tải lên thì treo.') : L('The firewall drops all ICMPv6 from outside. The upload hangs.', 'Firewall bỏ mọi ICMPv6 từ ngoài vào. Lần tải lên bị treo.')) : L('It reaches the laptop, which continues with smaller packets.', 'Nó tới được laptop, và laptop tiếp tục với các gói nhỏ hơn.'), status: result.uploadHangs ? 'dropped' : 'success' });

  t.phase(L('Somebody knocks', 'Có người gõ cửa'));
  t.hop('scanner', 'isp', { title: L('SYN to the printer, port 9100', 'SYN tới máy in, cổng 9100'), detail: L('Addresses are hard to guess in a /64, but they leak through logs, mails and DNS.', 'Rất khó đoán địa chỉ trong một /64, nhưng địa chỉ vẫn lộ ra qua log, email và DNS.') });
  t.hop('isp', 'router', { title: L('SYN to the printer, port 9100', 'SYN tới máy in, cổng 9100'), detail: config.firewall === 'open' ? L('No firewall rule, and no NAT that would block it by accident.', 'Không có luật firewall, cũng không có NAT nào tình cờ chặn giúp.') : L('A new connection from outside: dropped.', 'Một kết nối mới từ bên ngoài: bị bỏ.'), status: config.firewall === 'open' ? 'delivered' : 'dropped' });
  if (result.printerExposed) t.hop('router', 'printer', { title: L('The printer prints', 'Máy in bắt đầu in'), detail: L('With global addresses, the firewall is the only thing between a device and the internet.', 'Khi có địa chỉ toàn cục, firewall là thứ duy nhất đứng giữa thiết bị và Internet.'), status: 'error' });
  t.local('laptop', { title: L('What websites learn about the laptop', 'Các trang web biết gì về laptop'), detail: result.tracking === 'device' ? L('The last 64 bits contain its MAC address. They are the same in the office, at home and in every hotel.', '64 bit cuối chứa địa chỉ MAC của nó. Chúng giống nhau ở văn phòng, ở nhà và ở mọi khách sạn.') : result.tracking === 'network' ? L('One address for as long as it stays in this network. Visits today and next month can be connected.', 'Một địa chỉ duy nhất chừng nào nó còn ở mạng này. Lượt truy cập hôm nay và tháng sau có thể bị nối lại với nhau.') : L('An address that changes daily, and never the same in two networks.', 'Một địa chỉ thay đổi mỗi ngày, và không bao giờ giống nhau ở hai mạng.'), status: result.tracking === 'none' ? 'success' : 'error' });

  const ok = result.withoutAddress.length === 0 && result.withoutDns.length === 0 && result.bank === null && !result.uploadHangs && !result.printerExposed && result.tracking === 'none' && config.firewall !== 'open';
  return t.build(
    { ok, code: ok ? 'ipv6-lan' : 'incomplete', summary: ok ? L('Every device is online without an IPv4 address of its own, and nobody comes in uninvited.', 'Mọi thiết bị đều lên mạng mà không cần địa chỉ IPv4 riêng, và không ai vào được khi chưa được mời.') : L('Something in this office does not work, or works too well.', 'Trong văn phòng này có thứ không chạy, hoặc chạy hơi quá mức.') },
    { withoutAddress: result.withoutAddress.map((device) => device.id).join(','), withoutDns: result.withoutDns.map((device) => device.id).join(','), bank: result.bank ?? 'ok', uploadHangs: result.uploadHangs, open: config.firewall === 'open', tracking: result.tracking },
  );
}

export const lanLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L('Run an office LAN on IPv6 alone: every device online, old services reachable, and nothing open to the internet.', 'Vận hành LAN văn phòng chỉ bằng IPv6: thiết bị nào cũng lên mạng, dịch vụ cũ vẫn tới được, và không có gì phơi ra Internet.'),
  brief: say(
    'The provider delegates `2001:db8:4100::/56` to the office. Three devices stand for all others: a laptop that understands everything, an Android phone that takes addresses and DNS servers from router advertisements only, and a printer that listens on port 9100 without a password. There is no IPv4 on the LAN, but `bank.example` ({b}) has no IPv6. A tunnel at the provider carries packets of {m} bytes at most. The DHCPv6 server and the translator are built into the router. The defaults transfer IPv4 habits to IPv6.',
    'Nhà mạng cấp cho văn phòng `2001:db8:4100::/56`. Ba thiết bị đại diện cho tất cả: một laptop hiểu mọi thứ, một điện thoại Android chỉ nhận địa chỉ và máy chủ DNS từ router advertisement, và một máy in lắng nghe ở cổng 9100 không cần mật khẩu. LAN không có IPv4, nhưng `bank.example` ({b}) lại không có IPv6. Một tunnel của nhà mạng chỉ chở gói tối đa {m} byte. Máy chủ DHCPv6 và bộ chuyển đổi đều có sẵn trong router. Cấu hình mặc định bê nguyên thói quen IPv4 sang IPv6.',
    { b: BANK, m: PATH_MTU },
  ),
  params: [
    {
      id: 'prefix',
      kind: 'select',
      label: L('Prefix on the LAN', 'Prefix trên LAN'),
      options: [
        { value: '56', label: L('/56: everything we have', '/56: tất cả những gì đang có') },
        { value: '64', label: L('/64: one of 256', '/64: một trong 256 mạng') },
        { value: '72', label: L('/72: save addresses', '/72: tiết kiệm địa chỉ') },
      ],
      default: '72',
    },
    {
      id: 'addresses',
      kind: 'select',
      label: L('Where devices get their address', 'Thiết bị lấy địa chỉ từ đâu'),
      options: [
        { value: 'dhcpv6', label: L('DHCPv6 only (A=0, M=1)', 'Chỉ DHCPv6 (A=0, M=1)') },
        { value: 'slaac', label: L('SLAAC (A=1, M=0)', 'SLAAC (A=1, M=0)') },
        { value: 'both', label: L('Both (A=1, M=1)', 'Cả hai (A=1, M=1)') },
      ],
      default: 'dhcpv6',
    },
    {
      id: 'dns',
      kind: 'select',
      label: L('How devices learn the DNS server', 'Thiết bị biết máy chủ DNS bằng cách nào'),
      options: [
        { value: 'none', label: L('Not announced', 'Không thông báo') },
        { value: 'dhcpv6', label: L('DHCPv6', 'DHCPv6') },
        { value: 'rdnss', label: L('RDNSS option in the router advertisement', 'Tuỳ chọn RDNSS trong router advertisement') },
      ],
      default: 'dhcpv6',
    },
    {
      id: 'ids',
      kind: 'select',
      label: L('Last 64 bits when a device makes its own address', '64 bit cuối khi thiết bị tự tạo địa chỉ'),
      options: [
        { value: 'eui64', label: L('From the MAC address (EUI-64)', 'Từ địa chỉ MAC (EUI-64)') },
        { value: 'stable', label: L('Stable and random-looking, per network', 'Ổn định, trông ngẫu nhiên, riêng từng mạng') },
        { value: 'temporary', label: L('The same, plus temporary addresses for outgoing connections', 'Như trên, thêm địa chỉ tạm thời cho kết nối đi ra') },
      ],
      default: 'eui64',
    },
    {
      id: 'firewall',
      kind: 'select',
      label: L('Firewall for packets from the internet', 'Firewall cho gói từ Internet vào'),
      options: [
        { value: 'open', label: L('No filter: IPv6 is meant to be end to end', 'Không lọc: IPv6 vốn được thiết kế nối thẳng hai đầu') },
        { value: 'no-icmp', label: L('Replies to open TCP and UDP flows; drop all ICMPv6', 'Gói trả lời của luồng TCP và UDP đang mở; bỏ mọi ICMPv6') },
        { value: 'echo-only', label: L('The same, plus echo requests', 'Như trên, thêm echo request') },
        { value: 'stateful', label: L('Replies and ICMPv6 errors for open connections; drop new ones', 'Gói trả lời và lỗi ICMPv6 của kết nối đang mở; bỏ kết nối mới') },
      ],
      default: 'no-icmp',
    },
    {
      id: 'v4',
      kind: 'select',
      label: L('The way to services with IPv4 only', 'Đường tới các dịch vụ chỉ có IPv4'),
      options: [
        { value: 'none', label: L('None', 'Không có') },
        { value: 'nat64', label: L('NAT64', 'NAT64') },
        { value: 'dns64', label: L('NAT64 and DNS64', 'NAT64 và DNS64') },
      ],
      default: 'none',
    },
  ],
  simulate: (config) => lanTrace(readLan(config)),
  evaluate(trace) {
    const facts = trace.facts ?? {};
    const listed = (value: unknown) => names(DEVICES.filter((device) => String(value).split(',').includes(device.id)));
    return [
      { id: 'addresses', label: L('Every device has a global address', 'Thiết bị nào cũng có địa chỉ toàn cục'), passed: facts.withoutAddress === '', detail: facts.withoutAddress === '' ? L('One router advertisement was enough.', 'Chỉ cần một router advertisement.') : say('Without an address: {d}.', 'Chưa có địa chỉ: {d}.', { d: listed(facts.withoutAddress) }) },
      { id: 'dns', label: L('Every device knows a DNS server', 'Thiết bị nào cũng biết một máy chủ DNS'), passed: facts.withoutDns === '', detail: facts.withoutDns === '' ? L('Names can be resolved everywhere.', 'Thiết bị nào cũng phân giải được tên.') : say('Without DNS: {d}.', 'Chưa có DNS: {d}.', { d: listed(facts.withoutDns) }) },
      { id: 'bank', label: L('Every device reaches bank.example', 'Thiết bị nào cũng tới được bank.example'), passed: facts.bank === 'ok', detail: facts.bank === 'ok' ? L('The name got an IPv6 address, and the connection was translated.', 'Tên miền nhận được một địa chỉ IPv6, và kết nối được chuyển đổi.') : (BANK_TEXT[facts.bank as keyof typeof BANK_TEXT] ?? L('Not reached.', 'Không tới được.')) },
      { id: 'upload', label: L('Large uploads complete', 'Tải lên file lớn hoàn tất'), passed: facts.uploadHangs === false, detail: L('Only the sender can make IPv6 packets smaller, and only if somebody tells it.', 'Chỉ bên gửi mới làm nhỏ được gói IPv6, và chỉ khi có ai báo cho nó biết.') },
      { id: 'closed', label: L('Nobody on the internet can open a connection into the LAN', 'Không ai trên Internet mở được kết nối vào LAN'), passed: facts.open === false, detail: L('Without NAT, this is the job of a rule and no longer a side effect.', 'Không còn NAT, đây là việc của một luật, không phải hiệu ứng phụ nữa.') },
      { id: 'privacy', label: L('Websites cannot recognise the laptop by its address', 'Các trang web không nhận ra laptop qua địa chỉ của nó'), passed: facts.tracking === 'none', detail: facts.tracking === 'device' ? L('The MAC address is part of the address.', 'Địa chỉ MAC nằm ngay trong địa chỉ.') : facts.tracking === 'network' ? L('The address never changes in this network.', 'Địa chỉ không bao giờ đổi trong mạng này.') : L('Outgoing connections use a new address every day.', 'Kết nối đi ra dùng địa chỉ mới mỗi ngày.') },
    ];
  },
};
