import { L, same } from '@techverse/i18n';
import { traceBuilder, type LabCheckResult, type LabConfig, type LabDefinition, type StatePanel, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { digits, say } from '../../text';
import { hexId, seeded } from '../redis-depot/redis';

/**
 * Lab: the contract of `GET /v1/orders`. A partner's nightly job walks all
 * pages while the shop keeps selling: between two pages new orders arrive and
 * now and then one is deleted. Bulk imports give dozens of orders the very
 * same `created_at`, so a cursor made of the timestamp alone is ambiguous.
 *
 * Simplified: the database reads exactly the rows a page needs (plus the
 * rows an OFFSET skips and the rows a count visits), and every order is the
 * same size in JSON.
 */

interface Row {
  id: string;
  /** Seconds; larger is newer. */
  createdAt: number;
}

export interface PagingSetup {
  style: 'offset' | 'cursor';
  sort: 'created_at' | 'created_at_id' | 'id';
  inclusive: boolean;
  pageSize: number;
  total: boolean;
}

export const ORDERS = 2_400;
const IMPORT_EVERY = 97;
const IMPORT_SIZE = 45;
const NEW_PER_PAGE = 2;
const DELETE_EVERY = 3;
const ROW_KB = 1.1;
export const LIMITS = { reads: 12_000, requests: 30, kb: 256 };
/** The job gives up here. */
const REQUEST_CAP = 150;

function initialRows(): Row[] {
  const random = seeded(9_457);
  const rows: Row[] = [];
  let clock = 1_000_000;
  for (let i = 0; i < ORDERS; i += 1) {
    if (i % IMPORT_EVERY >= IMPORT_SIZE) clock += 1 + Math.floor(random() * 40);
    else if (i % IMPORT_EVERY === 0) clock += 5;
    rows.push({ id: hexId(random, 8), createdAt: clock });
  }
  return rows;
}

const newestFirst = (a: Row, b: Row) => b.createdAt - a.createdAt || (a.id < b.id ? 1 : -1);
const byId = (a: Row, b: Row) => (a.id < b.id ? 1 : -1);

interface Page {
  rows: Row[];
  read: number;
  repeated: number;
  /** Rows that this page should have continued with and never will. */
  skipped: number;
}

export interface PagingRun {
  pages: Page[];
  missing: number;
  repeated: number;
  reads: number;
  sorted: boolean;
  stuck: boolean;
}

export function runExport(setup: PagingSetup): PagingRun {
  const table = initialRows();
  const start = table.map((row) => row.id);
  const deleted = new Set<string>();
  const seen = new Map<string, number>();
  const order = setup.sort === 'id' ? byId : newestFirst;
  const random = seeded(77);
  const pages: Page[] = [];
  let last: Row | undefined;
  let reads = 0;
  let stuck = false;
  let previousMissing = 0;
  const flat: Row[] = [];

  for (;;) {
    const sorted = [...table].sort(order);
    const from = setup.style === 'offset' ? pages.length * setup.pageSize : 0;
    const cursor = last;
    const candidates =
      setup.style === 'offset' || cursor === undefined
        ? sorted.slice(from)
        : sorted.filter((row) => {
            if (setup.sort === 'created_at') return setup.inclusive ? row.createdAt <= cursor.createdAt : row.createdAt < cursor.createdAt;
            const diff = order(cursor, row);
            return row.id === cursor.id ? setup.inclusive : diff < 0;
          });
    const rows = candidates.slice(0, setup.pageSize);
    const read = from + rows.length + (setup.total ? table.length : 0);
    reads += read;
    const repeated = rows.filter((row) => seen.has(row.id)).length;
    rows.forEach((row) => seen.set(row.id, (seen.get(row.id) ?? 0) + 1));
    flat.push(...rows);

    // What lies before the end of this page and was never delivered is lost for good.
    const end = rows[rows.length - 1];
    const wanted = new Set(start);
    const missing = end ? sorted.filter((row) => wanted.has(row.id) && order(row, end) < 0 && !seen.has(row.id)).length : previousMissing;
    pages.push({ rows, read, repeated, skipped: Math.max(0, missing - previousMissing) });
    previousMissing = Math.max(previousMissing, missing);

    if (rows.length < setup.pageSize) break;
    if (cursor && end && end.id === cursor.id && repeated === rows.length) {
      stuck = true;
      break;
    }
    if (pages.length >= REQUEST_CAP) {
      stuck = true;
      break;
    }
    last = end;

    // The shop does not stand still between two requests.
    const newest = Math.max(...table.map((row) => row.createdAt));
    for (let i = 1; i <= NEW_PER_PAGE; i += 1) table.push({ id: hexId(random, 8), createdAt: newest + i * 7 });
    if (pages.length % DELETE_EVERY === 0) {
      const victim = [...table].sort(newestFirst)[NEW_PER_PAGE * pages.length + 3];
      if (victim) {
        deleted.add(victim.id);
        table.splice(table.indexOf(victim), 1);
      }
    }
  }

  const missing = start.filter((id) => !seen.has(id) && !deleted.has(id)).length;
  const repeated = [...seen.values()].reduce((sum, count) => sum + count - 1, 0);
  const inOrder = flat.every((row, index) => index === 0 || row.createdAt <= (flat[index - 1]?.createdAt ?? row.createdAt));
  return { pages, missing, repeated, reads, sorted: inOrder, stuck };
}

const NODES: TraceNode[] = [
  { id: 'job', kind: 'process', label: L('Partner export job', 'Job export của đối tác'), caption: L('runs at 02:00', 'chạy lúc 02:00'), position: { x: 0, y: 80 } },
  { id: 'api', kind: 'server', label: L('Orders API', 'API đơn hàng'), caption: 'GET /v1/orders', position: { x: 320, y: 80 } },
  { id: 'db', kind: 'database', label: same('PostgreSQL'), caption: L('orders of one partner', 'đơn hàng của một đối tác'), position: { x: 640, y: 80 } },
];
const LINKS: TraceLink[] = [
  { id: 'job-api', a: 'job', b: 'api', label: 'HTTPS' },
  { id: 'api-db', a: 'api', b: 'db', label: 'SQL' },
];

function sql(setup: PagingSetup, index: number, cursor: Row | undefined): string {
  const columns = setup.sort === 'created_at' ? 'created_at' : setup.sort === 'id' ? 'id' : 'created_at, id';
  const sort = columns.split(', ').map((column) => `${column} DESC`).join(', ');
  if (setup.style === 'offset') return `… ORDER BY ${sort} LIMIT ${setup.pageSize} OFFSET ${index * setup.pageSize}`;
  if (!cursor) return `… ORDER BY ${sort} LIMIT ${setup.pageSize}`;
  const op = setup.inclusive ? '<=' : '<';
  const value = setup.sort === 'created_at' ? `${cursor.createdAt}` : setup.sort === 'id' ? `'${cursor.id}'` : `(${cursor.createdAt}, '${cursor.id}')`;
  return `… WHERE ${columns.includes(',') ? `(${columns})` : columns} ${op} ${value} ORDER BY ${sort} LIMIT ${setup.pageSize}`;
}

function rowsPanel(page: Page): StatePanel {
  const edge = page.rows.length > 4 ? [...page.rows.slice(0, 2), undefined, ...page.rows.slice(-2)] : page.rows;
  return { id: 'page', nodeId: 'job', title: L('First and last rows of the page', 'Các dòng đầu và cuối trang'), columns: ['id', 'created_at'], rows: edge.map((row) => (row ? [row.id, String(row.createdAt)] : ['…', '…'])) };
}

function read(config: LabConfig): PagingSetup {
  const size = typeof config.pageSize === 'number' ? Math.round(config.pageSize) : 20;
  return {
    style: config.style === 'cursor' ? 'cursor' : 'offset',
    sort: config.sort === 'created_at_id' || config.sort === 'id' ? config.sort : 'created_at',
    inclusive: config.compare === 'inclusive',
    pageSize: Math.min(500, Math.max(10, size)),
    total: config.total === true,
  };
}

export const pagingLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L(
    `The job receives every one of the ${ORDERS} orders that existed when it started exactly once, newest first, within ${LIMITS.requests} requests, ${LIMITS.kb} KB per page and ${LIMITS.reads.toLocaleString('en-US')} rows read.`,
    `Job nhận đủ ${ORDERS} đơn hàng đã có lúc nó bắt đầu, mỗi đơn đúng một lần, mới nhất trước, trong tối đa ${LIMITS.requests} request, ${LIMITS.kb} KB mỗi trang và ${LIMITS.reads.toLocaleString('de-DE')} dòng phải đọc.`,
  ),
  brief: L(
    `A partner copies its orders every night through \`GET /v1/orders\`. The shop never sleeps: between two requests ${NEW_PER_PAGE} new orders arrive, and after every third one an order near the top is deleted. Some orders come from bulk imports, and ${IMPORT_SIZE} of them then share one \`created_at\`. One order is about ${ROW_KB} KB of JSON. The partner’s plan allows ${LIMITS.requests} requests per run, the gateway cuts responses above ${LIMITS.kb} KB, and the database team grants ${LIMITS.reads.toLocaleString('en-US')} rows read per run. Decide how the endpoint pages. "Inclusive" and "strict" only matter for a cursor: they decide whether the next page starts at the last row already delivered or after it.`,
    `Mỗi đêm một đối tác chép đơn hàng của mình qua \`GET /v1/orders\`. Cửa hàng không bao giờ ngủ: giữa hai request có ${NEW_PER_PAGE} đơn mới, và cứ sau ba request thì một đơn ở gần đầu danh sách bị xoá. Một số đơn đến từ các đợt nhập hàng loạt, và ${IMPORT_SIZE} đơn khi đó có chung một \`created_at\`. Mỗi đơn khoảng 1,1 KB JSON. Gói của đối tác cho ${LIMITS.requests} request mỗi lần chạy, gateway cắt phản hồi quá ${LIMITS.kb} KB, và đội cơ sở dữ liệu cho phép đọc ${LIMITS.reads.toLocaleString('de-DE')} dòng mỗi lần chạy. Hãy quyết định endpoint chia trang ra sao. "Tính cả" hay "chặt" chỉ có ý nghĩa với cursor: chúng quyết định trang sau bắt đầu ở chính dòng cuối đã giao hay ở ngay sau nó.`,
  ),
  params: [
    { id: 'style', kind: 'select', label: L('Pagination style', 'Kiểu chia trang'), options: [{ value: 'offset', label: L('offset: `?page=7`', 'offset: `?page=7`') }, { value: 'cursor', label: L('cursor: `?after=…`', 'cursor: `?after=…`') }], default: 'offset' },
    {
      id: 'sort',
      kind: 'select',
      label: L('Sort key', 'Khoá sắp xếp'),
      options: [
        { value: 'created_at', label: same('created_at DESC') },
        { value: 'created_at_id', label: same('created_at DESC, id DESC') },
        { value: 'id', label: L('id DESC (random UUIDs)', 'id DESC (UUID ngẫu nhiên)') },
      ],
      default: 'created_at',
    },
    { id: 'compare', kind: 'select', label: L('Cursor comparison', 'Phép so sánh với cursor'), options: [{ value: 'strict', label: L('strict: `<` the last row', 'chặt: `<` dòng cuối') }, { value: 'inclusive', label: L('inclusive: `<=` the last row', 'tính cả: `<=` dòng cuối') }], default: 'strict' },
    { id: 'pageSize', kind: 'number', label: L('Orders per page', 'Số đơn mỗi trang'), min: 10, max: 500, step: 10, default: 20 },
    { id: 'total', kind: 'toggle', label: L('Return the exact total with every page', 'Trả về tổng số chính xác ở mỗi trang'), default: true },
  ],
  simulate(config): Trace {
    const setup = read(config);
    const run = runExport(setup);
    const kb = Math.round(setup.pageSize * ROW_KB);
    const t = traceBuilder({ id: 'backend-api-paging-lab', title: L('One nightly export', 'Một lần export hằng đêm'), nodes: NODES, links: LINKS, lanes: NODES.map((node) => node.id) });
    const show = (index: number) => {
      const page = run.pages[index];
      if (!page) return;
      const cursor = run.pages[index - 1]?.rows.at(-1);
      t.phase(say('Request {n}', 'Request {n}', { n: index + 1 }));
      const param = setup.style === 'offset' ? `page=${index + 1}` : cursor ? 'after=…' : 'first page';
      t.hop('job', 'api', { title: same(`GET /v1/orders?limit=${setup.pageSize}${param === 'first page' ? '' : `&${param}`}`), detail: index === 0 ? L('The job asks for the first page.', 'Job xin trang đầu tiên.') : L('Since the last page, new orders have arrived.', 'Từ trang trước tới giờ, đã có đơn hàng mới.') });
      t.hop('api', 'db', {
        title: L('Query one page', 'Truy vấn một trang'),
        detail: say('`{q}`. The database reads {r} rows for it.', '`{q}`. Cơ sở dữ liệu đọc {r} dòng cho câu này.', { q: sql(setup, index, cursor), r: digits(page.read) }),
      });
      const bad = page.repeated > 0 || page.skipped > 0;
      t.hop('api', 'job', {
        status: bad ? 'error' : 'success',
        title: say('200 OK, {n} orders', '200 OK, {n} đơn hàng', { n: page.rows.length }),
        detail: bad
          ? say('{r} of them were on an earlier page already, and {s} orders have been jumped over for good.', '{r} đơn trong số đó đã có ở trang trước, và {s} đơn bị nhảy qua vĩnh viễn.', { r: page.repeated, s: page.skipped })
          : L('Every order on this page is new to the job.', 'Mọi đơn trong trang này đều mới với job.'),
        state: [rowsPanel(page)],
      });
    };
    show(0);
    show(1);
    const trouble = run.pages.findIndex((page, index) => index > 1 && (page.repeated > 0 || page.skipped > 0));
    if (trouble > 1) show(trouble);
    const lastIndex = run.pages.length - 1;
    if (lastIndex > 1 && lastIndex !== trouble) show(lastIndex);

    const facts = { missing: run.missing, repeated: run.repeated, reads: run.reads, requests: run.pages.length, kb, sorted: run.sorted, stuck: run.stuck };
    const ok = !run.stuck && run.missing === 0 && run.repeated === 0 && run.sorted && run.reads <= LIMITS.reads && run.pages.length <= LIMITS.requests && kb <= LIMITS.kb;
    const exact = run.missing === 0 && run.repeated === 0 && !run.stuck;
    const summary = run.stuck
      ? L('The cursor no longer moves: the page is full of rows with the same timestamp, and the job receives it again and again.', 'Cursor không còn nhích được: cả trang toàn dòng cùng timestamp, và job nhận lại nó mãi.')
      : say('{m} orders missing, {r} repeated, {q} requests, {d} rows read.', 'Thiếu {m} đơn, lặp {r} đơn, {q} request, đọc {d} dòng.', { m: run.missing, r: run.repeated, q: run.pages.length, d: digits(run.reads) });
    t.phase(L('Result', 'Kết quả'));
    t.local('job', { status: ok ? 'success' : 'error', title: L('Compare the copy with the source', 'Đối chiếu bản sao với nguồn'), detail: summary });
    return t.build({ ok, code: ok ? 'complete' : run.stuck ? 'stuck' : exact ? 'too-expensive' : 'inconsistent', summary }, facts);
  },
  evaluate(trace): LabCheckResult[] {
    const facts = trace.facts ?? {};
    const num = (id: string) => Number(facts[id] ?? 0);
    const done = facts.stuck !== true;
    return [
      { id: 'none-missing', label: L('No order is missing from the copy', 'Bản sao không thiếu đơn nào'), passed: done && num('missing') === 0, detail: say('{n} missing', 'thiếu {n}', { n: num('missing') }) },
      { id: 'none-repeated', label: L('No order is delivered twice', 'Không đơn nào được giao hai lần'), passed: done && num('repeated') === 0, detail: say('{n} repeated', 'lặp {n}', { n: num('repeated') }) },
      { id: 'newest-first', label: L('Orders arrive newest first', 'Đơn hàng đến theo thứ tự mới nhất trước'), passed: facts.sorted === true },
      { id: 'reads', label: say('At most {n} rows read in the database', 'Cơ sở dữ liệu đọc tối đa {n} dòng', { n: digits(LIMITS.reads) }), passed: num('reads') <= LIMITS.reads, detail: say('{n} rows', '{n} dòng', { n: digits(num('reads')) }) },
      { id: 'requests', label: say('At most {n} requests', 'Tối đa {n} request', { n: LIMITS.requests }), passed: done && num('requests') <= LIMITS.requests, detail: say('{n} requests', '{n} request', { n: num('requests') }) },
      { id: 'size', label: say('No page above {n} KB', 'Không trang nào quá {n} KB', { n: LIMITS.kb }), passed: num('kb') <= LIMITS.kb, detail: say('about {n} KB', 'khoảng {n} KB', { n: num('kb') }) },
    ];
  },
};
