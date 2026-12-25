import { L } from '@techverse/i18n';
import type { Label, StatePanel, Trace } from '@techverse/lab-engine';
import { say } from '../../text';
import { finish, link, node, observatoryStage } from '../cost-observatory/observatory';
import { runQueue, type QueueSetup } from './skyport';

/**
 * Visualization: the life of an execution environment, a client that gives up
 * before the function does, and one bad message in a batch of ten.
 */

/** Milliseconds, chosen for the exercise. */
const INIT = 900;
const HANDLER = 60;

export function environmentScenario(): Trace {
  const stage = observatoryStage({
    id: 'cloud-skyport-environments',
    title: L('Cold, warm, and two at once', 'Lạnh, ấm, và hai cái cùng lúc'),
    nodes: [
      node('client', 'client', L('shop.example', 'shop.example'), L('asks for a price', 'hỏi giá'), 0, 160),
      node('api', 'router', L('API Gateway', 'API Gateway'), 'HTTP API', 280, 160),
      node('lambda', 'service', L('Lambda service', 'Dịch vụ Lambda'), L('finds an environment', 'tìm một environment'), 560, 160),
      node('one', 'process', L('Environment 1', 'Environment 1'), '1,024 MB', 860, 60),
      node('two', 'process', L('Environment 2', 'Environment 2'), '1,024 MB', 860, 260),
    ],
    links: [link('client', 'api', 'HTTPS'), link('api', 'lambda', L('invoke', 'invoke')), link('lambda', 'one', L('event', 'sự kiện')), link('lambda', 'two', L('event', 'sự kiện'))],
  });
  const state = (first: Label, second: Label): StatePanel[] => [{ id: 'environments', nodeId: 'lambda', title: L('Execution environments', 'Các execution environment'), rows: [{ label: '1', value: first }, { label: '2', value: second }] }];
  const none = L('does not exist', 'chưa tồn tại');
  stage.t.phase(L('First request', 'Request đầu tiên'));
  stage.hop('client', 'api', { title: L('GET /price/42', 'GET /price/42'), detail: L('Nobody has called this function for hours.', 'Nhiều giờ rồi không ai gọi function này.') });
  stage.hop('api', 'lambda', { title: L('Is an environment free?', 'Có environment nào rảnh không?'), detail: L('There is none. Lambda has to create one.', 'Không có. Lambda phải tạo một cái.'), state: state(none, none) });
  stage.hop('lambda', 'one', { status: 'info', title: say('Init: {i} ms', 'Init: {i} ms', { i: INIT }), detail: L('Download the code, start the runtime, run everything outside the handler: imports, configuration, the database connection. This is the **cold start**, and it is billed.', 'Tải mã, khởi động runtime, chạy mọi thứ nằm ngoài handler: import, cấu hình, kết nối cơ sở dữ liệu. Đây là **cold start**, và nó có tính tiền.'), state: state(L('init', 'đang init'), none), duration: 1100 });
  stage.local('one', { title: say('Handler: {h} ms', 'Handler: {h} ms', { h: HANDLER }), detail: say('The customer waited {t} ms in all.', 'Khách hàng chờ tổng cộng {t} ms.', { t: INIT + HANDLER }), state: state(L('running', 'đang chạy'), none) });
  stage.t.phase(L('A second later', 'Một giây sau'));
  stage.hop('api', 'lambda', { title: L('The next request', 'Request kế tiếp'), detail: L('Environment 1 was frozen after the answer, with its memory and its open connection.', 'Environment 1 được đóng băng sau khi trả lời, giữ nguyên bộ nhớ và kết nối đang mở.'), state: state(L('frozen, free', 'đóng băng, rảnh'), none) });
  stage.hop('lambda', 'one', { status: 'success', title: say('Warm: {h} ms', 'Ấm: {h} ms', { h: HANDLER }), detail: L('Only the handler runs. This is why connections and clients belong outside the handler.', 'Chỉ handler chạy. Vì vậy kết nối và các client nên được tạo bên ngoài handler.') });
  stage.t.phase(L('Two at the same moment', 'Hai request cùng một lúc'));
  stage.hop('api', 'lambda', { title: L('Two requests arrive together', 'Hai request tới cùng lúc'), detail: L('An environment handles one request at a time. The first gets number 1.', 'Mỗi environment chỉ xử lý một request tại một thời điểm. Cái đầu tiên nhận số 1.'), state: state(L('running', 'đang chạy'), none) });
  stage.hop('lambda', 'two', { status: 'info', title: L('Another cold start', 'Thêm một cold start'), detail: L('The second request does not wait for number 1. It gets a new environment, and a second database connection with it.', 'Request thứ hai không chờ số 1. Nó nhận một environment mới, kèm theo kết nối cơ sở dữ liệu thứ hai.'), state: state(L('running', 'đang chạy'), L('init', 'đang init')) });
  stage.t.phase(undefined);
  return finish(stage, { ok: true, code: 'concurrency-two', summary: L('Concurrency is the number of environments in use at one moment. Cold starts happen when that number rises, not only after a quiet night.', 'Concurrency là số environment đang dùng tại một thời điểm. Cold start xảy ra mỗi khi con số đó tăng, không chỉ sau một đêm vắng.') }, { cold: INIT + HANDLER, warm: HANDLER, environments: 2 });
}

