import { L, type LocalizedText } from '@techverse/i18n';
import type { ChallengeDefinition, Label, Trace } from '@techverse/lab-engine';
import { say } from '../../text';
import { finish, link, node, observatoryStage } from '../cost-observatory/observatory';
import { FUNCTION, QUEUE, runQueue, strandedOrders, type QueueSetup } from './skyport';

/**
 * Challenge: the function timeout was raised above the visibility timeout of
 * its queue. Nothing fails, and orders are charged twice.
 */

type FixId = 'longer-timeout' | 'partial' | 'fifo' | 'one-receive' | 'visibility';

const NOW: QueueSetup = { messages: 60, poison: [], secondsPerMessage: 12, batchSize: 10, concurrency: 4, functionTimeout: 180, visibility: 60, partial: false, maxReceives: 5, connections: 40 };
/** Before the provider became slower. */
const LAST_WEEK: QueueSetup = { ...NOW, secondsPerMessage: 1.5, functionTimeout: 30 };

const CHANGE: Record<FixId, Partial<QueueSetup>> = {
  'longer-timeout': { functionTimeout: 900 },
  partial: { partial: true },
  // A FIFO queue has a visibility timeout too, and it is still 60 seconds.
  fifo: {},
  'one-receive': { maxReceives: 1 },
  visibility: { visibility: 1080 },
};

function measure(fix?: FixId) {
  const setup = { ...NOW, ...(fix ? CHANGE[fix] : {}) };
  const result = runQueue(setup);
  return { setup, result, stranded: strandedOrders(setup, result), charges: result.effects.reduce((sum, times) => sum + times, 0) };
}

function run(fix?: FixId): Trace {
  const { setup, result, stranded, charges } = measure(fix);
  const batchSeconds = setup.secondsPerMessage * setup.batchSize;
  const ok = result.repeated === 0 && stranded === 0 && result.drainedAt !== undefined;
  const stage = observatoryStage({
    id: fix ? `cloud-skyport-charged-twice-${fix}` : 'cloud-skyport-charged-twice',
    title: L('Sixty orders on a Friday', 'Sáu mươi đơn vào thứ sáu'),
    nodes: [
      node('queue', 'queue', L(QUEUE, QUEUE), say('visibility {v} s', 'visibility {v} s', { v: setup.visibility }), 0, 160),
      node('first', 'process', L('Environment A', 'Environment A'), FUNCTION, 380, 40),
      node('second', 'process', L('Environment B', 'Environment B'), FUNCTION, 380, 280),
      node('bank', 'service', L('Payment provider', 'Cổng thanh toán'), L('12 seconds per charge', '12 giây mỗi lần trừ tiền'), 760, 160),
    ],
    links: [link('queue', 'first', L('batch', 'lô')), link('queue', 'second', L('batch', 'lô')), link('first', 'bank', 'HTTPS'), link('second', 'bank', 'HTTPS')],
  });
  stage.t.phase(L('A batch starts', 'Một lô bắt đầu'));
  stage.hop('queue', 'first', { title: L('Ten orders', 'Mười đơn hàng'), detail: say('They are hidden from everybody else for {v} seconds.', 'Chúng được giấu khỏi mọi bên khác trong {v} giây.', { v: setup.visibility }) });
  stage.hop('first', 'bank', { title: say('The batch will need {s} seconds', 'Lô này sẽ cần {s} giây', { s: batchSeconds }), detail: L('The provider has been slow since Tuesday.', 'Cổng thanh toán chậm từ thứ ba.') });
  stage.t.phase(L('Meanwhile', 'Trong lúc đó'));
  const again = setup.visibility < batchSeconds;
  if (again && result.repeated > 0) {
    stage.hop('queue', 'second', { status: 'error', title: say('After {v} seconds the same ten are visible again', 'Sau {v} giây, vẫn mười đơn đó hiện ra lại', { v: setup.visibility }), detail: L('Nobody deleted them, so the queue assumes that their consumer has died.', 'Chưa ai xoá chúng, nên hàng đợi cho rằng consumer đã chết.') });
    stage.hop('second', 'bank', { status: 'error', title: L('Charged again', 'Bị trừ tiền lần nữa'), detail: L('Environment A is alive and well, and still working on the same orders.', 'Environment A vẫn sống khoẻ, và vẫn đang xử lý chính các đơn đó.') });
  } else {
    stage.local('queue', { status: again ? 'error' : 'success', title: again ? L('Visible again, and moved away', 'Hiện ra lại, rồi bị chuyển đi') : L('The ten stay hidden', 'Mười đơn vẫn được giấu'), detail: again ? L('One receive was all they were allowed.', 'Chúng chỉ được nhận đúng một lần.') : L('Until Lambda deletes them after a successful run.', 'Cho tới khi Lambda xoá chúng sau một lần chạy thành công.') });
  }
  stage.hop('bank', 'first', {
    status: ok ? 'success' : 'error',
    title: say('{c} charges for {n} orders', '{c} lần trừ tiền cho {n} đơn', { c: charges, n: setup.messages }),
    detail: stranded > 0 ? say('{s} of these orders also lie in the dead-letter queue, as if they had failed.', '{s} đơn trong số này còn nằm trong dead-letter queue, như thể đã thất bại.', { s: stranded }) : ok ? L('One each.', 'Mỗi đơn một lần.') : L('Every invocation reports success.', 'Lần gọi nào cũng báo thành công.'),
    state: [{ id: 'charges', nodeId: 'bank', title: L('Charges per order', 'Số lần trừ tiền mỗi đơn'), columns: [L('Times', 'Số lần'), L('Orders', 'Số đơn')], rows: histogram(result.effects).map(([times, orders]): Label[] => [String(times), String(orders)]) }],
  });
  stage.t.phase(undefined);
  return finish(stage, { ok, code: ok ? 'once-each' : stranded > 0 ? 'stranded' : 'charged-twice', summary: ok ? L('Each order is charged once, however slow the provider is.', 'Mỗi đơn bị trừ tiền một lần, dù cổng thanh toán chậm tới đâu.') : stranded > 0 ? say('Nobody pays twice, and {s} paid orders sit in the dead-letter queue.', 'Không ai trả hai lần, còn {s} đơn đã trả tiền thì nằm trong dead-letter queue.', { s: stranded }) : say('{r} of {n} customers paid more than once.', '{r} trên {n} khách hàng trả tiền nhiều hơn một lần.', { r: result.repeated, n: setup.messages }) }, { charges, repeated: result.repeated, stranded, timeouts: result.timeouts });
}

