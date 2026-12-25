import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { ADMIN_NET, decide, ESTABLISHED, LOOPBACK, SSH_FROM_ADMIN, tableText, type Decision, type Packet, type Rule, type Table } from './nft';

/**
 * Challenge: the host firewall drops port 8081, and the internet reaches it.
 * Docker rewrites the destination before the routing decision, so the packet
 * is forwarded to a container and never sees the input chain.
 */

interface Published {
  name: string;
  hostPort: number;
  address: string;
  containerPort: number;
}

const CONTAINERS: Published[] = [
  { name: 'shop-web', hostPort: 443, address: '172.17.0.2', containerPort: 8080 },
  { name: 'stock-admin', hostPort: 8081, address: '172.17.0.3', containerPort: 8080 },
];
const OUTSIDE = '203.0.113.50';
const OFFICE = '10.0.9.4';
const HOST = '192.0.2.10';

const INPUT: Table = {
  family: 'inet',
  name: 'filter',
  chains: [{ name: 'input', hook: 'input', priority: 0, policy: 'drop', rules: [ESTABLISHED, LOOPBACK, { match: [{ on: 'l4proto', protos: ['icmp', 'ipv6-icmp'] }], verdict: 'accept' }, SSH_FROM_ADMIN, { match: [{ on: 'saddr', prefix: ADMIN_NET }, { on: 'dport', ports: [8081] }], verdict: 'accept' }, { match: [{ on: 'dport', ports: [8081] }], counter: true, verdict: 'drop' }] }],
};
/** What Docker 29 creates through iptables-nft, reduced to the rules that decide about new connections. */
const DOCKER: Table = {
  family: 'ip',
  name: 'filter',
  chains: [{
    name: 'FORWARD',
    hook: 'forward',
    priority: 0,
    policy: 'drop',
    rules: [
      { match: [{ on: 'ct', states: ['related', 'established'] }], verdict: 'accept' },
      ...CONTAINERS.map((container): Rule => ({ match: [{ on: 'daddr', address: container.address }, { on: 'iifname', name: 'docker0', not: true }, { on: 'oifname', name: 'docker0' }, { on: 'dport', ports: [container.containerPort] }], counter: true, verdict: 'accept' })),
      { match: [{ on: 'iifname', name: 'docker0' }], verdict: 'accept' },
    ],
  }],
};

interface Setup {
  tables: Table[];
}
const BROKEN: Setup = { tables: [INPUT, DOCKER] };

const NODES: TraceNode[] = [
  { id: 'outside', kind: 'internet', label: same('Internet'), caption: OUTSIDE, position: { x: 0, y: 40 } },
  { id: 'office', kind: 'user', label: L('Warehouse office', 'Văn phòng kho'), caption: OFFICE, position: { x: 0, y: 260 } },
  { id: 'host', kind: 'firewall', label: same('docker-2'), caption: HOST, position: { x: 300, y: 150 } },
  { id: 'shop-web', kind: 'service', label: same('shop-web'), caption: '172.17.0.2:8080', position: { x: 600, y: 40 } },
  { id: 'stock-admin', kind: 'service', label: same('stock-admin'), caption: '172.17.0.3:8080', position: { x: 600, y: 260 } },
];
const LINKS: TraceLink[] = [
  { id: 'outside-host', a: 'outside', b: 'host', label: 'eth0' },
  { id: 'office-host', a: 'office', b: 'host', label: 'eth0' },
  { id: 'host-shop', a: 'host', b: 'shop-web', label: 'docker0' },
  { id: 'host-stock', a: 'host', b: 'stock-admin', label: 'docker0' },
];

/** DNAT in prerouting, then the routing decision, then the hook that belongs to it. */
function arrive(setup: Setup, saddr: string, port: number): Decision & { container?: Published; packet: Packet } {
  const container = CONTAINERS.find((candidate) => candidate.hostPort === port);
  const base: Packet = { version: 4, iif: 'eth0', saddr, proto: 'tcp', dport: port, state: 'new' };
  if (!container) return { ...decide(setup.tables, 'input', base), packet: base };
  const packet: Packet = { ...base, oif: 'docker0', daddr: container.address, dport: container.containerPort, originalDport: port };
  return { ...decide(setup.tables, 'forward', packet), container, packet };
}

