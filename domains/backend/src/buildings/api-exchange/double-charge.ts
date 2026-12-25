import { L, type LocalizedText } from '@techverse/i18n';
import type { ChallengeDefinition, TraceOutcome } from '@techverse/lab-engine';
import { psqlTable, wallClock } from '../../psql';
import { say } from '../../text';
import { paymentTrace, type Checkout, type PaymentRun, type Policy } from './idempotency';

/**
 * Challenge: the payments API has supported `Idempotency-Key` for a year, and
 * customers are still charged twice. The app's HTTP client creates a new UUID
 * inside its send function, so each attempt carries a new key and the server
 * has nothing to recognise. Only a key that belongs to the checkout, and
 * survives a restart of the app, makes the attempts one operation.
 */

type FixId = 'unique-index' | 'longer-timeout' | 'no-retry' | 'hash-body' | 'checkout-key';

const START = 12 * 3600 + 4 * 60;

const CHECKOUTS: Checkout[] = [
  // A slow provider: the gateway gives up first.
  { order: 'ord-8101', customer: 'cus-204', amountCents: 12_900, taps: [0, 60_000], provider: [4_200, 700] },
  // The answer is lost on the way back.
  { order: 'ord-8102', customer: 'cus-377', amountCents: 4_990, taps: [21_000, 80_000], provider: [640, 610], loses: 'reset' },
  // The app is closed and opened again three minutes later.
  { order: 'ord-8103', customer: 'cus-412', amountCents: 8_450, taps: [30_000, 210_000], provider: [900, 720], loses: 'app-closed' },
  // Two gift cards for two friends: the same body, and both are meant.
  { order: 'ord-8104', customer: 'cus-590', amountCents: 2_500, taps: [100_000], provider: [580, 560] },
  { order: 'ord-8105', customer: 'cus-590', amountCents: 2_500, taps: [150_000], provider: [610, 560] },
];

const BROKEN: Policy = { keys: 'per-attempt', gatewayTimeoutMs: 3_000, autoRetry: true };
const POLICIES: Record<FixId, Policy> = {
  // A unique index forbids equal keys. There are no equal keys.
  'unique-index': BROKEN,
  'longer-timeout': { ...BROKEN, gatewayTimeoutMs: 10_000 },
  'no-retry': { ...BROKEN, autoRetry: false },
  'hash-body': { ...BROKEN, keys: 'body-hash' },
  'checkout-key': { ...BROKEN, keys: 'per-checkout' },
};

function outcome(run: PaymentRun): TraceOutcome {
  const ok = run.doubled.length === 0 && run.unpaid.length === 0 && run.unseen.length === 0;
  return {
    ok,
    code: ok ? 'one-charge-each' : run.doubled.length > 0 ? 'charged-twice' : 'sale-swallowed',
    summary: ok
      ? L('Five orders, five charges, and every customer has seen the result.', 'Năm đơn hàng, năm khoản trừ, và khách nào cũng đã thấy kết quả.')
      : run.doubled.length > 0
        ? say('Charged more than once: {o}.', 'Bị trừ tiền nhiều hơn một lần: {o}.', { o: run.doubled.join(', ') })
        : say('Shown as paid without a charge of its own: {o}.', 'Hiện là đã trả nhưng không có khoản trừ của riêng mình: {o}.', { o: run.unpaid.join(', ') }),
  };
}

function simulate(fix?: FixId) {
  return paymentTrace({
    id: fix ? `backend-api-double-charge-${fix}` : 'backend-api-double-charge',
    title: L('Five checkouts on a bad network', 'Năm lượt thanh toán trên mạng chập chờn'),
    checkouts: CHECKOUTS,
    policy: fix ? POLICIES[fix] : BROKEN,
    outcome,
  });
}

const clock = (ms: number) => wallClock(START, ms);

function chargesPerOrder(run: PaymentRun): string {
  const rows = CHECKOUTS.map((checkout) => {
    const own = run.charges.filter((charge) => charge.order === checkout.order);
    return [checkout.order, checkout.customer, own.length, own.reduce((sum, charge) => sum + charge.amountCents, 0)];
  });
  return psqlTable(['order_id', 'customer_id', 'charges', 'total_cents'], rows);
}

function keyTable(run: PaymentRun): string {
  const rows = run.attempts
    .filter((attempt) => attempt.result === 'charged' && attempt.key)
    .map((attempt) => [attempt.key ?? '', attempt.order, 'done', clock(attempt.at)]);
  return psqlTable(['key', 'order_id', 'status', 'created_at'], rows);
}

function gatewayLog(run: PaymentRun): string {
  return run.attempts
    .map((attempt) => {
      const status = attempt.seen === 'reset' || attempt.seen === 'app-closed' ? 499 : attempt.seen;
      return `${clock(attempt.seenAt)} POST /v1/payments ${status} ${((attempt.seenAt - attempt.at) / 1000).toFixed(3)}s order=${attempt.order}`;
    })
    .sort()
    .join('\n');
}

