import { L, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type StatePanel, type Trace } from '@techverse/lab-engine';
import { join, say } from '../../sim';
import { connectionId, hash } from './quic';

/**
 * Photo uploads over HTTP/3 die when the user's address changes. QUIC itself
 * survives that, because a connection is named by its connection ID. But three
 * edge servers stand behind a layer 4 balancer that picks one by hashing the
 * client's address and port, so a packet from the new address may reach a
 * server that has never heard of the connection.
 *
 * Simplified on purpose: every upload is one connection of 60 s; packets the
 * wrong edge receives are answered with a stateless reset the client cannot
 * verify, because each edge has a random reset key of its own, so the client
 * keeps trying until its idle timeout; TCP mappings in NATs outlive the upload.
 */

export const EDGES = 3;
export const UPLOAD_SECONDS = 60;
const LB = '198.51.100.80';
const edgeName = (index: number) => `edge-${index + 1}`;
const edgeIp = (index: number) => `10.40.0.${11 + index}`;

export type Routing = 'four-tuple' | 'source-ip' | 'connection-id';

export interface World {
  routing: Routing;
  http3: boolean;
  /** max_idle_timeout, in seconds. */
  idle: number;
  /** The disable_active_migration transport parameter. */
  noMigration: boolean;
}

export const BROKEN: World = { routing: 'four-tuple', http3: true, idle: 30, noMigration: false };

export type FixId = 'idle' | 'source-ip' | 'no-migration' | 'http2' | 'connection-id';

export function worldFor(fix?: string): World {
  switch (fix) {
    case 'idle':
      return { ...BROKEN, idle: 300 };
    case 'source-ip':
      return { ...BROKEN, routing: 'source-ip' };
    case 'no-migration':
      return { ...BROKEN, noMigration: true };
    case 'http2':
      return { ...BROKEN, http3: false };
    case 'connection-id':
      return { ...BROKEN, routing: 'connection-id' };
    default:
      return BROKEN;
  }
}

export type Change = 'none' | 'rebinding' | 'network';

export interface User {
  name: string;
  before: string;
  /** Address and port after the change, seen from the internet. */
  after: string;
  change: Change;
  /** Seconds after the start of the upload. */
  at: number;
}

export const USERS: readonly User[] = [
  { name: 'Lan', before: '203.0.113.21:50110', after: '203.0.113.21:50110', change: 'none', at: 0 },
  { name: 'Minh', before: '203.0.113.9:51812', after: '192.0.2.77:40233', change: 'network', at: 14 },
  { name: 'Hoa', before: '192.0.2.140:33871', after: '192.0.2.140:33902', change: 'rebinding', at: 21 },
  { name: 'Quang', before: '203.0.113.64:49920', after: '192.0.2.19:41251', change: 'network', at: 33 },
  { name: 'Thu', before: '203.0.113.88:60214', after: '203.0.113.88:60214', change: 'none', at: 0 },
];

const cidOf = (user: User, sequence: number, world: World, owner: number) => connectionId(`${user.name}/${sequence}`, world.routing === 'connection-id' ? owner : null);

/** The edge a packet from `address` goes to. With connection IDs the address plays no part once the connection exists. */
export function route(world: World, address: string, owner: number | null): number {
  if (world.routing === 'connection-id' && owner !== null) return owner;
  const key = world.routing === 'source-ip' ? (address.split(':')[0] ?? address) : address;
  return hash(key) % EDGES;
}

export type Result = 'completed' | 'timed-out' | 'restarted' | 'reset';

export interface Upload {
  user: User;
  owner: number;
  /** Where packets land after the address change. */
  target: number;
  result: Result;
  /** Seconds after the start at which the app reports the result. */
  endsAt: number;
}

