import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type Packet, type StatePanel, type Trace, type TraceBuilder, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { terminal } from '../kernel-keep/kernel';
import { bindConflict, dig, findListener, getentHosts, listenRow, lookup, RESOLVED_STUB, ssPanel, TIME_WAIT_S, users, type Listener, type Resolver } from './net';

/**
 * Three traces of web01's own sockets and resolver: which address a listener
 * is bound to, which side of a closed connection keeps state, and why dig
 * and the application can disagree about a name. Whether a connection is
 * accepted, whether bind() fails and what a name resolves to is computed by
 * the model in net.ts.
 */

const HOST = 'web01';
const LAN = '10.0.1.20';
const LAPTOP = '10.0.1.50';
const PORT = 8080;

// --- 1. Bound to which address? -----------------------------------------------------------------

const BIND_NODES: TraceNode[] = [
  { id: 'laptop', kind: 'client', label: L('Your laptop', 'Laptop của bạn'), caption: LAPTOP, position: { x: 0, y: 40 } },
  { id: 'curl', kind: 'process', label: L(`curl on ${HOST}`, `curl trên ${HOST}`), caption: '127.0.0.1', position: { x: 0, y: 240 } },
  { id: 'kernel', kind: 'server', label: L(`Kernel of ${HOST}`, `Kernel của ${HOST}`), caption: `ens5 ${LAN} · lo 127.0.0.1`, position: { x: 280, y: 140 } },
  { id: 'api', kind: 'process', label: same('api.service'), caption: L(`port ${PORT}`, `cổng ${PORT}`), position: { x: 560, y: 140 } },
];
const BIND_LINKS: TraceLink[] = [
  { id: 'laptop-kernel', a: 'laptop', b: 'kernel', label: `TCP ${PORT} · ens5` },
  { id: 'curl-kernel', a: 'curl', b: 'kernel', label: `TCP ${PORT} · lo` },
  { id: 'kernel-api', a: 'kernel', b: 'api', label: 'bind · listen · accept', logical: true },
];

const api = (addr: string, pid: number, v6only = false): Listener => ({ addr, port: PORT, v6only, backlog: 4096, name: 'api', pid, fd: 7 });
const OLD = api('127.0.0.1', 2214);
const NEW = api('0.0.0.0', 2391);
const FINAL = api('0.0.0.0', 2402);

const listeners = (id: string, sockets: Listener[]): StatePanel => ssPanel(id, 'kernel', "ss -ltnp 'sport = :8080'", sockets.map((socket) => listenRow(socket)));

function tcpPacket(id: string, src: string, dst: string, flags: 'SYN' | 'RST, ACK'): Packet {
  return {
    id,
    summary: `${src} > ${dst}: [${flags}]`,
    tone: 'tcp',
    layers: [
      { name: 'IPv4', summary: `${src.split(':')[0]} > ${dst.split(':')[0]}`, fields: [{ name: 'Source', value: src.split(':')[0] ?? src }, { name: 'Destination', value: dst.split(':')[0] ?? dst }] },
      { name: 'TCP', summary: `[${flags}]`, fields: [{ name: 'Source port', value: src.split(':')[1] ?? '' }, { name: 'Destination port', value: dst.split(':')[1] ?? '' }, { name: 'Flags', value: flags }] },
    ],
  };
}

/** One connection attempt, decided by the listener lookup. Returns whether it was accepted. */
function knock(t: TraceBuilder, sockets: Listener[], from: 'laptop' | 'curl', texts: { ask: LocalizedText; hit: LocalizedText; miss: LocalizedText }): boolean {
  const target = from === 'curl' ? '127.0.0.1' : LAN;
  const source = `${from === 'curl' ? '127.0.0.1' : LAPTOP}:${from === 'curl' ? 51_840 : 58_312 + t.stepCount}`;
  t.hop(from, 'kernel', {
    duration: 1,
    title: same(`curl http://${target}:${PORT}/healthz`),
    detail: texts.ask,
    packet: tcpPacket(`syn-${t.stepCount}`, source, `${target}:${PORT}`, 'SYN'),
  });
  if (findListener(sockets, target, PORT)) {
    t.hop('kernel', 'api', { duration: 1, status: 'success', title: same('200 OK'), detail: texts.hit });
    return true;
  }
  t.hop('kernel', from, {
    duration: 1,
    status: 'error',
    title: same('RST: Connection refused'),
    detail: texts.miss,
    packet: tcpPacket(`rst-${t.stepCount}`, `${target}:${PORT}`, source, 'RST, ACK'),
  });
  return false;
}

