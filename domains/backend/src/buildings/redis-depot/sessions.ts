import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type StatePanel, type StatePanelRow, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { decimal, digits, join, say } from '../../text';
import { cli, hexId, seeded } from './redis';

/**
 * One Redis 7.2 instance (8 GB VM, `maxmemory 2gb`, `allkeys-lru`) holds both
 * the rendered-page cache and the login sessions. During the summer sale the
 * page renderer writes 1,500 fragments per second. The model works in steady
 * state: with exact LRU, everything touched within the last `h` seconds stays
 * in memory and everything older is evicted, where `h` is the horizon at which
 * the recently touched bytes add up to `maxmemory`.
 *
 * Simplifications, stated in the lesson too: Redis approximates LRU by
 * sampling `maxmemory-samples` (5) keys per eviction, so the real cut-off is
 * blurred rather than sharp; page fragments are treated as touched only when
 * written; each user returns at a fixed interval.
 */

export type SessionFix = 'volatile-lru' | 'noeviction' | 'more-memory' | 'appendonly' | 'split';

const MiB = 1024 * 1024;
const GiB = 1024 * MiB;
export const USERS = 60_000;
const SESSION_BYTES = 1_536;
const SESSION_TTL_S = 1_800;
const PAGE_WRITES_PER_S = 1_000;
const PAGE_BYTES = 8_192;
const PAGE_TTL_S = 600;
/** Feature flags, rate-limit counters, client buffers and the replication backlog. */
const OTHER_BYTES = 40 * MiB;
const OTHER_KEYS = 9_800;
const OTHER_EXPIRES_PER_MIN = 380;
const LOGINS_PER_HOUR = 2_400;
/** The sale has been running for three hours when the learner looks. */
const MINUTES_INTO_SALE = 180;

type Policy = 'allkeys-lru' | 'volatile-lru' | 'noeviction';

interface Instance {
  maxmemory: number;
  policy: Policy;
  aof: boolean;
}

interface Variant {
  /** The instance holding page fragments. */
  cache: Instance;
  /** Where sessions live; `undefined` means the same instance as the cache. */
  sessions?: Instance;
}

const BASE: Instance = { maxmemory: 2 * GiB, policy: 'allkeys-lru', aof: false };

function variantFor(fix?: string): Variant {
  switch (fix) {
    case 'volatile-lru':
      return { cache: { ...BASE, policy: 'volatile-lru' } };
    case 'noeviction':
      return { cache: { ...BASE, policy: 'noeviction' } };
    case 'more-memory':
      return { cache: { ...BASE, maxmemory: 4 * GiB } };
    case 'appendonly':
      return { cache: { ...BASE, aof: true } };
    case 'split':
      return { cache: BASE, sessions: { maxmemory: 1 * GiB, policy: 'noeviction', aof: true } };
    default:
      return { cache: BASE };
  }
}

/** How long each user waits between two requests, in seconds. Deterministic. */
export const GAPS: number[] = (() => {
  const random = seeded(2026);
  return Array.from({ length: USERS }, () => {
    const bucket = random();
    const r = random();
    if (bucket < 0.55) return 5 + r * 55;
    if (bucket < 0.85) return 60 + r * 180;
    return 240 + r * 1260;
  });
})();

const ALL_SESSION_BYTES = USERS * SESSION_BYTES;
const pageRate = PAGE_WRITES_PER_S * PAGE_BYTES;

function sessionsWithin(h: number): number {
  let total = 0;
  for (const gap of GAPS) total += Math.min(1, h / gap);
  return total;
}

export interface SessionRun {
  variant: Variant;
  /** LRU horizon in seconds; Infinity when nothing is evicted. */
  horizon: number;
  usedBytes: number;
  pageKeys: number;
  sessionKeys: number;
  sessionBytes: number;
  evictedPerMin: number;
  expiredPerMin: number;
  affectedUsers: number;
  unexpectedLogoutsPerHour: number;
  failedPageWritesPct: number;
  failedLoginsPerHour: number;
  avgTtlMs: number;
  /** The users who lost a session, longest gap last. */
  affected: number[];
}

const memo = new Map<string, SessionRun>();

export function runSessions(fix?: string): SessionRun {
  const key = fix ?? '';
  const cached = memo.get(key);
  if (cached) return cached;
  const run = simulate(variantFor(fix));
  memo.set(key, run);
  return run;
}

