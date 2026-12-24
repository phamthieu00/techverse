import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type StatePanel, type Trace, type TraceBuilder, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { terminal } from '../kernel-keep/kernel';
import { TIME_WAIT_S } from './net';

/**
 * Challenge: no ports left to call from. checkout on app01 prices every cart
 * with requests.get(), which opens a session, makes one call and closes it.
 * The client closes first, so app01 keeps every one of those connections in
 * TIME-WAIT for 60 s, and all of them go to one address, 10.0.2.30:8080.
 * With 28232 ephemeral ports that allows 470 new connections a second. The
 * sale needs 620 now and 1100 at 21:00, so connect() fails with
 * EADDRNOTAVAIL while the host, the network and the pricing service are fine.
 *
 * The model counts, second by second, the ports taken by connections opened
 * in the last 60 s. The few that are still open are ignored: about 19 at a
 * time against 28232. net.ipv4.tcp_tw_reuse stays at its default of 2, which
 * allows reuse on loopback only.
 */

const HOST = 'app01';
const PRICING = '10.0.2.30:8080';
const INVENTORY = '10.0.2.31:8080';
const PROCESSES = 4;
const THREADS = 16;
/** One call to the pricing service, in seconds. */
const CALL_S = 0.03;

/** Checkout requests per second; each makes exactly one call to the pricing service. */
export const RATE_BEFORE = 380;
export const RATE_NOW = 620;
export const RATE_PEAK = 1100;
/** How long each phase is played. */
const PHASE_S = 300;

type Client = 'per-call' | 'session-per-request' | 'shared-session';

export interface Host {
  /** net.ipv4.ip_local_port_range */
  range: [low: number, high: number];
  /** net.ipv4.tcp_fin_timeout: FIN-WAIT-2 only, so nothing below reads it. */
  finTimeout: number;
  nofile: number;
  client: Client;
}

export function brokenHost(): Host {
  return { range: [32_768, 60_999], finTimeout: 60, nofile: 1024, client: 'per-call' };
}

export const portCount = (host: Host) => host.range[1] - host.range[0] + 1;
/** New connections a second that one source address can sustain toward one destination. */
export const sustainable = (host: Host) => Math.floor(portCount(host) / TIME_WAIT_S);

/** New connections per second at a given request rate once traffic is steady. A shared pool only reuses. */
const newConnections = (host: Host, rate: number) => (host.client === 'shared-session' ? 0 : rate);

export interface Load {
  /** Second of the first EADDRNOTAVAIL, or undefined. */
  firstError?: number;
  /** Calls that failed during the phase. */
  failed: number;
  /** Ports in TIME-WAIT at the end of the phase. */
  timeWait: number;
}

/** Plays PHASE_S seconds at `rate`, starting from a steady `before`. */
export function playLoad(host: Host, before: number, rate: number): Load {
  const ports = portCount(host);
  const opened = Array.from({ length: TIME_WAIT_S }, () => Math.min(newConnections(host, before), sustainable(host)));
  let held = opened.reduce((sum, count) => sum + count, 0);
  let failed = 0;
  let firstError: number | undefined;
  for (let second = 0; second < PHASE_S; second += 1) {
    held -= opened[opened.length - TIME_WAIT_S] ?? 0;
    const wanted = newConnections(host, rate);
    const got = Math.min(wanted, ports - held);
    if (got < wanted) {
      failed += wanted - got;
      firstError ??= second;
    }
    opened.push(got);
    held += got;
  }
  return { firstError, failed, timeWait: held };
}

const now = (host: Host) => playLoad(host, RATE_BEFORE, RATE_NOW);

// --- Diagnostics ---------------------------------------------------------------------------------

const inFlight = (rate: number) => Math.ceil(rate * CALL_S);