export function upload(world: World, user: User): Upload {
  const owner = route(world, user.before, null);
  if (user.change === 'none') return { user, owner, target: owner, result: 'completed', endsAt: UPLOAD_SECONDS };
  if (!world.http3) {
    // TCP: the port mapping stays while traffic flows, but a new address means a new connection.
    return user.change === 'network' ? { user, owner, target: owner, result: 'reset', endsAt: user.at } : { user, owner, target: owner, result: 'completed', endsAt: UPLOAD_SECONDS };
  }
  // The client may not move to a new local address, so it opens a new connection and starts over.
  if (world.noMigration && user.change === 'network') return { user, owner, target: owner, result: 'restarted', endsAt: user.at };
  const target = route(world, user.after, owner);
  return target === owner ? { user, owner, target, result: 'completed', endsAt: UPLOAD_SECONDS } : { user, owner, target, result: 'timed-out', endsAt: user.at + world.idle };
}

/** A NAT does not forget a TCP mapping in the middle of an upload, so over HTTP/2 there is no rebinding. */
const changeSeen = (world: World, user: User): Change => (!world.http3 && user.change === 'rebinding' ? 'none' : user.change);

export const runWorld = (world: World): Upload[] => USERS.map((user) => upload(world, user));

// --- Trace --------------------------------------------------------------------------------------------------------

const RESULT: Record<Result, LocalizedText> = {
  completed: L('completed', 'hoàn tất'),
  'timed-out': L('idle timeout', 'idle timeout'),
  restarted: L('started again from 0%', 'làm lại từ 0%'),
  reset: L('connection lost', 'mất kết nối'),
};
const CHANGE: Record<Change, LocalizedText> = {
  none: L('nothing', 'không có gì'),
  rebinding: L('NAT chose a new port', 'NAT đổi sang cổng mới'),
  network: L('Wi-Fi to LTE', 'Wi-Fi sang LTE'),
};
const ROUTING: Record<Routing, LocalizedText> = {
  'four-tuple': L('a hash of client address and port', 'hash của địa chỉ và cổng client'),
  'source-ip': L('a hash of the client address', 'hash của địa chỉ client'),
  'connection-id': L('the server ID inside the connection ID', 'server ID nằm trong connection ID'),
};

