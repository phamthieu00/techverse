import { L, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type StatePanel, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { say } from '../../sim';

/**
 * Twelve checkout pods call the payments service over gRPC through HAProxy in
 * `mode tcp`. A gRPC channel keeps one HTTP/2 connection open for as long as it
 * can, so each pod has exactly one connection, opened at 09:02 when there were
 * three payment servers. Servers that the autoscaler adds later pass their
 * health checks and sit idle: an L4 balancer only decides when a connection
 * opens, and no connection opens.
 *
 * Simplified on purpose: every pod sends the same rate, every call costs the
 * same, a server's capacity is a fixed number of calls per second, and an
 * overloaded server's excess calls all end as `DEADLINE_EXCEEDED` whatever the
 * deadline (in steady overload the queue only grows). Time is sampled at three
 * moments instead of simulated continuously.
 */

export const PODS = 12;
export const CAPACITY = 1000;
const BASE_LATENCY = 12;
export const LIMIT = 0.85;
/** Minutes after 14:00 at which the tier is sampled. */
export const SAMPLES = [0, 15, 25] as const;
/** Fixes are rolled out at 14:10; `hard-stop-after 30s` ends the old process's connections at 14:10:30. */
const ROLLOUT = 10;
/** pay-4..6 joined at 13:52; two more servers join at 14:20 as traffic keeps rising. */
const LATE_JOIN = 20;
const LATE_SERVERS = 2;

export const LB_VIP = '10.20.0.5';
export const GRPC_PORT = 50051;
export const payIp = (n: number) => `10.20.2.${10 + n}`;

export interface World {
  mode: 'tcp' | 'http';
  balance: 'leastconn' | 'roundrobin';
  /** The config is reloaded at 14:10, so every client reconnects at 14:10:30. */
  reload: boolean;
  /** pay-4..6 get weight 200 at runtime (no reload). */
  heavyNew: boolean;
  deadlineMs: number;
  /** Servers added at 14:10 on top of the six that are up at 14:00. */
  extra: number;
}

export const BROKEN: World = { mode: 'tcp', balance: 'leastconn', reload: false, heavyNew: false, deadlineMs: 500, extra: 0 };

export type FixId = 'roundrobin' | 'weights' | 'deadline' | 'scale-out' | 'l7-h2';

export function worldFor(fix?: string): World {
  switch (fix) {
    case 'roundrobin':
      return { ...BROKEN, balance: 'roundrobin', reload: true };
    case 'weights':
      return { ...BROKEN, heavyNew: true };
    case 'deadline':
      return { ...BROKEN, deadlineMs: 2000 };
    case 'scale-out':
      return { ...BROKEN, extra: 3 };
    case 'l7-h2':
      return { ...BROKEN, mode: 'http', balance: 'roundrobin', reload: true };
    default:
      return BROKEN;
  }
}

export interface ServerSample {
  name: string;
  conns: number;
  rps: number;
  utilisation: number;
  handled: number;
  errors: number;
  p99: number;
}

export interface Sample {
  minute: number;
  totalRps: number;
  servers: ServerSample[];
  ok: boolean;
  idle: string[];
  hottest: ServerSample;
}

export const podRate = (minute: number) => (minute < LATE_JOIN ? 300 : 450);

/** How many servers are in the backend at a given minute after 14:00. */
export function serversAt(world: World, minute: number): number {
  return 6 + (minute >= ROLLOUT ? world.extra : 0) + (minute >= LATE_JOIN ? LATE_SERVERS : 0);
}

/** Which server (0-based) each pod's single connection goes to, given the servers present when it connected. */
export function assign(world: World, servers: number, weights: number[]): number[] {
  const conns = new Array<number>(servers).fill(0);
  const picks: number[] = [];
  let next = 0;
  for (let pod = 0; pod < PODS; pod += 1) {
    let pick: number;
    if (world.balance === 'roundrobin') {
      pick = next;
      next = (next + 1) % servers;
    } else {
      // leastconn: fewest connections relative to weight, lowest index on a tie.
      pick = 0;
      for (let index = 1; index < servers; index += 1) {
        if ((conns[index] ?? 0) / (weights[index] ?? 1) < (conns[pick] ?? 0) / (weights[pick] ?? 1)) pick = index;
      }
    }
    conns[pick] = (conns[pick] ?? 0) + 1;
    picks.push(pick);
  }
  return picks;
}

export function sample(world: World, minute: number): Sample {
  const servers = serversAt(world, minute);
  const perPod = podRate(minute);
  const totalRps = perPod * PODS;
  const rps = new Array<number>(servers).fill(0);
  const conns = new Array<number>(servers).fill(0);
  if (world.mode === 'http' && world.reload && minute >= ROLLOUT) {
    // L7: each call is balanced on its own over every server that is up. HAProxy keeps its own connections to all of them.
    for (let index = 0; index < servers; index += 1) {
      rps[index] = totalRps / servers;
      conns[index] = 1;
    }
  } else {
    const reconnected = world.reload && minute >= ROLLOUT;
    const presentAtConnect = reconnected ? serversAt(world, ROLLOUT) : 3;
    const weights = Array.from({ length: presentAtConnect }, (_, index) => (world.heavyNew && index >= 3 && index < 6 ? 2 : 1));
    assign(world, presentAtConnect, weights).forEach((pick) => {
      rps[pick] = (rps[pick] ?? 0) + perPod;
      conns[pick] = (conns[pick] ?? 0) + 1;
    });
  }
  const list: ServerSample[] = rps.map((value, index) => {
    const utilisation = value / CAPACITY;
    const handled = Math.min(value, CAPACITY);
    const errors = Math.max(0, value - CAPACITY);
    const p99 = utilisation >= 1 ? world.deadlineMs : Math.min(world.deadlineMs, Math.round(BASE_LATENCY / (1 - utilisation)));
    return { name: `pay-${index + 1}`, conns: conns[index] ?? 0, rps: value, utilisation, handled, errors, p99 };
  });
  const idle = list.filter((server) => server.rps === 0).map((server) => server.name);
  const hottest = list.reduce((best, server) => (server.utilisation > best.utilisation ? server : best), list[0] ?? { name: 'pay-1', conns: 0, rps: 0, utilisation: 0, handled: 0, errors: 0, p99: 0 });
  return { minute, totalRps, servers: list, ok: hottest.utilisation <= LIMIT && idle.length === 0, idle, hottest };
}

export const runWorld = (world: World) => SAMPLES.map((minute) => sample(world, minute));

// --- Trace -------------------------------------------------------------------------------

const NODES: TraceNode[] = [
  { id: 'pods', kind: 'service', label: L('checkout pods ×12', 'checkout pod ×12'), caption: '10.20.1.11–22', position: { x: 0, y: 160 } },
  { id: 'lb', kind: 'loadbalancer', label: L('HAProxy', 'HAProxy'), caption: `${LB_VIP}:${GRPC_PORT}`, position: { x: 260, y: 160 } },
  { id: 'first', kind: 'server', label: L('pay-1…3', 'pay-1…3'), caption: '10.20.2.11–13', position: { x: 540, y: 40 } },
  { id: 'second', kind: 'server', label: L('pay-4…6', 'pay-4…6'), caption: '10.20.2.14–16', position: { x: 540, y: 160 } },
  { id: 'later', kind: 'server', label: L('pay-7 and later', 'pay-7 trở đi'), caption: '10.20.2.17+', position: { x: 540, y: 280 } },
];
const LINKS: TraceLink[] = [
  { id: 'pods-lb', a: 'pods', b: 'lb' },
  { id: 'lb-first', a: 'lb', b: 'first' },
  { id: 'lb-second', a: 'lb', b: 'second' },
  { id: 'lb-later', a: 'lb', b: 'later' },
];

const groupOf = (index: number) => (index < 3 ? 'first' : index < 6 ? 'second' : 'later');
const clock = (minute: number) => `14:${String(minute).padStart(2, '0')}`;
const pct = (value: number) => `${Math.round(value * 100)}%`;

function samplePanel(entry: Sample): StatePanel {
  return {
    id: `servers-${entry.minute}`,
    nodeId: 'lb',
    title: say('Payment servers at {t}', 'Các máy chủ thanh toán lúc {t}', { t: clock(entry.minute) }),
    columns: [L('server', 'máy chủ'), L('conns', 'kết nối'), L('calls/s', 'lời gọi/s'), 'CPU', 'p99', 'DEADLINE_EXCEEDED/s'],
    rows: entry.servers.map((server) => [server.name, String(server.conns), String(Math.round(server.rps)), pct(Math.min(1, server.utilisation)), `${server.p99} ms`, String(Math.round(server.errors))]),
  };
}

export function runTrace(world: World, id: string): Trace {
  const samples = runWorld(world);
  const t = traceBuilder({ id, title: L('Payments under the afternoon peak', 'Thanh toán trong giờ cao điểm buổi chiều'), nodes: NODES, links: LINKS, lanes: ['pods', 'lb', 'first', 'second', 'later'] });
  for (const entry of samples) {
    t.phase(say('{t}: {rps} calls/s, {n} servers up', '{t}: {rps} lời gọi/s, {n} máy chủ đang chạy', { t: clock(entry.minute), rps: entry.totalRps, n: entry.servers.length }));
    t.hop('pods', 'lb', { title: say('{rps} calls/s', '{rps} lời gọi/s', { rps: entry.totalRps }), detail: say('Twelve pods, {r} calls/s each, all on their channel’s single HTTP/2 connection to `pay.internal:{port}`.', 'Mười hai pod, mỗi pod {r} lời gọi/s, tất cả trên kết nối HTTP/2 duy nhất của channel tới `pay.internal:{port}`.', { r: podRate(entry.minute), port: GRPC_PORT }), wait: entry.minute === 0 ? 0 : 1000 });
    for (const group of ['first', 'second', 'later'] as const) {
      const members = entry.servers.filter((_, index) => groupOf(index) === group);
      if (members.length === 0) continue;
      const rps = members.reduce((sum, server) => sum + server.rps, 0);
      const hot = members.some((server) => server.utilisation > LIMIT);
      const idle = members.every((server) => server.rps === 0);
      t.hop('lb', group, {
        title: idle ? L('Nothing', 'Không có gì') : say('{rps} calls/s', '{rps} lời gọi/s', { rps: Math.round(rps) }),
        detail: say('{names}: {conns} connections, {rps} calls/s in total, busiest at {cpu} CPU.', '{names}: {conns} kết nối, tổng {rps} lời gọi/s, máy bận nhất ở mức {cpu} CPU.', { names: members.map((server) => server.name).join(', '), conns: members.reduce((sum, server) => sum + server.conns, 0), rps: Math.round(rps), cpu: pct(Math.min(1, Math.max(...members.map((server) => server.utilisation)))) }),
        status: idle ? 'info' : hot ? 'error' : 'delivered',
        duration: 5,
      });
    }
    t.local('lb', {
      title: entry.ok ? L('Balanced', 'Cân bằng') : L('Not balanced', 'Không cân bằng'),
      detail: entry.ok
        ? say('Every server carries traffic and the busiest is at {cpu}.', 'Mọi máy chủ đều có lưu lượng và máy bận nhất ở mức {cpu}.', { cpu: pct(entry.hottest.utilisation) })
        : say('{hot} is at {cpu} of capacity; {idle} idle server(s) passing their health checks.', '{hot} ở mức {cpu} năng lực; {idle} máy chủ rảnh dù vẫn qua health check.', { hot: entry.hottest.name, cpu: pct(entry.hottest.utilisation), idle: entry.idle.length }),
      status: entry.ok ? 'success' : 'error',
      state: [samplePanel(entry)],
    });
  }
  const after = samples.filter((entry) => entry.minute > ROLLOUT);
  const ok = after.every((entry) => entry.ok);
  const failing = after.find((entry) => !entry.ok);
  return t.build(
    {
      ok,
      code: ok ? 'balanced' : (failing?.idle.length ?? 0) > 0 ? 'idle-servers' : 'overloaded',
      summary: ok
        ? L('From 14:10 every payment server carries its share, including the two that join at 14:20.', 'Từ 14:10 mọi máy chủ thanh toán đều gánh phần của mình, kể cả hai máy gia nhập lúc 14:20.')
        : say('At {t}, {hot} runs at {cpu} while {idle} server(s) sit idle.', 'Lúc {t}, {hot} chạy ở mức {cpu} trong khi {idle} máy chủ ngồi không.', { t: clock(failing?.minute ?? 0), hot: failing?.hottest.name ?? '', cpu: pct(failing?.hottest.utilisation ?? 0), idle: failing?.idle.length ?? 0 }),
    },
    { idleAt15: samples[1]?.idle.length ?? 0, idleAt25: samples[2]?.idle.length ?? 0, peakAt15: Number((samples[1]?.hottest.utilisation ?? 0).toFixed(3)), peakAt25: Number((samples[2]?.hottest.utilisation ?? 0).toFixed(3)) },
  );
}

// --- Diagnostics (all from the broken world at 14:00) --------------------------------------

const now = () => sample(BROKEN, 0);

function showStat(): string {
  const entry = now();
  const lines = ['$ echo "show stat" | socat stdio /run/haproxy/admin.sock | cut -d, -f1,2,5,8,18', '# pxname,svname,scur,stot,status', `fe_pay,FRONTEND,${PODS},${PODS},OPEN`];
  for (const server of entry.servers) lines.push(`be_pay,${server.name},${server.conns},${server.conns},UP`);
  lines.push(`be_pay,BACKEND,${PODS},${PODS},UP`);
  return lines.join('\n');
}

function haproxyJournal(): string {
  const lines = ['$ journalctl -u haproxy --since 09:00 --no-hostname -o short'];
  lines.push('Dec 24 09:00:01 haproxy[1187]: Proxy fe_pay started.', 'Dec 24 09:00:01 haproxy[1187]: Proxy be_pay started.');
  for (let n = 1; n <= 3; n += 1) lines.push(`Dec 24 09:00:0${n + 1} haproxy[1187]: Server be_pay/pay-${n} is UP, reason: Layer4 check passed, check duration: 0ms. ${n} active and 0 backup servers online. 0 sessions requeued, 0 total in queue.`);
  for (let n = 4; n <= 6; n += 1) lines.push(`Dec 24 13:52:${String(10 + n * 3).padStart(2, '0')} haproxy[1187]: Server be_pay/pay-${n} is UP, reason: Layer4 check passed, check duration: 0ms. ${n} active and 0 backup servers online. 0 sessions requeued, 0 total in queue.`);
  return lines.join('\n');
}

function lbSockets(): string {
  const entry = now();
  const lines = [`$ ss -tn state established '( dport = :${GRPC_PORT} )'`, 'Recv-Q  Send-Q   Local Address:Port      Peer Address:Port'];
  const picks = assign(BROKEN, 3, [1, 1, 1]);
  picks.forEach((pick, pod) => lines.push(`0       0            ${LB_VIP}:${41000 + pod * 7}      ${payIp(pick + 1)}:${GRPC_PORT}`));
  lines.push('', `$ ss -tn state established '( sport = :${GRPC_PORT} )' | tail -n +2 | wc -l`, String(entry.servers.reduce((sum, server) => sum + server.conns, 0)));
  return lines.join('\n');
}

function prometheus(): string {
  const entry = now();
  const lines = ['promql> sum by (instance) (rate(grpc_server_handled_total{grpc_service="pay.v1.Payments"}[1m]))'];
  entry.servers.forEach((server, index) => lines.push(`{instance="${payIp(index + 1)}:9090"}  ${server.handled.toFixed(1)}`));
  lines.push('', 'promql> avg by (instance) (1 - rate(node_cpu_seconds_total{mode="idle"}[1m]))');
  entry.servers.forEach((server, index) => lines.push(`{instance="${payIp(index + 1)}:9100"}  ${(server.rps === 0 ? 0.03 : Math.min(0.98, server.utilisation * 0.82)).toFixed(2)}`));
  return lines.join('\n');
}

function podLogs(): string {
  const entry = now();
  const errorsPerMinute = Math.round(entry.servers.reduce((sum, server) => sum + server.errors, 0) * 60);
  const share = entry.servers.reduce((sum, server) => sum + server.errors, 0) / entry.totalRps;
  return [
    "$ kubectl logs -l app=checkout --since=1m --prefix | grep -c 'code = DeadlineExceeded'",
    String(errorsPerMinute),
    '',
    "$ kubectl logs -l app=checkout --since=1m --prefix | grep 'code = DeadlineExceeded' | tail -n 2",
    `[pod/checkout-6f9c7d-2xkqp/app] 2026/12/24 14:00:41 charge order=88120417: rpc error: code = DeadlineExceeded desc = context deadline exceeded (deadline ${BROKEN.deadlineMs}ms)`,
    `[pod/checkout-6f9c7d-q8wzn/app] 2026/12/24 14:00:41 charge order=88120422: rpc error: code = DeadlineExceeded desc = context deadline exceeded (deadline ${BROKEN.deadlineMs}ms)`,
    '',
    `# ${(share * 100).toFixed(1)}% of ${entry.totalRps * 60} calls in the last minute`,
  ].join('\n');
}

function haproxyConfig(): string {
  return [
    '$ sed -n \'/^global/,/^$/p;/^defaults/,$p\' /etc/haproxy/haproxy.cfg',
    'global',
    '    hard-stop-after 30s',
    '',
    'defaults',
    '    timeout connect 5s',
    '    timeout client  1h',
    '    timeout server  1h',
    '',
    'frontend fe_pay',
    `    bind ${LB_VIP}:${GRPC_PORT}`,
    '    mode tcp',
    '    default_backend be_pay',
    '',
    'backend be_pay',
    '    mode tcp',
    `    balance ${BROKEN.balance}`,
    '    server-template pay- 1-12 _pay._tcp.service.consul resolvers consul init-addr none check',
  ].join('\n');
}

// --- The challenge -----------------------------------------------------------------------

const FEEDBACK: Record<FixId, LocalizedText> = {
  'l7-h2': L(
    'In `mode http` HAProxy terminates each pod’s HTTP/2 connection and balances every gRPC call, which is an HTTP/2 stream, on its own. `proto h2` on the server lines makes it speak HTTP/2 to the servers too: without it HAProxy would talk HTTP/1.1 and gRPC would break. The reload and `hard-stop-after 30s` make the pods reconnect once, to the new process; after that, servers that join later get their share on the next call, without anyone reconnecting.',
    'Ở `mode http`, HAProxy kết thúc kết nối HTTP/2 của từng pod và phân tải riêng từng lời gọi gRPC, vốn là một stream HTTP/2. `proto h2` trên các dòng server khiến nó nói HTTP/2 với máy chủ phía sau: thiếu nó HAProxy sẽ nói HTTP/1.1 và gRPC sẽ hỏng. Lần reload cùng `hard-stop-after 30s` buộc các pod kết nối lại một lần, tới tiến trình mới; sau đó máy chủ gia nhập muộn sẽ nhận phần của mình ngay ở lời gọi kế tiếp, không cần ai kết nối lại.',
  ),
  roundrobin: L(
    'It looks fixed at 14:15, but not because of round robin. The reload and `hard-stop-after 30s` closed every connection, the pods reconnected and the twelve new connections spread two per server; `leastconn` would have done the same. At 14:20 two more servers join and get nothing, while the six old ones climb to 90%. At layer 4 balance only happens when connections open, so it lasts until the next scale-out.',
    'Lúc 14:15 trông như đã ổn, nhưng không phải nhờ round robin. Lần reload cùng `hard-stop-after 30s` đóng mọi kết nối, các pod kết nối lại và mười hai kết nối mới chia đều hai kết nối mỗi máy chủ; `leastconn` cũng sẽ làm y như vậy. Lúc 14:20 thêm hai máy chủ gia nhập và không nhận được gì, trong khi sáu máy cũ leo lên 90%. Ở tầng 4, việc cân bằng chỉ xảy ra khi kết nối được mở, nên nó chỉ kéo dài tới lần scale-out tiếp theo.',
  ),
  weights: L(
    'Weights are consulted when HAProxy picks a server for a new connection. `set server … weight` applies at runtime without a reload, so no connection closes and none opens: pay-4 to pay-6 keep `scur` at 0 whatever their weight.',
    'Weight chỉ được xét khi HAProxy chọn máy chủ cho một kết nối mới. `set server … weight` áp dụng ngay khi đang chạy mà không reload, nên không kết nối nào đóng và không kết nối nào mở: pay-4 tới pay-6 vẫn giữ `scur` bằng 0 dù weight là bao nhiêu.',
  ),
  deadline: L(
    'pay-1 to pay-3 receive 1,200 calls/s and can process 1,000. A longer deadline does not add capacity: the queue keeps growing, calls wait up to 2 s instead of 500 ms, and the same 200 calls/s per server still fail, only later. Longer deadlines under overload also hold more pod threads and connections open.',
    'pay-1 tới pay-3 nhận 1.200 lời gọi/s trong khi chỉ xử lý được 1.000. Deadline dài hơn không thêm năng lực: hàng đợi vẫn tiếp tục dài ra, lời gọi chờ tới 2 s thay vì 500 ms, và vẫn 200 lời gọi/s mỗi máy chủ thất bại, chỉ là muộn hơn. Deadline dài khi quá tải còn giữ thêm thread và kết nối của pod.',
  ),
  'scale-out': L(
    'Three more servers come up through `server-template`, pass their checks, and join pay-4 to pay-6 at `scur 0`. The bottleneck is not the number of servers but where the twelve connections are, and adding servers does not move a connection.',
    'Thêm ba máy chủ được bật qua `server-template`, qua health check, rồi cùng pay-4 tới pay-6 ngồi ở `scur 0`. Nút thắt không nằm ở số lượng máy chủ mà ở chỗ mười hai kết nối đang nằm ở đâu, và thêm máy chủ không di chuyển được kết nối nào.',
  ),
};

const attemptTrace = (fix?: string) => runTrace(worldFor(fix), fix ? `lb-idle-backends-${fix}` : 'lb-idle-backends');

export const idleBackends: ChallengeDefinition = {
  brief: L(
    'The checkout service calls `pay.v1.Payments` over gRPC at `pay.internal:50051`, which resolves to an HAProxy VIP in front of the payment servers. At 13:52, ahead of the afternoon peak, the autoscaler added pay-4, pay-5 and pay-6, and HAProxy picked them up through Consul DNS and marked them UP. At 14:00 the on-call engineer is paged: checkout errors with `DeadlineExceeded`, pay-1 to pay-3 are pinned at full CPU, and pay-4 to pay-6 are almost idle. Traffic keeps rising, and the autoscaler will add two more servers at 14:20. Find out why the new servers get nothing, and fix it so it stays fixed.',
    'Dịch vụ checkout gọi `pay.v1.Payments` qua gRPC tại `pay.internal:50051`, tên này phân giải ra VIP của một HAProxy đứng trước các máy chủ thanh toán. Lúc 13:52, trước giờ cao điểm buổi chiều, autoscaler đã thêm pay-4, pay-5 và pay-6, và HAProxy nhận chúng qua Consul DNS rồi đánh dấu UP. Lúc 14:00 kỹ sư trực bị gọi dậy: checkout báo lỗi `DeadlineExceeded`, pay-1 tới pay-3 kịch trần CPU, còn pay-4 tới pay-6 gần như ngồi không. Lưu lượng vẫn đang tăng, và autoscaler sẽ thêm hai máy chủ nữa lúc 14:20. Hãy tìm vì sao các máy chủ mới không nhận được gì, và sửa sao cho nó ổn định lâu dài.',
  ),
  objective: L('From 14:10 on, every payment server that is UP carries traffic and none runs above 85% of capacity, including after the 14:20 scale-out.', 'Từ 14:10 trở đi, mọi máy chủ thanh toán đang UP đều có lưu lượng và không máy nào chạy quá 85% năng lực, kể cả sau lần scale-out lúc 14:20.'),
  symptom: () => attemptTrace(),
  diagnostics: [
    { id: 'show-stat', label: L('HAProxy stats: current and total sessions per server', 'Thống kê HAProxy: số phiên hiện tại và tổng số phiên trên mỗi máy chủ'), command: 'echo "show stat" | socat stdio /run/haproxy/admin.sock', run: showStat },
    { id: 'journal', label: L('HAProxy log since the morning deploy', 'Log HAProxy từ lần triển khai sáng nay'), command: 'journalctl -u haproxy --since 09:00', run: haproxyJournal },
    { id: 'ss', label: L('Established connections from HAProxy to the servers', 'Các kết nối đã thiết lập từ HAProxy tới máy chủ'), command: `ss -tn state established '( dport = :${GRPC_PORT} )'`, run: lbSockets },
    { id: 'prometheus', label: L('Calls handled and CPU per payment server', 'Số lời gọi đã xử lý và CPU trên mỗi máy chủ thanh toán'), command: 'rate(grpc_server_handled_total[1m]) by instance', run: prometheus },
    { id: 'pod-logs', label: L('Errors in the checkout pods', 'Lỗi trong các pod checkout'), command: "kubectl logs -l app=checkout --since=1m | grep DeadlineExceeded", run: podLogs },
    { id: 'config', label: L('The HAProxy configuration', 'Cấu hình HAProxy'), command: 'cat /etc/haproxy/haproxy.cfg', run: haproxyConfig },
  ],
  fixes: [
    { id: 'scale-out', label: L('Ask the autoscaler for three more payment servers now', 'Yêu cầu autoscaler thêm ba máy chủ thanh toán ngay') },
    { id: 'weights', label: L('Give pay-4 to pay-6 weight 200 at runtime with `set server be_pay/pay-N weight 200`', 'Đặt weight 200 cho pay-4 tới pay-6 khi đang chạy bằng `set server be_pay/pay-N weight 200`') },
    { id: 'roundrobin', label: L('Change `balance leastconn` to `balance roundrobin` and reload HAProxy', 'Đổi `balance leastconn` thành `balance roundrobin` và reload HAProxy') },
    { id: 'deadline', label: L('Raise the checkout client’s deadline from 500 ms to 2 s', 'Tăng deadline của client checkout từ 500 ms lên 2 s') },
    { id: 'l7-h2', label: L('Switch frontend and backend to `mode http`, add `proto h2` to the servers, `balance roundrobin`, and reload', 'Chuyển frontend và backend sang `mode http`, thêm `proto h2` cho các server, `balance roundrobin`, rồi reload'), detail: L('HAProxy then terminates HTTP/2 from the pods and balances each call.', 'Khi đó HAProxy kết thúc HTTP/2 từ các pod và phân tải từng lời gọi.') },
  ],
  attempt(fixId) {
    const trace = attemptTrace(fixId);
    const feedback = FEEDBACK[fixId as FixId] ?? L('Nothing changed.', 'Không có gì thay đổi.');
    return { solved: trace.outcome.ok, trace, feedback };
  },
  hints: [
    L('Compare `scur` and `stot` for each server in `show stat`. How many connections has pay-1 received since 09:00, and how many has pay-4 ever received?', 'So sánh `scur` và `stot` của từng máy chủ trong `show stat`. pay-1 đã nhận bao nhiêu kết nối kể từ 09:00, và pay-4 từng nhận bao nhiêu?'),
    L('A gRPC channel opens one HTTP/2 connection and sends every call on it as a stream, for hours. In `mode tcp`, when does HAProxy get to choose a server?', 'Một gRPC channel mở một kết nối HTTP/2 và gửi mọi lời gọi trên đó dưới dạng stream, trong hàng giờ. Ở `mode tcp`, HAProxy được chọn máy chủ vào lúc nào?'),
    L('A fix that only makes the pods reconnect will look good at 14:15. Check what it does at 14:25, after two more servers join.', 'Một cách sửa chỉ khiến pod kết nối lại sẽ trông ổn lúc 14:15. Hãy xem nó ra sao lúc 14:25, sau khi thêm hai máy chủ gia nhập.'),
  ],
  solution: L(
    'Each checkout pod has one long-lived HTTP/2 connection, opened at 09:02 when only pay-1 to pay-3 existed, and HAProxy in `mode tcp` chooses a server only when a connection opens. `stot` shows it: pay-1 to pay-3 have received four connections each all day, pay-4 to pay-6 none. Health checks pass, so nothing looks broken, yet every call still lands on the three original servers. The fix is to balance at the unit that actually carries the load: `mode http` with `proto h2` makes HAProxy an HTTP/2 proxy that spreads each gRPC call over every server that is up, and servers added later take their share on the next call. Reloading, changing the algorithm or restarting pods spreads connections only once and breaks again at the next scale-out. Other durable designs: have the servers close connections periodically (gRPC `MaxConnectionAge` with a grace period, so clients reconnect and an L4 balancer gets a new choice every few minutes), or move balancing into the client (a headless service that returns every server address, plus the gRPC `round_robin` policy). With only one address, the client-side policy has nothing to choose from.',
    'Mỗi pod checkout có một kết nối HTTP/2 sống lâu, mở lúc 09:02 khi mới chỉ có pay-1 tới pay-3, và HAProxy ở `mode tcp` chỉ chọn máy chủ khi kết nối được mở. `stot` cho thấy điều đó: pay-1 tới pay-3 mỗi máy nhận bốn kết nối cả ngày, pay-4 tới pay-6 không nhận cái nào. Health check vẫn qua, nên không có gì trông như hỏng, vậy mà mọi lời gọi vẫn rơi vào ba máy chủ ban đầu. Cách sửa là phân tải ở đúng đơn vị mang tải: `mode http` với `proto h2` biến HAProxy thành proxy HTTP/2, rải từng lời gọi gRPC lên mọi máy chủ đang chạy, và máy chủ thêm sau sẽ nhận phần của mình ngay ở lời gọi kế tiếp. Reload, đổi thuật toán hay khởi động lại pod chỉ rải kết nối được một lần và lại hỏng ở lần scale-out kế tiếp. Các thiết kế bền vững khác: cho máy chủ định kỳ đóng kết nối (gRPC `MaxConnectionAge` kèm thời gian ân hạn, để client kết nối lại và bộ cân bằng tải L4 có cơ hội chọn lại sau vài phút), hoặc chuyển việc phân tải vào client (một headless service trả về mọi địa chỉ máy chủ, cùng policy `round_robin` của gRPC). Khi chỉ có một địa chỉ, policy phía client không có gì để chọn.',
  ),
};
