import { L, type LocalizedText } from '@techverse/i18n';
import type { ChallengeDefinition, Label, Trace } from '@techverse/lab-engine';
import { say } from '../../text';
import { finish, link, node, observatoryStage } from '../cost-observatory/observatory';
import { consume, EVENTS, eventTime, KEYS, SOURCE_BUCKET, staleKeys, truth, type Consumer } from './copies';

/**
 * Challenge: a table built from S3 events sometimes shows an older state than
 * the bucket. Nothing fails; messages arrive late, twice, or in the wrong order.
 */

type FixId = 'sort-batch' | 'dedupe' | 'fifo-queue' | 'visibility' | 'sequencer';

/** What the consumer does after each change. A refused queue and a longer timeout leave it as it is. */
const CONSUMER: Record<FixId, Consumer> = { 'sort-batch': 'sort-batch', dedupe: 'dedupe', 'fifo-queue': 'last-arrival', visibility: 'last-arrival', sequencer: 'sequencer' };

function run(fix?: FixId): Trace {
  const table = consume(fix ? CONSUMER[fix] : 'last-arrival');
  const stale = staleKeys(table);
  const ok = stale.length === 0;
  const stage = observatoryStage({
    id: fix ? `cloud-s3-stale-catalogue-${fix}` : 'cloud-s3-stale-catalogue',
    title: L('A catalogue built from events', 'Một danh mục dựng từ sự kiện'),
    nodes: [
      node('app', 'service', L('orders-app', 'orders-app'), L('writes order files', 'ghi file đơn hàng'), 0, 160),
      node('bucket', 'storage', L('Orders bucket', 'Bucket đơn hàng'), L('versioned', 'có versioning'), 280, 160),
      node('queue', 'queue', L('SQS queue', 'Hàng đợi SQS'), L('standard', 'loại standard'), 560, 160),
      node('indexer', 'process', L('Indexer', 'Bộ lập chỉ mục'), 'catalogue-writer', 840, 160),
      node('table', 'database', L('Catalogue', 'Danh mục'), L('one row per order', 'mỗi đơn một dòng'), 1120, 160),
    ],
    links: [link('app', 'bucket', 'PUT'), link('bucket', 'queue', L('event notification', 'event notification')), link('queue', 'indexer', L('batches', 'từng lô')), link('indexer', 'table', L('upsert', 'upsert'))],
  });
  stage.t.phase(L('Writes', 'Ghi'));
  stage.hop('app', 'bucket', { title: L('Each order file is written twice within two seconds', 'Mỗi file đơn hàng được ghi hai lần trong hai giây'), detail: L('First when it is paid, then when it ships or is refunded.', 'Lần đầu khi thanh toán, lần sau khi giao hàng hoặc hoàn tiền.') });
  stage.hop('bucket', 'queue', { title: L('One notification per write', 'Mỗi lần ghi một notification'), detail: L('S3 sends them separately and at least once.', 'S3 gửi chúng riêng rẽ và ít nhất một lần.') });
  stage.t.phase(L('Index', 'Lập chỉ mục'));
  stage.hop('queue', 'indexer', { title: say('{n} messages', '{n} message', { n: EVENTS.length }), detail: L('All of them are processed without an error and deleted from the queue.', 'Tất cả được xử lý không lỗi và xoá khỏi hàng đợi.') });
  stage.hop('indexer', 'table', {
    status: ok ? 'success' : 'error',
    title: ok ? L('Every row shows the latest write', 'Mọi dòng cho thấy lần ghi mới nhất') : say('{n} of {t} rows are out of date', '{n} trên {t} dòng đã lỗi thời', { n: stale.length, t: KEYS.length }),
    detail: ok ? L('Late and repeated messages changed nothing.', 'Các message tới trễ và lặp lại không thay đổi gì.') : L('The rows are wrong and will stay wrong until that order is written again.', 'Các dòng này sai và sẽ cứ sai cho tới khi đơn hàng đó được ghi lần nữa.'),
    state: [{ id: 'table', nodeId: 'table', title: L('Catalogue against bucket', 'Danh mục so với bucket'), columns: ['Key', L('Catalogue', 'Danh mục'), 'Bucket'], rows: KEYS.map((key): Label[] => [key, table.get(key)?.status ?? '-', truth(key).status]) }],
  });
  stage.t.phase(undefined);
  return finish(stage, { ok, code: ok ? 'in-step' : 'stale-rows', summary: ok ? L('The catalogue agrees with the bucket, whatever the order of delivery.', 'Danh mục khớp với bucket, dù message tới theo thứ tự nào.') : say('{n} orders show an older status than their file.', '{n} đơn hàng hiện trạng thái cũ hơn file của chúng.', { n: stale.length }) }, { stale: stale.length });
}

