import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Một cái bảng không bao giờ ghi đè' },
    {
      type: 'p',
      text: 'Bài đầu tiên của toà nhà này kết thúc ở table format: catalog trỏ tới metadata, metadata liệt kê các snapshot, và mỗi snapshot liệt kê các file Parquet của nó. Thiết kế đó cho bạn commit nguyên tử và time travel (đọc lại trạng thái cũ). Nó cũng có nghĩa là **không có gì bị ghi đè**. Mỗi lần update, delete hay compaction đều thêm file, còn file cũ nằm lại tới khi có người dọn. Một cơ sở dữ liệu tự dọn dẹp. Một bảng Iceberg cần kế hoạch bảo trì. Hành vi và giá trị mặc định ở đây là của Apache Iceberg 1.12 với Spark.',
    },
    {
      type: 'stack',
      title: 'Từ tên bảng tới các dòng',
      layers: [
        { label: 'Catalog', detail: 'Ánh xạ lake.orders tới file metadata hiện tại (một con trỏ, hoán đổi nguyên tử)', tone: 'primary' },
        { label: 'File metadata', detail: 'Schema, partition spec, thuộc tính, danh sách snapshot (00042-….metadata.json)', tone: 'accent' },
        { label: 'Manifest list', detail: 'Mỗi snapshot một file: các manifest kèm khoảng partition trong từng cái (snap-….avro)', tone: 'accent' },
        { label: 'Manifest', detail: 'Danh sách file kèm partition, số dòng, và min/max từng cột (….avro)', tone: 'accent' },
        { label: 'File dữ liệu và delete file', detail: 'Các dòng, và ghi chú về những dòng cần bỏ qua (….parquet)', tone: 'good' },
      ],
    },
    {
      type: 'p',
      text: 'Một query lập kế hoạch từ trên xuống. Manifest list loại bỏ cả manifest, manifest loại bỏ file, rồi engine mới mở Parquet. Không có lệnh `LIST` nào lên bucket. Cái giá là metadata lớn dần theo từng commit và từng file, nên một bảng có một triệu file nhỏ đã chậm từ trước khi dòng đầu tiên được đọc.',
    },
    { type: 'heading', text: 'Những partition mà người đọc không cần biết' },
    {
      type: 'p',
      text: 'Với kiểu thư mục của Hive, query phải lọc theo `dt`, còn lọc theo `event_time` thì đọc tất cả. Iceberg lưu **phép biến đổi** thay cho cột: "partition theo ngày của `order_time`". Engine suy ra điều kiện lọc partition từ điều kiện bình thường, gọi là **hidden partitioning**. Vì bố cục chỉ là metadata, bạn có thể đổi nó về sau. Đó là **partition evolution**: file cũ giữ bố cục cũ, file mới theo bố cục mới, và mỗi phần được lập kế hoạch với điều kiện lọc riêng.',
    },
    {
      type: 'code',
      title: 'Hidden partitioning, và một lần đổi ý (Spark SQL với Iceberg extensions)',
      code: `CREATE TABLE lake.orders (order_id BIGINT, customer_id BIGINT,
                          status STRING, amount DECIMAL(12,0), order_time TIMESTAMP)
USING iceberg
PARTITIONED BY (months(order_time));

-- chỉ đọc một tháng, dù không nhắc tới cột partition nào
SELECT sum(amount) FROM lake.orders
WHERE order_time >= TIMESTAMP '2026-04-01' AND order_time < TIMESTAMP '2026-04-08';

-- bảng đã lớn lên: từ giờ dùng ngày; không file nào bị viết lại
ALTER TABLE lake.orders REPLACE PARTITION FIELD order_time_month WITH days(order_time);`,
    },
    { type: 'heading', text: 'Hai cách đổi một dòng' },
    {
      type: 'table',
      head: ['', 'Copy-on-write (mặc định)', 'Merge-on-read'],
      rows: [
        ['Một lần update ghi', 'Trọn vẹn mọi file có dòng thay đổi', 'Một delete file nhỏ cộng các dòng mới'],
        ['Một lần đọc mở', 'Chỉ file dữ liệu', 'File dữ liệu và các delete file của chúng'],
        ['Hợp với', 'Thay đổi lớn, hiếm; nhiều người đọc', 'Thay đổi nhỏ, liên tục, như CDC'],
        ['Nếu bỏ mặc', 'Bản sao cũ chất đống trong lịch sử', 'Delete file chất đống và làm chậm mọi người đọc'],
        ['Đặt bằng', 'write.delete.mode, write.update.mode, write.merge.mode', 'Cũng ba thuộc tính đó; cần format version 2 trở lên'],
      ],
    },
    {
      type: 'p',
      text: 'Hãy nghĩ tới một MERGE mỗi giờ chạm vào một dòng ở mỗi file trong số một trăm file. Copy-on-write đọc và ghi cả trăm file 24 lần một ngày. Merge-on-read mỗi lần chỉ ghi vài kilobyte và để phần việc lại cho lúc khác. "Lúc khác" chính là job compaction, và chọn merge-on-read mà không có nó thì chỉ là chuyển hoá đơn sang người đọc.',
    },
    { type: 'heading', text: 'Bốn việc nhà' },
    {
      type: 'code',
      title: 'Kế hoạch hằng đêm cho một bảng partition theo ngày',
      code: `-- 1. Gộp file nhỏ và áp dụng delete file, chỉ ở nơi không còn ai ghi
CALL lake_cat.system.rewrite_data_files(
  table => 'lake.orders',
  where => 'order_time >= TIMESTAMP "2026-04-13 00:00:00" AND order_time < TIMESTAMP "2026-04-14 00:00:00"');

-- 2. Quên các snapshot cũ, và xoá những file chỉ chúng cần
CALL lake_cat.system.expire_snapshots(
  table => 'lake.orders', older_than => TIMESTAMP '2026-04-07 00:00:00', retain_last => 50);

-- 3. Xoá những file chưa từng được snapshot nào nhắc tới (thường mỗi tuần một lần là đủ)
CALL lake_cat.system.remove_orphan_files(
  table => 'lake.orders', older_than => TIMESTAMP '2026-04-11 00:00:00', dry_run => true);

-- 4. Sắp xếp lại metadata nếu bước lập kế hoạch bị chậm
CALL lake_cat.system.rewrite_manifests('lake.orders');`,
    },
    {
      type: 'list',
      items: [
        '**Compaction** nhắm tới 512 MB mỗi file. Chiến lược mặc định, bin-pack, chọn những file dưới 75% hoặc trên 180% kích thước đó, và viết lại một nhóm khi nhóm có ít nhất năm file, hoặc ít nhất hai file mà tổng vượt kích thước mục tiêu. Một file có kích thước tốt với vài dòng bị xoá sẽ không được chọn, trừ khi bạn đặt `delete-file-threshold` hoặc tỷ lệ dòng bị xoá đạt `delete-ratio-threshold` (0,3).',
        '**Compaction không giải phóng gì.** Snapshot cũ vẫn nhắc tới các file nhỏ, nên bucket còn phình ra tới khi các snapshot đó hết hạn. Expiry mới là bước xoá. Không truyền tham số thì nó giữ 5 ngày và ít nhất 1 snapshot.',
        '**File mồ côi** (orphan) là file do một job bị sập đã ghi mà chưa bao giờ commit. Expiry không thấy chúng, vì chưa snapshot nào từng nhắc tới chúng.',
        '**File metadata** cũng được giữ lại: mỗi commit một file. Với bảng streaming, hãy đặt `write.metadata.delete-after-commit.enabled=true`; mặc định nó tắt, và khi bật thì giữ 100 file gần nhất.',
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'File mồ côi và file đang được ghi trông y như nhau',
      text: 'Một lượt backfill ghi suốt sáu giờ có sáu giờ file mà chưa snapshot nào nhắc tới. Nếu trình dọn file mồ côi dùng ngưỡng tuổi một giờ, nó xoá chúng, backfill commit, và giờ bảng nhắc tới những file không tồn tại. Không snapshot nào sửa được chuyện đó. Hãy giữ ngưỡng cao hơn hẳn lượt ghi dài nhất của bạn. Mặc định là 3 ngày, và procedure của Spark từ chối mọi giá trị dưới 24 giờ.',
    },
    { type: 'heading', text: 'Nhiều bên ghi, không có lock' },
    {
      type: 'sequence',
      title: 'Compaction đụng độ một MERGE trên cùng partition',
      actors: ['Compaction', 'Catalog', 'Job MERGE'],
      messages: [
        { from: 0, to: 1, label: 'đọc snapshot 7', note: 'định thay file A và B' },
        { from: 2, to: 1, label: 'đọc snapshot 7' },
        { from: 2, to: 1, label: 'commit 8: A được thay bằng A2' },
        { from: 1, to: 2, label: 'chấp nhận' },
        { from: 0, to: 1, label: 'commit chồng lên 7', note: 'con trỏ đã dịch' },
        { from: 1, to: 0, label: 'từ chối' },
        { from: 0, to: 0, label: 'A còn trong bảng không?', note: 'không: bỏ cuộc' },
      ],
    },
    {
      type: 'p',
      text: 'Commit ở đây theo kiểu **lạc quan** (optimistic). Mỗi bên ghi làm việc một mình và cuối cùng thử hoán đổi con trỏ trong catalog. Nếu bên khác nhanh hơn, nó kiểm tra xem các giả định của mình còn đúng không. Một lần append không giả định gì và chỉ việc thử lại, mặc định tối đa 4 lần (`commit.retry.num-retries`). Một lần compaction giả định các file đầu vào vẫn còn. Nếu một MERGE đã thay một file trong số đó thì retry vô ích, vì ghi lại các dòng cũ sẽ huỷ mất lần cập nhật. Vậy hãy lên kế hoạch tránh nó: compact những partition đã đóng, hoặc đặt `partial-progress.enabled=true` để một lần viết lại lớn commit theo nhóm và mỗi xung đột chỉ mất một nhóm.',
    },
    {
      type: 'code',
      title: 'Quá khứ dài bao lâu? Time travel, một tag cho kiểm toán, và đường quay lại',
      code: `SELECT count(*) FROM lake.orders TIMESTAMP AS OF '2026-04-13 18:00:00';
SELECT committed_at, snapshot_id, operation FROM lake.orders.snapshots;

-- giữ một trạng thái lâu hơn mọi trạng thái khác
ALTER TABLE lake.orders CREATE TAG \`month-end-2026-03\` AS OF VERSION 5781947118336215154 RETAIN 400 DAYS;
SELECT sum(amount) FROM lake.orders VERSION AS OF 'month-end-2026-03';

-- huỷ một lượt nạp hỏng: bảng lại trỏ về một snapshot cũ hơn
CALL lake_cat.system.rollback_to_snapshot('lake.orders', 5781947118336215154);`,
    },
    {
      type: 'p',
      text: 'Thời gian lưu là sự cân bằng giữa ba mong muốn: huỷ một sai lầm, đọc một trạng thái cũ, và tốn ít dung lượng. Hãy giữ snapshot thông thường đủ lâu để bạn kịp nhận ra một lượt nạp hỏng, thường là một tuần. Đừng kéo dài con số đó chỉ vì một trạng thái mà kiểm toán cần; hãy gắn **tag** cho nó. Một tag giữ đúng một snapshot và các file của nó. Cũng vì vậy mà một tag hay branch bị bỏ quên rất tốn kém, nên hãy cho nó một `RETAIN` và thỉnh thoảng xem `lake.orders.refs`. Khi phải xoá dữ liệu của một người, DELETE mới chỉ là bước đầu: các dòng chỉ thật sự biến mất khi file đã được viết lại **và** mọi snapshot nhắc tới file cũ, kể cả snapshot có tag, đã hết hạn.',
    },
    { type: 'heading', text: 'Mỗi vùng một cách chăm sóc' },
    {
      type: 'table',
      head: ['Vùng', 'Chứa gì', 'Nạp thế nào', 'Chăm sóc'],
      rows: [
        ['Raw', 'Dữ liệu nguyên trạng khi tới, chỉ append, áp schema lúc đọc', 'Streaming, nhiều commit nhỏ', 'Compact các ngày đã đóng; giữ dữ liệu lâu, giữ snapshot ngắn'],
        ['Staging', 'Đã làm sạch, đúng kiểu, mỗi khoá một dòng', 'MERGE hằng giờ, thường từ CDC', 'Merge-on-read cộng compaction hằng đêm'],
        ['Curated', 'Bảng cho báo cáo, đã thống nhất với người dùng', 'Batch, mỗi ngày một lần', 'Copy-on-write; gắn tag cho các trạng thái đã lên báo cáo'],
      ],
    },
    {
      type: 'p',
      text: 'Nạp theo batch và theo streaming khác nhau chủ yếu ở tần suất commit. Mỗi phút một commit tạo ra 1.440 snapshot và ít nhất ngần ấy file mỗi ngày; mười phút một lần thì là 144. Hãy hỏi dữ liệu thật sự cần mới tới mức nào trước khi trả tiền cho phần chênh lệch. Các vùng cũng cho bạn đường quay lại: chừng nào raw còn đầy đủ, staging và curated đều dựng lại được.',
    },
  ],
  check: [
    {
      question: 'Compaction chạy hằng đêm và luôn thành công. Query nhanh, nhưng bucket phình ra nhanh hơn dữ liệu rất nhiều. Lý do nhiều khả năng nhất là gì?',
      options: ['Các file sau compaction quá lớn', 'Catalog giữ mọi phiên bản của con trỏ', 'Snapshot cũ không bao giờ hết hạn, nên mọi file đã bị thay vẫn còn có người cần', 'Compaction ghi Parquet không nén'],
      answer: 2,
      explanation: 'Một lần viết lại thêm file chứ không bỏ file nào. File bị thay chỉ bị xoá khi không còn snapshot nào nhắc tới nó, và đó là việc của `expire_snapshots`.',
    },
    {
      question: 'Một lượt `rewrite_data_files` hằng đêm trên partition hôm nay gần như lần nào cũng thất bại vì xung đột, trong khi một MERGE cập nhật partition đó vài phút một lần. Cách nào giúp được?',
      options: ['Chỉ compact những partition mà MERGE không còn thay đổi', 'Tăng `commit.retry.num-retries` lên 50', 'Cho snapshot hết hạn trước khi compact', 'Cấp thêm bộ nhớ cho job compaction'],
      answer: 0,
      explanation: 'Lần thử nào cũng thấy cùng một điều: file nó muốn thay đã bị thay rồi. Retry giải quyết cuộc đua giành con trỏ, không giải quyết một giả định đã sai. Thêm bộ nhớ cùng lắm chỉ làm job ngắn lại.',
    },
    {
      question: 'Vì sao `remove_orphan_files` với ngưỡng tuổi một giờ lại nguy hiểm?',
      options: ['Nó xoá cả những delete file đang được dùng', 'Nó cho hết hạn các snapshot trẻ hơn một giờ', 'Nó viết lại manifest trong lúc query đang đọc', 'Nó có thể xoá những file mà một job đang chạy đã ghi nhưng chưa commit'],
      answer: 3,
      explanation: 'Trước khi commit, file của một lượt ghi đang chạy trông y hệt phần sót lại của một lượt đã sập. Chỉ tuổi của file phân biệt được chúng, nên ngưỡng phải dài hơn lượt ghi lâu nhất.',
    },
    {
      question: 'Một bảng được partition theo tháng. Bạn thay partition field đó bằng ngày. Chuyện gì xảy ra với các file của năm ngoái?',
      options: ['Chúng được viết lại ở chế độ nền', 'Chúng giữ nguyên và được lập kế hoạch theo bố cục tháng', 'Chúng không prune được nữa cho tới khi compaction chạy', 'Query trên chúng phải nhắc tới cột partition cũ'],
      answer: 1,
      explanation: 'Partition evolution chỉ thay đổi metadata. Iceberg nhớ mỗi file được ghi bằng spec nào và từ cùng một điều kiện suy ra bộ lọc cho từng bố cục.',
    },
  ],
};
