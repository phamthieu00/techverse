import { L } from '@techverse/i18n';
import type { LabCheckResult, LabConfig, LabDefinition, Trace } from '@techverse/lab-engine';
import { say } from '../../text';
import { finish, link, node, observatoryStage, usd } from '../cost-observatory/observatory';
import { computeCost, count, ORDER_WORK, PRICES, runQueue, secondsPerOrder, strandedOrders, type QueueSetup } from './skyport';

/**
 * Lab: tune a function that charges orders from a queue, for a burst with one
 * malformed order in it. The queue is simulated message by message.
 */

export const SALE = { orders: 2000, poison: [417], maxReceives: 5, connections: 40, drainSeconds: 120, deadSeconds: 1200, costPerMillion: 16 } as const;

const MEMORY = ['128', '512', '1024', '1769', '3008'] as const;

function read(config: LabConfig): { memory: number; setup: QueueSetup } {
  const memory = Number(MEMORY.find((option) => option === config.memory) ?? '128');
  return {
    memory,
    setup: {
      messages: SALE.orders,
      poison: [...SALE.poison],
      secondsPerMessage: secondsPerOrder(memory),
      batchSize: Number(config.batchSize),
      concurrency: Number(config.concurrency),
      functionTimeout: Number(config.timeout),
      visibility: Number(config.visibility),
      partial: config.partial === true,
      maxReceives: SALE.maxReceives,
      connections: SALE.connections,
    },
  };
}

