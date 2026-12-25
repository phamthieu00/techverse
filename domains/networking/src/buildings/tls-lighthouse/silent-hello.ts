import { L, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type StatePanel, type Trace, type TraceNode } from '@techverse/lab-engine';
import { say } from '../../sim';
import { helloBytes, segments, type ShareGroup } from './hello';

/**
 * An SNI router reads the start of every connection, looks for the server name
 * and forwards the bytes to the right pool. It calls read() once. A classic
 * ClientHello fits in one segment and works; a hybrid one arrives in two.
 */
export interface ClientProfile {
  id: string;
  name: string;
  ip: string;
  /** Bytes of the ClientHello without its key shares. */
  base: number;
  shares: ShareGroup[];
  mss: number;
  /** Share of all new connections, in percent. */
  weight: number;
  /** Company laptops, whose browsers the IT team can configure. */
  managed: boolean;
}

export const CLIENTS: ClientProfile[] = [
  { id: 'browser', name: 'desktop browser', ip: '198.51.100.23', base: 480, shares: ['X25519MLKEM768', 'X25519'], mss: 1448, weight: 38, managed: false },
  { id: 'staff', name: 'staff laptop', ip: '198.51.100.140', base: 480, shares: ['X25519MLKEM768', 'X25519'], mss: 1448, weight: 6, managed: true },
  { id: 'old-app', name: 'mobile app 4.1', ip: '198.51.100.61', base: 220, shares: ['X25519'], mss: 1428, weight: 44, managed: false },
  { id: 'partner', name: 'partner batch', ip: '203.0.113.77', base: 260, shares: ['secp256r1'], mss: 1448, weight: 12, managed: false },
];

export interface GatewayWorld {
  /** `once`: hand whatever the first read() returned to the parser. `record`: read until the announced length is there. */
  read: 'once' | 'record';
  /** Refuse a hello larger than this. */
  limit: number;
  readTimeoutS: number;
  /** Upper bound on the MSS, if the gateway clamps it. */
  mssClamp: number | null;
  originGroups: ShareGroup[];
  /** Company browsers have the post-quantum group switched off by policy. */
  policyOnStaff: boolean;
}

const BROKEN: GatewayWorld = { read: 'once', limit: 16384, readTimeoutS: 5, mssClamp: null, originGroups: ['X25519MLKEM768', 'X25519', 'secp256r1'], policyOnStaff: false };

export type HelloFix = 'timeout' | 'origin-groups' | 'mss-clamp' | 'browser-policy' | 'read-record';

export function worldFor(fix?: string): GatewayWorld {
  switch (fix) {
    case 'timeout':
      return { ...BROKEN, readTimeoutS: 30 };
    case 'origin-groups':
      return { ...BROKEN, originGroups: ['X25519', 'secp256r1'] };
    case 'mss-clamp':
      return { ...BROKEN, mssClamp: 1200 };
    case 'browser-policy':
      return { ...BROKEN, policyOnStaff: true };
    case 'read-record':
      return { ...BROKEN, read: 'record' };
    default:
      return BROKEN;
  }
}

export interface Attempt {
  client: ClientProfile;
  hello: number;
  segments: number[];
  /** Bytes the gateway gave to its parser. */
  parsed: number;
  ok: boolean;
  group?: ShareGroup;
}

export function connect(world: GatewayWorld, client: ClientProfile): Attempt {
  const shares = world.policyOnStaff && client.managed ? client.shares.filter((group) => group !== 'X25519MLKEM768') : client.shares;
  const hello = helloBytes(client.base, shares);
  const pieces = segments(hello, Math.min(client.mss, world.mssClamp ?? client.mss));
  const parsed = world.read === 'once' ? (pieces[0] ?? 0) : Math.min(hello, world.limit);
  const ok = parsed >= hello;
  const group = world.originGroups.find((candidate) => shares.includes(candidate));
  return { client, hello, segments: pieces, parsed, ok, ...(ok && group ? { group } : {}) };
}

export const failingShare = (world: GatewayWorld) => CLIENTS.reduce((sum, client) => sum + (connect(world, client).ok ? 0 : client.weight), 0);

// --- Trace -------------------------------------------------------------------------------