const FEEDBACK: Record<FixId, LocalizedText> = {
  'sort-batch': L('Order 1041 is right now, because both of its messages were in one batch. The messages of 1042 came in two batches, and no sorting inside a batch can see across that gap.', 'Đơn 1041 giờ đã đúng, vì cả hai message của nó nằm chung một lô. Message của 1042 tới trong hai lô, và sắp xếp bên trong một lô thì không thể nhìn sang lô khác.'),
  dedupe: L('The repeated message of 1043 is ignored now. But 1041 and 1042 had no duplicates. Two different, valid messages arrived in the wrong order.', 'Message lặp của 1043 giờ bị bỏ qua. Nhưng 1041 và 1042 đâu có message trùng. Đó là hai message khác nhau, đều hợp lệ, chỉ tới sai thứ tự.'),
  'fifo-queue': L('S3 does not accept a FIFO queue as a notification destination, so the configuration stays as it was. Through EventBridge you can reach one, but a FIFO queue keeps the order in which messages **enter** it. It cannot repair an order that was lost before.', 'S3 không chấp nhận hàng đợi FIFO làm đích notification, nên cấu hình vẫn như cũ. Đi qua EventBridge thì tới được, nhưng hàng đợi FIFO giữ thứ tự mà message **đi vào** nó. Nó không sửa được một thứ tự đã mất từ trước đó.'),
  visibility: L('Nothing changed. The visibility timeout matters when a consumer is slow or fails. This one finished every message long before the timeout.', 'Không có gì thay đổi. Visibility timeout chỉ quan trọng khi consumer chậm hoặc bị lỗi. Consumer này xử lý xong mọi message từ lâu trước khi hết timeout.'),
  sequencer: L('The row now remembers the `sequencer` of the write it shows, and a conditional update refuses anything that is not newer. Late messages and duplicates both lose.', 'Giờ mỗi dòng nhớ `sequencer` của lần ghi mà nó đang hiện, và lệnh update có điều kiện từ chối mọi thứ không mới hơn. Message trễ và message trùng đều thua.'),
};

function compare(): string {
  const table = consume('last-arrival');
  return [`${'key'.padEnd(20)}${'catalogue'.padEnd(12)}bucket`, ...KEYS.map((key) => `${key.padEnd(20)}${(table.get(key)?.status ?? '-').padEnd(12)}${truth(key).status}`)].join('\n');
}

const log = () => [`${'batch'.padEnd(7)}${'key'.padEnd(20)}${'eventTime'.padEnd(27)}${'sequencer'.padEnd(17)}status`, ...EVENTS.map((event) => `${String(event.batch).padEnd(7)}${event.key.padEnd(20)}${eventTime(event.at).padEnd(27)}${event.sequencer.padEnd(17)}${event.status}`)].join('\n');

