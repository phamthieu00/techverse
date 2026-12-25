import { L, same } from '@techverse/i18n';
import { traceBuilder, type LabCheckResult, type LabConfig, type LabDefinition, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { BASE_FDS, CLIENTS, fdsAt, HOURS, INFINITY, REQUEST_GAP_S, REQUESTS_PER_S, runBudget, type Budget } from './inspect';

/**
 * Lab: a web service that must survive a long weekend. Its descriptors go to
 * client connections and to a leak on the error path. The limit, the
 * keep-alive time, the code fix and a planned restart are the learner's.
 */

const LIMITS: Record<string, number> = { '1024': 1024, '8192': 8192, '65536': 65_536, '524288': 524_288, infinity: INFINITY };
export const HELPER_MAX_MS = 1000;
const HEADROOM = 0.8;

export function budgetFrom(config: LabConfig): Budget {
  const number = (value: unknown, fallback: number, max: number) => (typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(0, Math.round(value))) : fallback);
  const restart = Number(config.restart);
  return {
    limit: LIMITS[String(config.limit)] ?? 1024,
    closeOnError: config.closeOnError === true,
    keepAliveS: number(config.keepAlive, 75, 300),
    restartEveryH: [4, 12, 24].includes(restart) ? restart : 0,
  };
}

const NODES: TraceNode[] = [
  { id: 'clients', kind: 'client', label: L('Clients', 'Client'), caption: L(`${CLIENTS} active`, `${CLIENTS} đang hoạt động`), position: { x: 0, y: 160 } },
  { id: 'app', kind: 'process', label: same('orders-api'), caption: 'PID 2207', position: { x: 250, y: 160 } },
  { id: 'fds', kind: 'storage', label: L('Descriptor table', 'Bảng descriptor'), caption: '/proc/2207/fd', position: { x: 500, y: 40 } },
  { id: 'payments', kind: 'server', label: L('Payment provider', 'Nhà cung cấp thanh toán'), caption: L('2% of calls fail', '2% lời gọi thất bại'), position: { x: 500, y: 160 } },
  { id: 'helper', kind: 'process', label: same('pdf-helper'), caption: L('forked by the service', 'do service fork ra'), position: { x: 500, y: 280 } },
];
const LINKS: TraceLink[] = [
  { id: 'clients-app', a: 'clients', b: 'app', label: 'accept4()' },
  { id: 'app-fds', a: 'app', b: 'fds', label: L('open, close', 'mở, đóng'), logical: true },
  { id: 'app-payments', a: 'app', b: 'payments', label: 'HTTPS' },
  { id: 'app-helper', a: 'app', b: 'helper', label: 'fork(), execve()', logical: true },
];

const hours = (value: number) => (value < 1 ? `${Math.round(value * 60)} min` : `${Math.round(value * 10) / 10} h`);