const NODES: TraceNode[] = [
  ...CLIENTS.map((client, index): TraceNode => ({ id: client.id, kind: 'client', label: CLIENT_LABEL(client.id), caption: client.ip, position: { x: 0, y: index * 100 } })),
  { id: 'gate', kind: 'loadbalancer', label: L('sni-gate', 'sni-gate'), caption: '203.0.113.10:443', position: { x: 300, y: 150 } },
  { id: 'origin', kind: 'server', label: L('shop origin', 'origin của shop'), caption: '10.0.2.11:443', position: { x: 580, y: 150 } },
];

function CLIENT_LABEL(id: string): LocalizedText {
  switch (id) {
    case 'browser':
      return L('Customer browser', 'Trình duyệt khách');
    case 'staff':
      return L('Staff laptop', 'Laptop nhân viên');
    case 'old-app':
      return L('Mobile app', 'App di động');
    default:
      return L('Partner job', 'Tác vụ đối tác');
  }
}

const LINKS = [...CLIENTS.map((client) => ({ id: `${client.id}-gate`, a: client.id, b: 'gate' })), { id: 'gate-origin', a: 'gate', b: 'origin' }];

export function helloTrace(fix?: string): Trace {
  const world = worldFor(fix);
  const t = traceBuilder({ id: `tls-silent-hello${fix ? `-${fix}` : ''}`, title: L('Four kinds of clients reach the gateway', 'Bốn loại client đi tới gateway'), nodes: NODES, links: LINKS, lanes: NODES.map((node) => node.id) });
  const results = CLIENTS.map((client) => connect(world, client));
  for (const result of results) {
    const { client } = result;
    t.phase(CLIENT_LABEL(client.id));
    result.segments.forEach((size, index) => {
      t.hop(client.id, 'gate', { title: say('ClientHello, segment {i} of {n}', 'ClientHello, segment {i}/{n}', { i: index + 1, n: result.segments.length }), detail: say('{s} of {h} bytes.', '{s} trong tổng số {h} byte.', { s: size, h: result.hello }), duration: 5 });
    });
    if (!result.ok) {
      t.hop('gate', client.id, { title: L('RST', 'RST'), detail: say('The gateway gave {p} bytes to its parser, found no complete ClientHello and closed the connection.', 'Gateway đưa {p} byte cho bộ phân tích, không thấy một ClientHello hoàn chỉnh và đóng kết nối.', { p: result.parsed }), status: 'error' });
      continue;
    }
    t.hop('gate', 'origin', { title: L('Forwarded by server name', 'Chuyển tiếp theo tên server'), detail: say('SNI shop.example. The origin picks {g}.', 'SNI shop.example. Origin chọn {g}.', { g: result.group ?? '-' }), status: 'success' });
  }
  const failing = failingShare(world);
  const summary: StatePanel = {
    id: 'clients',
    nodeId: 'gate',
    title: L('New connections by client', 'Kết nối mới theo client'),
    columns: ['client', L('hello', 'hello'), L('segments', 'segment'), L('share', 'tỷ trọng'), L('result', 'kết quả')],
    rows: results.map((result) => [CLIENT_LABEL(result.client.id), `${result.hello} B`, result.segments.join(' + '), `${result.client.weight}%`, result.ok ? (result.group ?? '-') : 'RST']),
  };
  t.phase(undefined);
  t.local('gate', { title: failing === 0 ? L('Every client gets through', 'Mọi client đều vào được') : say('{p}% of connections fail', '{p}% kết nối thất bại', { p: failing }), detail: L('Compare the size of the hello with the result.', 'So kích thước hello với kết quả.'), status: failing === 0 ? 'success' : 'error', state: [summary] });
  return t.build({ ok: failing === 0, code: failing === 0 ? 'all-served' : failing < failingShare(BROKEN) ? 'some-still-fail' : 'reset', summary: failing === 0 ? L('Every client completes its handshake, with the hybrid group where the client offers it.', 'Mọi client hoàn tất handshake, dùng group lai nếu client có đề nghị.') : say('{p}% of new connections are reset before a single TLS message comes back.', '{p}% kết nối mới bị reset trước khi có thông điệp TLS nào quay về.', { p: failing }) }, { failing });
}

// --- Diagnostics -------------------------------------------------------------------------

const results = () => CLIENTS.map((client) => connect(BROKEN, client));

