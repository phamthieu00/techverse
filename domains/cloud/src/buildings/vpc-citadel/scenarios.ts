import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type Label, type Packet, type PacketLayer, type StatePanel, type Trace, type TraceBuilder, type TraceLink, type TraceNode } from '@techverse/lab-engine';

/**
 * One request through a three-tier VPC (10.0.0.0/16): internet gateway,
 * Application Load Balancer in a public subnet, EC2 instance in a private
 * subnet, RDS PostgreSQL in a private data subnet. Two runs of the same
 * topology: every security group lets the traffic through, or the database
 * security group silently drops the app tier's SYN.
 */

const HOST = 'shop.example.com';
const CLIENT_IP = '203.0.113.25';
const ALB_PUBLIC_IP = '198.51.100.40';
const ALB_PRIVATE_IP = '10.0.1.84';
const APP_IP = '10.0.11.37';
const DB_IP = '10.0.21.52';
const IGW_ID = 'igw-0d3b6a9c2e5f81470';
const NAT_ID = 'nat-0b5e8d1c4a7f93620';
const ALB_SG = 'sg-0a1f3c5e7b9d2f401';
const APP_SG = 'sg-04b2d6f8a1c3e5072';
/** The security group of the app tier that was replaced; the broken rule still points at it. */
const OLD_APP_SG = 'sg-0f6e5d4c3b2a19087';
const TRACE_ID = 'Root=1-6a8f3c20-5d1e7b9a2c4f6081a3b5d7e9';
const IDLE_TIMEOUT_SECONDS = 60;

// Simulated one-way latencies, in milliseconds.
const NET_INTERNET = 18;
const NET_VPC = 1;

const NODES: TraceNode[] = [
  { id: 'user', kind: 'client', label: L('User', 'Người dùng'), caption: CLIENT_IP, position: { x: 0, y: 0 } },
  { id: 'igw', kind: 'router', label: same('Internet gateway'), caption: 'VPC 10.0.0.0/16', position: { x: 220, y: 0 } },
  { id: 'alb', kind: 'loadbalancer', label: same('Application Load Balancer'), caption: `${ALB_PRIVATE_IP} · public subnet 10.0.1.0/24`, position: { x: 440, y: 0 } },
  { id: 'app', kind: 'server', label: L('EC2 app instance', 'EC2 instance chạy ứng dụng'), caption: `${APP_IP} · private subnet 10.0.11.0/24`, position: { x: 660, y: 140 } },
  { id: 'db', kind: 'database', label: same('RDS PostgreSQL'), caption: `${DB_IP} · data subnet 10.0.21.0/24`, position: { x: 880, y: 280 } },
];

const LINKS: TraceLink[] = [
  { id: 'user-igw', a: 'user', b: 'igw', label: 'internet' },
  { id: 'igw-alb', a: 'igw', b: 'alb', label: 'TCP 443' },
  { id: 'alb-app', a: 'alb', b: 'app', label: 'TCP 8080' },
  { id: 'app-db', a: 'app', b: 'db', label: 'TCP 5432' },
];

const LANES = ['user', 'igw', 'alb', 'app', 'db'];

// --- State panels -------------------------------------------------------------

type PanelRow = [label: Label, value: Label, changed?: boolean];

const ANYTHING_ELSE = L('anything else', 'mọi thứ khác');
const MATCH_ALLOW = L('match → ALLOW', 'khớp → ALLOW');
const SELECTED = L('healthy → selected', 'healthy → được chọn');
const tcpFrom = (port: number, source: string) => L(`TCP ${port} from ${source}`, `TCP ${port} từ ${source}`);

function panel(id: string, nodeId: string, title: LocalizedText, rows: PanelRow[]): StatePanel {
  return { id, nodeId, title, rows: rows.map(([label, value, changed]) => ({ label, value, changed: changed ?? false })) };
}

const sgPanel = (nodeId: string, name: string, rows: PanelRow[]) =>
  panel(`sg-${name}`, nodeId, L(`Security group ${name}: inbound rules`, `Security group ${name}: luật inbound`), rows);

