import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type StatePanel, type Trace, type TraceLink, type TraceNode, type TraceOutcome } from '@techverse/lab-engine';
import { say } from '../../text';
import { hexId, seeded } from '../redis-depot/redis';

/**
 * `POST /v1/payments` when answers get lost. Each checkout sends one or more
 * attempts; the API charges the card through a payment provider and keeps an
 * `idempotency_keys` table: the first request with a key claims it, a later
 * one gets the stored answer, and one that arrives while the first is still
 * running gets 409. What decides the outcome is where the key comes from.
 *
 * Times are milliseconds from the start of the scenario. Simplified: claiming
 * the key and storing the answer never fail, and the provider always accepts
 * the card.
 */

export type KeyMode = 'none' | 'per-attempt' | 'body-hash' | 'per-checkout';

export interface Policy {
  keys: KeyMode;
  gatewayTimeoutMs: number;
  autoRetry: boolean;
}

export interface Checkout {
  order: string;
  customer: string;
  amountCents: number;
  /** When the customer taps "Pay". Later taps only happen while the app has not shown a success. */
  taps: number[];
  /** Provider time for the first charge of this checkout, then for any later one. */
  provider: [number, number];
  /** The first answer never reaches the phone: the connection breaks, or the app is closed. */
  loses?: 'reset' | 'app-closed';
}

export type Seen = 201 | 409 | 504 | 'reset' | 'app-closed';

export interface Attempt {
  order: string;
  n: number;
  at: number;
  key?: string;
  result: 'charged' | 'replayed' | 'in-progress';
  chargeId?: string;
  /** When the API has its answer ready. */
  readyAt: number;
  seen: Seen;
  seenAt: number;
}

export interface Charge {
  id: string;
  order: string;
  customer: string;
  amountCents: number;
  key?: string;
  at: number;
}

export interface PaymentRun {
  attempts: Attempt[];
  charges: Charge[];
  /** Orders whose card was charged more than once. */
  doubled: string[];
  /** Orders the customer believes are paid although no charge exists for them. */
  unpaid: string[];
  /** Orders whose customer never saw a success. */
  unseen: string[];
}

const RETRY_AFTER_MS = 1_000;
const CONFLICT_WAIT_MS = 2_000;
const TRIES_PER_TAP = 3;
const LOOKUP_MS = 10;

function uuid(seed: number): string {
  const random = seeded(seed);
  return `${hexId(random, 8)}-${hexId(random, 4)}-4${hexId(random, 3)}-a${hexId(random, 3)}-${hexId(random, 12)}`;
}

const seedOf = (text: string) => [...text].reduce((sum, char) => (sum * 31 + char.charCodeAt(0)) % 1_000_003, 7);

function keyFor(mode: KeyMode, checkout: Checkout, n: number): string | undefined {
  switch (mode) {
    case 'none':
      return undefined;
    case 'per-attempt':
      return uuid(seedOf(`${checkout.order}#${n}`));
    case 'per-checkout':
      return uuid(seedOf(checkout.order));
    case 'body-hash':
      return `h-${hexId(seeded(seedOf(`${checkout.customer}|${checkout.amountCents}`)), 24)}`;
  }
}

export function runPayments(checkouts: Checkout[], policy: Policy): PaymentRun {
  const store = new Map<string, { readyAt: number; chargeId: string }>();
  const attempts: Attempt[] = [];
  const charges: Charge[] = [];
  const progress = new Map(checkouts.map((checkout) => [checkout.order, { count: 0, paid: false }]));
  const queue = checkouts.flatMap((checkout) => checkout.taps.map((at) => ({ checkout, at, tries: 1, tap: true })));

  for (;;) {
    queue.sort((a, b) => a.at - b.at);
    const next = queue.shift();
    if (!next) break;
    const { checkout, at } = next;
    const state = progress.get(checkout.order);
    // Nobody pays again for an order that is shown as paid.
    if (!state || state.paid) continue;
    state.count += 1;
    const n = state.count;
    const key = keyFor(policy.keys, checkout, n);
    const known = key === undefined ? undefined : store.get(key);

    let result: Attempt['result'];
    let chargeId = known?.chargeId;
    let readyAt = at + LOOKUP_MS;
    if (known) {
      result = at < known.readyAt ? 'in-progress' : 'replayed';
    } else {
      result = 'charged';
      const earlier = charges.filter((charge) => charge.order === checkout.order).length;
      readyAt = at + (earlier === 0 ? checkout.provider[0] : checkout.provider[1]);
      chargeId = `ch_${hexId(seeded(seedOf(`${checkout.order}@${n}`)), 8)}`;
      charges.push({ id: chargeId, order: checkout.order, customer: checkout.customer, amountCents: checkout.amountCents, ...(key ? { key } : {}), at });
      if (key) store.set(key, { readyAt, chargeId });
    }

    let seen: Seen = result === 'in-progress' ? 409 : 201;
    let seenAt = readyAt;
    if (n === 1 && checkout.loses) seen = checkout.loses;
    else if (readyAt - at > policy.gatewayTimeoutMs) {
      seen = 504;
      seenAt = at + policy.gatewayTimeoutMs;
    }
    attempts.push({ order: checkout.order, n, at, ...(key ? { key } : {}), result, ...(chargeId ? { chargeId } : {}), readyAt, seen, seenAt });
    if (seen === 201) state.paid = true;
    else if (policy.autoRetry && seen !== 'app-closed' && next.tries < TRIES_PER_TAP) {
      queue.push({ checkout, at: seenAt + (seen === 409 ? CONFLICT_WAIT_MS : RETRY_AFTER_MS), tries: next.tries + 1, tap: false });
    }
  }

  const chargesOf = (order: string) => charges.filter((charge) => charge.order === order).length;
  return {
    attempts,
    charges,
    doubled: checkouts.filter((c) => chargesOf(c.order) > 1).map((c) => c.order),
    unpaid: checkouts.filter((c) => progress.get(c.order)?.paid && chargesOf(c.order) === 0).map((c) => c.order),
    unseen: checkouts.filter((c) => !progress.get(c.order)?.paid).map((c) => c.order),
  };
}