function providerTimes(run: PaymentRun): string {
  const times = run.attempts.filter((attempt) => attempt.result === 'charged').map((attempt) => attempt.readyAt - attempt.at);
  const over = times.filter((ms) => ms > BROKEN.gatewayTimeoutMs).length;
  return psqlTable(['charges', 'min_ms', 'max_ms', 'slower_than_gateway'], [[times.length, Math.min(...times), Math.max(...times), over]]);
}

function constraint(): string {
  return ['                 Table "public.idempotency_keys"', '   Column    |           Type           | Collation | Nullable | Default', '-------------+--------------------------+-----------+----------+---------', ' key         | text                     |           | not null |', ' order_id    | text                     |           | not null |', ' status      | text                     |           | not null |', ' response    | jsonb                    |           |          |', ' created_at  | timestamp with time zone |           | not null | now()', 'Indexes:', '    "idempotency_keys_pkey" PRIMARY KEY, btree (key)'].join('\n');
}

const FEEDBACK: Record<FixId, LocalizedText> = {
  'unique-index': L(
    'Nothing changes. `key` is already the primary key, so duplicates of a key are impossible, and there never were any: every attempt arrives with a key of its own. A constraint can only reject what is equal.',
    'Không có gì thay đổi. `key` vốn đã là primary key nên không thể có key trùng, và cũng chưa từng có: mỗi lần gửi đến với một key riêng. Ràng buộc chỉ từ chối được những thứ giống nhau.',
  ),
  'longer-timeout': L(
    'It helps the one order whose provider was slow. An answer that is lost on the mobile network, or that nobody reads because the app was closed, has nothing to do with the gateway’s patience. Those orders are still charged twice.',
    'Nó cứu được đúng đơn hàng gặp nhà cung cấp chậm. Còn câu trả lời thất lạc trên mạng di động, hay không ai đọc vì ứng dụng đã đóng, chẳng liên quan gì tới việc gateway chờ bao lâu. Những đơn đó vẫn bị trừ tiền hai lần.',
  ),
  'no-retry': L(
    'Now the software stops retrying and the customers start: they see an error, tap "Pay" again, and the second tap is a new payment. Turning retries off does not remove the uncertainty after a timeout. It only hands it to a person.',
    'Giờ phần mềm thôi gửi lại và khách hàng bắt đầu làm việc đó: họ thấy báo lỗi, bấm "Thanh toán" lần nữa, và lần bấm thứ hai là một khoản mới. Tắt retry không xoá đi sự mập mờ sau một timeout. Nó chỉ đẩy sự mập mờ ấy cho con người.',
  ),
  'hash-body': L(
    'The double charges are gone, and a sale has gone with them. Customer `cus-590` bought two identical gift cards on purpose. Both bodies hash to the same key, so the second order received the first one’s stored answer and was never charged. The content of a request cannot say whether it is a repeat or a second wish.',
    'Hết trừ tiền hai lần, nhưng cũng mất luôn một lượt bán. Khách `cus-590` cố ý mua hai thẻ quà tặng giống hệt nhau. Hai body băm ra cùng một key, nên đơn thứ hai nhận lại câu trả lời đã lưu của đơn đầu và không hề bị trừ tiền. Nội dung của request không thể nói nó là gửi lại hay là một mong muốn thứ hai.',
  ),
  'checkout-key': L(
    'The key now belongs to the intent, not to the HTTP request. Retries, a second tap and a restarted app all present the same key and get the stored answer, or a 409 while the first attempt is still running. Two real purchases are two checkouts and keep two keys.',
    'Key giờ thuộc về ý định, không thuộc về từng HTTP request. Gửi lại, bấm lần hai hay ứng dụng khởi động lại đều đưa ra cùng một key và nhận câu trả lời đã lưu, hoặc 409 khi lần đầu còn đang chạy. Hai lần mua thật là hai checkout và có hai key.',
  ),
};