const publicRoutes = (matched: 'local' | 'default'): StatePanel =>
  panel('routes-public', 'alb', L('Route table of the public subnet', 'Bảng định tuyến của public subnet'), [
    ['10.0.0.0/16', 'local', matched === 'local'],
    ['0.0.0.0/0', IGW_ID, matched === 'default'],
  ]);

const PRIVATE_ROUTES: StatePanel = panel('routes-private', 'app', L('Route table of the private app subnet', 'Bảng định tuyến của private subnet tầng ứng dụng'), [
  ['10.0.0.0/16', 'local', true],
  ['0.0.0.0/0', NAT_ID],
]);

const ALB_SG_PANEL = sgPanel('alb', 'alb-sg', [
  [tcpFrom(443, '0.0.0.0/0'), MATCH_ALLOW, true],
  [ANYTHING_ELSE, 'implicit deny'],
]);

const APP_SG_PANEL = sgPanel('app', 'app-sg', [
  [tcpFrom(8080, `${ALB_SG} (alb-sg)`), MATCH_ALLOW, true],
  [ANYTHING_ELSE, 'implicit deny'],
]);

// --- Packets ------------------------------------------------------------------

const ipv4 = (source: string, destination: string, note?: LocalizedText): PacketLayer => ({
  name: 'IPv4',
  summary: `${source} → ${destination}`,
  fields: [
    { name: 'Source', value: source },
    { name: 'Destination', value: destination, ...(note ? { note } : {}) },
  ],
});

const tcp = (sourcePort: number, destinationPort: number, flags?: string): PacketLayer => ({
  name: 'TCP',
  summary: `${sourcePort} → ${destinationPort}${flags ? ` [${flags}]` : ''}`,
  fields: [
    { name: 'Source port', value: String(sourcePort) },
    { name: 'Destination port', value: String(destinationPort) },
    ...(flags ? [{ name: 'Flags', value: flags }] : []),
  ],
});

function httpsRequest(id: string, destination: string, note?: LocalizedText): Packet {
  return {
    id,
    summary: `TLS 1.3 Application Data → ${destination}:443 (GET /api/orders/1042)`,
    tone: 'tls',
    layers: [
      {
        name: 'TLS',
        summary: 'TLS 1.3, Application Data',
        fields: [
          { name: 'Version', value: 'TLS 1.3' },
          { name: 'SNI', value: HOST },
          { name: 'Record', value: 'Application Data', note: L('The HTTP request is inside, encrypted. Nothing on the path can read it until the load balancer decrypts it.', 'Yêu cầu HTTP nằm bên trong và đã được mã hoá. Không thứ gì trên đường đọc được cho tới khi load balancer giải mã.') },
        ],
      },
      tcp(51514, 443),
      ipv4(CLIENT_IP, destination, note),
    ],
  };
}

function forwardedRequest(id: string): Packet {
  return {
    id,
    summary: 'GET /api/orders/1042 HTTP/1.1',
    tone: 'http',
    layers: [
      {
        name: 'HTTP',
        summary: 'GET /api/orders/1042',
        fields: [
          { name: 'Request', value: 'GET /api/orders/1042 HTTP/1.1' },
          { name: 'Host', value: HOST },
          { name: 'X-Forwarded-For', value: CLIENT_IP, note: L('The only place the real client address survives once the load balancer has opened its own connection.', 'Nơi duy nhất còn giữ địa chỉ thật của client sau khi load balancer mở kết nối riêng của nó.') },
          { name: 'X-Forwarded-Proto', value: 'https' },
          { name: 'X-Amzn-Trace-Id', value: TRACE_ID },
        ],
      },
      tcp(23846, 8080),
      ipv4(ALB_PRIVATE_IP, APP_IP, L('A private address in another subnet of the same VPC.', 'Một địa chỉ private ở subnet khác trong cùng VPC.')),
    ],
  };
}

