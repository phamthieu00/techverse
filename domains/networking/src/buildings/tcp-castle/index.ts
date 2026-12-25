import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import type { ChallengeDefinition, LabConfig, LabDefinition, Trace } from '@techverse/lab-engine';
import {
  acknowledge,
  ADDR,
  close,
  connect,
  createSim,
  iptables,
  ipRoute,
  ncOutput,
  parseIp,
  ping,
  pingOutput,
  say,
  send,
  ssListening,
  type Chain,
  type ConnectResult,
  type Device,
  type Listener,
  homeNetwork,
  type Network,
} from '../../sim';
import { longPathLab } from './long-path-lab';
import { cubicVersusBbrScenario, fastRetransmitScenario, windowLimitedScenario } from './long-path-scenes';
import { overseasCopy } from './overseas-copy';

const ip = (text: string) => parseIp(text) ?? 0;
const HOME_LANES = ['laptop', 'edge', 'internet', 'web'];

const webNetwork = (id: string, title: { en: string; vi: string }, web: Partial<Device> = {}): Network =>
  homeNetwork({ id, title, servers: ['web'], overrides: { web }, lanes: HOME_LANES });

// --- Visualizations ---------------------------------------------------------------

function handshake(open: boolean): Trace {
  const sim = createSim(
    webNetwork(open ? 'tcp-handshake-open' : 'tcp-handshake-closed', open ? L('Three-way handshake to port 443', 'Bắt tay ba bước tới cổng 443') : L('A SYN to a closed port', 'Gói SYN tới một cổng đang đóng'), open ? {} : { listen: { tcp: [{ port: 22, service: 'sshd' }] } }),
  );
  sim.phase(L('Handshake', 'Bắt tay'));
  const result = connect(sim, { client: 'laptop', serverIp: ip(ADDR.web), port: 443 });
  if (result.status !== 'established') {
    return sim.build({ ok: false, code: result.status, summary: L('Connection refused: the host answered, but no program listens on port 443.', 'Connection refused: máy chủ có trả lời, nhưng không chương trình nào lắng nghe cổng 443.') }, { status: result.status, elapsedMs: result.elapsed });
  }
  sim.phase(L('Data', 'Dữ liệu'));
  send(result.conn, 'client', {
    bytes: 100,
    detail: L('The connection is open, so the client sends its first 100 bytes of application data.', 'Kết nối đã mở, nên client gửi 100 byte dữ liệu ứng dụng đầu tiên.'),
  });
  acknowledge(result.conn, 'server');
  return sim.build(
    { ok: true, code: 'established', summary: L('Connected: both sides agreed on sequence numbers, and the first 100 bytes were acknowledged (ack=1101).', 'Đã kết nối: hai bên thống nhất số thứ tự, và 100 byte đầu đã được xác nhận (ack=1101).') },
    { status: 'established', handshakeMs: result.elapsed },
  );
}

function teardown(initiator: 'client' | 'server'): Trace {
  const sim = createSim(webNetwork(`tcp-teardown-${initiator}`, initiator === 'client' ? L('The client closes first', 'Client đóng trước') : L('The server closes first', 'Server đóng trước')));
  sim.phase(L('Handshake', 'Bắt tay'));
  const result = connect(sim, { client: 'laptop', serverIp: ip(ADDR.web), port: 443 });
  if (result.status !== 'established') throw new Error('teardown scenario needs an open port');
  sim.phase(L('Data', 'Dữ liệu'));
  send(result.conn, 'client', { bytes: 100, detail: L('A short request.', 'Một yêu cầu ngắn.') });
  if (initiator === 'server') {
    send(result.conn, 'server', { bytes: 300, detail: L('The server answers with 300 bytes. Its ACK flag also acknowledges the request, so no separate ACK is needed.', 'Server trả lời bằng 300 byte. Cờ ACK của nó đồng thời xác nhận yêu cầu, nên không cần gói ACK riêng.') });
    acknowledge(result.conn, 'client');
  } else {
    acknowledge(result.conn, 'server');
  }
  sim.phase(L('Teardown', 'Đóng kết nối'));
  close(result.conn, initiator);
  return sim.build({
    ok: true,
    code: 'closed',
    summary:
      initiator === 'client'
        ? L('Closed cleanly: four segments, one FIN and one ACK in each direction, then TIME_WAIT on the client.', 'Đóng gọn gàng: bốn segment, mỗi chiều một FIN và một ACK, rồi client chờ ở TIME_WAIT.')
        : L('Closed cleanly. This time the server closed first, so the TIME_WAIT is on the server: a busy server collects many of them.', 'Đóng gọn gàng. Lần này server đóng trước, nên TIME_WAIT nằm ở phía server: một server bận rộn sẽ tích luỹ rất nhiều trạng thái này.'),
  });
}

