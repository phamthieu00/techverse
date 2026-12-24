import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type LabCheckResult, type LabConfig, type LabDefinition, type StatePanel, type Trace, type TraceBuilder, type TraceLink, type TraceNode } from '@techverse/lab-engine';

/**
 * Lab: ride out a database restart. orders.service exits with status 1
 * whenever it cannot reach PostgreSQL, and the database is down for 25 s of
 * maintenance. The learner picks Restart=, RestartSec= and the start rate
 * limit. The model follows systemd's rules: only some Restart= values restart
 * a non-zero exit, every start (automatic ones included) is counted by the
 * start limit, and the limit is the fixed-window counter systemd uses
 * (src/basic/ratelimit.c): the window opens at the first counted start and
 * a start is refused once StartLimitBurst starts fall inside it.
 */

const HOST = 'web01';
const UNIT = 'orders.service';
const DESCRIPTION = 'Order API';
/** PostgreSQL comes back this long after it dropped the connection. */
export const DB_DOWN_MS = 25_000;
/** A start that cannot connect gives up and exits 1 after this long. */
export const FAIL_AFTER_MS = 300;
/** Recovery must come within this long of the database returning. */
const RECOVERY_BUDGET_MS = 10_000;
/** More failed starts than this during the outage counts as hammering the database. */
const MAX_ATTEMPTS = 20;
const FIRST_PID = 1873;

export type RestartPolicy = 'no' | 'on-success' | 'on-failure' | 'on-abnormal' | 'always';

export interface RestartConfig {
  restart: RestartPolicy;
  /** RestartSec=, in milliseconds. */
  restartSecMs: number;
  /** StartLimitIntervalSec=, in seconds; 0 disables the limit. */
  intervalSec: number;
  burst: number;
}

export interface StartAttempt {
  /** Restart counter after this restart was scheduled (1 for the first restart). */
  counter: number;
  at: number;
  pid: number;
  connected: boolean;
}

export interface RestartOutcome {
  attempts: StartAttempt[];
  /** When the limit refused a start, or null. */
  limitHitAt: number | null;
  /** When the service was serving again, or null. */
  recoveredAt: number | null;
  /** Why the unit stopped trying when it did not recover. */
  result: 'running' | 'exit-code' | 'start-limit-hit';
}

/** Which Restart= values restart a main process that exited with status 1 (systemd.service(5), table 2). */
export const restartsOnExitCode = (policy: RestartPolicy) => policy === 'on-failure' || policy === 'always';

export function restartOutcome(config: RestartConfig): RestartOutcome {
  const attempts: StartAttempt[] = [];
  if (!restartsOnExitCode(config.restart)) return { attempts, limitHitAt: null, recoveredAt: null, result: 'exit-code' };
  const limited = config.intervalSec > 0 && config.burst > 0;
  const intervalMs = config.intervalSec * 1000;
  let windowBegin: number | null = null;
  let counted = 0;
  let exitedAt = 0;
  for (let counter = 1; ; counter += 1) {
    const at = exitedAt + config.restartSecMs;
    if (limited) {
      if (windowBegin === null || at - windowBegin > intervalMs) {
        windowBegin = at;
        counted = 0;
      }
      if (counted >= config.burst) return { attempts, limitHitAt: at, recoveredAt: null, result: 'start-limit-hit' };
      counted += 1;
    }
    const connected = at + FAIL_AFTER_MS >= DB_DOWN_MS;
    attempts.push({ counter, at, pid: FIRST_PID + counter * 3, connected });
    if (connected) return { attempts, limitHitAt: null, recoveredAt: at + FAIL_AFTER_MS, result: 'running' };
    exitedAt = at + FAIL_AFTER_MS;
  }
}