export const doubleCharge: ChallengeDefinition = {
  brief: L(
    'The payments API has honoured the `Idempotency-Key` header for a year, and the mobile app sends it with every `POST /v1/payments`. Support still collects complaints about double charges, mostly from people on trains. Five checkouts between 12:04 and 12:08 are a good sample: three of the customers were charged twice. The two orders of `cus-590` are correct; he bought two gift cards.',
    'API thanh toán đã hỗ trợ header `Idempotency-Key` suốt một năm, và ứng dụng di động gửi nó kèm mọi `POST /v1/payments`. Vậy mà bộ phận hỗ trợ vẫn nhận khiếu nại bị trừ tiền hai lần, phần lớn từ khách đang đi tàu. Năm lượt thanh toán từ 12:04 tới 12:08 là một mẫu tốt: ba khách bị trừ tiền hai lần. Hai đơn của `cus-590` thì đúng; anh ấy mua hai thẻ quà tặng.',
  ),
  objective: L('Each of the five orders is charged exactly once, and every customer sees that the payment went through.', 'Mỗi đơn trong năm đơn được trừ tiền đúng một lần, và khách nào cũng thấy thanh toán đã thành công.'),
  symptom: () => simulate().trace,
  diagnostics: [
    { id: 'charges', label: L('Count the charges per order', 'Đếm số khoản trừ theo đơn'), command: 'SELECT order_id, customer_id, count(*) AS charges, sum(amount_cents) AS total_cents FROM charges GROUP BY 1, 2 ORDER BY 1;', run: () => chargesPerOrder(simulate().run) },
    { id: 'gateway', label: L('Read the gateway’s access log', 'Đọc access log của gateway'), command: "kubectl logs deploy/gateway --since-time=2026-12-21T12:04:00Z | grep 'POST /v1/payments'", run: () => gatewayLog(simulate().run) },
    { id: 'keys', label: L('List the idempotency keys that were stored', 'Liệt kê các idempotency key đã lưu'), command: 'SELECT key, order_id, status, created_at::time FROM idempotency_keys ORDER BY created_at;', run: () => keyTable(simulate().run) },
    { id: 'schema', label: L('Look at the key table', 'Xem bảng lưu key'), command: '\\d idempotency_keys', run: constraint },
    { id: 'provider', label: L('Compare the provider’s response times with the gateway timeout', 'So thời gian đáp của nhà cung cấp với timeout của gateway'), command: 'SELECT count(*) AS charges, min(ms) AS min_ms, max(ms) AS max_ms, count(*) FILTER (WHERE ms > 3000) AS slower_than_gateway FROM provider_calls;', run: () => providerTimes(simulate().run) },
  ],
  fixes: [
    { id: 'unique-index', label: L('Add a unique index on `idempotency_keys(key)`', 'Thêm unique index trên `idempotency_keys(key)`') },
    { id: 'longer-timeout', label: L('Raise the gateway’s upstream timeout from 3 s to 10 s', 'Tăng timeout upstream của gateway từ 3 giây lên 10 giây') },
    { id: 'no-retry', label: L('Turn off automatic retries for `POST` in the app', 'Tắt tự động gửi lại `POST` trong ứng dụng') },
    { id: 'hash-body', label: L('Ignore the header and derive the key on the server from a hash of the customer, the cart and the amount', 'Bỏ qua header và để server tự tính key từ hash của khách hàng, giỏ hàng và số tiền') },
    { id: 'checkout-key', label: L('Create the key once, when the checkout screen opens, save it with the checkout and send it with every attempt', 'Tạo key một lần khi màn hình thanh toán mở ra, lưu cùng checkout và gửi kèm mọi lần thử') },
  ],
  attempt(fixId) {
    const known = (Object.keys(FEEDBACK) as FixId[]).find((id) => id === fixId);
    const { trace } = simulate(known);
    return { solved: trace.outcome.ok, trace, feedback: known ? FEEDBACK[known] : L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L('A 504 or a 499 in the gateway log does not mean that the payment failed. Compare those lines with the charges of the same order.', '504 hay 499 trong log của gateway không có nghĩa là thanh toán thất bại. Hãy đối chiếu các dòng đó với các khoản trừ của cùng đơn hàng.'),
    L('The server recognises a repeat only by its key. How many keys were stored for `ord-8102`, and how many payments did that customer want?', 'Server nhận ra lần gửi lại chỉ nhờ key. Có bao nhiêu key được lưu cho `ord-8102`, và khách đó muốn thanh toán bao nhiêu lần?'),
    L('Look for the moment when the key should come into being. Not when a request is sent, and not from what the request contains: `cus-590` really wants two equal gift cards.', 'Hãy tìm thời điểm key nên được sinh ra. Không phải lúc gửi request, và không phải từ nội dung request: `cus-590` thật sự muốn hai thẻ quà tặng giống nhau.'),
  ],
  solution: L(
    'The app’s HTTP client generated the UUID inside the function that sends the request, so each attempt was a new operation to the server. The table did its job: it stored one row per key, and there was one key per attempt. An idempotency key names an **intent**. Create it where the intent begins (the checkout), save it so that it survives a retry, a second tap and a restart, and let the server keep the first answer for longer than any client retries. A longer timeout only covers one of the ways to lose an answer, no retries leave the decision to a worried customer, and a hash of the body merges two honest purchases into one.',
    'HTTP client của ứng dụng sinh UUID ngay trong hàm gửi request, nên với server mỗi lần thử là một thao tác mới. Bảng key đã làm đúng việc: mỗi key một dòng, và mỗi lần thử một key. Idempotency key là tên của một **ý định**. Hãy tạo nó ở nơi ý định bắt đầu (checkout), lưu lại để nó sống qua lần gửi lại, lần bấm thứ hai và lần khởi động lại, và để server giữ câu trả lời đầu tiên lâu hơn thời gian mọi client còn thử lại. Timeout dài hơn chỉ che được một trong nhiều cách làm mất câu trả lời, tắt retry thì để quyết định cho một khách hàng đang lo lắng, còn hash của body gộp hai lần mua thật thành một.',
  ),
};