export function journal(host: Host): string {
  const { failed } = now(host);
  const errorLine =
    `Dec 23 20:04:58 ${HOST} gunicorn[2231]: requests.exceptions.ConnectionError: HTTPConnectionPool(host='10.0.2.30', port=8080): Max retries exceeded with url: /v1/prices ` +
    "(Caused by NewConnectionError('<urllib3.connection.HTTPConnection object at 0x7f3c2a1d5f90>: Failed to establish a new connection: [Errno 99] Cannot assign requested address'))";
  return [
    `$ journalctl -u checkout --since 20:00 --until 20:05 | grep -c 'Errno 99'`,
    String(failed),
    `$ journalctl -u checkout --until 20:05 | grep 'Errno' | tail -1`,
    ...(failed > 0 ? [errorLine] : []),
  ].join('\n');
}

/** Ports a machine holds in TIME-WAIT toward one destination. Each (source, destination) pair has the whole range to itself. */
function portsHeld(host: Host, from: string, to: string): number {
  if (from === HOST && to === PRICING) return now(host).timeWait;
  return from === HOST && to === INVENTORY ? 38 : 4;
}

/** Change the source, then the destination: only the pair app01 → pricing has no port left. curl prints 000 when it got no response. */
export function crossCheck(host: Host): string {
  const pairs = [[HOST, PRICING], ['app02', PRICING], [HOST, INVENTORY]] as const;
  return pairs
    .flatMap(([from, to]) => [`${from}$ curl -s -o /dev/null -w '%{http_code}\\n' http://${to}/healthz`, portsHeld(host, from, to) < portCount(host) ? '200' : '000'])
    .join('\n');
}

/** `ss -s`, first two lines. TCP counts allocated sockets plus TIME-WAIT; "closed" includes TIME-WAIT. */
export function ssSummary(host: Host): string {
  const { timeWait } = now(host);
  const established = 41 + inFlight(RATE_NOW) + (host.client === 'shared-session' ? PROCESSES * THREADS : 0);
  const listening = 6;
  const unhashed = 3;
  return ['$ ss -s | head -2', `Total: ${established + listening + 148}`, `TCP:   ${established + listening + unhashed + timeWait} (estab ${established}, closed ${unhashed + timeWait}, orphaned 0, timewait ${timeWait})`].join('\n');
}

export function timeWaitByPeer(host: Host): string {
  const rows = [PRICING, INVENTORY, '10.0.1.9:5432'].map((peer): [number, string] => [portsHeld(host, HOST, peer), peer]);
  return [
    "$ ss -Htan state time-wait | awk '{print $4}' | sort | uniq -c | sort -rn | head -3",
    ...rows.filter(([count]) => count > 0).sort((a, b) => b[0] - a[0]).map(([count, peer]) => `${String(count).padStart(7)} ${peer}`),
  ].join('\n');
}

export function sysctls(host: Host): string {
  return [
    '$ sysctl net.ipv4.ip_local_port_range net.ipv4.tcp_fin_timeout net.ipv4.tcp_tw_reuse',
    `net.ipv4.ip_local_port_range = ${host.range[0]}\t${host.range[1]}`,
    `net.ipv4.tcp_fin_timeout = ${host.finTimeout}`,
    'net.ipv4.tcp_tw_reuse = 2',
  ].join('\n');
}

export function descriptors(host: Host): string {
  const perWorker = 12 + Math.ceil(inFlight(RATE_NOW) / PROCESSES);
  return [
    '$ for p in $(pgrep -f gunicorn); do ls /proc/$p/fd | wc -l; done',
    '11',
    ...Array.from({ length: PROCESSES }, () => String(perWorker)),
    '$ systemctl show checkout -p LimitNOFILESoft',
    `LimitNOFILESoft=${host.nofile}`,
  ].join('\n');
}

const CODE: Record<Client, string[]> = {
  'per-call': ['3:import requests', '14:    r = requests.get(f"{PRICING}/v1/prices", params={"sku": cart.skus}, timeout=2)'],
  'session-per-request': ['3:import requests', '14:    with requests.Session() as s:', '15:        r = s.get(f"{PRICING}/v1/prices", params={"sku": cart.skus}, timeout=2)'],
  'shared-session': ['3:import requests', '8:session = requests.Session()', `9:session.mount("http://", requests.adapters.HTTPAdapter(pool_maxsize=${THREADS}))`, '16:    r = session.get(f"{PRICING}/v1/prices", params={"sku": cart.skus}, timeout=2)'],
};

