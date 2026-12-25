import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L, type LocalizedText } from '@techverse/i18n';
import type { ChallengeDefinition, LabDefinition, LabTableRow, Trace } from '@techverse/lab-engine';
import {
  ADDR,
  campusNetwork,
  CAMPUS_EDGE_ROUTES,
  connect,
  createSim,
  formatIp,
  homeNetwork,
  ipRoute,
  ipRouteGet,
  ncOutput,
  parseIp,
  ping,
  pingOutput,
  routeProblems,
  say,
  subnetInfo,
  toBits,
  traceroute,
  type Network,
  type PingResult,
  type Route,
} from '../../sim';
import { dualHomedLab } from './dual-homed-lab';
import { expensiveExit } from './expensive-exit';
import { egressScenario, hijackScenario, ospfScenario } from './protocol-scenarios';

const ip = (text: string) => parseIp(text) ?? 0;

const PING_TEXT: Record<PingResult['outcome'], LocalizedText> = {
  reply: L('reply', 'có phản hồi'),
  timeout: L('no reply', 'không phản hồi'),
  'ttl-exceeded': L('TTL exceeded in transit', 'TTL hết hạn trên đường đi'),
  unreachable: L('destination unreachable', 'không tới được đích'),
  'no-route': L('network unreachable', 'mạng không tới được'),
};

// --- Visualization: a packet crosses two routers ----------------------------------------

function hopWalk(target: 'host40' | 'far99' | 'web'): Trace {
  const address = target === 'host40' ? ADDR.host40 : target === 'far99' ? ADDR.far99 : ADDR.web;
  const sim = createSim(campusNetwork({ id: `hop-walk-${target}`, title: L('A packet crosses two routers', 'Gói tin băng qua hai bộ định tuyến'), internet: target === 'web' }), { explain: true, arp: 'cold' });
  sim.phase(say('Ping {ip}', 'Ping {ip}', { ip: address }));
  const [result] = ping(sim, 'laptop', ip(address), {
    detail: say(
      'The laptop pings {ip}. It is not in 192.168.10.0/24, so the laptop must hand the packet to its default gateway, 192.168.10.1, first.',
      'Laptop ping tới {ip}. Địa chỉ này không thuộc 192.168.10.0/24, nên laptop phải giao gói tin cho default gateway 192.168.10.1 trước.',
      { ip: address },
    ),
  });
  const ok = result?.outcome === 'reply';
  return sim.build({
    ok,
    code: result?.outcome ?? 'none',
    summary: ok
      ? say('Reply from {ip} after {ms} ms. Each router made its own decision, rewrote the Ethernet header and lowered the TTL; the IP addresses never changed{nat}.', 'Nhận phản hồi từ {ip} sau {ms} ms. Mỗi router tự đưa ra quyết định, viết lại header Ethernet và giảm TTL; địa chỉ IP không hề thay đổi{nat}.', {
          ip: address,
          ms: result?.rtt ?? 0,
          nat: target === 'web' ? { en: ', except where NAT rewrote the source at the edge', vi: ', trừ chỗ NAT đổi địa chỉ nguồn ở router biên' } : '',
        })
      : say('No reply from {ip}.', 'Không có phản hồi từ {ip}.', { ip: address }),
  });
}

// --- Visualization: NAT -------------------------------------------------------------

const NAS = '192.168.10.50';
const PHONE = '192.168.10.21';

