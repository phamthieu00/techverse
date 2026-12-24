import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { countStar, eq, groupBy, join, orderBy, rowsPanel, scan, sum, type Row } from '../sql-academy/engine';
import { psql, vnd, type Value } from '../../sim/table';
import { buildDim, END_OF_TIME, sameRows, sqlPacket, total } from './warehouse';

/**
 * Two customers sign up on 14 April and order straight away. Their orders
 * reach the nightly fact load at 01:00; their CRM records reach dim_customer
 * at 02:00 that night and, for a partner sign-up, a night later. Each fix is
 * a different policy for a fact row whose dimension row has not arrived yet,
 * simulated night by night.
 */

export type Variant = 'broken' | 'reschedule' | 'null-key' | 'unknown-member' | 'inferred-new-version' | 'inferred-update';

export const REPORT_DATE = '2026-04-14';

interface CrmCustomer {
  customer_id: number;
  name: string;
  city: string;
  /** When the CRM export carrying this customer lands in staging. */
  arrives: string;
}

/** The two new customers. Khoa signed up through a marketplace partner, whose file comes a day later. */
export const NEWCOMERS: CrmCustomer[] = [
  { customer_id: 6, name: 'Hạnh', city: 'Hải Phòng', arrives: '2026-04-15 02:00' },
  { customer_id: 7, name: 'Khoa', city: 'Cần Thơ', arrives: '2026-04-16 02:00' },
];

interface AppOrder {
  order_id: number;
  customer_id: number;
  amount: number;
  ordered_on: string;
}

export const APP_ORDERS: AppOrder[] = [
  { order_id: 201, customer_id: 2, amount: 350000, ordered_on: '2026-04-14' },
  { order_id: 202, customer_id: 6, amount: 520000, ordered_on: '2026-04-14' },
  { order_id: 203, customer_id: 4, amount: 150000, ordered_on: '2026-04-14' },
  { order_id: 204, customer_id: 7, amount: 680000, ordered_on: '2026-04-14' },
  { order_id: 205, customer_id: 1, amount: 200000, ordered_on: '2026-04-14' },
  { order_id: 206, customer_id: 6, amount: 90000, ordered_on: '2026-04-14' },
  { order_id: 207, customer_id: 3, amount: 130000, ordered_on: '2026-04-15' },
  { order_id: 208, customer_id: 6, amount: 240000, ordered_on: '2026-04-15' },
];

export const UNKNOWN_SK = -1;

type Job = { job: string; target: string; started_at: string; rows_read: number; rows_written: number };
type Event =
  | { type: 'load'; at: string; date: string; orders: AppOrder[]; found: number[]; missing: number[]; written: number }
  | { type: 'sync'; at: string; customer: CrmCustomer; action: 'insert' | 'update-inferred' | 'new-version' };

export interface NightState {
  dim: Row[];
  fact: Row[];
  jobs: Job[];
  events: Event[];
}

const dateOf = (at: string) => at.slice(0, 10);

/** dim_customer as it stands on the morning of 14 April: the shop's five customers (An with two versions) and the unknown member. */
function startingDim(): Row[] {
  const known = buildDim('type2').map((row) => ({ ...row, is_inferred: 'f', dw_loaded_at: `${String(row.valid_from)} 02:00` }));
  return [{ customer_sk: UNKNOWN_SK, customer_id: null, name: 'Unknown', city: 'Unknown', valid_from: '1900-01-01', valid_to: END_OF_TIME, is_current: 't', is_inferred: 'f', dw_loaded_at: '2026-01-01 02:00' }, ...known];
}