/** A container calls the payment provider: the request goes out, the answer comes back. */
function containerCallsOut(setup: Setup): boolean {
  const request: Packet = { version: 4, iif: 'docker0', oif: 'eth0', saddr: '172.17.0.2', daddr: '198.51.100.7', proto: 'tcp', dport: 443, originalDport: 443, state: 'new' };
  const answer: Packet = { version: 4, iif: 'eth0', oif: 'docker0', saddr: '198.51.100.7', daddr: '172.17.0.2', proto: 'tcp', dport: 40_112, originalDport: 443, state: 'established' };
  return [request, answer].every((packet) => decide(setup.tables, 'forward', packet).verdict === 'accept');
}

/** The answer of a container to a client: the same conntrack entry, the other direction. */
function answers(setup: Setup, container: Published): boolean {
  return decide(setup.tables, 'forward', { version: 4, iif: 'docker0', oif: 'eth0', saddr: container.address, proto: 'tcp', dport: 52_004, originalDport: container.hostPort, state: 'established' }).verdict === 'accept';
}

function firewallTrace(setup: Setup, id: string, applied?: LocalizedText): Trace {
  const t = traceBuilder({ id, title: L('Who reaches port 8081?', 'Ai vào được cổng 8081?'), nodes: NODES, links: LINKS, lanes: ['outside', 'office', 'host', 'shop-web', 'stock-admin'] });
  if (applied) {
    t.phase(L('The change', 'Thay đổi'));
    t.local('host', { title: applied, detail: L('Loaded in one transaction, then tested from both networks.', 'Nạp trong một transaction, rồi thử từ cả hai mạng.') });
  }
  const visit = (from: 'outside' | 'office', port: 443 | 8081, wanted: boolean) => {
    const result = arrive(setup, from === 'outside' ? OUTSIDE : OFFICE, port);
    const container = result.container;
    const reached = result.verdict === 'accept' && container !== undefined && answers(setup, container);
    t.hop(from, 'host', { title: same(`SYN ${from === 'outside' ? OUTSIDE : OFFICE} > ${HOST}:${port}`), detail: L('The packet arrives on eth0.', 'Gói tin đến trên eth0.') });
    if (reached && container) t.hop('host', container.name, { status: wanted ? 'success' : 'error', title: wanted ? L('Connected', 'Kết nối được') : L('The login page of the stock tool, on the internet', 'Trang đăng nhập của công cụ kho, ngay trên internet'), detail: L('The container answers.', 'Container trả lời.') });
    else t.local('host', { status: wanted ? 'error' : 'dropped', title: wanted ? L('No answer: users are locked out', 'Không trả lời: người dùng bị chặn') : L('Dropped', 'Bị bỏ'), detail: L(`Dropped by \`${result.droppedBy ?? 'a rule for the answer'}\`.`, `Bị bỏ bởi \`${result.droppedBy ?? 'quy tắc áp lên gói trả lời'}\`.`) });
    return reached;
  };
  t.phase(L('The shop', 'Trang shop'));
  const shop = visit('outside', 443, true);
  t.phase(L('The stock tool', 'Công cụ kho'));
  const exposed = visit('outside', 8081, false);
  const office = visit('office', 8081, true);
  t.phase(L('Containers calling out', 'Container gọi ra ngoài'));
  const outbound = containerCallsOut(setup);
  t.local('host', { status: outbound ? 'success' : 'error', title: outbound ? L('shop-web reaches the payment provider', 'shop-web gọi được nhà cung cấp thanh toán') : L('shop-web cannot reach the payment provider', 'shop-web không gọi được nhà cung cấp thanh toán'), detail: L('Traffic of the containers to the outside is forwarded too.', 'Lưu lượng từ container ra ngoài cũng là lưu lượng được forward.') });
  const working = shop && office && outbound;
  const ok = working && !exposed;
  return t.build(
    { ok, code: ok ? 'closed' : exposed ? 'exposed' : 'shop-down', summary: ok ? L('Only the office reaches the stock tool, and the shop works.', 'Chỉ văn phòng vào được công cụ kho, và trang shop hoạt động.') : exposed ? L('Port 8081 is still open to the internet.', 'Cổng 8081 vẫn mở với internet.') : L('The stock tool is closed, and so is something that has to work.', 'Công cụ kho đã đóng, nhưng thứ cần hoạt động cũng bị đóng theo.') },
    { shop, exposed, office, outbound },
  );
}

// --- Diagnostics ---------------------------------------------------------------------------------------

/** Three visits from outside to each port: what the counters have seen. */
function countHits(rule: Rule): number {
  const visits = CONTAINERS.flatMap((container) => [1, 2, 3].map(() => arrive(BROKEN, OUTSIDE, container.hostPort)));
  return visits.filter((visit) => visit.hits.includes(rule)).length;
}