const GATEWAY_LIMIT = 30;
const REPORT_SECONDS = 42;

export function gatewayScenario(): Trace {
  const stage = observatoryStage({
    id: 'cloud-skyport-gateway-limit',
    title: L('The door closes before the work is done', 'Cửa đóng trước khi xong việc'),
    nodes: [
      node('client', 'client', L('Back office', 'Văn phòng'), L('wants a report', 'cần một báo cáo'), 0, 160),
      node('api', 'router', L('API Gateway', 'API Gateway'), L('HTTP API, 30 s', 'HTTP API, 30 s'), 340, 160),
      node('function', 'process', L('build-report', 'build-report'), L('timeout 5 minutes', 'timeout 5 phút'), 700, 160),
      node('store', 'storage', L('Reports', 'Báo cáo'), 'S3', 1000, 160),
    ],
    links: [link('client', 'api', 'HTTPS'), link('api', 'function', L('synchronous invoke', 'gọi đồng bộ')), link('function', 'store', 'PUT')],
  });
  const runs = (n: number): StatePanel[] => [{ id: 'runs', nodeId: 'function', title: L('Reports being built', 'Số báo cáo đang dựng'), rows: [{ label: L('Invocations', 'Số lần gọi'), value: String(n), changed: true }] }];
  stage.t.phase(L('First try', 'Lần thử đầu'));
  stage.hop('client', 'api', { title: L('POST /reports', 'POST /reports'), detail: say('This month the report takes {s} seconds. Last month it was 20.', 'Tháng này báo cáo mất {s} giây. Tháng trước là 20.', { s: REPORT_SECONDS }) });
  stage.hop('api', 'function', { title: L('Invoke and wait', 'Gọi và chờ'), detail: L('The function has a timeout of five minutes. The team raised it on purpose.', 'Function có timeout năm phút. Đội đã cố ý tăng nó lên.'), state: runs(1) });
  stage.hop('api', 'client', { status: 'error', title: say('Error after {g} seconds', 'Lỗi sau {g} giây', { g: GATEWAY_LIMIT }), detail: L('An HTTP API waits at most 30 seconds for its integration. The timeout of the function has no influence on that.', 'HTTP API chờ integration tối đa 30 giây. Timeout của function không ảnh hưởng gì tới con số đó.') });
  stage.t.phase(L('Second try', 'Lần thử thứ hai'));
  stage.hop('client', 'api', { title: L('The user clicks again', 'Người dùng bấm lại'), detail: L('What else should they do?', 'Họ còn biết làm gì khác?') });
  stage.hop('api', 'function', { status: 'error', title: L('A second report starts', 'Báo cáo thứ hai bắt đầu'), detail: L('The first one is still running. Nobody told it that the client has gone.', 'Cái đầu vẫn đang chạy. Không ai báo cho nó biết client đã bỏ đi.'), state: runs(2) });
  stage.hop('function', 'store', { title: say('Report 1 finished after {s} seconds', 'Báo cáo 1 xong sau {s} giây', { s: REPORT_SECONDS }), detail: L('Complete, correct, paid for, and nobody is listening.', 'Đầy đủ, chính xác, đã trả tiền, và không còn ai chờ nhận.') });
  stage.local('api', { status: 'info', title: L('A better contract', 'Một giao kèo tốt hơn'), detail: L('Accept the job, put it on a queue, answer 202 with an ID at once, and let the client ask for the result.', 'Nhận việc, đưa vào hàng đợi, trả lời ngay 202 kèm một ID, rồi để client quay lại hỏi kết quả.') });
  stage.t.phase(undefined);
  return finish(stage, { ok: false, code: 'gateway-timeout', summary: L('The shortest timeout on the path decides, and the work behind it goes on without a reader.', 'Timeout ngắn nhất trên đường đi mới là cái quyết định, còn công việc phía sau vẫn chạy dù không còn ai đọc.') }, { gateway: GATEWAY_LIMIT, seconds: REPORT_SECONDS, invocations: 2 });
}

/** Ten orders, one of them malformed. */
export const POISON_BATCH: QueueSetup = { messages: 10, poison: [6], secondsPerMessage: 1, batchSize: 10, concurrency: 1, functionTimeout: 30, visibility: 180, partial: false, maxReceives: 5, connections: 40 };

