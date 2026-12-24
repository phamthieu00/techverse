import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type LabConfig, type LabDefinition, type StatePanel, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { join, say } from '../../text';
import { cliInline, type Reply } from './redis';

/**
 * A login endpoint allows 5 attempts per username in any 60 seconds. Three API
 * instances share one Redis. The learner picks the counting algorithm and how
 * the commands reach Redis; the model replays a credential-stuffing run
 * against `alice` and a deploy that kills an instance in the middle of one of
 * `bob`'s requests.
 *
 * Simplifications: every command takes 1 ms to reach Redis and 1 ms for the
 * reply to come back, and runs instantly; commands that arrive in the same
 * millisecond run in request order. Expiry is checked when a key is touched,
 * which is what a client observes (Redis also expires keys in the background).
 */

export type Algorithm = 'fixed' | 'sliding';
export type Execution = 'round-trips' | 'multi' | 'lua';

export const LIMIT = 5;
export const WINDOW_MS = 60_000;
const ONE_WAY_MS = 1;
/** A key may lack a TTL for a moment between two commands; longer than this is a leak. */
export const NO_TTL_TOLERANCE_MS = 1_000;
const SCRIPT_SHA = 'e0e1f9fabfc9d4800c877a703b823ac0578ff831';

type User = 'alice' | 'bob';

interface Attempt {
  index: number;
  user: User;
  instance: 1 | 2 | 3;
  at: number;
  /** The instance is SIGKILLed right after this request's counter write is acknowledged. */
  crash?: boolean;
}

const burst = (at: number): Omit<Attempt, 'index'>[] =>
  ([1, 2, 3, 1, 2, 3] as const).map((instance, i) => ({ user: 'alice', instance, at: at + (i < 3 ? 0 : 1) }));

export const ATTEMPTS: Attempt[] = [
  { user: 'alice' as const, instance: 1 as const, at: 0 },
  ...burst(55_000),
  ...burst(61_000),
  { user: 'bob' as const, instance: 2 as const, at: 30_000, crash: true },
  ...[1_200_000, 2_400_000, 3_600_000, 4_800_000, 6_000_000, 7_200_000].map((at) => ({ user: 'bob' as const, instance: 1 as const, at })),
]
  .sort((a, b) => a.at - b.at)
  .map((attempt, index) => ({ ...attempt, index }));

// --- A tiny Redis keyspace -----------------------------------------------------------------

type Value = { kind: 'int'; n: number } | { kind: 'zset'; members: Map<string, number> };
interface Entry {
  value: Value;
  expireAt?: number;
}

const NO_KEY = L('(no key) · TTL -2', '(không có key) · TTL -2');

class Keyspace {
  readonly entries = new Map<string, Entry>();

  get(key: string, now: number): Entry | undefined {
    const entry = this.entries.get(key);
    if (entry?.expireAt !== undefined && entry.expireAt <= now) {
      this.entries.delete(key);
      return undefined;
    }
    return entry;
  }

  ttl(key: string, now: number): number {
    const entry = this.get(key, now);
    if (!entry) return -2;
    if (entry.expireAt === undefined) return -1;
    return Math.ceil((entry.expireAt - now) / 1000);
  }

  incr(key: string, now: number): number {
    const entry = this.get(key, now);
    if (entry?.value.kind === 'int') {
      entry.value.n += 1;
      return entry.value.n;
    }
    this.entries.set(key, { value: { kind: 'int', n: 1 } });
    return 1;
  }

  expire(key: string, now: number, ms: number, nx = false): number {
    const entry = this.get(key, now);
    if (!entry) return 0;
    if (nx && entry.expireAt !== undefined) return 0;
    entry.expireAt = now + ms;
    return 1;
  }

  zset(key: string, now: number): Map<string, number> | undefined {
    const entry = this.get(key, now);
    return entry?.value.kind === 'zset' ? entry.value.members : undefined;
  }

  zremBelow(key: string, now: number, max: number): number {
    const members = this.zset(key, now);
    if (!members) return 0;
    let removed = 0;
    for (const [member, score] of [...members]) {
      if (score <= max) {
        members.delete(member);
        removed += 1;
      }
    }
    // Redis deletes a sorted set when its last member goes.
    if (members.size === 0) this.entries.delete(key);
    return removed;
  }