export function bindScenario(): Trace {
  const t = traceBuilder({ id: 'linux-net-bind', title: L('Bound to which address?', 'Gắn với địa chỉ nào?'), nodes: BIND_NODES, links: BIND_LINKS, lanes: ['laptop', 'curl', 'kernel', 'api'] });

  t.phase(L('As shipped: bound to 127.0.0.1', 'Cấu hình ban đầu: gắn vào 127.0.0.1'));
  t.hop('api', 'kernel', {
    duration: 1,
    title: same(`bind(7, 127.0.0.1:${PORT}) · listen(7, 4096)`),
    detail: L(
      'Many frameworks bind to loopback by default, which is a sensible choice for a development machine. `ss -ltnp` shows it in the Local Address column: this socket exists only for connections addressed to 127.0.0.1.',
      'Nhiều framework mặc định gắn vào loopback, một lựa chọn hợp lý trên máy phát triển. `ss -ltnp` cho thấy điều đó ở cột Local Address: socket này chỉ tồn tại cho những kết nối gửi tới 127.0.0.1.',
    ),
    state: [listeners('ss-loopback', [OLD])],
  });
  const local = knock(t, [OLD], 'curl', {
    ask: L(`You test on ${HOST} itself. The packet never leaves the machine; it goes through the loopback interface \`lo\`.`, `Bạn thử ngay trên ${HOST}. Gói tin không hề rời khỏi máy; nó đi qua giao diện loopback \`lo\`.`),
    hit: L('Destination 127.0.0.1:8080 matches the socket. "Works on the server."', 'Đích 127.0.0.1:8080 khớp với socket. "Trên server chạy ngon mà."'),
    miss: L('No listener matches.', 'Không socket nào khớp.'),
  });
  const lanBefore = knock(t, [OLD], 'laptop', {
    ask: L(`From the laptop the destination is ${LAN}. Routing works, no firewall is in the way, and the SYN reaches the kernel of ${HOST}.`, `Từ laptop, đích là ${LAN}. Định tuyến ổn, không có tường lửa nào cản đường, và gói SYN tới được kernel của ${HOST}.`),
    hit: L('The connection is accepted.', 'Kết nối được chấp nhận.'),
    miss: L(
      `The kernel looks for a listener on ${LAN}:8080 or on a wildcard and finds only 127.0.0.1:8080, so it answers RST. "Connection refused" is good news in a way: the host is up and reachable, and the problem is on it. If the SYN had been dropped by a filter, curl would hang until it timed out instead.`,
      `Kernel tìm một socket lắng nghe trên ${LAN}:8080 hoặc trên địa chỉ đại diện, chỉ thấy 127.0.0.1:8080, nên trả lời RST. "Connection refused" theo một nghĩa nào đó là tin tốt: máy đang sống và tới được, vấn đề nằm ngay trên nó. Nếu gói SYN bị một bộ lọc bỏ đi, curl sẽ treo cho tới khi hết thời gian chờ.`,
    ),
  });

  t.phase(L('Second try: the port is taken', 'Lần thử hai: cổng đã có chủ'));
  const conflict = bindConflict([OLD], NEW);
  t.hop('api', 'kernel', {
    duration: 1,
    status: conflict ? 'error' : 'success',
    title: conflict ? same(`bind(7, 0.0.0.0:${PORT}) = -1 EADDRINUSE`) : same(`bind(7, 0.0.0.0:${PORT}) = 0`),
    detail: L(
      `You start a second copy by hand with \`--host 0.0.0.0\` and get "Address already in use". The wildcard covers every local IPv4 address, 127.0.0.1 included, and PID ${conflict?.pid ?? OLD.pid} already owns that one. \`ss -ltnp\` names the owner; run it as root, or the Process column stays empty for other users' processes.`,
      `Bạn tự chạy một bản thứ hai với \`--host 0.0.0.0\` và nhận "Address already in use". Địa chỉ đại diện bao trùm mọi địa chỉ IPv4 của máy, kể cả 127.0.0.1, mà địa chỉ đó đã thuộc về PID ${conflict?.pid ?? OLD.pid}. \`ss -ltnp\` cho biết ai là chủ; hãy chạy bằng root, nếu không cột Process sẽ trống với tiến trình của user khác.`,
    ),
    state: [listeners('ss-conflict', [OLD])],
  });

  t.phase(L('Fixed: bound to 0.0.0.0', 'Đã sửa: gắn vào 0.0.0.0'));
  t.hop('api', 'kernel', {
    duration: 2,
    status: 'success',
    title: same(`systemctl restart api · bind(7, 0.0.0.0:${PORT}) = 0`),
    detail: L(
      `The unit file now passes \`--host 0.0.0.0\`; the old process is gone, so the port is free. 0.0.0.0 means "any IPv4 address of this host", not "the internet". It does mean every interface, though, so decide who may reach it: bind to ${LAN} instead, or filter on INPUT.`,
      `File unit giờ truyền \`--host 0.0.0.0\`; tiến trình cũ đã dừng nên cổng trống. 0.0.0.0 nghĩa là "bất kỳ địa chỉ IPv4 nào của máy này", không phải "cả Internet". Nhưng nó đúng là mọi giao diện mạng, nên hãy quyết định ai được vào: gắn riêng vào ${LAN}, hoặc lọc ở chain INPUT.`,
    ),
    state: [listeners('ss-any', [FINAL])],
  });
  const lanAfter = knock(t, [FINAL], 'laptop', {
    ask: L('The same request from the laptop.', 'Vẫn yêu cầu đó từ laptop.'),
    hit: L(`${LAN}:8080 has no exact match, but the wildcard socket covers it.`, `${LAN}:8080 không có socket nào khớp chính xác, nhưng socket đại diện bao trùm nó.`),
    miss: L('Still no listener.', 'Vẫn không có socket nào.'),
  });

  const v6 = '2001:db8:1::20';
  const choices: Listener[] = [OLD, api(LAN, 1), FINAL, api('::', 1), api('::', 1, true)];
  const verdict = (socket: Listener, target: string) => (findListener([socket], target, PORT) ? L('accept', 'chấp nhận') : 'RST');
  t.phase(L('All the choices', 'Mọi lựa chọn'));
  t.local('kernel', {
    title: L('One port, five ways to bind it', 'Một cổng, năm cách gắn'),
    detail: L(
      'The columns are the address the client connects to. A socket on `[::]` normally accepts IPv4 as well, and `ss` prints it as `*:8080`; if the program sets `IPV6_V6ONLY` (sshd does), `ss` prints `[::]:8080` and IPv4 needs a second socket. So `[::]:22` next to `0.0.0.0:22` is two sockets, and a lone `*:8080` serves both families.',
      'Các cột là địa chỉ mà client kết nối tới. Socket trên `[::]` thường nhận cả IPv4, và `ss` in nó thành `*:8080`; nếu chương trình đặt `IPV6_V6ONLY` (như sshd), `ss` in `[::]:8080` và IPv4 cần một socket thứ hai. Vì vậy `[::]:22` nằm cạnh `0.0.0.0:22` là hai socket, còn một dòng `*:8080` duy nhất phục vụ cả hai họ địa chỉ.',
    ),
    state: [
      {
        id: 'bind-matrix',
        nodeId: 'kernel',
        title: L('Who gets in', 'Ai vào được'),
        columns: ['ss Local Address', '→ 127.0.0.1', `→ ${LAN}`, `→ ${v6}`],
        rows: choices.map((socket) => [listenRow(socket).local.join(':'), verdict(socket, '127.0.0.1'), verdict(socket, LAN), verdict(socket, v6)]),
      },
    ],
  });

  return t.build(
    {
      ok: local && !lanBefore && lanAfter,
      code: 'bound',
      summary: L(
        'Refused from the network while bound to 127.0.0.1, accepted once bound to 0.0.0.0. The Local Address column of ss -ltnp had the answer from the start.',
        'Bị từ chối từ mạng khi gắn vào 127.0.0.1, được chấp nhận khi gắn vào 0.0.0.0. Cột Local Address của ss -ltnp có sẵn câu trả lời từ đầu.',
      ),
    },
    { localhost: local, lanBefore, rebind: conflict ? 'EADDRINUSE' : 'ok', lanAfter },
  );
}

