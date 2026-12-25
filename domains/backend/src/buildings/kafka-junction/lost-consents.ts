import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type Trace } from '@techverse/lab-engine';
import { psqlTable } from '../../psql';
import { say } from '../../text';
import { applyTo, clean, type LogRecord } from './compaction';
import { terminal } from './kafka';

/**
 * Challenge: consents are published to a compacted topic with the customer id
 * as the key, but one record only speaks about one channel. A later consent for
 * SMS overtakes the one for email, and nobody notices until a consumer rebuilds
 * its store. Only a key that names the whole thing described by the value helps.
 *
 * Simplified: the topic is shown as one partition, the cleaner has just run,
 * and each fix is tried on a topic that received the whole history again.
 */

type FixId = 'retention' | 'min-lag' | 'policy-delete' | 'partitions' | 'composite-key';

interface Setup {
  key: 'customer' | 'customer-channel';
  policy: 'compact' | 'delete';
  retentionDays: number;
  minLagDays: number;
  partitions: number;
}

interface Consent {
  day: number;
  customer: string;
  channel: 'email' | 'sms' | 'push';
  granted: boolean;
}

const TODAY = 120;
/** `segment.ms` is seven days: newer records are still in the active segment. */
const SEGMENT_DAYS = 7;
const HOURS = 24;

const EVENTS: Consent[] = [
  { day: 3, customer: 'c-301', channel: 'email', granted: true },
  { day: 5, customer: 'c-302', channel: 'email', granted: true },
  { day: 9, customer: 'c-303', channel: 'sms', granted: true },
  { day: 14, customer: 'c-301', channel: 'sms', granted: true },
  { day: 20, customer: 'c-304', channel: 'email', granted: true },
  { day: 28, customer: 'c-305', channel: 'push', granted: true },
  { day: 41, customer: 'c-302', channel: 'email', granted: false },
  { day: 47, customer: 'c-305', channel: 'email', granted: true },
  { day: 63, customer: 'c-306', channel: 'email', granted: true },
  { day: 70, customer: 'c-304', channel: 'push', granted: true },
  { day: 88, customer: 'c-303', channel: 'email', granted: true },
  { day: 101, customer: 'c-306', channel: 'sms', granted: true },
  { day: 112, customer: 'c-307', channel: 'email', granted: true },
  { day: 118, customer: 'c-301', channel: 'push', granted: true },
];

const BASE: Setup = { key: 'customer', policy: 'compact', retentionDays: 7, minLagDays: 0, partitions: 3 };
const SETUPS: Record<FixId, Setup> = {
  retention: { ...BASE, retentionDays: 365 },
  'min-lag': { ...BASE, minLagDays: 30 },
  'policy-delete': { ...BASE, policy: 'delete' },
  partitions: { ...BASE, partitions: 12 },
  'composite-key': { ...BASE, key: 'customer-channel' },
};

const valueOf = (event: Consent) => JSON.stringify({ customer: event.customer, channel: event.channel, granted: event.granted });

function publish(setup: Setup): LogRecord[] {
  return EVENTS.map((event, offset) => ({ offset, key: setup.key === 'customer' ? event.customer : `${event.customer}:${event.channel}`, value: valueOf(event), at: event.day * HOURS }));
}

/** What is on disk today. `retention.ms` only counts for the policy `delete`. */
function onDisk(setup: Setup): LogRecord[] {
  const log = publish(setup);
  if (setup.policy === 'delete') return log.filter((record) => TODAY * HOURS - record.at <= setup.retentionDays * HOURS);
  const activeFrom = log.find((record) => record.at > (TODAY - SEGMENT_DAYS) * HOURS)?.offset ?? log.length;
  return clean(log, activeFrom, TODAY * HOURS, { deleteRetention: HOURS, minLag: setup.minLagDays * HOURS });
}

/** The mail service stores one row per customer and channel, whatever the record key is. */
function rebuild(log: LogRecord[]): Map<string, string> {
  const rows = log.flatMap((record) => {
    const event = JSON.parse(record.value ?? '{}') as Partial<Consent>;
    return [{ ...record, key: `${event.customer ?? '?'}:${event.channel ?? '?'}`, value: event.granted ? 'yes' : 'no' }];
  });
  return applyTo(new Map(), rows);
}