function readConfig(config: LabConfig): RestartConfig {
  const pick = <T extends string>(value: unknown, allowed: readonly T[], fallback: T): T =>
    typeof value === 'string' && (allowed as readonly string[]).includes(value) ? (value as T) : fallback;
  const num = (value: unknown, fallback: number) => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);
  return {
    restart: pick(config.restart, ['no', 'on-success', 'on-failure', 'on-abnormal', 'always'] as const, 'on-failure'),
    restartSecMs: Math.round(Math.max(0, Math.min(60, num(config.restartSec, 0.1))) * 10) * 100,
    intervalSec: Math.round(Math.max(0, Math.min(300, num(config.startLimitIntervalSec, 10)))),
    burst: Math.round(Math.max(1, Math.min(100, num(config.startLimitBurst, 5)))),
  };
}

// --- Journal lines ----------------------------------------------------------------

const two = (value: number) => String(value).padStart(2, '0');
/** The outage starts at 03:00:00; journalctl's short format shows whole seconds. */
function stamp(ms: number): string {
  const total = Math.floor(ms / 1000);
  return `Dec 23 03:${two(Math.floor(total / 60))}:${two(total % 60)}`;
}
const sd = (ms: number, text: string) => `${stamp(ms)} ${HOST} systemd[1]: ${text}`;
const app = (ms: number, pid: number, text: string) => `${stamp(ms)} ${HOST} orders[${pid}]: ${text}`;

function exitLines(ms: number): string[] {
  return [sd(ms, `${UNIT}: Main process exited, code=exited, status=1/FAILURE`), sd(ms, `${UNIT}: Failed with result 'exit-code'.`)];
}

function restartLines(attempt: StartAttempt): string[] {
  return [
    sd(attempt.at, `${UNIT}: Scheduled restart job, restart counter is at ${attempt.counter}.`),
    sd(attempt.at, `Stopped ${UNIT} - ${DESCRIPTION}.`),
    sd(attempt.at, `Started ${UNIT} - ${DESCRIPTION}.`),
  ];
}

/**
 * What journalctl -u orders shows, in order: the first crash, then the first
 * `upTo` restarts, then the start-limit lines once every restart is included.
 */
export function journalLines(outcome: RestartOutcome, upTo = outcome.attempts.length): string[] {
  const lines = [app(0, FIRST_PID, 'FATAL: lost connection to db01:5432: server closed the connection unexpectedly'), ...exitLines(0)];
  for (const attempt of outcome.attempts.slice(0, upTo)) {
    lines.push(...restartLines(attempt));
    if (attempt.connected) {
      lines.push(app(attempt.at + FAIL_AFTER_MS, attempt.pid, 'connected to db01:5432, listening on :8080'));
    } else {
      lines.push(app(attempt.at + FAIL_AFTER_MS, attempt.pid, 'FATAL: connect to db01:5432: Connection refused'), ...exitLines(attempt.at + FAIL_AFTER_MS));
    }
  }
  if (outcome.limitHitAt !== null && upTo >= outcome.attempts.length) {
    const at = outcome.limitHitAt;
    lines.push(
      sd(at, `${UNIT}: Scheduled restart job, restart counter is at ${outcome.attempts.length + 1}.`),
      sd(at, `Stopped ${UNIT} - ${DESCRIPTION}.`),
      sd(at, `${UNIT}: Start request repeated too quickly.`),
      sd(at, `${UNIT}: Failed with result 'start-limit-hit'.`),
      sd(at, `Failed to start ${UNIT} - ${DESCRIPTION}.`),
    );
  }
  return lines;
}

function journalPanel(lines: string[], tail = 6): StatePanel {
  return {
    id: 'journal',
    nodeId: 'systemd',
    title: L(`journalctl -u orders (last ${Math.min(tail, lines.length)} lines)`, `journalctl -u orders (${Math.min(tail, lines.length)} dòng cuối)`),
    columns: ['journalctl -u orders --no-pager'],
    rows: lines.slice(-tail).map((line) => [line]),
  };
}

