import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Sau mã 200' },
    {
      type: 'p',
      text: 'Bài đầu tiên kết thúc khi object đã được cất an toàn: nhất quán mạnh, có version, có mã hoá. Bài này theo dõi những gì S3 có thể làm **sau khi** đã trả lời lệnh PUT của bạn. Nó có thể chép object sang bucket khác, từ chối xoá cho tới một ngày nhất định, và báo cho hệ thống khác biết object đã có. Cả ba đều được cấu hình trên bucket, đều chạy mà không cần mã của bạn, và mỗi thứ có một kẽ hở mà người ta thường phát hiện ra giữa lúc sự cố.',
    },
    { type: 'heading', text: 'Replication: quy tắc cho những gì đến sau' },
    {
      type: 'p',
      text: '**Live replication** (sao chép trực tiếp) chép các version mới của object sang một hay nhiều bucket khác. Bucket đích ở Region khác thì gọi là *Cross-Region Replication* (CRR), ở cùng Region thì là *Same-Region Replication* (SRR). Cả hai bucket phải bật versioning, và S3 cần một IAM role để đọc bên này, ghi bên kia. Việc chép là **bất đồng bộ**: lệnh PUT được trả lời trước khi bản sao có mặt. CRR phòng khi mất cả một Region và đưa dữ liệu lại gần người đọc. SRR dành cho một tài khoản thứ hai, hoặc để gom log về một chỗ.',
    },
    {
      type: 'code',
      title: 'Một quy tắc nói rõ có gì và không có gì',
      code: [
        '$ aws s3api put-bucket-replication --bucket orders-invoices-123456789012 \\',
        '    --replication-configuration file://replication.json',
        '{',
        '  "Role": "arn:aws:iam::123456789012:role/invoices-replication",',
        '  "Rules": [{',
        '    "ID": "invoices-to-frankfurt", "Status": "Enabled", "Priority": 1,',
        '    "Filter": { "Prefix": "invoices/" },',
        '    "DeleteMarkerReplication": { "Status": "Disabled" },',
        '    "SourceSelectionCriteria": { "SseKmsEncryptedObjects": { "Status": "Enabled" } },',
        '    "Destination": {',
        '      "Bucket": "arn:aws:s3:::orders-invoices-copy-123456789012",',
        '      "EncryptionConfiguration": { "ReplicaKmsKeyID": "arn:aws:kms:eu-central-1:123456789012:key/…" },',
        '      "ReplicationTime": { "Status": "Enabled", "Time": { "Minutes": 15 } },',
        '      "Metrics": { "Status": "Enabled", "EventThreshold": { "Minutes": 15 } }',
        '    }',
        '  }]',
        '}',
      ].join('\n'),
    },
    {
      type: 'table',
      head: ['Thứ gì', 'Quy tắc trực tiếp có chép không?', 'Muốn có thì làm gì'],
      rows: [
        ['Version mới khớp bộ lọc, kèm metadata và tag', 'Có', ''],
        ['Object được ghi trước khi có quy tắc', 'Không', 'S3 Batch Replication, một job do bạn khởi chạy'],
        ['Object dùng SSE-KMS', 'Không, và không có lỗi nào báo cho bạn', '`SseKmsEncryptedObjects`, một key ở Region đích, và quyền KMS cho role'],
        ['Delete marker', 'Không, trừ khi bạn yêu cầu', '`DeleteMarkerReplication`; không dùng được với quy tắc lọc theo tag'],
        ['Lệnh xoá có nêu version ID', 'Không bao giờ', 'Cố ý như vậy: lệnh xoá ác ý không lan sang bên kia'],
        ['Bản sao do một quy tắc khác tạo ra', 'Không, bản sao không nối chuỗi', 'Một quy tắc từ bucket đầu tới từng đích, hoặc Batch Replication'],
        ['Những gì lifecycle rule làm', 'Không', 'Cấu hình lifecycle ở cả bucket đích'],
      ],
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Sao lưu hay bản gương? Hãy quyết định về delete marker',
      text: 'Với một **bản gương** phục vụ người đọc, hãy sao chép delete marker, nếu không file đã xoá vẫn hiện ở đó. Với một **bản sao lưu** thì đừng: một script xoá nhầm prefix sẽ giấu luôn các file đó trong bản sao chỉ sau vài phút.',
    },
    { type: 'heading', text: 'Đã tới nơi chưa?' },
    {
      type: 'p',
      text: 'Lệnh HEAD trên object nguồn cho thấy `x-amz-replication-status`: `PENDING`, `COMPLETED` hoặc `FAILED`. Bản sao thì ghi `REPLICA`. Object `FAILED` không tự được thử lại; sau khi sửa nguyên nhân, thường là thiếu quyền, hãy chạy Batch Replication cho những cái bị lỗi. Đa số object tới nơi trong vài giây, nhưng không có gì bảo đảm. **Replication Time Control** (RTC) bổ sung lời hứa đó: cam kết dịch vụ 99,9 % trong 15 phút, metric về phần còn tồn, và một sự kiện cho mỗi object trễ quá 15 phút. Nó tính thêm phí theo GB. Không có nó, khi viết kế hoạch phục hồi hãy coi tuổi của bản sao thứ hai là không biết trước.',
    },
    { type: 'heading', text: 'Object Lock: version không xoá được' },
    {
      type: 'p',
      text: 'Versioning phòng tai nạn, chứ không phòng được người xoá luôn cả các version. **Object Lock** đóng cánh cửa đó lại. Nó gắn cho version một ngày *retain until* (giữ tới), đặt trên từng object hoặc lấy theo mặc định của bucket, và trước ngày đó S3 từ chối xoá version ấy. Nó cần versioning, và một khi đã bật thì không tắt được cả hai trên bucket đó nữa.',
    },
    {
      type: 'table',
      head: ['', 'Chế độ governance', 'Chế độ compliance', 'Legal hold'],
      rows: [
        ['Kết thúc', 'Khi tới ngày', 'Khi tới ngày', 'Khi có người gỡ ra'],
        ['Ai xoá sớm được', 'Người có quyền `s3:BypassGovernanceRetention` và gửi kèm header vượt khoá', 'Không ai, kể cả root user', 'Không ai, chừng nào còn bật'],
        ['Kéo ngày lại gần được không', 'Được, với cùng quyền đó', 'Không, chỉ gia hạn thêm được', 'Nó không có ngày'],
        ['Dùng cho', 'Phòng nhầm lẫn, và thử nghiệm một chính sách', 'Quy định pháp lý, và bản sao lưu phải sống sót khi tài khoản admin bị đánh cắp', 'Vụ kiện hoặc cuộc điều tra'],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Hãy thử compliance với một ngày trước',
      text: 'Lỡ tay đặt thời hạn giữ mặc định mười năm ở chế độ compliance nghĩa là một hoá đơn, và có thể cả một rắc rối về quyền riêng tư, trong mười năm. Lối thoát duy nhất là đóng tài khoản AWS. Hãy bắt đầu ở chế độ governance, hoặc với thời hạn một ngày, và kiểm tra thời gian dài nhất mà quy định xoá dữ liệu của bạn cho phép trước khi đặt con số thật.',
    },
    {
      type: 'p',
      text: 'Những gì khoá **không** làm mới khiến người ta bất ngờ. Lệnh DELETE không kèm version ID vẫn thành công: nó thêm một delete marker, và file trông như đã mất. Ghi đè key cũng thành công và tạo version mới. Version bị khoá nằm bên dưới, gỡ marker đi là nó trở lại. Chỉ lệnh DELETE nêu đích danh version mới bị từ chối, với `AccessDenied`. Nếu dữ liệu được mã hoá bằng KMS key của riêng bạn thì key đó cũng là một phần của bản sao lưu: object còn khoá mà key đã bị xoá thì không đọc được nữa.',
    },
    {
      type: 'p',
      text: 'Khoá và replication phối hợp được với nhau. Bản sao giữ thời hạn của object nguồn; nếu object nguồn không có, mặc định của bucket đích được áp dụng. Nếu bucket nguồn có Object Lock thì bucket đích cũng phải có. Một cách bố trí vừa chắc vừa đơn giản là bucket nguồn bình thường, còn bucket đích nằm ở một tài khoản riêng với thời hạn giữ mặc định ở chế độ compliance. Policy cho tài khoản thứ hai là chủ đề của bài học về nhiều tài khoản ở Cổng gác IAM.',
    },
    { type: 'heading', text: 'Sự kiện: ít nhất một lần, không theo thứ tự nào' },
    {
      type: 'table',
      head: ['Đích', 'Chọn khi', 'Cần nhớ'],
      rows: [
        ['Lambda', 'Mỗi object cần một phản ứng nhỏ', 'Gọi bất đồng bộ: hãy cấu hình việc xảy ra sau lần thử lại cuối cùng'],
        ['SQS, hàng đợi standard', 'Công việc có thể dồn lại', 'Lựa chọn thường gặp đặt trước một worker; hàng đợi FIFO không được nhận trực tiếp'],
        ['SNS, topic standard', 'Nhiều bên đọc cùng một sự kiện', 'Toả ra mỗi bên đọc một hàng đợi'],
        ['EventBridge', 'Lọc theo nhiều thứ hơn prefix và suffix, nhiều đích, lưu trữ và phát lại', 'Bật một lần cho cả bucket; nó nhận mọi sự kiện và rule của bạn chọn lọc'],
      ],
    },
    {
      type: 'sequence',
      title: 'Hai lần ghi, ba message, sai thứ tự',
      actors: ['orders-app', 'S3', 'SQS', 'consumer'],
      messages: [
        { from: 0, to: 1, label: 'PUT orders/1042.json (paid)' },
        { from: 0, to: 1, label: 'PUT orders/1042.json (refunded)' },
        { from: 1, to: 2, label: 'sự kiện: refunded', note: 'sequencer …9CFF0B' },
        { from: 1, to: 2, label: 'sự kiện: paid', note: 'sequencer …9BC2E9, nhỏ hơn, tức là cũ hơn' },
        { from: 2, to: 3, label: 'refunded, rồi paid' },
        { from: 2, to: 3, label: 'paid, gửi thêm lần nữa' },
      ],
    },
    {
      type: 'list',
      items: [
        '**Hãy chờ đợi message trùng và lộn xộn.** S3 gửi ít nhất một lần, thường trong vài giây, đôi khi sau một phút hoặc hơn. Hãy viết consumer sao cho xử lý lặp lại cũng vô hại (idempotent). Với một bảng bám theo bucket, hãy lưu `sequencer` và chỉ cập nhật khi giá trị mới lớn hơn. Thêm số 0 vào bên trái giá trị ngắn hơn rồi so như chuỗi, và chỉ so trong cùng một key.',
        '**Giải mã key.** Key trong sự kiện được mã hoá kiểu URL: `red flower.jpg` tới nơi thành `red+flower.jpg`. Mã bỏ qua bước này vẫn chạy tốt, cho tới khi có khách đặt tên file có dấu cách.',
        '**Cấp quyền ở phía đích.** Policy của hàng đợi, topic hay function phải cho phép `s3.amazonaws.com`, giới hạn bằng `aws:SourceArn` về đúng bucket của bạn. S3 kiểm tra điều này khi bạn lưu cấu hình, và gửi một `s3:TestEvent` mà consumer phải biết bỏ qua.',
        '**Đừng bao giờ lắng nghe ở nơi mình ghi.** Function được bucket kích hoạt rồi ghi kết quả vào chính bucket đó sẽ tự kích hoạt mình. Hãy dùng bucket thứ hai, hoặc bộ lọc prefix không chứa đầu ra. Lambda phát hiện các vòng lặp như vậy và chặn sau khoảng 16 vòng, nếu function ghi bằng một AWS SDK đủ mới. Đừng thiết kế dựa vào điều đó.',
      ],
    },
    {
      type: 'code',
      title: 'Lệnh cập nhật an toàn trước message trễ (PostgreSQL)',
      code: [
        'INSERT INTO catalogue (order_key, status, sequencer)',
        "VALUES (:key, :status, lpad(:sequencer, 32, '0'))",
        'ON CONFLICT (order_key) DO UPDATE',
        '  SET status = EXCLUDED.status, sequencer = EXCLUDED.sequencer',
        '  WHERE catalogue.sequencer < EXCLUDED.sequencer;',
      ].join('\n'),
    },
  ],
  check: [
    {
      question: 'Bạn thêm quy tắc replication cho một bucket có dữ liệu hai năm. Một tuần sau, bucket đích chỉ có dữ liệu của một tuần. Còn thiếu gì?',
      options: ['Replication Time Control', 'Một job S3 Batch Replication cho các object đã có', 'Versioning ở bucket nguồn', 'Một lifecycle rule ở bucket đích'],
      answer: 1,
      explanation: 'Live replication chỉ lo những gì được ghi sau khi có quy tắc. Object đã có cần một job Batch Replication. Còn nếu thiếu versioning thì quy tắc đã không tạo được ngay từ đầu.',
    },
    {
      question: 'Một bucket có thời hạn giữ mặc định một năm ở chế độ compliance. Ai đó chạy `aws s3 rm` với một file, không kèm version ID. Chuyện gì xảy ra?',
      options: ['Lệnh bị từ chối với AccessDenied', 'File bị xoá, vì người chạy là root user', 'Thời hạn giữ bị rút về hôm nay', 'Một delete marker che file đi, còn version bị khoá vẫn ở đó'],
      answer: 3,
      explanation: 'Object Lock bảo vệ version. Xoá theo tên chỉ thêm một marker. Lệnh xoá nêu đích danh version bị khoá mới nhận AccessDenied, với bất kỳ ai.',
    },
    {
      question: 'Một consumer giữ một bảng bám theo bucket. Quy tắc nào giúp nó đúng cả khi sự kiện tới trễ, lặp lại hoặc đảo thứ tự?',
      options: ['Chỉ cập nhật dòng khi sequencer của sự kiện lớn hơn giá trị đang lưu', 'Bỏ qua sự kiện có version ID đã xử lý', 'Sắp mỗi lô theo thời gian sự kiện', 'Luôn ghi sự kiện tới sau cùng'],
      answer: 0,
      explanation: 'So sequencer trong cùng một key xử lý được cả ba trường hợp. Bỏ message trùng không giúp gì khi hai message khác nhau tới sai thứ tự, và một lô thì không nhìn thấy lô sau.',
    },
    {
      question: 'Hoá đơn mới tới được bản sao, trừ những cái mã hoá bằng KMS key. Ứng dụng không báo lỗi nào. Lý do khả dĩ là gì?',
      options: ['Object mã hoá không bao giờ sao chép được', 'Bản sao vẫn đang trên đường, chờ một ngày', 'Quy tắc không chọn object SSE-KMS, hoặc không chỉ ra key dùng được ở Region đích', 'Delete marker không được sao chép'],
      answer: 2,
      explanation: 'Object SSE-KMS phải được bật riêng: quy tắc phải chọn chúng, chỉ ra một key ở Region của bucket đích, và role cần quyền với cả hai key.',
    },
  ],
};