/** The home network with a switch, a phone and a NAS on the LAN, and a port forward to the NAS. */
function natNetwork(id: string): Network {
  const base = homeNetwork({ id, title: L('NAT at the edge router', 'NAT tại router biên'), servers: ['web', 'outsider'] });
  const devices = base.devices.map((device) => {
    if (device.id === 'laptop') return { ...device, position: { x: 0, y: 40 } };
    if (device.id === 'edge') {
      return {
        ...device,
        position: { x: 360, y: 150 },
        nat: { outside: 'wan0', forwards: [{ protocol: 'tcp' as const, port: 8080, to: NAS, toPort: 80 }] },
        firewall: {
          forward: {
            policy: 'drop' as const,
            rules: [
              { action: 'allow' as const, protocol: 'any' as const, source: 'any', port: 'any', state: 'established' as const },
              { action: 'allow' as const, protocol: 'any' as const, source: '192.168.10.0/24', port: 'any' },
              { action: 'allow' as const, protocol: 'tcp' as const, source: 'any', destination: NAS, port: '80' },
            ],
          },
        },
      };
    }
    if (device.id === 'internet') return { ...device, position: { x: 580, y: 150 } };
    if (device.id === 'web') return { ...device, position: { x: 800, y: 60 } };
    if (device.id === 'outsider') return { ...device, position: { x: 800, y: 260 } };
    return device;
  });
  devices.push(
    { id: 'phone', kind: 'client', label: L('Phone', 'Điện thoại'), caption: PHONE, position: { x: 0, y: 160 }, ifaces: [{ name: 'wlan0', address: `${PHONE}/24` }], routes: [{ destination: 'default', via: ADDR.gatewayLan }] },
    { id: 'nas', kind: 'storage', label: L('Home NAS', 'NAS gia đình'), caption: NAS, position: { x: 0, y: 280 }, ifaces: [{ name: 'eth0', address: `${NAS}/24` }], routes: [{ destination: 'default', via: ADDR.gatewayLan }], listen: { tcp: [{ port: 80, service: 'httpd' }] } },
    { id: 'switch', kind: 'switch', label: L('Home switch', 'Switch trong nhà'), caption: '192.168.10.0/24', position: { x: 180, y: 160 }, ifaces: ['p1', 'p2', 'p3', 'p4'].map((name) => ({ name })) },
  );
  const links = base.links
    .filter((link) => link.id !== 'laptop-edge')
    .concat([
      { id: 'laptop-switch', a: ['laptop', 'eth0'], b: ['switch', 'p1'] },
      { id: 'phone-switch', a: ['phone', 'wlan0'], b: ['switch', 'p2'] },
      { id: 'nas-switch', a: ['nas', 'eth0'], b: ['switch', 'p3'] },
      { id: 'switch-edge', a: ['switch', 'p4'], b: ['edge', 'lan0'] },
    ]);
  return { ...base, devices, links };
}

function natScenario(kind: 'outbound' | 'shared-port' | 'port-forward'): Trace {
  const sim = createSim(natNetwork(`nat-${kind}`), { explain: true });
  if (kind === 'port-forward') {
    sim.phase(L('Inbound through a port forward', 'Đi vào qua chuyển tiếp cổng'));
    const result = connect(sim, {
      client: 'outsider',
      serverIp: ip(ADDR.edgeWan),
      port: 8080,
      clientPort: 49152,
      detail: L('A friend at a café opens http://203.0.113.10:8080. That is the router’s public address: from outside, nobody can address the NAS directly.', 'Một người bạn ở quán cà phê mở http://203.0.113.10:8080. Đó là địa chỉ công khai của router: từ bên ngoài, không ai có thể gọi thẳng tới NAS.'),
    });
    const ok = result.status === 'established';
    return sim.build({ ok, code: result.status, summary: ok ? L('The port forward turned 203.0.113.10:8080 into 192.168.10.50:80, and the replies were translated back on the way out.', 'Luật chuyển tiếp cổng đã biến 203.0.113.10:8080 thành 192.168.10.50:80, và các gói trả lời được dịch ngược lại trên đường ra.') : L('The connection failed.', 'Kết nối thất bại.') });
  }
  sim.phase(L('Laptop → shop', 'Laptop → cửa hàng'));
  const first = connect(sim, { client: 'laptop', serverIp: ip(ADDR.web), port: 443 });
  if (kind === 'shared-port') {
    sim.phase(L('Phone → shop, same source port', 'Điện thoại → cửa hàng, cùng cổng nguồn'));
    const second = connect(sim, {
      client: 'phone',
      serverIp: ip(ADDR.web),
      port: 443,
      detail: L('The phone happens to pick the same source port, 51514, for a connection to the same server. Behind one public address, the two connections would look identical.', 'Điện thoại tình cờ chọn đúng cổng nguồn 51514 cho kết nối tới cùng máy chủ. Sau một địa chỉ công khai duy nhất, hai kết nối này sẽ trông y hệt nhau.'),
    });
    const ok = first.status === 'established' && second.status === 'established';
    return sim.build({ ok, code: ok ? 'both' : 'failed', summary: L('Two devices, one public address: NAT kept the laptop on port 51514 and moved the phone to 51515, so every reply still finds its owner.', 'Hai thiết bị, một địa chỉ công khai: NAT giữ laptop ở cổng 51514 và chuyển điện thoại sang 51515, nên mọi gói trả lời vẫn tìm đúng chủ.') });
  }
  const ok = first.status === 'established';
  return sim.build({ ok, code: first.status, summary: L('On the way out the source became 203.0.113.10:51514; on the way back the edge router looked the reply up in its NAT table and restored 192.168.10.20:51514.', 'Trên đường đi, nguồn trở thành 203.0.113.10:51514; trên đường về, router biên tra gói trả lời trong bảng NAT và khôi phục 192.168.10.20:51514.') });
}

// --- Lab: subnet calculator ---------------------------------------------------------

const PRINTER = '192.168.10.100';
const FILES = '192.168.10.140';