function simulate(variant: Variant): SessionRun {
  const shared = variant.sessions === undefined;
  const { cache } = variant;
  const sessionsOnCache = shared ? 1 : 0;
  const demand = OTHER_BYTES + pageRate * PAGE_TTL_S + sessionsOnCache * ALL_SESSION_BYTES;

  let horizon = Infinity;
  let failedPageWritesPct = 0;
  let failedLoginsPerHour = 0;
  if (demand > cache.maxmemory && cache.policy !== 'noeviction') {
    // Both evicting policies see the same candidates: page fragments and sessions all carry a TTL.
    let lo = 0;
    let hi = SESSION_TTL_S;
    for (let i = 0; i < 60; i += 1) {
      const mid = (lo + hi) / 2;
      const bytes = OTHER_BYTES + pageRate * Math.min(mid, PAGE_TTL_S) + sessionsOnCache * SESSION_BYTES * sessionsWithin(mid);
      if (bytes > cache.maxmemory) hi = mid;
      else lo = mid;
    }
    horizon = lo;
  }
  if (demand > cache.maxmemory && cache.policy === 'noeviction') {
    // Memory is only freed by expiry, so writes succeed at the rate keys expire.
    const room = cache.maxmemory - OTHER_BYTES - sessionsOnCache * ALL_SESSION_BYTES;
    const ok = Math.max(0, room / (PAGE_BYTES * PAGE_TTL_S));
    const failing = 1 - Math.min(1, ok / PAGE_WRITES_PER_S);
    failedPageWritesPct = Math.round(failing * 1000) / 10;
    if (shared) failedLoginsPerHour = Math.round(LOGINS_PER_HOUR * failing);
  }

  const sessionHorizon = shared ? horizon : Infinity;
  const affected = GAPS.filter((gap) => gap > sessionHorizon).sort((a, b) => a - b);
  const unexpected = affected.reduce((sum, gap) => sum + 3600 / gap, 0);
  const pageWindow = Math.min(horizon, PAGE_TTL_S) * (1 - failedPageWritesPct / 100);
  const pageKeys = Math.round(PAGE_WRITES_PER_S * pageWindow);
  const sessionKeys = Math.round(Number.isFinite(sessionHorizon) ? sessionsWithin(sessionHorizon) : USERS);
  const sessionBytes = sessionKeys * SESSION_BYTES;
  const evictedPerMin = Math.round((horizon < PAGE_TTL_S ? PAGE_WRITES_PER_S * 60 : 0) + (shared ? affected.reduce((sum, gap) => sum + 60 / gap, 0) : 0));
  const expiredPerMin = Math.round((horizon >= PAGE_TTL_S ? PAGE_WRITES_PER_S * 60 * (1 - failedPageWritesPct / 100) : 0) + OTHER_EXPIRES_PER_MIN);
  const usedBytes = Math.min(cache.maxmemory, OTHER_BYTES + PAGE_BYTES * pageKeys + sessionsOnCache * sessionBytes);
  // Remaining TTL: page fragments are on average half-way through their window, sessions were touched half a gap ago.
  const pageAge = Math.min(horizon, PAGE_TTL_S) / 2;
  let sessionTtlSum = 0;
  for (const gap of GAPS) sessionTtlSum += (SESSION_TTL_S - Math.min(gap, sessionHorizon) / 2) * Math.min(1, sessionHorizon / gap);
  const keysOnCache = pageKeys + sessionsOnCache * sessionKeys;
  const avgTtlMs = Math.round(((PAGE_TTL_S - pageAge) * pageKeys + sessionsOnCache * sessionTtlSum) / Math.max(1, keysOnCache) * 1000);

  return {
    variant,
    horizon,
    usedBytes,
    pageKeys,
    sessionKeys,
    sessionBytes,
    evictedPerMin,
    expiredPerMin,
    affectedUsers: affected.length,
    unexpectedLogoutsPerHour: Math.round(unexpected),
    failedPageWritesPct,
    failedLoginsPerHour,
    avgTtlMs,
    affected,
  };
}

export function sessionVerdict(run: SessionRun) {
  return { ok: run.unexpectedLogoutsPerHour === 0 && run.failedLoginsPerHour === 0 };
}

// --- Formatting ----------------------------------------------------------------------------

