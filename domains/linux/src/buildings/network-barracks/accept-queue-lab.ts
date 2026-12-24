import { L, same } from '@techverse/i18n';
import { traceBuilder, type LabCheckResult, type LabConfig, type LabDefinition, type StatePanel, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { terminal } from '../kernel-keep/kernel';
import { listenRow, nstat, ssPanel, type Listener } from './net';

/**
 * Lab: a burst against the accept queue. At 09:00:00 the tills of 900 stores
 * open a connection to web01 within 300 ms. The learner chooses
 * net.core.somaxconn, the backlog the application passes to listen(), and
 * how many workers accept connections.
 *
 * The model runs in 1 ms ticks and follows the kernel (5.15):
 * - the queue limit is min(backlog, somaxconn), fixed when listen() is called;
 * - "full" is tested as len > limit, so the queue holds limit + 1 connections;
 * - a SYN that finds the queue full is dropped without a reply and counted in
 *   ListenOverflows; the client retransmits it 1 s and 3 s after the first one;
 * - a client that gives up leaves its connection in the queue, and a worker
 *   still accepts it and does the work.
 * The handshake itself takes no time, so nothing waits in the SYN queue.
 */

const HOST = 'web01';
export const TILLS = 900;
const BURST_MS = 300;
/** One request keeps a worker busy this long, most of it waiting for the database. */
export const SERVICE_MS = 40;
/** The tills give up this long after their first SYN. */
export const CLIENT_TIMEOUT_MS = 3000;
/** tcp_syn_retries on a 5.15 client: after 1 s, then doubling. Offsets from the first SYN. */
const SYN_RETRIES_AT = [0, 1000, 3000, 7000];

export const SOMAXCONN = ['128', '1024', '4096'] as const;
export const BACKLOG = ['128', '511', '2048'] as const;
export const WORKERS = ['8', '16', '32'] as const;

const pick = <T extends string>(values: readonly T[], value: unknown, fallback: T): T => values.find((candidate) => candidate === value) ?? fallback;

export interface QueueSetup {
  somaxconn: number;
  backlog: number;
  workers: number;
}

export function setupFrom(config: LabConfig): QueueSetup {
  return {
    somaxconn: Number(pick(SOMAXCONN, config.somaxconn, '128')),
    backlog: Number(pick(BACKLOG, config.backlog, '511')),
    workers: Number(pick(WORKERS, config.workers, '8')),
  };
}

export interface Burst {
  /** min(backlog, somaxconn): Send-Q of the listening socket. */
  limit: number;
  /** SYNs dropped because the queue was full, per attempt: first SYN, first retransmission, … */
  dropsByAttempt: number[];
  /** Their sum: how far ListenOverflows moved. */
  drops: number;
  /** Longest the accept queue ever was. */
  peak: number;
  /** Tills that had their answer within the timeout. */
  served: number;
  /** Tills that connected but gave up before the answer. */
  late: number;
  /** Tills that never got a connection. */
  neverConnected: number;
  /** Worker time spent on tills that had already given up. */
  wastedMs: number;
  /** The slowest answer that still arrived in time. */
  slowestMs: number;
  /** When the last request was finished. */
  drainedAt: number;
}

/** Plays the burst. Pure, so the test can call it directly. */
export function playBurst(setup: QueueSetup): Burst {
  const limit = Math.min(setup.backlog, setup.somaxconn);
  const syns = new Map<number, { first: number; attempt: number }[]>();
  const schedule = (first: number, attempt: number) => {
    const offset = SYN_RETRIES_AT[attempt];
    if (offset === undefined || offset >= CLIENT_TIMEOUT_MS) return false;
    const at = first + offset;
    syns.set(at, [...(syns.get(at) ?? []), { first, attempt }]);
    return true;
  };
  for (let till = 0; till < TILLS; till += 1) schedule(Math.floor((till * BURST_MS) / TILLS), 0);

  const queue: number[] = [];
  const freeAt = Array.from({ length: setup.workers }, () => 0);
  const dropsByAttempt: number[] = [];
  let peak = 0;
  let served = 0;
  let late = 0;
  let neverConnected = 0;
  let wastedMs = 0;
  let slowestMs = 0;
  let drainedAt = 0;

  const accept = (now: number) => {
    for (const [worker, free] of freeAt.entries()) {
      if (free > now) continue;
      const first = queue.shift();
      if (first === undefined) return;
      const done = now + SERVICE_MS;
      freeAt[worker] = done;
      drainedAt = done;
      if (done - first <= CLIENT_TIMEOUT_MS) {
        served += 1;
        slowestMs = Math.max(slowestMs, done - first);
      } else {
        late += 1;
        wastedMs += SERVICE_MS;
      }
    }
  };

  for (let now = 0; queue.length > 0 || syns.size > 0; now += 1) {
    accept(now);
    for (const syn of syns.get(now) ?? []) {
      // sk_acceptq_is_full(): len > limit, not >=.
      if (queue.length > limit) {
        dropsByAttempt[syn.attempt] = (dropsByAttempt[syn.attempt] ?? 0) + 1;
        if (!schedule(syn.first, syn.attempt + 1)) neverConnected += 1;
        continue;
      }
      queue.push(syn.first);
      accept(now);
      peak = Math.max(peak, queue.length);
    }
    syns.delete(now);
  }
  return { limit, dropsByAttempt, drops: dropsByAttempt.reduce((sum, count) => sum + count, 0), peak, served, late, neverConnected, wastedMs, slowestMs, drainedAt };
}

// --- Trace ---------------------------------------------------------------------------------------

const NODES: TraceNode[] = [
  { id: 'tills', kind: 'client', label: L('900 store tills', '900 máy tính tiền'), caption: `timeout ${CLIENT_TIMEOUT_MS / 1000} s`, position: { x: 0, y: 120 } },
  { id: 'kernel', kind: 'queue', label: L('Kernel: accept queue', 'Kernel: accept queue'), caption: `${HOST} · 0.0.0.0:8080`, position: { x: 280, y: 120 } },
  { id: 'app', kind: 'process', label: L('Price service', 'Service bảng giá'), caption: 'prices · accept()', position: { x: 560, y: 120 } },
];
const LINKS: TraceLink[] = [
  { id: 'tills-kernel', a: 'tills', b: 'kernel', label: 'TCP 8080' },
  { id: 'kernel-app', a: 'kernel', b: 'app', label: 'accept()', logical: true },
];

const secs = (ms: number) => (ms / 1000).toFixed(1);
const listener = (limit: number): Listener => ({ addr: '0.0.0.0', port: 8080, backlog: limit, name: 'prices', pid: 1874, fd: 5 });

const queuePanel = (limit: number, recvQ: number, id: string): StatePanel => ssPanel(id, 'kernel', "ss -ltn 'sport = :8080'", [{ ...listenRow(listener(limit), recvQ), extra: undefined }]);

/** The counters stood at zero before 09:00, so the absolute values are the burst's own. */
const counters = (drops: number, id: string): StatePanel =>
  terminal(id, 'kernel', 'nstat -az TcpExtListenOverflows TcpExtListenDrops', nstat([['TcpExtListenOverflows', drops], ['TcpExtListenDrops', drops]]), same('nstat'));

export function simulateBurst(config: LabConfig): Trace {
  const setup = setupFrom(config);
  const burst = playBurst(setup);
  const rate = (setup.workers * 1000) / SERVICE_MS;
  const firstDrops = burst.dropsByAttempt[0] ?? 0;
  const secondDrops = burst.dropsByAttempt[1] ?? 0;
  const t = traceBuilder({ id: 'linux-accept-queue-lab', title: L('The nine o\'clock burst', 'Đợt dồn dập lúc chín giờ'), nodes: NODES, links: LINKS, lanes: ['tills', 'kernel', 'app'] });

  t.phase(L('08:59, the service restarts', '08:59, service khởi động lại'));
  t.hop('app', 'kernel', {
    duration: 1,
    title: same(`listen(5, ${setup.backlog}) = 0`),
    detail:
      setup.backlog > setup.somaxconn
        ? L(
            `The service asked for a queue of ${setup.backlog}. \`net.core.somaxconn\` is ${setup.somaxconn}, so the kernel uses ${burst.limit} and still returns success: no error, no log line. The only place it shows is \`Send-Q\` of the listening socket.`,
            `Service xin một hàng đợi ${setup.backlog}. \`net.core.somaxconn\` là ${setup.somaxconn}, nên kernel dùng ${burst.limit} mà vẫn trả về thành công: không có lỗi, không có dòng log nào. Nơi duy nhất nó lộ ra là \`Send-Q\` của socket đang lắng nghe.`,
          )
        : L(
            `The service asked for a queue of ${setup.backlog} and \`net.core.somaxconn\` (${setup.somaxconn}) allows it. On a LISTEN socket \`Send-Q\` is that limit and \`Recv-Q\` is how many connections are waiting for \`accept()\` right now.`,
            `Service xin một hàng đợi ${setup.backlog} và \`net.core.somaxconn\` (${setup.somaxconn}) cho phép. Với socket LISTEN, \`Send-Q\` là giới hạn đó, còn \`Recv-Q\` là số kết nối đang chờ \`accept()\` ngay lúc này.`,
          ),
    state: [queuePanel(burst.limit, 0, 'ss-idle')],
  });

  t.phase(L('09:00:00, everyone at once', '09:00:00, tất cả cùng lúc'));
  t.hop('tills', 'kernel', {
    duration: BURST_MS,
    title: L(`${TILLS} SYNs in ${BURST_MS} ms`, `${TILLS} gói SYN trong ${BURST_MS} ms`),
    detail: L(
      `The kernel completes each handshake by itself and puts the connection in the accept queue; the service is not involved yet. ${setup.workers} workers at ${SERVICE_MS} ms per request take ${rate} connections a second out of the queue, while the tills put ${(TILLS * 1000) / BURST_MS} a second in.`,
      `Kernel tự hoàn tất từng lần bắt tay rồi đặt kết nối vào accept queue; service chưa hề tham gia. ${setup.workers} worker với ${SERVICE_MS} ms mỗi request lấy ${rate} kết nối mỗi giây ra khỏi hàng đợi, trong khi các máy tính tiền đưa vào ${(TILLS * 1000) / BURST_MS} kết nối mỗi giây.`,
    ),
    state: [queuePanel(burst.limit, burst.peak, 'ss-peak')],
  });

  if (firstDrops > 0) {
    t.local('kernel', {
      status: 'error',
      title: L(`Queue full: ${firstDrops} SYNs dropped`, `Hàng đợi đầy: bỏ ${firstDrops} gói SYN`),
      detail: L(
        `\`Recv-Q\` reached ${burst.peak} against a limit of ${burst.limit} (the kernel tests "greater than", so one extra fits). Every further SYN is dropped without any reply. To those tills this looks exactly like packet loss, and the service logs nothing because it was never told. Only \`ListenOverflows\` knows.`,
        `\`Recv-Q\` lên tới ${burst.peak} trên giới hạn ${burst.limit} (kernel so sánh "lớn hơn", nên lọt thêm được một). Mọi gói SYN sau đó bị bỏ mà không có phản hồi nào. Với các máy đó, chuyện này trông hệt như mất gói, và service không ghi log gì vì chẳng ai báo cho nó. Chỉ \`ListenOverflows\` biết.`,
      ),
      state: [counters(firstDrops, 'nstat-first')],
    });
    t.hop('tills', 'kernel', {
      duration: BURST_MS,
      wait: 1000 - BURST_MS,
      status: secondDrops > 0 ? 'dropped' : 'delivered',
      title: L(`1 s later: ${firstDrops} SYNs again`, `1 giây sau: lại ${firstDrops} gói SYN`),
      detail:
        secondDrops > 0
          ? L(
              `TCP on the tills retransmits the SYN after 1 s. The retries arrive as closely packed as the first wave: the queue fills again and ${secondDrops} are dropped a second time. The next retry would come 3 s after the first SYN, and by then the tills have given up.`,
              `TCP trên các máy tính tiền gửi lại SYN sau 1 giây. Các lần gửi lại tới dồn dập y như đợt đầu: hàng đợi lại đầy và ${secondDrops} gói bị bỏ lần thứ hai. Lần gửi lại kế tiếp sẽ là 3 giây sau gói SYN đầu tiên, khi đó các máy đã bỏ cuộc.`,
            )
          : L(
              'TCP on the tills retransmits the SYN after 1 s. This time there is room, so they get in, one full second late. A latency graph with a spike at exactly 1 s is a classic sign of dropped SYNs.',
              'TCP trên các máy tính tiền gửi lại SYN sau 1 giây. Lần này còn chỗ nên chúng vào được, muộn trọn một giây. Biểu đồ độ trễ có một đỉnh ở đúng 1 giây là dấu hiệu kinh điển của SYN bị bỏ.',
            ),
      state: [counters(burst.drops, 'nstat-second')],
    });
  } else {
    t.local('kernel', {
      status: 'success',
      title: L(`Everything fits: at most ${burst.peak} waiting`, `Vừa đủ chỗ: nhiều nhất ${burst.peak} kết nối chờ`),
      detail: L(
        `The queue peaks at ${burst.peak}, under its limit of ${burst.limit}. No SYN is dropped. Being in the queue is not being served, though: the last till in line waits for everyone before it.`,
        `Hàng đợi lên cao nhất ${burst.peak}, dưới giới hạn ${burst.limit}. Không gói SYN nào bị bỏ. Nhưng nằm trong hàng đợi chưa phải là được phục vụ: máy cuối hàng phải chờ mọi máy đứng trước.`,
      ),
      state: [counters(0, 'nstat-first')],
    });
  }

  t.phase(L('The queue drains', 'Hàng đợi vơi dần'));
  t.hop('kernel', 'app', {
    duration: Math.max(1, burst.drainedAt - t.now),
    status: burst.late > 0 ? 'error' : 'delivered',
    title: L(`accept() × ${TILLS - burst.neverConnected}, done after ${secs(burst.drainedAt)} s`, `accept() × ${TILLS - burst.neverConnected}, xong sau ${secs(burst.drainedAt)} giây`),
    detail:
      burst.late > 0
        ? L(
            `At ${rate} requests a second the queue needs ${secs(burst.drainedAt)} s to empty, but a till waits only ${CLIENT_TIMEOUT_MS / 1000} s. A connection stays in the queue after its client has hung up, so the workers still accept ${burst.late} dead ones and spend ${secs(burst.wastedMs)} s of worker time on answers nobody reads. A longer queue does not add capacity; it only turns refusals into waiting.`,
            `Với ${rate} request mỗi giây, hàng đợi cần ${secs(burst.drainedAt)} giây để cạn, nhưng mỗi máy chỉ chờ ${CLIENT_TIMEOUT_MS / 1000} giây. Kết nối vẫn nằm trong hàng đợi sau khi client đã cúp máy, nên các worker vẫn accept ${burst.late} kết nối chết và tốn ${secs(burst.wastedMs)} giây thời gian worker cho những câu trả lời không ai đọc. Hàng đợi dài hơn không thêm năng lực xử lý; nó chỉ biến việc bị từ chối thành việc phải chờ.`,
          )
        : L(
            `The workers take ${rate} connections a second. Nobody who got into the queue had to wait longer than the timeout.`,
            `Các worker lấy ra ${rate} kết nối mỗi giây. Không máy nào đã vào được hàng đợi mà phải chờ quá timeout.`,
          ),
  });
  const unserved = burst.late + burst.neverConnected;
  t.hop('kernel', 'tills', {
    duration: 1,
    status: unserved > 0 ? 'error' : 'success',
    title: L(`${burst.served} of ${TILLS} tills have today's prices`, `${burst.served} trên ${TILLS} máy có bảng giá hôm nay`),
    detail:
      unserved > 0
        ? L(
            `${burst.neverConnected} never got a connection and ${burst.late} gave up while waiting for the answer.`,
            `${burst.neverConnected} máy không hề kết nối được và ${burst.late} máy bỏ cuộc khi đang chờ câu trả lời.`,
          )
        : L(`The slowest answer took ${secs(burst.slowestMs)} s.`, `Câu trả lời chậm nhất mất ${secs(burst.slowestMs)} giây.`),
  });

  const ok = burst.drops === 0 && unserved === 0;
  return t.build(
    {
      ok,
      code: ok ? 'absorbed' : burst.drops > 0 ? 'listen-overflow' : 'too-slow',
      summary: L(
        `${burst.served} of ${TILLS} tills served in time; ListenOverflows +${burst.drops}; slowest answer ${secs(burst.slowestMs)} s.`,
        `${burst.served} trên ${TILLS} máy được phục vụ kịp; ListenOverflows +${burst.drops}; câu trả lời chậm nhất ${secs(burst.slowestMs)} giây.`,
      ),
    },
    { limit: burst.limit, peak: burst.peak, drops: burst.drops, served: burst.served, late: burst.late, neverConnected: burst.neverConnected, wastedMs: burst.wastedMs, slowestMs: burst.slowestMs },
  );
}

function evaluateBurst(trace: Trace): LabCheckResult[] {
  const facts = trace.facts ?? {};
  const drops = Number(facts.drops);
  const served = Number(facts.served);
  const wasted = Number(facts.wastedMs);
  return [
    {
      id: 'no-overflow',
      label: L('No SYN is dropped: `ListenOverflows` does not move', 'Không gói SYN nào bị bỏ: `ListenOverflows` không tăng'),
      passed: drops === 0,
      detail: L(`ListenOverflows +${drops}; the queue peaked at ${String(facts.peak)} with a limit of ${String(facts.limit)}`, `ListenOverflows +${drops}; hàng đợi lên cao nhất ${String(facts.peak)} với giới hạn ${String(facts.limit)}`),
    },
    {
      id: 'all-served',
      label: L(`All ${TILLS} tills have an answer within ${CLIENT_TIMEOUT_MS / 1000} s`, `Cả ${TILLS} máy có câu trả lời trong vòng ${CLIENT_TIMEOUT_MS / 1000} giây`),
      passed: served === TILLS,
      detail: L(`${served} served, ${String(facts.late)} gave up in the queue, ${String(facts.neverConnected)} never connected`, `${served} máy được phục vụ, ${String(facts.late)} máy bỏ cuộc trong hàng đợi, ${String(facts.neverConnected)} máy không kết nối được`),
    },
    {
      id: 'no-waste',
      label: L('No worker serves a till that has already given up', 'Không worker nào phục vụ một máy đã bỏ cuộc'),
      passed: wasted === 0,
      detail: L(`${secs(wasted)} s of worker time spent on dead connections`, `${secs(wasted)} giây thời gian worker dành cho kết nối chết`),
    },
  ];
}

export const acceptQueueLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L(
    `At 09:00 all ${TILLS} tills must get today's prices within ${CLIENT_TIMEOUT_MS / 1000} s, without a single dropped connection attempt.`,
    `Lúc 09:00, cả ${TILLS} máy tính tiền phải nhận được bảng giá hôm nay trong vòng ${CLIENT_TIMEOUT_MS / 1000} giây, không có lần kết nối nào bị bỏ.`,
  ),
  brief: L(
    `**${HOST}** (Ubuntu 22.04, 4 vCPUs) serves the price list to ${TILLS} store tills. Every morning at 09:00:00 they all connect within ${BURST_MS} ms, and some stores open with yesterday's prices. CPU is low and the service log shows nothing unusual. Somebody once copied \`net.core.somaxconn = 128\` from an old tuning guide into \`/etc/sysctl.d/\` (the default has been 4096 since Linux 5.4). The till firmware, which could spread its requests out, cannot be changed this month. You choose the sysctl, the backlog the service passes to \`listen()\`, and the number of workers; each worker handles one request at a time and needs ${SERVICE_MS} ms, mostly waiting for the database. The service is restarted after your change, because the queue limit is fixed at the moment \`listen()\` is called. Watch \`Recv-Q\` and \`Send-Q\` on the listening socket.`,
    `**${HOST}** (Ubuntu 22.04, 4 vCPU) phục vụ bảng giá cho ${TILLS} máy tính tiền ở các cửa hàng. Sáng nào vào lúc 09:00:00 chúng cũng cùng kết nối trong vòng ${BURST_MS} ms, và vài cửa hàng mở cửa với bảng giá hôm qua. CPU thấp và log của service không có gì lạ. Ai đó từng chép \`net.core.somaxconn = 128\` từ một bài hướng dẫn tuning cũ vào \`/etc/sysctl.d/\` (mặc định đã là 4096 từ Linux 5.4). Firmware của máy tính tiền, thứ có thể giãn các request ra, chưa thể sửa trong tháng này. Bạn chọn giá trị sysctl, backlog mà service truyền cho \`listen()\`, và số worker; mỗi worker xử lý một request tại một thời điểm và cần ${SERVICE_MS} ms, phần lớn là chờ database. Service được khởi động lại sau khi bạn đổi, vì giới hạn hàng đợi được chốt đúng lúc \`listen()\` được gọi. Hãy để ý \`Recv-Q\` và \`Send-Q\` của socket đang lắng nghe.`,
  ),
  params: [
    {
      id: 'somaxconn',
      kind: 'select',
      label: same('net.core.somaxconn'),
      help: L('The ceiling for every listen() backlog on the host. A larger request is lowered to it without an error.', 'Mức trần cho mọi backlog của listen() trên máy. Yêu cầu lớn hơn bị hạ xuống mức này mà không báo lỗi.'),
      options: SOMAXCONN.map((value) => ({ value, label: same(value) })),
      default: '128',
    },
    {
      id: 'backlog',
      kind: 'select',
      label: L('Backlog passed to listen()', 'Backlog truyền cho listen()'),
      help: L('The application decides this: 511 is the default of nginx and Node.js on Linux.', 'Ứng dụng quyết định con số này: 511 là mặc định của nginx và Node.js trên Linux.'),
      options: BACKLOG.map((value) => ({ value, label: same(value) })),
      default: '511',
    },
    {
      id: 'workers',
      kind: 'select',
      label: L('Workers', 'Số worker'),
      help: L(`Each takes one connection at a time and holds it for ${SERVICE_MS} ms.`, `Mỗi worker nhận một kết nối tại một thời điểm và giữ nó trong ${SERVICE_MS} ms.`),
      options: WORKERS.map((value) => ({ value, label: same(value) })),
      default: '8',
    },
  ],
  simulate: simulateBurst,
  evaluate: (trace) => evaluateBurst(trace),
};