function officeNetwork(prefix: number): Network {
  return {
    id: `office-${prefix}`,
    title: L('The office after the /26 split', 'Văn phòng sau khi chia thành các /26'),
    devices: [
      { id: 'laptop', kind: 'client', label: L('Laptop', 'Laptop'), caption: `192.168.10.70/${prefix}`, position: { x: 0, y: 120 }, ifaces: [{ name: 'eth0', address: `192.168.10.70/${prefix}` }], routes: [{ destination: 'default', via: '192.168.10.65' }] },
      { id: 'printer', kind: 'service', label: L('Printer', 'Máy in'), caption: `${PRINTER}/26`, position: { x: 200, y: 260 }, ifaces: [{ name: 'eth0', address: `${PRINTER}/26` }], routes: [{ destination: 'default', via: '192.168.10.65' }] },
      { id: 'switch-a', kind: 'switch', label: L('Switch, floor 1', 'Switch tầng 1'), caption: '192.168.10.64/26', position: { x: 200, y: 120 }, ifaces: ['p1', 'p2', 'p3'].map((name) => ({ name })) },
      { id: 'gw', kind: 'router', label: L('Office router', 'Router văn phòng'), caption: '.65 · .129', position: { x: 420, y: 120 }, ifaces: [{ name: 'lan-a', address: '192.168.10.65/26' }, { name: 'lan-b', address: '192.168.10.129/26' }], forwarding: true },
      { id: 'switch-b', kind: 'switch', label: L('Switch, floor 2', 'Switch tầng 2'), caption: '192.168.10.128/26', position: { x: 620, y: 120 }, ifaces: ['p1', 'p2'].map((name) => ({ name })) },
      { id: 'files', kind: 'storage', label: L('File server', 'Máy chủ tệp'), caption: `${FILES}/26`, position: { x: 820, y: 120 }, ifaces: [{ name: 'eth0', address: `${FILES}/26` }], routes: [{ destination: 'default', via: '192.168.10.129' }] },
    ],
    links: [
      { id: 'laptop-a', a: ['laptop', 'eth0'], b: ['switch-a', 'p1'] },
      { id: 'printer-a', a: ['printer', 'eth0'], b: ['switch-a', 'p2'] },
      { id: 'a-gw', a: ['switch-a', 'p3'], b: ['gw', 'lan-a'] },
      { id: 'gw-b', a: ['gw', 'lan-b'], b: ['switch-b', 'p1'] },
      { id: 'b-files', a: ['switch-b', 'p2'], b: ['files', 'eth0'] },
    ],
  };
}

const subnetLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L('Give the laptop the prefix of the office plan, so it reaches the printer directly and the file server through the router.', 'Đặt cho laptop đúng tiền tố theo sơ đồ văn phòng, để nó tới máy in trực tiếp và tới máy chủ tệp qua router.'),
  brief: L(
    'The office split 192.168.10.0/24 into four /26 subnets. The laptop is **192.168.10.70** with gateway 192.168.10.65; the printer 192.168.10.100 shares its floor, the file server 192.168.10.140 is upstairs behind the router. The laptop still has the old /24 prefix. Change it and watch the on-link decision: a destination inside your own subnet is reached with ARP; anything else goes to the gateway.',
    'Văn phòng đã chia 192.168.10.0/24 thành bốn subnet /26. Laptop có địa chỉ **192.168.10.70**, gateway là 192.168.10.65; máy in 192.168.10.100 ở cùng tầng, còn máy chủ tệp 192.168.10.140 ở tầng trên, sau router. Laptop vẫn đang dùng tiền tố /24 cũ. Hãy đổi nó và xem quyết định “cùng mạng hay không”: đích nằm trong subnet của bạn thì được tìm bằng ARP; còn lại thì đi qua gateway.',
  ),
  params: [{ id: 'prefix', kind: 'number', label: L('Laptop prefix length', 'Độ dài tiền tố của laptop'), min: 16, max: 30, step: 1, unit: 'bits', default: 24 }],
  simulate(config) {
    const prefix = Math.round(Number(config.prefix));
    const laptop = ip('192.168.10.70');
    const info = subnetInfo(laptop, prefix);
    const sim = createSim(officeNetwork(prefix), { explain: true });
    sim.phase(L('The calculation', 'Phép tính'));
    sim.local('laptop', {
      title: say('192.168.10.70/{prefix}', '192.168.10.70/{prefix}', { prefix }),
      detail: say(
        'The first {prefix} bits are the network, the remaining {host} bits number the hosts: {network} to {broadcast}, {usable} usable addresses. Everything in that range is “on-link”; everything else goes to the gateway.',
        '{prefix} bit đầu là phần mạng, {host} bit còn lại đánh số máy: từ {network} đến {broadcast}, {usable} địa chỉ dùng được. Mọi địa chỉ trong khoảng đó là “cùng mạng”; mọi địa chỉ khác phải đi qua gateway.',
        { prefix, host: 32 - prefix, network: formatIp(info.network), broadcast: formatIp(info.broadcast), usable: info.usable },
      ),
      state: [
        {
          id: 'subnet',
          title: L('Subnet of the laptop', 'Subnet của laptop'),
          rows: [
            { label: L('Address', 'Địa chỉ'), value: toBits(laptop) },
            { label: 'Mask', value: `${toBits(info.mask)} (${formatIp(info.mask)})` },
            { label: L('Network', 'Mạng'), value: `${formatIp(info.network)}/${prefix}`, changed: true },
            { label: 'Broadcast', value: formatIp(info.broadcast) },
            { label: L('Hosts', 'Host'), value: `${formatIp(info.firstHost)} – ${formatIp(info.lastHost)} (${info.usable})` },
          ],
        },
      ],
    });
    sim.phase(say('Printer {ip}', 'Máy in {ip}', { ip: PRINTER }));
    const [printer] = ping(sim, 'laptop', ip(PRINTER));
    sim.phase(say('File server {ip}', 'Máy chủ tệp {ip}', { ip: FILES }));
    const [files] = ping(sim, 'laptop', ip(FILES), { id: 2 });
    const ok = printer?.outcome === 'reply' && files?.outcome === 'reply' && prefix === 26;
    return sim.build(
      {
        ok,
        code: ok ? 'matches-plan' : 'mismatch',
        summary: say('Printer: {printer}. File server: {files}.', 'Máy in: {printer}. Máy chủ tệp: {files}.', { printer: PING_TEXT[printer?.outcome ?? 'timeout'], files: PING_TEXT[files?.outcome ?? 'timeout'] }),
      },
      { prefix, network: formatIp(info.network), printer: printer?.outcome ?? 'none', files: files?.outcome ?? 'none' },
    );
  },
  evaluate(trace) {
    const facts = trace.facts ?? {};
    return [
      { id: 'printer', label: L('The printer answers', 'Máy in trả lời'), passed: facts.printer === 'reply', detail: PING_TEXT[String(facts.printer) as PingResult['outcome']] },
      { id: 'files', label: L('The file server answers', 'Máy chủ tệp trả lời'), passed: facts.files === 'reply', detail: PING_TEXT[String(facts.files) as PingResult['outcome']] },
      {
        id: 'plan',
        label: L('The laptop’s subnet is the office’s 192.168.10.64/26', 'Subnet của laptop đúng là 192.168.10.64/26 của văn phòng'),
        passed: facts.prefix === 26,
        detail: say('Now: {network}/{prefix}', 'Hiện tại: {network}/{prefix}', { network: String(facts.network), prefix: Number(facts.prefix) }),
      },
    ];
  },
};

// --- Lab: routing simulation -----------------------------------------------------------

const routingLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L('Edit the edge router’s table so the laptop reaches both 10.20.30.40 and 10.20.99.7.', 'Sửa bảng định tuyến của router biên để laptop tới được cả 10.20.30.40 lẫn 10.20.99.7.'),
  brief: L(
    'Two routers hang off the office LAN: **R2** (192.168.10.2) leads to 10.20.0.0/16, and **R3** (192.168.10.3) leads to the lab network 10.20.30.0/24. Both use the edge router as their default gateway. The laptop sends everything to the edge router. Each run pings both hosts; the route lookups are shown step by step.',
    'Có hai router gắn vào LAN văn phòng: **R2** (192.168.10.2) dẫn tới 10.20.0.0/16, và **R3** (192.168.10.3) dẫn tới mạng lab 10.20.30.0/24. Cả hai đều dùng router biên làm default gateway. Laptop gửi mọi thứ cho router biên. Mỗi lần chạy sẽ ping cả hai máy; các bước tra bảng định tuyến được hiển thị lần lượt.',
  ),
  params: [
    {
      id: 'routes',
      kind: 'table',
      label: L('Static routes on the edge router', 'Tuyến tĩnh trên router biên'),
      help: L('Connected networks (192.168.10.0/24 and 203.0.113.0/24) are added automatically.', 'Các mạng nối trực tiếp (192.168.10.0/24 và 203.0.113.0/24) được thêm tự động.'),
      columns: [
        { id: 'destination', label: L('Destination', 'Đích'), placeholder: '10.20.30.0/24' },
        { id: 'via', label: L('Next hop', 'Chặng kế tiếp'), placeholder: '192.168.10.3' },
      ],
      maxRows: 6,
      default: [
        { destination: 'default', via: ADDR.isp },
        { destination: '10.20.0.0/16', via: ADDR.r2 },
      ],
    },
  ],
  simulate(config) {
    const rows = Array.isArray(config.routes) ? (config.routes as LabTableRow[]) : [];
    const routes: Route[] = [];
    const problems: LocalizedText[] = [];
    for (const row of rows) {
      const route: Route = { destination: row.destination ?? '', via: row.via ?? '' };
      const issues = routeProblems(route);
      if ((row.via ?? '').trim() === '') issues.push(say('Route {dest} needs a next hop.', 'Tuyến {dest} cần có chặng kế tiếp.', { dest: route.destination || '?' }));
      if (issues.length > 0) problems.push(...issues);
      else routes.push(route);
    }
    const sim = createSim(campusNetwork({ id: 'routing-lab', title: L('Routing simulation', 'Mô phỏng định tuyến'), edgeRoutes: routes }), { explain: true });
    if (problems.length > 0) {
      sim.local('edge', {
        title: L('Rejected routes', 'Tuyến bị từ chối'),
        detail: { en: problems.map((problem) => problem.en).join(' '), vi: problems.map((problem) => problem.vi).join(' ') },
        status: 'error',
      });
    }
    sim.phase(say('Ping {ip}', 'Ping {ip}', { ip: ADDR.host40 }));
    const [lab] = ping(sim, 'laptop', ip(ADDR.host40));
    sim.phase(say('Ping {ip}', 'Ping {ip}', { ip: ADDR.far99 }));
    const [build] = ping(sim, 'laptop', ip(ADDR.far99), { id: 2 });
    const ok = lab?.outcome === 'reply' && build?.outcome === 'reply';
    return sim.build(
      { ok, code: ok ? 'both-reachable' : 'unreachable', summary: say('10.20.30.40: {a}. 10.20.99.7: {b}.', '10.20.30.40: {a}. 10.20.99.7: {b}.', { a: PING_TEXT[lab?.outcome ?? 'timeout'], b: PING_TEXT[build?.outcome ?? 'timeout'] }) },
      { lab: lab?.outcome ?? 'none', build: build?.outcome ?? 'none', rejected: problems.length },
    );
  },
  evaluate(trace) {
    const facts = trace.facts ?? {};
    return [
      { id: 'lab', label: L('10.20.30.40 answers', '10.20.30.40 trả lời'), passed: facts.lab === 'reply', detail: PING_TEXT[String(facts.lab) as PingResult['outcome']] },
      { id: 'build', label: L('10.20.99.7 answers', '10.20.99.7 trả lời'), passed: facts.build === 'reply', detail: PING_TEXT[String(facts.build) as PingResult['outcome']] },
      { id: 'loop', label: L('No packet dies in a routing loop', 'Không gói tin nào chết trong vòng lặp định tuyến'), passed: facts.lab !== 'ttl-exceeded' && facts.build !== 'ttl-exceeded' },
    ];
  },
};

// --- Challenge: the black-hole route -------------------------------------------------------

const BLACKHOLE: Route = { destination: '10.20.30.32/27', blackhole: true };

function blackholeNetwork(fix?: string): Network {
  let routes = [...CAMPUS_EDGE_ROUTES, BLACKHOLE];
  if (fix === 'delete-blackhole') routes = [...CAMPUS_EDGE_ROUTES];
  if (fix === 'host-route') routes = [...routes, { destination: `${ADDR.host40}/32`, via: ADDR.r3 }];
  return campusNetwork({ id: fix ? `blackhole-${fix}` : 'blackhole', title: L('SSH to the lab host hangs', 'SSH tới máy lab bị treo'), edgeRoutes: routes });
}

function sshAttempt(fix?: string) {
  const sim = createSim(blackholeNetwork(fix));
  const result = connect(sim, {
    client: 'laptop',
    serverIp: ip(ADDR.host40),
    port: 22,
    detail: L('An engineer runs `ssh 10.20.30.40` from the laptop.', 'Một kỹ sư chạy `ssh 10.20.30.40` từ laptop.'),
  });
  const ok = result.status === 'established';
  const trace = sim.build(
    {
      ok,
      code: result.status,
      summary: ok ? L('SSH connects to 10.20.30.40.', 'SSH đã kết nối tới 10.20.30.40.') : say('`ssh 10.20.30.40`: {status} after {s} s.', '`ssh 10.20.30.40`: {status} sau {s} giây.', { status: result.status === 'timeout' ? L('Connection timed out', 'Connection timed out') : result.status, s: Math.round(result.elapsed / 1000) }),
    },
    { status: result.status },
  );
  return { result, trace };
}