function histogram(effects: number[]): [times: number, orders: number][] {
  return [...new Set(effects)].sort((a, b) => a - b).map((times) => [times, effects.filter((value) => value === times).length]);
}

const FEEDBACK: Record<FixId, LocalizedText> = {
  'longer-timeout': L('No invocation ever reached the timeout, so a longer one changes nothing. This is the same change that opened the gap in the first place: the function got more time, the queue did not.', 'Chưa lần gọi nào chạm timeout, nên tăng thêm không đổi gì. Đây cũng chính là kiểu thay đổi đã tạo ra kẽ hở ban đầu: function được thêm thời gian, còn hàng đợi thì không.'),
  partial: L('Partial responses decide what happens to a batch in which something **failed**. Nothing fails here. A useful setting for another day.', 'Partial response quyết định số phận của một lô có thứ gì đó **bị lỗi**. Ở đây không có gì lỗi. Một thiết lập hữu ích, nhưng cho dịp khác.'),
  fifo: L('A FIFO queue keeps the order within a group and drops repeated **sends**. It also has a visibility timeout, and a message that is not deleted in time is delivered again there as well.', 'Hàng đợi FIFO giữ thứ tự trong một nhóm và loại các lần **gửi** trùng. Nó cũng có visibility timeout, và message không được xoá kịp thì ở đó cũng bị giao lại.'),
  'one-receive': L('The second delivery is gone, but only because the messages are thrown out as failures while they are being processed. Somebody will redrive that queue one day and charge everyone again. And a real hiccup no longer gets a second chance.', 'Lần giao thứ hai không còn, nhưng chỉ vì các message bị vứt ra như hàng lỗi trong khi vẫn đang được xử lý. Một ngày nào đó sẽ có người đẩy lại hàng đợi ấy và trừ tiền tất cả lần nữa. Còn một trục trặc thật thì không có cơ hội thử lại.'),
  visibility: L('The queue now waits six times as long as the function may run. A slow batch stays hidden until Lambda deletes it, and a batch that really died comes back a little later.', 'Hàng đợi giờ chờ lâu gấp sáu lần thời gian function được phép chạy. Một lô chậm vẫn được giấu cho tới khi Lambda xoá nó, còn lô chết thật thì quay lại muộn hơn một chút.'),
};