function gatewayLog(): string {
  const lines = ['$ journalctl -u sni-gate --since "09:41:00" --until "09:41:02" -o cat'];
  results().forEach((result, index) => {
    const port = 50410 + index * 37;
    lines.push(result.ok ? `accept remote=${result.client.ip}:${port} read=${result.parsed} sni=shop.example pool=shop` : `reject remote=${result.client.ip}:${port} read=${result.parsed} sni=- err="unexpected EOF"`);
  });
  return lines.join('\n');
}

function errorsByClient(): string {
  const lines = ['promql> 100 * sum by (client) (rate(gate_rejected_total[15m])) / sum by (client) (rate(gate_accepted_total[15m]) + rate(gate_rejected_total[15m]))'];
  for (const result of results()) lines.push(`{client="${result.client.name}"}  ${result.ok ? '0.0' : '100.0'}`);
  lines.push('', '# share of all new connections that fail', String(failingShare(BROKEN).toFixed(1)));
  return lines.join('\n');
}

/** `openssl s_client` sends a smaller hello than a browser, with a share for the one group it was given. */
function opensslVia(target: 'gate' | 'origin', group: ShareGroup): string {
  const probe: ClientProfile = { id: 'probe', name: 'openssl', ip: '198.51.100.9', base: 290, shares: [group], mss: 1448, weight: 0, managed: false };
  const result = connect(target === 'gate' ? BROKEN : { ...BROKEN, read: 'record' }, probe);
  const address = target === 'gate' ? 'shop.example:443' : '10.0.2.11:443';
  const lines = [`$ openssl s_client -connect ${address} -servername shop.example -tls1_3 -groups ${group} </dev/null 2>&1 | grep -E "errno|group|bytes|Verif"`];
  if (result.ok) lines.push(`Negotiated TLS1.3 group: ${result.group ?? ''}`, `Verification: OK`);
  else lines.push('write:errno=104', `SSL handshake has read 0 bytes and written ${result.hello} bytes`);
  return lines.join('\n');
}

function capture(): string {
  const result = connect(BROKEN, CLIENTS[0] as ClientProfile);
  const from = `${result.client.ip}.50410`;
  const to = '203.0.113.10.443';
  const lines = ['$ tcpdump -ni eth0 -ttttt host 198.51.100.23 and port 443', ` 00:00:00.000000 IP ${from} > ${to}: Flags [S], seq 0, win 64240, options [mss 1460,sackOK,TS], length 0`, ` 00:00:00.000041 IP ${to} > ${from}: Flags [S.], seq 0, ack 1, win 65160, options [mss 1460,sackOK,TS], length 0`, ` 00:00:00.021300 IP ${from} > ${to}: Flags [.], ack 1, length 0`];
  let sequence = 1;
  result.segments.forEach((size, index) => {
    lines.push(` 00:00:00.02${1420 + index * 9} IP ${from} > ${to}: Flags [${index === result.segments.length - 1 ? 'P.' : '.'}], seq ${sequence}:${sequence + size}, ack 1, length ${size}`);
    sequence += size;
  });
  lines.push(` 00:00:00.021502 IP ${to} > ${from}: Flags [R.], seq 1, ack ${sequence}, length 0`);
  return lines.join('\n');
}

function gatewayConfig(): string {
  return ['$ cat /etc/sni-gate/config.yaml', 'listen: 203.0.113.10:443', 'version: 2.3.1', `hello_read: ${BROKEN.read}`, `hello_max_bytes: ${BROKEN.limit}`, `hello_timeout: ${BROKEN.readTimeoutS}s`, 'pools:', '  shop:', '    names: [shop.example]', '    backends: [10.0.2.11:443, 10.0.2.12:443]'].join('\n');
}

