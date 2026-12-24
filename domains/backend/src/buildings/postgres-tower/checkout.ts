import { L, type LocalizedText } from '@techverse/i18n';
import type { LabConfig, LabDefinition, Trace } from '@techverse/lab-engine';
import { join, say } from '../../text';
import { runEngine, type EngineRun, type Isolation, type Op, type Program } from './engine';
import { ISOLATION_NAME, renderRun } from './trace';

/**
 * Checkouts racing for the last units of product 42. Each buyer's handler
 * runs one transaction; the learner picks how it is written and the
 * isolation level, and the run counts orders, stock and errors.
 */

export type WriteStyle = 'read-modify-write' | 'atomic' | 'for-update';

const ROW = 'inventory[42].stock';
export const INITIAL_STOCK = 3;
export const BUYERS = 5;

const SELECT = 'SELECT stock FROM inventory WHERE product_id = 42';
const INSERT = 'INSERT INTO orders (product_id, qty) VALUES (42, 1)';

function ops(style: WriteStyle): Op[] {
  const decrement: Op = { kind: 'update', row: ROW, sql: 'UPDATE inventory SET stock = $1 WHERE product_id = 42', set: (_, vars) => (vars.stock ?? 0) - 1, params: (vars) => `$1 = ${(vars.stock ?? 0) - 1}` };
  switch (style) {
    case 'read-modify-write':
      return [
        { kind: 'select', row: ROW, sql: SELECT, into: 'stock' },
        { kind: 'guard', test: (vars) => (vars.stock ?? 0) >= 1, outcome: 'sold-out' },
        { kind: 'think', ms: 4 },
        decrement,
        { kind: 'insert', sql: INSERT },
        { kind: 'commit' },
      ];
    case 'for-update':
      return [
        { kind: 'select', row: ROW, sql: `${SELECT} FOR UPDATE`, into: 'stock', forUpdate: true },
        { kind: 'guard', test: (vars) => (vars.stock ?? 0) >= 1, outcome: 'sold-out' },
        { kind: 'think', ms: 4 },
        decrement,
        { kind: 'insert', sql: INSERT },
        { kind: 'commit' },
      ];
    case 'atomic':
      return [
        { kind: 'update', row: ROW, sql: 'UPDATE inventory SET stock = stock - 1 WHERE product_id = 42 AND stock >= 1', set: (current) => current - 1, where: (current) => current >= 1, into: 'updated' },
        { kind: 'guard', test: (vars) => vars.updated === 1, outcome: 'sold-out' },
        { kind: 'insert', sql: INSERT },
        { kind: 'commit' },
      ];
  }
}

export interface CheckoutRun {
  run: EngineRun;
  orders: number;
  finalStock: number;
  soldOut: number;
  errors: number;
  serializationFailures: number;
}

export function runCheckout(isolation: Isolation, style: WriteStyle, retry: boolean, buyers = BUYERS): CheckoutRun {
  const programs: Program[] = Array.from({ length: buyers }, (_, index) => ({ name: `checkout-${index + 1}`, start: index, ops: ops(style) }));
  const run = runEngine(programs, { isolation, rows: { [ROW]: INITIAL_STOCK }, retryOn: retry ? ['40001'] : [], maxRetries: 5, table: 'inventory' });
  return {
    run,
    orders: run.results.filter((result) => result.outcome === 'committed').length,
    finalStock: run.rows[ROW] ?? 0,
    soldOut: run.results.filter((result) => result.outcome === 'sold-out').length,
    errors: run.results.filter((result) => result.outcome.startsWith('error:')).length,
    serializationFailures: run.errors.find((error) => error.sqlstate === '40001')?.count ?? 0,
  };
}

const STYLE_TEXT: Record<WriteStyle, LocalizedText> = {
  'read-modify-write': L('Each handler reads the stock, checks it in application code and writes back stock − 1 as a literal value.', 'Mỗi handler đọc tồn kho, kiểm tra trong mã ứng dụng rồi ghi lại stock − 1 dưới dạng một giá trị cố định.'),
  'for-update': L('Each handler locks the row with SELECT … FOR UPDATE, checks it, then writes stock − 1.', 'Mỗi handler khoá dòng bằng SELECT … FOR UPDATE, kiểm tra, rồi ghi stock − 1.'),
  atomic: L('Each handler sends one conditional UPDATE that decrements the stock only if there is some left.', 'Mỗi handler gửi một câu UPDATE có điều kiện, chỉ trừ tồn kho khi vẫn còn hàng.'),
};