export function poisonScenario(): Trace {
  const whole = runQueue(POISON_BATCH);
  const reported = runQueue({ ...POISON_BATCH, partial: true });
  const first = whole.effects[0] ?? 0;
  const stage = observatoryStage({
    id: 'cloud-skyport-poison-message',
    title: L('One bad message in a batch of ten', 'Một message hỏng trong lô mười cái'),
    nodes: [
      node('queue', 'queue', L('SQS queue', 'Hàng đợi SQS'), L('visibility 180 s', 'visibility 180 s'), 0, 160),
      node('function', 'process', L('charge-orders', 'charge-orders'), L('batch size 10', 'batch size 10'), 380, 160),
      node('bank', 'service', L('Payment provider', 'Cổng thanh toán'), L('charges cards', 'trừ tiền thẻ'), 760, 60),
      node('dlq', 'queue', L('Dead-letter queue', 'Dead-letter queue'), L('after 5 receives', 'sau 5 lần nhận'), 760, 280),
    ],
    links: [link('queue', 'function', L('batches', 'từng lô')), link('function', 'bank', 'HTTPS'), link('queue', 'dlq', L('redrive policy', 'redrive policy'))],
  });
  const charges = (n: number): StatePanel[] => [{ id: 'charges', nodeId: 'bank', title: L('Charges per order', 'Số lần trừ tiền mỗi đơn'), rows: [{ label: L('Orders 1 to 6', 'Đơn 1 tới 6'), value: String(n), changed: true }, { label: L('Order 7, malformed', 'Đơn 7, hỏng'), value: '0' }] }];
  stage.t.phase(L('First delivery', 'Lần giao đầu tiên'));
  stage.hop('queue', 'function', { title: L('Ten messages', 'Mười message'), detail: L('They are now invisible to other consumers for 180 seconds.', 'Trong 180 giây, các consumer khác không thấy chúng nữa.') });
  stage.hop('function', 'bank', { title: L('Orders 1 to 6 are charged', 'Đơn 1 tới 6 bị trừ tiền'), detail: L('One after the other.', 'Lần lượt từng đơn.'), state: charges(1) });
  stage.local('function', { status: 'error', title: L('Order 7 throws', 'Đơn 7 ném lỗi'), detail: L('Its amount is missing. The invocation fails, and 8 to 10 are never tried.', 'Nó thiếu số tiền. Lần gọi thất bại, và đơn 8 tới 10 chưa hề được thử.') });
  stage.hop('function', 'queue', { status: 'error', title: L('A failed batch means all ten', 'Lô lỗi nghĩa là cả mười'), detail: L('Lambda deletes nothing. It does not know that six of them were done.', 'Lambda không xoá message nào. Nó không biết sáu cái trong đó đã xong.') });
  stage.t.phase(L('And again', 'Rồi lại nữa'));
  stage.hop('queue', 'function', { title: L('The same ten, three minutes later', 'Vẫn mười cái đó, ba phút sau'), detail: L('The visibility timeout is over.', 'Visibility timeout đã hết.') });
  stage.hop('function', 'bank', { status: 'error', title: say('After {n} deliveries', 'Sau {n} lần giao', { n: whole.invocations }), detail: say('Orders 1 to 6 were charged {n} times each. Orders 8 to 10 were never charged.', 'Đơn 1 tới 6 bị trừ tiền {n} lần mỗi đơn. Đơn 8 tới 10 chưa bị trừ lần nào.', { n: first }), state: charges(first) });
  stage.hop('queue', 'dlq', { status: 'error', title: say('{n} messages in the dead-letter queue', '{n} message trong dead-letter queue', { n: whole.dead.length }), detail: L('The good ones went there together with the bad one.', 'Các message lành cũng vào đó cùng với cái hỏng.') });
  stage.t.phase(L('With a partial batch response', 'Với partial batch response'));
  stage.hop('function', 'queue', { status: 'success', title: say('Only {n} message returns', 'Chỉ {n} message quay lại', { n: reported.dead.length }), detail: L('The handler catches the error, goes on, and returns the ID of message 7 in `batchItemFailures`. The other nine are deleted after one delivery.', 'Handler bắt lỗi, làm tiếp, rồi trả về ID của message 7 trong `batchItemFailures`. Chín cái còn lại được xoá sau đúng một lần giao.') });
  stage.t.phase(undefined);
  return finish(stage, { ok: false, code: 'batch-repeated', summary: say('One malformed order caused {n} charges for each of its neighbours.', 'Một đơn hỏng khiến mỗi đơn đứng trước nó bị trừ tiền {n} lần.', { n: first }) }, { charges: first, dead: whole.dead.length, deadWithPartial: reported.dead.length, repeatedWithPartial: reported.repeated });
}