function synPacket(id: string): Packet {
  return {
    id,
    summary: `${APP_IP}:48212 → ${DB_IP}:5432 [SYN]`,
    tone: 'tcp',
    layers: [
      {
        name: 'TCP',
        summary: '48212 → 5432 [SYN] seq=2817453901',
        fields: [
          { name: 'Source port', value: '48212' },
          { name: 'Destination port', value: '5432', note: L('PostgreSQL. This port is what the database security group has to allow.', 'PostgreSQL. Đây là cổng mà security group của cơ sở dữ liệu phải cho phép.') },
          { name: 'Flags', value: 'SYN' },
          { name: 'Sequence number', value: '2817453901' },
        ],
      },
      ipv4(APP_IP, DB_IP),
    ],
  };
}

function httpsResponse(id: string, status: string, source: string, note?: LocalizedText): Packet {
  return {
    id,
    summary: `TLS 1.3 Application Data ← ${source}:443 (${status})`,
    tone: 'tls',
    layers: [
      {
        name: 'TLS',
        summary: 'TLS 1.3, Application Data',
        fields: [
          { name: 'Version', value: 'TLS 1.3' },
          { name: 'Record', value: 'Application Data' },
          { name: 'Inside', value: `HTTP/1.1 ${status}` },
        ],
      },
      tcp(443, 51514),
      {
        name: 'IPv4',
        summary: `${source} → ${CLIENT_IP}`,
        fields: [
          { name: 'Source', value: source, ...(note ? { note } : {}) },
          { name: 'Destination', value: CLIENT_IP },
        ],
      },
    ],
  };
}

// --- Shared opening: internet gateway to the load balancer ---------------------

function enterVpc(t: TraceBuilder, prefix: string): void {
  t.phase(L('Into the VPC', 'Đi vào VPC'));
  t.hop('user', 'igw', {
    duration: NET_INTERNET,
    title: L('HTTPS request', 'Yêu cầu HTTPS'),
    detail: L(
      `DNS resolved ${HOST} to the load balancer's public address, so the browser sends its encrypted request to ${ALB_PUBLIC_IP} on port 443. The internet gateway is the only door between this VPC and the internet.`,
      `DNS đã phân giải ${HOST} thành địa chỉ public của load balancer, nên trình duyệt gửi yêu cầu đã mã hoá tới ${ALB_PUBLIC_IP}, cổng 443. Internet gateway là cánh cửa duy nhất giữa VPC này và Internet.`,
    ),
    packet: httpsRequest(`${prefix}-request-public`, ALB_PUBLIC_IP),
  });
  t.local('igw', {
    title: L('One-to-one address translation', 'Chuyển đổi địa chỉ một-một'),
    detail: L(
      `The gateway maps the public address to the private address of the load balancer's network interface, ${ALB_PRIVATE_IP}. Resources in a VPC only ever see their private addresses; the public one is a mapping kept at the gateway.`,
      `Gateway ánh xạ địa chỉ public sang địa chỉ private của network interface thuộc load balancer, ${ALB_PRIVATE_IP}. Tài nguyên trong VPC chỉ nhìn thấy địa chỉ private của mình; địa chỉ public chỉ là một ánh xạ được giữ tại gateway.`,
    ),
    state: [
      panel('igw-nat', 'igw', L(`Address mapping at ${IGW_ID}`, `Ánh xạ địa chỉ tại ${IGW_ID}`), [
        [L('public', 'công khai'), ALB_PUBLIC_IP],
        [L('private', 'riêng'), ALB_PRIVATE_IP, true],
      ]),
    ],
  });
  t.hop('igw', 'alb', {
    duration: NET_VPC,
    title: L('Delivered to the public subnet', 'Chuyển vào public subnet'),
    detail: L(
      'The packet now carries a private destination and is delivered to the load balancer node in the public subnet. That subnet is public for one reason only: its route table sends 0.0.0.0/0 to the internet gateway.',
      'Gói tin giờ mang địa chỉ đích private và được chuyển tới node của load balancer trong public subnet. Subnet ấy là public chỉ vì một lý do: bảng định tuyến của nó gửi 0.0.0.0/0 tới internet gateway.',
    ),
    packet: httpsRequest(`${prefix}-request-private`, ALB_PRIVATE_IP, L('Rewritten by the internet gateway; the source address is untouched.', 'Đã được internet gateway viết lại; địa chỉ nguồn giữ nguyên.')),
  });
}