function simulateBudget(config: LabConfig): Trace {
  const budget = budgetFrom(config);
  const result = runBudget(budget);
  const failed = result.emfileAtH;
  const share = result.peak / budget.limit;
  const ok = failed === undefined && share <= HEADROOM && result.reuse >= 0.8 && result.helperMs <= HELPER_MAX_MS && result.restarts === 0;

  const t = traceBuilder({ id: 'linux-fd-budget', title: L('A long weekend on one descriptor table', 'Một kỳ nghỉ dài với một bảng descriptor'), nodes: NODES, links: LINKS, lanes: ['clients', 'app', 'fds', 'payments', 'helper'] });
  t.phase(L('Friday evening', 'Tối thứ Sáu'));
  t.local('app', { title: L('The service starts', 'Service khởi động'), detail: L('systemd sets RLIMIT_NOFILE before execve(), and every child inherits it.', 'systemd đặt RLIMIT_NOFILE trước execve(), và mọi tiến trình con đều thừa hưởng.'), state: [{ id: 'limits', nodeId: 'app', title: same("grep 'open files' /proc/2207/limits"), rows: [[`Max open files            ${String(budget.limit).padEnd(20)} ${String(Math.max(budget.limit, 524_288)).padEnd(20)} files`]] }] });
  t.hop('clients', 'app', {
    status: result.steady >= budget.limit ? 'error' : 'delivered',
    title: L(`${Math.round(result.connections)} connections open`, `${Math.round(result.connections)} kết nối đang mở`),
    detail: result.reuse > 0
      ? L(`Each client sends a request every ${REQUEST_GAP_S} s, so its connection stays open between requests. Clients that have left occupy a descriptor for another ${budget.keepAliveS} s.`, `Mỗi client gửi một request mỗi ${REQUEST_GAP_S} giây, nên kết nối được giữ mở giữa các request. Client đã rời đi vẫn chiếm một descriptor thêm ${budget.keepAliveS} giây.`)
      : L(`The connection is closed before the next request, ${REQUEST_GAP_S} s later. ${REQUESTS_PER_S} new TCP and TLS handshakes a second.`, `Kết nối bị đóng trước request kế tiếp, ${REQUEST_GAP_S} giây sau. ${REQUESTS_PER_S} lần bắt tay TCP và TLS mới mỗi giây.`),
    state: [{ id: 'steady', nodeId: 'fds', title: L('Descriptors in use', 'Descriptor đang dùng'), rows: [{ label: L('files, pool, listener', 'file, pool, listener'), value: String(BASE_FDS) }, { label: L('client connections', 'kết nối client'), value: String(Math.round(result.connections)) }, { label: L('limit', 'giới hạn'), value: String(budget.limit) }] }],
  });
  t.hop('app', 'payments', {
    status: budget.closeOnError ? 'success' : 'error',
    title: budget.closeOnError ? L('A call fails; its socket is closed', 'Một lời gọi thất bại; socket của nó được đóng') : L('A call fails; its socket is forgotten', 'Một lời gọi thất bại; socket của nó bị bỏ quên'),
    detail: budget.closeOnError ? L('The close now sits where every path passes: defer, finally, with or a destructor.', 'Lệnh đóng giờ nằm ở chỗ mọi nhánh đều đi qua: defer, finally, with hoặc destructor.') : L(`The early return on the error path skips close(). That is ${result.leakPerHour} descriptors an hour that nobody will ever use or close.`, `Lệnh return sớm ở nhánh lỗi bỏ qua close(). Mỗi giờ có ${result.leakPerHour} descriptor không ai dùng và cũng không ai đóng.`),
  });
  t.hop('app', 'helper', {
    status: result.helperMs <= HELPER_MAX_MS ? 'delivered' : 'error',
    duration: Math.max(1, Math.round(result.helperMs)),
    title: L(`The helper starts after ${Math.round(result.helperMs)} ms`, `Helper khởi động sau ${Math.round(result.helperMs)} ms`),
    detail: L('An old habit: before it does anything, the helper calls close() on every number from 3 up to its limit. The higher the limit, the longer the loop.', 'Một thói quen cũ: trước khi làm gì, helper gọi close() trên mọi số từ 3 tới giới hạn của nó. Giới hạn càng cao, vòng lặp càng dài.'),
  });

  t.phase(L('The weekend', 'Kỳ nghỉ'));
  const cycle = budget.restartEveryH > 0 ? budget.restartEveryH : HOURS;
  const marks = [0, 1, 4, 12, 24, 48, HOURS].filter((hour) => hour <= cycle);
  t.local('fds', {
    status: failed === undefined ? 'info' : 'error',
    duration: 1000,
    title: L(`Descriptors over ${cycle} hours`, `Descriptor trong ${cycle} giờ`),
    detail: L('A healthy service goes up and down with its traffic. A line that only rises is a leak, whatever the limit is.', 'Một service khoẻ mạnh lên xuống theo lưu lượng. Đường chỉ đi lên là rò rỉ, dù giới hạn là bao nhiêu.'),
    state: [{ id: 'growth', nodeId: 'fds', title: same('ls /proc/2207/fd | wc -l'), columns: [L('hour', 'giờ'), L('open', 'đang mở')], rows: marks.map((hour) => [String(hour), String(fdsAt(budget, hour))]) }],
  });
  if (failed !== undefined) {
    t.hop('clients', 'app', { status: 'error', title: same('accept4(4, …) = -1 EMFILE (Too many open files)'), detail: L(`After ${hours(failed)} the table is full. New connections wait in the accept queue until the clients give up, and the service cannot even open its log or a DNS socket.`, `Sau ${hours(failed)} thì bảng đầy. Kết nối mới nằm chờ trong accept queue tới khi client bỏ cuộc, và service thậm chí không mở nổi file log hay socket DNS.`) });
  } else if (result.restarts > 0) {
    t.local('app', { status: 'error', title: L(`${result.restarts} planned restarts`, `${result.restarts} lần restart theo lịch`), detail: L(`Each one empties the table and cuts about ${Math.round(result.connections)} connections. The leak is still there; it has only been given a schedule.`, `Mỗi lần đều làm trống bảng và cắt khoảng ${Math.round(result.connections)} kết nối. Chỗ rò vẫn còn đó; nó chỉ được xếp lịch mà thôi.`) });
  } else {
    t.hop('clients', 'app', { status: 'success', title: L('Monday morning: still accepting', 'Sáng thứ Hai: vẫn nhận kết nối'), detail: L(`At most ${Math.round(result.peak)} of ${budget.limit} descriptors were in use.`, `Nhiều nhất có ${Math.round(result.peak)} trên ${budget.limit} descriptor được dùng.`) });
  }
  return t.build(
    {
      ok,
      code: failed !== undefined ? 'emfile' : ok ? 'survived' : 'survived-badly',
      summary: failed !== undefined ? L(`EMFILE after ${hours(failed)}.`, `EMFILE sau ${hours(failed)}.`) : L(`No EMFILE in ${HOURS} h; peak ${Math.round(result.peak)} of ${budget.limit}; ${Math.round(result.reuse * 100)}% of requests reuse a connection.`, `Không có EMFILE trong ${HOURS} giờ; cao nhất ${Math.round(result.peak)} trên ${budget.limit}; ${Math.round(result.reuse * 100)}% request dùng lại kết nối.`),
    },
    { emfile: failed !== undefined, peakShare: Math.round(share * 1000) / 1000, reuse: result.reuse, helperMs: result.helperMs, restarts: result.restarts, leakPerHour: result.leakPerHour },
  );
}