export const staleCatalogueChallenge: ChallengeDefinition = {
  brief: L(
    'Support looks up orders in a catalogue table. An indexer fills it: every PUT to the orders bucket sends an event to an SQS queue, the indexer takes the messages in batches and writes one row per order. After a busy evening some orders show "paid" although their file says "shipped" or "refunded". No message failed, the queue is empty, and the dead-letter queue is empty too. Yesterday\'s wrong rows were corrected by hand; tonight there are new ones.',
    'Bộ phận hỗ trợ tra đơn hàng trong một bảng danh mục. Một bộ lập chỉ mục điền bảng này: mỗi lệnh PUT vào bucket đơn hàng gửi một sự kiện tới hàng đợi SQS, bộ lập chỉ mục lấy message theo lô và ghi mỗi đơn một dòng. Sau một buổi tối đông khách, vài đơn hiện "paid" dù file của chúng ghi "shipped" hoặc "refunded". Không message nào lỗi, hàng đợi trống, dead-letter queue cũng trống. Các dòng sai hôm qua đã được sửa tay; tối nay lại có dòng mới.',
  ),
  objective: L('After all messages are processed, every row shows the last write of its order, in whatever order the messages arrive.', 'Sau khi mọi message được xử lý, mỗi dòng cho thấy lần ghi cuối của đơn hàng, dù message tới theo thứ tự nào.'),
  symptom: () => run(),
  diagnostics: [
    { id: 'compare', label: L('Compare the catalogue with the files', 'So danh mục với các file'), command: 'python compare_catalogue.py --since 18:00', run: compare },
    { id: 'messages', label: L('List the messages in the order the indexer handled them', 'Liệt kê message theo thứ tự bộ lập chỉ mục đã xử lý'), command: 'grep "handled" indexer.log', run: log },
    { id: 'code', label: L('Read the code of the indexer', 'Đọc mã của bộ lập chỉ mục'), command: 'cat indexer.sql', run: () => ['INSERT INTO catalogue (order_key, version_id, status)', 'VALUES (:key, :version_id, :status)', 'ON CONFLICT (order_key) DO UPDATE', '  SET version_id = EXCLUDED.version_id, status = EXCLUDED.status;'].join('\n') },
    { id: 'config', label: L('Show the notification configuration', 'Xem cấu hình notification'), command: `aws s3api get-bucket-notification-configuration --bucket ${SOURCE_BUCKET}`, run: () => JSON.stringify({ QueueConfigurations: [{ Id: 'orders-to-indexer', QueueArn: 'arn:aws:sqs:eu-west-1:123456789012:order-files', Events: ['s3:ObjectCreated:*'], Filter: { Key: { FilterRules: [{ Name: 'Prefix', Value: 'orders/' }] } } }] }, null, 2) },
    {
      id: 'queue',
      label: L('Count messages and writes', 'Đếm message và số lần ghi'),
      command: 'python count_messages.py --since 18:00',
      run: () => [`writes to the bucket      ${new Set(EVENTS.map((event) => event.key + event.versionId)).size}`, `messages handled          ${EVENTS.length}`, 'messages failed           0', 'messages in the DLQ       0'].join('\n'),
    },
  ],
  fixes: [
    { id: 'fifo-queue', label: L('Send the notifications to an SQS FIFO queue', 'Gửi notification tới hàng đợi SQS FIFO') },
    { id: 'sort-batch', label: L('Sort each batch by `eventTime` before writing', 'Sắp mỗi lô theo `eventTime` trước khi ghi') },
    { id: 'visibility', label: L('Raise the visibility timeout of the queue to 15 minutes', 'Tăng visibility timeout của hàng đợi lên 15 phút') },
    { id: 'dedupe', label: L('Remember processed version IDs and skip repeated messages', 'Nhớ các version ID đã xử lý và bỏ qua message lặp') },
    { id: 'sequencer', label: L('Store the `sequencer` in the row and update only when the new one is greater', 'Lưu `sequencer` vào dòng và chỉ cập nhật khi giá trị mới lớn hơn') },
  ],
  attempt(fixId) {
    const known = (Object.keys(CONSUMER) as FixId[]).find((id) => id === fixId);
    const trace = run(known);
    return { solved: trace.outcome.ok, trace, feedback: known ? FEEDBACK[known] : L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L('More messages were handled than objects were written. What does "at least once" allow, and what does it not promise?', 'Số message được xử lý nhiều hơn số lần ghi. "Ít nhất một lần" cho phép điều gì, và không hứa điều gì?'),
    L('Read the event times from top to bottom. For which orders does the older write come last?', 'Đọc cột thời gian từ trên xuống. Với đơn nào thì lần ghi cũ hơn lại tới sau cùng?'),
    L('The `ON CONFLICT` clause accepts every message. S3 puts a value into each PUT and DELETE event that lets you compare two events of the same key.', 'Mệnh đề `ON CONFLICT` chấp nhận mọi message. S3 đặt vào mỗi sự kiện PUT và DELETE một giá trị cho phép so hai sự kiện của cùng một key.'),
  ],
  solution: L(
    'S3 delivers notifications at least once and does not keep their order, and a standard SQS queue makes the same two reservations. A consumer that writes whatever came last ends up with whatever came last. The fix is to compare in the place where the row is written: store `sequencer`, and update only if the new value is greater. Pad the shorter value with zeros on the left before you compare, and compare only events of the same key. The condition has to be part of the statement (`ON CONFLICT … DO UPDATE … WHERE`), because two workers can hold messages of one order at the same time. A second good answer is to treat the event as a hint, and read the current object from S3 before writing the row.',
    'S3 gửi notification ít nhất một lần và không giữ thứ tự, còn hàng đợi SQS standard cũng có đúng hai điều bảo lưu đó. Consumer nào ghi thứ tới sau cùng thì sẽ còn lại thứ tới sau cùng. Cách sửa là so sánh ngay tại nơi ghi dòng: lưu `sequencer`, và chỉ cập nhật khi giá trị mới lớn hơn. Hãy thêm số 0 vào bên trái giá trị ngắn hơn trước khi so, và chỉ so các sự kiện của cùng một key. Điều kiện phải nằm trong chính câu lệnh (`ON CONFLICT … DO UPDATE … WHERE`), vì hai worker có thể cùng lúc cầm message của một đơn. Một lời giải tốt khác là coi sự kiện như lời nhắc, và đọc object hiện tại từ S3 trước khi ghi dòng.',
  ),
};