// --- Lab: refused, timed out, or connected --------------------------------------------

const SERVICE_LISTENERS: Record<string, Listener[]> = {
  '443': [{ port: 443, service: 'nginx' }],
  '8443': [{ port: 8443, service: 'nginx' }],
  stopped: [],
};

function labNetwork(config: LabConfig): Network {
  const rules: Chain['rules'] = [
    { action: 'allow', protocol: 'any', source: 'any', port: 'any', state: 'established' },
    { action: config.rule443 === 'allow' ? 'allow' : 'drop', protocol: 'tcp', source: 'any', port: '443' },
    { action: 'allow', protocol: 'icmp', source: 'any', port: 'any' },
  ];
  if (config.rest === 'reject') rules.push({ action: 'reject', protocol: 'any', source: 'any', port: 'any' });
  return webNetwork('tcp-lab', L('HTTPS and the database port', 'HTTPS và cổng cơ sở dữ liệu'), {
    listen: { tcp: [...(SERVICE_LISTENERS[String(config.service)] ?? []), { port: 22, service: 'sshd' }] },
    firewall: { input: { policy: 'drop', rules } },
  });
}

const tcpLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L('HTTPS on port 443 connects, and port 5432 fails at once with “refused” instead of hanging.', 'HTTPS trên cổng 443 kết nối được, còn cổng 5432 thất bại ngay với “refused” thay vì treo.'),
  brief: L(
    'The web server runs nginx behind its own firewall. Each run tries two connections from the laptop: one to port 443, one to port 5432, where nothing should answer. Watch what comes back: a **SYN-ACK** means connected, a **RST** or an ICMP error means refused, and silence means the client retransmits until it times out.',
    'Máy chủ web chạy nginx sau tường lửa của chính nó. Mỗi lần chạy, laptop thử hai kết nối: một tới cổng 443, một tới cổng 5432, nơi không nên có ai trả lời. Hãy xem điều gì quay lại: **SYN-ACK** nghĩa là đã kết nối, **RST** hoặc lỗi ICMP nghĩa là bị từ chối, còn im lặng nghĩa là client gửi lại cho tới khi hết thời gian chờ.',
  ),
  params: [
    {
      id: 'service',
      kind: 'select',
      label: L('nginx listens on', 'nginx lắng nghe trên'),
      options: [
        { value: '443', label: L('Port 443', 'Cổng 443') },
        { value: '8443', label: L('Port 8443', 'Cổng 8443') },
        { value: 'stopped', label: L('Nothing: nginx is stopped', 'Không cổng nào: nginx đã dừng') },
      ],
      default: '8443',
    },
    {
      id: 'rule443',
      kind: 'select',
      label: L('Firewall rule for TCP 443', 'Luật tường lửa cho TCP 443'),
      options: [
        { value: 'drop', label: L('DROP', 'DROP') },
        { value: 'allow', label: L('ALLOW', 'ALLOW') },
      ],
      default: 'drop',
    },
    {
      id: 'rest',
      kind: 'select',
      label: L('Everything else', 'Mọi thứ còn lại'),
      help: L('The policy DROP stays silent. A final REJECT rule answers with an ICMP error.', 'Chính sách DROP thì im lặng. Một luật REJECT ở cuối sẽ trả lời bằng lỗi ICMP.'),
      options: [
        { value: 'drop', label: L('Silently dropped (policy DROP)', 'Bị bỏ im lặng (policy DROP)') },
        { value: 'reject', label: L('Rejected (final REJECT rule)', 'Bị từ chối (luật REJECT ở cuối)') },
      ],
      default: 'drop',
    },
  ],
  simulate(config) {
    const sim = createSim(labNetwork(config));
    sim.phase(L('Port 443', 'Cổng 443'));
    const https = connect(sim, { client: 'laptop', serverIp: ip(ADDR.web), port: 443 });
    if (https.status === 'established') close(https.conn, 'client', { timeWait: false });
    sim.phase(L('Port 5432', 'Cổng 5432'));
    const db = connect(sim, { client: 'laptop', serverIp: ip(ADDR.web), port: 5432, clientPort: 51516 });
    const ok = https.status === 'established' && db.status === 'refused';
    return sim.build(
      {
        ok,
        code: ok ? 'as-intended' : 'not-yet',
        summary: say('Port 443: {https}. Port 5432: {db} after {ms} ms.', 'Cổng 443: {https}. Cổng 5432: {db} sau {ms} ms.', { https: STATUS_TEXT[https.status], db: STATUS_TEXT[db.status], ms: db.elapsed }),
      },
      { https: https.status, db: db.status, dbMs: db.elapsed },
    );
  },
  evaluate(trace) {
    const facts = trace.facts ?? {};
    return [
      { id: 'https', label: L('HTTPS on port 443 connects', 'HTTPS trên cổng 443 kết nối được'), passed: facts.https === 'established', detail: say('Result: {status}', 'Kết quả: {status}', { status: STATUS_TEXT[String(facts.https) as ConnectResult['status']] ?? String(facts.https) }) },
      {
        id: 'fast-fail',
        label: L('Port 5432 is refused in under a second', 'Cổng 5432 bị từ chối trong chưa đầy một giây'),
        passed: facts.db === 'refused' && Number(facts.dbMs) < 1000,
        detail: say('Result: {status} after {ms} ms', 'Kết quả: {status} sau {ms} ms', { status: STATUS_TEXT[String(facts.db) as ConnectResult['status']] ?? String(facts.db), ms: Number(facts.dbMs) }),
      },
    ];
  },
};