  zadd(key: string, now: number, score: number, member: string): number {
    const members = this.zset(key, now);
    if (members) {
      const added = members.has(member) ? 0 : 1;
      members.set(member, score);
      return added;
    }
    this.entries.set(key, { value: { kind: 'zset', members: new Map([[member, score]]) } });
    return 1;
  }

  describe(key: string, now: number): LocalizedText {
    const entry = this.get(key, now);
    if (!entry) return NO_KEY;
    const ttl = this.ttl(key, now);
    const value = entry.value.kind === 'int' ? String(entry.value.n) : say('zset, {n} members', 'zset, {n} member', { n: entry.value.members.size });
    return say('{value} · TTL {ttl}', '{value} · TTL {ttl}', { value, ttl: ttl === -1 ? L('-1 (none)', '-1 (không có hạn)') : `${ttl} s` });
  }
}

// --- What each handler sends ---------------------------------------------------------------

interface Command {
  text: string;
  /** The write that records the attempt. A crash right after it is the worst moment. */
  counter?: boolean;
  run(keys: Keyspace, now: number): Reply;
}

type Outcome = 'allowed' | 'rejected' | 'crashed';
type Program = Generator<Command, Outcome, Reply>;

const keyOf = (user: User) => `rl:login:${user}`;
const num = (reply: Reply) => (typeof reply === 'number' ? reply : typeof reply === 'string' ? Number(reply) : 0);

function* fixedRoundTrips(key: string): Program {
  const count = yield { text: `GET ${key}`, run: (keys, now) => { const entry = keys.get(key, now); return entry?.value.kind === 'int' ? String(entry.value.n) : null; } };
  if (num(count) >= LIMIT) return 'rejected';
  const n = yield { text: `INCR ${key}`, counter: true, run: (keys, now) => keys.incr(key, now) };
  if (n === 1) yield { text: `EXPIRE ${key} 60`, run: (keys, now) => keys.expire(key, now, WINDOW_MS) };
  return 'allowed';
}

function* fixedMulti(key: string): Program {
  const reply = yield {
    text: `MULTI · INCR ${key} · EXPIRE ${key} 60 NX · EXEC`,
    counter: true,
    run: (keys, now) => [keys.incr(key, now), keys.expire(key, now, WINDOW_MS, true)],
  };
  return Array.isArray(reply) && num(reply[0] ?? 0) <= LIMIT ? 'allowed' : 'rejected';
}

function* fixedLua(key: string): Program {
  const reply = yield {
    text: `EVALSHA ${SCRIPT_SHA.slice(0, 8)}… 1 ${key} ${LIMIT} 60`,
    counter: true,
    run: (keys, now) => {
      const n = keys.incr(key, now);
      if (n === 1) keys.expire(key, now, WINDOW_MS);
      return n <= LIMIT ? 1 : 0;
    },
  };
  return reply === 1 ? 'allowed' : 'rejected';
}

function* slidingRoundTrips(key: string, attempt: Attempt): Program {
  const floor = attempt.at - WINDOW_MS;
  yield { text: `ZREMRANGEBYSCORE ${key} -inf ${floor}`, run: (keys, now) => keys.zremBelow(key, now, floor) };
  const count = yield { text: `ZCARD ${key}`, run: (keys, now) => keys.zset(key, now)?.size ?? 0 };
  if (num(count) >= LIMIT) return 'rejected';
  yield { text: `ZADD ${key} ${attempt.at} req:${attempt.index}`, counter: true, run: (keys, now) => keys.zadd(key, now, attempt.at, `req:${attempt.index}`) };
  yield { text: `PEXPIRE ${key} ${WINDOW_MS}`, run: (keys, now) => keys.expire(key, now, WINDOW_MS) };
  return 'allowed';
}

function* slidingMulti(key: string, attempt: Attempt): Program {
  const floor = attempt.at - WINDOW_MS;
  const reply = yield {
    text: `MULTI · ZREMRANGEBYSCORE ${key} -inf ${floor} · ZADD ${key} ${attempt.at} req:${attempt.index} · ZCARD ${key} · PEXPIRE ${key} ${WINDOW_MS} · EXEC`,
    counter: true,
    run: (keys, now) => {
      const removed = keys.zremBelow(key, now, floor);
      const added = keys.zadd(key, now, attempt.at, `req:${attempt.index}`);
      const card = keys.zset(key, now)?.size ?? 0;
      return [removed, added, card, keys.expire(key, now, WINDOW_MS)];
    },
  };
  return Array.isArray(reply) && num(reply[2] ?? 0) <= LIMIT ? 'allowed' : 'rejected';
}