const CODE_GREP = "grep -nE 'requests|session|s\\.get' /srv/checkout/pricing.py";

export const clientCode = (host: Host): string => [`$ ${CODE_GREP}`, ...CODE[host.client]].join('\n');

// --- Fixes ---------------------------------------------------------------------------------------

type FixId = 'fin-timeout' | 'port-range' | 'nofile' | 'session-per-request' | 'shared-session';

const FIX_COMMAND: Record<FixId, string> = {
  'fin-timeout': '$ echo "net.ipv4.tcp_fin_timeout = 15" | sudo tee /etc/sysctl.d/90-tcp.conf && sudo sysctl --system',
  'port-range': '$ echo "net.ipv4.ip_local_port_range = 1024 65535" | sudo tee /etc/sysctl.d/90-ports.conf && sudo sysctl --system',
  nofile: 'checkout.service.d/override.conf: LimitNOFILE=65536',
  'session-per-request': 'pricing.py: with requests.Session() as s: r = s.get(…)',
  'shared-session': `pricing.py: session = requests.Session(); session.mount("http://", HTTPAdapter(pool_maxsize=${THREADS}))`,
};
const FIX_IDS = Object.keys(FIX_COMMAND) as FixId[];

export function applyFix(fix: FixId, host: Host): Host {
  switch (fix) {
    case 'fin-timeout':
      return { ...host, finTimeout: 15 };
    case 'port-range':
      return { ...host, range: [1024, 65_535] };
    case 'nofile':
      return { ...host, nofile: 65_536 };
    case 'session-per-request':
    case 'shared-session':
      return { ...host, client: fix };
  }
}

// --- Trace ---------------------------------------------------------------------------------------

const NODES: TraceNode[] = [
  { id: 'shoppers', kind: 'client', label: L('Shoppers', 'Người mua'), caption: 'POST /checkout', position: { x: 0, y: 140 } },
  { id: 'checkout', kind: 'process', label: same('checkout'), caption: L(`gunicorn · ${PROCESSES} × ${THREADS} threads`, `gunicorn · ${PROCESSES} × ${THREADS} thread`), position: { x: 230, y: 140 } },
  { id: 'kernel', kind: 'server', label: L(`Kernel of ${HOST}`, `Kernel của ${HOST}`), caption: L('10.0.1.20 · ephemeral ports', '10.0.1.20 · cổng ephemeral'), position: { x: 460, y: 140 } },
  { id: 'pricing', kind: 'server', label: same('pricing'), caption: PRICING, position: { x: 690, y: 140 } },
];
const LINKS: TraceLink[] = [
  { id: 'shoppers-checkout', a: 'shoppers', b: 'checkout', label: 'HTTPS' },
  { id: 'checkout-kernel', a: 'checkout', b: 'kernel', label: 'connect() · close()', logical: true },
  { id: 'kernel-pricing', a: 'kernel', b: 'pricing', label: 'TCP 8080' },
];

/** Connections held open between calls. Without a pool there are none to speak of. */
const pooledPorts = (host: Host) => (host.client === 'shared-session' ? PROCESSES * THREADS : 0);

function portsPanel(host: Host, load: Load, rate: number, id: string): StatePanel {
  return {
    id,
    nodeId: 'kernel',
    title: L(`Ports of ${HOST} toward ${PRICING}`, `Cổng của ${HOST} tới ${PRICING}`),
    columns: ['ip_local_port_range', 'ESTAB', 'TIME-WAIT', L('free', 'còn trống'), 'connect()/s', L(`max/s (÷ ${TIME_WAIT_S} s)`, `tối đa/s (÷ ${TIME_WAIT_S} s)`)],
    rows: [[`${host.range[0]} ${host.range[1]} (${portCount(host)})`, String(pooledPorts(host)), String(load.timeWait), String(portCount(host) - pooledPorts(host) - load.timeWait), String(newConnections(host, rate)), String(sustainable(host))]],
  };
}