function forwardToInstance(t: TraceBuilder, prefix: string): void {
  t.hop('alb', 'app', {
    duration: NET_VPC,
    title: L('Forwarded to the instance', 'Chuyển tiếp tới instance'),
    detail: L(
      "The load balancer opens its own connection to the instance and forwards the request as plain HTTP. The source address is now the load balancer's, so the client's address travels in the X-Forwarded-For header.",
      'Load balancer mở một kết nối riêng tới instance và chuyển tiếp yêu cầu dưới dạng HTTP thường. Địa chỉ nguồn giờ là của load balancer, nên địa chỉ của client được mang theo trong header X-Forwarded-For.',
    ),
    packet: forwardedRequest(`${prefix}-forwarded`),
  });
}

// --- Scenario 1: every tier lets the request through ---------------------------

export function requestAllowed(): Trace {
  const t = traceBuilder({
    id: 'cloud-vpc-request-path-allowed',
    title: L('VPC request path: 200 OK', 'Đường đi của yêu cầu trong VPC: 200 OK'),
    nodes: NODES,
    links: LINKS,
    lanes: LANES,
  });

  enterVpc(t, 'ok');
  t.local('alb', {
    title: same('Security group: alb-sg'),
    detail: L(
      'Before the load balancer sees the packet, its security group is evaluated: an inbound rule allows TCP 443 from anywhere, so the packet passes. Security groups are stateful, so the reply on this connection will be allowed automatically.',
      'Trước khi load balancer thấy gói tin, security group của nó được đánh giá: một luật inbound cho phép TCP 443 từ mọi nơi, nên gói tin đi qua. Security group là stateful, nên gói trả lời trên kết nối này sẽ tự động được phép.',
    ),
    state: [ALB_SG_PANEL],
  });
  t.local('alb', {
    duration: 2,
    title: L('TLS termination and target choice', 'Kết thúc TLS và chọn target'),
    detail: L(
      `The load balancer decrypts the request with the certificate for ${HOST}, matches the listener rule for /api/* and picks a healthy target. Its subnet's route table says 10.0.0.0/16 is local, so the instance at ${APP_IP} is reachable directly inside the VPC.`,
      `Load balancer giải mã yêu cầu bằng chứng chỉ của ${HOST}, khớp rule /api/* của listener rồi chọn một target khoẻ mạnh. Bảng định tuyến của subnet cho biết 10.0.0.0/16 là local, nên instance tại ${APP_IP} tới được trực tiếp bên trong VPC.`,
    ),
    state: [
      panel('target-group', 'alb', same('Target group tg-orders-api'), [
        [`${APP_IP}:8080`, SELECTED, true],
        ['10.0.12.44:8080', 'healthy'],
      ]),
      publicRoutes('local'),
    ],
  });

  t.phase(L('App tier', 'Tầng ứng dụng'));
  forwardToInstance(t, 'ok');
  t.local('app', {
    title: same('Security group: app-sg'),
    detail: L(
      "The instance's security group allows TCP 8080 only from the load balancer's security group, not from an address range. Referencing a group means every load balancer node is accepted, while nothing else in the VPC can reach this port.",
      'Security group của instance chỉ cho phép TCP 8080 từ security group của load balancer, chứ không phải từ một dải địa chỉ. Tham chiếu tới một group nghĩa là mọi node của load balancer đều được chấp nhận, còn những thứ khác trong VPC không thể chạm tới cổng này.',
    ),
    state: [APP_SG_PANEL],
  });
  t.local('app', {
    title: L('Route lookup for the database', 'Tra tuyến tới cơ sở dữ liệu'),
    detail: L(
      `The handler needs order 1042, so the app connects to the database at ${DB_IP}. The private subnet's route table matches 10.0.0.0/16 → local, the most specific route, so the traffic stays inside the VPC and never goes near the NAT gateway.`,
      `Handler cần đơn hàng 1042, nên ứng dụng kết nối tới cơ sở dữ liệu tại ${DB_IP}. Bảng định tuyến của private subnet khớp 10.0.0.0/16 → local, tuyến cụ thể nhất, nên lưu lượng ở lại trong VPC và không hề đi qua NAT gateway.`,
    ),
    state: [PRIVATE_ROUTES],
  });

  t.phase(L('Data tier', 'Tầng dữ liệu'));
  t.hop('app', 'db', {
    duration: NET_VPC,
    title: L('SYN to port 5432', 'SYN tới cổng 5432'),
    detail: L(
      "The app opens a TCP connection to PostgreSQL. app-sg allows all outbound traffic, so the SYN leaves the instance and arrives at the database's network interface.",
      'Ứng dụng mở một kết nối TCP tới PostgreSQL. app-sg cho phép mọi lưu lượng outbound, nên gói SYN rời instance và tới network interface của cơ sở dữ liệu.',
    ),
    packet: synPacket('ok-syn'),
  });
  t.local('db', {
    title: same('Security group: db-sg'),
    detail: L(
      'db-sg has a single inbound rule: TCP 5432 from app-sg. The SYN comes from an interface that carries app-sg, so it is allowed and the handshake completes.',
      'db-sg chỉ có một luật inbound: TCP 5432 từ app-sg. Gói SYN đến từ một interface đang gắn app-sg, nên nó được phép và quá trình bắt tay hoàn tất.',
    ),
    state: [
      sgPanel('db', 'db-sg', [
        [tcpFrom(5432, `${APP_SG} (app-sg)`), MATCH_ALLOW, true],
        [ANYTHING_ELSE, 'implicit deny'],
      ]),
    ],
  });
  t.hop('db', 'app', {
    wait: 3,
    duration: NET_VPC,
    title: L('Query result', 'Kết quả truy vấn'),
    detail: L(
      'Over the established connection the app runs its SELECT and PostgreSQL returns one row. The data subnet has no route to the internet at all: the database can only be reached from inside the VPC.',
      'Trên kết nối đã thiết lập, ứng dụng chạy câu SELECT và PostgreSQL trả về một dòng. Subnet dữ liệu hoàn toàn không có tuyến ra Internet: chỉ từ bên trong VPC mới tới được cơ sở dữ liệu.',
    ),
    packet: {
      id: 'ok-rows',
      summary: 'SELECT 1 (id=1042, status=paid)',
      tone: 'data',
      layers: [
        {
          name: 'PostgreSQL',
          summary: 'RowDescription, DataRow, CommandComplete',
          fields: [
            { name: 'Statement', value: 'SELECT id, status, total FROM orders WHERE id = $1' },
            { name: 'DataRow', value: '1042 | paid | 1890000' },
            { name: 'CommandComplete', value: 'SELECT 1' },
          ],
        },
        tcp(5432, 48212),
        ipv4(DB_IP, APP_IP),
      ],
    },
  });

  t.phase(L('Response', 'Phản hồi'));
  t.hop('app', 'alb', {
    wait: 2,
    duration: NET_VPC,
    title: L('200 OK to the load balancer', '200 OK về load balancer'),
    detail: L(
      'The app renders the order as JSON and answers on the connection the load balancer opened. No outbound rule is consulted for this reply: the security group remembers the connection it let in.',
      'Ứng dụng dựng đơn hàng thành JSON và trả lời trên chính kết nối mà load balancer đã mở. Không luật outbound nào được xét cho gói trả lời này: security group ghi nhớ kết nối mà nó đã cho vào.',
    ),
    packet: {
      id: 'ok-app-response',
      summary: 'HTTP/1.1 200 OK (application/json)',
      tone: 'http',
      layers: [
        {
          name: 'HTTP',
          summary: '200 OK',
          fields: [
            { name: 'Status', value: '200 OK' },
            { name: 'Content-Type', value: 'application/json' },
            { name: 'Body', value: '{"id":1042,"status":"paid","total":1890000}' },
          ],
        },
        tcp(8080, 23846),
        ipv4(APP_IP, ALB_PRIVATE_IP),
      ],
    },
  });
  t.hop('alb', 'igw', {
    duration: NET_VPC,
    title: L('Back through the gateway', 'Quay ra qua gateway'),
    detail: L(
      `The load balancer encrypts the response for the client's TLS session. To leave the VPC, the public subnet's route table sends 0.0.0.0/0 to the internet gateway, which swaps the private source address back to ${ALB_PUBLIC_IP}.`,
      `Load balancer mã hoá phản hồi cho phiên TLS của client. Để rời VPC, bảng định tuyến của public subnet gửi 0.0.0.0/0 tới internet gateway, nơi địa chỉ nguồn private được đổi lại thành ${ALB_PUBLIC_IP}.`,
    ),
    packet: httpsResponse('ok-response-private', '200 OK', ALB_PRIVATE_IP),
    state: [publicRoutes('default')],
  });
  const totalMs = t.now + NET_INTERNET;
  t.hop('igw', 'user', {
    duration: NET_INTERNET,
    status: 'success',
    title: L('Response delivered', 'Phản hồi tới nơi'),
    detail: L(
      `The browser receives 200 OK, ${totalMs} ms after it sent the request. Three security groups and two route tables were consulted on the way, and each tier could be reached only from the tier in front of it.`,
      `Trình duyệt nhận 200 OK, ${totalMs} ms sau khi gửi yêu cầu. Ba security group và hai bảng định tuyến đã được xét trên đường đi, và mỗi tầng chỉ tới được từ tầng đứng ngay trước nó.`,
    ),
    packet: httpsResponse('ok-response-public', '200 OK', ALB_PUBLIC_IP, L('Translated back by the internet gateway, so the reply comes from the address the browser called.', 'Đã được internet gateway đổi ngược lại, nên gói trả lời đến từ đúng địa chỉ mà trình duyệt đã gọi.')),
  });

  return t.build(
    {
      ok: true,
      code: 'http-200',
      summary: L(
        `The request crossed all three tiers and came back as 200 OK in ${totalMs} ms. Each hop was permitted by exactly one inbound rule, and every reply rode on a connection a security group already knew.`,
        `Yêu cầu băng qua cả ba tầng và quay về với 200 OK sau ${totalMs} ms. Mỗi chặng được cho phép bởi đúng một luật inbound, và mọi gói trả lời đều đi trên kết nối mà security group đã biết.`,
      ),
    },
    { httpStatus: 200, databaseReached: true, totalMs },
  );
}