// --- 2. Who closes first? -----------------------------------------------------------------------

const PEER = '10.0.2.40';
const WORKER_PID = 3120;
/** The default soft RLIMIT_NOFILE, which is also what systemd gives a service. */
const NOFILE = 1024;
const BASE_FDS = 14;
const LEAK_PER_MIN = 6;
/** The last full minute in which the worker can still open a socket. */
export const MINUTES_TO_EMFILE = Math.floor((NOFILE - BASE_FDS) / LEAK_PER_MIN);

const CLOSE_NODES: TraceNode[] = [
  { id: 'worker', kind: 'process', label: same('worker'), caption: `PID ${WORKER_PID} · ${HOST}`, position: { x: 0, y: 140 } },
  { id: 'kernel', kind: 'server', label: L(`Kernel of ${HOST}`, `Kernel của ${HOST}`), caption: LAN, position: { x: 280, y: 140 } },
  { id: 'peer', kind: 'server', label: L('Inventory API', 'Inventory API'), caption: `${PEER}:8080`, position: { x: 560, y: 140 } },
];
const CLOSE_LINKS: TraceLink[] = [
  { id: 'worker-kernel', a: 'worker', b: 'kernel', label: 'close() · read()', logical: true },
  { id: 'kernel-peer', a: 'kernel', b: 'peer', label: 'TCP' },
];