function unitPanel(config: RestartConfig, state: string, counter: number, counted: string): StatePanel {
  return {
    id: 'unit',
    nodeId: 'systemd',
    title: L(`${UNIT} as systemd sees it`, `${UNIT} dưới góc nhìn của systemd`),
    rows: [
      { label: 'ActiveState', value: state, changed: true },
      { label: 'Restart', value: config.restart },
      { label: 'RestartSec', value: timespan(config.restartSecMs) },
      { label: 'NRestarts', value: String(counter), changed: true },
      {
        label: 'StartLimit',
        value:
          config.intervalSec > 0
            ? L(`${counted} of ${config.burst} in ${config.intervalSec}s`, `${counted}/${config.burst} trong ${config.intervalSec}s`)
            : L('disabled (StartLimitIntervalSec=0)', 'đã tắt (StartLimitIntervalSec=0)'),
      },
    ],
  };
}

/** How many starts the fixed window has counted at a given moment. */
function countedAt(config: RestartConfig, attempts: StartAttempt[], index: number): string {
  if (config.intervalSec <= 0) return '0';
  let begin: number | null = null;
  let counted = 0;
  for (const attempt of attempts.slice(0, index + 1)) {
    if (begin === null || attempt.at - begin > config.intervalSec * 1000) {
      begin = attempt.at;
      counted = 0;
    }
    counted += 1;
  }
  return String(counted);
}

// --- Trace --------------------------------------------------------------------------

const NODES: TraceNode[] = [
  { id: 'systemd', kind: 'process', label: L('systemd (PID 1)', 'systemd (PID 1)'), caption: L(`${HOST} · service manager`, `${HOST} · trình quản lý service`), position: { x: 0, y: 120 } },
  { id: 'orders', kind: 'process', label: same(UNIT), caption: '/usr/local/bin/orders · :8080', position: { x: 260, y: 120 } },
  { id: 'db', kind: 'database', label: same('PostgreSQL'), caption: 'db01 · 10.0.2.15:5432', position: { x: 520, y: 120 } },
];

const LINKS: TraceLink[] = [
  { id: 'systemd-orders', a: 'systemd', b: 'orders', label: 'fork · exec · SIGCHLD', logical: true },
  { id: 'orders-db', a: 'orders', b: 'db', label: 'TCP 5432' },
];

const seconds = (ms: number) => (ms / 1000).toFixed(1);

/** A span the way systemctl show prints one: "100ms", "5s", "1s 500ms", "0". */
function timespan(ms: number): string {
  if (ms === 0) return '0';
  const whole = Math.floor(ms / 1000);
  const rest = ms % 1000;
  return [whole > 0 ? `${whole}s` : '', rest > 0 ? `${rest}ms` : ''].filter(Boolean).join(' ');
}