/** Redis' own `*_human` format: `2.00G`, `87.89M`. */
function human(bytes: number): string {
  if (bytes >= GiB) return `${(bytes / GiB).toFixed(2)}G`;
  if (bytes >= MiB) return `${(bytes / MiB).toFixed(2)}M`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(2)}K`;
  return `${bytes}B`;
}

/** For prose: `88 MiB`. */
function mib(bytes: number): string {
  return `${Math.round(bytes / MiB)} MiB`;
}

function duration(seconds: number): string {
  const s = Math.round(seconds);
  return s >= 60 ? `${Math.floor(s / 60)}m${String(s % 60).padStart(2, '0')}s` : `${s}s`;
}

// --- Diagnostics (always the system as it is now) ------------------------------------------

function appLog(run: SessionRun): string {
  const random = seeded(4182);
  const sample = run.affected.length === 0 ? [] : Array.from({ length: 6 }, () => run.affected[Math.floor(random() * run.affected.length)] ?? 0);
  let offsetMs = 0;
  const lines = sample
    .map((gap) => ({ gap, id: hexId(random, 12), step: 300 + Math.floor(random() * 4000) }))
    .map(({ gap, id, step }) => {
      offsetMs += step;
      const at = 12 * 3600 * 1000 + 41 * 60_000 + offsetMs;
      const h = Math.floor(at / 3_600_000);
      const m = Math.floor((at % 3_600_000) / 60_000);
      const s = Math.floor((at % 60_000) / 1000);
      const stamp = `2026-12-23T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(at % 1000).padStart(3, '0')}Z`;
      return `${stamp} WARN  auth  session sess:${id} not found (cookie last_seen ${duration(gap)} ago, ttl ${SESSION_TTL_S}s) → 302 /login`;
    });
  return [
    "$ grep 'session .* not found' /var/log/api/app.log | tail -n 6",
    ...(lines.length > 0 ? lines : ['(no output)']),
    "$ grep -c 'session .* not found' /var/log/api/app.log.1   # the last full hour",
    String(run.unexpectedLogoutsPerHour),
  ].join('\n');
}

function infoMemory(run: SessionRun): string {
  const { cache } = run.variant;
  return [
    "$ redis-cli INFO memory | grep -E '^(used_memory_human|used_memory_peak_human|maxmemory_human|maxmemory_policy|mem_fragmentation_ratio|total_system_memory_human)'",
    `used_memory_human:${human(run.usedBytes)}`,
    `used_memory_peak_human:${human(Math.min(cache.maxmemory + 3 * MiB, run.usedBytes + 3 * MiB))}`,
    `total_system_memory_human:${human(7.75 * GiB)}`,
    `maxmemory_human:${human(cache.maxmemory)}`,
    `maxmemory_policy:${cache.policy}`,
    'mem_fragmentation_ratio:1.08',
  ].join('\n');
}

function infoStats(run: SessionRun): string {
  const sample = (minutes: number) => [`evicted_keys:${run.evictedPerMin * minutes}`, `evicted_clients:0`, `expired_keys:${run.expiredPerMin * minutes + 1_204_113}`];
  return [
    "$ redis-cli INFO stats | grep -E '^(evicted|expired)_(keys|clients)'; sleep 60; redis-cli INFO stats | grep -E '^(evicted|expired)_(keys|clients)'",
    ...sample(MINUTES_INTO_SALE),
    ...sample(MINUTES_INTO_SALE + 1),
  ].join('\n');
}

function infoKeyspace(run: SessionRun): string {
  const keys = run.pageKeys + run.sessionKeys + OTHER_KEYS;
  const persistent = 312;
  return ['$ redis-cli INFO keyspace', '# Keyspace', `db0:keys=${keys},expires=${keys - persistent},avg_ttl=${run.avgTtlMs},subexpiry=0`].join('\n');
}

function keyMix(run: SessionRun): string {
  return [
    `$ for p in page sess rl flags; do printf '%-6s' $p; redis-cli --scan --pattern "$p:*" | wc -l; done`,
    `page  ${String(run.pageKeys).padStart(8)}`,
    `sess  ${String(run.sessionKeys).padStart(8)}`,
    `rl    ${String(OTHER_KEYS - 312).padStart(8)}`,
    `flags ${String(312).padStart(8)}`,
    `$ curl -s http://api-1:9100/metrics | grep '^auth_active_users'`,
    `auth_active_users{window="30m"} ${USERS}`,
  ].join('\n');
}

function config(run: SessionRun): string {
  const { cache } = run.variant;
  return [
    "$ redis-cli CONFIG GET 'maxmemory*'",
    ...cli(['maxmemory', String(cache.maxmemory), 'maxmemory-clients', '0', 'maxmemory-eviction-tenacity', '10', 'maxmemory-policy', cache.policy, 'maxmemory-samples', '5']),
    '$ redis-cli CONFIG GET appendonly',
    ...cli(['appendonly', cache.aof ? 'yes' : 'no']),
    '$ redis-cli CONFIG GET save',
    ...cli(['save', '3600 1 300 100 60 10000']),
  ].join('\n');
}

// --- Trace ---------------------------------------------------------------------------------