const FEEDBACK: Record<HelloFix, LocalizedText> = {
  timeout: L(
    'The gateway does not wait and give up. It reads once, gets the first segment within a millisecond and decides. The log shows an immediate rejection, and in the capture the RST leaves right after the data. A longer timeout applies to a wait that never happens.',
    'Gateway không hề chờ rồi bỏ cuộc. Nó đọc một lần, nhận segment đầu tiên trong vòng một mili giây rồi quyết định. Log cho thấy bị từ chối ngay, và trong bản bắt gói, RST đi ra ngay sau dữ liệu. Timeout dài hơn áp dụng cho một lần chờ không bao giờ xảy ra.',
  ),
  'origin-groups': L(
    'The client decides what goes into its first message before it has heard anything from the server. The origins never see these connections, so their list of groups has no effect on them. It would only take the hybrid exchange away from clients that do get through.',
    'Client quyết định nội dung thông điệp đầu tiên trước khi nghe được bất cứ điều gì từ server. Origin không hề thấy những kết nối này, nên danh sách group của nó không ảnh hưởng gì. Nó chỉ lấy mất trao đổi khoá lai của những client vào được.',
  ),
  'mss-clamp': L(
    'MTU problems look similar, which makes this tempting: large packets vanish and small ones pass. Here nothing vanished. Both segments arrive, as the capture shows. A smaller MSS cuts the hello into the same number of pieces or more, and the gateway still reads only the first.',
    'Sự cố MTU trông rất giống, nên cách này dễ gây lầm: gói lớn biến mất còn gói nhỏ đi qua. Ở đây không có gì biến mất. Cả hai segment đều tới nơi, như bản bắt gói cho thấy. MSS nhỏ hơn chỉ cắt hello thành bằng ấy hoặc nhiều mảnh hơn, và gateway vẫn chỉ đọc mảnh đầu.',
  ),
  'browser-policy': L(
    'Staff laptops work again, because you control their browsers. Customers’ browsers you do not. This workaround can also hide the fault from the very people who would report it, and it gives up protection against recording.',
    'Laptop nhân viên hoạt động trở lại, vì bạn quản lý được trình duyệt của họ. Trình duyệt của khách thì không. Cách chữa tạm này còn giấu lỗi khỏi chính những người sẽ báo lỗi, và từ bỏ sự bảo vệ trước việc bị ghi lại lưu lượng.',
  ),
  'read-record': L(
    'The gateway now reads the 5-byte record header, learns the length and keeps reading until the whole ClientHello is there. The 16 KB limit and the 5 second deadline still protect it from clients that send forever or never finish. A ClientHello was always allowed to arrive in pieces; the large key share only made it common.',
    'Giờ gateway đọc 5 byte header của record, biết được độ dài và đọc tiếp cho tới khi có đủ cả ClientHello. Giới hạn 16 KB và hạn chót 5 giây vẫn bảo vệ nó trước những client gửi mãi hoặc không bao giờ gửi xong. ClientHello vốn luôn được phép tới theo từng mảnh; key share lớn chỉ khiến chuyện đó trở nên phổ biến.',
  ),
};