export function uploadsTrace(world: World, id: string): Trace {
  const uploads = runWorld(world);
  const t = traceBuilder({
    id,
    title: L('Five photo uploads', 'Năm lần tải ảnh lên'),
    nodes: [
      { id: 'app', kind: 'client', label: L('Phones', 'Điện thoại'), caption: L('photo upload, 60 s', 'tải ảnh lên, 60 s'), position: { x: 0, y: 120 } },
      { id: 'lb', kind: 'loadbalancer', label: L('Layer 4 balancer', 'Bộ cân bằng tải tầng 4'), caption: `${LB}:443`, position: { x: 270, y: 120 } },
      ...Array.from({ length: EDGES }, (_, index) => ({ id: edgeName(index), kind: 'server' as const, label: L(edgeName(index), edgeName(index)), caption: edgeIp(index), position: { x: 540, y: 20 + index * 100 } })),
    ],
    links: [{ id: 'app-lb', a: 'app', b: 'lb' }, ...Array.from({ length: EDGES }, (_, index) => ({ id: `lb-${edgeName(index)}`, a: 'lb', b: edgeName(index) }))],
    lanes: ['app', 'lb', ...Array.from({ length: EDGES }, (_, index) => edgeName(index))],
  });
  const table = (panelId: string): StatePanel => ({
    id: panelId,
    nodeId: 'lb',
    title: L('Who owns which upload', 'Máy nào giữ lần tải nào'),
    columns: [L('user', 'người dùng'), L('client address', 'địa chỉ client'), L('owner', 'máy giữ kết nối')],
    rows: uploads.map((entry) => [entry.user.name, entry.user.before, edgeName(entry.owner)]),
  });
  t.phase(L('The uploads start', 'Bắt đầu tải lên'));
  t.hop('app', 'lb', { title: L('Five connections', 'Năm kết nối'), detail: say('The balancer picks an edge by {r}.', 'Bộ cân bằng tải chọn máy theo {r}.', { r: ROUTING[world.routing] }), state: [table('owners')] });
  t.phase(L('Addresses change', 'Địa chỉ thay đổi'));
  for (const entry of uploads.filter((item) => changeSeen(world, item.user) !== 'none')) {
    const { user } = entry;
    const good = entry.result === 'completed';
    const wait = Math.max(0, user.at * 1000 - t.now);
    if (entry.result === 'reset' || entry.result === 'restarted') {
      t.hop('app', 'lb', {
        title: say('{name}, t = {t} s: {what}', '{name}, t = {t} s: {what}', { name: user.name, t: user.at, what: CHANGE[user.change] }),
        detail: entry.result === 'reset' ? L('A TCP connection belongs to one pair of addresses. With the new address it is gone, and the app starts from the beginning.', 'Kết nối TCP gắn với một cặp địa chỉ. Có địa chỉ mới là nó mất, và ứng dụng phải làm lại từ đầu.') : L('The server has forbidden active migration, so the client gives up the connection and opens a new one. The upload starts from the beginning.', 'Server đã cấm chủ động migration, nên client bỏ kết nối và mở kết nối mới. Việc tải lên làm lại từ đầu.'),
        status: 'error',
        wait,
      });
      continue;
    }
    t.hop('app', 'lb', { title: say('{name}, t = {t} s: {what}', '{name}, t = {t} s: {what}', { name: user.name, t: user.at, what: CHANGE[user.change] }), detail: say('Packets now come from {a} instead of {b}.', 'Giờ gói đến từ {a} thay vì {b}.', { a: user.after, b: user.before }), wait });
    t.hop('lb', edgeName(entry.target), {
      title: good ? say('Still {e}', 'Vẫn là {e}', { e: edgeName(entry.owner) }) : say('{e} does not know it', '{e} không biết kết nối này', { e: edgeName(entry.target) }),
      detail: good
        ? join(say('The packet reaches the edge that holds the connection.', 'Gói tới đúng máy đang giữ kết nối.'), world.http3 && L('It validates the new path and goes on.', 'Máy đó xác thực đường mới rồi chạy tiếp.'))
        : say('The connection lives on {o}. No packet is acknowledged any more, and after {s} s without an answer the client gives up.', 'Kết nối nằm trên {o}. Không gói nào được xác nhận nữa, và sau {s} s không có trả lời, client bỏ cuộc.', { o: edgeName(entry.owner), s: world.idle }),
      status: good ? 'success' : 'error',
    });
  }
  const done = uploads.filter((entry) => entry.result === 'completed').length;
  const ok = done === uploads.length;
  t.phase(L('Result', 'Kết quả'));
  t.local('app', {
    title: say('{n} of {all} uploads completed', '{n}/{all} lần tải hoàn tất', { n: done, all: uploads.length }),
    detail: ok ? L('Nobody noticed that addresses had changed.', 'Không ai nhận ra địa chỉ đã thay đổi.') : L('The others lost their progress.', 'Những lần còn lại mất hết tiến độ.'),
    status: ok ? 'success' : 'error',
    wait: Math.max(0, Math.max(...uploads.map((entry) => entry.endsAt)) * 1000 - t.now),
    state: [
      {
        id: 'results',
        nodeId: 'app',
        title: L('What the app reports', 'Ứng dụng báo gì'),
        columns: [L('user', 'người dùng'), L('what changed', 'điều gì thay đổi'), L('result', 'kết quả'), L('after', 'sau')],
        rows: uploads.map((entry) => [entry.user.name, CHANGE[changeSeen(world, entry.user)], RESULT[entry.result], `${entry.endsAt} s`]),
      },
    ],
  });
  return t.build(
    { ok, code: ok ? 'all-completed' : 'uploads-lost', summary: say('{n} of {all} uploads completed.', '{n}/{all} lần tải lên hoàn tất.', { n: done, all: uploads.length }) },
    { completed: done, lost: uploads.length - done },
  );
}

// --- Diagnostics, all from the broken world ----------------------------------------------------------------------------