function playPhase(t: TraceBuilder, host: Host, before: number, rate: number, label: LocalizedText): Load {
  const load = playLoad(host, before, rate);
  const total = rate * PHASE_S;
  const pct = Math.round((load.failed / total) * 100);
  const pooled = host.client === 'shared-session';
  t.phase(label);
  t.hop('shoppers', 'checkout', { duration: 1, title: L(`${rate} checkouts a second`, `${rate} lượt thanh toán mỗi giây`), detail: L('Every checkout asks the pricing service once.', 'Mỗi lượt thanh toán hỏi service giá một lần.') });
  t.hop('checkout', 'kernel', {
    duration: 1000,
    title: pooled ? L(`Reuse ${PROCESSES * THREADS} open connections`, `Dùng lại ${PROCESSES * THREADS} kết nối đang mở`) : L(`${rate} connect() and close() a second`, `${rate} lần connect() và close() mỗi giây`),
    detail: pooled
      ? L('Each thread takes a connection from the pool, sends its request and puts the connection back. Nothing is closed, so nothing enters TIME-WAIT.', 'Mỗi thread lấy một kết nối từ pool, gửi request rồi trả kết nối lại. Không có gì bị đóng nên không có gì vào TIME-WAIT.')
      : L(
          `Every call opens a connection, uses it once and closes it. \`connect()\` picks a free local port from \`ip_local_port_range\`; since ${HOST} is the side that closes first, that port then stays in TIME-WAIT toward ${PRICING} for ${TIME_WAIT_S} s.`,
          `Mỗi lần gọi mở một kết nối, dùng đúng một lần rồi đóng. \`connect()\` chọn một cổng cục bộ còn trống trong \`ip_local_port_range\`; vì ${HOST} là phía đóng trước, cổng đó nằm lại ở TIME-WAIT tới ${PRICING} trong ${TIME_WAIT_S} giây.`,
        ),
  });
  if (load.firstError === undefined) {
    t.hop('kernel', 'pricing', {
      duration: PHASE_S * 1000,
      status: 'success',
      title: L('Every call goes through', 'Mọi lần gọi đều đi qua'),
      detail: pooled
        ? L('The request rate no longer matters to the port table: it needs as many ports as there are threads.', 'Số request mỗi giây không còn ảnh hưởng tới bảng cổng: chỉ cần số cổng bằng số thread.')
        : L(`${load.timeWait} ports are waiting, out of ${portCount(host)}.`, `${load.timeWait} cổng đang chờ, trên tổng số ${portCount(host)}.`),
      state: [portsPanel(host, load, rate, `ports-${rate}`)],
    });
    return load;
  }
  t.local('kernel', {
    wait: load.firstError * 1000,
    status: 'error',
    title: load.firstError === 0 ? L('No free port from the first second', 'Hết cổng trống ngay từ giây đầu') : L(`After ${load.firstError} s: no free port`, `Sau ${load.firstError} giây: hết cổng trống`),
    detail: L(
      `${portCount(host)} ports, each blocked for ${TIME_WAIT_S} s, allow ${sustainable(host)} new connections a second to one destination. The service asks for ${rate}.`,
      `${portCount(host)} cổng, mỗi cổng bị giữ ${TIME_WAIT_S} giây, chỉ cho phép ${sustainable(host)} kết nối mới mỗi giây tới một đích. Service cần ${rate}.`,
    ),
    state: [portsPanel(host, load, rate, `ports-${rate}`)],
  });
  t.hop('kernel', 'checkout', {
    duration: 1,
    status: 'error',
    title: same('connect() = -1 EADDRNOTAVAIL (Cannot assign requested address)'),
    detail: L(
      `No packet is sent; the call fails inside ${HOST}. Over five minutes ${load.failed} of ${total} checkouts fail (${pct}%), and the pricing service never sees them.`,
      `Không gói tin nào được gửi đi; lời gọi thất bại ngay trong ${HOST}. Trong năm phút, ${load.failed} trên ${total} lượt thanh toán thất bại (${pct}%), và service giá không hề thấy chúng.`,
    ),
  });
  return load;
}