const hhmm = (minutes: number) => `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')} min`;
const hhmmVi = (minutes: number) => `${Math.floor(minutes / 60)} giờ ${minutes % 60} phút`;

export function closeScenario(): Trace {
  const t = traceBuilder({ id: 'linux-net-close', title: L('Who closes first?', 'Ai đóng trước?'), nodes: CLOSE_NODES, links: CLOSE_LINKS, lanes: ['worker', 'kernel', 'peer'] });

  t.phase(L('We close first: TIME-WAIT', 'Phía ta đóng trước: TIME-WAIT'));
  t.hop('worker', 'kernel', {
    duration: 1,
    title: same('close(9)'),
    detail: L('The worker has its answer and closes the socket. For the program it is over: descriptor 9 is free again.', 'Worker đã có câu trả lời và đóng socket. Với chương trình thế là xong: descriptor 9 lại được tự do.'),
  });
  t.hop('kernel', 'peer', { duration: 1, title: same('FIN'), detail: L('The kernel sends the FIN on its own from here on.', 'Từ đây kernel tự lo việc gửi FIN.') });
  t.hop('peer', 'kernel', { duration: 1, title: same('ACK, FIN'), detail: L('The peer agrees and closes its side as well.', 'Phía bên kia đồng ý và cũng đóng chiều của nó.') });
  t.hop('kernel', 'peer', {
    duration: 1,
    status: 'success',
    title: same('ACK → TIME-WAIT'),
    detail: L(
      `The side that closed first keeps the connection in TIME-WAIT for ${TIME_WAIT_S} s, so that late packets cannot leak into a new connection with the same ports. There is no process in the row, because none is involved: it is a small kernel record with a timer and no file descriptor. Thousands of these are normal on a busy host. They matter only for the ports they hold.`,
      `Phía đóng trước giữ kết nối ở TIME-WAIT trong ${TIME_WAIT_S} giây, để các gói đến muộn không lọt vào một kết nối mới dùng lại đúng cặp cổng đó. Dòng này không có tiến trình nào, vì chẳng tiến trình nào liên quan: nó là một bản ghi nhỏ trong kernel với một bộ đếm giờ và không có file descriptor. Hàng nghìn dòng như vậy là bình thường trên một máy bận. Chúng chỉ đáng bận tâm vì những cổng chúng đang giữ.`,
    ),
    state: [ssPanel('ss-timewait', 'kernel', 'ss -tanpo state time-wait', [{ recvQ: 0, sendQ: 0, local: [LAN, 41_872], peer: [PEER, 8080], extra: `timer:(timewait,${TIME_WAIT_S - 1}sec,0)` }])],
  });
  t.local('kernel', {
    wait: TIME_WAIT_S * 1000,
    title: L(`${TIME_WAIT_S} s later: gone`, `${TIME_WAIT_S} giây sau: biến mất`),
    detail: L('The timer runs out and the kernel forgets the connection. Nobody had to do anything.', 'Bộ đếm giờ hết và kernel quên kết nối đó. Không ai phải làm gì.'),
    state: [terminal('ss-gone', 'kernel', 'ss -Htan state time-wait | wc -l', ['0'])],
  });

  t.phase(L('The peer closes first: CLOSE-WAIT', 'Bên kia đóng trước: CLOSE-WAIT'));
  t.hop('peer', 'kernel', {
    duration: 1,
    title: same('FIN'),
    detail: L('Another connection. The API answered 404, and the branch of the worker\'s code that handles "not found" returned without closing the socket. After its keep-alive timeout the API closes the idle connection.', 'Một kết nối khác. API trả lời 404, và nhánh mã xử lý "không tìm thấy" của worker return mà không đóng socket. Hết thời gian keep-alive, API đóng kết nối đang rảnh.'),
  });
  t.hop('kernel', 'peer', {
    duration: 1,
    status: 'error',
    title: same('ACK → CLOSE-WAIT'),
    detail: L(
      `The kernel acknowledges the FIN and now waits for one thing: that the program calls \`close()\`. It cannot do that for the program, which might still have data to send. So CLOSE-WAIT has no timer at all, and it names its owner: \`worker\`, descriptor 9. The \`Recv-Q\` of 1 is the FIN itself, which the worker has never read.`,
      `Kernel xác nhận gói FIN và giờ chỉ chờ một việc: chương trình gọi \`close()\`. Nó không thể làm thay, vì biết đâu chương trình vẫn còn dữ liệu muốn gửi. Vì thế CLOSE-WAIT không có bộ đếm giờ nào, và nó chỉ đích danh chủ nhân: \`worker\`, descriptor 9. \`Recv-Q\` bằng 1 chính là gói FIN mà worker chưa bao giờ đọc.`,
    ),
    state: [ssPanel('ss-closewait', 'kernel', 'sudo ss -tnpo state close-wait', [{ recvQ: 1, sendQ: 0, local: [LAN, 42_016], peer: [PEER, 8080], extra: users('worker', WORKER_PID, 9) }])],
  });

  t.phase(L('The leak adds up', 'Rò rỉ dồn lại'));
  const samples = [1, 60, 120, MINUTES_TO_EMFILE];
  t.local('worker', {
    wait: MINUTES_TO_EMFILE * 60_000,
    status: 'error',
    title: L(`${LEAK_PER_MIN} leaked sockets a minute`, `Mỗi phút rò ${LEAK_PER_MIN} socket`),
    detail: L(
      `Every "not found" leaves one more behind. No sysctl puts a time limit on CLOSE-WAIT: as long as the program holds the descriptor, the kernel has to assume it still wants the connection. The number only ever goes up, and that slope is the signature of a missing \`close()\` in the program.`,
      `Mỗi lần "không tìm thấy" lại để lại thêm một socket. Không sysctl nào đặt thời hạn cho CLOSE-WAIT: chừng nào chương trình còn giữ descriptor, kernel phải coi như nó vẫn cần kết nối. Con số chỉ có tăng, và chính độ dốc đó là dấu vết của một lời gọi \`close()\` bị thiếu trong chương trình.`,
    ),
    state: [
      {
        id: 'leak',
        nodeId: 'worker',
        title: L('Since the last restart', 'Kể từ lần khởi động gần nhất'),
        columns: ['uptime', 'ss -Htn state close-wait | wc -l', `ls /proc/${WORKER_PID}/fd | wc -l`, 'ulimit -n'],
        rows: samples.map((minutes) => [hhmm(minutes), String(minutes * LEAK_PER_MIN), String(BASE_FDS + minutes * LEAK_PER_MIN), String(NOFILE)]),
      },
    ],
  });
  t.hop('worker', 'kernel', {
    duration: 1,
    status: 'error',
    title: same('socket(AF_INET, SOCK_STREAM, 0) = -1 EMFILE'),
    detail: L(
      `After ${hhmm(MINUTES_TO_EMFILE)} the process is at its limit of ${NOFILE} open files, and it can open neither sockets nor files: "Too many open files". Raising \`LimitNOFILE=\` only buys more hours.`,
      `Sau ${hhmmVi(MINUTES_TO_EMFILE)}, tiến trình chạm giới hạn ${NOFILE} file mở, và không mở được cả socket lẫn file: "Too many open files". Tăng \`LimitNOFILE=\` chỉ mua thêm vài giờ.`,
    ),
  });
  t.local('worker', {
    title: L('Restart: zero again, for now', 'Khởi động lại: về 0, tạm thời'),
    detail: L(
      'When a process exits, the kernel closes all its descriptors, so a restart clears every CLOSE-WAIT at once and "fixes" the service for another few hours. The real fix is in the code: close the socket on every path, with `defer resp.Body.Close()`, `with` or try-with-resources.',
      'Khi một tiến trình kết thúc, kernel đóng mọi descriptor của nó, nên khởi động lại sẽ xoá sạch CLOSE-WAIT trong một lần và "sửa" được service thêm vài giờ. Cách sửa thật nằm trong mã nguồn: đóng socket trên mọi nhánh, bằng `defer resp.Body.Close()`, `with` hoặc try-with-resources.',
    ),
  });

  return t.build(
    {
      ok: false,
      code: 'close-wait-leak',
      summary: L(
        `TIME-WAIT cleared itself after ${TIME_WAIT_S} s. CLOSE-WAIT grew until the worker ran out of file descriptors after ${hhmm(MINUTES_TO_EMFILE)}: an application bug.`,
        `TIME-WAIT tự hết sau ${TIME_WAIT_S} giây. CLOSE-WAIT tăng mãi cho tới khi worker cạn file descriptor sau ${hhmmVi(MINUTES_TO_EMFILE)}: đó là lỗi của ứng dụng.`,
      ),
    },
    { timeWaitSeconds: TIME_WAIT_S, minutesToEmfile: MINUTES_TO_EMFILE, leaked: MINUTES_TO_EMFILE * LEAK_PER_MIN },
  );
}