function evaluateBudget(trace: Trace): LabCheckResult[] {
  const facts = trace.facts ?? {};
  return [
    { id: 'no-emfile', label: L(`No "Too many open files" in ${HOURS} hours`, `Không có "Too many open files" trong ${HOURS} giờ`), passed: facts.emfile === false },
    { id: 'headroom', label: L('At most 80% of the limit is ever used', 'Không bao giờ dùng quá 80% giới hạn'), passed: Number(facts.peakShare) <= HEADROOM, detail: same(`${Math.round(Number(facts.peakShare) * 100)}%`) },
    { id: 'reuse', label: L('At least 80% of requests reuse a connection', 'Ít nhất 80% request dùng lại kết nối'), passed: Number(facts.reuse) >= 0.8, detail: same(`${Math.round(Number(facts.reuse) * 100)}%`) },
    { id: 'helper', label: L('The PDF helper starts within a second', 'PDF helper khởi động trong vòng một giây'), passed: Number(facts.helperMs) <= HELPER_MAX_MS, detail: same(`${Math.round(Number(facts.helperMs))} ms`) },
    { id: 'no-restart', label: L('No connection is cut by a planned restart', 'Không kết nối nào bị cắt vì restart theo lịch'), passed: facts.restarts === 0 },
  ];
}

export const fdLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L('Get `orders-api` through a 72-hour weekend without "Too many open files", and without paying for it elsewhere.', 'Giúp `orders-api` qua được kỳ nghỉ 72 giờ mà không gặp "Too many open files", và không phải trả giá ở chỗ khác.'),
  brief: L(
    `\`orders-api\` serves ${CLIENTS} active clients. Each sends a request every ${REQUEST_GAP_S} seconds and stays for about a minute. Two of a hundred requests hit an error at the payment provider, and the code returns early there. The service also starts an old PDF helper that closes all descriptors up to its limit before it does anything. Choose the limit, the keep-alive time, the code fix and a restart plan, then watch the descriptor table over the weekend.`,
    `\`orders-api\` phục vụ ${CLIENTS} client đang hoạt động. Mỗi client gửi một request mỗi ${REQUEST_GAP_S} giây và ở lại khoảng một phút. Cứ một trăm request thì hai cái gặp lỗi ở nhà cung cấp thanh toán, và code return sớm ở nhánh đó. Service còn khởi động một PDF helper cũ, chương trình này đóng mọi descriptor tới tận giới hạn trước khi làm gì khác. Hãy chọn giới hạn, thời gian keep-alive, bản sửa code và lịch restart, rồi xem bảng descriptor trong suốt kỳ nghỉ.`,
  ),
  params: [
    { id: 'limit', kind: 'select', label: same('LimitNOFILE='), help: L('The default of systemd is 1024 soft, 524288 hard.', 'Mặc định của systemd là 1024 cho soft limit, 524288 cho hard limit.'), options: Object.keys(LIMITS).map((value) => ({ value, label: same(value) })), default: '1024' },
    { id: 'keepAlive', kind: 'number', label: L('Close idle client connections after', 'Đóng kết nối client nhàn rỗi sau'), min: 0, max: 300, step: 5, unit: 's', default: 75 },
    { id: 'closeOnError', kind: 'toggle', label: L('Close the payment socket on the error path too', 'Đóng socket thanh toán ở cả nhánh lỗi'), default: false },
    { id: 'restart', kind: 'select', label: L('Planned restart', 'Restart theo lịch'), help: L('For example with `RuntimeMaxSec=` and `Restart=always`.', 'Ví dụ bằng `RuntimeMaxSec=` và `Restart=always`.'), options: [{ value: '0', label: L('Never', 'Không bao giờ') }, { value: '4', label: L('Every 4 hours', 'Mỗi 4 giờ') }, { value: '12', label: L('Every 12 hours', 'Mỗi 12 giờ') }, { value: '24', label: L('Every 24 hours', 'Mỗi 24 giờ') }], default: '0' },
  ],
  simulate: simulateBudget,
  evaluate: evaluateBudget,
};
