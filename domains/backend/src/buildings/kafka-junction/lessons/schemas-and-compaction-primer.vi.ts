import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Topic sống lâu hơn đoạn code đã ghi vào nó' },
    {
      type: 'p',
      text: 'Một câu trả lời HTTP được đọc một lần, vài giây sau khi viết ra. Một record trong Kafka có thể được đọc vào năm sau, bởi một chương trình hôm nay chưa tồn tại, và nó do một phiên bản producer không còn ai chạy ghi ra. Từ đó có hai câu hỏi. Bên đọc còn **hiểu** được record không? Đó là chuyện của schema. Và record còn **ở đó** không? Đó là chuyện của retention và compaction. Bản thân Kafka chỉ giúp ở câu thứ hai. Với broker, key và value chỉ là các byte, và nó lưu một record hỏng cũng vui vẻ như một record tốt.',
    },
    { type: 'heading', text: 'Ba định dạng' },
    {
      type: 'table',
      head: ['', 'Avro', 'Protobuf', 'JSON Schema'],
      rows: [
        ['Trên đường truyền', 'Nhị phân, chỉ có giá trị, theo thứ tự trong schema', 'Nhị phân, mỗi giá trị kèm số hiệu field', 'Văn bản JSON với đủ tên field'],
        ['Để đọc cần có', 'Đúng schema đã dùng khi ghi, cộng schema của bạn', 'File `.proto` của bạn; số hiệu lạ được bỏ qua', 'Không cần gì; schema chỉ để kiểm tra hợp lệ'],
        ['Field được nhận ra bằng', 'Tên', 'Số hiệu. Đừng bao giờ dùng lại một số: hãy đánh dấu `reserved`', 'Tên'],
        ['Khi thiếu một field', 'Lấy giá trị mặc định trong schema của bên đọc, nếu không có thì lỗi', 'Giá trị 0 (zero value) của kiểu đó (0, "", false)', 'Tuỳ code xử lý thế nào'],
        ['Hợp khi', 'Kafka và pipeline dữ liệu là trung tâm', 'Bạn cũng dùng gRPC', 'Con người cần đọc được, và kích thước không quan trọng lắm'],
      ],
    },
    {
      type: 'p',
      text: 'Avro là định dạng phổ biến nhất quanh Kafka. Bên đọc đặt hai schema cạnh nhau, schema của bên ghi và schema của chính mình, rồi **phân giải** (schema resolution) các khác biệt. Field nào chỉ bên ghi biết thì được bỏ qua. Field nào chỉ bên đọc biết thì lấy giá trị mặc định trong schema của bên đọc. Một `int` có thể được đọc thành `long`, nhưng không có chiều ngược lại. Nếu không có quy tắc nào áp dụng được thì việc đọc thất bại, ví dụ với `Found shop.Payment, expecting shop.Payment, missing required field currency`.',
    },
    {
      type: 'code',
      title: 'payment.avsc, phiên bản 3',
      code: `{
  "type": "record", "name": "Payment", "namespace": "shop",
  "fields": [
    {"name": "payment_id", "type": "string"},
    {"name": "cents",      "type": "long"},
    {"name": "channel",    "type": "string", "default": "web"},
    {"name": "currency",   "type": "string", "default": "EUR"}
  ]
}`,
    },
    {
      type: 'p',
      text: 'Giá trị mặc định là một phát biểu về **quá khứ**. "EUR" đúng ở đây chỉ vì mọi khoản thanh toán trước phiên bản này thật sự đều bằng euro. Nếu bạn không biết chắc, hãy dùng field cho phép null (`["null", "string"]` với mặc định `null`), để bên đọc phân biệt được "không rõ" với một giá trị thật.',
    },
    { type: 'heading', text: 'Schema registry làm gì' },
    {
      type: 'p',
      text: 'Không ai muốn gửi cả schema kèm theo từng record. **Schema registry** lưu các phiên bản và cấp cho mỗi schema một id. Với serializer của Confluent, value bắt đầu bằng một byte 0 và bốn byte chứa id. Consumer gặp id lạ thì tải schema một lần, rồi giữ trong bộ nhớ. Các phiên bản được gom dưới một **subject**, mặc định là tên topic cộng `-value` hoặc `-key`. Nhiệm vụ thứ hai của nó quan trọng hơn: trước khi nhận một phiên bản mới, nó so sánh với các phiên bản trước.',
    },
    {
      type: 'sequence',
      title: 'Từ record đầu tiên tới lần đọc đầu tiên',
      actors: ['Producer', 'Schema registry', 'Broker', 'Consumer'],
      messages: [
        { from: 0, to: 1, label: 'POST /subjects/payments-value/versions', note: 'kiểm tra tương thích' },
        { from: 1, to: 0, label: '{"id": 103}' },
        { from: 0, to: 2, label: 'record: 00 | 00 00 00 67 | các byte Avro', note: '0x67 = 103' },
        { from: 2, to: 3, label: 'đúng các byte đó', note: 'broker không kiểm tra gì' },
        { from: 3, to: 1, label: 'GET /schemas/ids/103', note: 'chỉ ở lần đầu' },
        { from: 1, to: 3, label: 'schema của bên ghi' },
      ],
    },
    {
      type: 'code',
      title: 'Hỏi trước khi merge',
      code: `$ curl -s localhost:8081/config/payments-value?defaultToGlobal=true
{"compatibilityLevel":"BACKWARD"}

# phiên bản này có được chấp nhận không? (không lưu gì cả)
$ curl -s -X POST -H 'Content-Type: application/vnd.schemaregistry.v1+json' \\
    --data @payment-v4.json \\
    'localhost:8081/compatibility/subjects/payments-value/versions/latest?verbose=true'
{"is_compatible":false,"messages":["…READER_FIELD_MISSING_DEFAULT_VALUE…"]}

$ curl -s -X PUT -H 'Content-Type: application/vnd.schemaregistry.v1+json' \\
    --data '{"compatibility": "BACKWARD_TRANSITIVE"}' localhost:8081/config/payments-value
{"compatibility":"BACKWARD_TRANSITIVE"}`,
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Đăng ký trong pipeline, đừng đăng ký ở production',
      text: 'Mặc định serializer tự đăng ký schema mới (`auto.register.schemas=true`). Khi đó instance đầu tiên có schema sai chỉ phát hiện ra lúc đang chạy, với lỗi 409 ở mọi lần gửi. Hãy đặt nó thành `false`, kiểm tra và đăng ký schema trong CI, và một thay đổi không tương thích sẽ bị chặn ngay ở pull request.',
    },
    { type: 'heading', text: 'Mức tương thích cho biết nên triển khai bên nào trước' },
    {
      type: 'table',
      head: ['Mức', 'Lời hứa', 'Thay đổi an toàn trong Avro', 'Triển khai trước'],
      rows: [
        ['`BACKWARD` (mặc định)', 'Schema **mới** đọc được dữ liệu **cũ**', 'Bỏ một field; thêm field có giá trị mặc định; `int` → `long`', 'Consumer'],
        ['`FORWARD`', 'Schema **cũ** đọc được dữ liệu **mới**', 'Thêm một field; bỏ field có giá trị mặc định', 'Producer'],
        ['`FULL`', 'Cả hai', 'Chỉ thêm hoặc bỏ field có giá trị mặc định', 'Thứ tự nào cũng được'],
        ['`NONE`', 'Không hứa gì', 'Bạn tự kiểm tra', 'Tất cả cùng lúc, hoặc dùng topic mới'],
      ],
    },
    {
      type: 'p',
      text: 'Thứ tự được suy ra từ lời hứa. Với `BACKWARD`, consumer đã cập nhật hiểu được cả record cũ lẫn mới nên có thể đi trước, còn consumer vẫn ở bản cũ có thể lỗi ngay ở record mới đầu tiên. Vì thế tai nạn thường gặp là một thay đổi đã qua được registry mà vẫn làm một dịch vụ dừng lại, do producer được triển khai hôm thứ Ba còn consumer thì thứ Năm.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'BACKWARD chỉ nhìn phiên bản mới nhất',
      text: 'Không có hậu tố `_TRANSITIVE`, registry chỉ so với **một** phiên bản, là bản cuối. Phiên bản 2 thêm `channel` có giá trị mặc định, phiên bản 3 bỏ giá trị mặc định đó: 3 đọc được 2, nên được chấp nhận. Nó không đọc được phiên bản 1. Chừng nào trong topic còn record của phiên bản 1, việc đọc lại từ offset 0 sẽ lỗi ở chúng. Nếu bạn giữ dữ liệu lâu hoặc dựng lại trạng thái từ đó, hãy dùng `BACKWARD_TRANSITIVE`.',
    },
    {
      type: 'list',
      items: [
        '**Đổi tên** là thêm cộng với bỏ. Trong Avro, một `alias` trong schema của bên đọc giúp đọc dữ liệu cũ. Nhiều khi khôn ngoan hơn là cứ sống chung với tên cũ.',
        '**Ý nghĩa** thì không có phép kiểm tra nào. Nếu `amount` là euro tới tháng Năm và là cent từ tháng Sáu, registry nào cũng nói được. Ý nghĩa mới thì thêm field mới.',
        '**Thay đổi phá vỡ hẳn** thì cần topic mới, `payments.v2`. Publish vào cả hai một thời gian, hoặc chuyển đổi bằng một dịch vụ nhỏ, chuyển từng consumer sang, rồi tắt topic cũ.',
        '**Schema của key** hầu như không bao giờ nên thay đổi. Byte khác nghĩa là partition khác, và trong topic được compact là một key khác.',
      ],
    },
    { type: 'heading', text: 'Retention quên theo tuổi, compaction quên theo key' },
    {
      type: 'p',
      text: 'Với `cleanup.policy=delete`, giá trị mặc định, Kafka xoá cả segment khi chúng cũ hơn `retention.ms` (7 ngày) hoặc khi partition vượt `retention.bytes` (mặc định không giới hạn). Cách này hợp với những sự kiện mất dần giá trị. Với `cleanup.policy=compact` thì tuổi không quan trọng: với mỗi key, record **mới nhất** ở lại, còn các record cũ hơn có thể bị xoá. Topic trở thành một bảng mà bên khác có thể nạp bằng cách đọc từ đầu. Chính Kafka cũng dùng cách này, cho `__consumer_offsets` và cho các changelog topic đứng sau state store của Kafka Streams.',
    },
    {
      type: 'table',
      head: ['', '`delete`', '`compact`', '`compact,delete`'],
      rows: [
        ['Câu hỏi', 'Gần đây có chuyện gì xảy ra?', 'Hiện giờ điều gì đúng?', 'Hiện giờ điều gì đúng, với những thứ gần đây có hoạt động?'],
        ['Ví dụ', 'Lượt click, sự kiện đơn hàng', 'Địa chỉ khách hàng, giá, thiết lập', 'Session, changelog của các cửa sổ thời gian'],
        ['Key', 'Không bắt buộc', '**Bắt buộc**: record không có key bị từ chối', '**Bắt buộc**'],
        ['Consumer mới nhận được', 'Bảy ngày gần nhất', 'Ít nhất là giá trị mới nhất của mỗi key', 'Như vậy, trừ những gì đã hết hạn'],
      ],
    },
    {
      type: 'list',
      items: [
        '**Segment đang ghi** không bao giờ được compact. Nó được đóng sau 1 GiB (`segment.bytes`) hoặc 7 ngày (`segment.ms`). Vì thế trong một topic nhỏ, các bản trùng có thể ở lại cả tuần.',
        'Log được dọn khi khoảng một nửa của nó là dữ liệu mới kể từ lượt trước (`min.cleanable.dirty.ratio`, 0,5). `max.compaction.lag.ms` buộc phải dọn sau một thời gian định trước, `min.compaction.lag.ms` bảo vệ các record còn mới.',
        'Thứ tự và offset giữ nguyên. Khoảng trống là chuyện bình thường, nên đừng bao giờ tính số record từ offset.',
        'Compaction hứa có **ít nhất** giá trị mới nhất, không hứa mỗi key đúng một record. Consumer áp dụng record theo thứ tự, và record cuối thắng.',
      ],
    },
    { type: 'heading', text: 'Tombstone, và việc chọn key' },
    {
      type: 'code',
      title: 'Một topic được compact, và cách xoá khỏi nó (từ Kafka 4.2 các tuỳ chọn cuối có tên --reader-property)',
      code: `$ kafka-topics --bootstrap-server kafka-1:9092 --create --topic customer-cities \\
    --partitions 6 --replication-factor 3 \\
    --config cleanup.policy=compact --config delete.retention.ms=604800000
Created topic customer-cities.

# key với value null là một tombstone: "hãy quên c-102"
$ echo 'c-102:NULL' | kafka-console-producer --bootstrap-server kafka-1:9092 --topic customer-cities \\
    --property parse.key=true --property key.separator=: --property null.marker=NULL`,
    },
    {
      type: 'p',
      text: 'Một tombstone (bia mộ) khiến các giá trị cũ bị xoá ở lượt dọn kế tiếp. Bản thân nó ở lại thêm `delete.retention.ms` nữa (mặc định 24 giờ), để những consumer hơi chậm vẫn kịp thấy nó. Sau đó nó cũng bị xoá, **dù mọi group đã đọc nó hay chưa**. Một consumer vắng mặt lâu hơn sẽ giữ key đã xoá mãi mãi, với lag bằng 0. Hãy đặt giá trị này cao hơn lần gián đoạn dài nhất có thể xảy ra. Nếu một consumer đã vắng lâu hơn thế, hãy cho nó bắt đầu lại từ đầu với kho trống. Điều tương tự đúng khi xoá dữ liệu cá nhân: tombstone khởi động việc xoá, còn `max.compaction.lag.ms` giới hạn thời gian giá trị cũ còn nằm trên đĩa.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Trong topic được compact, key là khoá chính',
      text: 'Key phải gọi tên đúng thứ mà value mô tả trọn vẹn. Nếu key là khách hàng, nhưng mỗi value chỉ nói về một kênh hay một địa chỉ, record mới hơn sẽ xoá mất dữ liệu không liên quan. Những record chỉ mang phần thay đổi ("+5 điểm") cũng không phù hợp: chỉ thay đổi cuối cùng còn lại. Các mất mát kiểu này không lộ ra cho tới khi consumer đầu tiên dựng lại trạng thái.',
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Toà nhà này giản lược chỗ nào',
      text: 'Các mô phỏng chỉ có một partition, đếm thời gian theo giờ và cho cleaner chạy đúng lúc cần. Bài lab chỉ biết record với ba kiểu đơn giản, bỏ qua union, alias và record lồng nhau. Câu báo lỗi và câu trả lời JSON khác nhau đôi chút giữa các phiên bản client và registry.',
    },
  ],
  check: [
    {
      question: 'Một subject đặt mức `BACKWARD`, và phiên bản 3 đổi `cents` từ `int` sang `long`. Registry chấp nhận. Cách triển khai nào an toàn?',
      options: ['Producer trước, vì registry đã duyệt schema', 'Consumer trước: schema mới đọc được cả record cũ và mới, còn consumer cũ không đọc được `long` thành `int`', 'Thứ tự nào cũng được, vì cả hai kiểu đều là số nguyên', 'Không cách nào, vì trong Avro không bao giờ được đổi kiểu'],
      answer: 1,
      explanation: '`BACKWARD` hứa rằng schema mới đọc được dữ liệu cũ và không nói gì về consumer cũ. Trong Avro, `int` có thể được nâng lên `long`, không có chiều ngược lại. Chỉ khi mọi consumer đã cập nhật thì mới được ghi giá trị `long` đầu tiên.',
    },
    {
      question: 'Phiên bản 2 thêm một field có giá trị mặc định, phiên bản 3 bỏ giá trị mặc định đó. Mức tương thích là `BACKWARD`. Chuyện gì xảy ra?',
      options: ['Registry từ chối phiên bản 3', 'Được chấp nhận và vô hại, vì giờ mọi producer đều gửi field này', 'Các record cũ được ghi lại theo phiên bản 3', 'Được chấp nhận, nhưng consumer dùng phiên bản 3 sẽ lỗi ở các record phiên bản 1 còn trong topic'],
      answer: 3,
      explanation: 'Phép kiểm tra chỉ xét phiên bản 2, trong đó field này có tồn tại. Record của phiên bản 1 không có field đó, và bên đọc cũng không còn giá trị mặc định. `BACKWARD_TRANSITIVE` so với mọi phiên bản và từ chối thay đổi này.',
    },
    {
      question: 'Consumer của một topic được compact bị tắt năm ngày. `delete.retention.ms` để mặc định. Điều gì có thể sai khi nó đọc tiếp từ offset đã commit?',
      options: ['Nó có thể đã bỏ lỡ tombstone và giữ lại những key đã bị xoá', 'Nó nhận lỗi, vì offset đó đã bị compact mất', 'Nó bỏ lỡ giá trị mới nhất của vài key', 'Không có gì, vì compaction chờ mọi consumer group'],
      answer: 0,
      explanation: 'Giá trị mới nhất của mọi key còn sống vẫn ở đó, nên không mất gì của hiện tại. Nhưng một tombstone có thể biến mất 24 giờ sau lượt dọn đầu tiên của nó. Consumer không bao giờ biết tới lệnh xoá. Nó nên dựng lại trạng thái từ đầu.',
    },
    {
      question: 'Topic được compact `stock` có key là `product_id`, và mỗi value chứa một kho hàng cùng số lượng ở kho đó. Vấn đề là gì?',
      options: ['Compaction cần value không có dữ liệu lồng nhau', 'Thứ tự các record của một sản phẩm bị mất', 'Record của một kho xoá mất record của các kho khác; key nên là `product_id:warehouse`, hoặc value nên liệt kê mọi kho', 'Không có vấn đề, miễn là `retention.ms` đủ dài'],
      answer: 2,
      explanation: 'Với compaction, hai record cùng key là hai phiên bản của cùng một thứ. Key và value phải mô tả cùng một đơn vị. `retention.ms` không có vai trò gì khi `cleanup.policy=compact`.',
    },
  ],
};