// --- 3. Who answers the name? -------------------------------------------------------------------

const NAME = 'db.internal';
const OLD_DB = '10.0.2.15';
const NEW_DB = '10.0.2.16';
const DNS = '10.0.0.2';

const NAME_NODES: TraceNode[] = [
  { id: 'dig', kind: 'process', label: same('dig'), caption: 'DNS client', position: { x: 0, y: 40 } },
  { id: 'app', kind: 'process', label: same('orders.service'), caption: 'getaddrinfo()', position: { x: 0, y: 240 } },
  { id: 'nss', kind: 'service', label: L('glibc resolver (NSS)', 'Bộ phân giải của glibc (NSS)'), caption: '/etc/nsswitch.conf', position: { x: 260, y: 240 } },
  { id: 'hosts', kind: 'storage', label: same('/etc/hosts'), caption: HOST, position: { x: 520, y: 340 } },
  { id: 'dns', kind: 'dns', label: L('DNS server', 'Máy chủ DNS'), caption: DNS, position: { x: 520, y: 40 } },
  { id: 'olddb', kind: 'database', label: L('Old primary (powered off)', 'Primary cũ (đã tắt)'), caption: OLD_DB, position: { x: 260, y: 440 } },
  { id: 'newdb', kind: 'database', label: L('New primary', 'Primary mới'), caption: NEW_DB, position: { x: 0, y: 440 } },
];
const NAME_LINKS: TraceLink[] = [
  { id: 'dig-dns', a: 'dig', b: 'dns', label: 'UDP 53' },
  { id: 'app-nss', a: 'app', b: 'nss', label: 'getaddrinfo()', logical: true },
  { id: 'nss-hosts', a: 'nss', b: 'hosts', label: 'files', logical: true },
  { id: 'nss-dns', a: 'nss', b: 'dns', label: 'dns · UDP 53' },
  { id: 'app-olddb', a: 'app', b: 'olddb', label: 'TCP 5432' },
  { id: 'app-newdb', a: 'app', b: 'newdb', label: 'TCP 5432' },
];