const granted = (store: Map<string, string>) => [...store].filter(([, value]) => value === 'yes').map(([key]) => key).sort();
const byChannel = (keys: string[], channel: string) => keys.filter((key) => key.endsWith(`:${channel}`));

const TRUTH = granted(rebuild(publish(BASE)));

function printed(log: LogRecord[]): string[] {
  return log.map((record) => `Offset:${record.offset}\t${record.key}\t${record.value ?? 'null'}`);
}

function simulate(fix?: FixId): Trace {
  const setup = fix ? SETUPS[fix] : BASE;
  const log = onDisk(setup);
  const found = granted(rebuild(log));
  const missing = TRUTH.filter((key) => !found.includes(key));
  const mails = byChannel(found, 'email').length;
  const expected = byChannel(TRUTH, 'email').length;
  const ok = missing.length === 0;
  const t = traceBuilder({
    id: fix ? `backend-kafka-consents-${fix}` : 'backend-kafka-consents',
    title: L('Four months of consents, then a rebuild', 'Bốn tháng dữ liệu đồng ý, rồi dựng lại từ đầu'),
    nodes: [
      { id: 'consent', kind: 'server', label: L('Consent service', 'Dịch vụ quản lý đồng ý'), caption: L('has the table', 'giữ bảng gốc'), position: { x: 0, y: 0 } },
      { id: 'topic', kind: 'queue', label: same('customer-consents'), caption: `cleanup.policy=${setup.policy}`, position: { x: 330, y: 0 } },
      { id: 'mail', kind: 'server', label: L('Mail service', 'Dịch vụ gửi mail'), caption: L('builds its store from the topic', 'dựng kho dữ liệu từ topic'), position: { x: 660, y: 0 } },
    ],
    links: [
      { id: 'produce', a: 'consent', b: 'topic', label: 'produce' },
      { id: 'fetch', a: 'topic', b: 'mail', label: 'fetch' },
    ],
  });
  t.phase(L('Four months', 'Bốn tháng'));
  t.hop('consent', 'topic', { title: say('{n} events, key = {k}', '{n} sự kiện, key = {k}', { n: EVENTS.length, k: setup.key === 'customer' ? 'customer_id' : 'customer_id:channel' }), detail: L('Every time a customer agrees or withdraws, one record about one channel is published.', 'Mỗi lần khách đồng ý hoặc rút lại, một record về một kênh được publish.') });
  t.local('topic', {
    title: setup.policy === 'compact' ? L('The cleaner runs', 'Cleaner chạy') : L('Old segments are deleted', 'Các segment cũ bị xoá'),
    detail: say('{k} of {n} records are left.', 'Còn lại {k} trên {n} record.', { k: log.length, n: EVENTS.length }),
    state: [terminal('disk', 'topic', L('What is left in the topic', 'Những gì còn lại trong topic'), 'kafka-console-consumer --topic customer-consents --from-beginning …', printed(log))],
  });
  t.phase(L('The rebuild', 'Dựng lại'));
  t.local('mail', { title: L('Start with an empty store', 'Khởi động với kho trống'), detail: L('The service was moved to a new volume. It reads the topic from offset 0, as it was designed to do.', 'Dịch vụ được chuyển sang một ổ đĩa mới. Nó đọc topic từ offset 0, đúng như thiết kế.') });
  t.hop('topic', 'mail', { status: ok ? 'success' : 'error', title: say('{f} of {n} consents restored', 'Khôi phục {f} trên {n} lượt đồng ý', { f: found.length, n: TRUTH.length }), detail: ok ? L('Nothing is missing, and the withdrawn consent of c-302 is known as withdrawn.', 'Không thiếu gì, và lượt đồng ý đã rút của c-302 vẫn được biết là đã rút.') : say('Missing: {m}.', 'Thiếu: {m}.', { m: missing.join(', ') }) });
  const summary = say('The newsletter goes to {m} of the {e} customers who agreed to email. {l} consents are missing in all.', 'Bản tin tới {m} trên {e} khách đã đồng ý nhận email. Tổng cộng thiếu {l} lượt đồng ý.', { m: mails, e: expected, l: missing.length });
  t.local('mail', { status: ok ? 'success' : 'error', title: L('Send the newsletter', 'Gửi bản tin'), detail: summary });
  return t.build({ ok, code: ok ? 'complete' : 'consents-lost', summary }, { mails, expected, missing: missing.length, records: log.length });
}