export const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;
const short = (key: string | undefined) => (key ? `${key.slice(0, 8)}…` : '-');

// --- Trace ----------------------------------------------------------------------------------

const NODES: TraceNode[] = [
  { id: 'app', kind: 'client', label: L('Shop app', 'Ứng dụng mua sắm'), caption: L('customer’s phone', 'điện thoại của khách'), position: { x: 0, y: 120 } },
  { id: 'gateway', kind: 'loadbalancer', label: L('API gateway', 'API gateway'), caption: 'api.shop.example', position: { x: 260, y: 120 } },
  { id: 'api', kind: 'server', label: L('Payments API', 'API thanh toán'), caption: 'POST /v1/payments', position: { x: 520, y: 120 } },
  { id: 'db', kind: 'database', label: same('PostgreSQL'), caption: 'idempotency_keys', position: { x: 780, y: 20 } },
  { id: 'provider', kind: 'service', label: L('Payment provider', 'Nhà cung cấp thanh toán'), caption: 'pay.example', position: { x: 780, y: 220 } },
];
const LINKS: TraceLink[] = [
  { id: 'app-gateway', a: 'app', b: 'gateway', label: 'HTTPS' },
  { id: 'gateway-api', a: 'gateway', b: 'api', label: 'HTTP' },
  { id: 'api-db', a: 'api', b: 'db', label: 'SQL' },
  { id: 'api-provider', a: 'api', b: 'provider', label: 'HTTPS' },
];

function chargesPanel(charges: Charge[]): StatePanel {
  return {
    id: 'charges',
    nodeId: 'provider',
    title: L('Charges at the provider', 'Các khoản trừ tiền ở nhà cung cấp'),
    columns: ['charge', 'order', L('amount', 'số tiền')],
    rows: charges.length > 0 ? charges.map((charge) => [charge.id, charge.order, money(charge.amountCents)]) : [['-', '-', '-']],
  };
}

function keysPanel(rows: { key: string; status: string; response: string }[]): StatePanel {
  return { id: 'keys', nodeId: 'db', title: same('idempotency_keys'), columns: ['key', 'status', 'response'], rows: rows.map((row) => [short(row.key), row.status, row.response]) };
}

export interface PaymentTraceInit {
  id: string;
  title: LocalizedText;
  checkouts: Checkout[];
  policy: Policy;
  outcome: (run: PaymentRun) => TraceOutcome;
}

const SEEN_TEXT: Record<Seen, { title: LocalizedText; detail: LocalizedText }> = {
  201: { title: same('201 Created'), detail: L('The app shows the order as paid.', 'Ứng dụng hiện đơn hàng đã thanh toán.') },
  409: { title: same('409 Conflict'), detail: L('Another request with this key is still being processed. Nothing is charged; the client waits and asks again.', 'Một request khác với key này vẫn đang được xử lý. Không trừ tiền; client chờ rồi hỏi lại.') },
  504: { title: same('504 Gateway Timeout'), detail: L('The gateway stops waiting. It cannot know whether the card was charged, and the API carries on behind it.', 'Gateway thôi chờ. Nó không thể biết thẻ đã bị trừ tiền hay chưa, còn API vẫn chạy tiếp phía sau.') },
  reset: { title: L('Connection reset', 'Kết nối bị ngắt'), detail: L('The phone changes from Wi-Fi to mobile data just as the answer is on its way. The app sees a network error, not a result.', 'Điện thoại chuyển từ Wi-Fi sang mạng di động đúng lúc câu trả lời đang trên đường. Ứng dụng thấy lỗi mạng, không thấy kết quả.') },
  'app-closed': { title: L('App closed', 'Ứng dụng đã đóng'), detail: L('The customer closed the app while the spinner was turning. Nobody is there to read the answer.', 'Khách đóng ứng dụng khi vòng xoay còn đang quay. Không còn ai đọc câu trả lời.') },
};