function traceAttempt(t: TraceBuilder, config: RestartConfig, outcome: RestartOutcome, index: number): void {
  const attempt = outcome.attempts[index];
  if (!attempt) return;
  t.local('systemd', {
    wait: Math.max(0, attempt.at - t.now),
    title: L(`Restart ${attempt.counter} after RestartSec=${timespan(config.restartSecMs)}`, `Restart lần ${attempt.counter} sau RestartSec=${timespan(config.restartSecMs)}`),
    detail: L(
      `The restart timer fires and systemd queues a start job. Before running it, systemd asks the start limit: ${config.intervalSec > 0 ? `this is start ${countedAt(config, outcome.attempts, index)} of ${config.burst} allowed in the current ${config.intervalSec} s window` : 'the limit is disabled, so every start is allowed'}.`,
      `Bộ hẹn giờ restart kích hoạt và systemd xếp một start job. Trước khi chạy, systemd hỏi start limit: ${config.intervalSec > 0 ? `đây là lần start thứ ${countedAt(config, outcome.attempts, index)} trong ${config.burst} lần được phép của cửa sổ ${config.intervalSec} giây hiện tại` : 'giới hạn đã bị tắt, nên lần start nào cũng được phép'}.`,
    ),
    state: [unitPanel(config, 'activating', attempt.counter, countedAt(config, outcome.attempts, index))],
  });
  t.hop('systemd', 'orders', {
    duration: 5,
    title: same(`fork() + execve() = PID ${attempt.pid}`),
    detail: L(
      `Type=simple: systemd logs "Started ${UNIT}" as soon as the process exists, before it has connected to anything.`,
      `Type=simple: systemd ghi "Started ${UNIT}" ngay khi tiến trình tồn tại, trước khi nó kết nối tới bất cứ đâu.`,
    ),
  });
  if (attempt.connected) {
    t.hop('orders', 'db', {
      duration: FAIL_AFTER_MS - 5,
      status: 'success',
      title: L('Connected to db01:5432', 'Đã kết nối tới db01:5432'),
      detail: L('PostgreSQL is accepting connections again. The service is serving on :8080.', 'PostgreSQL đã nhận kết nối trở lại. Service đang phục vụ trên :8080.'),
      state: [unitPanel(config, 'active (running)', attempt.counter, countedAt(config, outcome.attempts, index)), journalPanel(journalLines(outcome, index + 1))],
    });
    return;
  }
  t.hop('orders', 'db', {
    duration: FAIL_AFTER_MS - 6,
    status: 'dropped',
    title: same('connect() = -1 ECONNREFUSED'),
    detail: L(
      `db01 is up but nothing listens on 5432 yet, so its kernel answers the SYN with a RST. The database is back ${seconds(Math.max(0, DB_DOWN_MS - attempt.at))} s from now.`,
      `db01 vẫn chạy nhưng chưa có gì lắng nghe ở cổng 5432, nên kernel của nó trả lời SYN bằng RST. Còn ${seconds(Math.max(0, DB_DOWN_MS - attempt.at))} giây nữa database mới trở lại.`,
    ),
  });
  t.hop('orders', 'systemd', {
    duration: 1,
    status: 'error',
    title: same('exit(1) → SIGCHLD'),
    detail: L(
      `The process exits with status 1 and systemd reaps it: result 'exit-code'. With Restart=${config.restart} that schedules another restart.`,
      `Tiến trình thoát với status 1 và systemd thu dọn nó: kết quả 'exit-code'. Với Restart=${config.restart}, việc đó lên lịch thêm một lần restart nữa.`,
    ),
  });
}