function* slidingLua(key: string, attempt: Attempt): Program {
  const reply = yield {
    text: `EVALSHA ${SCRIPT_SHA.slice(8, 16)}… 1 ${key} ${attempt.at} ${WINDOW_MS} ${LIMIT} req:${attempt.index}`,
    counter: true,
    run: (keys, now) => {
      keys.zremBelow(key, now, attempt.at - WINDOW_MS);
      if ((keys.zset(key, now)?.size ?? 0) >= LIMIT) return 0;
      keys.zadd(key, now, attempt.at, `req:${attempt.index}`);
      keys.expire(key, now, WINDOW_MS);
      return 1;
    },
  };
  return reply === 1 ? 'allowed' : 'rejected';
}

function program(algorithm: Algorithm, execution: Execution, attempt: Attempt): Program {
  const key = keyOf(attempt.user);
  if (algorithm === 'fixed') return execution === 'round-trips' ? fixedRoundTrips(key) : execution === 'multi' ? fixedMulti(key) : fixedLua(key);
  return execution === 'round-trips' ? slidingRoundTrips(key, attempt) : execution === 'multi' ? slidingMulti(key, attempt) : slidingLua(key, attempt);
}

// --- Simulation ----------------------------------------------------------------------------

type LimiterEvent =
  | { kind: 'request'; at: number; attempt: Attempt }
  | { kind: 'command'; at: number; attempt: Attempt; text: string; reply: Reply; keys: Record<User, LocalizedText> }
  | { kind: 'crash'; at: number; attempt: Attempt }
  | { kind: 'response'; at: number; attempt: Attempt; outcome: Outcome };

export interface LimiterRun {
  algorithm: Algorithm;
  execution: Execution;
  events: LimiterEvent[];
  outcomes: Outcome[];
  aliceAllowed: number;
  aliceMaxPerWindow: number;
  bobRejected: number;
  maxNoTtlMs: number;
  commands: number;
  finalKeys: Record<User, LocalizedText>;
}

const memo = new Map<string, LimiterRun>();

export function runLimiter(algorithm: Algorithm, execution: Execution): LimiterRun {
  const memoKey = `${algorithm}/${execution}`;
  const cached = memo.get(memoKey);
  if (cached) return cached;

  const keys = new Keyspace();
  const events: LimiterEvent[] = [];
  const outcomes: Outcome[] = ATTEMPTS.map(() => 'rejected');
  const noTtlSince = new Map<string, number>();
  let maxNoTtlMs = 0;
  let commands = 0;
  const snapshot = (now: number): Record<User, LocalizedText> => ({ alice: keys.describe(keyOf('alice'), now), bob: keys.describe(keyOf('bob'), now) });
  const watchTtl = (now: number) => {
    for (const user of ['alice', 'bob'] as const) {
      const key = keyOf(user);
      const leaking = keys.ttl(key, now) === -1;
      const since = noTtlSince.get(key);
      if (leaking && since === undefined) noTtlSince.set(key, now);
      if (!leaking && since !== undefined) {
        maxNoTtlMs = Math.max(maxNoTtlMs, now - since);
        noTtlSince.delete(key);
      }
    }
  };

  interface Pending {
    attempt: Attempt;
    program: Program;
    command: Command;
    arriveAt: number;
  }
  const pending: Pending[] = [];
  for (const attempt of ATTEMPTS) {
    events.push({ kind: 'request', at: attempt.at, attempt });
    const prog = program(algorithm, execution, attempt);
    const first = prog.next(null);
    if (first.done) continue;
    pending.push({ attempt, program: prog, command: first.value, arriveAt: attempt.at + ONE_WAY_MS });
  }

  let end = 0;
  while (pending.length > 0) {
    pending.sort((a, b) => a.arriveAt - b.arriveAt || a.attempt.index - b.attempt.index);
    const job = pending.shift();
    if (!job) break;
    const now = job.arriveAt;
    const reply = job.command.run(keys, now);
    commands += 1;
    watchTtl(now);
    events.push({ kind: 'command', at: now, attempt: job.attempt, text: job.command.text, reply, keys: snapshot(now) });
    const replyAt = now + ONE_WAY_MS;
    end = Math.max(end, replyAt);
    if (job.attempt.crash && job.command.counter) {
      outcomes[job.attempt.index] = 'crashed';
      events.push({ kind: 'crash', at: replyAt, attempt: job.attempt });
      continue;
    }
    const step = job.program.next(reply);
    if (step.done) {
      outcomes[job.attempt.index] = step.value;
      events.push({ kind: 'response', at: replyAt, attempt: job.attempt, outcome: step.value });
    } else {
      pending.push({ ...job, command: step.value, arriveAt: replyAt + ONE_WAY_MS });
    }
  }
  for (const since of noTtlSince.values()) maxNoTtlMs = Math.max(maxNoTtlMs, end - since);

  const aliceTimes = ATTEMPTS.filter((attempt) => attempt.user === 'alice' && outcomes[attempt.index] === 'allowed').map((attempt) => attempt.at);
  const aliceMaxPerWindow = Math.max(0, ...aliceTimes.map((start) => aliceTimes.filter((at) => at >= start && at < start + WINDOW_MS).length));
  const run: LimiterRun = {
    algorithm,
    execution,
    events: events.sort((a, b) => a.at - b.at || order(a) - order(b)),
    outcomes,
    aliceAllowed: aliceTimes.length,
    aliceMaxPerWindow,
    bobRejected: ATTEMPTS.filter((attempt) => attempt.user === 'bob' && outcomes[attempt.index] === 'rejected').length,
    maxNoTtlMs,
    commands,
    finalKeys: snapshot(end),
  };
  memo.set(memoKey, run);
  return run;
}