export const queueLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: say('All good orders charged exactly once within {d} seconds, the malformed one in the dead-letter queue within {m} minutes, at most {c} connections, and at most {p} for a million orders.', 'Mọi đơn tốt được trừ tiền đúng một lần trong {d} giây, đơn hỏng vào dead-letter queue trong {m} phút, tối đa {c} kết nối, và tối đa {p} cho một triệu đơn.', { d: SALE.drainSeconds, m: SALE.deadSeconds / 60, c: SALE.connections, p: usd(SALE.costPerMillion) }),
  brief: say(
    'A flash sale puts **{n} orders** on an SQS queue within a second. A Lambda function takes them in batches and charges them one after the other. Each order waits {w} seconds for the payment provider and needs {u} seconds of CPU on one full vCPU; the code is single-threaded. One order is malformed and throws every time. Every running environment holds one connection to a PostgreSQL database that has **{c}** left. A dead-letter queue takes messages after {r} receives. The function is not idempotent yet, so a second delivery is a second charge. The work, the limits and the start at full concurrency are simplified for this exercise. Compute prices are list prices for arm64 in eu-west-1 at the time of writing.',
    'Một đợt giảm giá chớp nhoáng đưa **{n} đơn hàng** vào một hàng đợi SQS trong vòng một giây. Một Lambda function lấy chúng theo lô và trừ tiền lần lượt từng đơn. Mỗi đơn chờ cổng thanh toán {w} giây và cần {u} giây CPU trên một vCPU đầy đủ; mã chạy đơn luồng. Có một đơn hỏng, lần nào cũng ném lỗi. Mỗi environment đang chạy giữ một kết nối tới cơ sở dữ liệu PostgreSQL, nơi chỉ còn **{c}** chỗ. Một dead-letter queue nhận message sau {r} lần nhận. Function chưa idempotent, nên giao lần thứ hai là trừ tiền lần thứ hai. Khối lượng công việc, các giới hạn và việc chạy ngay ở concurrency tối đa đã được đơn giản hoá cho bài tập. Giá tính toán là giá niêm yết cho arm64 ở eu-west-1 tại thời điểm viết.',
    { n: count(SALE.orders), w: L('0.4', '0,4'), u: L('0.25', '0,25'), c: SALE.connections, r: SALE.maxReceives },
  ),
  params: [
    { id: 'memory', kind: 'select', label: L('Memory', 'Bộ nhớ'), options: MEMORY.map((value) => ({ value, label: L(`${value} MB`, `${value} MB`) })), default: '128' },
    { id: 'batchSize', kind: 'number', label: L('Batch size', 'Batch size'), min: 1, max: 10, step: 1, default: 10 },
    { id: 'timeout', kind: 'number', label: L('Function timeout', 'Timeout của function'), min: 5, max: 900, step: 5, unit: 's', default: 30 },
    { id: 'visibility', kind: 'number', label: L('Visibility timeout of the queue', 'Visibility timeout của hàng đợi'), min: 30, max: 5400, step: 30, unit: 's', default: 30 },
    { id: 'concurrency', kind: 'number', label: L('Maximum concurrency of the event source', 'Maximum concurrency của event source'), min: 2, max: 1000, step: 1, default: 1000 },
    { id: 'partial', kind: 'toggle', label: L('ReportBatchItemFailures, and a handler that returns the failed IDs', 'ReportBatchItemFailures, và handler trả về các ID bị lỗi'), default: false },
  ],
  simulate(config): Trace {
    const { memory, setup } = read(config);
    const result = runQueue(setup);
    const stranded = strandedOrders(setup, result);
    const poisonParked = SALE.poison.every((id) => result.dead.includes(id)) && result.deadAt <= SALE.deadSeconds;
    const perOrder = (computeCost(memory, result.busySeconds) + (result.invocations * PRICES.requestsPerMillion) / 1_000_000) / SALE.orders;
    const million = perOrder * 1_000_000;
    const once = result.repeated === 0 && stranded === 0;
    const drained = result.drainedAt !== undefined && result.drainedAt <= SALE.drainSeconds;
    const ok = once && drained && poisonParked && result.peak <= SALE.connections && million <= SALE.costPerMillion;
    const stage = observatoryStage({
      id: 'cloud-skyport-queue-lab',
      title: L('Two thousand orders at once', 'Hai nghìn đơn cùng một lúc'),
      nodes: [
        node('queue', 'queue', L('orders-to-charge', 'orders-to-charge'), say('visibility {v} s', 'visibility {v} s', { v: setup.visibility }), 0, 160),
        node('function', 'process', L('charge-orders', 'charge-orders'), say('{m} MB, timeout {t} s', '{m} MB, timeout {t} s', { m: memory, t: setup.functionTimeout }), 360, 160),
        node('database', 'database', L('orders-db', 'orders-db'), say('{c} connections left', 'còn {c} kết nối', { c: SALE.connections }), 720, 40),
        node('bank', 'service', L('Payment provider', 'Cổng thanh toán'), L('charges cards', 'trừ tiền thẻ'), 720, 180),
        node('dlq', 'queue', L('Dead-letter queue', 'Dead-letter queue'), say('after {r} receives', 'sau {r} lần nhận', { r: SALE.maxReceives }), 360, 340),
      ],
      links: [link('queue', 'function', L('batches', 'từng lô')), link('function', 'database', 'SQL'), link('function', 'bank', 'HTTPS'), link('queue', 'dlq', L('redrive', 'redrive'))],
    });
    const batchSeconds = setup.secondsPerMessage * setup.batchSize;
    stage.t.phase(L('The burst', 'Đợt dồn'));
    stage.hop('queue', 'function', {
      status: result.timeouts > 0 ? 'error' : 'success',
      title: say('A full batch needs {s} seconds', 'Một lô đầy cần {s} giây', { s: batchSeconds.toFixed(1) }),
      detail: result.timeouts > 0 ? say('{n} invocations hit the timeout of {t} seconds. Lambda stops them, and the whole batch comes back.', '{n} lần gọi chạm timeout {t} giây. Lambda dừng chúng, và cả lô quay lại.', { n: count(result.timeouts), t: setup.functionTimeout }) : L('Every batch ends within the timeout of the function.', 'Lô nào cũng xong trong timeout của function.'),
      state: [{ id: 'order', nodeId: 'function', title: L('One order', 'Một đơn hàng'), rows: [{ label: L('Waiting', 'Chờ đợi'), value: `${ORDER_WORK.wait.toFixed(2)} s` }, { label: L('Computing', 'Tính toán'), value: `${(setup.secondsPerMessage - ORDER_WORK.wait).toFixed(2)} s` }] }],
    });
    stage.hop('function', 'database', { status: result.peak <= SALE.connections ? 'success' : 'error', title: say('{n} connections at the peak', '{n} kết nối lúc cao nhất', { n: count(result.peak) }), detail: result.peak <= SALE.connections ? L('The database has room for all of them.', 'Cơ sở dữ liệu còn chỗ cho tất cả.') : L('The rest are refused. Their batches fail before the first order and use up one receive.', 'Phần còn lại bị từ chối. Lô của chúng hỏng trước cả đơn đầu tiên và mất một lần nhận.') });
    stage.t.phase(L('The result', 'Kết quả'));
    stage.hop('function', 'bank', { status: once ? 'success' : 'error', title: once ? L('Every good order was charged once', 'Mọi đơn tốt được trừ tiền một lần') : say('{r} orders charged more than once', '{r} đơn bị trừ tiền nhiều lần', { r: count(result.repeated) }), detail: stranded > 0 ? say('And {s} good orders ended in the dead-letter queue.', 'Và {s} đơn tốt rơi vào dead-letter queue.', { s: count(stranded) }) : result.drainedAt === undefined ? L('Some orders never left the queue.', 'Có đơn không bao giờ rời khỏi hàng đợi.') : say('The last good order left the queue after {d} seconds.', 'Đơn tốt cuối cùng rời hàng đợi sau {d} giây.', { d: Math.round(result.drainedAt) }) });
    stage.hop('queue', 'dlq', { status: poisonParked ? 'success' : 'error', title: poisonParked ? say('The malformed order is parked after {m} minutes', 'Đơn hỏng được cất riêng sau {m} phút', { m: Math.round(result.deadAt / 60) }) : L('The malformed order is still going round', 'Đơn hỏng vẫn còn quay vòng'), detail: say('It takes {r} receives, one visibility timeout apart. Only then does an alarm on this queue tell you.', 'Phải qua {r} lần nhận, mỗi lần cách nhau một visibility timeout. Tới lúc đó cảnh báo trên hàng đợi này mới cho bạn biết.', { r: SALE.maxReceives }) });
    stage.local('function', { status: million <= SALE.costPerMillion ? 'success' : 'error', title: say('{c} for a million orders', '{c} cho một triệu đơn', { c: usd(million) }), detail: L('Compute and requests of Lambda, retries included.', 'Tiền tính toán và request của Lambda, tính cả những lần chạy lại.') });
    stage.t.phase(undefined);
    return finish(stage, { ok, code: ok ? 'exactly-once-enough' : result.peak > SALE.connections ? 'connection-storm' : result.timeouts > 0 ? 'timeouts' : !once ? 'charged-twice' : !drained ? 'too-slow' : !poisonParked ? 'poison-circling' : 'too-expensive', summary: ok ? L('Fast, once each, and the bad order waits for a human.', 'Nhanh, mỗi đơn một lần, và đơn hỏng chờ người xử lý.') : L('The sale leaves work for support.', 'Đợt giảm giá để lại việc cho bộ phận hỗ trợ.') }, { repeated: result.repeated, stranded, drained: result.drainedAt ?? -1, poisonAt: poisonParked ? result.deadAt : -1, peak: result.peak, million, timeouts: result.timeouts });
  },
  evaluate(trace): LabCheckResult[] {
    const fact = (name: string) => Number(trace.facts?.[name] ?? -1);
    return [
      { id: 'once', label: L('Every good order is charged exactly once', 'Mọi đơn tốt được trừ tiền đúng một lần'), passed: fact('repeated') === 0 && fact('stranded') === 0, detail: say('{r} repeated, {s} stranded', '{r} lặp lại, {s} mắc kẹt', { r: count(fact('repeated')), s: count(fact('stranded')) }) },
      { id: 'drained', label: say('The queue is done with good orders within {d} seconds', 'Hàng đợi xử lý xong các đơn tốt trong {d} giây', { d: SALE.drainSeconds }), passed: fact('drained') >= 0 && fact('drained') <= SALE.drainSeconds, detail: fact('drained') < 0 ? L('never', 'không bao giờ') : say('{d} seconds', '{d} giây', { d: Math.round(fact('drained')) }) },
      { id: 'poison', label: say('The malformed order is in the dead-letter queue within {m} minutes', 'Đơn hỏng nằm trong dead-letter queue trong {m} phút', { m: SALE.deadSeconds / 60 }), passed: fact('poisonAt') >= 0 },
      { id: 'connections', label: say('At most {c} database connections', 'Tối đa {c} kết nối cơ sở dữ liệu', { c: SALE.connections }), passed: fact('peak') <= SALE.connections, detail: say('{p} at the peak', 'cao nhất {p}', { p: count(fact('peak')) }) },
      { id: 'cost', label: say('At most {p} for a million orders', 'Tối đa {p} cho một triệu đơn', { p: usd(SALE.costPerMillion) }), passed: fact('million') <= SALE.costPerMillion, detail: L(usd(fact('million')), usd(fact('million'))) },
    ];
  },
};