export function simulateRestart(raw: LabConfig): Trace {
  const config = readConfig(raw);
  const outcome = restartOutcome(config);
  const lines = journalLines(outcome);
  const t = traceBuilder({ id: 'linux-restart-lab', title: L('Riding out a database restart', 'Vượt qua một lần database khởi động lại'), nodes: NODES, links: LINKS, lanes: ['systemd', 'orders', 'db'] });

  t.phase(L('The database goes away', 'Database biến mất'));
  t.local('db', {
    duration: 1,
    title: L('PostgreSQL restarts for a minor upgrade', 'PostgreSQL khởi động lại để nâng bản vá'),
    detail: L(
      `A planned restart: PostgreSQL will refuse connections for ${DB_DOWN_MS / 1000} s. Every backend gets "FATAL: terminating connection due to administrator command".`,
      `Một lần restart có kế hoạch: PostgreSQL sẽ từ chối kết nối trong ${DB_DOWN_MS / 1000} giây. Mọi backend nhận "FATAL: terminating connection due to administrator command".`,
    ),
  });
  t.hop('db', 'orders', {
    duration: 1,
    status: 'error',
    title: L('Connection terminated', 'Kết nối bị cắt'),
    detail: L('orders treats a lost database as fatal and exits with status 1. That is a reasonable design only if something restarts it.', 'orders coi việc mất database là lỗi nghiêm trọng và thoát với status 1. Thiết kế đó chỉ hợp lý khi có thứ gì đó khởi động lại nó.'),
  });
  t.hop('orders', 'systemd', {
    duration: 1,
    status: 'error',
    title: same(`PID ${FIRST_PID}: status=1/FAILURE`),
    detail: L(
      restartsOnExitCode(config.restart)
        ? `Restart=${config.restart} restarts a non-zero exit, so systemd arms a ${config.restartSecMs} ms timer.`
        : config.restart === 'on-abnormal'
          ? 'Restart=on-abnormal restarts on a signal, a timeout or a watchdog, but not on a clean non-zero exit code. Nothing is scheduled.'
          : `Restart=${config.restart} never restarts a non-zero exit. The unit stays failed until someone starts it.`,
      restartsOnExitCode(config.restart)
        ? `Restart=${config.restart} restart khi thoát với mã khác 0, nên systemd đặt một bộ hẹn giờ ${config.restartSecMs} ms.`
        : config.restart === 'on-abnormal'
          ? 'Restart=on-abnormal restart khi bị tín hiệu, timeout hoặc watchdog, nhưng không restart khi thoát bình thường với mã khác 0. Không có gì được lên lịch.'
          : `Restart=${config.restart} không bao giờ restart khi thoát với mã khác 0. Unit nằm ở trạng thái failed cho tới khi có người khởi động nó.`,
    ),
    state: [unitPanel(config, restartsOnExitCode(config.restart) ? 'activating (auto-restart)' : 'failed', 0, '0'), journalPanel(lines.slice(0, 3))],
  });

  if (outcome.attempts.length > 0) {
    t.phase(L('Restarts', 'Các lần restart'));
    const shown = Math.min(2, outcome.attempts.length);
    for (let index = 0; index < shown; index += 1) traceAttempt(t, config, outcome, index);
    const lastIndex = outcome.attempts.length - 1;
    const middle = outcome.attempts.slice(shown, outcome.recoveredAt !== null ? lastIndex : undefined);
    const lastMiddle = middle[middle.length - 1];
    if (middle.length > 0 && lastMiddle) {
      const until = lastMiddle.at + FAIL_AFTER_MS;
      t.local('systemd', {
        duration: Math.max(1, until - t.now),
        status: 'error',
        title: L(`${middle.length} more failed starts`, `Thêm ${middle.length} lần start thất bại`),
        detail: L(
          `Restarts ${middle[0]?.counter ?? 0}–${lastMiddle.counter} go the same way: started, Connection refused, exit 1, between ${seconds(middle[0]?.at ?? 0)} s and ${seconds(until)} s.`,
          `Các lần restart ${middle[0]?.counter ?? 0}–${lastMiddle.counter} diễn ra y hệt: khởi động, Connection refused, thoát 1, trong khoảng từ giây ${seconds(middle[0]?.at ?? 0)} tới giây ${seconds(until)}.`,
        ),
        state: [unitPanel(config, 'activating (auto-restart)', lastMiddle.counter, countedAt(config, outcome.attempts, shown + middle.length - 1)), journalPanel(journalLines(outcome, shown + middle.length).slice(0, outcome.limitHitAt === null ? undefined : -5))],
      });
    }
    if (outcome.recoveredAt !== null && lastIndex >= shown) traceAttempt(t, config, outcome, lastIndex);
  }

  if (outcome.limitHitAt !== null) {
    t.local('systemd', {
      wait: Math.max(0, outcome.limitHitAt - t.now),
      status: 'error',
      title: same('Start request repeated too quickly'),
      detail: L(
        `Restart ${outcome.attempts.length + 1} would be start number ${config.burst + 1} inside one ${config.intervalSec} s window, so systemd refuses it, marks the unit failed with result 'start-limit-hit' and stops restarting. It stays down even after the database returns at ${DB_DOWN_MS / 1000} s, until someone runs systemctl reset-failed and starts it.`,
        `Lần restart thứ ${outcome.attempts.length + 1} sẽ là lần start thứ ${config.burst + 1} trong cùng một cửa sổ ${config.intervalSec} giây, nên systemd từ chối, đánh dấu unit failed với kết quả 'start-limit-hit' và ngừng restart. Nó nằm im kể cả khi database trở lại ở giây ${DB_DOWN_MS / 1000}, cho tới khi có người chạy systemctl reset-failed rồi start nó.`,
      ),
      state: [unitPanel(config, 'failed', outcome.attempts.length, String(config.burst)), journalPanel(lines)],
    });
  } else if (outcome.recoveredAt === null) {
    t.local('systemd', {
      wait: Math.max(0, DB_DOWN_MS - t.now),
      status: 'error',
      title: L('The database is back; orders is not', 'Database đã trở lại; orders thì chưa'),
      detail: L(
        `PostgreSQL accepts connections again at ${DB_DOWN_MS / 1000} s, but nothing starts orders.service. It stays in state failed until a human notices.`,
        `PostgreSQL nhận kết nối trở lại ở giây ${DB_DOWN_MS / 1000}, nhưng không có gì khởi động orders.service. Nó nằm ở trạng thái failed cho tới khi có người để ý.`,
      ),
      state: [unitPanel(config, 'failed', 0, '0'), journalPanel(lines)],
    });
  }

  const failed = outcome.attempts.filter((attempt) => !attempt.connected).length;
  const ok = outcome.recoveredAt !== null && outcome.recoveredAt - DB_DOWN_MS <= RECOVERY_BUDGET_MS && failed <= MAX_ATTEMPTS;
  const summary =
    outcome.recoveredAt !== null
      ? L(
          `Serving again at ${seconds(outcome.recoveredAt)} s, ${seconds(outcome.recoveredAt - DB_DOWN_MS)} s after the database returned, after ${failed} failed starts.`,
          `Phục vụ trở lại ở giây ${seconds(outcome.recoveredAt)}, ${seconds(outcome.recoveredAt - DB_DOWN_MS)} giây sau khi database trở lại, sau ${failed} lần start thất bại.`,
        )
      : outcome.result === 'start-limit-hit'
        ? L(`Gave up at ${seconds(outcome.limitHitAt ?? 0)} s with result 'start-limit-hit' after ${failed} failed starts.`, `Bỏ cuộc ở giây ${seconds(outcome.limitHitAt ?? 0)} với kết quả 'start-limit-hit' sau ${failed} lần start thất bại.`)
        : L(`Never restarted: Restart=${config.restart} does not restart an exit with status 1.`, `Không bao giờ được restart: Restart=${config.restart} không restart khi thoát với status 1.`);
  return t.build(
    { ok, code: outcome.result, summary },
    {
      result: outcome.result,
      failedStarts: failed,
      startLimitHit: outcome.limitHitAt !== null,
      recoveredMs: outcome.recoveredAt ?? -1,
      recoveryDelayMs: outcome.recoveredAt === null ? -1 : outcome.recoveredAt - DB_DOWN_MS,
    },
  );
}