/** Replays a run in time order: requests, claims, charges and answers of all checkouts interleaved. */
export function paymentTrace(init: PaymentTraceInit): { trace: Trace; run: PaymentRun } {
  const run = runPayments(init.checkouts, init.policy);
  const t = traceBuilder({ id: init.id, title: init.title, nodes: NODES, links: LINKS, lanes: NODES.map((node) => node.id) });
  const wait = (at: number) => Math.max(0, at - t.now);
  const many = init.checkouts.length > 1;
  const keyRows: { key: string; status: string; response: string }[] = [];
  const charged: Charge[] = [];

  type Event = { at: number; play: () => void };
  const events: Event[] = [];
  for (const attempt of run.attempts) {
    const checkout = init.checkouts.find((entry) => entry.order === attempt.order);
    const amount = checkout ? money(checkout.amountCents) : '';
    const phase = () => {
      if (many) t.phase(say('Order {o}', 'Đơn {o}', { o: attempt.order }));
    };
    events.push({
      at: attempt.at,
      play: () => {
        phase();
        t.hop('app', 'gateway', {
          wait: wait(attempt.at),
          duration: 4,
          title: say('POST /v1/payments, attempt {n}', 'POST /v1/payments, lần {n}', { n: attempt.n }),
          detail: attempt.key
            ? say('{a} for {o}, with `Idempotency-Key: {k}`.', '{a} cho {o}, kèm `Idempotency-Key: {k}`.', { a: amount, o: attempt.order, k: short(attempt.key) })
            : say('{a} for {o}. The request carries nothing that says whether it is new or a repeat.', '{a} cho {o}. Request không mang theo gì cho biết nó là mới hay là gửi lại.', { a: amount, o: attempt.order }),
        });
        if (attempt.key && attempt.result === 'charged') {
          keyRows.push({ key: attempt.key, status: 'in_progress', response: '-' });
          if (!many) {
            t.hop('gateway', 'api', { duration: 2, title: L('Forward', 'Chuyển tiếp'), detail: L('The gateway passes the request on and starts its own timer.', 'Gateway chuyển request đi và bắt đầu đếm giờ của riêng nó.') });
            t.hop('api', 'db', { duration: 2, title: L('Claim the key', 'Giành key'), detail: L('`INSERT … ON CONFLICT DO NOTHING` returns one row: this request is the first with the key and may go on.', '`INSERT … ON CONFLICT DO NOTHING` trả về một dòng: request này là request đầu tiên có key đó và được đi tiếp.'), state: [keysPanel([...keyRows])] });
          }
        }
        if (attempt.result === 'charged') {
          const charge = run.charges.find((entry) => entry.id === attempt.chargeId);
          if (charge) charged.push(charge);
          const repeat = charged.filter((entry) => entry.order === attempt.order).length > 1;
          t.hop('api', 'provider', {
            duration: 4,
            status: repeat ? 'error' : 'delivered',
            title: say('Charge {a}', 'Trừ {a}', { a: amount }),
            detail: repeat
              ? L('To the API this is a new payment, so the card is charged **again**.', 'Với API, đây là một khoản thanh toán mới, nên thẻ bị trừ tiền **lần nữa**.')
              : L('The API asks the provider to charge the card.', 'API yêu cầu nhà cung cấp trừ tiền thẻ.'),
            state: [chargesPanel([...charged])],
          });
        } else {
          t.hop('api', 'db', {
            duration: 2,
            title: L('The key is already there', 'Key đã có sẵn'),
            detail:
              attempt.result === 'replayed'
                ? L('The insert returns no row. The stored row is `done`, so the API returns the saved answer and never calls the provider.', 'Câu insert không trả về dòng nào. Dòng đã lưu ở trạng thái `done`, nên API trả lại câu trả lời đã lưu và không gọi nhà cung cấp.')
                : L('The insert returns no row, and the stored row is still `in_progress`: the first request has not finished.', 'Câu insert không trả về dòng nào, và dòng đã lưu vẫn là `in_progress`: request đầu chưa xong.'),
            state: [keysPanel([...keyRows])],
          });
        }
      },
    });
    if (attempt.result === 'charged') {
      events.push({
        at: attempt.readyAt,
        play: () => {
          const row = keyRows.find((entry) => entry.key === attempt.key);
          if (row) {
            row.status = 'done';
            row.response = `201 ${attempt.chargeId ?? ''}`;
          }
          if (many) return;
          t.hop('provider', 'api', {
            wait: wait(attempt.readyAt),
            duration: 4,
            status: 'success',
            title: say('Charged: {c}', 'Đã trừ tiền: {c}', { c: attempt.chargeId ?? '' }),
            detail: row
              ? say('The provider needed {ms} ms. The API stores the answer next to the key.', 'Nhà cung cấp mất {ms} ms. API lưu câu trả lời cạnh key.', { ms: attempt.readyAt - attempt.at })
              : say('The provider needed {ms} ms. The API records the payment.', 'Nhà cung cấp mất {ms} ms. API ghi lại khoản thanh toán.', { ms: attempt.readyAt - attempt.at }),
            state: row ? [keysPanel([...keyRows])] : [chargesPanel([...charged])],
          });
        },
      });
    }
    events.push({
      at: attempt.seenAt,
      play: () => {
        phase();
        const good = attempt.seen === 201;
        const text = SEEN_TEXT[attempt.seen];
        t.hop('gateway', 'app', {
          wait: wait(attempt.seenAt),
          duration: 4,
          status: good ? 'success' : attempt.seen === 409 ? 'info' : 'dropped',
          title: text.title,
          detail:
            good && attempt.result === 'replayed'
              ? say('The stored answer, charge {c}, as if the first one had arrived. No second charge.', 'Câu trả lời đã lưu, khoản trừ {c}, như thể câu đầu tiên đã tới nơi. Không trừ tiền lần hai.', { c: attempt.chargeId ?? '' })
              : text.detail,
        });
      },
    });
  }
  events
    .map((event, index) => ({ ...event, index }))
    .sort((a, b) => a.at - b.at || a.index - b.index)
    .forEach((event) => event.play());

  t.phase(L('Result', 'Kết quả'));
  const outcome = init.outcome(run);
  t.local('provider', {
    wait: 1,
    status: outcome.ok ? 'success' : 'error',
    title: say('Orders: {o}, charges: {c}', 'Đơn hàng: {o}, khoản trừ: {c}', { c: run.charges.length, o: init.checkouts.length }),
    detail: outcome.summary,
    state: [chargesPanel(run.charges)],
  });
  return {
    trace: t.build(outcome, { charges: run.charges.length, orders: init.checkouts.length, doubled: run.doubled.length, unpaid: run.unpaid.length, unseen: run.unseen.length, attempts: run.attempts.length }),
    run,
  };
}