function evening(host: Host, id: string, applied?: string): Trace {
  const t = traceBuilder({ id, title: L('No ports left to call from', 'Hết cổng để gọi đi'), nodes: NODES, links: LINKS, lanes: ['shoppers', 'checkout', 'kernel', 'pricing'] });
  if (applied) {
    t.phase(L('The fix', 'Bản sửa'));
    t.local(applied.startsWith('$') ? 'kernel' : 'checkout', {
      title: same(applied),
      detail: L('Applied, and the service restarted where needed.', 'Đã áp dụng, và khởi động lại service khi cần.'),
      ...(host.client === 'per-call' ? {} : { state: [terminal('code', 'checkout', CODE_GREP, CODE[host.client], same('pricing.py'))] }),
    });
  }
  const sale = playPhase(t, host, RATE_BEFORE, RATE_NOW, L('The sale as it runs now', 'Đợt giảm giá lúc này'));
  const peak = playPhase(t, host, RATE_NOW, RATE_PEAK, L('21:00, the forecast peak', '21:00, đỉnh tải dự báo'));
  const ok = sale.failed === 0 && peak.failed === 0;
  return t.build(
    {
      ok,
      code: ok ? 'reused' : 'eaddrnotavail',
      summary: L(
        `Failed calls in five minutes: ${sale.failed} at ${RATE_NOW}/s, ${peak.failed} at ${RATE_PEAK}/s.`,
        `Số lần gọi thất bại trong năm phút: ${sale.failed} ở mức ${RATE_NOW}/giây, ${peak.failed} ở mức ${RATE_PEAK}/giây.`,
      ),
    },
    { failedNow: sale.failed, failedPeak: peak.failed, sustainable: sustainable(host), timeWait: sale.timeWait },
  );
}