const FEEDBACK: Record<string, LocalizedText> = {
  'delete-blackhole': L('With the stale blackhole gone, 10.20.30.40 matches 10.20.30.0/24 via R3 again and the handshake completes.', 'Khi tuyến blackhole cũ bị xoá, 10.20.30.40 lại khớp với 10.20.30.0/24 qua R3 và quá trình bắt tay hoàn tất.'),
  'host-route': L(
    'It works: a /32 is longer than the /27, so longest-prefix match picks it. But the blackhole still swallows 10.20.30.33 to .63; the next person to use one of those addresses will hit the same wall. Delete the stale route instead.',
    'Cách này chạy được: /32 dài hơn /27, nên phép khớp tiền tố dài nhất chọn nó. Nhưng tuyến blackhole vẫn nuốt các địa chỉ 10.20.30.33 đến .63; người tiếp theo dùng một trong số đó sẽ lại đâm vào đúng bức tường này. Nên xoá tuyến cũ thì hơn.',
  ),
  'restart-host': L('The host was never the problem: the SYN is discarded at the edge router and never reaches it.', 'Máy chủ chưa bao giờ là vấn đề: gói SYN bị huỷ ngay ở router biên và không bao giờ tới được nó.'),
  'flush-arp': L('The laptop’s ARP cache only concerns its gateway, which answers fine. The packet is lost one hop later.', 'Bộ nhớ ARP của laptop chỉ liên quan tới gateway, mà gateway vẫn trả lời bình thường. Gói tin mất ở chặng sau đó.'),
  firewall: L('No firewall is involved: a DROP would leave traces in its counters, and there are none. The route table discards the packet before any filter sees it.', 'Không có tường lửa nào dính vào: một luật DROP sẽ để lại dấu vết trong bộ đếm, nhưng không có. Bảng định tuyến huỷ gói tin trước khi bất kỳ bộ lọc nào nhìn thấy nó.'),
};