function memoryPanel(nodeId: string, instance: Instance, used: number, extra: StatePanelRow[] = []): StatePanel {
  return {
    id: `memory-${nodeId}`,
    nodeId,
    title: say('{node}: memory', '{node}: bộ nhớ', { node: nodeId }),
    rows: [
      { label: 'used_memory / maxmemory', value: `${human(used)} / ${human(instance.maxmemory)}`, changed: used >= instance.maxmemory },
      { label: 'maxmemory-policy', value: instance.policy },
      { label: 'appendonly', value: instance.aof ? 'yes' : 'no' },
      ...extra,
    ],
  };
}

export function sessionsTrace(run: SessionRun, id: string): Trace {
  const split = run.variant.sessions !== undefined;
  const sessionNode = split ? 'redis-sessions' : 'redis';
  const nodes: TraceNode[] = [
    { id: 'reader', kind: 'user', label: L('A reader', 'Một người đọc'), caption: 'sid=sess:7c41d9…', position: { x: 0, y: 140 } },
    { id: 'api', kind: 'service', label: L('Storefront API', 'API cửa hàng'), caption: 'api-1…api-4', position: { x: 240, y: 140 } },
    { id: 'renderer', kind: 'process', label: L('Page renderer', 'Bộ render trang'), caption: say('{n} SET/s', '{n} SET/s', { n: digits(PAGE_WRITES_PER_S) }), position: { x: 240, y: 340 } },
    { id: 'redis', kind: 'cache', label: same(split ? 'redis-cache' : 'Redis 7.2'), caption: `10.0.2.5:6379 · maxmemory ${human(run.variant.cache.maxmemory)}`, position: { x: 500, y: split ? 60 : 140 } },
    ...(split ? [{ id: 'redis-sessions', kind: 'cache' as const, label: same('redis-sessions'), caption: '10.0.2.9:6379 · maxmemory 1.00G', position: { x: 500, y: 260 } }] : []),
  ];
  const links: TraceLink[] = [
    { id: 'reader-api', a: 'reader', b: 'api', label: 'HTTPS', logical: true },
    { id: 'api-redis', a: 'api', b: 'redis', label: 'RESP', logical: true },
    { id: 'renderer-redis', a: 'renderer', b: 'redis', label: 'RESP', logical: true },
    ...(split ? [{ id: 'api-redis-sessions', a: 'api', b: 'redis-sessions', label: 'RESP', logical: true }] : []),
  ];
  const t = traceBuilder({ id, title: L('Logged out while reading', 'Bị đăng xuất khi đang đọc'), nodes, links, lanes: split ? ['reader', 'api', 'redis-sessions', 'redis', 'renderer'] : ['reader', 'api', 'redis', 'renderer'] });

  const shared = !split;
  // The reader in the trace is one of the affected users near the short end, or a typical reader if nobody is affected.
  const victimGap = run.affected.length > 0 ? (run.affected[Math.floor(run.affected.length / 10)] ?? 372) : 372;
  const gap = Math.round(victimGap);
  const lost = shared && gap > run.horizon;
  const sessionKey = 'sess:7c41d9e02b6a';
  const sessionInstance = run.variant.sessions ?? run.variant.cache;
  const sessionUsed = split ? run.sessionBytes + 4 * MiB : run.usedBytes;

  t.phase(L('A normal click', 'Một cú nhấp bình thường'));
  t.hop('reader', 'api', { title: same('GET /articles/summer-sale-guide'), detail: L('A logged-in reader opens a long article. The cookie carries the session id.', 'Một người đọc đã đăng nhập mở một bài viết dài. Cookie mang theo session id.') });
  t.hop('api', sessionNode, { duration: 1, title: same(`GET ${sessionKey} → "{\\"uid\\":51207,…}"`), detail: L('The session is found. The middleware then slides its expiry with EXPIRE … 1800.', 'Session được tìm thấy. Middleware sau đó trượt thời hạn của nó bằng EXPIRE … 1800.') });
  t.hop('api', 'reader', { status: 'success', title: same('200 OK'), detail: say('The page is served. The reader will spend {gap} on it before clicking again.', 'Trang được trả về. Người đọc sẽ dành {gap} cho nó trước khi nhấp tiếp.', { gap: duration(gap) }) });

  t.phase(L('Meanwhile', 'Trong lúc đó'));
  const pageWrite = run.failedPageWritesPct > 0 ? `SET page:p:88412:vi EX ${PAGE_TTL_S} → (error) OOM command not allowed when used memory > 'maxmemory'.` : `SET page:p:88412:vi EX ${PAGE_TTL_S} → OK`;
  t.hop('renderer', 'redis', {
    wait: 50,
    duration: 1,
    status: run.failedPageWritesPct > 0 ? 'error' : 'delivered',
    title: same(pageWrite),
    detail: say(
      'The renderer stores {rate} page fragments per second of about 8 KiB each: {mib} MiB/s of new data, every key with a {ttl} s TTL. Keeping ten minutes of it would need {need} GiB.',
      'Bộ render lưu {rate} mảnh trang mỗi giây, mỗi mảnh khoảng 8 KiB: {mib} MiB/s dữ liệu mới, key nào cũng có TTL {ttl} giây. Giữ đủ mười phút dữ liệu sẽ cần {need} GiB.',
      { rate: digits(PAGE_WRITES_PER_S), mib: decimal(Math.round((pageRate / MiB) * 10) / 10), ttl: PAGE_TTL_S, need: decimal(Math.round(((pageRate * PAGE_TTL_S) / GiB) * 10) / 10) },
    ),
    state: [memoryPanel('redis', run.variant.cache, run.usedBytes, [{ label: L('evicted_keys / min', 'evicted_keys / phút'), value: digits(run.evictedPerMin), changed: run.evictedPerMin > 0 }])],
  });
  if (Number.isFinite(run.horizon)) {
    t.local('redis', {
      wait: 20,
      status: lost ? 'error' : 'info',
      title: say('Evicting: nothing idle for more than {h} survives', 'Đang evict: không key nào nằm im quá {h} còn sống sót', { h: duration(run.horizon) }),
      detail: join(
        say(
          'used_memory sits at maxmemory, so before each write Redis evicts keys chosen by `{policy}` until it is back under the limit. The page cache pushes about {evicted} keys out per minute, and with this much churn any key that nobody touched for {h} is the least recently used.',
          'used_memory nằm sát maxmemory, nên trước mỗi lượt ghi Redis evict các key do `{policy}` chọn cho tới khi xuống dưới giới hạn. Cache trang đẩy khoảng {evicted} key ra mỗi phút, và với tốc độ thay vòng như vậy, key nào không ai đụng tới trong {h} là key ít được dùng gần đây nhất.',
          { policy: run.variant.cache.policy, evicted: digits(run.evictedPerMin), h: duration(run.horizon) },
        ),
        lost ? say('`{key}` has been idle longer than that: it is evicted, even though its TTL still has {left} to go.', '`{key}` đã nằm im lâu hơn thế: nó bị evict, dù TTL của nó vẫn còn {left}.', { key: sessionKey, left: duration(SESSION_TTL_S - run.horizon) }) : undefined,
      ),
    });
  }
  if (split) {
    t.local('redis-sessions', {
      wait: 20,
      title: L('Sessions on their own instance', 'Session nằm trên instance riêng'),
      detail: say('{n} sessions use {mem} of a 1 GiB `noeviction` instance. Page churn on redis-cache cannot push them out.', '{n} session dùng {mem} của một instance `noeviction` 1 GiB. Việc thay vòng trang trên redis-cache không thể đẩy chúng ra.', { n: digits(run.sessionKeys), mem: mib(run.sessionBytes) }),
      state: [memoryPanel('redis-sessions', sessionInstance, sessionUsed)],
    });
  }

  t.phase(say('{gap} later', '{gap} sau', { gap: duration(gap) }));
  t.hop('reader', 'api', { wait: 100, title: same('GET /articles/summer-sale-guide?page=2'), detail: L('The reader clicks “next page”.', 'Người đọc nhấp “trang tiếp”.') });
  t.hop('api', sessionNode, {
    duration: 1,
    status: lost ? 'error' : 'delivered',
    title: same(lost ? `GET ${sessionKey} → (nil)` : `GET ${sessionKey} → "{\\"uid\\":51207,…}"`),
    detail: lost ? L('The key is gone. To the API this looks exactly like an expired or forged session.', 'Key đã mất. Với API, chuyện này trông y hệt một session đã hết hạn hoặc bị giả mạo.') : L('The session is still there.', 'Session vẫn còn đó.'),
  });
  t.hop('api', 'reader', {
    status: lost ? 'error' : 'success',
    title: same(lost ? '302 Found · Location: /login' : '200 OK'),
    detail: lost ? L('The reader is sent to the login page in the middle of an article.', 'Người đọc bị đẩy về trang đăng nhập giữa chừng bài viết.') : L('The reader stays logged in.', 'Người đọc vẫn đăng nhập.'),
  });
  if (run.failedLoginsPerHour > 0) {
    t.hop('api', 'redis', {
      duration: 1,
      status: 'error',
      title: same(`SET sess:0b93aa51f4c2 "{…}" EX ${SESSION_TTL_S} → (error) OOM command not allowed when used memory > 'maxmemory'.`),
      detail: say('Someone else logs in: creating the session is a write, and `noeviction` refuses writes while memory is full. About {n} logins an hour fail with a 500.', 'Một người khác đăng nhập: tạo session là một lượt ghi, và `noeviction` từ chối mọi lượt ghi khi bộ nhớ đầy. Khoảng {n} lượt đăng nhập mỗi giờ thất bại với lỗi 500.', { n: digits(run.failedLoginsPerHour) }),
    });
  }

  const verdict = sessionVerdict(run);
  const summary = verdict.ok
    ? say('No session is evicted and every login succeeds. {users} users keep their sessions; the page cache still evicts, which is exactly what a cache is for.', 'Không session nào bị evict và mọi lượt đăng nhập đều thành công. {users} người dùng giữ được session; cache trang vẫn evict, đúng với vai trò của một cache.', { users: digits(USERS) })
    : run.failedLoginsPerHour > 0
      ? say('Sessions are no longer evicted, but {pct}% of writes are refused with OOM: {logins} logins an hour fail and most page fragments are never cached.', 'Session không còn bị evict, nhưng {pct}% lượt ghi bị từ chối với lỗi OOM: {logins} lượt đăng nhập mỗi giờ thất bại và phần lớn mảnh trang không bao giờ được cache.', { pct: decimal(run.failedPageWritesPct), logins: digits(run.failedLoginsPerHour) })
      : say('{users} of {all} active users lose their session at least once, about {logouts} unexpected logouts an hour. Anyone idle for more than {h} is logged out.', '{users} trên {all} người dùng đang hoạt động mất session ít nhất một lần, khoảng {logouts} lần bị đăng xuất bất ngờ mỗi giờ. Ai nằm im quá {h} đều bị đăng xuất.', { users: digits(run.affectedUsers), all: digits(USERS), logouts: digits(run.unexpectedLogoutsPerHour), h: duration(run.horizon) });

  t.phase(L('Result', 'Kết quả'));
  t.local(sessionNode, { wait: 1, status: verdict.ok ? 'success' : 'error', title: L('One hour of the sale', 'Một giờ của đợt sale'), detail: summary });
  return t.build(
    { ok: verdict.ok, code: verdict.ok ? 'sessions-kept' : run.failedLoginsPerHour > 0 ? 'oom' : 'sessions-evicted', summary },
    {
      horizonS: Number.isFinite(run.horizon) ? Math.round(run.horizon) : -1,
      affectedUsers: run.affectedUsers,
      unexpectedLogoutsPerHour: run.unexpectedLogoutsPerHour,
      failedLoginsPerHour: run.failedLoginsPerHour,
      failedPageWritesPct: run.failedPageWritesPct,
      evictedPerMin: run.evictedPerMin,
    },
  );
}