const CHANGE_CODE: Record<Change, string> = { none: 'none', rebinding: 'nat_rebinding', network: 'wifi_to_cellular' };
const RESULT_CODE: Record<Result, string> = { completed: 'ok', 'timed-out': 'ERR_IDLE_TIMEOUT', restarted: 'restarted', reset: 'ERR_CONNECTION_RESET' };

const clock = (second: number, ms = 0) => `09:${String(30 + Math.floor(second / 60)).padStart(2, '0')}:${String(second % 60).padStart(2, '0')}.${String(ms).padStart(3, '0')}`;
const pad = (text: string, width: number) => text.padEnd(width);

function telemetry(): string {
  const rows = runWorld(BROKEN);
  return [
    "$ ./telemetry uploads --since 09:30 --app photo",
    `${pad('user', 8)}${pad('proto', 7)}${pad('path_change', 19)}${pad('at', 7)}${pad('result', 19)}ended_after`,
    ...rows.map((entry) => `${pad(entry.user.name.toLowerCase(), 8)}${pad('h3', 7)}${pad(CHANGE_CODE[entry.user.change], 19)}${pad(entry.user.change === 'none' ? '-' : `${entry.user.at}s`, 7)}${pad(RESULT_CODE[entry.result], 19)}${entry.endsAt}s`),
  ].join('\n');
}

/** The first upload that is lost after a move to another network. */
const broken = runWorld(BROKEN).find((entry) => entry.result === 'timed-out' && entry.user.change === 'network') as Upload;

function clientLog(): string {
  const { user, owner } = broken;
  const first = cidOf(user, 0, BROKEN, owner);
  const second = cidOf(user, 1, BROKEN, owner);
  return [
    `$ ./qlog-print ${user.name.toLowerCase()}-upload.sqlog`,
    `${clock(0, 0)} transport:connection_started   dst=${LB}:443`,
    `${clock(0, 61)} transport:parameters_set       owner=remote max_idle_timeout=${BROKEN.idle * 1000} disable_active_migration=${BROKEN.noMigration}`,
    `${clock(0, 63)} transport:packet_received      1RTT frames=[new_connection_id seq=1 cid=${second}]`,
    `${clock(0, 64)} transport:packet_sent          1RTT dcid=${first} frames=[stream]`,
    `${clock(user.at, 118)} connectivity:path_changed      ${user.before} -> ${user.after}`,
    `${clock(user.at, 120)} transport:packet_sent          1RTT dcid=${second} frames=[path_challenge,stream]`,
    `${clock(user.at, 182)} transport:packet_dropped       reason=undecryptable length=43`,
    ...[190, 330, 610].map((ms) => `${clock(user.at, ms)} transport:packet_sent          1RTT dcid=${second} frames=[path_challenge,stream]`),
    `${clock(user.at + BROKEN.idle, 120)} connectivity:connection_closed  trigger=idle_timeout`,
  ].join('\n');
}

function balancerFlows(): string {
  const { user, owner, target } = broken;
  const row = (at: number, address: string, edge: number, count: number) => `${clock(at)}  udp  ${pad(address, 22)}-> ${edgeName(edge)} (${edgeIp(edge)}:443)   ${count} pkts`;
  return [`$ lbctl flows --service h3 --match '${user.before.split(':')[0]}|${user.after.split(':')[0]}'`, row(0, user.before, owner, 9120), row(user.at, user.after, target, 11)].join('\n');
}