const blackHoleRoute: ChallengeDefinition = {
  brief: L(
    'Since last week’s VPN clean-up, `ssh 10.20.30.40` from the office hangs and eventually times out. Its neighbour 10.20.30.12 on the same lab network works fine, and nobody touched the lab host.',
    'Từ đợt dọn dẹp VPN tuần trước, lệnh `ssh 10.20.30.40` từ văn phòng cứ treo rồi cuối cùng hết thời gian chờ. Máy bên cạnh 10.20.30.12 trên cùng mạng lab vẫn chạy bình thường, và không ai động vào máy lab cả.',
  ),
  objective: L('`ssh 10.20.30.40` connects from the laptop.', 'Lệnh `ssh 10.20.30.40` kết nối được từ laptop.'),
  symptom: () => sshAttempt().trace,
  diagnostics: [
    { id: 'ping40', label: L('Ping 10.20.30.40', 'Ping 10.20.30.40'), command: `ping -c 3 ${ADDR.host40}`, run: () => `$ ping -c 3 ${ADDR.host40}\n${pingOutput(ip(ADDR.host40), ping(createSim(blackholeNetwork()), 'laptop', ip(ADDR.host40), { count: 3 }))}` },
    { id: 'ping12', label: L('Ping its neighbour 10.20.30.12', 'Ping máy bên cạnh 10.20.30.12'), command: `ping -c 3 ${ADDR.host12}`, run: () => `$ ping -c 3 ${ADDR.host12}\n${pingOutput(ip(ADDR.host12), ping(createSim(blackholeNetwork()), 'laptop', ip(ADDR.host12), { count: 3 }))}` },
    { id: 'nc', label: L('Test port 22 with nc', 'Kiểm tra cổng 22 bằng nc'), command: `nc -vz -w 5 ${ADDR.host40} 22`, run: () => ncOutput(ADDR.host40, 22, sshAttempt().result) },
    { id: 'traceroute', label: L('Traceroute to 10.20.30.40', 'Traceroute tới 10.20.30.40'), command: `traceroute -n ${ADDR.host40}`, run: () => traceroute(blackholeNetwork(), 'laptop', ADDR.host40, 5) },
    { id: 'routes-edge', label: L('Routing table of the edge router', 'Bảng định tuyến của router biên'), command: 'ip route', run: () => `# edge router\n${ipRoute(createSim(blackholeNetwork()), 'edge')}` },
    { id: 'route-get', label: L('Ask the edge router about 10.20.30.40', 'Hỏi router biên về 10.20.30.40'), command: `ip route get ${ADDR.host40}`, run: () => `# edge router\n${ipRouteGet(createSim(blackholeNetwork()), 'edge', ADDR.host40)}` },
    { id: 'routes-r3', label: L('Routing table of R3', 'Bảng định tuyến của R3'), command: 'ip route', run: () => `# R3\n${ipRoute(createSim(blackholeNetwork()), 'r3')}` },
  ],
  fixes: [
    { id: 'restart-host', label: L('Reboot the lab host 10.20.30.40', 'Khởi động lại máy lab 10.20.30.40') },
    { id: 'flush-arp', label: L('Flush the laptop’s ARP cache', 'Xoá bộ nhớ ARP của laptop') },
    { id: 'firewall', label: L('Allow TCP 22 in the lab host’s firewall', 'Cho phép TCP 22 trên tường lửa của máy lab') },
    { id: 'host-route', label: L('Add 10.20.30.40/32 via 192.168.10.3 on the edge router', 'Thêm tuyến 10.20.30.40/32 qua 192.168.10.3 trên router biên') },
    { id: 'delete-blackhole', label: L('Delete the blackhole route 10.20.30.32/27 on the edge router', 'Xoá tuyến blackhole 10.20.30.32/27 trên router biên') },
  ],
  attempt(fixId) {
    const fix = fixId === 'delete-blackhole' || fixId === 'host-route' ? fixId : undefined;
    const { trace } = sshAttempt(fix);
    return { solved: trace.outcome.ok, trace, feedback: FEEDBACK[fixId] ?? L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L('Silence, not an error: something discards the packets without telling anyone. traceroute goes quiet from the very first hop, the edge router, yet the same router happily forwards pings to 10.20.30.12.', 'Im lặng, không phải lỗi: có thứ gì đó huỷ gói tin mà không báo cho ai. traceroute im bặt ngay từ chặng đầu tiên là router biên, vậy mà chính router đó vẫn chuyển ping tới 10.20.30.12 bình thường.'),
    L('.12 works and .40 does not, on the same /24. A route that covers only part of that /24 would do exactly this.', '.12 chạy còn .40 thì không, trên cùng một /24. Một tuyến chỉ phủ một phần của /24 đó sẽ gây ra đúng hiện tượng này.'),
    L('Read the edge router’s table line by line and work out which route 10.20.30.40 matches. Longest prefix wins.', 'Đọc từng dòng trong bảng của router biên và xác định 10.20.30.40 khớp với tuyến nào. Tiền tố dài nhất sẽ thắng.'),
  ],
  solution: L(
    'The VPN clean-up left `blackhole 10.20.30.32/27` on the edge router, once used to stop traffic leaking out while the tunnel was down. 10.20.30.40 falls in .32–.63, and a /27 is longer than the /24 via R3, so longest-prefix match chooses the blackhole: the router discards the SYN without a word, the client retransmits, and SSH times out. 10.20.30.12 is outside the /27 and still uses R3. Deleting the stale route fixes every address it covered; a /32 would only patch one.',
    'Đợt dọn VPN đã bỏ quên `blackhole 10.20.30.32/27` trên router biên, tuyến từng được dùng để chặn lưu lượng rò ra ngoài khi đường hầm bị ngắt. 10.20.30.40 nằm trong khoảng .32–.63, và /27 dài hơn /24 đi qua R3, nên phép khớp tiền tố dài nhất chọn tuyến blackhole: router lặng lẽ huỷ gói SYN, client gửi lại, và SSH hết thời gian chờ. 10.20.30.12 nằm ngoài /27 nên vẫn đi qua R3. Xoá tuyến cũ sẽ sửa cho mọi địa chỉ nó phủ; một tuyến /32 chỉ vá được một địa chỉ.',
  ),
};

// --- Building ------------------------------------------------------------------------

export const content: BuildingContent = {
  units: {
    'networking.routing-mountain.subnetting': theoryUnit({
      en: () => import('./lessons/subnetting.en'),
      vi: () => import('./lessons/subnetting.vi'),
    }),
    'networking.routing-mountain.routing-tables': theoryUnit({
      en: () => import('./lessons/routing-tables.en'),
      vi: () => import('./lessons/routing-tables.vi'),
    }),
    'networking.routing-mountain.routed-hop-walk': {
      kind: 'visualization',
      view: 'topology',
      intro: L(
        'The office LAN from the routing lesson, with every decision shown: each device looks up the destination in its own table, uses ARP to find the next hop’s MAC address, and passes the packet on in a new Ethernet frame. The IP addresses stay the same; the TTL drops by one at every router.',
        'Mạng LAN văn phòng trong bài học định tuyến, với mọi quyết định được hiển thị: mỗi thiết bị tra đích trong bảng của riêng mình, dùng ARP để tìm địa chỉ MAC của chặng kế tiếp, rồi chuyển gói tin đi trong một khung Ethernet mới. Địa chỉ IP giữ nguyên; TTL giảm một sau mỗi router.',
      ),
      scenarios: [
        { id: 'lab-host', label: L('To 10.20.30.40 via R3', 'Tới 10.20.30.40 qua R3'), description: L('The /24 via R3 beats the /16 via R2.', 'Tuyến /24 qua R3 thắng tuyến /16 qua R2.'), build: () => hopWalk('host40') },
        { id: 'build-server', label: L('To 10.20.99.7 via R2', 'Tới 10.20.99.7 qua R2'), description: L('Only the /16 matches.', 'Chỉ tuyến /16 khớp.'), build: () => hopWalk('far99') },
        { id: 'internet', label: L('To the shop via the default route', 'Tới cửa hàng qua tuyến mặc định'), description: L('Nothing specific matches, so 0.0.0.0/0 wins.', 'Không tuyến cụ thể nào khớp, nên 0.0.0.0/0 được chọn.'), build: () => hopWalk('web') },
      ],
    },
    'networking.routing-mountain.nat-translation': {
      kind: 'visualization',
      view: 'topology',
      intro: L(
        'Every device at home has a private 192.168.10.x address, and the internet sees only one: 203.0.113.10. Watch the edge router rewrite addresses and ports, record each mapping in its NAT table, and use that table to send replies back to the right device.',
        'Mọi thiết bị trong nhà có địa chỉ riêng 192.168.10.x, còn internet chỉ thấy một địa chỉ: 203.0.113.10. Hãy xem router biên viết lại địa chỉ và cổng, ghi từng ánh xạ vào bảng NAT, rồi dùng bảng đó để gửi gói trả lời về đúng thiết bị.',
      ),
      scenarios: [
        { id: 'outbound', label: L('Going out', 'Đi ra ngoài'), description: L('Source NAT on a new connection.', 'NAT nguồn cho một kết nối mới.'), build: () => natScenario('outbound') },
        { id: 'shared-port', label: L('Two devices, same port', 'Hai thiết bị, cùng một cổng'), description: L('Port translation keeps them apart.', 'Phép dịch cổng giữ chúng tách biệt.'), build: () => natScenario('shared-port') },
        { id: 'port-forward', label: L('Coming in: a port forward', 'Đi vào: chuyển tiếp cổng'), description: L('Destination NAT to the home NAS.', 'NAT đích tới NAS trong nhà.'), build: () => natScenario('port-forward') },
      ],
    },
    'networking.routing-mountain.subnet-calculator': { kind: 'lab', lab: subnetLab },
    'networking.routing-mountain.routing-simulation': { kind: 'lab', lab: routingLab },
    'networking.routing-mountain.black-hole-route': { kind: 'challenge', challenge: blackHoleRoute },
    'networking.routing-mountain.ospf-and-bgp': theoryUnit({
      en: () => import('./lessons/ospf-and-bgp.en'),
      vi: () => import('./lessons/ospf-and-bgp.vi'),
    }),
    'networking.routing-mountain.routing-protocols-at-work': {
      kind: 'visualization',
      view: 'topology',
      intro: L(
        'Three networks where no route is typed by hand. OSPF finds a way around a dead link inside one company, BGP picks between two providers, and then somebody announces a more specific prefix and takes traffic that is not theirs.',
        'Ba mạng mà không route nào được gõ bằng tay. OSPF tìm đường vòng qua một liên kết chết trong nội bộ công ty, BGP chọn giữa hai nhà mạng, rồi ai đó quảng bá một prefix cụ thể hơn và lấy đi lưu lượng không phải của mình.',
      ),
      scenarios: [
        { id: 'ospf-reroute', label: L('OSPF: a link dies', 'OSPF: một liên kết chết'), description: L('Detection, flooding and a short loop before the routers agree again.', 'Phát hiện, flood và một vòng lặp ngắn trước khi các router lại thống nhất.'), build: ospfScenario },
        { id: 'bgp-egress', label: L('BGP: two providers', 'BGP: hai nhà mạng'), description: L('Local preference picks the exit, and the backup takes over when it goes away.', 'Local preference chọn lối ra, và đường dự phòng tiếp quản khi lối ra đó mất.'), build: egressScenario },
        { id: 'bgp-hijack', label: L('BGP: a more specific prefix', 'BGP: một prefix cụ thể hơn'), description: L('A false /48 beats the real /36, even for networks that check RPKI.', 'Một /48 giả thắng /36 thật, kể cả với những mạng có kiểm tra RPKI.'), build: hijackScenario },
      ],
    },
    'networking.routing-mountain.dual-homed-lab': { kind: 'lab', lab: dualHomedLab },
    'networking.routing-mountain.the-expensive-exit': { kind: 'challenge', challenge: expensiveExit },
  },
};