const FEEDBACK: Record<FixId, (host: Host) => LocalizedText> = {
  'fin-timeout': (host) =>
    L(
      `This is the most repeated wrong advice on the subject. \`tcp_fin_timeout\` limits how long a connection the program has already closed may wait in FIN-WAIT-2 for the peer's FIN. TIME-WAIT is a constant ${TIME_WAIT_S} s in the kernel source, and no sysctl shortens it. The host can still open ${sustainable(host)} connections a second, and calls keep failing.`,
      `Đây là lời khuyên sai được chép đi chép lại nhiều nhất về chủ đề này. \`tcp_fin_timeout\` giới hạn thời gian một kết nối mà chương trình đã đóng được phép nằm ở FIN-WAIT-2 chờ gói FIN của bên kia. TIME-WAIT là hằng số ${TIME_WAIT_S} giây trong mã nguồn kernel, và không sysctl nào rút ngắn được nó. Máy vẫn chỉ mở được ${sustainable(host)} kết nối mỗi giây, và các lần gọi vẫn tiếp tục thất bại.`,
    ),
  'port-range': (host) =>
    L(
      `It holds for now: ${portCount(host)} ports sustain ${sustainable(host)} connections a second. At ${RATE_PEAK} a second the errors are back, and a port number has 16 bits, so there is nothing left to widen. The range now also includes ports your own services listen on: an outgoing call can be using 8080 at the moment a service wants to bind it, unless you list it in \`ip_local_reserved_ports\`.`,
      `Lúc này thì trụ được: ${portCount(host)} cổng đủ cho ${sustainable(host)} kết nối mỗi giây. Ở mức ${RATE_PEAK} mỗi giây, lỗi quay lại, mà số hiệu cổng chỉ có 16 bit nên không còn gì để nới thêm. Dải này giờ còn trùm cả những cổng mà service của chính bạn lắng nghe: một lời gọi đi có thể đang chiếm 8080 đúng lúc một service muốn bind nó, trừ khi bạn liệt kê cổng đó trong \`ip_local_reserved_ports\`.`,
    ),
  nofile: () =>
    L(
      'Running out of descriptors gives a different error: `[Errno 24] Too many open files` (EMFILE). Here each process has fewer than 20 open, and sockets in TIME-WAIT have no descriptor at all. The missing resource is a local port, not a file.',
      'Cạn descriptor cho ra một lỗi khác: `[Errno 24] Too many open files` (EMFILE). Ở đây mỗi tiến trình mở chưa tới 20 file, và socket ở TIME-WAIT hoàn toàn không có descriptor. Thứ đang thiếu là cổng cục bộ, không phải file.',
    ),
  'session-per-request': () =>
    L(
      `A session is the right tool with the wrong lifetime. \`with\` closes the session, and its connection, at the end of every checkout. Each checkout makes one call, so there are still ${RATE_NOW} new connections a second; it is what \`requests.get()\` already does internally. The session has to outlive the request.`,
      `Session là đúng công cụ nhưng sai vòng đời. \`with\` đóng session, cùng kết nối của nó, vào cuối mỗi lượt thanh toán. Mỗi lượt chỉ gọi một lần, nên vẫn có ${RATE_NOW} kết nối mới mỗi giây; bản thân \`requests.get()\` vốn đã làm đúng như vậy bên trong. Session phải sống lâu hơn request.`,
    ),
  'shared-session': () =>
    L(
      `One session per process keeps up to ${THREADS} connections open and hands them out again, so ${PROCESSES * THREADS} ports carry any request rate and nothing piles up in TIME-WAIT. Each call also saves a handshake. \`pool_maxsize\` matters: with the default of 10, a process running ${THREADS} threads would close the connections that do not fit back into the pool.`,
      `Mỗi tiến trình một session, giữ tối đa ${THREADS} kết nối mở và cấp phát lại chúng, nên ${PROCESSES * THREADS} cổng gánh được mọi mức request và không có gì dồn lại ở TIME-WAIT. Mỗi lần gọi còn bớt được một lần bắt tay. \`pool_maxsize\` rất quan trọng: với mặc định là 10, một tiến trình chạy ${THREADS} thread sẽ đóng những kết nối không còn chỗ trong pool.`,
    ),
};