/** web01 after the failover: DNS is up to date, but someone pinned the old address in /etc/hosts months ago. */
export const STALE: Resolver = {
  nsswitch: ['files', 'dns'],
  hosts: [['127.0.0.1', 'localhost'], ['127.0.1.1', HOST], [OLD_DB, `${NAME} db`]],
  nameserver: DNS,
  zone: { [NAME]: NEW_DB },
};
export const CLEANED: Resolver = { ...STALE, hosts: STALE.hosts.filter(([addr]) => addr !== OLD_DB) };

const filePanel = (id: string, nodeId: string, path: string, lines: string[]): StatePanel => terminal(id, nodeId, `cat ${path}`, lines, same(path));
const hostsPanel = (resolver: Resolver, id: string) => filePanel(id, 'hosts', '/etc/hosts', resolver.hosts.map(([addr, names]) => `${addr} ${names}`));

export function namesScenario(): Trace {
  const t = traceBuilder({ id: 'linux-net-names', title: L('dig is right, the application is wrong', 'dig đúng, ứng dụng sai'), nodes: NAME_NODES, links: NAME_LINKS, lanes: ['newdb', 'olddb', 'app', 'dig', 'nss', 'hosts', 'dns'] });

  t.phase(L('After the failover: ask DNS', 'Sau failover: hỏi DNS'));
  t.hop('dig', 'dns', {
    duration: 1,
    title: same(`dig +short ${NAME}`),
    detail: L(
      'dig is a DNS client. It takes the server from `/etc/resolv.conf`, sends one query and prints the answer. It never looks at `/etc/nsswitch.conf` or `/etc/hosts`.',
      'dig là một DNS client. Nó lấy địa chỉ máy chủ từ `/etc/resolv.conf`, gửi một truy vấn rồi in câu trả lời. Nó không bao giờ nhìn vào `/etc/nsswitch.conf` hay `/etc/hosts`.',
    ),
    state: [filePanel('resolv-conf', 'dns', '/etc/resolv.conf', [`nameserver ${STALE.nameserver}`])],
  });
  t.hop('dns', 'dig', {
    duration: 1,
    status: 'success',
    title: same(dig(STALE, NAME) ?? 'NXDOMAIN'),
    detail: L('The new primary. "DNS is fine", says everyone, and it is.', 'Primary mới. "DNS ổn mà", ai cũng nói vậy, và đúng là ổn.'),
    state: [terminal('dig-out', 'dig', `dig +short ${NAME}`, [dig(STALE, NAME) ?? ''])],
  });

  t.phase(L('What the application asks', 'Ứng dụng hỏi thế nào'));
  t.hop('app', 'nss', {
    duration: 1,
    title: same(`getaddrinfo("${NAME}", "5432")`),
    detail: L(
      'Programs do not speak DNS themselves; they call `getaddrinfo()`. glibc reads the `hosts:` line of `/etc/nsswitch.conf` and asks those sources in that order, stopping at the first one that knows the name.',
      'Chương trình không tự nói chuyện bằng DNS; chúng gọi `getaddrinfo()`. glibc đọc dòng `hosts:` trong `/etc/nsswitch.conf` rồi hỏi các nguồn theo đúng thứ tự đó, dừng ở nguồn đầu tiên biết cái tên.',
    ),
    state: [terminal('nsswitch', 'nss', 'grep ^hosts: /etc/nsswitch.conf', [`hosts: ${STALE.nsswitch.join(' ')}`], same('/etc/nsswitch.conf'))],
  });
  const answer = lookup(STALE, NAME);
  t.hop('nss', 'hosts', {
    duration: 1,
    status: 'error',
    title: L(`"files" answers: ${answer?.addr}`, `"files" trả lời: ${answer?.addr}`),
    detail: L(
      'Months ago somebody pinned the name in `/etc/hosts` to get through a DNS outage and never removed the line. `files` comes before `dns`, so the DNS server is not even asked.',
      'Nhiều tháng trước, ai đó ghim tên này vào `/etc/hosts` để qua một đợt DNS hỏng rồi không bao giờ xoá dòng đó. `files` đứng trước `dns`, nên máy chủ DNS thậm chí không được hỏi tới.',
    ),
    state: [hostsPanel(STALE, 'hosts-stale')],
  });
  t.hop('app', 'olddb', {
    duration: 1000,
    status: 'dropped',
    title: same(`connect(${answer?.addr}:5432): Connection timed out`),
    detail: L('The old primary is powered off, so nothing answers the SYN. The log says "timed out", which sounds like a network or firewall problem.', 'Primary cũ đã tắt nên không ai trả lời gói SYN. Log ghi "timed out", nghe như lỗi mạng hay tường lửa.'),
  });

  t.phase(L('Ask the way the application asks', 'Hỏi đúng cách ứng dụng hỏi'));
  t.local('nss', {
    status: 'error',
    title: same(`getent hosts ${NAME}`),
    detail: L(
      `\`getent\` goes through nsswitch.conf like any program, and it shows the wrong address straight away. Look at the third row too: if \`/etc/resolv.conf\` points to systemd-resolved (${RESOLVED_STUB}, the default on Ubuntu), then \`dig\` repeats the mistake too, because resolved reads \`/etc/hosts\` before it asks upstream. Only \`dig @server\` is sure to ask that server.`,
      `\`getent\` đi qua nsswitch.conf như mọi chương trình, và nó cho thấy địa chỉ sai ngay lập tức. Để ý cả dòng thứ ba: nếu \`/etc/resolv.conf\` trỏ tới systemd-resolved (${RESOLVED_STUB}, mặc định trên Ubuntu) thì \`dig\` cũng lặp lại lỗi này, vì resolved đọc \`/etc/hosts\` trước khi hỏi máy chủ phía trên. Chỉ \`dig @server\` mới chắc chắn hỏi đúng máy chủ đó.`,
    ),
    state: [
      {
        id: 'compare',
        nodeId: 'nss',
        title: L('The same name, four ways', 'Cùng một tên, bốn cách hỏi'),
        columns: [L('command', 'lệnh'), '/etc/resolv.conf', L('answer', 'câu trả lời')],
        rows: [
          [`getent hosts ${NAME}`, DNS, lookup(STALE, NAME)?.addr ?? ''],
          [`dig +short ${NAME}`, DNS, dig(STALE, NAME) ?? ''],
          [`dig +short ${NAME}`, RESOLVED_STUB, dig({ ...STALE, nameserver: RESOLVED_STUB }, NAME) ?? ''],
          [`dig +short @${DNS} ${NAME}`, RESOLVED_STUB, dig({ ...STALE, nameserver: RESOLVED_STUB }, NAME, DNS) ?? ''],
        ],
      },
    ],
  });

  t.phase(L('Remove the pin', 'Gỡ dòng đã ghim'));
  t.hop('nss', 'hosts', {
    duration: 1,
    title: L('"files": not found, go on', '"files": không có, hỏi tiếp'),
    detail: L('The stale line is gone. `files` has no answer, so glibc moves on to the next source.', 'Dòng cũ đã bị xoá. `files` không có câu trả lời, nên glibc chuyển sang nguồn kế tiếp.'),
    state: [hostsPanel(CLEANED, 'hosts-clean')],
  });
  t.hop('nss', 'dns', {
    duration: 1,
    status: 'success',
    title: same(lookup(CLEANED, NAME)?.addr ?? ''),
    detail: L('Now both tools agree.', 'Giờ hai công cụ đã nói giống nhau.'),
    state: [terminal('getent-out', 'nss', `getent hosts ${NAME}`, getentHosts(CLEANED, NAME))],
  });
  const fixed = lookup(CLEANED, NAME)?.addr === NEW_DB;
  t.hop('app', 'newdb', {
    duration: 1,
    status: fixed ? 'success' : 'error',
    title: same(`connect(${lookup(CLEANED, NAME)?.addr}:5432)`),
    detail: L(
      'Connected after a restart. The restart matters: an address is looked up when a connection is made, and some runtimes and connection pools keep the old answer for as long as they live.',
      'Kết nối được sau khi khởi động lại. Việc khởi động lại là cần thiết: địa chỉ chỉ được tra khi mở kết nối, và một số runtime cùng connection pool giữ câu trả lời cũ suốt vòng đời của chúng.',
    ),
  });

  return t.build(
    {
      ok: fixed,
      code: 'resolved',
      summary: L(
        `dig said ${dig(STALE, NAME)}, the application used ${answer?.addr} from /etc/hosts. Test names with getent, which asks the way programs do.`,
        `dig nói ${dig(STALE, NAME)}, còn ứng dụng dùng ${answer?.addr} lấy từ /etc/hosts. Hãy kiểm tra tên bằng getent, thứ hỏi đúng cách chương trình hỏi.`,
      ),
    },
    { dig: dig(STALE, NAME) ?? '', getent: answer?.addr ?? '', source: answer?.source ?? '', digViaStub: dig({ ...STALE, nameserver: RESOLVED_STUB }, NAME) ?? '' },
  );
}