const curlText = () => {
  const { verdict } = arrive(BROKEN, OUTSIDE, 8081);
  return ['# from a host outside, 203.0.113.50', `$ curl -sS -m 5 -o /dev/null -w '%{http_code}\\n' http://${HOST}:8081/login`, verdict === 'accept' ? '200' : 'curl: (28) Connection timed out after 5002 milliseconds'].join('\n');
};
const inputText = () => ['$ sudo nft list table inet filter      # three visits to 8081 from outside later', ...tableText(INPUT, countHits)].join('\n');
const dockerPsText = () => ["$ docker ps --format 'table {{.Names}}\\t{{.Ports}}'", 'NAMES         PORTS', ...CONTAINERS.map((container) => `${container.name.padEnd(14)}0.0.0.0:${container.hostPort}->${container.containerPort}/tcp, [::]:${container.hostPort}->${container.containerPort}/tcp`)].join('\n');
const natText = () => ['$ sudo iptables -t nat -S DOCKER', '-N DOCKER', ...CONTAINERS.map((container) => `-A DOCKER ! -i docker0 -p tcp -m tcp --dport ${container.hostPort} -j DNAT --to-destination ${container.address}:${container.containerPort}`)].join('\n');
const traceText = () => {
  const visit = arrive(BROKEN, OUTSIDE, 8081);
  return [
    `# nftrace switched on in prerouting for ${OUTSIDE}; packet lines and Docker's jumps left out`,
    '$ sudo nft monitor trace',
    ...(visit.container ? [`trace id 9f1c02aa ip nat DOCKER rule iifname != "docker0" tcp dport ${visit.container.hostPort} dnat to ${visit.container.address}:${visit.container.containerPort} (verdict accept)`] : []),
    ...visit.log.map((line) => `trace id 9f1c02aa ${line}`),
  ].join('\n');
};
const conntrackText = () => {
  const { container } = arrive(BROKEN, OUTSIDE, 8081);
  if (!container) return '$ sudo conntrack -L -p tcp --orig-port-dst 8081\nconntrack v1.4.8 (conntrack-tools): 0 flow entries have been shown.';
  return ['$ sudo conntrack -L -p tcp --orig-port-dst 8081', `tcp      6 431996 ESTABLISHED src=${OUTSIDE} dst=${HOST} sport=52004 dport=${container.hostPort} src=${container.address} dst=${OUTSIDE} sport=${container.containerPort} dport=52004 [ASSURED] mark=0 use=1`, 'conntrack v1.4.8 (conntrack-tools): 1 flow entries have been shown.'].join('\n');
};

// --- Fixes ---------------------------------------------------------------------------------------------

type FixId = 'input-first' | 'forward-8081' | 'forward-8080' | 'forward-policy' | 'original';

const guard = (rules: Rule[], policy: 'accept' | 'drop' = 'accept'): Setup => ({ tables: [...BROKEN.tables, { family: 'inet', name: 'containers', chains: [{ name: 'forward', hook: 'forward', priority: -10, policy, rules }] }] });
const fromOutside: Rule['match'] = [{ on: 'iifname', name: 'eth0' }, { on: 'saddr', prefix: ADMIN_NET, not: true }];