function edgeLogs(): string {
  const lost = runWorld(BROKEN).filter((entry) => entry.result === 'timed-out');
  const lines = ["$ for e in edge-1 edge-2 edge-3; do ssh $e journalctl -u edge-proxy --since 09:30 -g 'quic' -o cat --no-hostname | sed \"s/^/$e  /\"; done"];
  for (let edge = 0; edge < EDGES; edge += 1) {
    const entries: string[] = [];
    for (const entry of runWorld(BROKEN)) if (entry.owner === edge) entries.push(`${clock(0, 60)} quic: accepted ${entry.user.before} cid=${cidOf(entry.user, 0, BROKEN, edge)},${cidOf(entry.user, 1, BROKEN, edge)}`);
    for (const entry of lost) {
      const cid = cidOf(entry.user, entry.user.change === 'network' ? 1 : 0, BROKEN, entry.owner);
      if (entry.target === edge) entries.push(`${clock(entry.user.at, 151)} quic: short header packet from ${entry.user.after}, dcid=${cid}: no such connection, stateless reset sent`);
      if (entry.owner === edge) entries.push(`${clock(entry.user.at + BROKEN.idle, 90)} quic: closed cid=${cidOf(entry.user, 0, BROKEN, edge)} reason=idle_timeout`);
    }
    lines.push(...entries.sort().map((line) => `${edgeName(edge)}  ${line}`));
  }
  return lines.join('\n');
}

function balancerConfig(): string {
  return [
    '$ cat /etc/lb/services.yaml',
    'services:',
    '  - name: h2',
    `    listen: ${LB}:443/tcp`,
    '    pool: edges',
    '    balance: { method: hash, key: [src_ip, src_port] }',
    '  - name: h3',
    `    listen: ${LB}:443/udp`,
    '    pool: edges',
    '    balance: { method: hash, key: [src_ip, src_port] }',
    '    flow_timeout: 120s',
    'pools:',
    `  edges: [${Array.from({ length: EDGES }, (_, index) => edgeIp(index)).join(', ')}]`,
  ].join('\n');
}

// --- The challenge ---------------------------------------------------------------------------------------------------------

const FEEDBACK: Record<FixId, LocalizedText> = {
  'connection-id': L(
    'Each edge now writes its server ID into the connection IDs it issues, and the balancer reads that field instead of the address. Every packet of a connection finds its owner, on whatever path it comes, and the edge validates the new path as QUIC intends.',
    'Giờ mỗi máy ghi server ID của mình vào các connection ID nó phát ra, và bộ cân bằng tải đọc trường đó thay vì địa chỉ. Mọi gói của kết nối đều tìm về đúng máy giữ nó, dù đến từ đường nào, và máy đó xác thực đường mới đúng như QUIC dự định.',
  ),
  idle: L(
    'The uploads still die, only now the user stares at a frozen progress bar for five minutes. The timeout is how the client notices the problem, not the problem: its packets reach a server that cannot decrypt them, and waiting does not change where they go.',
    'Các lần tải vẫn chết, chỉ khác là giờ người dùng nhìn thanh tiến độ đứng yên suốt năm phút. Timeout là cách client phát hiện vấn đề chứ không phải là vấn đề: gói của nó tới một máy không giải mã được, và chờ thêm cũng không đổi nơi chúng tới.',
  ),
  'source-ip': L(
    'This repairs the case in which a NAT only picks a new port, because the port is no longer part of the key. A phone that moves from Wi-Fi to LTE has a new address as well, and it is still sent to a server chosen at random. It also puts everyone behind one carrier NAT address on the same edge.',
    'Cách này chữa được trường hợp NAT chỉ đổi cổng, vì cổng không còn nằm trong khoá hash. Điện thoại chuyển từ Wi-Fi sang LTE thì đổi cả địa chỉ, và vẫn bị đưa tới một máy ngẫu nhiên. Ngoài ra, mọi người sau cùng một địa chỉ NAT của nhà mạng sẽ dồn vào một máy.',
  ),
  'no-migration': L(
    '`disable_active_migration` tells clients not to move to another local address. They obey by dropping the connection, so uploads restart from zero when the Wi-Fi ends. And it cannot prevent a NAT rebinding, because the client does not know about it.',
    '`disable_active_migration` bảo client đừng chuyển sang địa chỉ cục bộ khác. Client tuân theo bằng cách bỏ kết nối, nên khi hết Wi-Fi thì việc tải lên làm lại từ đầu. Nó cũng không ngăn được NAT đổi cổng, vì client không hề biết chuyện đó.',
  ),
  http2: L(
    'Over TCP the port mapping survives, so one of the failing cases disappears. But a TCP connection cannot change its address at all: everyone who leaves the Wi-Fi loses the upload, including the ones who got lucky before. You would give up the feature that solves this problem.',
    'Với TCP, ánh xạ cổng được giữ nên một trường hợp lỗi biến mất. Nhưng kết nối TCP hoàn toàn không đổi được địa chỉ: ai rời Wi-Fi cũng mất lần tải, kể cả những người trước đó gặp may. Bạn sẽ bỏ đi đúng tính năng giải được bài toán này.',
  ),
};