export function checkoutTrace(result: CheckoutRun, id: string, title: LocalizedText, ok: boolean, code: string, summary: LocalizedText, retry: boolean): Trace {
  const { run } = result;
  return renderRun(run, {
    id,
    title,
    clients: run.results.map((item) => item.name),
    rowLabel: () => 'stock',
    intro: join(
      say('{n} buyers press “Buy” within a few milliseconds of each other. Product 42 has {stock} units left. Isolation level: {level}.', '{n} người mua bấm “Mua” cách nhau chỉ vài mili giây. Sản phẩm 42 còn {stock} chiếc. Mức cô lập: {level}.', { n: run.results.length, stock: INITIAL_STOCK, level: ISOLATION_NAME[run.isolation] }),
      STYLE_TEXT[styleOf(run)],
      retry ? L('On SQLSTATE 40001 the handler retries the transaction.', 'Khi gặp SQLSTATE 40001, handler chạy lại transaction.') : undefined,
    ),
    outcome: { ok, code, summary },
    facts: { orders: result.orders, finalStock: result.finalStock, soldOut: result.soldOut, errors: result.errors, serializationFailures: result.serializationFailures },
    summary: {
      id: 'checkout-result',
      title: L('What the buyers got', 'Người mua nhận được gì'),
      rows: run.results.map((item) => ({
        label: item.name,
        value: item.outcome === 'committed' ? '201 Created' : item.outcome === 'sold-out' ? L('409 Conflict (sold out)', '409 Conflict (hết hàng)') : `500 (${item.outcome.slice(6)})`,
        changed: item.outcome.startsWith('error:'),
      })),
    },
  });
}

function styleOf(run: EngineRun): WriteStyle {
  const first = run.events.find((event) => event.kind === 'stmt');
  if (!first) return 'read-modify-write';
  if (first.text.endsWith('FOR UPDATE')) return 'for-update';
  if (first.text.startsWith('UPDATE')) return 'atomic';
  return 'read-modify-write';
}

function verdict(result: CheckoutRun): { ok: boolean; code: string; summary: LocalizedText } {
  const oversold = result.orders > INITIAL_STOCK || result.finalStock < 0;
  const lost = result.finalStock !== INITIAL_STOCK - result.orders;
  const ok = !oversold && !lost && result.errors === 0 && result.orders === INITIAL_STOCK;
  const code = oversold ? 'oversold' : lost ? 'lost-update' : result.errors > 0 ? 'errors' : ok ? 'correct' : 'undersold';
  return {
    ok,
    code,
    summary: say(
      '{orders} orders for {initial} units, stock ends at {stock}; {soldOut} buyers told “sold out”, {errors} got a 500.',
      '{orders} đơn hàng cho {initial} chiếc, tồn kho cuối cùng là {stock}; {soldOut} người được báo “hết hàng”, {errors} người nhận lỗi 500.',
      { orders: result.orders, initial: INITIAL_STOCK, stock: result.finalStock, soldOut: result.soldOut, errors: result.errors },
    ),
  };
}

// --- Visualization -------------------------------------------------------------------------

export function twoBuyers(kind: 'lost-update' | 'atomic' | 'repeatable-read'): Trace {
  const result =
    kind === 'lost-update' ? runCheckout('read-committed', 'read-modify-write', false, 2) : kind === 'atomic' ? runCheckout('read-committed', 'atomic', false, 2) : runCheckout('repeatable-read', 'read-modify-write', true, 2);
  const correct = result.finalStock === INITIAL_STOCK - result.orders && result.errors === 0;
  const summary = {
    'lost-update': say('Two orders, but the stock went from {initial} to {stock}: the second write replaced the first instead of building on it. A lost update.', 'Hai đơn hàng, nhưng tồn kho chỉ đi từ {initial} xuống {stock}: lượt ghi thứ hai thay thế lượt ghi đầu thay vì cộng dồn lên nó. Một lost update.', { initial: INITIAL_STOCK, stock: result.finalStock }),
    atomic: say('Two orders and the stock went from {initial} to {stock}. The second UPDATE waited for the first and was applied to the committed result.', 'Hai đơn hàng và tồn kho đi từ {initial} xuống {stock}. Câu UPDATE thứ hai chờ câu đầu rồi được áp lên kết quả đã commit.', { initial: INITIAL_STOCK, stock: result.finalStock }),
    'repeatable-read': say('The second transaction failed with SQLSTATE 40001 instead of writing over a version it never saw; its retry read the new stock. Two orders, stock {stock}.', 'Transaction thứ hai thất bại với SQLSTATE 40001 thay vì ghi đè lên một phiên bản nó chưa từng thấy; lượt chạy lại đọc được tồn kho mới. Hai đơn hàng, tồn kho {stock}.', { stock: result.finalStock }),
  }[kind];
  const title = {
    'lost-update': L('Read, then write back: lost update', 'Đọc rồi ghi lại: lost update'),
    atomic: L('An atomic UPDATE', 'Một câu UPDATE nguyên tử'),
    'repeatable-read': L('Repeatable Read refuses the overwrite', 'Repeatable Read từ chối ghi đè'),
  }[kind];
  return checkoutTrace(result, `backend-two-buyers-${kind}`, title, correct, correct ? 'consistent' : 'lost-update', summary, kind === 'repeatable-read');
}