function order(event: LimiterEvent): number {
  return { request: 0, command: 1, crash: 2, response: 3 }[event.kind];
}

// --- Trace ---------------------------------------------------------------------------------

const INSTANCES = [1, 2, 3] as const;
const NODES: TraceNode[] = [
  { id: 'alice', kind: 'user', label: L('Attacker as “alice”', 'Kẻ tấn công dưới tên “alice”'), caption: '203.0.113.50 · credential stuffing', position: { x: 0, y: 40 } },
  { id: 'bob', kind: 'user', label: same('bob'), caption: L('real user', 'người dùng thật'), position: { x: 0, y: 280 } },
  ...INSTANCES.map((n): TraceNode => ({ id: `api-${n}`, kind: 'service', label: same(`api-${n}`), caption: 'POST /login', position: { x: 260, y: (n - 1) * 120 + 40 } })),
  { id: 'redis', kind: 'cache', label: same('Redis'), caption: '10.0.2.5:6379', position: { x: 520, y: 160 } },
];
const LINKS: TraceLink[] = [
  ...INSTANCES.flatMap((n): TraceLink[] => [
    { id: `alice-api-${n}`, a: 'alice', b: `api-${n}`, label: 'HTTPS', logical: true },
    { id: `bob-api-${n}`, a: 'bob', b: `api-${n}`, label: 'HTTPS', logical: true },
    { id: `api-${n}-redis`, a: `api-${n}`, b: 'redis', label: 'RESP', logical: true },
  ]),
];

const ALGORITHM_TEXT: Record<Algorithm, LocalizedText> = {
  fixed: L('Fixed window: one counter per user that starts at the first attempt and expires 60 s later.', 'Cửa sổ cố định: mỗi người dùng một counter, bắt đầu từ lần thử đầu tiên và hết hạn sau 60 giây.'),
  sliding: L('Sliding log: a sorted set per user holding the timestamp of every counted attempt in the last 60 s.', 'Nhật ký trượt: mỗi người dùng một sorted set chứa thời điểm của mọi lần thử được tính trong 60 giây gần nhất.'),
};
const EXECUTION_TEXT: Record<Execution, LocalizedText> = {
  'round-trips': L('Each command is a separate round trip; the handler decides between them.', 'Mỗi lệnh là một lượt khứ hồi riêng; handler ra quyết định giữa các lượt đó.'),
  multi: L('The commands are pipelined in one MULTI … EXEC block; the handler decides from the replies.', 'Các lệnh được pipeline trong một khối MULTI … EXEC; handler ra quyết định dựa trên các phản hồi.'),
  lua: L('One EVALSHA call runs a Lua script that checks and records the attempt inside Redis.', 'Một lệnh EVALSHA chạy script Lua kiểm tra và ghi nhận lần thử ngay bên trong Redis.'),
};