// --- Scenario 2: the database security group drops the SYN ---------------------

export function databaseBlocked(): Trace {
  const t = traceBuilder({
    id: 'cloud-vpc-request-path-db-blocked',
    title: L('VPC request path: 504 behind a security group', 'Đường đi của yêu cầu trong VPC: 504 vì security group'),
    nodes: NODES,
    links: LINKS,
    lanes: LANES,
  });

  enterVpc(t, 'blocked');
  t.local('alb', {
    duration: 2,
    title: L('alb-sg allows, TLS ends here', 'alb-sg cho qua, TLS kết thúc tại đây'),
    detail: L(
      `alb-sg allows TCP 443 from anywhere, so the request reaches the load balancer, which decrypts it and picks the target ${APP_IP}. The target counts as healthy because its health check, GET /healthz, does not touch the database.`,
      `alb-sg cho phép TCP 443 từ mọi nơi, nên yêu cầu tới được load balancer; nó giải mã rồi chọn target ${APP_IP}. Target này vẫn được coi là khoẻ mạnh vì health check GET /healthz của nó không đụng tới cơ sở dữ liệu.`,
    ),
    state: [
      ALB_SG_PANEL,
      panel('target-group', 'alb', same('Target group tg-orders-api'), [
        [`${APP_IP}:8080`, SELECTED, true],
        ['health check', 'GET /healthz → 200'],
      ]),
    ],
  });

  t.phase(L('App tier', 'Tầng ứng dụng'));
  const forwardedAt = t.now;
  forwardToInstance(t, 'blocked');
  t.local('app', {
    title: L('app-sg allows, the route is local', 'app-sg cho qua, tuyến là local'),
    detail: L(
      `app-sg accepts TCP 8080 from the load balancer's group, and the private route table sends ${DB_IP} to the local route. The handler starts and asks for a database connection; nothing is wrong with the path so far.`,
      `app-sg chấp nhận TCP 8080 từ group của load balancer, và bảng định tuyến private đưa ${DB_IP} vào tuyến local. Handler bắt đầu chạy và xin một kết nối tới cơ sở dữ liệu; cho tới đây đường đi chưa có gì sai.`,
    ),
    state: [APP_SG_PANEL, PRIVATE_ROUTES],
  });

  t.phase(L('Data tier', 'Tầng dữ liệu'));
  t.hop('app', 'db', {
    duration: NET_VPC,
    status: 'dropped',
    title: L('SYN to port 5432', 'SYN tới cổng 5432'),
    detail: L(
      "The app sends a SYN to PostgreSQL. It leaves the instance, because app-sg allows all outbound traffic, but it is discarded at the database's network interface and never reaches PostgreSQL.",
      'Ứng dụng gửi gói SYN tới PostgreSQL. Gói rời được instance vì app-sg cho phép mọi lưu lượng outbound, nhưng bị loại bỏ ngay tại network interface của cơ sở dữ liệu và không bao giờ tới PostgreSQL.',
    ),
    packet: synPacket('blocked-syn'),
  });
  t.local('db', {
    status: 'dropped',
    title: L('db-sg: no matching rule', 'db-sg: không luật nào khớp'),
    detail: L(
      'db-sg still allows TCP 5432 only from the security group of the previous app tier. The new instances carry app-sg, no rule matches, and whatever is not allowed is denied, silently: no RST and no ICMP error goes back.',
      'db-sg vẫn chỉ cho phép TCP 5432 từ security group của tầng ứng dụng cũ. Các instance mới gắn app-sg, không luật nào khớp, và thứ gì không được cho phép thì bị từ chối trong im lặng: không có RST hay lỗi ICMP nào quay về.',
    ),
    state: [
      sgPanel('db', 'db-sg', [
        [tcpFrom(5432, `${OLD_APP_SG} (app-sg-old)`), L('no match', 'không khớp')],
        [L('source of this SYN', 'nguồn của gói SYN này'), `${APP_SG} (app-sg)`, true],
        [ANYTHING_ELSE, 'implicit deny → DROP', true],
      ]),
    ],
  });
  t.local('app', {
    duration: 31_000,
    title: L('SYN retransmissions', 'Gửi lại SYN'),
    detail: L(
      'With no answer at all, the kernel on the instance retransmits the SYN after 1, 3, 7, 15 and 31 seconds. A refused connection would fail at once; a dropped one just hangs, and with no connect timeout set in the driver, the request handler hangs with it.',
      'Không nhận được câu trả lời nào, kernel trên instance gửi lại SYN sau 1, 3, 7, 15 và 31 giây. Kết nối bị từ chối thì thất bại ngay; kết nối bị drop thì cứ treo đó, và vì driver không đặt connect timeout, handler của yêu cầu cũng treo theo.',
    ),
    state: [
      panel('app-socket', 'app', same(`Socket ${APP_IP}:48212 → ${DB_IP}:5432`), [
        [L('state', 'trạng thái'), 'SYN-SENT'],
        [L('SYN retransmissions', 'số lần gửi lại SYN'), '5', true],
        [L('replies received', 'số gói trả lời nhận được'), '0'],
        ['connect()', L('still blocked', 'vẫn đang chờ'), true],
      ]),
    ],
  });
  t.local('alb', {
    wait: forwardedAt + IDLE_TIMEOUT_SECONDS * 1000 - t.now,
    status: 'error',
    title: L('Idle timeout', 'Hết idle timeout'),
    detail: L(
      `The load balancer has waited ${IDLE_TIMEOUT_SECONDS} seconds for the target to answer, which is its default idle timeout. It gives up on the target connection and produces an error response itself.`,
      `Load balancer đã chờ target trả lời ${IDLE_TIMEOUT_SECONDS} giây, đúng bằng idle timeout mặc định của nó. Nó bỏ kết nối tới target và tự tạo ra một phản hồi lỗi.`,
    ),
    state: [
      panel('alb-access-log', 'alb', L('Access log entry', 'Dòng access log'), [
        ['request_processing_time', '0.001'],
        ['target_processing_time', '-1', true],
        ['elb_status_code', '504', true],
        ['target_status_code', '-', true],
      ]),
    ],
  });

  t.phase(L('Response', 'Phản hồi'));
  t.hop('alb', 'igw', {
    duration: NET_VPC,
    status: 'error',
    title: same('504 Gateway Timeout'),
    detail: L(
      'The 504 was produced by the load balancer, not by the application: the access log shows elb_status_code 504 with an empty target_status_code. That pair is the signature of a target that accepted the request and never replied.',
      '504 này do load balancer tạo ra chứ không phải ứng dụng: access log ghi elb_status_code 504 còn target_status_code để trống. Cặp giá trị ấy là dấu hiệu của một target đã nhận yêu cầu nhưng không bao giờ trả lời.',
    ),
    packet: httpsResponse('blocked-response-private', '504 Gateway Time-out', ALB_PRIVATE_IP, L('Generated by the load balancer itself (Server: awselb/2.0).', 'Do chính load balancer tạo ra (Server: awselb/2.0).')),
  });
  const totalSeconds = Math.round((t.now + NET_INTERNET) / 1000);
  t.hop('igw', 'user', {
    duration: NET_INTERNET,
    status: 'error',
    title: L('The user sees an error', 'Người dùng thấy lỗi'),
    detail: L(
      `After ${totalSeconds} seconds the browser gets 504. Nothing in the response mentions a security group: you find the cause by knowing that a timeout, unlike a refusal, means packets are being dropped, and then checking each rule on the path.`,
      `Sau ${totalSeconds} giây, trình duyệt nhận 504. Không gì trong phản hồi nhắc tới security group: bạn tìm ra nguyên nhân nhờ biết rằng timeout, khác với bị từ chối, nghĩa là gói tin đang bị drop, rồi kiểm tra từng luật trên đường đi.`,
    ),
    packet: httpsResponse('blocked-response-public', '504 Gateway Time-out', ALB_PUBLIC_IP),
  });

  return t.build(
    {
      ok: false,
      code: 'gateway-timeout',
      summary: L(
        `db-sg does not allow TCP 5432 from app-sg, so the app's SYN was dropped without a sound, the handler hung, and the load balancer answered 504 after ${IDLE_TIMEOUT_SECONDS} seconds. One inbound rule on the database security group fixes it.`,
        `db-sg không cho phép TCP 5432 từ app-sg, nên gói SYN của ứng dụng bị drop không một tiếng động, handler bị treo, và load balancer trả 504 sau ${IDLE_TIMEOUT_SECONDS} giây. Chỉ cần một luật inbound trên security group của cơ sở dữ liệu là sửa được.`,
      ),
    },
    { httpStatus: 504, databaseReached: false, droppedBy: 'db-sg', blockedPort: 5432 },
  );
}