const attemptTrace = (fix?: string) => uploadsTrace(worldFor(fix), fix ? `quic-dropped-uploads-${fix}` : 'quic-dropped-uploads');

export const droppedUploads: ChallengeDefinition = {
  brief: L(
    'The photo app switched its uploads to HTTP/3 because QUIC connections survive a change of network. In the test lab, with one edge server, that worked every time. In production, with three edges behind a layer 4 balancer, users complain: leave the house during an upload and the progress bar freezes, then the upload fails. It does not happen to everyone who changes network, and people who sit still never see it, except for some customers of one mobile carrier, whose uploads freeze without any move at all. Find out why connections do not survive, and fix it for all of them.',
    'Ứng dụng ảnh đã chuyển việc tải lên sang HTTP/3 vì kết nối QUIC sống sót qua việc đổi mạng. Trong phòng thử nghiệm, với một máy chủ biên, lần nào cũng chạy. Trên production, với ba máy sau một bộ cân bằng tải tầng 4, người dùng phàn nàn: ra khỏi nhà giữa lúc tải lên thì thanh tiến độ đứng yên, rồi việc tải thất bại. Không phải ai đổi mạng cũng bị, và người ngồi yên thì không bao giờ gặp, trừ một số khách của một nhà mạng di động bị đứng dù không hề di chuyển. Hãy tìm vì sao kết nối không sống sót, và sửa cho tất cả.',
  ),
  objective: L('All five uploads complete on their first connection, whatever happens to the client’s address.', 'Cả năm lần tải lên hoàn tất ngay trên kết nối đầu tiên, dù địa chỉ của client thay đổi thế nào.'),
  symptom: () => attemptTrace(),
  diagnostics: [
    { id: 'telemetry', label: L('Upload results reported by the app', 'Kết quả tải lên do ứng dụng báo'), command: './telemetry uploads --since 09:30', run: telemetry },
    { id: 'qlog', label: L('QUIC event log of one failed upload', 'Nhật ký sự kiện QUIC của một lần tải thất bại'), command: `./qlog-print ${broken.user.name.toLowerCase()}-upload.sqlog`, run: clientLog },
    { id: 'flows', label: L('Flow table of the balancer for that user', 'Bảng flow của bộ cân bằng tải cho người dùng đó'), command: 'lbctl flows --service h3', run: balancerFlows },
    { id: 'edge-logs', label: L('QUIC messages in the logs of the three edges', 'Thông báo QUIC trong log của ba máy chủ biên'), command: "journalctl -u edge-proxy -g 'quic'", run: edgeLogs },
    { id: 'lb-config', label: L('Configuration of the balancer', 'Cấu hình của bộ cân bằng tải'), command: 'cat /etc/lb/services.yaml', run: balancerConfig },
  ],
  fixes: [
    { id: 'idle', label: L('Raise `max_idle_timeout` from 30 s to 5 minutes', 'Tăng `max_idle_timeout` từ 30 s lên 5 phút') },
    { id: 'source-ip', label: L('Hash only the client’s IP address, without the port', 'Chỉ hash địa chỉ IP của client, bỏ cổng') },
    { id: 'connection-id', label: L('Let the edges encode their server ID in the connection IDs, and route on it', 'Cho các máy chủ biên mã hoá server ID vào connection ID, và định tuyến theo đó') },
    { id: 'no-migration', label: L('Send `disable_active_migration` in the transport parameters', 'Gửi `disable_active_migration` trong transport parameters') },
    { id: 'http2', label: L('Withdraw `Alt-Svc` and go back to HTTP/2 for uploads', 'Rút `Alt-Svc` và quay lại HTTP/2 cho việc tải lên') },
  ],
  attempt(fixId) {
    const trace = attemptTrace(fixId);
    return { solved: trace.outcome.ok, trace, feedback: FEEDBACK[fixId as FixId] ?? L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L('Follow one failed upload through the balancer’s flow table: which edge got its packets before the address changed, and which one after?', 'Lần theo một lần tải thất bại trong bảng flow của bộ cân bằng tải: trước khi đổi địa chỉ, gói tới máy nào, và sau đó tới máy nào?'),
    L('Search the edge logs for the connection ID in the “no such connection” line. Which machine issued it?', 'Tìm trong log các máy chủ biên connection ID ở dòng “no such connection”. Máy nào đã phát nó ra?'),
    L('A QUIC packet with a short header carries exactly one thing that stays meaningful when the address changes. What does the balancer look at instead?', 'Một gói QUIC có header ngắn chỉ mang đúng một thứ vẫn còn ý nghĩa khi địa chỉ thay đổi. Còn bộ cân bằng tải thì nhìn vào cái gì?'),
  ],
  solution: L(
    'QUIC did its part: the client moved to the new address and used a connection ID the server had issued for that purpose. The balancer did not take part. It hashes the client’s address and port, so a changed address or port is a new flow, and with three edges two out of three changes lead to a server without the keys. That server can only send a stateless reset; the client cannot match it to its connection, because every edge uses its own random reset key, drops it as undecryptable and waits for the idle timeout. NAT rebinding is the same fault without any movement. The remedy is to route on what names the connection. In the scheme of the IETF draft QUIC-LB, each server encodes its ID in the connection IDs it issues and the balancer decodes it, without a table. Before a rollout, ask what stands in front of your QUIC servers, and test a change of address with more than one of them. The same trap exists inside one machine when several worker processes share a UDP port: nginx has `quic_bpf on` for that. Sharing one reset key across the edges would end the hang sooner, but it only turns a timeout into a reset, and RFC 9000 warns against it where an attacker can influence the routing.',
    'QUIC đã làm phần việc của nó: client chuyển sang địa chỉ mới và dùng một connection ID mà server đã phát sẵn cho mục đích đó. Bộ cân bằng tải thì không tham gia. Nó hash địa chỉ và cổng của client, nên đổi địa chỉ hay đổi cổng đều thành một flow mới, và với ba máy thì hai trên ba lần thay đổi dẫn tới một máy không có khoá. Máy đó chỉ có thể gửi stateless reset; client không khớp được nó với kết nối của mình, vì mỗi máy dùng một khoá reset ngẫu nhiên riêng, nên bỏ nó đi như gói không giải mã được rồi chờ tới idle timeout. NAT đổi cổng cũng là lỗi ấy, chỉ khác là không ai di chuyển. Cách chữa là định tuyến theo thứ định danh kết nối. Theo cách làm của bản nháp IETF QUIC-LB, mỗi máy mã hoá ID của mình vào các connection ID nó phát ra và bộ cân bằng tải giải mã ra, không cần bảng nào. Trước khi triển khai, hãy hỏi xem trước các máy chủ QUIC của bạn là thứ gì, và thử đổi địa chỉ khi có nhiều hơn một máy. Cái bẫy tương tự nằm ngay trong một máy khi nhiều tiến trình worker dùng chung một cổng UDP: nginx có `quic_bpf on` cho việc đó. Dùng chung một khoá reset cho các máy sẽ chấm dứt việc treo sớm hơn, nhưng chỉ biến timeout thành reset, và RFC 9000 cảnh báo không nên làm vậy ở nơi kẻ tấn công tác động được tới việc định tuyến.',
  ),
};
