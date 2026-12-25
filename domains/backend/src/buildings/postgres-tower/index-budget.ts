import { L, same } from '@techverse/i18n';
import { traceBuilder, type LabCheckResult, type LabConfig, type LabDefinition, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { digits, say } from '../../text';
import { candidatesPanel } from './index-paths';
import { definition, entriesByIndex, entriesPerOrder, explain, pathName, plan, PRIMARY_KEY, QUERIES, ROWS, terminal, type Index, type Query } from './planner';

/**
 * Lab: choose the indexes of `orders` for three queries, within a budget for
 * the writes that every index adds, and build them without stopping the shop.
 */

export const LIMITS = { history: 600, queue: 100, lookup: 20, entries: 14 };
/** Rows per second one index build gets through in this model. */
const BUILD_ROWS_PER_SECOND = 1_000_000;

const HISTORY: Record<string, Index> = {
  customer: { name: 'orders_customer_idx', keys: ['customer_id'] },
  created_customer: { name: 'orders_created_customer_idx', keys: ['created_at', 'customer_id'] },
  customer_created: { name: 'orders_customer_created_idx', keys: ['customer_id', 'created_at'] },
  covering: { name: 'orders_customer_created_incl_idx', keys: ['customer_id', 'created_at'], include: ['total_cents'] },
};
const QUEUE: Record<string, Index> = {
  status: { name: 'orders_status_idx', keys: ['status'] },
  status_created: { name: 'orders_status_created_idx', keys: ['status', 'created_at'] },
  partial: { name: 'orders_pending_idx', keys: ['created_at'], pendingOnly: true },
};
const LOOKUP: Record<string, Index> = {
  email: { name: 'orders_email_idx', keys: ['email'] },
  lower_email: { name: 'orders_lower_email_idx', keys: ['lower(email)'] },
};
const ATTRIBUTES: Index = { name: 'orders_attributes_idx', keys: ['attributes'], gin: true };

const NODES: TraceNode[] = [
  { id: 'dba', kind: 'user', label: L('You', 'Bạn'), caption: 'psql', position: { x: 0, y: 0 } },
  { id: 'app', kind: 'client', label: L('Orders API', 'API đơn hàng'), caption: L('2,000 writes a second', '2.000 lượt ghi mỗi giây'), position: { x: 0, y: 200 } },
  { id: 'postgres', kind: 'database', label: same('PostgreSQL 18'), caption: L('orders: 12 million rows', 'orders: 12 triệu dòng'), position: { x: 380, y: 100 } },
];
const LINKS: TraceLink[] = [
  { id: 'dba-pg', a: 'dba', b: 'postgres', label: 'DDL' },
  { id: 'app-pg', a: 'app', b: 'postgres', label: 'SQL' },
];

function chosenIndexes(config: LabConfig): Index[] {
  const picks = [HISTORY[String(config.history)], QUEUE[String(config.queue)], LOOKUP[String(config.lookup)], config.gin === true ? ATTRIBUTES : undefined];
  return picks.filter((index): index is Index => index !== undefined);
}

export const indexBudgetLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L(
    `The history reads at most ${LIMITS.history} pages, the packing queue ${LIMITS.queue} and the email lookup ${LIMITS.lookup}. One order writes at most ${LIMITS.entries} index entries in its life, and writes never stop while the indexes are built.`,
    `Lịch sử đọc tối đa ${LIMITS.history} trang, hàng đợi đóng gói ${LIMITS.queue} và tra cứu email ${LIMITS.lookup}. Một đơn hàng ghi tối đa ${LIMITS.entries} mục index trong cả vòng đời, và việc ghi không bao giờ dừng khi đang tạo index.`,
  ),
  brief: L(
    'The table `orders` has 12 million rows and only its primary key. Three queries hurt. **History**: the orders of one wholesale customer (6,000 in total) from the last 90 days. **Queue**: the 50 oldest orders with `status = \'pending\'`, one order in a thousand, polled all day. **Lookup**: guest orders by `lower(email)`. Each order is inserted as `pending` and then updated three times until it is `delivered`. As soon as any index refers to `status`, those updates can no longer be HOT, and each of them writes a new entry into every ordinary index. Pick the indexes and how to build them.',
    'Bảng `orders` có 12 triệu dòng và chỉ có primary key. Ba câu truy vấn đang gây khổ. **Lịch sử**: đơn hàng của một khách sỉ (tổng cộng 6.000 đơn) trong 90 ngày gần nhất. **Hàng đợi**: 50 đơn cũ nhất có `status = \'pending\'`, một phần nghìn số đơn, được hỏi suốt ngày. **Tra cứu**: đơn của khách vãng lai theo `lower(email)`. Mỗi đơn được insert ở trạng thái `pending` rồi update ba lần cho tới khi `delivered`. Chỉ cần một index bất kỳ nhắc tới `status`, các update đó không còn là HOT được nữa, và mỗi lần đều ghi một mục mới vào mọi index thông thường. Hãy chọn các index và cách tạo chúng.',
  ),
  params: [
    {
      id: 'history',
      kind: 'select',
      label: L('Index for the history', 'Index cho lịch sử'),
      options: [
        { value: 'none', label: L('none', 'không có') },
        { value: 'customer', label: same('(customer_id)') },
        { value: 'created_customer', label: same('(created_at, customer_id)') },
        { value: 'customer_created', label: same('(customer_id, created_at)') },
        { value: 'covering', label: same('(customer_id, created_at) INCLUDE (total_cents)') },
      ],
      default: 'customer',
    },
    {
      id: 'queue',
      kind: 'select',
      label: L('Index for the queue', 'Index cho hàng đợi'),
      options: [
        { value: 'none', label: L('none', 'không có') },
        { value: 'status', label: same('(status)') },
        { value: 'status_created', label: same('(status, created_at)') },
        { value: 'partial', label: same("(created_at) WHERE status = 'pending'") },
      ],
      default: 'status',
    },
    { id: 'lookup', kind: 'select', label: L('Index for the lookup', 'Index cho tra cứu'), options: [{ value: 'none', label: L('none', 'không có') }, { value: 'email', label: same('(email)') }, { value: 'lower_email', label: same('(lower(email))') }], default: 'email' },
    { id: 'gin', kind: 'toggle', label: L('Also a GIN index on `attributes`, in case someone needs it', 'Thêm index GIN trên `attributes`, phòng khi có người cần'), default: true },
    { id: 'build', kind: 'select', label: L('How to build', 'Cách tạo'), options: [{ value: 'plain', label: same('CREATE INDEX') }, { value: 'concurrently', label: same('CREATE INDEX CONCURRENTLY') }], default: 'plain' },
  ],
  simulate(config): Trace {
    const added = chosenIndexes(config);
    const indexes = [PRIMARY_KEY, ...added];
    const concurrently = config.build === 'concurrently';
    const buildSeconds = (added.length * ROWS) / BUILD_ROWS_PER_SECOND;
    const blocked = concurrently ? 0 : buildSeconds;
    const t = traceBuilder({ id: 'backend-pg-index-budget', title: L('Indexes for three queries', 'Index cho ba câu truy vấn'), nodes: NODES, links: LINKS, lanes: ['dba', 'app', 'postgres'] });
    t.phase(L('Build', 'Tạo index'));
    t.hop('dba', 'postgres', {
      status: blocked > 0 ? 'error' : 'delivered',
      duration: 1 + buildSeconds * (concurrently ? 2_000 : 1_000),
      title: say('Create {n} indexes', 'Tạo {n} index', { n: added.length }),
      detail:
        added.length === 0
          ? L('Nothing to build. The table keeps its primary key only.', 'Không có gì để tạo. Bảng chỉ giữ primary key.')
          : concurrently
            ? say('Two scans per index, about {s} s in this model. Reads and writes go on meanwhile.', 'Mỗi index quét hai lượt, khoảng {s} giây trong mô hình này. Đọc và ghi vẫn tiếp tục trong lúc đó.', { s: buildSeconds * 2 })
            : say('Each build holds a `SHARE` lock on the table: reads continue, every write waits, {s} s in total.', 'Mỗi lần tạo giữ lock `SHARE` trên bảng: đọc vẫn chạy, mọi lượt ghi phải chờ, tổng cộng {s} giây.', { s: buildSeconds }),
      state: [terminal('ddl', 'postgres', 'DDL', added.length ? added.map((index) => definition(index, concurrently)) : ['-- none'])],
    });

    const pages: Record<string, number> = {};
    const run = (query: Query, id: 'history' | 'queue' | 'lookup', label: ReturnType<typeof L>) => {
      const result = plan(query, indexes);
      pages[id] = result.pages;
      const ok = result.pages <= LIMITS[id];
      t.phase(label);
      t.hop('app', 'postgres', { title: L('Run the query', 'Chạy câu truy vấn'), detail: same(`\`${query.sql.join('')}\``), state: [{ ...candidatesPanel(result), nodeId: 'postgres' }] });
      t.hop('postgres', 'app', {
        status: ok ? 'success' : 'error',
        duration: Math.max(1, Math.round(result.ms)),
        title: say('{p} pages with {plan}', '{p} trang với {plan}', { p: digits(result.pages), plan: pathName(result.chosen) }),
        detail: say('{e} index entries and {r} table rows were read for {n} rows of result. Budget: {b} pages.', 'Đã đọc {e} mục index và {r} dòng của bảng cho {n} dòng kết quả. Ngân sách: {b} trang.', { e: digits(result.chosen.entries), r: digits(result.chosen.fetched), n: digits(result.chosen.rows), b: LIMITS[id] }),
        state: [terminal(`explain-${id}`, 'postgres', 'EXPLAIN (ANALYZE, BUFFERS) …', explain(query, result))],
      });
    };
    run(QUERIES.history, 'history', L('History', 'Lịch sử'));
    run(QUERIES.queue, 'queue', L('Queue', 'Hàng đợi'));
    run(QUERIES.lookup, 'lookup', L('Lookup', 'Tra cứu'));

    const entries = entriesPerOrder(indexes);
    const cheap = entries <= LIMITS.entries;
    t.phase(L('Writes', 'Ghi'));
    t.hop('app', 'postgres', {
      status: cheap ? 'success' : 'error',
      title: say('One order, {n} index entries', 'Một đơn hàng, {n} mục index', { n: entries }),
      detail: L('One INSERT and three status updates. Every entry is also written to the WAL, sent to the replicas and cleaned up by VACUUM later.', 'Một INSERT và ba lần update trạng thái. Mỗi mục còn được ghi vào WAL, gửi tới các replica và để VACUUM dọn về sau.'),
      state: [{ id: 'writes', nodeId: 'postgres', title: L('Index entries per order', 'Số mục index cho mỗi đơn'), columns: ['index', L('entries', 'số mục')], rows: entriesByIndex(indexes).map((count, index) => [indexes[index]?.name ?? '', String(count)]) }],
    });

    const ok = (pages.history ?? 0) <= LIMITS.history && (pages.queue ?? 0) <= LIMITS.queue && (pages.lookup ?? 0) <= LIMITS.lookup && cheap && blocked === 0;
    const summary = say('History {h} pages, queue {q}, lookup {l}; {e} index entries per order; writes blocked for {b} s.', 'Lịch sử {h} trang, hàng đợi {q}, tra cứu {l}; {e} mục index mỗi đơn; việc ghi bị chặn {b} giây.', {
      h: digits(pages.history ?? 0),
      q: digits(pages.queue ?? 0),
      l: digits(pages.lookup ?? 0),
      e: entries,
      b: blocked,
    });
    t.phase(L('Result', 'Kết quả'));
    t.local('postgres', { status: ok ? 'success' : 'error', title: L('Within budget?', 'Có trong ngân sách không?'), detail: summary });
    return t.build({ ok, code: ok ? 'within-budget' : 'over-budget', summary }, { history: pages.history ?? 0, queue: pages.queue ?? 0, lookup: pages.lookup ?? 0, entries, blocked });
  },
  evaluate(trace): LabCheckResult[] {
    const num = (id: string) => Number(trace.facts?.[id] ?? 0);
    const pages = (id: 'history' | 'queue' | 'lookup', label: ReturnType<typeof L>): LabCheckResult => ({ id, label, passed: num(id) <= LIMITS[id], detail: say('{n} pages', '{n} trang', { n: digits(num(id)) }) });
    return [
      pages('history', say('History: at most {n} pages', 'Lịch sử: tối đa {n} trang', { n: LIMITS.history })),
      pages('queue', say('Queue: at most {n} pages', 'Hàng đợi: tối đa {n} trang', { n: LIMITS.queue })),
      pages('lookup', say('Lookup: at most {n} pages', 'Tra cứu: tối đa {n} trang', { n: LIMITS.lookup })),
      { id: 'writes', label: say('At most {n} index entries per order', 'Tối đa {n} mục index cho mỗi đơn', { n: LIMITS.entries }), passed: num('entries') <= LIMITS.entries, detail: say('{n} entries', '{n} mục', { n: num('entries') }) },
      { id: 'online', label: L('Writes continue while the indexes are built', 'Việc ghi vẫn tiếp tục khi đang tạo index'), passed: num('blocked') === 0, detail: say('{n} s blocked', 'bị chặn {n} giây', { n: num('blocked') }) },
    ];
  },
};