function clock(ms: number): string {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${h > 0 ? `${h}:` : ''}${two(m)}:${two(s % 60)}.${String(ms % 1000).padStart(3, '0')}`;
}

function keysPanel(keys: Record<User, LocalizedText>): StatePanel {
  return {
    id: 'rl-keys',
    nodeId: 'redis',
    title: L('Rate-limit keys', 'Các key giới hạn tần suất'),
    rows: (['alice', 'bob'] as const).map((user) => ({ label: keyOf(user), value: keys[user], changed: keys[user].en.includes('TTL -1') })),
  };
}

const HTTP: Record<Outcome, (user: User) => LocalizedText> = {
  allowed: (user) => (user === 'alice' ? L('401 Unauthorized (wrong password)', '401 Unauthorized (sai mật khẩu)') : same('200 OK')),
  rejected: () => same('429 Too Many Requests'),
  crashed: () => same('502 Bad Gateway'),
};

export function limiterVerdict(run: LimiterRun) {
  const window = run.aliceMaxPerWindow <= LIMIT;
  const bob = run.bobRejected === 0;
  const ttl = run.maxNoTtlMs <= NO_TTL_TOLERANCE_MS;
  const ok = window && bob && ttl;
  return { ok, code: !window ? 'over-limit' : !bob ? 'locked-out' : !ttl ? 'ttl-leak' : 'correct' };
}

export function limiterTrace(run: LimiterRun, id: string): Trace {
  const t = traceBuilder({ id, title: L('Five attempts per minute', 'Năm lần thử mỗi phút'), nodes: NODES, links: LINKS, lanes: ['alice', 'bob', 'api-1', 'api-2', 'api-3', 'redis'] });
  const wait = (at: number) => Math.max(0, at - t.now);
  const api = (attempt: Attempt) => `api-${attempt.instance}`;

  t.phase(L('Setup', 'Thiết lập'));
  t.local('redis', {
    title: L('The limiter', 'Bộ giới hạn'),
    detail: join(
      say('Allow {limit} login attempts per username in any 60 s. Three API instances share this Redis.', 'Cho phép {limit} lần đăng nhập cho mỗi username trong 60 giây bất kỳ. Ba instance API dùng chung Redis này.', { limit: LIMIT }),
      ALGORITHM_TEXT[run.algorithm],
      EXECUTION_TEXT[run.execution],
    ),
    state: [keysPanel({ alice: NO_KEY, bob: NO_KEY })],
  });

  let last = -Infinity;
  for (const event of run.events) {
    if (event.at - last > 5_000) t.phase(say('At {clock}', 'Lúc {clock}', { clock: clock(event.at) }));
    last = event.at;
    const { attempt } = event;
    switch (event.kind) {
      case 'request':
        t.hop(attempt.user, api(attempt), {
          wait: wait(event.at),
          duration: 1,
          title: same(`POST /login {"user":"${attempt.user}"}`),
          detail: say('Attempt #{n} for {user} at {clock} reaches {api}.', 'Lần thử #{n} cho {user} lúc {clock} tới {api}.', { n: attempt.index + 1, user: attempt.user, clock: clock(event.at), api: api(attempt) }),
        });
        break;
      case 'command':
        t.hop(api(attempt), 'redis', {
          wait: wait(event.at),
          duration: 1,
          title: same(`${event.text} → ${cliInline(event.reply)}`),
          detail: say('Redis runs the command for attempt #{n} the moment it arrives and replies {reply}. Commands from other instances can run between this one and the next.', 'Redis chạy lệnh của lần thử #{n} ngay khi nó tới và trả về {reply}. Lệnh từ các instance khác có thể chạy xen giữa lệnh này và lệnh kế tiếp.', { n: attempt.index + 1, reply: cliInline(event.reply) }),
          state: [keysPanel(event.keys)],
        });
        break;
      case 'crash':
        t.local(api(attempt), {
          wait: wait(event.at),
          status: 'error',
          title: L('SIGKILL: the deploy replaces this instance', 'SIGKILL: đợt deploy thay thế instance này'),
          detail: say('{api} is killed right after Redis acknowledged the write for attempt #{n}. Whatever the handler had not sent yet is never sent.', '{api} bị kill ngay sau khi Redis xác nhận lượt ghi cho lần thử #{n}. Những gì handler chưa kịp gửi sẽ không bao giờ được gửi.', { api: api(attempt), n: attempt.index + 1 }),
        });
        t.hop(api(attempt), attempt.user, { duration: 1, status: 'error', title: HTTP.crashed(attempt.user), detail: L('The load balancer loses the upstream connection.', 'Load balancer mất kết nối tới upstream.') });
        break;
      case 'response':
        t.hop(api(attempt), attempt.user, {
          wait: wait(event.at),
          duration: 1,
          status: event.outcome === 'rejected' ? 'error' : 'success',
          title: HTTP[event.outcome](attempt.user),
          detail:
            event.outcome === 'rejected'
              ? say('The limiter refuses attempt #{n}: the password is not even checked.', 'Bộ giới hạn từ chối lần thử #{n}: mật khẩu thậm chí không được kiểm tra.', { n: attempt.index + 1 })
              : say('The limiter lets attempt #{n} through to the password check.', 'Bộ giới hạn cho lần thử #{n} đi tiếp tới bước kiểm tra mật khẩu.', { n: attempt.index + 1 }),
        });
        break;
    }
  }

  const verdict = limiterVerdict(run);
  const summary = say(
    'alice got {allowed} attempts through, at most {max} in one 60 s period (limit {limit}). bob was refused {bob} times. The longest a key went without a TTL: {ttl}. {commands} Redis commands in all.',
    'alice lọt được {allowed} lần thử, nhiều nhất {max} lần trong một khoảng 60 giây (giới hạn {limit}). bob bị từ chối {bob} lần. Lâu nhất một key không có TTL: {ttl}. Tổng cộng {commands} lệnh Redis.',
    {
      allowed: run.aliceAllowed,
      max: run.aliceMaxPerWindow,
      limit: LIMIT,
      bob: run.bobRejected,
      ttl: run.maxNoTtlMs <= NO_TTL_TOLERANCE_MS ? say('{ms} ms', '{ms} ms', { ms: run.maxNoTtlMs }) : say('{s} s', '{s} giây', { s: Math.round(run.maxNoTtlMs / 1000) }),
      commands: run.commands,
    },
  );
  t.phase(L('Result', 'Kết quả'));
  t.local('redis', {
    wait: 1,
    status: verdict.ok ? 'success' : 'error',
    title: L('After the last attempt', 'Sau lần thử cuối cùng'),
    detail: summary,
    state: [
      keysPanel(run.finalKeys),
      {
        id: 'responses',
        title: L('Responses', 'Các phản hồi'),
        columns: ['#', L('at', 'lúc'), L('user', 'người dùng'), L('via', 'qua'), L('response', 'phản hồi')],
        rows: ATTEMPTS.map((attempt) => [String(attempt.index + 1), clock(attempt.at), attempt.user, `api-${attempt.instance}`, HTTP[run.outcomes[attempt.index] ?? 'rejected'](attempt.user)]),
      },
    ],
  });
  return t.build(
    { ok: verdict.ok, code: verdict.code, summary },
    { aliceAllowed: run.aliceAllowed, aliceMaxPerWindow: run.aliceMaxPerWindow, bobRejected: run.bobRejected, maxNoTtlMs: run.maxNoTtlMs, commands: run.commands },
  );
}

// --- Lab -----------------------------------------------------------------------------------

const ALGORITHMS: Algorithm[] = ['fixed', 'sliding'];
const EXECUTIONS: Execution[] = ['round-trips', 'multi', 'lua'];

function readConfig(config: LabConfig) {
  return {
    algorithm: ALGORITHMS.find((value) => value === config.algorithm) ?? 'fixed',
    execution: EXECUTIONS.find((value) => value === config.execution) ?? 'round-trips',
  };
}

export const loginLimiterLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L(
    'Never let more than 5 attempts for one username through in any 60 seconds, never lock out a user who stays under the limit, and never leave a rate-limit key without a TTL.',
    'Không bao giờ để quá 5 lần thử cho một username lọt qua trong 60 giây bất kỳ, không bao giờ khoá nhầm người dùng vẫn ở dưới giới hạn, và không bao giờ để một key giới hạn tần suất thiếu TTL.',
  ),
  brief: L(
    '`POST /login` must allow at most 5 attempts per username in any 60 seconds. Three API instances share one Redis. The replay: an attacker tries `alice` once at 00:00, then sends bursts of six attempts at 00:55 and 01:01, spread over all three instances. At 00:30 a deploy SIGKILLs `api-2` at the worst moment, right after Redis acknowledged the write for one of `bob`’s attempts; `bob` then logs in normally every 20 minutes. Choose how attempts are counted and how the commands reach Redis.',
    '`POST /login` chỉ được cho tối đa 5 lần thử mỗi username trong 60 giây bất kỳ. Ba instance API dùng chung một Redis. Kịch bản phát lại: kẻ tấn công thử `alice` một lần lúc 00:00, rồi gửi từng loạt sáu lần thử lúc 00:55 và 01:01, rải đều trên cả ba instance. Lúc 00:30 một đợt deploy SIGKILL `api-2` vào đúng thời điểm tệ nhất, ngay sau khi Redis xác nhận lượt ghi cho một lần thử của `bob`; sau đó `bob` đăng nhập bình thường cứ 20 phút một lần. Hãy chọn cách đếm lần thử và cách các lệnh đi tới Redis.',
  ),
  params: [
    {
      id: 'algorithm',
      kind: 'select',
      label: L('Counting algorithm', 'Thuật toán đếm'),
      options: [
        { value: 'fixed', label: L('Fixed window: `INCR` a counter, expire it after 60 s', 'Cửa sổ cố định: `INCR` một counter, cho hết hạn sau 60 giây') },
        { value: 'sliding', label: L('Sliding log: one sorted-set member per attempt, scored by time', 'Nhật ký trượt: mỗi lần thử một member trong sorted set, score là thời điểm') },
      ],
      default: 'fixed',
    },
    {
      id: 'execution',
      kind: 'select',
      label: L('How the commands are sent', 'Cách gửi các lệnh'),
      options: [
        { value: 'round-trips', label: L('Separate commands: read, decide in code, write, set the TTL', 'Các lệnh rời: đọc, quyết định trong code, ghi, đặt TTL') },
        { value: 'multi', label: L('One `MULTI … EXEC` transaction, decide from its replies', 'Một transaction `MULTI … EXEC`, quyết định dựa trên các phản hồi') },
        { value: 'lua', label: L('One Lua script with `EVALSHA`: check and record inside Redis', 'Một script Lua qua `EVALSHA`: kiểm tra và ghi nhận ngay trong Redis') },
      ],
      default: 'round-trips',
    },
  ],
  simulate(config) {
    const { algorithm, execution } = readConfig(config);
    return limiterTrace(runLimiter(algorithm, execution), 'backend-login-limiter');
  },
  evaluate(trace) {
    const facts = trace.facts ?? {};
    const max = Number(facts.aliceMaxPerWindow ?? 0);
    const bob = Number(facts.bobRejected ?? 0);
    const noTtl = Number(facts.maxNoTtlMs ?? 0);
    return [
      { id: 'limit-holds', label: L('At most 5 attempts for `alice` in any 60 s period', 'Tối đa 5 lần thử cho `alice` trong mọi khoảng 60 giây'), passed: max <= LIMIT, detail: say('max {n} in 60 s', 'tối đa {n} trong 60 giây', { n: max }) },
      { id: 'bob-not-locked', label: L('`bob`, one login every 20 minutes, never gets a 429', '`bob`, mỗi 20 phút đăng nhập một lần, không bao giờ nhận 429'), passed: bob === 0, detail: say('{n} × 429', '{n} × 429', { n: bob }) },
      { id: 'always-ttl', label: L('No `rl:login:*` key exists without a TTL for more than a second', 'Không key `rl:login:*` nào tồn tại mà thiếu TTL quá một giây'), passed: noTtl <= NO_TTL_TOLERANCE_MS, detail: say('longest without TTL: {ms} ms', 'lâu nhất không có TTL: {ms} ms', { ms: noTtl }) },
    ];
  },
};