/** Two nights of the warehouse schedule, under one policy for missing customers. */
export function runNights(variant: Variant): NightState {
  const dim = startingDim();
  const fact: Row[] = [];
  const jobs: Job[] = [];
  const events: Event[] = [];
  const loadTime = variant === 'reschedule' ? '03:00' : '01:00';
  const nextSk = () => Math.max(...dim.map((row) => Number(row.customer_sk))) + 1;
  const current = (customerId: number) => dim.find((row) => row.customer_id === customerId && row.is_current === 't');

  const load = (at: string, date: string) => {
    const orders = APP_ORDERS.filter((order) => order.ordered_on === date);
    const found: number[] = [];
    const missing: number[] = [];
    let written = 0;
    for (const order of orders) {
      let sk: number | null = current(order.customer_id) ? Number(current(order.customer_id)?.customer_sk) : null;
      if (sk === null) {
        missing.push(order.order_id);
        if (variant === 'broken' || variant === 'reschedule') continue; // INNER JOIN: no dimension row, no fact row
        if (variant === 'unknown-member') sk = UNKNOWN_SK;
        if (variant === 'inferred-new-version' || variant === 'inferred-update') {
          sk = nextSk();
          dim.push({ customer_sk: sk, customer_id: order.customer_id, name: 'Unknown', city: 'Unknown', valid_from: date, valid_to: END_OF_TIME, is_current: 't', is_inferred: 't', dw_loaded_at: at });
        }
      } else {
        found.push(order.order_id);
      }
      fact.push({ order_id: order.order_id, customer_sk: sk, order_date: order.ordered_on, amount: order.amount });
      written += 1;
    }
    jobs.push({ job: 'load_fact_orders', target: date, started_at: at, rows_read: orders.length, rows_written: written });
    events.push({ type: 'load', at, date, orders, found, missing, written });
  };

  const sync = (at: string) => {
    const arriving = NEWCOMERS.filter((customer) => customer.arrives === at);
    for (const customer of arriving) {
      const existing = current(customer.customer_id);
      if (!existing) {
        dim.push({ customer_sk: nextSk(), customer_id: customer.customer_id, name: customer.name, city: customer.city, valid_from: dateOf(at), valid_to: END_OF_TIME, is_current: 't', is_inferred: 'f', dw_loaded_at: at });
        events.push({ type: 'sync', at, customer, action: 'insert' });
      } else if (existing.is_inferred === 't' && variant === 'inferred-update') {
        Object.assign(existing, { name: customer.name, city: customer.city, is_inferred: 'f', dw_loaded_at: at });
        events.push({ type: 'sync', at, customer, action: 'update-inferred' });
      } else {
        // The standard type 2 merge: city differs from the current row, so close it and add a version.
        Object.assign(existing, { valid_to: dateOf(at), is_current: 'f' });
        dim.push({ customer_sk: nextSk(), customer_id: customer.customer_id, name: customer.name, city: customer.city, valid_from: dateOf(at), valid_to: END_OF_TIME, is_current: 't', is_inferred: 'f', dw_loaded_at: at });
        events.push({ type: 'sync', at, customer, action: 'new-version' });
      }
    }
    jobs.push({ job: 'sync_dim_customer', target: dateOf(at), started_at: at, rows_read: arriving.length, rows_written: arriving.length });
  };

  const schedule = [
    { at: `2026-04-15 ${loadTime}`, run: () => load(`2026-04-15 ${loadTime}`, '2026-04-14') },
    { at: '2026-04-15 02:00', run: () => sync('2026-04-15 02:00') },
    { at: `2026-04-16 ${loadTime}`, run: () => load(`2026-04-16 ${loadTime}`, '2026-04-15') },
    { at: '2026-04-16 02:00', run: () => sync('2026-04-16 02:00') },
  ].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
  schedule.forEach((entry) => entry.run());
  return { dim, fact, jobs, events };
}

export const REPORT_COLUMNS = ['d.city', 'orders', 'revenue'];

/** The dashboard query: revenue by city for 14 April. A NULL customer_sk joins nothing. */
export function report(state: NightState): Row[] {
  const facts = scan('f', state.fact.filter((row) => row.order_date === REPORT_DATE));
  const joined = join(facts, scan('d', state.dim), [], (f, d) => eq(d['d.customer_sk'], f['f.customer_sk']), 'inner');
  return orderBy(groupBy(joined, ['d.city'], { orders: countStar, revenue: sum('f.amount') }), 'd.city');
}

/** What the business sees from the app and the CRM directly: each order under its customer's real city. */
export function truth(): Row[] {
  const cityOf = (customerId: number) => {
    const known = buildDim('type2').find((row) => row.customer_id === customerId && row.is_current === 't');
    return String(known?.city ?? NEWCOMERS.find((customer) => customer.customer_id === customerId)?.city);
  };
  const rows = APP_ORDERS.filter((order) => order.ordered_on === REPORT_DATE).map((order) => ({ 'd.city': cityOf(order.customer_id), amount: order.amount }));
  return orderBy(groupBy(rows, ['d.city'], { orders: countStar, revenue: sum('amount') }), 'd.city');
}