function configs(): string {
  return [
    'Dynamic configs for topic customer-consents are:',
    '  cleanup.policy=compact sensitive=false synonyms={DYNAMIC_TOPIC_CONFIG:cleanup.policy=compact, DEFAULT_CONFIG:log.cleanup.policy=delete}',
  ].join('\n');
}

const oneCustomer = () => printed(onDisk(BASE)).filter((line) => line.includes('c-301')).join('\n');

function producerCode(): string {
  return [
    'void publish(Consent c) {',
    '  // key: all events of a customer stay in order',
    '  var event = new ConsentChanged(c.customerId(), c.channel(), c.granted());',
    '  producer.send(new ProducerRecord<>("customer-consents", c.customerId(), event));',
    '}',
  ].join('\n');
}

const CHANNELS = ['email', 'push', 'sms'];

function sourceTable(): string {
  return psqlTable(['channel', 'granted'], CHANNELS.map((channel) => [channel, byChannel(TRUTH, channel).length]));
}

function restoreLog(): string {
  const log = onDisk(BASE);
  const found = granted(rebuild(log));
  return [
    'INFO  store /data/consents is empty, restoring from customer-consents',
    `INFO  restored ${log.length} records, last offset ${log.at(-1)?.offset ?? 0}, lag 0, 0 deserialization errors`,
    `INFO  granted: ${CHANNELS.map((channel) => `${channel}=${byChannel(found, channel).length}`).join(' ')}`,
  ].join('\n');
}

const FEEDBACK: Record<FixId, LocalizedText> = {
  retention: L(
    'The result is the same. `retention.ms` belongs to the policy `delete`. A topic with `cleanup.policy=compact` alone never deletes by age, and compaction does not ask how old a record is. It asks whether there is a newer one **with the same key**.',
    'Kết quả vẫn vậy. `retention.ms` thuộc về policy `delete`. Topic chỉ có `cleanup.policy=compact` không bao giờ xoá theo tuổi, và compaction không hỏi record bao nhiêu tuổi. Nó hỏi có record nào mới hơn **với cùng key** hay không.',
  ),
  'min-lag': L(
    'Better by a little, for a while. `min.compaction.lag.ms` protects records for their first 30 days, so the newest losses have not happened yet. Everything older has been compacted as before, and next month the rest will follow. The setting delays compaction, it does not change what compaction considers to be the same thing.',
    'Đỡ hơn một chút, trong một thời gian. `min.compaction.lag.ms` bảo vệ record trong 30 ngày đầu, nên những mất mát mới nhất chưa kịp xảy ra. Mọi thứ cũ hơn vẫn bị compact như trước, và tháng sau sẽ tới lượt phần còn lại. Thiết lập này trì hoãn compaction, nó không thay đổi việc compaction coi những gì là cùng một thứ.',
  ),
  'policy-delete': L(
    'Much worse. Now records are deleted by age, and a consent given in January is gone after seven days, although it is still valid. A topic from which others rebuild their **state** must keep the newest record for each key without a time limit. `delete` fits events that lose their value with age.',
    'Tệ hơn nhiều. Giờ record bị xoá theo tuổi, và một lượt đồng ý từ tháng Một biến mất sau bảy ngày, dù nó vẫn còn hiệu lực. Topic mà bên khác dùng để dựng lại **trạng thái** phải giữ record mới nhất của mỗi key, không giới hạn thời gian. `delete` hợp với những sự kiện mất dần giá trị theo tuổi.',
  ),
  partitions: L(
    'Twelve partitions, the same losses. All records with one key still go to one partition, and there the newest wins. In a live topic you would also have moved most keys to other partitions, and the order between old and new records of a customer would be gone.',
    'Mười hai partition, vẫn mất từng ấy. Mọi record cùng key vẫn vào một partition, và ở đó record mới nhất thắng. Trên một topic đang chạy, bạn còn làm phần lớn key chuyển sang partition khác, và mất luôn thứ tự giữa record cũ và mới của một khách hàng.',
  ),
  'composite-key': L(
    'Now the key names exactly what the value describes: one customer **and** one channel. A new consent for SMS no longer overtakes the one for email, while a withdrawal still replaces the consent it withdraws. The old records had to be published again from the table, because what compaction has removed does not come back.',
    'Giờ key gọi tên đúng thứ mà giá trị mô tả: một khách hàng **và** một kênh. Lượt đồng ý mới cho SMS không còn thay thế lượt cho email, trong khi lệnh rút lại vẫn thay thế đúng lượt đồng ý mà nó rút. Các record cũ phải được publish lại từ bảng gốc, vì thứ compaction đã xoá thì không quay lại.',
  ),
};