function evaluateRestart(trace: Trace): LabCheckResult[] {
  const facts = trace.facts ?? {};
  const delay = Number(facts.recoveryDelayMs);
  const failed = Number(facts.failedStarts);
  return [
    { id: 'running', label: L('`orders.service` is `active (running)` again once the database is back', '`orders.service` trở lại `active (running)` khi database đã sẵn sàng'), passed: facts.result === 'running' },
    {
      id: 'fast',
      label: L(`It is serving within ${RECOVERY_BUDGET_MS / 1000} s of the database returning`, `Nó phục vụ lại trong vòng ${RECOVERY_BUDGET_MS / 1000} giây sau khi database trở lại`),
      passed: delay >= 0 && delay <= RECOVERY_BUDGET_MS,
      ...(delay >= 0 ? { detail: same(`+${seconds(delay)} s`) } : {}),
    },
    { id: 'no-start-limit', label: L("The unit never fails with `start-limit-hit`", "Unit không bao giờ thất bại với `start-limit-hit`"), passed: facts.startLimitHit === false },
    {
      id: 'gentle',
      label: L(`At most ${MAX_ATTEMPTS} failed starts during the outage, so the database is not hammered`, `Tối đa ${MAX_ATTEMPTS} lần start thất bại trong lúc gián đoạn, để database không bị dội liên tục`),
      passed: failed <= MAX_ATTEMPTS,
      detail: same(`${failed}`),
    },
  ];
}