export const LEDGER_TOTAL = APP_ORDERS.filter((order) => order.ordered_on === REPORT_DATE).reduce((sumSoFar, order) => sumSoFar + order.amount, 0);

const NODES: TraceNode[] = [
  { id: 'app', kind: 'database', label: L('App orders', 'Đơn hàng từ app'), position: { x: 0, y: 220 } },
  { id: 'crm', kind: 'database', label: L('CRM export', 'Export từ CRM'), position: { x: 0, y: 0 } },
  { id: 'loader', kind: 'process', label: same('load_fact_orders'), position: { x: 260, y: 220 } },
  { id: 'dim', kind: 'storage', label: same('dim_customer'), position: { x: 520, y: 0 } },
  { id: 'fact', kind: 'storage', label: same('fact_orders'), position: { x: 520, y: 220 } },
  { id: 'dashboard', kind: 'client', label: L('Regional dashboard', 'Dashboard theo vùng'), position: { x: 800, y: 110 } },
];

const LINKS: TraceLink[] = [
  { id: 'app-loader', a: 'app', b: 'loader', logical: true },
  { id: 'loader-dim', a: 'loader', b: 'dim', logical: true },
  { id: 'loader-fact', a: 'loader', b: 'fact', logical: true },
  { id: 'crm-dim', a: 'crm', b: 'dim', logical: true },
  { id: 'fact-dashboard', a: 'fact', b: 'dashboard', logical: true },
  { id: 'dim-dashboard', a: 'dim', b: 'dashboard', logical: true },
];

const DIM_COLUMNS = ['customer_sk', 'customer_id', 'name', 'city', 'valid_from', 'valid_to', 'is_current', 'is_inferred'];
const FACT_COLUMNS = ['order_id', 'customer_sk', 'order_date', 'amount'];

const LOAD_SQL: Record<Variant, string> = {
  broken: `INSERT INTO fact_orders (order_id, customer_sk, order_date, amount)
SELECT o.order_id, d.customer_sk, o.ordered_on, o.amount
FROM   staging.orders o
JOIN   dim_customer d ON d.customer_id = o.customer_id AND d.is_current
WHERE  o.ordered_on = '{{ ds }}';`,
  reschedule: `-- schedule moved from 0 1 * * * to 0 3 * * *, after sync_dim_customer
INSERT INTO fact_orders (order_id, customer_sk, order_date, amount)
SELECT o.order_id, d.customer_sk, o.ordered_on, o.amount
FROM   staging.orders o
JOIN   dim_customer d ON d.customer_id = o.customer_id AND d.is_current
WHERE  o.ordered_on = '{{ ds }}';`,
  'null-key': `INSERT INTO fact_orders (order_id, customer_sk, order_date, amount)
SELECT o.order_id, d.customer_sk, o.ordered_on, o.amount
FROM   staging.orders o
LEFT JOIN dim_customer d ON d.customer_id = o.customer_id AND d.is_current
WHERE  o.ordered_on = '{{ ds }}';`,
  'unknown-member': `INSERT INTO fact_orders (order_id, customer_sk, order_date, amount)
SELECT o.order_id, COALESCE(d.customer_sk, ${UNKNOWN_SK}), o.ordered_on, o.amount
FROM   staging.orders o
LEFT JOIN dim_customer d ON d.customer_id = o.customer_id AND d.is_current
WHERE  o.ordered_on = '{{ ds }}';`,
  'inferred-new-version': `-- 1. a placeholder row for every customer_id the dimension has not seen
INSERT INTO dim_customer (customer_id, name, city, valid_from, valid_to, is_current, is_inferred)
SELECT DISTINCT o.customer_id, 'Unknown', 'Unknown', o.ordered_on, DATE '${END_OF_TIME}', true, true
FROM   staging.orders o
WHERE  o.ordered_on = '{{ ds }}'
  AND  NOT EXISTS (SELECT 1 FROM dim_customer d WHERE d.customer_id = o.customer_id);
-- 2. the fact load now always finds a row
-- 3. sync_dim_customer: unchanged type 2 merge (close the row, insert a version)`,
  'inferred-update': `-- 1. a placeholder row for every customer_id the dimension has not seen
INSERT INTO dim_customer (customer_id, name, city, valid_from, valid_to, is_current, is_inferred)
SELECT DISTINCT o.customer_id, 'Unknown', 'Unknown', o.ordered_on, DATE '${END_OF_TIME}', true, true
FROM   staging.orders o
WHERE  o.ordered_on = '{{ ds }}'
  AND  NOT EXISTS (SELECT 1 FROM dim_customer d WHERE d.customer_id = o.customer_id);
-- 2. the fact load now always finds a row
-- 3. sync_dim_customer, before its type 2 merge:
UPDATE dim_customer d
SET    name = s.name, city = s.city, is_inferred = false
FROM   staging.crm_customers s
WHERE  d.customer_id = s.customer_id AND d.is_inferred;`,
};

