import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type LabConfig, type LabDefinition, type StatePanel, type Trace } from '@techverse/lab-engine';
import { decimal, digits, join, percent, say } from '../../text';
import { LINKS, NODES } from './scenarios';

/**
 * Ten minutes of `GET /products/42` (one read every 500 ms, 1,200 reads) with
 * three price changes, two of them racing each other. The learner picks the
 * TTL and what the write path does to the cached copy; the simulation counts
 * hits, misses and every read that served a price older than the committed one.
 */

export type Invalidation = 'ttl-only' | 'delete-before-commit' | 'delete-after-commit' | 'set-after-commit';

const KEY = 'product:42';
const WINDOW_MS = 600_000;
const READ_EVERY_MS = 500;
/** A miss starts its SELECT 2 ms after the read arrives (GET round trip). */
const SELECT_AFTER_MS = 2;
/** …and its SETEX lands in Redis 42 ms after the read arrived. */
const FILL_AFTER_MS = 42;
export const FRESH_LIMIT_MS = 5_000;
export const HIT_TARGET = 95;
export const READS = WINDOW_MS / READ_EVERY_MS;

/** Committed price by version; version 0 is what the table holds at the start. */
const PRICES = [1890000, 1690000, 1590000, 1490000];

interface Write {
  version: number;
  /** BEGIN, and the moment a before-commit cache command would land in Redis (3 ms later). */
  begin: number;
  commit: number;
  /** When the handler's after-commit cache command reaches Redis. */
  after: number;
  who: LocalizedText;
}

/**
 * Each transaction also writes a price-history row and an audit row, so it
 * stays open about 700–800 ms. Operator A's handler stalls for 400 ms after its
 * commit (a garbage-collection pause), so its cache command lands after B's.
 */
const WRITES: Write[] = [
  { version: 1, begin: 100_200, commit: 101_000, after: 101_005, who: L('The merchandiser', 'Nhân viên ngành hàng') },
  { version: 2, begin: 340_200, commit: 340_900, after: 341_300, who: L('Operator A', 'Nhân viên A') },
  { version: 3, begin: 340_250, commit: 340_950, after: 340_955, who: L('Operator B', 'Nhân viên B') },
];

const BEFORE_DELAY_MS = 3;