const POLICIES: { value: RestartPolicy; label: LocalizedText }[] = [
  { value: 'no', label: L('no (the default)', 'no (mặc định)') },
  { value: 'on-success', label: same('on-success') },
  { value: 'on-failure', label: same('on-failure') },
  { value: 'on-abnormal', label: same('on-abnormal') },
  { value: 'always', label: same('always') },
];

export const restartLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L(
    'Make `orders.service` come back by itself after a 25 s database restart: running again within 10 s of the database returning, without hitting the start limit or hammering the database.',
    'Làm cho `orders.service` tự quay lại sau một lần database restart kéo dài 25 giây: chạy lại trong vòng 10 giây sau khi database trở lại, không chạm start limit và không dội database liên tục.',
  ),
  brief: L(
    `\`orders.service\` (Type=simple) exits with status 1 when it cannot reach PostgreSQL on db01, and every start that cannot connect gives up after ${FAIL_AFTER_MS} ms. Tonight at 03:00 the database restarts and refuses connections for **${DB_DOWN_MS / 1000} s**. Choose \`Restart=\`, \`RestartSec=\` and the start limit (\`StartLimitIntervalSec=\` and \`StartLimitBurst=\` in \`[Unit]\`). The defaults are the ones systemd uses when you leave a setting out: \`RestartSec=100ms\`, 5 starts per 10 s. Note that every automatic restart is a start, and every start counts.`,
    `\`orders.service\` (Type=simple) thoát với status 1 khi không kết nối được PostgreSQL trên db01, và mỗi lần start không kết nối được sẽ bỏ cuộc sau ${FAIL_AFTER_MS} ms. Đêm nay lúc 03:00 database khởi động lại và từ chối kết nối trong **${DB_DOWN_MS / 1000} giây**. Hãy chọn \`Restart=\`, \`RestartSec=\` và start limit (\`StartLimitIntervalSec=\` và \`StartLimitBurst=\` trong \`[Unit]\`). Giá trị mặc định là những gì systemd dùng khi bạn bỏ trống: \`RestartSec=100ms\`, 5 lần start mỗi 10 giây. Lưu ý rằng mỗi lần restart tự động là một lần start, và lần start nào cũng bị đếm.`,
  ),
  params: [
    { id: 'restart', kind: 'select', label: same('Restart='), options: POLICIES, default: 'on-failure' },
    {
      id: 'restartSec',
      kind: 'number',
      label: same('RestartSec='),
      help: L('How long systemd waits after the process exits before it starts it again.', 'systemd chờ bao lâu sau khi tiến trình thoát rồi mới khởi động lại nó.'),
      min: 0,
      max: 60,
      step: 0.1,
      unit: 's',
      default: 0.1,
    },
    {
      id: 'startLimitIntervalSec',
      kind: 'number',
      label: same('StartLimitIntervalSec='),
      help: L('The window of the start rate limit. 0 disables the limit.', 'Độ dài cửa sổ của giới hạn tần suất start. 0 là tắt giới hạn.'),
      min: 0,
      max: 300,
      unit: 's',
      default: 10,
    },
    {
      id: 'startLimitBurst',
      kind: 'number',
      label: same('StartLimitBurst='),
      help: L('How many starts are allowed inside one window.', 'Số lần start được phép trong một cửa sổ.'),
      min: 1,
      max: 100,
      default: 5,
    },
  ],
  simulate: simulateRestart,
  evaluate: evaluateRestart,
};

/** Exposed for the test. */
export function outcomeFor(raw: LabConfig): RestartOutcome {
  return restartOutcome(readConfig(raw));
}

/** Exposed for the test: the lines the trace's journal panels are cut from. */
export const journalFor = (raw: LabConfig): string[] => journalLines(outcomeFor(raw));