const FIXES: Record<FixId, { setup: Setup; applied: LocalizedText; feedback: LocalizedText }> = {
  'input-first': {
    setup: { tables: [{ ...INPUT, chains: INPUT.chains.map((chain) => ({ ...chain, rules: [{ match: [...fromOutside, { on: 'dport', ports: [8081] }], verdict: 'drop' }, ...chain.rules] })) }, DOCKER] },
    applied: L('The drop rule is now the first rule of the input chain', 'Quy tắc drop giờ đứng đầu chain input'),
    feedback: L('Its position was never the problem. The counter of the old rule shows it: 0 packets, although you were connected three times. No packet for a published port passes the hook input, so nothing written there can stop it.', 'Vị trí chưa bao giờ là vấn đề. Bộ đếm của quy tắc cũ cho thấy điều đó: 0 gói, dù bạn đã kết nối ba lần. Không gói nào tới cổng được publish đi qua hook input, nên viết gì ở đó cũng không chặn được.'),
  },
  'forward-8081': {
    setup: guard([{ match: [...fromOutside, { on: 'dport', ports: [8081] }], verdict: 'drop' }]),
    applied: same('hook forward: tcp dport 8081 drop'),
    feedback: L('The right hook, but no packet with this port arrives there. Docker has rewritten the destination in prerouting, at priority dstnat, long before. In the forward chain the packet is addressed to 172.17.0.3, port 8080.', 'Đúng hook, nhưng không gói nào mang cổng này tới được đó. Docker đã viết lại đích từ trước ở prerouting, tại priority dstnat. Trong chain forward, gói tin đã có đích là 172.17.0.3, cổng 8080.'),
  },
  'forward-8080': {
    setup: guard([{ match: [...fromOutside, { on: 'dport', ports: [8080] }], verdict: 'drop' }]),
    applied: same('hook forward: tcp dport 8080 drop'),
    feedback: L('The stock tool is closed, and the shop is down. Both containers listen on 8080 inside, so this rule cannot tell them apart. Matching the address of the container would work until the container is recreated and gets another one.', 'Công cụ kho đã đóng, và trang shop cũng sập theo. Bên trong, cả hai container đều lắng nghe ở 8080, nên quy tắc này không phân biệt được. Khớp theo địa chỉ container thì được, cho tới khi container được tạo lại và nhận địa chỉ khác.'),
  },
  'forward-policy': {
    setup: guard([{ match: [{ on: 'ct', states: ['established', 'related'] }], verdict: 'accept' }], 'drop'),
    applied: same('hook forward: policy drop'),
    feedback: L('A closed door for everything: the shop, the office, and the containers\' own calls to the payment provider. Docker\'s accept rules in the other table do not help, because one drop is enough. A default of drop is fine in this hook, but then you have to allow every published port yourself.', 'Đóng cửa với tất cả: trang shop, văn phòng, và cả lời gọi của container tới nhà cung cấp thanh toán. Các quy tắc accept của Docker ở table kia không giúp được, vì chỉ một drop là đủ. Mặc định drop ở hook này cũng ổn, nhưng khi đó bạn phải tự mở từng cổng được publish.'),
  },
  original: {
    setup: guard([{ match: [...fromOutside, { on: 'original-dport', port: 8081 }], verdict: 'drop' }]),
    applied: same('hook forward: ct direction original ct original proto-dst 8081 drop'),
    feedback: L('Conntrack remembers the port the client asked for, so the rule finds exactly this service, whatever address or port the container has. `iifname "eth0"` keeps it away from the answers, which travel under the same conntrack entry. `ct direction original` spares the answers to calls that containers make to port 8081 elsewhere. Your table is separate from Docker\'s, so a restart of Docker does not touch it.', 'Conntrack nhớ cổng mà client đã yêu cầu, nên quy tắc tìm đúng service này, bất kể container có địa chỉ hay cổng nào. `iifname "eth0"` giúp nó không động tới các gói trả lời, vốn đi theo cùng mục conntrack. `ct direction original` chừa lại các gói trả lời cho những lời gọi của container tới cổng 8081 ở nơi khác. Table của bạn tách riêng với table của Docker, nên Docker khởi động lại cũng không đụng tới.'),
  },
};
const isFix = (id: string): id is FixId => Object.hasOwn(FIXES, id);