const STATUS_TEXT: Record<ConnectResult['status'], { en: string; vi: string }> = {
  established: L('connected', 'đã kết nối'),
  refused: L('refused', 'bị từ chối'),
  timeout: L('timed out', 'hết thời gian chờ'),
  unreachable: L('unreachable', 'không tới được'),
};

// --- Challenge: refused or silent? ------------------------------------------------------

const APP = '10.0.2.15';
const DB = '10.0.2.20';

function dbNetwork(fix?: string): Network {
  const postgres: Listener = fix === 'listen-all' ? { port: 5432, service: 'postgres' } : { port: 5432, address: '127.0.0.1', service: 'postgres' };
  const db: Device = {
    id: 'db',
    kind: 'database',
    label: L('Database host', 'Máy chủ cơ sở dữ liệu'),
    caption: DB,
    position: { x: 440, y: 0 },
    ifaces: [{ name: 'eth0', address: `${DB}/24` }],
    routes: [{ destination: 'default', via: '10.0.2.1' }],
    listen: { tcp: [postgres, { port: 22, service: 'sshd' }] },
    ...(fix === 'open-firewall' ? { firewall: { input: { policy: 'allow', rules: [{ action: 'allow', protocol: 'tcp', source: '10.0.2.0/24', port: '5432' }] } } } : {}),
  };
  return {
    id: fix ? `db-${fix}` : 'db-symptom',
    title: L('The app cannot reach PostgreSQL', 'Ứng dụng không kết nối được PostgreSQL'),
    devices: [
      { id: 'app', kind: 'service', label: L('App server', 'Máy chủ ứng dụng'), caption: APP, position: { x: 0, y: 0 }, ifaces: [{ name: 'eth0', address: `${APP}/24` }], routes: [{ destination: 'default', via: '10.0.2.1' }] },
      { id: 'switch', kind: 'switch', label: L('Rack switch', 'Switch tủ rack'), caption: '10.0.2.0/24', position: { x: 220, y: 0 }, ifaces: [{ name: 'p1' }, { name: 'p2' }] },
      db,
    ],
    links: [
      { id: 'app-switch', a: ['app', 'eth0'], b: ['switch', 'p1'] },
      { id: 'switch-db', a: ['switch', 'p2'], b: ['db', 'eth0'] },
    ],
  };
}