// --- Lab -----------------------------------------------------------------------------------

const ISOLATIONS: Isolation[] = ['read-committed', 'repeatable-read', 'serializable'];
const STYLES: WriteStyle[] = ['read-modify-write', 'atomic', 'for-update'];

function readConfig(config: LabConfig) {
  return {
    isolation: ISOLATIONS.find((value) => value === config.isolation) ?? 'read-committed',
    style: STYLES.find((value) => value === config.style) ?? 'read-modify-write',
    retry: config.retry === true,
  };
}

export const lastUnitsLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L('Sell exactly the three units in stock to five racing buyers: no oversell, stock that matches the orders, and no 500s.', 'Bán đúng ba chiếc còn trong kho cho năm người mua đang chạy đua: không bán lố, tồn kho khớp với số đơn, và không có lỗi 500.'),
  brief: L(
    'Product 42 has 3 units left and five checkout requests arrive 1 ms apart. Each handler runs one transaction in PostgreSQL. Choose how the handler is written, the isolation level, and whether it retries a transaction that fails with SQLSTATE 40001 (serialization failure). The run replays every statement, lock wait and commit, then counts what the buyers got.',
    'Sản phẩm 42 còn 3 chiếc và năm yêu cầu thanh toán tới cách nhau 1 ms. Mỗi handler chạy một transaction trong PostgreSQL. Hãy chọn cách viết handler, mức cô lập, và có chạy lại transaction thất bại với SQLSTATE 40001 (lỗi tuần tự hoá) hay không. Lượt chạy phát lại từng câu lệnh, từng lần chờ lock và từng lần commit, rồi đếm xem người mua nhận được gì.',
  ),
  params: [
    {
      id: 'style',
      kind: 'select',
      label: L('The checkout handler', 'Handler thanh toán'),
      options: [
        { value: 'read-modify-write', label: L('SELECT stock, check in code, UPDATE stock = $1', 'SELECT stock, kiểm tra trong code, UPDATE stock = $1') },
        { value: 'for-update', label: L('SELECT … FOR UPDATE, check, UPDATE stock = $1', 'SELECT … FOR UPDATE, kiểm tra, UPDATE stock = $1') },
        { value: 'atomic', label: L('UPDATE … SET stock = stock − 1 WHERE stock >= 1', 'UPDATE … SET stock = stock − 1 WHERE stock >= 1') },
      ],
      default: 'read-modify-write',
    },
    {
      id: 'isolation',
      kind: 'select',
      label: L('Isolation level', 'Mức cô lập'),
      options: ISOLATIONS.map((value) => ({ value, label: L(ISOLATION_NAME[value], ISOLATION_NAME[value]) })),
      default: 'read-committed',
    },
    {
      id: 'retry',
      kind: 'toggle',
      label: L('Retry on SQLSTATE 40001 (up to 5 times)', 'Chạy lại khi gặp SQLSTATE 40001 (tối đa 5 lần)'),
      default: false,
    },
  ],
  simulate(config) {
    const { isolation, style, retry } = readConfig(config);
    const result = runCheckout(isolation, style, retry);
    const { ok, code, summary } = verdict(result);
    return checkoutTrace(result, 'backend-last-units', L('Five buyers, three units', 'Năm người mua, ba chiếc hàng'), ok, code, summary, retry);
  },
  evaluate(trace) {
    const facts = trace.facts ?? {};
    const orders = Number(facts.orders ?? 0);
    const stock = Number(facts.finalStock ?? 0);
    const errors = Number(facts.errors ?? 0);
    return [
      { id: 'no-oversell', label: L('No more orders than units (stock never below 0)', 'Không có nhiều đơn hơn số hàng (tồn kho không âm)'), passed: orders <= INITIAL_STOCK && stock >= 0, detail: say('{orders} orders', '{orders} đơn hàng', { orders }) },
      { id: 'books-balance', label: L('Stock left equals 3 minus the orders (no lost update)', 'Tồn kho còn lại bằng 3 trừ số đơn (không lost update)'), passed: stock === INITIAL_STOCK - orders, detail: say('stock = {stock}', 'stock = {stock}', { stock }) },
      { id: 'no-errors', label: L('Every buyer gets 201 or a clean 409 “sold out”, never a 500', 'Mọi người mua đều nhận 201 hoặc 409 “hết hàng” rõ ràng, không bao giờ 500'), passed: errors === 0, detail: say('{n} × 500', '{n} × 500', { n: errors }) },
      { id: 'sold-out', label: L('All 3 units are sold', 'Bán hết cả 3 chiếc'), passed: orders === INITIAL_STOCK, detail: say('{orders} of {initial}', '{orders} trên {initial}', { orders, initial: INITIAL_STOCK }) },
    ];
  },
};