export const publishedPort: ChallengeDefinition = {
  brief: L(
    '`docker-2` runs the shop on port 443 and, since last week, the stock tool of the warehouse on port 8081. The tool is meant for the office network `10.0.9.0/24` only, and the host firewall says so: policy drop, and an explicit drop for 8081. This morning a security scan from outside found the login page of the tool.',
    '`docker-2` chạy trang shop ở cổng 443 và, từ tuần trước, công cụ kho hàng ở cổng 8081. Công cụ này chỉ dành cho mạng văn phòng `10.0.9.0/24`, và firewall trên máy cũng ghi như vậy: policy drop, cùng một quy tắc drop rõ ràng cho 8081. Sáng nay, một lần quét bảo mật từ bên ngoài lại tìm thấy trang đăng nhập của công cụ.',
  ),
  objective: L('Nobody outside `10.0.9.0/24` reaches port 8081. The shop, the office and the calls of the containers to the outside keep working.', 'Không ai ngoài `10.0.9.0/24` vào được cổng 8081. Trang shop, văn phòng và các lời gọi của container ra ngoài vẫn hoạt động.'),
  symptom: () => firewallTrace(BROKEN, 'linux-published-port'),
  diagnostics: [
    { id: 'curl', label: L('The port, from outside', 'Cổng đó, nhìn từ bên ngoài'), command: `curl http://${HOST}:8081/login`, run: curlText },
    { id: 'input', label: L('The host firewall, with counters', 'Firewall của máy, kèm bộ đếm'), command: 'nft list table inet filter', run: inputText },
    { id: 'ps', label: L('Published ports', 'Các cổng được publish'), command: 'docker ps', run: dockerPsText },
    { id: 'nat', label: L('Address translation', 'Dịch địa chỉ'), command: 'iptables -t nat -S DOCKER', run: natText },
    { id: 'trace', label: L('One packet through all chains', 'Một gói tin đi qua mọi chain'), command: 'nft monitor trace', run: traceText },
    { id: 'conntrack', label: L('The tracked connection', 'Kết nối đang được theo dõi'), command: 'conntrack -L -p tcp --orig-port-dst 8081', run: conntrackText },
  ],
  fixes: [
    { id: 'input-first', label: L('Move the drop rule for 8081 to the top of the input chain', 'Đưa quy tắc drop cho 8081 lên đầu chain input') },
    { id: 'forward-8081', label: L('A forward chain in a table of our own: `iifname "eth0" ip saddr != 10.0.9.0/24 tcp dport 8081 drop`', 'Một chain forward trong table riêng: `iifname "eth0" ip saddr != 10.0.9.0/24 tcp dport 8081 drop`') },
    { id: 'original', label: L('A forward chain in a table of our own: `iifname "eth0" ip saddr != 10.0.9.0/24 ct direction original ct original proto-dst 8081 drop`', 'Một chain forward trong table riêng: `iifname "eth0" ip saddr != 10.0.9.0/24 ct direction original ct original proto-dst 8081 drop`') },
    { id: 'forward-8080', label: L('A forward chain in a table of our own: `iifname "eth0" ip saddr != 10.0.9.0/24 tcp dport 8080 drop`', 'Một chain forward trong table riêng: `iifname "eth0" ip saddr != 10.0.9.0/24 tcp dport 8080 drop`') },
    { id: 'forward-policy', label: L('A forward chain in a table of our own with `policy drop`, accepting only established connections', 'Một chain forward trong table riêng với `policy drop`, chỉ chấp nhận kết nối established') },
  ],
  attempt(fixId) {
    if (!isFix(fixId)) return { solved: false, trace: firewallTrace(BROKEN, 'linux-published-port'), feedback: L('Nothing changed.', 'Không có gì thay đổi.') };
    const fix = FIXES[fixId];
    const trace = firewallTrace(fix.setup, `linux-published-port-${fixId}`, fix.applied);
    return { solved: trace.outcome.ok, trace, feedback: fix.feedback };
  },
  hints: [
    L('A rule that never counts a packet is not wrong, it is in the wrong place. Which hooks does the traced packet pass?', 'Một quy tắc không bao giờ đếm được gói nào thì không sai, mà là nằm sai chỗ. Gói tin được trace đi qua những hook nào?'),
    L('Read the trace from the top. After the first line the packet has another destination address and another port.', 'Hãy đọc trace từ trên xuống. Sau dòng đầu tiên, gói tin đã có địa chỉ đích khác và cổng khác.'),
    L('You need the hook forward and something that still knows the port the client asked for. The conntrack entry lists both ports.', 'Bạn cần hook forward và một thứ vẫn còn nhớ cổng mà client đã yêu cầu. Mục conntrack ghi cả hai cổng.'),
  ],
  solution: L(
    'Publishing a port adds a DNAT rule in prerouting. The destination becomes 172.17.0.3:8080, the kernel routes the packet to docker0, and so it passes the hook forward instead of input. The input chain can say what it likes. A filter for published ports belongs into the forward hook, in a table of its own (or, with Docker\'s iptables backend, into the chain DOCKER-USER), and it has to match the original port through conntrack. If only the host itself needs the port, publish it with `-p 127.0.0.1:8081:8080`. The daemon can also bind to one address by default. Test firewalls from outside, always.',
    'Publish một cổng nghĩa là thêm một quy tắc DNAT ở prerouting. Đích trở thành 172.17.0.3:8080, kernel định tuyến gói tin sang docker0, và vì vậy nó đi qua hook forward chứ không phải input. Chain input muốn viết gì cũng được. Bộ lọc cho các cổng được publish phải nằm ở hook forward, trong một table riêng (hoặc trong chain DOCKER-USER nếu Docker dùng backend iptables), và phải khớp theo cổng gốc thông qua conntrack. Nếu chỉ chính máy đó cần cổng này, hãy publish bằng `-p 127.0.0.1:8081:8080`. Cũng có thể cấu hình để daemon mặc định chỉ gắn vào một địa chỉ. Và luôn thử firewall từ bên ngoài.',
  ),
};