// --- Challenge -----------------------------------------------------------------------------

const FEEDBACK: Record<SessionFix, (run: SessionRun) => LocalizedText> = {
  'volatile-lru': (run) =>
    say(
      '`volatile-lru` only considers keys that have a TTL, and both page fragments and sessions have one. The candidates are the same as before, so the same sessions go: {users} users, about {logouts} logouts an hour. `volatile-*` only protects keys without a TTL, and you cannot drop the TTL from sessions.',
      '`volatile-lru` chỉ xét các key có TTL, mà cả mảnh trang lẫn session đều có. Tập ứng viên vẫn y như trước, nên vẫn chính những session ấy bị mất: {users} người dùng, khoảng {logouts} lần đăng xuất mỗi giờ. `volatile-*` chỉ bảo vệ được key không có TTL, mà bạn không thể bỏ TTL khỏi session.',
      { users: digits(run.affectedUsers), logouts: digits(run.unexpectedLogoutsPerHour) },
    ),
  noeviction: (run) =>
    say(
      'Nothing is evicted any more, so sessions survive. But memory is still full and now every write that needs memory fails with `OOM command not allowed when used memory > \'maxmemory\'`: {pct}% of page writes, and the `SET sess:…` of {logins} logins an hour. You traded random logouts for users who cannot log in.',
      'Không còn gì bị evict, nên session sống sót. Nhưng bộ nhớ vẫn đầy và giờ mọi lượt ghi cần thêm bộ nhớ đều thất bại với `OOM command not allowed when used memory > \'maxmemory\'`: {pct}% lượt ghi trang, và lệnh `SET sess:…` của {logins} lượt đăng nhập mỗi giờ. Bạn đổi việc bị đăng xuất ngẫu nhiên lấy việc người dùng không đăng nhập được.',
      { pct: decimal(run.failedPageWritesPct), logins: digits(run.failedLoginsPerHour) },
    ),
  'more-memory': (run) =>
    say(
      'Ten minutes of page fragments need about {need} GiB, so 4 GiB fills up too; the horizon only grows to {h}. Readers idle longer than that still lose their session: {users} users, about {logouts} logouts an hour. You cannot keep doubling either: on an 8 GB VM the fork for the next `BGSAVE` needs headroom for copy-on-write pages.',
      'Mười phút mảnh trang cần khoảng {need} GiB, nên 4 GiB cũng đầy; ngưỡng chỉ dãn ra tới {h}. Người đọc nằm im lâu hơn thế vẫn mất session: {users} người dùng, khoảng {logouts} lần đăng xuất mỗi giờ. Bạn cũng không thể cứ nhân đôi mãi: trên một VM 8 GB, tiến trình fork cho lần `BGSAVE` kế tiếp cần chừa chỗ cho các trang copy-on-write.',
      { need: decimal(Math.round(((pageRate * PAGE_TTL_S) / GiB) * 10) / 10), h: duration(run.horizon), users: digits(run.affectedUsers), logouts: digits(run.unexpectedLogoutsPerHour) },
    ),
  appendonly: (run) =>
    say(
      'AOF makes Redis replay its writes after a restart. It has nothing to do with eviction: an evicted key is written to the AOF (and sent to replicas) as a `DEL`, so it is gone from the log too. Still {users} users and about {logouts} logouts an hour.',
      'AOF giúp Redis phát lại các lượt ghi sau khi khởi động lại. Nó chẳng liên quan gì tới eviction: một key bị evict được ghi vào AOF (và gửi sang replica) dưới dạng một lệnh `DEL`, nên nó cũng biến mất khỏi log. Vẫn {users} người dùng và khoảng {logouts} lần đăng xuất mỗi giờ.',
      { users: digits(run.affectedUsers), logouts: digits(run.unexpectedLogoutsPerHour) },
    ),
  split: (run) =>
    say(
      'Sessions now live on their own instance with `noeviction` and AOF: {mem} of data in 1 GiB, nothing evicted, no logouts. The page cache keeps `allkeys-lru` and keeps evicting about {evicted} keys a minute, which is fine for data that can be rebuilt. One eviction policy per kind of data.',
      'Giờ session nằm trên instance riêng với `noeviction` và AOF: {mem} dữ liệu trong 1 GiB, không gì bị evict, không ai bị đăng xuất. Cache trang giữ `allkeys-lru` và vẫn evict khoảng {evicted} key mỗi phút, điều hoàn toàn ổn với dữ liệu dựng lại được. Mỗi loại dữ liệu một chính sách eviction.',
      { mem: mib(run.sessionBytes), evicted: digits(run.evictedPerMin) },
    ),
};