export const lostConsents: ChallengeDefinition = {
  brief: L(
    'The consent service publishes every change of a customer’s consent to the compacted topic `customer-consents`. The mail service builds its own store from it. That worked for four months. Yesterday the mail service moved to a new volume and rebuilt the store from offset 0. It finished in seconds, with a lag of 0 and no errors. This morning’s newsletter reached only half of the customers who had agreed to email, and the others are asking why. The table of the consent service is complete, and it can publish its whole history again into a new topic. Each fix below includes that.',
    'Dịch vụ quản lý đồng ý publish mọi thay đổi về sự đồng ý của khách vào topic được compact `customer-consents`. Dịch vụ gửi mail dựng kho dữ liệu của riêng mình từ đó. Việc này chạy tốt suốt bốn tháng. Hôm qua dịch vụ gửi mail chuyển sang ổ đĩa mới và dựng lại kho từ offset 0. Nó xong trong vài giây, lag bằng 0, không lỗi. Bản tin sáng nay chỉ tới được một nửa số khách đã đồng ý nhận email, và những người còn lại đang hỏi vì sao. Bảng gốc của dịch vụ quản lý đồng ý vẫn đầy đủ, và nó có thể publish lại toàn bộ lịch sử vào một topic mới. Mỗi cách sửa bên dưới đều bao gồm việc đó.',
  ),
  objective: L('A consumer that starts with an empty store finds every valid consent, now and in a year, and the topic does not have to keep every event forever.', 'Một consumer khởi động với kho trống tìm thấy mọi lượt đồng ý còn hiệu lực, hôm nay cũng như một năm nữa, và topic không phải giữ mọi sự kiện mãi mãi.'),
  symptom: () => simulate(),
  diagnostics: [
    { id: 'restore', label: L('Read the log of the rebuild', 'Đọc log của lần dựng lại'), command: 'kubectl logs deploy/mail-service | grep -E "restor|granted"', run: restoreLog },
    { id: 'table', label: L('Count the valid consents in the source table', 'Đếm các lượt đồng ý còn hiệu lực trong bảng gốc'), command: "psql consents -c 'SELECT channel, count(*) FILTER (WHERE granted) AS granted FROM consents GROUP BY channel ORDER BY channel'", run: sourceTable },
    { id: 'configs', label: L('Show the settings of the topic', 'Xem thiết lập của topic'), command: 'kafka-configs --bootstrap-server kafka-1:9092 --describe --topic customer-consents', run: configs },
    { id: 'records', label: L('Print what the topic has about customer c-301', 'In những gì topic có về khách hàng c-301'), command: 'kafka-console-consumer --bootstrap-server kafka-1:9092 --topic customer-consents --from-beginning --timeout-ms 5000 --property print.offset=true --property print.key=true | grep c-301', run: oneCustomer },
    { id: 'producer', label: L('Look at the code that publishes', 'Xem đoạn code publish'), command: 'cat ConsentPublisher.java', run: producerCode },
  ],
  fixes: [
    { id: 'retention', label: L('Set `retention.ms` to one year', 'Đặt `retention.ms` thành một năm') },
    { id: 'min-lag', label: L('Set `min.compaction.lag.ms` to 30 days', 'Đặt `min.compaction.lag.ms` thành 30 ngày') },
    { id: 'policy-delete', label: L('Switch to `cleanup.policy=delete` with the default retention of 7 days', 'Chuyển sang `cleanup.policy=delete` với retention mặc định 7 ngày') },
    { id: 'composite-key', label: L('Use `customer_id:channel` as the record key', 'Dùng `customer_id:channel` làm key của record') },
    { id: 'partitions', label: L('Raise the number of partitions from 3 to 12', 'Tăng số partition từ 3 lên 12') },
  ],
  attempt(fixId) {
    const known = (Object.keys(FEEDBACK) as FixId[]).find((id) => id === fixId);
    const trace = simulate(known);
    return { solved: trace.outcome.ok, trace, feedback: known ? FEEDBACK[known] : L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L('The rebuild read everything the topic has. Compare that with the source table: is something missing in the consumer, or in the topic?', 'Lần dựng lại đã đọc hết những gì topic có. Hãy so với bảng gốc: thứ bị thiếu là thiếu ở consumer, hay thiếu ngay trong topic?'),
    L('Look at the offsets of customer c-301. The first event of this customer had offset 0. Who removed it, and by what rule?', 'Hãy nhìn các offset của khách hàng c-301. Sự kiện đầu tiên của khách này có offset 0. Ai đã xoá nó, và theo quy tắc nào?'),
    L('Compaction treats two records with the same key as an old and a new version of the same thing. Are a consent for email and a consent for SMS the same thing?', 'Compaction coi hai record cùng key là bản cũ và bản mới của cùng một thứ. Lượt đồng ý nhận email và lượt đồng ý nhận SMS có phải cùng một thứ không?'),
  ],
  solution: L(
    'In a compacted topic the key is a **primary key**, not just a way to choose a partition: only the newest record per key is sure to stay. Here the key was the customer, while each value described one customer and one channel, so a consent for SMS removed the older consent for email. As long as the mail service read each event live, nobody noticed, because its own store had all rows. The rebuild was the first reader who depended on what was left.\n\nUse a key that identifies exactly what the value describes: `customer_id:channel`. The other correct design keeps the key `customer_id` and puts the consents for **all** channels into each value. Do not change the key inside a running topic: old and new keys would live side by side. Create a new topic, publish the full state, and move the consumers. When an account is closed, each of its keys needs its own tombstone. And test a rebuild from offset 0 regularly, just as you test restoring a backup.',
    'Trong một topic được compact, key là **khoá chính**, không chỉ là cách chọn partition: chỉ record mới nhất của mỗi key chắc chắn ở lại. Ở đây key là khách hàng, trong khi mỗi giá trị mô tả một khách hàng và một kênh, nên lượt đồng ý nhận SMS đã xoá mất lượt đồng ý nhận email trước đó. Khi dịch vụ gửi mail còn đọc từng sự kiện ngay lúc phát sinh thì không ai nhận ra, vì kho riêng của nó có đủ mọi dòng. Lần dựng lại là bên đọc đầu tiên phụ thuộc vào những gì còn sót lại.\n\nHãy dùng key định danh đúng thứ mà giá trị mô tả: `customer_id:channel`. Thiết kế đúng còn lại giữ key `customer_id` và đưa sự đồng ý cho **mọi** kênh vào mỗi giá trị. Đừng đổi key ngay trong một topic đang chạy: key cũ và key mới sẽ tồn tại song song. Hãy tạo topic mới, publish toàn bộ trạng thái, rồi chuyển các consumer sang. Khi một tài khoản bị đóng, mỗi key của nó cần một tombstone riêng. Và hãy thường xuyên thử dựng lại từ offset 0, giống như bạn thử khôi phục một bản sao lưu.',
  ),
};