const names = (ids: number[]) => ids.map(String).join(', ');

function simulate(variant: Variant): Trace {
  const state = runNights(variant);
  const t = traceBuilder({ id: `late-customers-${variant}`, title: L('Revenue by city, 14 April', 'Doanh thu theo thành phố, ngày 14/4'), nodes: NODES, links: LINKS });
  for (const event of state.events) {
    if (event.type === 'load') {
      t.phase({ en: `${event.at}: load ${event.date}`, vi: `${event.at}: nạp ngày ${event.date}` });
      t.hop('app', 'loader', {
        duration: 30,
        title: { en: `${event.orders.length} orders for ${event.date}`, vi: `${event.orders.length} đơn của ngày ${event.date}` },
        detail: L('The app’s orders for the day, already in staging.', 'Các đơn trong ngày từ app, đã nằm sẵn trong staging.'),
        packet: sqlPacket(`load-${event.date}`, LOAD_SQL[variant].replace(/\{\{ ds \}\}/g, event.date)),
      });
      const lost = event.missing.length > 0 && event.written < event.orders.length;
      t.hop('loader', 'dim', {
        status: event.missing.length > 0 ? 'error' : 'delivered',
        duration: 30,
        title: { en: `Lookup: ${event.found.length} found, ${event.missing.length} missing`, vi: `Tra cứu: ${event.found.length} tìm thấy, ${event.missing.length} không có` },
        detail:
          event.missing.length === 0
            ? L('Every customer_id has a current row in dim_customer.', 'Mọi customer_id đều có dòng hiện hành trong dim_customer.')
            : { en: `Orders ${names(event.missing)} belong to customers whose CRM record has not reached the warehouse yet.`, vi: `Các đơn ${names(event.missing)} thuộc về những khách hàng mà bản ghi CRM chưa tới kho dữ liệu.` },
      });
      const fate: LocalizedText =
        variant === 'broken' || variant === 'reschedule'
          ? L('The inner join simply has no row for them. They are not rejected, not logged, not retried: they are gone.', 'Phép inner join đơn giản là không có dòng nào cho chúng. Chúng không bị từ chối, không được ghi log, không được thử lại: chúng biến mất.')
          : variant === 'null-key'
            ? L('They are loaded with `customer_sk = NULL`.', 'Chúng được nạp với `customer_sk = NULL`.')
            : variant === 'unknown-member'
              ? { en: `They are loaded against the unknown member, \`customer_sk = ${UNKNOWN_SK}\`.`, vi: `Chúng được nạp vào thành viên unknown, \`customer_sk = ${UNKNOWN_SK}\`.` }
              : L('An inferred placeholder row is created for each missing customer_id, and the orders point at it.', 'Mỗi customer_id còn thiếu được tạo một dòng giữ chỗ (inferred), và các đơn trỏ vào dòng đó.');
      t.hop('loader', 'fact', {
        status: lost ? 'error' : 'delivered',
        duration: 30,
        title: { en: `INSERT 0 ${event.written}`, vi: `INSERT 0 ${event.written}` },
        detail: event.missing.length === 0 ? L('Every order is loaded.', 'Mọi đơn đều được nạp.') : fate,
        state: [rowsPanel('fact', same('fact_orders'), FACT_COLUMNS, state.fact.filter((row) => row.order_date === event.date), 'fact')],
      });
    } else {
      t.phase({ en: `${event.at}: CRM sync`, vi: `${event.at}: đồng bộ CRM` });
      t.hop('crm', 'dim', {
        duration: 30,
        title: { en: `${event.customer.name} (customer_id ${event.customer.customer_id}) arrives`, vi: `${event.customer.name} (customer_id ${event.customer.customer_id}) tới nơi` },
        detail:
          event.action === 'insert'
            ? { en: `A new customer for the dimension: \`INSERT 0 1\`, ${event.customer.city}. Orders already loaded for this customer are not touched.`, vi: `Một khách hàng mới với dimension: \`INSERT 0 1\`, ${event.customer.city}. Các đơn đã nạp của khách này không được động tới.` }
            : event.action === 'update-inferred'
              ? { en: `The inferred row is completed in place: \`UPDATE 1\`, city = ${event.customer.city}, \`is_inferred = false\`. Its surrogate key does not change, so the facts already pointing at it now read ${event.customer.city}.`, vi: `Dòng inferred được hoàn thiện tại chỗ: \`UPDATE 1\`, city = ${event.customer.city}, \`is_inferred = false\`. Surrogate key của nó không đổi, nên các fact đang trỏ vào nó giờ đọc ra ${event.customer.city}.` }
              : { en: `The type 2 merge sees city change from Unknown to ${event.customer.city}: it closes the placeholder and inserts a new version. The facts already loaded still point at the closed placeholder.`, vi: `Phép merge type 2 thấy city đổi từ Unknown sang ${event.customer.city}: nó đóng dòng giữ chỗ và chèn một phiên bản mới. Các fact đã nạp vẫn trỏ vào dòng giữ chỗ đã đóng.` },
        state: [rowsPanel('dim', same('dim_customer'), DIM_COLUMNS, state.dim.filter((row) => row.customer_id === event.customer.customer_id && String(row.dw_loaded_at) <= event.at), 'dim')],
      });
    }
  }
  const result = report(state);
  const expected = truth();
  const ok = sameRows(result, expected, REPORT_COLUMNS);
  const shown = total(result);
  t.phase(L('16 April, 09:00: the dashboard', 'Ngày 16/4, 09:00: dashboard'));
  t.hop('fact', 'dashboard', { duration: 20, title: L('Revenue by city, 14 April', 'Doanh thu theo thành phố, ngày 14/4'), detail: L('`JOIN dim_customer d ON d.customer_sk = f.customer_sk`, grouped by `d.city`.', '`JOIN dim_customer d ON d.customer_sk = f.customer_sk`, gom nhóm theo `d.city`.') });
  t.local('dashboard', {
    status: ok ? 'success' : 'error',
    duration: 30,
    title: { en: `${vnd(shown)} VND on the dashboard, ${vnd(LEDGER_TOTAL)} VND in the app`, vi: `${vnd(shown)} VND trên dashboard, ${vnd(LEDGER_TOTAL)} VND trong app` },
    detail: ok
      ? L('Every order is there, and each one is under its customer’s real city.', 'Đủ mọi đơn, và đơn nào cũng nằm dưới thành phố thật của khách hàng.')
      : shown !== LEDGER_TOTAL
        ? { en: `${vnd(LEDGER_TOTAL - shown)} VND is missing.`, vi: `Thiếu ${vnd(LEDGER_TOTAL - shown)} VND.` }
        : L('The total is right, but some revenue is under a city that does not exist.', 'Tổng thì đúng, nhưng một phần doanh thu nằm dưới một thành phố không tồn tại.'),
    state: [rowsPanel('report', L('The dashboard', 'Dashboard'), REPORT_COLUMNS, result), rowsPanel('truth', L('App orders and CRM cities', 'Đơn trong app và thành phố trong CRM'), REPORT_COLUMNS, expected)],
  });
  return t.build(
    {
      ok,
      code: ok ? 'reconciled' : shown !== LEDGER_TOTAL ? 'revenue-missing' : 'misattributed',
      summary: ok
        ? { en: `All ${vnd(LEDGER_TOTAL)} VND is on the dashboard, by the right city.`, vi: `Đủ ${vnd(LEDGER_TOTAL)} VND trên dashboard, đúng thành phố.` }
        : { en: `Dashboard ${vnd(shown)} VND, app ${vnd(LEDGER_TOTAL)} VND${shown === LEDGER_TOTAL ? ', but not all of it under a real city' : ''}.`, vi: `Dashboard ${vnd(shown)} VND, app ${vnd(LEDGER_TOTAL)} VND${shown === LEDGER_TOTAL ? ', nhưng không phải tất cả nằm dưới một thành phố thật' : ''}.` },
    },
    { shown, ledger: LEDGER_TOTAL, factRows: state.fact.filter((row) => row.order_date === REPORT_DATE).length, dimRows: state.dim.length },
  );
}