function dbAttempt(fix?: string): { result: ConnectResult; trace: Trace } {
  const sim = createSim(dbNetwork(fix));
  const result = connect(sim, {
    client: 'app',
    serverIp: ip(DB),
    port: 5432,
    clientPort: 40312,
    detail: L('The application opens its database pool: connect() to 10.0.2.20:5432.', 'Ứng dụng mở pool kết nối cơ sở dữ liệu: connect() tới 10.0.2.20:5432.'),
  });
  if (result.status === 'established') close(result.conn, 'client', { timeWait: false });
  const ok = result.status === 'established';
  const trace = sim.build(
    {
      ok,
      code: result.status,
      summary: ok
        ? L('The app connects to PostgreSQL.', 'Ứng dụng đã kết nối được tới PostgreSQL.')
        : say('connect() to {db}:5432 fails: {status} after {ms} ms.', 'connect() tới {db}:5432 thất bại: {status} sau {ms} ms.', { db: DB, status: STATUS_TEXT[result.status], ms: result.elapsed }),
    },
    { status: result.status },
  );
  return { result, trace };
}

const FIX_FEEDBACK: Record<string, { en: string; vi: string }> = {
  'open-firewall': L(
    'The new rule changes nothing: there was no firewall in the way. A firewall that blocks you either stays silent (DROP) or sends an ICMP error, and here the database host itself answered with a RST.',
    'Luật mới không thay đổi gì: vốn chẳng có tường lửa nào chặn. Tường lửa chặn bạn thì hoặc im lặng (DROP), hoặc gửi lỗi ICMP; còn ở đây chính máy chủ cơ sở dữ liệu đã trả lời bằng RST.',
  ),
  'add-route': L('The app server already reaches 10.0.2.0/24 through its connected route, and the SYN did arrive: the RST proves it.', 'Máy chủ ứng dụng vốn đã tới được 10.0.2.0/24 qua tuyến nối trực tiếp, và gói SYN đã tới nơi: gói RST chứng minh điều đó.'),
  'restart-app': L('A fresh process makes the same connect() call and gets the same RST.', 'Một tiến trình mới vẫn gọi connect() y như cũ và nhận lại đúng gói RST đó.'),
  'listen-all': L(
    'PostgreSQL now listens on every address, including 10.0.2.20, so the SYN finds a listening socket and the handshake completes.',
    'PostgreSQL giờ lắng nghe trên mọi địa chỉ, kể cả 10.0.2.20, nên gói SYN gặp được socket đang lắng nghe và quá trình bắt tay hoàn tất.',
  ),
};

