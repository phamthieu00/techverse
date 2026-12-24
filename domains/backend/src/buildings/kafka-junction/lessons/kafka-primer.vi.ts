import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Một log, không phải một hàng đợi' },
    {
      type: 'p',
      text: 'Một **topic** Kafka được chia thành nhiều **partition**, và mỗi partition là một log chỉ-ghi-thêm được nhân bản trên nhiều broker. Mỗi record nhận **offset** kế tiếp trong partition của nó: 0, 1, 2 và cứ thế, không bao giờ dùng lại. Consumer không xoá những gì nó đọc. Nó fetch từ một offset rồi sau đó **commit** offset mà nó muốn tiếp tục, còn record nằm lại cho tới khi retention xoá chúng (`retention.ms`, mặc định 7 ngày) hoặc compaction chỉ giữ giá trị mới nhất cho mỗi key. Nhờ vậy một dịch vụ mới có thể phát lại sự kiện của tuần trước, và nhiều dịch vụ độc lập có thể đọc cùng một luồng theo nhịp của riêng mình.',
    },
    {
      type: 'code',
      title: 'Một topic dưới mắt các broker (Kafka 3.x; bản tarball Apache gọi là kafka-topics.sh)',
      code: `$ kafka-topics --bootstrap-server kafka-1:9092 --describe --topic payments
Topic: payments	TopicId: 3Lk1m0ZbQ0iX8m0Vb9xkxQ	PartitionCount: 6	ReplicationFactor: 3	Configs: min.insync.replicas=2,retention.ms=604800000
	Topic: payments	Partition: 0	Leader: 1	Replicas: 1,2,3	Isr: 1,2,3
	Topic: payments	Partition: 1	Leader: 2	Replicas: 2,3,1	Isr: 2,3,1
	Topic: payments	Partition: 2	Leader: 3	Replicas: 3,1,2	Isr: 3,1
	...`,
    },
    { type: 'heading', text: 'Key chọn partition, và partition chính là thứ tự' },
    {
      type: 'p',
      text: 'Kafka chỉ bảo đảm thứ tự **trong một partition**. Partitioner mặc định của producer Java băm key đã serialize bằng murmur2 rồi lấy modulo số partition, nên mọi sự kiện có key `ord-88213` đều rơi vào cùng một partition và được đọc theo đúng thứ tự đã ghi. Hãy chọn key là thứ mà các sự kiện của nó phải giữ thứ tự: mã đơn hàng, mã tài khoản. Record có key `null` được sticky partitioner rải đi và không có quan hệ thứ tự nào. Key nóng là partition nóng: một khách hàng chiếm một phần mười lưu lượng sẽ dồn một phần mười tải lên một partition và một consumer. Lưu ý các client xây trên librdkafka mặc định dùng partitioner dựa trên CRC32; hãy đặt `partitioner=murmur2_random` nếu chúng dùng chung key với producer Java.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Thêm partition là dời key',
      text: 'Với 6 partition, `murmur2(key) % 6` và `murmur2(key) % 12` thường cho kết quả khác nhau. Sau `kafka-topics --alter --partitions 12`, sự kiện mới của một đơn hàng cũ có thể vào partition khác với các sự kiện trước của nó, và một consumer có thể xử lý chúng trước cả những sự kiện cũ. Hãy định cỡ số partition từ đầu theo mức song song consumer bạn dự kiến, hoặc lên kế hoạch cho việc đổi: chờ xả hết, hoặc chuyển sang một topic mới.',
    },
    { type: 'heading', text: 'Consumer group và rebalance' },
    {
      type: 'p',
      text: 'Các consumer dùng chung một `group.id` chia partition cho nhau: tại mỗi thời điểm, mỗi partition thuộc về đúng một member, nên mức song song bị giới hạn bởi số partition và member thừa sẽ ngồi không. **Group coordinator**, một trong các broker, theo dõi thành viên và lưu offset đã commit trong topic nội bộ `__consumer_offsets`. Một lần **rebalance** phân công lại partition mỗi khi có member tham gia, rời đi, lỡ heartbeat hoặc ngừng poll. Với giao thức eager cổ điển (`RangeAssignor`, đứng đầu trong `partition.assignment.strategy` mặc định), mọi member thu hồi toàn bộ và không ai xử lý cho tới khi tất cả đã tham gia lại. `CooperativeStickyAssignor` chỉ dời những partition đổi chủ, static membership (`group.instance.id`) cho phép một pod vừa khởi động lại lấy lại partition của mình mà không cần rebalance, và giao thức mới của Kafka 4.0 (`group.protocol=consumer`, KIP-848) chuyển việc phân công về broker và làm nó diễn ra từng phần.',
    },
    {
      type: 'table',
      head: ['Thiết lập', 'Mặc định', 'Nó canh giữ điều gì', 'Khi nào nó kích hoạt'],
      rows: [
        ['`session.timeout.ms`', '45000 (từ 3.0)', 'Tiến trình còn sống: heartbeat từ một luồng nền', 'Sập, SIGKILL, GC dừng lâu hoặc mạng bị chia cắt'],
        ['`heartbeat.interval.ms`', '3000', 'Heartbeat được gửi thường xuyên tới mức nào', 'Giữ nó tối đa bằng một phần ba session timeout'],
        ['`max.poll.interval.ms`', '300000', 'Vòng poll có tiến triển: thời gian giữa các lần gọi `poll()`', 'Một batch chạy quá lâu, hoặc một handler không bao giờ trả về'],
        ['`max.poll.records`', '500', 'Một lần `poll()` trả về bao nhiêu record', 'Nhân với thời gian chậm nhất cho mỗi record rồi so với dòng trên'],
        ['`auto.offset.reset`', 'latest', 'Group chưa có offset đã commit bắt đầu từ đâu', 'Group mới, hoặc offset bị xoá sau `offsets.retention.minutes` (7 ngày)'],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Bão rebalance',
      text: 'Nếu đoạn code giữa hai lần gọi `poll()` chạy lâu hơn `max.poll.interval.ms`, client ghi log `consumer poll timeout has expired. This means the time between subsequent calls to poll() was longer than the configured max.poll.interval.ms…`, rời group và mất các partition của mình. Lần commit kế tiếp của nó thất bại với `CommitFailedException`, và batch ấy được chủ mới xử lý lại, rồi chủ mới có thể timeout y như vậy. Mỗi lần rời đi và tham gia lại là một lần rebalance nữa làm cả group dừng, và rebalance timeout bằng đúng `max.poll.interval.ms`, nên một member không bao giờ poll sẽ làm group đứng chừng ấy thời gian. Hãy sửa vòng lặp (giảm `max.poll.records`, giới hạn khối lượng việc cho mỗi record), đừng sửa bộ đếm giờ.',
    },
    { type: 'heading', text: 'Commit lúc nào quyết định một lần sập tốn gì' },
    {
      type: 'table',
      head: ['Chiến lược', 'Cam kết', 'Sập giữa poll và commit', 'Dùng cho'],
      rows: [
        ['Commit rồi mới xử lý', 'At-most-once', 'Record chưa xử lý bị bỏ qua vĩnh viễn', 'Metric hay telemetry, nơi một khoảng trống rẻ hơn một bản trùng'],
        ['Xử lý rồi mới commit', 'At-least-once', 'Mọi thứ kể từ lần commit cuối được giao lại', 'Lựa chọn thông thường, với một consumer chịu được bản trùng'],
        ['Xử lý idempotent rồi commit', 'Giao at-least-once, một tác động', 'Record giao lại được nhận ra và bỏ qua', 'Mọi thứ liên quan tới tiền, hàng tồn kho hoặc gửi tin nhắn'],
        ['Auto commit (`enable.auto.commit=true`, mặc định, mỗi 5000 ms)', 'At-least-once nếu mỗi batch xong trước lần `poll()` kế tiếp', 'Tới 5 giây record bị giao lại; mất nếu việc xử lý được giao cho luồng khác', 'Chỉ cho các vòng lặp đồng bộ đơn giản'],
      ],
    },
    {
      type: 'p',
      text: 'Offset đã commit là offset **kế tiếp** cần đọc, không phải offset cuối cùng đã xử lý: xử lý xong offset 42 thì bạn commit 43. Auto commit diễn ra bên trong `poll()` cho các record mà lần `poll()` trước đã trả về, nên nó chỉ an toàn khi vòng lặp của bạn xử lý xong chúng trước. Ngữ nghĩa exactly-once của Kafka (producer transactional với `sendOffsetsToTransaction` và consumer dùng `isolation.level=read_committed`) bao phủ các pipeline đọc-xử lý-ghi nằm trọn trong Kafka. Ngay khi tác động là một dòng trong cơ sở dữ liệu, một email hay một lời gọi HTTP, Kafka không thể làm nó exactly once giúp bạn: consumer phải tự làm.',
    },
    { type: 'heading', text: 'Consumer idempotent và outbox' },
    {
      type: 'p',
      text: 'Một **consumer idempotent** khiến lần giao thứ hai không thay đổi gì. Hãy cho mỗi sự kiện một id, và ghi id đó trong cùng transaction cơ sở dữ liệu với tác động: hoặc dòng nghiệp vụ dùng nó làm khoá (`ON CONFLICT DO NOTHING`), hoặc ghi kèm một bảng `processed_events` có khoá unique. Phía producer gặp bài toán đối xứng, **dual write**: cập nhật cơ sở dữ liệu và publish lên Kafka là hai hệ thống, và một lần sập ở giữa sẽ để lại bên này mà thiếu bên kia. **Mẫu outbox** ghi sự kiện vào bảng `outbox` trong cùng transaction với thay đổi trạng thái; một relay (một bộ poll, hoặc Debezium đọc write-ahead log) publish các dòng outbox sau đó. Bản thân relay cũng là at-least-once, thêm một lý do nữa để mọi consumer phải idempotent.',
    },
    {
      type: 'code',
      title: 'Cả hai nửa bằng SQL',
      code: `-- Consumer: tác động được khoá theo event id, nên lần giao lại không làm gì
INSERT INTO ledger (event_id, order_id, amount)
VALUES ('evt-5101', 'ord-88213', 125000)
ON CONFLICT (event_id) DO NOTHING;          -- lần thứ hai trả về INSERT 0 0

-- Producer: sự kiện được ghi trong cùng transaction với thay đổi trạng thái
BEGIN;
UPDATE orders SET status = 'paid' WHERE id = 'ord-88213';
INSERT INTO outbox (id, topic, key, payload)
VALUES (gen_random_uuid(), 'payments', 'ord-88213', '{"event_id":"evt-5101","amount":125000}');
COMMIT;
-- Một relay dùng producer publish các dòng outbox chưa gửi, rồi đánh dấu đã gửi.`,
    },
    { type: 'heading', text: 'Độ bền phía producer: acks, ISR và min.insync.replicas' },
    {
      type: 'table',
      head: ['`acks`', 'Leader trả lời khi', 'Một record đã xác nhận bị mất nếu'],
      rows: [
        ['`0`', 'Không bao giờ: producer coi record là đã gửi ngay khi nó nằm trên socket', 'Có bất cứ trục trặc nào, và không ai hay biết'],
        ['`1`', 'Nó đã append record vào log của chính mình', 'Leader chết trước khi một follower fetch được; leader mới chưa từng có nó'],
        ['`all` (mặc định từ Kafka 3.0)', 'Mọi replica hiện có trong ISR đều đã có nó', 'Chỉ khi mất mọi replica đang đồng bộ; số đó là bao nhiêu tuỳ vào `min.insync.replicas`'],
      ],
    },
    {
      type: 'p',
      text: '**ISR** (in-sync replicas) là tập các replica theo kịp leader trong vòng `replica.lag.time.max.ms` (30000). `acks=all` chờ ISR như nó đang là tại thời điểm đó, và ISR có thể co lại chỉ còn mỗi leader. `min.insync.replicas` (thiết lập của topic hoặc broker, mặc định 1) là mức sàn: dưới mức đó leader từ chối các lượt ghi `acks=all` với `NOT_ENOUGH_REPLICAS`, lỗi mà producer sẽ retry cho tới khi ISR hồi phục hoặc hết `delivery.timeout.ms` (120000). Lựa chọn thường gặp trong production là replication factor 3, `min.insync.replicas=2` và `acks=all`: một broker có thể tắt để bảo trì trong khi mọi lượt ghi vẫn nằm trên hai broker. Đặt nó bằng 3 khi có ba replica sẽ biến bất kỳ lần khởi động lại một broker nào thành sự cố cho phía ghi. Mặc định Kafka không `fsync` từng lượt ghi; nó dựa vào replication, vì thế `acks=1` cộng một lần mất điện là mất dữ liệu. Hãy giữ `unclean.leader.election.enable=false` (mặc định) để một replica lệch đồng bộ không bao giờ được bầu làm leader. Cuối cùng, **idempotent producer** (`enable.idempotence=true`, cũng là mặc định từ 3.0) gắn producer id và số sequence cho các batch để broker loại bỏ bản trùng do retry; nó đòi hỏi `acks=all`.',
    },
    { type: 'heading', text: 'Lag, poison message và dead letter' },
    {
      type: 'p',
      text: '**Lag** của consumer trên một partition là log-end offset trừ đi offset group đã commit; `kafka-consumer-groups --describe` in nó ra cho từng partition. Hãy theo dõi xu hướng và partition tệ nhất, đừng nhìn tổng: lag cố định 2.000 trên một topic bận rộn có thể chỉ là vài giây trễ, còn lag tăng đều trên một partition nghĩa là có consumer bị kẹt. Lag đo bằng thời gian (record chưa xử lý cũ nhất đã bao lâu) dễ đặt cảnh báo hơn lag đo bằng số record. Và nhớ rằng lag chỉ đo các lần commit: một consumer commit trước khi xử lý có thể hiện lag bằng 0 trong khi đang đánh rơi việc.',
    },
    {
      type: 'list',
      items: [
        '**Poison message** là record mà consumer của bạn không bao giờ xử lý được: deserialize thất bại, vi phạm một quy tắc kiểm tra, hoặc tham chiếu tới thứ không tồn tại. Retry nó mãi mãi sẽ chặn partition của nó, cùng mọi partition khác do cùng member sở hữu, vì vòng poll không bao giờ đi tiếp.',
        'Hãy phân loại lỗi. Lỗi retry được (timeout, deadlock, 503) được retry một số lần có giới hạn kèm backoff, đủ ngắn để nằm gọn trong `max.poll.interval.ms`; nếu cần chờ lâu hơn, hãy publish sang một topic trì hoãn như `payments.retry.5m` thay vì ngủ trong vòng lặp.',
        'Lỗi không retry được đi vào một **dead-letter topic** như `payments.DLT`, kèm header ghi lại topic, partition, offset gốc và exception, rồi offset được commit. `DeadLetterPublishingRecoverer` của Spring Kafka và `errors.deadletterqueue.topic.name` của Kafka Connect làm đúng việc này. Hãy đặt cảnh báo cho mọi thứ rơi vào đó, và phát lại khi nguyên nhân đã được sửa.',
        'Bỏ qua một record làm thay đổi thứ tự cho key của nó: một sự kiện sau của cùng đơn hàng có thể được áp dụng trước sự kiện nằm trong DLT. Điều đó chấp nhận được khi tác động là idempotent hoặc giao hoán; nếu không, hãy tạm dừng key hoặc partition đó.',
        'Chặn poison ngay từ nguồn: một schema registry có kiểm tra tương thích (ví dụ `BACKWARD`) sẽ từ chối producer có schema mới mà consumer cũ không đọc được. JSON trần không có schema thì không có lớp bảo vệ nào như vậy.',
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Toà nhà này đơn giản hoá ở đâu',
      text: 'Phần trực quan hoá dùng một partition và một lần poll. Bài lab mô hình hoá một partition, coi việc nhân bản sang các follower đang đồng bộ là tức thời trừ lần sập được dàn dựng, và kiểm tra `min.insync.replicas` trước khi append, như broker vẫn làm. Thử thách chạy từng giây một với tốc độ xử lý cố định, một lần rebalance 5 giây sau khi mọi member đã tham gia lại, và commit sau mỗi lần poll. Cluster thật còn có fetch session, batching, leader epoch và rebalance cooperative; các kiểu hỏng hóc vẫn y như vậy.',
    },
  ],
  check: [
    {
      question: 'Sự kiện đơn hàng được gắn key theo mã đơn trên một topic 6 partition. Bạn tăng lên 12 partition. Thứ tự theo từng đơn hàng sẽ ra sao?',
      options: ['Không sao cả: Kafka chuyển record cũ sang partition mới của chúng', 'Sự kiện mới của một đơn hàng cũ có thể rơi vào partition khác với các sự kiện trước, nên consumer có thể thấy chúng sai thứ tự', 'Thứ tự trở thành toàn cục trên cả topic', 'Producer từ chối những key sẽ bị dời đi'],
      answer: 1,
      explanation: 'Partitioner mặc định tính `murmur2(key) % partitions`. Record cũ nằm nguyên chỗ cũ, còn cùng key ấy giờ thường ánh xạ sang chỗ khác. Thứ tự chỉ được bảo đảm trong một partition.',
    },
    {
      question: 'Một consumer group có 8 member và topic có 6 partition. Các member thừa làm gì?',
      options: ['Mỗi partition được chia nhỏ cho chúng', 'Chúng đọc cùng các partition để dự phòng', 'Hai member ngồi không, chẳng có partition nào cho tới khi một lần rebalance trao cho chúng', 'Coordinator từ chối chúng'],
      answer: 2,
      explanation: 'Tại mỗi thời điểm, một partition chỉ thuộc về đúng một member trong group, nên mức song song bị giới hạn bởi số partition. Member ngồi không chỉ có ích như dự phòng nóng.',
    },
    {
      question: 'Handler của bạn gọi `commitSync()` ngay sau `poll()` rồi mới ghi từng record vào cơ sở dữ liệu. Pod bị OOM-kill giữa chừng một batch. Các record chưa xử lý sẽ ra sao?',
      options: ['Chúng bị bỏ qua: chủ kế tiếp bắt đầu sau offset đã commit', 'Chúng được giao lại cho chủ kế tiếp', 'Kafka rollback lần commit', 'Chúng được chuyển vào một dead-letter topic'],
      answer: 0,
      explanation: 'Commit trước cho cam kết at-most-once. Offset đã commit đã bao trọn cả batch, nên chủ mới bắt đầu sau nó và lag không cho thấy gì bị thiếu.',
    },
    {
      question: 'Một topic có replication factor 3 và `min.insync.replicas=2`; producer dùng `acks=all`. Hai trong ba broker sập. Producer thấy gì?',
      options: ['Lượt ghi thành công trên broker còn lại', 'Lượt ghi thành công nhưng bị đánh dấu không an toàn', 'Topic bị xoá', 'Lượt ghi bị từ chối với NOT_ENOUGH_REPLICAS và được retry cho tới khi ISR hồi phục hoặc hết delivery.timeout.ms'],
      answer: 3,
      explanation: 'Khi chỉ còn một replica đồng bộ, leader từ chối các lượt ghi `acks=all` thay vì nhận dữ liệu chỉ nằm trên một broker. Đó là sự đánh đổi: mất khả năng ghi để không bao giờ xác nhận một bản sao duy nhất.',
    },
    {
      question: 'Handler của một consumer mất khoảng 2 giây cho mỗi record. Nó chạy với các mặc định `max.poll.records=500` và `max.poll.interval.ms=300000`. Chuyện gì xảy ra, và nên đổi gì trước tiên?',
      options: ['Không có gì: heartbeat giữ nó trong group', 'Một batch mất khoảng 1.000 giây, nên member vượt poll interval và rời group sau mỗi batch; giảm `max.poll.records` hoặc làm việc cho mỗi record nhanh hơn', 'Tăng `session.timeout.ms`', 'Thêm consumer cho tới khi mỗi consumer có một partition'],
      answer: 1,
      explanation: '500 record × 2 giây vượt xa 300 giây giữa hai lần poll. Heartbeat đến từ luồng nền và không giúp gì; thứ bị vượt là poll interval. Ít record hơn cho mỗi lần poll giữ cho mỗi vòng lặp ngắn.',
    },
  ],
};