export const silentHello: ChallengeDefinition = {
  brief: L(
    'sni-gate is a small in-house proxy. It reads the server name from the ClientHello and forwards the untouched connection to the right pool of origins. It has run without a change for three years. Over the last days more and more customers report “connection reset” when they open shop.example, always the same people, in every network. The mobile app and the partner’s nightly job have no trouble. No certificate, origin or firewall was changed. The desktop browsers did update themselves this week.',
    'sni-gate là một proxy nhỏ tự viết. Nó đọc tên server trong ClientHello rồi chuyển nguyên kết nối tới đúng nhóm origin. Nó đã chạy ba năm không sửa đổi. Mấy ngày gần đây, ngày càng nhiều khách báo “connection reset” khi mở shop.example, luôn là những người đó, trên mọi mạng. App di động và tác vụ hằng đêm của đối tác không gặp vấn đề gì. Không ai đổi chứng chỉ, origin hay firewall. Chỉ có trình duyệt máy tính tự cập nhật trong tuần này.',
  ),
  objective: L('Every kind of client completes its handshake through the gateway.', 'Mọi loại client đều hoàn tất handshake qua gateway.'),
  symptom: () => helloTrace(),
  diagnostics: [
    { id: 'by-client', label: L('Rejected connections by client', 'Kết nối bị từ chối theo client'), command: 'rate(gate_rejected_total[15m]) by client', run: errorsByClient },
    { id: 'openssl-gate', label: L('Handshake through the gateway, one group at a time', 'Handshake qua gateway, mỗi lần một group'), command: 'openssl s_client -connect shop.example:443 -groups …', run: () => [opensslVia('gate', 'X25519'), opensslVia('gate', 'X25519MLKEM768')].join('\n\n') },
    { id: 'openssl-origin', label: L('The same directly against an origin', 'Tương tự, nhưng gọi thẳng tới origin'), command: 'openssl s_client -connect 10.0.2.11:443 -groups X25519MLKEM768', run: () => opensslVia('origin', 'X25519MLKEM768') },
    { id: 'tcpdump', label: L('Capture on the gateway, one customer', 'Bắt gói tin trên gateway, một khách hàng'), command: 'tcpdump -ni eth0 -ttttt host 198.51.100.23 and port 443', run: capture },
    { id: 'log', label: L('Gateway log', 'Log của gateway'), command: 'journalctl -u sni-gate', run: gatewayLog },
    { id: 'config', label: L('Gateway configuration', 'Cấu hình gateway'), command: 'cat /etc/sni-gate/config.yaml', run: gatewayConfig },
  ],
  fixes: [
    { id: 'timeout', label: L('Raise `hello_timeout` from 5 to 30 seconds', 'Tăng `hello_timeout` từ 5 lên 30 giây') },
    { id: 'origin-groups', label: L('Remove X25519MLKEM768 from `ssl_ecdh_curve` on the origins', 'Bỏ X25519MLKEM768 khỏi `ssl_ecdh_curve` trên các origin') },
    { id: 'mss-clamp', label: L('Clamp the TCP MSS to 1200 on the gateway', 'Giới hạn TCP MSS xuống 1200 trên gateway') },
    { id: 'browser-policy', label: L('Switch off post-quantum key exchange in the company’s browsers by policy', 'Tắt trao đổi khoá hậu lượng tử trong trình duyệt của công ty bằng chính sách') },
    { id: 'read-record', label: L('Set `hello_read: record`, so that the gateway reads until the ClientHello is complete', 'Đặt `hello_read: record`, để gateway đọc tới khi ClientHello đầy đủ') },
  ],
  attempt(fixId) {
    const trace = helloTrace(fixId);
    return { solved: trace.outcome.ok, trace, feedback: FEEDBACK[fixId as HelloFix] ?? L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L('Only the group differs between the two openssl calls through the gateway. Look at how many bytes each kind of client sends before it hears anything back.', 'Hai lệnh openssl qua gateway chỉ khác nhau ở group. Hãy xem mỗi loại client gửi bao nhiêu byte trước khi nhận được hồi âm.'),
    L('Add up the lengths of the data segments in the capture, then compare the sum with `read=` in the gateway log.', 'Cộng độ dài các segment dữ liệu trong bản bắt gói, rồi so tổng với `read=` trong log của gateway.'),
    L('TCP delivers a stream of bytes, not messages. What must a program do when the first read returns less than one whole message?', 'TCP giao một dòng byte, không giao từng thông điệp. Chương trình phải làm gì khi lần đọc đầu tiên trả về ít hơn một thông điệp trọn vẹn?'),
  ],
  solution: L(
    'The browser update turned on X25519MLKEM768, a hybrid post-quantum key exchange. Its key share is 1,216 bytes instead of 32, so the ClientHello grew from about 500 bytes to more than 1,700 and no longer fits in one TCP segment. sni-gate called read once and treated the result as the whole message. That had been wrong from the beginning and never mattered, because every hello fitted. The fix is to read until the length in the record header is reached, with a size limit and a deadline. Fixes on the origins cannot help, since the connections never get there, and switching the new key exchange off only postpones the problem. When you test such a component, send it a ClientHello in two pieces on purpose, and check every other device that looks at the first packet: firewalls that filter by SNI, load balancers, and rate limiters.',
    'Bản cập nhật trình duyệt đã bật X25519MLKEM768, một kiểu trao đổi khoá lai hậu lượng tử. Key share của nó dài 1.216 byte thay vì 32, nên ClientHello tăng từ khoảng 500 byte lên hơn 1.700 byte và không còn vừa một TCP segment. sni-gate gọi read một lần và coi kết quả là cả thông điệp. Điều đó sai ngay từ đầu nhưng chưa bao giờ gây hại, vì hello nào cũng vừa. Cách sửa là đọc tới khi đủ độ dài ghi trong header của record, kèm giới hạn kích thước và hạn chót. Sửa ở origin không giúp được gì vì các kết nối không tới đó, còn tắt kiểu trao đổi khoá mới chỉ trì hoãn vấn đề. Khi kiểm thử một thành phần như vậy, hãy cố tình gửi cho nó một ClientHello bị cắt làm hai mảnh, và kiểm tra mọi thiết bị khác có soi gói tin đầu tiên: firewall lọc theo SNI, bộ cân bằng tải và bộ giới hạn tốc độ.',
  ),
};