const refusedOrSilent: ChallengeDefinition = {
  brief: L(
    'A new deployment of the shop backend crashes at start-up: “could not connect to server: Connection refused. Is the server running on host 10.0.2.20 and accepting TCP/IP connections on port 5432?” The database team says PostgreSQL is up.',
    'Một bản triển khai mới của backend cửa hàng bị sập ngay khi khởi động: “could not connect to server: Connection refused. Is the server running on host 10.0.2.20 and accepting TCP/IP connections on port 5432?” Đội cơ sở dữ liệu khẳng định PostgreSQL vẫn đang chạy.',
  ),
  objective: L('The app server can open a TCP connection to 10.0.2.20:5432.', 'Máy chủ ứng dụng mở được kết nối TCP tới 10.0.2.20:5432.'),
  symptom: () => dbAttempt().trace,
  diagnostics: [
    {
      id: 'ping',
      label: L('Ping the database host', 'Ping máy chủ cơ sở dữ liệu'),
      command: `ping -c 3 ${DB}`,
      run: () => {
        const sim = createSim(dbNetwork());
        return `$ ping -c 3 ${DB}\n${pingOutput(ip(DB), ping(sim, 'app', ip(DB), { count: 3 }))}`;
      },
    },
    { id: 'nc', label: L('Test the port with nc', 'Kiểm tra cổng bằng nc'), command: `nc -vz -w 5 ${DB} 5432`, run: () => ncOutput(DB, 5432, dbAttempt().result) },
    { id: 'route', label: L('Routes on the app server', 'Tuyến trên máy chủ ứng dụng'), command: 'ip route', run: () => ipRoute(createSim(dbNetwork()), 'app') },
    { id: 'ss', label: L('Listening sockets on the database host', 'Socket đang lắng nghe trên máy chủ CSDL'), command: 'ss -ltnp', run: () => ssListening(dbNetwork(), 'db') },
    {
      id: 'iptables',
      label: L('Firewall on the database host', 'Tường lửa trên máy chủ CSDL'),
      command: 'iptables -L INPUT -n -v',
      run: () => {
        const sim = createSim(dbNetwork());
        connect(sim, { client: 'app', serverIp: ip(DB), port: 5432, clientPort: 40312 });
        return iptables(sim, 'db', 'input');
      },
    },
  ],
  fixes: [
    { id: 'open-firewall', label: L('Allow TCP 5432 in the database host’s firewall', 'Cho phép TCP 5432 trên tường lửa của máy chủ CSDL') },
    { id: 'add-route', label: L('Add a route to 10.0.2.0/24 on the app server', 'Thêm tuyến tới 10.0.2.0/24 trên máy chủ ứng dụng') },
    { id: 'listen-all', label: L('Set listen_addresses = \'*\' and restart PostgreSQL', 'Đặt listen_addresses = \'*\' rồi khởi động lại PostgreSQL') },
    { id: 'restart-app', label: L('Restart the application', 'Khởi động lại ứng dụng') },
  ],
  attempt(fixId) {
    const { trace } = dbAttempt(fixId);
    return { solved: trace.outcome.ok, trace, feedback: FIX_FEEDBACK[fixId] ?? L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L('Look at how fast the error came back. An instant error and a long silence point to very different places.', 'Hãy để ý lỗi quay lại nhanh thế nào. Một lỗi tức thì và một khoảng im lặng dài chỉ về những chỗ rất khác nhau.'),
    L('A RST means the SYN reached the database host and its kernel answered. So the network path is fine: what is listening on port 5432, and on which address?', 'Gói RST nghĩa là SYN đã tới máy chủ CSDL và nhân hệ điều hành đã trả lời. Vậy đường mạng không có vấn đề: cái gì đang lắng nghe cổng 5432, và trên địa chỉ nào?'),
    L('A socket bound to 127.0.0.1 only accepts connections that start on the same machine.', 'Một socket gắn với 127.0.0.1 chỉ nhận kết nối xuất phát từ chính máy đó.'),
  ],
  solution: L(
    'PostgreSQL listens on 127.0.0.1:5432 only, which is its default (`listen_addresses = \'localhost\'`). The SYN to 10.0.2.20:5432 reaches the host, finds no socket bound to that address, and the kernel answers with a RST: “Connection refused”. That instant refusal was the clue: a firewall would have stayed silent or sent an ICMP error, and a routing problem would have timed out. Listening on every address (and then allowing the app in `pg_hba.conf`) fixes it.',
    'PostgreSQL chỉ lắng nghe trên 127.0.0.1:5432, đó là giá trị mặc định (`listen_addresses = \'localhost\'`). Gói SYN tới 10.0.2.20:5432 đến được máy chủ nhưng không gặp socket nào gắn với địa chỉ đó, nên nhân hệ điều hành trả lời bằng RST: “Connection refused”. Chính lời từ chối tức thì ấy là manh mối: tường lửa thì sẽ im lặng hoặc gửi lỗi ICMP, còn sự cố định tuyến thì sẽ hết thời gian chờ. Lắng nghe trên mọi địa chỉ (rồi cho phép ứng dụng trong `pg_hba.conf`) sẽ khắc phục được.',
  ),
};

// --- Building ----------------------------------------------------------------------

export const content: BuildingContent = {
  units: {
    'networking.tcp-castle.tcp-fundamentals': theoryUnit({
      en: () => import('./lessons/tcp-fundamentals.en'),
      vi: () => import('./lessons/tcp-fundamentals.vi'),
    }),
    'networking.tcp-castle.three-way-handshake': {
      kind: 'visualization',
      view: 'ladder',
      intro: L(
        'The laptop opens a connection to the shop’s web server at 198.51.100.80:443. Every segment below was computed by the simulator: it crosses the edge router, where NAT rewrites the source address, then the internet, and the reply comes back the same way. Open the inspector to see the sequence and acknowledgement numbers move.',
        'Laptop mở kết nối tới máy chủ web của cửa hàng tại 198.51.100.80:443. Mọi segment dưới đây đều do bộ mô phỏng tính ra: nó đi qua router biên, nơi NAT đổi địa chỉ nguồn, rồi qua internet, và gói trả lời quay về theo đúng đường ấy. Mở phần soi gói tin để xem số thứ tự và số xác nhận thay đổi.',
      ),
      scenarios: [
        { id: 'open-port', label: L('Port 443 is open', 'Cổng 443 đang mở'), description: L('SYN, SYN-ACK, ACK, then 100 bytes of data.', 'SYN, SYN-ACK, ACK, rồi 100 byte dữ liệu.'), build: () => handshake(true) },
        { id: 'closed-port', label: L('Nothing listens on 443', 'Không ai lắng nghe cổng 443'), description: L('The server’s kernel answers the SYN with a RST.', 'Nhân hệ điều hành của server trả lời SYN bằng RST.'), build: () => handshake(false) },
      ],
    },
    'networking.tcp-castle.connection-teardown': {
      kind: 'visualization',
      view: 'ladder',
      intro: L(
        'A connection is closed one direction at a time. Watch each FIN consume a sequence number, the half-closed CLOSE_WAIT state, and the TIME_WAIT that the side which closes first must sit out.',
        'Một kết nối được đóng lần lượt từng chiều. Hãy xem mỗi gói FIN chiếm một số thứ tự, trạng thái nửa đóng CLOSE_WAIT, và khoảng TIME_WAIT mà bên đóng trước phải chờ.',
      ),
      scenarios: [
        { id: 'client-closes', label: L('The client closes first', 'Client đóng trước'), build: () => teardown('client') },
        { id: 'server-closes', label: L('The server closes first', 'Server đóng trước'), description: L('Common for HTTP servers that end idle connections.', 'Thường gặp ở các máy chủ HTTP chủ động đóng kết nối rảnh.'), build: () => teardown('server') },
      ],
    },
    'networking.tcp-castle.tcp-troubleshooting-lab': { kind: 'lab', lab: tcpLab },
    'networking.tcp-castle.refused-or-silent': { kind: 'challenge', challenge: refusedOrSilent },
    'networking.tcp-castle.flow-and-congestion-control': theoryUnit({
      en: () => import('./lessons/flow-and-congestion-control.en'),
      vi: () => import('./lessons/flow-and-congestion-control.vi'),
    }),
    'networking.tcp-castle.windows-in-motion': {
      kind: 'visualization',
      view: 'ladder',
      intro: L(
        'One stream on a path of 1 Gbps and 160 ms, where 20 MB have to be on their way to keep the link busy. First the receive window stops it, then a single lost segment is found and repaired, and finally CUBIC and BBR meet the same rare losses. The numbers come from a model that advances one round trip at a time.',
        'Một luồng trên đường 1 Gbps và 160 ms, nơi phải có 20 MB đang trên đường thì đường truyền mới bận liên tục. Đầu tiên receive window chặn nó lại, sau đó một segment bị mất được phát hiện và vá, và cuối cùng CUBIC cùng BBR gặp đúng những lần mất gói hiếm hoi như nhau. Các con số lấy từ một mô hình tiến từng vòng khứ hồi một.',
      ),
      scenarios: [
        { id: 'window-limited', label: L('A window that is too small', 'Cửa sổ quá nhỏ'), description: L('Slow start, then the receive window: 157 Mbps on an empty 1 Gbps link.', 'Slow start, rồi tới receive window: 157 Mbps trên đường 1 Gbps đang trống.'), build: windowLimitedScenario },
        { id: 'fast-retransmit', label: L('One lost segment and SACK', 'Mất một segment và SACK'), description: L('Duplicate ACKs, fast retransmit, and a window cut to 0.7.', 'ACK trùng, fast retransmit, và cửa sổ bị cắt còn 0,7.'), build: fastRetransmitScenario },
        { id: 'cubic-bbr', label: L('CUBIC and BBR with rare loss', 'CUBIC và BBR khi thỉnh thoảng mất gói'), description: L('Same path, same buffers, two readings of a loss.', 'Cùng đường, cùng bộ đệm, hai cách hiểu một lần mất gói.'), build: cubicVersusBbrScenario },
      ],
    },
    'networking.tcp-castle.long-fat-path-lab': { kind: 'lab', lab: longPathLab },
    'networking.tcp-castle.the-overseas-copy': { kind: 'challenge', challenge: overseasCopy },
  },
};