const FEEDBACK: Record<Exclude<Variant, 'broken'>, LocalizedText> = {
  reschedule: L(
    'Hạnh is back, because her record landed at 02:00 and the load now runs at 03:00. Khoa is still missing: the partner file arrives a full day later, and no schedule can run a load after data that has not been sent yet. Ordering jobs narrows the window; it does not close it.',
    'Hạnh đã quay lại, vì bản ghi của cô tới lúc 02:00 và lượt nạp giờ chạy lúc 03:00. Khoa vẫn thiếu: file của đối tác tới trễ cả một ngày, và không lịch chạy nào có thể chạy sau một dữ liệu chưa được gửi. Sắp xếp thứ tự job chỉ thu hẹp khoảng hở; nó không bịt được khoảng hở.',
  ),
  'null-key': L(
    'The three orders are in fact_orders now, but with customer_sk NULL, and NULL = anything is UNKNOWN, so the dashboard’s join drops them exactly as before. A fact foreign key should never be NULL: every BI tool joins on it, and each one would lose these rows.',
    'Ba đơn giờ đã nằm trong fact_orders, nhưng với customer_sk NULL, mà NULL = bất cứ gì đều là UNKNOWN, nên phép join của dashboard loại chúng y như trước. Khoá ngoại của fact không bao giờ nên NULL: mọi công cụ BI đều join qua nó, và công cụ nào cũng sẽ đánh mất các dòng này.',
  ),
  'unknown-member': L(
    'The total is right, which is real progress: no order is lost. But 1,290,000 VND now sits under the city Unknown, and it stays there. When Hạnh and Khoa arrive they get new rows with new surrogate keys, and nothing ever re-points the facts at them. The unknown member is for facts that will never have a customer, not for ones that will.',
    'Tổng đã đúng, và đó là tiến bộ thật: không đơn nào bị mất. Nhưng 1.290.000 VND giờ nằm dưới thành phố Unknown, và cứ nằm đó mãi. Khi Hạnh và Khoa tới, họ nhận dòng mới với surrogate key mới, và chẳng có gì trỏ lại các fact về phía họ. Thành viên unknown dành cho những fact sẽ không bao giờ có khách hàng, chứ không phải cho những fact rồi sẽ có.',
  ),
  'inferred-new-version': L(
    'Close. The placeholders keep every order, but the nightly merge treats the real CRM record as a change of city, from Unknown to Hải Phòng, and adds a type 2 version. The facts keep pointing at the closed placeholder, so the dashboard still says Unknown. A placeholder is not history: nobody ever lived in Unknown, so it must be completed in place, not versioned.',
    'Gần đúng rồi. Các dòng giữ chỗ giữ được mọi đơn, nhưng phép merge hằng đêm coi bản ghi CRM thật là một lần đổi thành phố, từ Unknown sang Hải Phòng, và thêm một phiên bản type 2. Các fact vẫn trỏ vào dòng giữ chỗ đã đóng, nên dashboard vẫn ghi Unknown. Dòng giữ chỗ không phải lịch sử: chưa ai từng sống ở Unknown, nên nó phải được hoàn thiện tại chỗ chứ không được tạo phiên bản mới.',
  ),
  'inferred-update': L(
    'Every order gets a real surrogate key at load time, from a placeholder row created on the spot. When the CRM record arrives, a day or two later, the placeholder is filled in place and keeps its key, so the facts loaded against it are attributed correctly without being touched. The dashboard reconciles city by city.',
    'Mọi đơn đều nhận một surrogate key thật ngay lúc nạp, từ một dòng giữ chỗ được tạo tại chỗ. Khi bản ghi CRM tới, một hay hai ngày sau, dòng giữ chỗ được điền tại chỗ và giữ nguyên khoá, nên các fact đã nạp vào nó được quy đúng thành phố mà không cần động tới chúng. Dashboard khớp từng thành phố.',
  ),
};