export const outOfPorts: ChallengeDefinition = {
  brief: L(
    `The sale started at 20:00 and traffic on \`${HOST}\` went from ${RATE_BEFORE} to ${RATE_NOW} checkouts a second. Less than half a minute later the **checkout** service began to log errors when it calls the **pricing** service, and shoppers see "please try again". CPU and memory on both hosts are low, the pricing team sees no errors, and there is no firewall between them. The marketing forecast for 21:00 is ${RATE_PEAK} checkouts a second.`,
    `Đợt giảm giá bắt đầu lúc 20:00 và tải trên \`${HOST}\` tăng từ ${RATE_BEFORE} lên ${RATE_NOW} lượt thanh toán mỗi giây. Chưa đầy nửa phút sau, service **checkout** bắt đầu ghi log lỗi mỗi khi gọi service **pricing**, và người mua thấy dòng "vui lòng thử lại". CPU và bộ nhớ trên cả hai máy đều thấp, nhóm pricing không thấy lỗi nào, và giữa hai máy không có tường lửa. Marketing dự báo lúc 21:00 sẽ có ${RATE_PEAK} lượt thanh toán mỗi giây.`,
  ),
  objective: L(
    `No call from checkout to pricing fails, neither now at ${RATE_NOW} a second nor at ${RATE_PEAK} a second at 21:00.`,
    `Không lần gọi nào từ checkout tới pricing thất bại, cả lúc này ở mức ${RATE_NOW} mỗi giây lẫn lúc 21:00 ở mức ${RATE_PEAK} mỗi giây.`,
  ),
  symptom: () => evening(brokenHost(), 'linux-out-of-ports'),
  diagnostics: [
    { id: 'log', label: L('The checkout log', 'Log của checkout'), command: "journalctl -u checkout | grep 'Errno'", run: () => journal(brokenHost()) },
    { id: 'cross-check', label: L('Change the client, then the destination', 'Đổi máy gọi, rồi đổi đích'), command: "curl -s -o /dev/null -w '%{http_code}\\n' http://…/healthz", run: () => crossCheck(brokenHost()) },
    { id: 'summary', label: L('Socket summary', 'Tổng quan socket'), command: 'ss -s', run: () => ssSummary(brokenHost()) },
    { id: 'time-wait', label: L('TIME-WAIT by destination', 'TIME-WAIT theo đích'), command: 'ss -Htan state time-wait | awk … | sort | uniq -c', run: () => timeWaitByPeer(brokenHost()) },
    { id: 'sysctl', label: L('TCP port and timer settings', 'Cấu hình cổng và bộ đếm giờ TCP'), command: 'sysctl net.ipv4.ip_local_port_range …', run: () => sysctls(brokenHost()) },
    { id: 'fds', label: L('Open file descriptors', 'File descriptor đang mở'), command: 'ls /proc/PID/fd | wc -l', run: () => descriptors(brokenHost()) },
    { id: 'code', label: L('How checkout calls pricing', 'checkout gọi pricing thế nào'), command: CODE_GREP, run: () => clientCode(brokenHost()) },
  ],
  fixes: FIX_IDS.map((id) => ({
    id,
    label: {
      'fin-timeout': L('Shorten the wait: `net.ipv4.tcp_fin_timeout = 15` in `/etc/sysctl.d/`', 'Rút ngắn thời gian chờ: `net.ipv4.tcp_fin_timeout = 15` trong `/etc/sysctl.d/`'),
      'port-range': L('Widen the range: `net.ipv4.ip_local_port_range = 1024 65535` in `/etc/sysctl.d/`', 'Nới dải cổng: `net.ipv4.ip_local_port_range = 1024 65535` trong `/etc/sysctl.d/`'),
      nofile: L('Raise `LimitNOFILE=` for checkout to 65536', 'Nâng `LimitNOFILE=` của checkout lên 65536'),
      'session-per-request': L('Use a session in the handler: `with requests.Session() as s:`', 'Dùng session trong handler: `with requests.Session() as s:`'),
      'shared-session': L(`Create one \`requests.Session()\` per process at import time, with \`pool_maxsize=${THREADS}\``, `Tạo một \`requests.Session()\` cho mỗi tiến trình ngay lúc import, với \`pool_maxsize=${THREADS}\``),
    }[id],
  })),
  attempt(fixId) {
    const fix = FIX_IDS.find((id) => id === fixId);
    if (!fix) return { solved: false, trace: evening(brokenHost(), 'linux-out-of-ports'), feedback: L('Nothing changed.', 'Không có gì thay đổi.') };
    const host = applyFix(fix, brokenHost());
    const trace = evening(host, `linux-out-of-ports-${fix}`, FIX_COMMAND[fix]);
    return { solved: trace.outcome.ok, trace, feedback: FEEDBACK[fix](host) };
  },
  hints: [
    L('"Cannot assign requested address" comes back from `connect()` before any packet is sent. Which address, or which part of one, does the client side need to be assigned?', '"Cannot assign requested address" được trả về từ `connect()` trước khi gói tin nào được gửi đi. Phía client cần được gán địa chỉ nào, hay phần nào của địa chỉ?'),
    L(`Count the ports in \`ip_local_port_range\`, then see how many are in TIME-WAIT toward ${PRICING}. Each one is blocked for ${TIME_WAIT_S} s: how many new connections a second does that allow?`, `Hãy đếm số cổng trong \`ip_local_port_range\`, rồi xem bao nhiêu cổng đang ở TIME-WAIT tới ${PRICING}. Mỗi cổng bị giữ ${TIME_WAIT_S} giây: vậy mỗi giây mở được bao nhiêu kết nối mới?`),
    L('The host cannot supply more ports than 16 bits allow. The other side of the equation is the demand: why does every checkout need a new connection?', 'Máy không thể cung cấp nhiều cổng hơn 16 bit cho phép. Vế còn lại của phương trình là nhu cầu: vì sao mỗi lượt thanh toán lại cần một kết nối mới?'),
  ],
  solution: L(
    `A TCP connection is identified by four values: source address, source port, destination address, destination port. Toward one destination, \`${HOST}\` can only vary the source port, and \`ip_local_port_range\` gives it ${portCount(brokenHost())}. \`requests.get()\` opens a connection, makes one call and closes it, although pricing would have kept it open for the next one. The side that closes first keeps the connection in TIME-WAIT for ${TIME_WAIT_S} s, and here that is always \`${HOST}\`. So the host can sustain ${portCount(brokenHost())} ÷ ${TIME_WAIT_S} ≈ ${sustainable(brokenHost())} new connections a second to \`${PRICING}\`; ${RATE_BEFORE} was fine, ${RATE_NOW} is not, and \`connect()\` returns EADDRNOTAVAIL. That is also why \`app02\` can still call pricing and \`${HOST}\` can still call inventory: they are different four-tuples. A larger port range moves the limit to about ${Math.floor(64_512 / TIME_WAIT_S)} a second, which is still less than ${RATE_PEAK}. \`tcp_fin_timeout\` does not affect TIME-WAIT, and the file limit is a different resource. Reusing connections removes the demand: ${PROCESSES * THREADS} pooled connections carry any rate. Two notes for real life. \`net.ipv4.tcp_tw_reuse = 1\` would also have stopped the errors, because it lets \`connect()\` take over a port that has been in TIME-WAIT for more than a second; it is a fair emergency measure, but every call would still pay for a handshake. And \`requests\` does not formally promise that a \`Session\` is safe to share between threads; the urllib3 pool underneath is, so sharing is fine as long as no thread changes cookies or headers on it.`,
    `Một kết nối TCP được định danh bằng bốn giá trị: địa chỉ nguồn, cổng nguồn, địa chỉ đích, cổng đích. Với một đích duy nhất, \`${HOST}\` chỉ thay đổi được cổng nguồn, và \`ip_local_port_range\` cho nó ${portCount(brokenHost())} cổng. \`requests.get()\` mở một kết nối, gọi một lần rồi đóng, dù pricing vốn sẵn sàng giữ nó mở cho lần gọi sau. Phía đóng trước giữ kết nối ở TIME-WAIT trong ${TIME_WAIT_S} giây, và ở đây phía đó luôn là \`${HOST}\`. Vậy máy chỉ duy trì được ${portCount(brokenHost())} ÷ ${TIME_WAIT_S} ≈ ${sustainable(brokenHost())} kết nối mới mỗi giây tới \`${PRICING}\`; ${RATE_BEFORE} thì ổn, ${RATE_NOW} thì không, và \`connect()\` trả về EADDRNOTAVAIL. Đó cũng là lý do \`app02\` vẫn gọi được pricing và \`${HOST}\` vẫn gọi được inventory: chúng là những bộ bốn khác. Dải cổng rộng hơn đẩy giới hạn lên khoảng ${Math.floor(64_512 / TIME_WAIT_S)} mỗi giây, vẫn thấp hơn ${RATE_PEAK}. \`tcp_fin_timeout\` không ảnh hưởng tới TIME-WAIT, còn giới hạn file là một tài nguyên khác. Dùng lại kết nối thì xoá luôn nhu cầu: ${PROCESSES * THREADS} kết nối trong pool gánh được mọi mức tải. Hai lưu ý cho thực tế. \`net.ipv4.tcp_tw_reuse = 1\` cũng sẽ chặn được lỗi, vì nó cho phép \`connect()\` lấy lại một cổng đã ở TIME-WAIT hơn một giây; đó là biện pháp khẩn cấp chấp nhận được, nhưng mỗi lần gọi vẫn phải trả giá một lần bắt tay. Và \`requests\` không chính thức cam kết rằng dùng chung một \`Session\` giữa các thread là an toàn; pool urllib3 bên dưới thì an toàn, nên dùng chung vẫn ổn miễn là không thread nào sửa cookie hay header trên đó.`,
  ),
};