const FIX_IDS = Object.keys(FEEDBACK) as SessionFix[];

export const vanishingSessions: ChallengeDefinition = {
  brief: L(
    'Since the summer sale started, support has been flooded with “I was logged out in the middle of reading”. Sessions are stored in Redis with a 30-minute sliding TTL, and nobody has touched the auth code in months. The same Redis also holds the rendered-page cache, which the sale made much busier.',
    'Từ khi đợt sale mùa hè bắt đầu, bộ phận hỗ trợ ngập trong phàn nàn “tôi bị đăng xuất khi đang đọc dở”. Session được lưu trong Redis với TTL trượt 30 phút, và đã nhiều tháng không ai đụng tới mã xác thực. Cũng Redis đó còn giữ cache các trang đã render, thứ mà đợt sale khiến bận rộn hơn hẳn.',
  ),
  objective: L('No session disappears before its TTL, and every login succeeds.', 'Không session nào biến mất trước khi hết TTL, và mọi lượt đăng nhập đều thành công.'),
  symptom: () => sessionsTrace(runSessions(), 'backend-redis-sessions'),
  diagnostics: [
    { id: 'app-log', label: L('API log: missing sessions', 'Log API: các session bị mất'), command: "grep 'session .* not found' /var/log/api/app.log", run: () => appLog(runSessions()) },
    { id: 'info-memory', label: L('Redis memory', 'Bộ nhớ Redis'), command: 'redis-cli INFO memory', run: () => infoMemory(runSessions()) },
    { id: 'info-stats', label: L('Evictions and expiries, 60 s apart', 'Eviction và hết hạn, cách nhau 60 giây'), command: 'redis-cli INFO stats', run: () => infoStats(runSessions()) },
    { id: 'info-keyspace', label: L('Keyspace summary', 'Tóm tắt keyspace'), command: 'redis-cli INFO keyspace', run: () => infoKeyspace(runSessions()) },
    { id: 'key-mix', label: L('Keys by prefix vs active users', 'Số key theo tiền tố so với người dùng đang hoạt động'), command: 'redis-cli --scan --pattern … | wc -l', run: () => keyMix(runSessions()) },
    { id: 'config', label: L('Memory and persistence settings', 'Thiết lập bộ nhớ và lưu bền'), command: "redis-cli CONFIG GET 'maxmemory*'", run: () => config(runSessions()) },
  ],
  fixes: [
    { id: 'volatile-lru', label: L('Switch `maxmemory-policy` to `volatile-lru`', 'Đổi `maxmemory-policy` sang `volatile-lru`') },
    { id: 'noeviction', label: L('Switch `maxmemory-policy` to `noeviction` so nothing is ever evicted', 'Đổi `maxmemory-policy` sang `noeviction` để không bao giờ evict gì') },
    { id: 'more-memory', label: L('Double `maxmemory` from 2gb to 4gb', 'Nhân đôi `maxmemory` từ 2gb lên 4gb') },
    { id: 'appendonly', label: L('Turn on `appendonly yes` so sessions are persisted', 'Bật `appendonly yes` để session được lưu bền') },
    { id: 'split', label: L('Move sessions to their own Redis with `noeviction` and AOF; keep the page cache on `allkeys-lru`', 'Chuyển session sang một Redis riêng với `noeviction` và AOF; giữ cache trang trên `allkeys-lru`') },
  ],
  attempt(fixId) {
    const fix = FIX_IDS.find((id) => id === fixId);
    const run = runSessions(fix);
    const trace = sessionsTrace(run, `backend-redis-sessions-${fix ?? 'none'}`);
    return { solved: trace.outcome.ok, trace, feedback: fix ? FEEDBACK[fix](run) : L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L('Sessions vanish long before their 30-minute TTL. Besides expiry, what else deletes keys in Redis? Compare `evicted_keys` with `expired_keys`.', 'Session biến mất từ lâu trước khi hết TTL 30 phút. Ngoài việc hết hạn, còn gì xoá key trong Redis nữa? Hãy so `evicted_keys` với `expired_keys`.'),
    L('`allkeys-lru` does not know which keys matter. Who touches their keys more often: the page renderer or a reader halfway through an article?', '`allkeys-lru` không biết key nào quan trọng. Ai đụng tới key của mình thường xuyên hơn: bộ render trang hay một người đọc đang ở giữa bài viết?'),
    L('A cache may lose keys; a session store may not. Can one instance with one `maxmemory-policy` be both?', 'Cache được phép mất key; kho session thì không. Một instance với một `maxmemory-policy` duy nhất có thể đóng cả hai vai không?'),
  ],
  solution: L(
    'Redis is full (`used_memory` = `maxmemory` = 2 GiB) and `allkeys-lru` evicts whatever was touched least recently. The page renderer writes about 7.8 MiB of fragments per second, so after about four minutes every key that nobody has touched is pushed out, page or session alike. `expired_keys` barely moves while `evicted_keys` climbs by about 60,000 a minute: keys are leaving by eviction, not by TTL. A reader who spends a few minutes on an article has the least recently used key in the instance, and loses it. `volatile-lru` sees the same candidates because sessions have a TTL; `noeviction` turns evictions into OOM errors on login; more memory only stretches the horizon; AOF does not stop eviction. Put data with different loss rules in different instances: sessions on a `noeviction` instance sized for them, with AOF `everysec`, and the cache on `allkeys-lru`, where eviction is the point.',
    'Redis đã đầy (`used_memory` = `maxmemory` = 2 GiB) và `allkeys-lru` evict thứ gì được đụng tới ít gần đây nhất. Bộ render trang ghi khoảng 7,8 MiB mảnh trang mỗi giây, nên sau chừng bốn phút, key nào không ai đụng tới đều bị đẩy ra, dù là trang hay session. `expired_keys` gần như đứng yên trong khi `evicted_keys` tăng khoảng 60.000 mỗi phút: các key ra đi vì eviction, không phải vì TTL. Một người đọc dành vài phút cho một bài viết đang giữ key ít được dùng gần đây nhất trong instance, và mất nó. `volatile-lru` thấy đúng những ứng viên ấy vì session có TTL; `noeviction` biến eviction thành lỗi OOM lúc đăng nhập; thêm bộ nhớ chỉ kéo dãn ngưỡng; AOF không ngăn được eviction. Hãy đặt dữ liệu có quy tắc mất mát khác nhau vào các instance khác nhau: session trên một instance `noeviction` đủ lớn cho chúng, với AOF `everysec`, còn cache trên `allkeys-lru`, nơi eviction chính là mục đích.',
  ),
};