// --- Visualization --------------------------------------------------------------------------

const ONE: Checkout = { order: 'ord-7301', customer: 'cus-118', amountCents: 4_990, taps: [0], provider: [620, 580], loses: 'reset' };

function vizOutcome(run: PaymentRun): TraceOutcome {
  const doubled = run.doubled.length > 0;
  return {
    ok: !doubled,
    code: doubled ? 'charged-twice' : 'charged-once',
    summary: doubled
      ? L('One order, two charges. The retry was the right thing for the client to do; the contract gave the server no way to recognise it.', 'Một đơn hàng, hai khoản trừ. Client gửi lại là đúng; chính hợp đồng API không cho server cách nào để nhận ra điều đó.')
      : L('One order, one charge, and the customer sees the result.', 'Một đơn hàng, một khoản trừ, và khách nhìn thấy kết quả.'),
  };
}

export const retryWithoutKey = (): Trace =>
  paymentTrace({ id: 'backend-api-retry-no-key', title: L('A retry without a key', 'Gửi lại không có key'), checkouts: [ONE], policy: { keys: 'none', gatewayTimeoutMs: 3_000, autoRetry: true }, outcome: vizOutcome }).trace;

export const retryWithKey = (): Trace =>
  paymentTrace({ id: 'backend-api-retry-key', title: L('The same retry with an idempotency key', 'Cùng lần gửi lại, có idempotency key'), checkouts: [ONE], policy: { keys: 'per-checkout', gatewayTimeoutMs: 3_000, autoRetry: true }, outcome: vizOutcome }).trace;

export const retryWhileRunning = (): Trace =>
  paymentTrace({
    id: 'backend-api-retry-running',
    title: L('A retry that arrives too early', 'Một lần gửi lại đến quá sớm'),
    checkouts: [{ order: 'ord-7301', customer: 'cus-118', amountCents: 4_990, taps: [0], provider: [4_200, 700] }],
    policy: { keys: 'per-checkout', gatewayTimeoutMs: 3_000, autoRetry: true },
    outcome: vizOutcome,
  }).trace;