export const SCENARIO_TEXT: Record<'bind' | 'close' | 'names', { label: LocalizedText; description: LocalizedText }> = {
  bind: {
    label: L('Bound to which address?', 'Gắn với địa chỉ nào?'),
    description: L('A service that works on the server and is refused from everywhere else: 127.0.0.1, 0.0.0.0, [::] and "Address already in use".', 'Một service chạy tốt ngay trên server nhưng bị từ chối từ mọi nơi khác: 127.0.0.1, 0.0.0.0, [::] và "Address already in use".'),
  },
  close: {
    label: L('Who closes first?', 'Ai đóng trước?'),
    description: L('TIME-WAIT clears itself after a minute; CLOSE-WAIT waits for a close() that never comes, until the file descriptors run out.', 'TIME-WAIT tự hết sau một phút; CLOSE-WAIT chờ một lời gọi close() không bao giờ tới, cho tới khi cạn file descriptor.'),
  },
  names: {
    label: L('dig is right, the application is wrong', 'dig đúng, ứng dụng sai'),
    description: L('After a failover, DNS has the new address and the application still connects to the old one. getent shows why.', 'Sau một lần failover, DNS đã có địa chỉ mới mà ứng dụng vẫn kết nối tới địa chỉ cũ. getent cho thấy lý do.'),
  },
};