const price = (version: number) => PRICES[version] ?? 0;
const vnd = (version: number) => digits(price(version));
const clock = (ms: number) => {
  const total = Math.floor(ms / 1000);
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  const millis = ms % 1000;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(millis).padStart(3, '0')}`;
};
const seconds = (ms: number) => Math.round(ms / 100) / 10;

function committedVersion(at: number): number {
  return WRITES.filter((write) => write.commit <= at).reduce((latest, write) => Math.max(latest, write.version), 0);
}

function commitTime(version: number): number {
  return WRITES.find((write) => write.version === version)?.commit ?? 0;
}

// --- Simulation ----------------------------------------------------------------------------

interface Entry {
  version: number;
  /** `null`: stored without a TTL. */
  expireAt: number | null;
}

interface Snapshot {
  at: number;
  committed: number;
  entry: Entry | null;
  hits: number;
  misses: number;
  stale: number;
}

type Notable =
  | { kind: 'fill'; at: number; read: number; version: number; reason: 'cold' | 'expired' | 'deleted'; snap: Snapshot }
  | { kind: 'begin'; at: number; write: Write; snap: Snapshot }
  | { kind: 'cache'; at: number; write: Write; op: 'del' | 'set'; when: 'before' | 'after'; snap: Snapshot }
  | { kind: 'commit'; at: number; write: Write; snap: Snapshot }
  | { kind: 'stale'; at: number; served: number; current: number; age: number; snap: Snapshot };

export interface CacheRun {
  ttl: number;
  strategy: Invalidation;
  hits: number;
  misses: number;
  hitRatio: number;
  staleReads: number;
  maxStaleMs: number;
  /** What `TTL product:42` returns at the end: seconds left, -1 for no expiry, -2 for no key. */
  keyTtl: number;
  finalCached: number | null;
  finalCommitted: number;
  expiredRefills: number;
  notable: Notable[];
}

type StaticEvent =
  | { at: number; order: number; kind: 'read' }
  | { at: number; order: number; kind: 'begin'; write: Write }
  | { at: number; order: number; kind: 'cache'; write: Write; op: 'del' | 'set'; when: 'before' | 'after' }
  | { at: number; order: number; kind: 'commit'; write: Write };

export function runCache(ttl: number, strategy: Invalidation): CacheRun {
  const ttlMs = ttl * 1000;
  const events: StaticEvent[] = [];
  for (let at = 0; at < WINDOW_MS; at += READ_EVERY_MS) events.push({ at, order: 3, kind: 'read' });
  for (const write of WRITES) {
    events.push({ at: write.begin, order: 0, kind: 'begin', write });
    events.push({ at: write.commit, order: 1, kind: 'commit', write });
    if (strategy === 'delete-before-commit') events.push({ at: write.begin + BEFORE_DELAY_MS, order: 2, kind: 'cache', write, op: 'del', when: 'before' });
    if (strategy === 'delete-after-commit') events.push({ at: write.after, order: 2, kind: 'cache', write, op: 'del', when: 'after' });
    if (strategy === 'set-after-commit') events.push({ at: write.after, order: 2, kind: 'cache', write, op: 'set', when: 'after' });
  }
  events.sort((a, b) => a.at - b.at || a.order - b.order);

  let entry: Entry | null = null;
  let hits = 0;
  let misses = 0;
  let staleReads = 0;
  let maxStaleMs = 0;
  let expiredRefills = 0;
  let deleted = false;
  /** Read through a function so that TypeScript does not narrow `entry` across the closures that assign it. */
  const current = (): Entry | null => entry;
  const reported = new Set<string>();
  const notable: Notable[] = [];
  const fills: { at: number; read: number; version: number; reason: 'cold' | 'expired' | 'deleted' }[] = [];

  const alive = (at: number) => entry !== null && (entry.expireAt === null || at < entry.expireAt);
  const snap = (at: number): Snapshot => ({ at, committed: committedVersion(at), entry: alive(at) && entry ? { ...entry } : null, hits, misses, stale: staleReads });
  const store = (version: number, at: number) => {
    entry = { version, expireAt: ttlMs > 0 ? at + ttlMs : null };
  };
  const flushFills = (until: number) => {
    while (fills.length > 0 && (fills[0]?.at ?? Infinity) <= until) {
      const fill = fills.shift();
      if (!fill) break;
      store(fill.version, fill.at);
      if (fill.reason === 'expired') expiredRefills += 1;
      notable.push({ kind: 'fill', ...fill, snap: snap(fill.at) });
    }
  };

  for (const event of events) {
    flushFills(event.at);
    switch (event.kind) {
      case 'read': {
        const committed = committedVersion(event.at);
        const cachedEntry = current();
        if (alive(event.at) && cachedEntry) {
          hits += 1;
          const served = cachedEntry.version;
          if (served < committed) {
            staleReads += 1;
            const age = event.at - commitTime(served + 1);
            maxStaleMs = Math.max(maxStaleMs, age);
            const id = `${served}>${committed}`;
            if (!reported.has(id)) {
              reported.add(id);
              notable.push({ kind: 'stale', at: event.at, served, current: committed, age, snap: snap(event.at) });
            }
          }
        } else {
          misses += 1;
          const reason = cachedEntry === null ? (deleted ? 'deleted' : 'cold') : 'expired';
          entry = null;
          deleted = false;
          // The SELECT sees what is committed when it starts (Read Committed).
          fills.push({ at: event.at + FILL_AFTER_MS, read: event.at, version: committedVersion(event.at + SELECT_AFTER_MS), reason });
        }
        break;
      }
      case 'begin':
        notable.push({ kind: 'begin', at: event.at, write: event.write, snap: snap(event.at) });
        break;
      case 'commit':
        notable.push({ kind: 'commit', at: event.at, write: event.write, snap: snap(event.at) });
        break;
      case 'cache':
        if (event.op === 'del') {
          if (current() !== null) deleted = true;
          entry = null;
        } else {
          store(event.write.version, event.at);
        }
        notable.push({ kind: 'cache', at: event.at, write: event.write, op: event.op, when: event.when, snap: snap(event.at) });
        break;
    }
  }
  flushFills(WINDOW_MS);
  notable.sort((a, b) => a.at - b.at);

  const end = WINDOW_MS;
  const finalEntry = alive(end) ? current() : null;
  const keyTtl = finalEntry === null ? -2 : finalEntry.expireAt === null ? -1 : Math.ceil((finalEntry.expireAt - end) / 1000);
  return {
    ttl,
    strategy,
    hits,
    misses,
    hitRatio: percent(hits, hits + misses),
    staleReads,
    maxStaleMs,
    keyTtl,
    finalCached: finalEntry ? price(finalEntry.version) : null,
    finalCommitted: price(committedVersion(end)),
    expiredRefills,
    notable,
  };
}

// --- Trace ---------------------------------------------------------------------------------

function statsPanel(s: Snapshot): StatePanel {
  const ttlLeft = s.entry === null ? L('-2 (no such key)', '-2 (không có key)') : s.entry.expireAt === null ? L('-1 (no expiry)', '-1 (không có hạn)') : `${Math.ceil((s.entry.expireAt - s.at) / 1000)} s`;
  return {
    id: 'cache-vs-truth',
    title: say('At {t} into the run', 'Tại thời điểm {t} của lượt chạy', { t: clock(s.at) }),
    rows: [
      { label: L('products.price (committed)', 'products.price (đã commit)'), value: String(price(s.committed)) },
      { label: `GET ${KEY} → price`, value: s.entry === null ? '(nil)' : String(price(s.entry.version)), changed: s.entry !== null && s.entry.version !== s.committed },
      { label: `TTL ${KEY}`, value: ttlLeft },
      { label: 'keyspace_hits', value: String(s.hits) },
      { label: 'keyspace_misses', value: String(s.misses) },
      { label: L('stale reads so far', 'lượt đọc cũ tới lúc này'), value: String(s.stale), changed: s.stale > 0 },
    ],
  };
}

const STRATEGY_TEXT: Record<Invalidation, LocalizedText> = {
  'ttl-only': L('The write path never touches Redis; only the TTL ends a cached copy.', 'Đường ghi không hề đụng tới Redis; chỉ có TTL kết thúc một bản sao trong cache.'),
  'delete-before-commit': L('The write path deletes the key right after BEGIN, then runs its transaction.', 'Đường ghi xoá key ngay sau BEGIN, rồi mới chạy transaction.'),
  'delete-after-commit': L('The write path commits, then deletes the key.', 'Đường ghi commit xong rồi mới xoá key.'),
  'set-after-commit': L('The write path commits, then overwrites the key with the new product JSON.', 'Đường ghi commit xong rồi ghi đè key bằng JSON sản phẩm mới.'),
};

const setCommand = (ttl: number) => (ttl > 0 ? `SETEX ${KEY} ${ttl} {…}` : `SET ${KEY} {…}`);

export function cacheTrace(run: CacheRun): Trace {
  const t = traceBuilder({
    id: 'backend-ttl-lab',
    title: L('Ten minutes of product reads', 'Mười phút đọc trang sản phẩm'),
    nodes: NODES,
    links: LINKS,
    lanes: ['admin', 'shopper', 'api', 'redis', 'postgres'],
  });
  const waitFor = (at: number) => Math.max(0, at - t.now);
  const ttlText = run.ttl > 0 ? say('TTL {ttl} s', 'TTL {ttl} giây', { ttl: run.ttl }) : L('no TTL', 'không có TTL');

  t.phase(L('Setup', 'Thiết lập'));
  t.local('api', {
    title: L('The workload', 'Khối lượng công việc'),
    detail: join(
      say(
        'For ten minutes a shopper reads GET /products/42 every 500 ms ({reads} reads), while the price changes three times: once at 01:40 and twice at 05:40, when two operators save at almost the same moment. Cache: {ttl}.',
        'Trong mười phút, cứ 500 ms lại có một lượt đọc GET /products/42 ({reads} lượt), trong khi giá đổi ba lần: một lần lúc 01:40 và hai lần lúc 05:40, khi hai nhân viên bấm lưu gần như cùng lúc. Cache: {ttl}.',
        { reads: READS, ttl: ttlText },
      ),
      STRATEGY_TEXT[run.strategy],
    ),
  });

  let shownRefills = 0;
  let hiddenRefills = 0;
  for (const item of run.notable) {
    const state = [statsPanel(item.snap)];
    switch (item.kind) {
      case 'fill': {
        if (item.reason === 'expired') {
          if (shownRefills >= 3) {
            hiddenRefills += 1;
            break;
          }
          shownRefills += 1;
        }
        t.phase(item.reason === 'cold' ? L('Cold start', 'Khởi động nguội') : item.reason === 'expired' ? L('Expiry', 'Hết hạn') : L('Refill after delete', 'Nạp lại sau khi xoá'));
        const why = {
          cold: L('Redis has never seen the key.', 'Redis chưa từng thấy key này.'),
          expired: L('The TTL ran out, so Redis removed the key.', 'TTL đã hết nên Redis gỡ key.'),
          deleted: L('The write path deleted the key.', 'Đường ghi đã xoá key.'),
        }[item.reason];
        t.hop('api', 'redis', {
          wait: waitFor(item.read),
          duration: 2,
          title: same(`GET ${KEY} → (nil)`),
          detail: join(say('Read at {t}: miss.', 'Lượt đọc lúc {t}: miss.', { t: clock(item.read) }), why),
        });
        t.hop('api', 'postgres', {
          duration: 40,
          title: same('SELECT … WHERE p.id = 42'),
          detail: say(
            'The SELECT sees what is committed at {t}: price {price}. A transaction that is still open is invisible to it.',
            'Câu SELECT thấy những gì đã commit tại {t}: giá {price}. Một transaction còn đang mở thì vô hình với nó.',
            { t: clock(item.read + SELECT_AFTER_MS), price: vnd(item.version) },
          ),
        });
        t.hop('api', 'redis', {
          wait: waitFor(item.at),
          duration: 1,
          title: same(setCommand(run.ttl)),
          detail: run.ttl > 0
            ? say('The copy is stored with price {price}; it expires at {t} unless something deletes it first.', 'Bản sao được lưu với giá {price}; nó hết hạn lúc {t} nếu không bị xoá trước.', { price: vnd(item.version), t: clock(item.at + run.ttl * 1000) })
            : say('The copy is stored with price {price} and no expiry: nothing but an explicit DEL or SET will ever replace it.', 'Bản sao được lưu với giá {price} và không có hạn: chỉ một lệnh DEL hoặc SET tường minh mới thay được nó.', { price: vnd(item.version) }),
          state,
        });
        break;
      }
      case 'begin':
        t.phase(L('Price change', 'Đổi giá'));
        t.hop('admin', 'api', {
          wait: waitFor(item.at),
          title: same('PUT /products/42'),
          detail: say('{who} sets the price to {price}. The handler opens a transaction (BEGIN) at {t}.', '{who} đặt giá thành {price}. Handler mở transaction (BEGIN) lúc {t}.', { who: item.write.who, price: vnd(item.write.version), t: clock(item.at) }),
          state,
        });
        break;
      case 'cache':
        t.hop('api', 'redis', {
          wait: waitFor(item.at),
          duration: 1,
          title: same(item.op === 'del' ? `DEL ${KEY}` : setCommand(run.ttl)),
          detail: item.when === 'before'
            ? say('{who}: the key is deleted at {t}, before the new price is committed. Until COMMIT, every reader still sees the old row in PostgreSQL.', '{who}: key bị xoá lúc {t}, trước khi giá mới được commit. Cho tới lúc COMMIT, mọi lượt đọc vẫn thấy dòng cũ trong PostgreSQL.', { who: item.write.who, t: clock(item.at) })
            : item.op === 'del'
              ? say('{who}: the key is deleted at {t}, after the commit. The next read rebuilds it from the committed row.', '{who}: key bị xoá lúc {t}, sau khi commit. Lượt đọc kế tiếp dựng lại nó từ dòng đã commit.', { who: item.write.who, t: clock(item.at) })
              : say('{who}: the key is overwritten at {t} with the price this handler wrote, {price}, whatever has been committed since.', '{who}: key bị ghi đè lúc {t} bằng mức giá handler này đã ghi, {price}, bất kể từ đó đến giờ đã có gì được commit.', { who: item.write.who, t: clock(item.at), price: vnd(item.write.version) }),
          state,
        });
        break;
      case 'commit':
        t.local('postgres', {
          wait: waitFor(item.at),
          duration: 1,
          title: same('COMMIT'),
          detail: say('{who}: price {price} is committed at {t}. From now on every new SELECT returns it.', '{who}: giá {price} được commit lúc {t}. Từ giờ mọi câu SELECT mới đều trả về giá này.', { who: item.write.who, price: vnd(item.write.version), t: clock(item.at) }),
          state,
        });
        break;
      case 'stale':
        t.phase(L('Stale read', 'Đọc phải dữ liệu cũ'));
        t.local('api', {
          wait: waitFor(item.at),
          status: 'error',
          title: L('200 OK with an old price', '200 OK nhưng giá cũ'),
          detail: say(
            'At {t} the API answers from Redis with {served}, but PostgreSQL has moved on to {current}: the cached copy has been out of date for {age} ms.',
            'Lúc {t} API trả lời từ Redis với giá {served}, nhưng PostgreSQL đã chuyển sang {current}: bản sao trong cache đã lỗi thời được {age} ms.',
            { t: clock(item.at), served: vnd(item.served), current: vnd(item.current), age: digits(item.age) },
          ),
          state,
        });
        break;
    }
  }

  const fresh = run.maxStaleMs <= FRESH_LIMIT_MS;
  const fast = run.hitRatio >= HIT_TARGET;
  const safety = run.keyTtl !== -1;
  t.phase(L('Result', 'Kết quả'));
  t.local('redis', {
    wait: waitFor(WINDOW_MS),
    title: same('INFO stats'),
    detail: join(
      hiddenRefills > 0 ? say('{n} more refills after expiry are not shown.', 'Còn {n} lượt nạp lại sau khi hết hạn không được hiển thị.', { n: hiddenRefills }) : undefined,
      say(
        '{hits} hits and {misses} misses: a hit ratio of {ratio}%. {stale} reads served an outdated price; the oldest was {age} s behind the database.',
        '{hits} hit và {misses} miss: tỉ lệ hit {ratio}%. Có {stale} lượt đọc trả về giá đã lỗi thời; lượt cũ nhất chậm hơn cơ sở dữ liệu {age} giây.',
        { hits: run.hits, misses: run.misses, ratio: decimal(run.hitRatio), stale: run.staleReads, age: decimal(seconds(run.maxStaleMs)) },
      ),
    ),
    status: fresh && fast && safety ? 'success' : 'error',
    state: [
      {
        id: 'info-stats',
        nodeId: 'redis',
        title: L('Redis and the database at the end', 'Redis và cơ sở dữ liệu lúc kết thúc'),
        rows: [
          { label: 'keyspace_hits', value: String(run.hits) },
          { label: 'keyspace_misses', value: String(run.misses) },
          { label: L('hit ratio', 'tỉ lệ hit'), value: `${run.hitRatio}%`, changed: !fast },
          { label: L('SELECTs sent to PostgreSQL', 'số SELECT gửi tới PostgreSQL'), value: String(run.misses) },
          { label: L('stale reads', 'lượt đọc cũ'), value: String(run.staleReads), changed: run.staleReads > 0 },
          { label: L('worst staleness', 'chậm nhất so với cơ sở dữ liệu'),value: `${seconds(run.maxStaleMs)} s`, changed: !fresh },
          { label: `TTL ${KEY}`, value: `(integer) ${run.keyTtl}`, changed: !safety },
          { label: L('cached price / committed price', 'giá trong cache / giá đã commit'), value: `${run.finalCached === null ? '(nil)' : run.finalCached} / ${run.finalCommitted}` },
        ],
      },
    ],
  });

  const ok = fresh && fast && safety;
  const code = ok ? 'fresh-and-fast' : !fresh ? 'stale' : !fast ? 'low-hit-ratio' : 'no-ttl';
  return t.build(
    {
      ok,
      code,
      summary: say(
        'Hit ratio {ratio}% · {stale} stale reads · worst staleness {age} s · TTL at the end: {keyTtl}',
        'Tỉ lệ hit {ratio}% · {stale} lượt đọc cũ · chậm nhất {age} giây · TTL lúc kết thúc: {keyTtl}',
        { ratio: decimal(run.hitRatio), stale: run.staleReads, age: decimal(seconds(run.maxStaleMs)), keyTtl: run.keyTtl },
      ),
    },
    {
      hits: run.hits,
      misses: run.misses,
      hitRatio: run.hitRatio,
      staleReads: run.staleReads,
      maxStaleMs: run.maxStaleMs,
      keyTtl: run.keyTtl,
      finalCached: run.finalCached ?? -1,
      finalCommitted: run.finalCommitted,
    },
  );
}

// --- Lab -----------------------------------------------------------------------------------

const STRATEGIES: Invalidation[] = ['ttl-only', 'delete-before-commit', 'delete-after-commit', 'set-after-commit'];

function readConfig(config: LabConfig): { ttl: number; strategy: Invalidation } {
  const ttl = typeof config.ttl === 'number' ? Math.max(0, Math.min(3600, Math.round(config.ttl))) : 600;
  const strategy = STRATEGIES.find((value) => value === config.invalidation) ?? 'ttl-only';
  return { ttl, strategy };
}

export const ttlLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L(
    'Keep PostgreSQL out of the hot path (hit ratio of at least 95%) while a price change reaches shoppers within 5 seconds, and keep a TTL on the key.',
    'Giữ PostgreSQL ngoài đường nóng (tỉ lệ hit tối thiểu 95%) trong khi một lần đổi giá tới tay người mua trong vòng 5 giây, và vẫn giữ TTL cho key.',
  ),
  brief: L(
    'The product API caches `product:42` in Redis with cache-aside. The run lasts ten minutes: one read every 500 ms, a price drop at 01:40, and at 05:40 two operators who save different prices 50 ms apart (operator A’s handler then stalls for 400 ms in a GC pause). Each price change runs in a transaction that stays open for about 0.7 s. Choose the TTL (0 means no expiry) and what the write path does to the cached copy, then compare the hit ratio and the staleness of what shoppers saw.',
    'API sản phẩm cache `product:42` trong Redis theo mẫu cache-aside. Lượt chạy kéo dài mười phút: cứ 500 ms một lượt đọc, một lần giảm giá lúc 01:40, và lúc 05:40 hai nhân viên lưu hai mức giá khác nhau cách nhau 50 ms (handler của nhân viên A sau đó khựng lại 400 ms vì một lần GC). Mỗi lần đổi giá chạy trong một transaction mở khoảng 0,7 giây. Hãy chọn TTL (0 nghĩa là không hết hạn) và việc đường ghi làm với bản sao trong cache, rồi so sánh tỉ lệ hit với độ cũ của dữ liệu người mua đã thấy.',
  ),
  params: [
    {
      id: 'ttl',
      kind: 'number',
      label: L('TTL', 'TTL'),
      help: L('Seconds passed to SETEX. 0 stores the key with plain SET and no expiry.', 'Số giây truyền cho SETEX. 0 nghĩa là lưu key bằng SET thường, không có hạn.'),
      min: 0,
      max: 3600,
      step: 5,
      unit: 's',
      default: 600,
    },
    {
      id: 'invalidation',
      kind: 'select',
      label: L('On a price change, the write path…', 'Khi đổi giá, đường ghi sẽ…'),
      options: [
        { value: 'ttl-only', label: L('does nothing to the cache (TTL only)', 'không làm gì với cache (chỉ dựa vào TTL)') },
        { value: 'delete-before-commit', label: L('DEL the key, then run the transaction', 'DEL key, rồi mới chạy transaction') },
        { value: 'delete-after-commit', label: L('run the transaction, then DEL the key', 'chạy transaction, rồi DEL key') },
        { value: 'set-after-commit', label: L('run the transaction, then SET the new JSON', 'chạy transaction, rồi SET JSON mới') },
      ],
      default: 'ttl-only',
    },
  ],
  simulate(config) {
    const { ttl, strategy } = readConfig(config);
    return cacheTrace(runCache(ttl, strategy));
  },
  evaluate(trace) {
    const facts = trace.facts ?? {};
    const hitRatio = Number(facts.hitRatio ?? 0);
    const maxStale = Number(facts.maxStaleMs ?? Infinity);
    const keyTtl = Number(facts.keyTtl ?? -1);
    return [
      {
        id: 'hit-ratio',
        label: say('Hit ratio of at least {n}%', 'Tỉ lệ hit tối thiểu {n}%', { n: HIT_TARGET }),
        passed: hitRatio >= HIT_TARGET,
        detail: say('{ratio}% ({misses} SELECTs reached PostgreSQL)', '{ratio}% ({misses} câu SELECT tới PostgreSQL)', { ratio: decimal(hitRatio), misses: Number(facts.misses ?? 0) }),
      },
      {
        id: 'fresh',
        label: L('No shopper sees a price more than 5 s after it was replaced', 'Không người mua nào thấy một mức giá quá 5 giây sau khi nó đã bị thay'),
        passed: maxStale <= FRESH_LIMIT_MS,
        detail: say('{n} stale reads, the worst {age} s behind', '{n} lượt đọc cũ, lượt tệ nhất chậm {age} giây', { n: Number(facts.staleReads ?? 0), age: decimal(seconds(maxStale)) }),
      },
      {
        id: 'safety-net',
        label: L('The key still has a TTL (TTL product:42 is not -1)', 'Key vẫn có TTL (TTL product:42 khác -1)'),
        passed: keyTtl !== -1,
        detail: same(`TTL ${KEY} → (integer) ${keyTtl}`),
      },
    ];
  },
};