const DIAG_STATE = () => runNights('broken');
const table = (columns: string[], rows: Row[]) => psql(columns, rows.map((row) => columns.map((column) => (row[column] ?? null) as Value)));

export const lateCustomerChallenge: ChallengeDefinition = {
  brief: L(
    'The regional dashboard shows far less revenue for 14 April than the app recorded, and two days later it still does. Every job in the nightly run succeeded, there were no errors and no retries. Finance noticed because the whole of Hải Phòng is missing, and a marketplace partner’s sales are missing too.',
    'Dashboard theo vùng cho doanh thu ngày 14/4 thấp hơn hẳn số app ghi nhận, và hai ngày sau vẫn vậy. Mọi job trong lượt chạy hằng đêm đều thành công, không lỗi, không retry. Kế toán phát hiện vì toàn bộ Hải Phòng biến mất, và doanh số từ một đối tác marketplace cũng mất theo.',
  ),
  objective: L(
    'Every order for 14 April reaches the dashboard, and each one shows under its customer’s real city once the CRM record has arrived, however late it arrives.',
    'Mọi đơn của ngày 14/4 đều lên dashboard, và mỗi đơn nằm dưới thành phố thật của khách hàng ngay khi bản ghi CRM tới, dù nó tới trễ đến đâu.',
  ),
  symptom: () => simulate('broken'),
  diagnostics: [
    {
      id: 'dashboard',
      label: L('Run the dashboard query', 'Chạy câu query của dashboard'),
      command: `SELECT d.city, COUNT(*) AS orders, SUM(f.amount) AS revenue FROM fact_orders f JOIN dim_customer d ON d.customer_sk = f.customer_sk WHERE f.order_date = '${REPORT_DATE}' GROUP BY d.city ORDER BY d.city;`,
      run: () => table(['city', 'orders', 'revenue'], report(DIAG_STATE()).map((row) => ({ city: row['d.city'], orders: row.orders, revenue: row.revenue }))),
    },
    {
      id: 'app',
      label: L('The app’s own total', 'Tổng theo chính app'),
      command: `SELECT COUNT(*) AS orders, SUM(amount) AS revenue FROM app.orders WHERE ordered_on = '${REPORT_DATE}';`,
      run: () => psql(['orders', 'revenue'], [[APP_ORDERS.filter((order) => order.ordered_on === REPORT_DATE).length, LEDGER_TOTAL]]),
    },
    {
      id: 'missing',
      label: L('Orders in staging but not in the fact table', 'Đơn có trong staging nhưng không có trong fact'),
      command: `SELECT s.order_id, s.customer_id, s.amount FROM staging.orders s LEFT JOIN fact_orders f ON f.order_id = s.order_id WHERE s.ordered_on = '${REPORT_DATE}' AND f.order_id IS NULL ORDER BY s.order_id;`,
      run: () => {
        const loaded = new Set(DIAG_STATE().fact.map((row) => row.order_id));
        return psql(['order_id', 'customer_id', 'amount'], APP_ORDERS.filter((order) => order.ordered_on === REPORT_DATE && !loaded.has(order.order_id)).map((order) => [order.order_id, order.customer_id, order.amount]));
      },
    },
    {
      id: 'dim',
      label: L('Those customers in dim_customer', 'Các khách hàng đó trong dim_customer'),
      command: `SELECT customer_sk, customer_id, name, city, is_current, dw_loaded_at FROM dim_customer WHERE customer_id IN (${NEWCOMERS.map((customer) => customer.customer_id).join(', ')}) ORDER BY customer_sk;`,
      run: () =>
        table(
          ['customer_sk', 'customer_id', 'name', 'city', 'is_current', 'dw_loaded_at'],
          DIAG_STATE()
            .dim.filter((row) => NEWCOMERS.some((customer) => customer.customer_id === row.customer_id))
            .map((row) => ({ ...row, dw_loaded_at: `${String(row.dw_loaded_at)}:00` })),
        ),
    },
    {
      id: 'jobs',
      label: L('The nightly job history', 'Lịch sử các job hằng đêm'),
      command: "SELECT job, target, started_at, rows_read, rows_written FROM etl.job_runs WHERE started_at >= '2026-04-15' ORDER BY started_at;",
      run: () => table(['job', 'target', 'started_at', 'rows_read', 'rows_written'], DIAG_STATE().jobs.map((job) => ({ ...job, started_at: `${job.started_at}:00` }))),
    },
  ],
  fixes: [
    { id: 'reschedule', label: L('Run `load_fact_orders` at 03:00, after `sync_dim_customer`', 'Chạy `load_fact_orders` lúc 03:00, sau `sync_dim_customer`') },
    { id: 'null-key', label: L('Make the lookup a `LEFT JOIN`, so orders without a customer are still loaded', 'Đổi phép tra cứu thành `LEFT JOIN`, để đơn không có khách hàng vẫn được nạp') },
    { id: 'unknown-member', label: L('`LEFT JOIN` and `COALESCE(d.customer_sk, -1)` to the unknown member', '`LEFT JOIN` và `COALESCE(d.customer_sk, -1)` về thành viên unknown') },
    {
      id: 'inferred-new-version',
      label: L('Insert an inferred placeholder row for each unseen customer_id, and leave the CRM sync as it is', 'Chèn một dòng giữ chỗ (inferred) cho mỗi customer_id chưa thấy, và giữ nguyên bước đồng bộ CRM'),
    },
    {
      id: 'inferred-update',
      label: L('Insert an inferred placeholder row, and have the CRM sync fill inferred rows in place', 'Chèn một dòng giữ chỗ (inferred), và để bước đồng bộ CRM điền dòng inferred tại chỗ'),
      detail: L('`UPDATE dim_customer SET ..., is_inferred = false WHERE is_inferred` before the type 2 merge.', '`UPDATE dim_customer SET ..., is_inferred = false WHERE is_inferred` trước phép merge type 2.'),
    },
  ],
  attempt(fixId) {
    const variant = (fixId in FEEDBACK ? fixId : 'broken') as Variant;
    const trace = simulate(variant);
    return { solved: trace.outcome.ok, trace, feedback: variant === 'broken' ? L('Nothing changed.', 'Không có gì thay đổi.') : FEEDBACK[variant] };
  },
  hints: [
    L('Compare the orders the app recorded with the orders in fact_orders. Which ones are missing, and what do their customers have in common?', 'Hãy so các đơn app ghi nhận với các đơn trong fact_orders. Đơn nào bị thiếu, và khách hàng của chúng có điểm gì chung?'),
    L('Look at when those customers reached dim_customer, and when the fact load ran. An inner join to a row that does not exist yet produces no row at all.', 'Hãy xem các khách hàng đó tới dim_customer lúc nào, và lượt nạp fact chạy lúc nào. Inner join với một dòng chưa tồn tại thì không sinh ra dòng nào cả.'),
    L('You cannot wait for the customer, and you cannot leave the key empty. Give the order a real key now, and make sure the customer’s real details land on that same key later.', 'Bạn không thể chờ khách hàng, cũng không thể để trống khoá. Hãy cho đơn một khoá thật ngay bây giờ, và bảo đảm thông tin thật của khách hàng sau này rơi đúng vào chính khoá đó.'),
  ],
  solution: L(
    'This is a late-arriving dimension: the fact (an order) reaches the warehouse before its dimension row (the customer). Hạnh’s CRM record lands an hour after the 01:00 fact load, and Khoa’s, from a partner file, a day later. The load resolves surrogate keys with an inner join, so their orders produce no rows and the job reports success with `INSERT 0 3`. Reordering jobs only helps when the delay is predictable; a NULL key is dropped again by every join; the unknown member keeps the money but never gives it back to a city. The standard answer, described by Kimball as an inferred member, is to insert a placeholder row with the natural key as soon as a fact needs it, flagged `is_inferred`, and to complete that row in place, keeping its surrogate key, when the real record arrives. Only after that first fill do later changes become type 2 versions. Two habits catch this class of bug early: reconcile fact row counts against the source every night, and alert on rows written below rows read.',
    'Đây là một late-arriving dimension: fact (một đơn hàng) tới kho dữ liệu trước dòng dimension của nó (khách hàng). Bản ghi CRM của Hạnh tới sau lượt nạp fact lúc 01:00 một tiếng, còn của Khoa, từ file đối tác, thì trễ một ngày. Lượt nạp tra surrogate key bằng inner join, nên đơn của họ không sinh ra dòng nào và job báo thành công với `INSERT 0 3`. Đổi thứ tự job chỉ có ích khi độ trễ đoán trước được; khoá NULL lại bị mọi phép join loại bỏ; thành viên unknown giữ được tiền nhưng không bao giờ trả nó về cho một thành phố. Cách làm chuẩn, mà Kimball gọi là inferred member, là chèn một dòng giữ chỗ với natural key ngay khi có fact cần tới, gắn cờ `is_inferred`, rồi hoàn thiện chính dòng đó tại chỗ, giữ nguyên surrogate key, khi bản ghi thật tới. Chỉ sau lần điền đầu tiên ấy, các thay đổi về sau mới trở thành phiên bản type 2. Hai thói quen giúp bắt sớm loại lỗi này: đối soát số dòng fact với nguồn mỗi đêm, và cảnh báo khi số dòng ghi ít hơn số dòng đọc.',
  ),
};
