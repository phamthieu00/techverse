import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Trong hồ dữ liệu, file chính là bảng' },
    {
      type: 'p',
      text: 'Data lake là object storage — Amazon S3, Google Cloud Storage, Azure Blob Storage — chứa các file mà những query engine như Trino, Athena hay Spark đọc trực tiếp. Object storage rẻ và bền, nhưng nó không phải hệ thống file. Không có thư mục, chỉ có key, chẳng hạn `events/dt=2026-03-14/part-00000.snappy.parquet`; một "thư mục" chỉ là một prefix dùng chung. Muốn tìm file thì phải gọi `ListObjectsV2`, và mỗi request trả về tối đa 1.000 key. Một object được ghi nguyên khối và thay thế nguyên khối, và không có rename: chuyển một object đi là sao chép rồi xoá. S3 đã nhất quán mạnh (strongly consistent) từ tháng 12/2020, nên LIST ngay sau PUT sẽ thấy object mới, nhưng vẫn không có transaction nào trải trên nhiều hơn một object. Gần như mọi thứ trong toà nhà này đều bắt nguồn từ vài sự thật ấy.',
    },
    {
      type: 'table',
      head: ['', 'CSV', 'JSON Lines', 'Avro', 'Parquet'],
      rows: [
        ['Bố cục', 'Các dòng văn bản', 'Mỗi dòng một object JSON', 'Các dòng nhị phân theo block', 'Các cột nhị phân theo row group'],
        ['Schema đi kèm file', 'Không, đến kiểu dữ liệu cũng không', 'Chỉ có tên trường', 'Có, nằm ở header', 'Có, nằm ở footer'],
        ['Đọc 3 trong 18 cột', 'Parse mọi byte', 'Parse mọi byte', 'Giải mã mọi dòng', 'Chỉ đọc 3 column chunk đó'],
        ['Bỏ qua dữ liệu mà không cần đọc', 'Không', 'Không', 'Không', 'Có: min/max theo từng row group và cột'],
        ['Mạnh nhất ở', 'Trao đổi với con người và bảng tính', 'Payload API thô, log', 'Luồng bản ghi, ví dụ Kafka', 'Query phân tích'],
      ],
    },
    {
      type: 'stack',
      title: 'Bên trong một file Parquet',
      layers: [
        { label: 'PAR1', detail: 'Magic number 4 byte ở đầu file', tone: 'muted' },
        { label: 'Row group 0', detail: 'Mỗi cột một column chunk, mỗi chunk chia thành các page khoảng 1 MiB', tone: 'primary' },
        { label: 'Row group 1 … n', detail: 'Bộ ghi Java (parquet-mr) mặc định nhắm khoảng 128 MiB cho mỗi row group', tone: 'primary' },
        { label: 'Footer', detail: 'Schema, offset của các row group, cùng min, max và số NULL của từng column chunk', tone: 'accent' },
        { label: 'Độ dài footer + PAR1', detail: '8 byte cuối, để bên đọc tìm ra footer chỉ với một lệnh GET có Range', tone: 'muted' },
      ],
    },
    {
      type: 'terms',
      items: [
        {
          term: 'Partition kiểu Hive',
          definition: 'Mã hoá giá trị của một cột vào key, như `dt=2026-03-14/`. Metastore ghi lại từng partition và vị trí của nó; còn file bên trong là bất cứ thứ gì lệnh LIST trên vị trí đó trả về.',
        },
        {
          term: 'Partition pruning',
          definition: 'Bỏ qua cả partition trước khi list bất kỳ object nào, vì mệnh đề WHERE gọi thẳng tên cột partition. Điều kiện lọc trên cột khác, kể cả một cột tương quan hoàn hảo như `event_time`, không prune được.',
        },
        {
          term: 'Schema-on-read',
          definition: 'File được lưu đúng như khi đến và schema chỉ được áp lúc đọc. Bước nạp không bao giờ thất bại vì sai hình dạng; bước đọc thì có thể, hoặc lặng lẽ trả về NULL.',
        },
        {
          term: 'Vấn đề file nhỏ (small files)',
          definition: 'Nhiều object tí hon tốn kém hơn hẳn số byte của chúng: mỗi object là một mục trong LIST, một lệnh GET để đọc footer, một task phải lập lịch và một dòng trong metastore hay manifest. Engine chạy tốt nhất với object cỡ khoảng 128 MiB đến 1 GiB.',
        },
        {
          term: 'Compaction',
          definition: 'Ghi lại nhiều file nhỏ của một partition thành vài file lớn. Nó thay đổi file, không bao giờ thay đổi dòng.',
        },
        {
          term: 'Table format',
          definition: 'Apache Iceberg, Delta Lake hay Apache Hudi: các file metadata liệt kê chính xác những data file nào tạo nên từng phiên bản của bảng, để một thay đổi được công bố bằng một commit nguyên tử thay vì bằng cách thêm và xoá từng object một.',
        },
      ],
    },
    {
      type: 'code',
      title: 'Một bảng kiểu Hive trên S3, như Athena hay Hive định nghĩa',
      code: `s3://lake/events/
├── dt=2026-03-13/
│   ├── part-00000.snappy.parquet      256 MiB
│   └── part-00001.snappy.parquet      256 MiB
└── dt=2026-03-14/
    └── part-00000.snappy.parquet      256 MiB

-- Bảng là một schema cộng một vị trí. Không có gì được nạp cả.
CREATE EXTERNAL TABLE lake.events (
  event_id   string,
  user_id    bigint,
  event_type string,
  country    string,
  event_time timestamp
)
PARTITIONED BY (dt string)
STORED AS PARQUET
LOCATION 's3://lake/events/';

-- Một prefix dt=... mới sẽ vô hình cho đến khi được đăng ký:
MSCK REPAIR TABLE lake.events;
-- hoặc, rẻ hơn khi chỉ có một ngày:
ALTER TABLE lake.events ADD PARTITION (dt = '2026-03-15');

-- Được prune: chỉ 7 partition được list và đọc.
SELECT count(*) FROM lake.events
WHERE dt BETWEEN '2026-03-08' AND '2026-03-14';

-- Không được prune: mọi partition bị list và mọi footer bị mở,
-- dù min/max của event_time vẫn bỏ qua được phần lớn row group.
SELECT count(*) FROM lake.events
WHERE event_time >= TIMESTAMP '2026-03-08 00:00:00';`,
    },
    {
      type: 'p',
      text: 'Hãy chọn cột partition theo cách dữ liệu được truy vấn và theo lượng dữ liệu có thật. Partition `dt` theo ngày, mỗi ngày vài file cỡ vài trăm MiB, là trường hợp phổ biến với dữ liệu sự kiện. Partition theo giờ khi mỗi ngày chỉ có một gigabyte sẽ sinh ra 24 file nhỏ mỗi ngày; partition theo một cột có cardinality cao như `user_id` sẽ sinh ra hàng triệu partition, mỗi partition vài kilobyte, mà metastore và mọi query planner sau đó đều phải liệt kê.',
    },
    {
      type: 'list',
      items: [
        '**Thêm một cột ở cuối**: an toàn với mọi định dạng. File cũ không có cột đó và trả về NULL cho nó.',
        '**CSV được khớp theo vị trí**: chèn một cột vào giữa là mọi cột phía sau lặng lẽ lệch đi một ô, nên giá trị rơi vào sai tên cột.',
        '**Parquet trong bảng Hive được khớp theo tên** (mặc định của Athena): đổi tên `country` thành `country_code` là mọi file cũ trả về NULL cho tên mới.',
        '**Đổi kiểu dữ liệu**: nới `int` thành `bigint` thường được chấp nhận; phần lớn các thay đổi khác sẽ thất bại lúc đọc với lỗi như `HIVE_BAD_DATA: Field amount\'s type INT64 in parquet is incompatible with type string defined in table schema`.',
        '**Iceberg theo dõi cột bằng ID, không bằng tên hay vị trí**: đổi tên, xoá và sắp xếp lại cột chỉ là thay đổi metadata, và file cũ vẫn đọc bình thường.',
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Streaming sinh ra file nhỏ',
      text: 'Một job ingest flush vài phút một lần — Spark Structured Streaming, S3 sink của Kafka Connect, Amazon Data Firehose — ghi ra một object mới sau mỗi lần flush, dù nó chứa 3 GiB hay 3 KiB. Nếu bỏ mặc, một bảng ít dữ liệu vẫn sẽ có hàng trăm object mỗi ngày, và query nào cũng phải trả giá để list rồi mở chúng. Hãy lên kế hoạch cho job compaction ngay từ đầu, và chạy nó trên những partition không còn được ghi vào nữa.',
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Vì sao có table format',
      text: 'Trong một bảng Hive thuần, compaction phải ghi file mới rồi mới xoá file cũ, và một bên đọc list prefix vào giữa hai bước đó sẽ thấy cả hai. Iceberg và Delta Lake tránh được chuyện này bằng cách không bao giờ bắt bên đọc phải LIST. Iceberg giữ trong catalog một con trỏ tới file metadata hiện hành, từ đó dẫn đến một snapshot, các manifest của nó và danh sách chính xác các data file; mỗi commit ghi metadata mới rồi tráo con trỏ một cách nguyên tử. Delta Lake thì nối thêm một file JSON đánh số như `_delta_log/00000000000000000042.json` và cứ 10 commit lại ghi một checkpoint Parquet. Cả hai đều cho commit nguyên tử, time travel và schema evolution. Toà nhà này trình bày ý tưởng, không đi vào bố cục file chính xác của từng định dạng.',
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Bài lab đã đơn giản hoá những gì',
      text: 'Các con số trong bài lab đến từ một mô hình chi phí nhỏ: kích thước mỗi ngày cố định cho từng định dạng, độ song song của engine cố định, và giả định Parquet nén file nhỏ tốt ngang file lớn, điều mà thực tế không đúng. Engine thật còn cache kết quả list và footer. Tỉ lệ giữa các con số là thực tế; số giây chính xác thì không.',
    },
  ],
  check: [
    {
      question: 'Một bảng được partition theo `dt`. Một query chỉ lọc theo `event_time >= TIMESTAMP \'2026-03-08 00:00:00\'`. Engine sẽ làm gì?',
      options: [
        'Chỉ đọc các partition từ ngày 8/3 trở đi, vì event_time và dt luôn khớp nhau',
        'List mọi partition và mở mọi file, dù thống kê của Parquet vẫn có thể bỏ qua những row group nằm ngoài khoảng',
        'Từ chối query vì mệnh đề WHERE thiếu cột partition',
        'Chỉ đọc metastore, vì kết quả chỉ là một phép đếm',
      ],
      answer: 1,
      explanation: 'Pruning chỉ hoạt động với điều kiện trên cột partition. Engine không biết event_time và dt tương quan với nhau, nên phải xét mọi partition; thống kê ở footer giúp tránh đọc phần lớn dữ liệu, nhưng mọi object vẫn bị list và mở. Hãy thêm cả điều kiện lọc theo `dt`.',
    },
    {
      question: 'Vì sao `SELECT country, count(*) … WHERE event_type = \'purchase\'` đọc từ Parquet ít hơn hẳn so với từ JSON nén gzip?',
      options: [
        'File Parquet lúc nào cũng nhỏ hơn JSON nén gzip',
        'Parquet được lưu trong metastore còn JSON thì không',
        'Parquet lưu riêng từng cột, nên chỉ những column chunk cần thiết được tải về, và thống kê ở footer cho phép bỏ qua cả row group',
        'JSON phải được chuyển sang CSV trước khi truy vấn được',
      ],
      answer: 2,
      explanation: 'Định dạng theo dòng buộc bên đọc phải giải nén và parse mọi trường của mọi dòng. Bố cục theo cột và thống kê theo từng row group của Parquet cho phép bên đọc tải vài column chunk bằng các lệnh GET có Range và bỏ qua phần còn lại.',
    },
    {
      question: 'Một job streaming ghi mỗi phút một file Parquet cho mỗi partition. Query ngày càng chậm dù lượng dữ liệu không đổi. Cách sửa thông thường là gì?',
      options: [
        'Chuyển file sang CSV vì parse nhanh hơn',
        'Partition bảng thêm theo phút',
        'Thêm partition để mỗi partition chứa ít file hơn',
        'Compact mỗi partition đã khép lại thành vài file cỡ khoảng 128 MiB đến 1 GiB',
      ],
      answer: 3,
      explanation: 'Chi phí tính theo từng object: mục trong LIST, lần đọc footer, việc lập lịch task. Compaction ghi lại nhiều file nhỏ thành vài file lớn mà không đổi dòng nào. Partition mịn hơn chỉ làm vấn đề tệ thêm.',
    },
    {
      question: 'Một table format như Iceberg bổ sung gì cho các file Parquet trên object storage?',
      options: [
        'Metadata liệt kê chính xác những file nào tạo nên từng snapshot, để một thay đổi trở nên hữu hình qua một commit nguyên tử',
        'Một codec nén nhanh hơn Snappy',
        'Một server giữ dữ liệu trong bộ nhớ',
        'Tự động chuyển file CSV sang Parquet',
      ],
      answer: 0,
      explanation: 'Object storage không thể thay nhiều object trong một bước. Table format chuyển định nghĩa "những file nào thuộc bảng" vào metadata, và mỗi commit tráo metadata đó một cách nguyên tử. Bên đọc chỉ thấy snapshot cũ hoặc snapshot mới, không bao giờ thấy lẫn lộn.',
    },
  ],
};