const settings = (setup: QueueSetup) => ({ function: { Timeout: setup.functionTimeout, MemorySize: 1024 }, mapping: { BatchSize: setup.batchSize, FunctionResponseTypes: setup.partial ? ['ReportBatchItemFailures'] : [], ScalingConfig: { MaximumConcurrency: setup.concurrency } }, queue: { VisibilityTimeout: String(setup.visibility), RedrivePolicy: JSON.stringify({ maxReceiveCount: setup.maxReceives }) } });

export const chargedTwiceChallenge: ChallengeDefinition = {
  brief: say(
    'Customers of `shop.example` report double charges since Tuesday. That day the payment provider became slow, from {a} to {b} seconds per charge. Batches ran into the function timeout, so a colleague raised it from {c} to {d} seconds, and the errors stopped at once. The dashboard has been green since then: no errors, no timeouts, an empty dead-letter queue. The double charges began the same afternoon. The provider will stay slow until next week. The numbers are invented for this exercise.',
    'Khách của `shop.example` báo bị trừ tiền hai lần từ thứ ba. Hôm đó cổng thanh toán trở nên chậm, từ {a} lên {b} giây mỗi lần trừ. Các lô chạm timeout của function, nên một đồng nghiệp tăng nó từ {c} lên {d} giây, và lỗi dừng ngay. Từ đó bảng điều khiển toàn màu xanh: không lỗi, không timeout, dead-letter queue trống. Việc trừ tiền hai lần bắt đầu đúng chiều hôm đó. Cổng thanh toán sẽ còn chậm tới tuần sau. Các con số được đặt ra cho bài tập.',
    { a: L('1.5', '1,5'), b: NOW.secondsPerMessage, c: LAST_WEEK.functionTimeout, d: NOW.functionTimeout },
  ),
  objective: L('Every order is charged once while the provider is slow, and none ends in the dead-letter queue.', 'Mỗi đơn bị trừ tiền đúng một lần trong lúc cổng thanh toán chậm, và không đơn nào rơi vào dead-letter queue.'),
  symptom: () => run(),
  diagnostics: [
    {
      id: 'report',
      label: L('Read the durations of the function', 'Đọc thời gian chạy của function'),
      command: `aws logs filter-log-events --log-group-name /aws/lambda/${FUNCTION} --filter-pattern REPORT`,
      run: () => {
        const { setup, result } = measure();
        return [`Duration of a full batch   ${setup.secondsPerMessage * setup.batchSize} s`, `Invocations                ${result.invocations}`, `Status: timeout            ${result.timeouts}`].join('\n');
      },
    },
    { id: 'function', label: L('Show the function and its event source', 'Xem function và event source của nó'), command: `aws lambda get-function-configuration --function-name ${FUNCTION}; aws lambda list-event-source-mappings --function-name ${FUNCTION}`, run: () => JSON.stringify({ ...settings(NOW).function, ...settings(NOW).mapping }, null, 2) },
    { id: 'queue', label: L('Show the attributes of the queue', 'Xem thuộc tính của hàng đợi'), command: `aws sqs get-queue-attributes --queue-url …/${QUEUE} --attribute-names VisibilityTimeout RedrivePolicy`, run: () => JSON.stringify({ Attributes: settings(NOW).queue }, null, 2) },
    {
      id: 'messages',
      label: L('Count how often each message ID was handled', 'Đếm mỗi message ID được xử lý mấy lần'),
      command: 'logs insights: stats count(*) as times by messageId | stats count(*) as orders by times',
      run: () => ['times   orders', ...histogram(measure().result.effects).map(([times, orders]) => `${String(times).padEnd(8)}${orders}`)].join('\n'),
    },
    {
      id: 'last-week',
      label: L('Run the same count for last week', 'Đếm như vậy cho tuần trước'),
      command: 'logs insights: the same query, seven days earlier',
      run: () => ['times   orders', ...histogram(runQueue(LAST_WEEK).effects).map(([times, orders]) => `${String(times).padEnd(8)}${orders}`)].join('\n'),
    },
  ],
  fixes: [
    { id: 'longer-timeout', label: L('Raise the function timeout further, to 900 seconds', 'Tăng tiếp timeout của function, lên 900 giây') },
    { id: 'partial', label: L('Turn on `ReportBatchItemFailures`', 'Bật `ReportBatchItemFailures`') },
    { id: 'visibility', label: L('Set the visibility timeout of the queue to 1,080 seconds', 'Đặt visibility timeout của hàng đợi thành 1.080 giây') },
    { id: 'fifo', label: L('Replace the queue with a FIFO queue, for exactly-once processing', 'Thay bằng hàng đợi FIFO để xử lý đúng một lần') },
    { id: 'one-receive', label: L('Set `maxReceiveCount` to 1, so that nothing is delivered twice', 'Đặt `maxReceiveCount` bằng 1 để không gì được giao hai lần') },
  ],
  attempt(fixId) {
    const known = (Object.keys(CHANGE) as FixId[]).find((id) => id === fixId);
    const trace = run(known);
    return { solved: trace.outcome.ok, trace, feedback: known ? FEEDBACK[known] : L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L('No invocation failed, yet the same message ID was handled twice. Who hands out a message a second time, and when?', 'Không lần gọi nào lỗi, vậy mà cùng một message ID được xử lý hai lần. Ai phát một message ra lần thứ hai, và khi nào?'),
    L('Put three durations next to each other: how long a batch takes, how long the function may run, and how long the queue waits.', 'Đặt ba khoảng thời gian cạnh nhau: một lô mất bao lâu, function được chạy bao lâu, và hàng đợi chờ bao lâu.'),
    say('A batch takes {s} seconds and the queue gives it {v}. Lambda checks that relation when the event source is created or changed, but not when somebody changes the timeout of the function.', 'Một lô mất {s} giây còn hàng đợi cho nó {v}. Lambda kiểm tra quan hệ này khi tạo hoặc sửa event source, nhưng không kiểm tra khi ai đó đổi timeout của function.', { s: NOW.secondsPerMessage * NOW.batchSize, v: NOW.visibility }),
  ],
  solution: say(
    'A message is hidden, not removed, while a consumer works on it. After {v} seconds the queue showed the orders again, and a second environment charged them while the first was still busy. With the old timeout of 30 seconds no run could outlive the queue’s patience. Runs that were cut off also repeated charges, but they showed up as errors. The longer timeout hid the errors and let two runs overlap. Set the visibility timeout to at least six times the function timeout, plus the batch window if you use one, and change the two together. That closes this gap, but SQS standard queues still deliver at least once. The real protection for money is an idempotent handler: send the order ID as the idempotency key of the charge, the same one on every attempt. A row in your own table is not enough: if the run dies between the row and the charge, the retry skips an unpaid order. With the key, a second delivery costs time and nothing else.',
    'Trong lúc consumer làm việc, message chỉ bị giấu đi chứ không bị xoá. Sau {v} giây, hàng đợi cho các đơn hiện ra lại, và một environment thứ hai trừ tiền chúng trong khi cái đầu vẫn đang bận. Với timeout cũ 30 giây, không lần chạy nào kéo dài quá mức kiên nhẫn của hàng đợi. Những lần bị cắt ngang cũng làm lặp lại việc trừ tiền, nhưng chúng hiện ra thành lỗi. Timeout dài hơn đã che các lỗi đó và để hai lần chạy chồng lên nhau. Hãy đặt visibility timeout ít nhất gấp sáu lần timeout của function, cộng batch window nếu có dùng, và luôn đổi hai con số cùng nhau. Như vậy là bịt được kẽ hở này, nhưng hàng đợi SQS standard vẫn giao ít nhất một lần. Thứ thật sự bảo vệ đồng tiền là một handler idempotent: gửi mã đơn hàng làm idempotency key của lần trừ tiền, lần thử nào cũng dùng đúng key đó. Chỉ ghi một dòng vào bảng của mình thì chưa đủ: nếu lần chạy chết giữa lúc ghi dòng và lúc trừ tiền, lần thử lại sẽ bỏ qua một đơn chưa trả tiền. Có key đó, lần giao thứ hai chỉ tốn thời gian, không tốn gì khác.',
    { v: NOW.visibility },
  ),
};
