import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Bảng là một đống, index là một danh sách có thứ tự' },
    {
      type: 'p',
      text: 'PostgreSQL giữ các dòng của bảng trong những trang 8 kB, không theo thứ tự nào hữu ích. Nơi lưu đó gọi là **heap**. Để tìm đơn hàng của một khách mà không có gì trợ giúp, cơ sở dữ liệu phải đọc mọi trang. Index là một cấu trúc thứ hai chứa giá trị của vài cột **theo thứ tự đã sắp xếp**, mỗi giá trị kèm con trỏ tới dòng của nó. Các ví dụ ở đây dùng một bảng `orders` có 12 triệu dòng trên 150.000 trang. Phần mô phỏng, bài lab và thử thách cũng dùng bảng này, và các plan bên dưới đến từ cùng một mô hình nhỏ.',
    },
    {
      type: 'stack',
      title: 'Đường đi xuống của một B-tree trên 12 triệu dòng',
      layers: [
        { label: 'Trang gốc', detail: 'Phần nào của dải key?', tone: 'primary' },
        { label: 'Trang giữa', detail: 'Thêm một lần chọn trong vài trăm nhánh', tone: 'accent' },
        { label: 'Trang lá', detail: 'Các mục đã sắp xếp, nối với lá kế bên; khoảng 260 mục mỗi trang với hai key 8 byte', tone: 'good' },
        { label: 'Heap', detail: 'Chính các dòng dữ liệu, mỗi dòng nằm rải rác tốn một lần ghé trang', tone: 'muted' },
      ],
    },
    {
      type: 'p',
      text: 'Ba lần đọc trang dẫn tới mục khớp đầu tiên, và bảng lớn gấp mười chỉ thêm nhiều nhất một lần nữa. Từ đó, lượt quét đi dọc theo các lá chừng nào các mục còn khớp. Vì vậy chi phí của index scan không nằm ở đường đi xuống. Nó là **số mục phải đi qua** cộng với **số trang heap phải ghé** sau đó. Thiết kế index tốt là giữ cả hai con số gần với số dòng bạn cần.',
    },
    { type: 'heading', text: 'Thứ tự cột trong index nhiều cột' },
    {
      type: 'p',
      text: 'Index trên `(customer_id, created_at)` được sắp như danh bạ điện thoại: theo khách hàng, rồi theo ngày trong từng khách. Với `WHERE customer_id = 8812 AND created_at >= …`, mọi mục khớp nằm cạnh nhau. Đảo hai cột lại, index được sắp theo ngày: lượt quét phải đi qua 90 ngày đơn hàng của **tất cả mọi người** để nhặt ra một khách. Quy tắc: cột so sánh bằng `=` đứng trước, sau đó tới **một** cột có khoảng hoặc dùng để sắp xếp. Điều kiện trên một cột đứng sau khoảng đầu tiên vẫn được kiểm tra ngay trong index, nhờ vậy đỡ phải ghé bảng, nhưng nó không rút ngắn đoạn phải đọc.',
    },
    {
      type: 'table',
      head: ['Câu truy vấn', '`(customer_id, created_at)`', '`(created_at, customer_id)`'],
      rows: [
        ['Một khách, 90 ngày gần nhất', 'Đi qua 493 mục', 'Đi qua 986.301 mục'],
        ['Một khách, từ trước tới nay', 'Tốt: đúng cột đầu', 'Hầu như vô ích'],
        ['Mọi đơn của tuần trước', 'Hầu như vô ích', 'Tốt: đúng cột đầu'],
        ['Một khách, mới nhất trước, `LIMIT 20`', 'Đọc 20 mục, không cần sắp xếp', 'Đi ngược qua mọi khách cho tới khi đủ 20'],
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Skip scan trong PostgreSQL 18',
      text: 'Từ phiên bản 18, B-tree còn dùng được cả khi thiếu điều kiện trên cột đầu: lượt quét tìm một lần cho mỗi giá trị khác nhau của cột đó. Cách này chỉ có lợi khi số giá trị ấy ít, một nhúm quốc gia chứ không phải 300.000 khách hàng. Dòng `Index Searches` trong plan cho biết đã có bao nhiêu lần tìm. Nó cứu được vài câu truy vấn; nó không thay thế được thứ tự cột đúng.',
    },
    { type: 'heading', text: 'Những index nhỏ hơn và khéo hơn' },
    {
      type: 'code',
      title: 'Bốn cách chỉ đánh index đúng thứ câu truy vấn cần',
      code: `-- Một phần: chỉ một phần nghìn số đơn còn đang pending
CREATE INDEX orders_pending_idx ON orders (created_at) WHERE status = 'pending';

-- Bao phủ: total_cents nằm trong trang lá, nhưng không thuộc khoá sắp xếp
CREATE INDEX orders_customer_created_idx ON orders (customer_id, created_at) INCLUDE (total_cents);

-- Biểu thức: câu truy vấn phải dùng đúng y biểu thức đó
CREATE INDEX orders_lower_email_idx ON orders (lower(email));

-- GIN: nhiều key cho mỗi dòng, dùng cho jsonb, mảng và tìm kiếm toàn văn
CREATE INDEX orders_attributes_idx ON orders USING gin (attributes jsonb_path_ops);
SELECT id FROM orders WHERE attributes @> '{"gift": true}';`,
    },
    {
      type: 'list',
      items: [
        '**Index một phần** (partial) chỉ được dùng khi planner chứng minh được điều kiện của câu truy vấn kéo theo điều kiện của index. `status = \'pending\'` viết thẳng giá trị thì được; `status = $1` trong một generic plan thì không.',
        '**Index bao phủ** (covering) cho phép *index-only scan*, tức là bỏ qua heap. Nó cần **visibility map** xác nhận một trang là thấy được với mọi người, và `VACUUM` là thứ duy trì bản đồ đó. Sau nhiều lượt update, bạn sẽ thấy `Heap Fetches` trong plan và lợi thế thu hẹp lại.',
        '**Index trên biểu thức** lưu kết quả tính toán, nên hàm phải là `IMMUTABLE`. Tạo xong hãy chạy `ANALYZE`: chỉ khi đó planner mới có thống kê về biểu thức.',
        '**GIN** lật ngược cấu trúc: với mỗi key, nó liệt kê các dòng chứa key đó. Nó trả lời câu hỏi "có chứa" rất nhanh và cập nhật rất tốn, vì một dòng mang theo nhiều key.',
      ],
    },
    { type: 'heading', text: 'Đọc một plan' },
    {
      type: 'code',
      title: 'Câu truy vấn hàng đợi trước và sau khi có index một phần (PostgreSQL 18)',
      code: `EXPLAIN (ANALYZE, BUFFERS)
SELECT id, customer_id, created_at FROM orders WHERE status = 'pending' ORDER BY created_at LIMIT 50;

 Limit  (actual time=904.780..904.800 rows=50.00 loops=1)
   ->  Sort  (actual time=904.780..904.800 rows=50.00 loops=1)
         Sort Key: created_at
         Sort Method: top-N heapsort
         ->  Seq Scan on orders  (cost=0.00..300000.00 rows=12000 width=16) (actual time=0.021..899.980 rows=12000.00 loops=1)
               Filter: (status = 'pending'::text)
               Rows Removed by Filter: 11988000
               Buffers: shared hit=150000

 Limit  (actual time=0.022..0.642 rows=50.00 loops=1)
   ->  Index Scan using orders_pending_idx on orders  (cost=0.56..212.72 rows=50 width=16) (actual time=0.021..0.642 rows=50.00 loops=1)
         Index Searches: 1
         Buffers: shared hit=53`,
    },
    {
      type: 'p',
      text: 'Phòng thí nghiệm Hiệu năng dạy kỹ về `loops`, ước lượng và buffer. Riêng với index, hãy hỏi bốn câu. Điều kiện nằm ở `Index Cond` (giới hạn thứ được đọc) hay ở `Filter` (vứt bỏ thứ đã đọc)? `Rows Removed by Filter` lớn cỡ nào? Có bước `Sort` nào mà index đáng lẽ đã làm cho thừa không? Và phải chạm bao nhiêu `Buffers` cho mỗi dòng trả về? Giữa index scan và quét tuần tự còn đường thứ ba là **bitmap scan**: nó gom mọi con trỏ dòng từ index trước, sắp theo trang, rồi ghé mỗi trang heap đúng một lần. PostgreSQL thích cách này khi có từ vài trăm tới hàng nghìn dòng nằm rải rác. Nó làm mất thứ tự của index, nên `ORDER BY` lại cần một bước sắp xếp.',
    },
    { type: 'heading', text: 'Vì sao planner bỏ qua index của bạn' },
    {
      type: 'p',
      text: 'Planner không chạy thử các plan. Nó ước lượng mỗi điều kiện giữ lại bao nhiêu dòng (**độ chọn lọc**, selectivity) từ thống kê mà `ANALYZE` thu thập trên một mẫu: các giá trị phổ biến nhất kèm tần suất, số giá trị khác nhau, và histogram cho phần còn lại. Bạn đọc được chúng trong `pg_stats`. Sau đó nó cộng chi phí, trong đó đọc một trang ngẫu nhiên tính là 4 (`random_page_cost`) còn đọc tuần tự tính là 1. Với `status = \'delivered\'`, chiếm 95 % bảng, đằng nào index cũng dẫn tới gần hết mọi trang. Quét tuần tự thắng, và thắng đúng.',
    },
    {
      type: 'table',
      head: ['Bạn thấy gì', 'Lý do', 'Nên làm gì'],
      rows: [
        ['Điều kiện giữ lại phần lớn bảng', 'Quét tuần tự thật sự rẻ hơn', 'Không làm gì, hoặc dùng index bao phủ'],
        ['Số dòng ước lượng khác xa thực tế', 'Thống kê cũ, hoặc quá thô với một cột phân bố lệch', '`ANALYZE`; tăng mức chi tiết bằng `ALTER TABLE … ALTER COLUMN … SET STATISTICS`'],
        ['Hai điều kiện phụ thuộc nhau, như thành phố và mã bưu chính', 'Planner nhân độ chọn lọc của chúng như thể chúng độc lập', '`CREATE STATISTICS … (dependencies)` trên cả hai cột, rồi `ANALYZE`'],
        ['Có hàm hoặc phép ép kiểu trên cột', 'Index chứa giá trị khác', 'Index trên biểu thức, hoặc viết lại điều kiện'],
        ['Index thậm chí không phải là ứng viên', 'Sai cột đầu, điều kiện của index một phần không được kéo theo, hoặc index bị đánh dấu `INVALID`', 'Xem `\\d table`'],
      ],
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Là phép thử, không phải thiết lập',
      text: '`SET enable_seqscan = off;` trong phiên của riêng bạn cho thấy planner sẽ làm gì nếu không có lựa chọn kia. Nếu index giờ xuất hiện, hãy so hai chi phí: planner đã cho rằng nó quá đắt. Nếu plan vẫn là quét tuần tự, kèm dòng `Disabled: true`, thì không index nào phục vụ được câu truy vấn này, và không thiết lập chi phí nào thay đổi được điều đó. Nếu một index khác xuất hiện, có thể index của bạn chỉ đắt hơn. Thử xong hãy đặt lại như cũ.',
    },
    { type: 'heading', text: 'Cái giá của một index' },
    {
      type: 'p',
      text: 'Mỗi `INSERT` ghi một mục vào mọi index. Mỗi `UPDATE` tạo một phiên bản dòng mới, như bạn đã thấy trong bài về MVCC, và thông thường điều đó cũng cần một mục mới trong **mọi** index, kể cả những index có cột không đổi. Có một lối thoát quan trọng. Nếu không cột nào được đánh index bị thay đổi, và trang còn chỗ cho phiên bản mới, PostgreSQL thực hiện update kiểu **HOT** (heap-only tuple) và không ghi mục index nào. (Index BRIN là ngoại lệ: chúng không ngăn HOT.) Chỉ cần một index trên một cột hay thay đổi, như `status` hay `updated_at`, là cả bảng mất đặc quyền này. Cột nằm trong `INCLUDE` và trong điều kiện của index một phần cũng bị tính. Mỗi mục còn đi vào WAL, tới các replica và qua `VACUUM`. Vì vậy hãy tìm những index không ai đọc (`idx_scan = 0` trong `pg_stat_user_indexes`, xem cả trên replica), và những index có các cột chỉ là phần đầu của một index dài hơn. Đừng đụng tới index unique: chúng bảo vệ một ràng buộc dù không câu truy vấn nào đọc.',
    },
    { type: 'heading', text: 'Tạo index khi mọi người vẫn đang làm việc' },
    {
      type: 'p',
      text: '`CREATE INDEX` thường giữ một lock cho phép đọc nhưng chặn mọi lượt ghi vào bảng cho tới khi xong. `CREATE INDEX CONCURRENTLY` để việc ghi tiếp tục. Đổi lại, nó quét bảng hai lượt, chờ các transaction cũ hơn ở giữa, và không chạy được bên trong một transaction block, nên hãy báo cho công cụ migration biết. Nếu thất bại (timeout, deadlock, trùng giá trị trong index unique), nó để lại một index bị đánh dấu `INVALID`: câu truy vấn bỏ qua nó, còn lượt ghi vẫn phải duy trì nó.',
    },
    {
      type: 'code',
      title: 'Tạo khi đang chạy, rồi kiểm tra kết quả',
      code: `SET statement_timeout = 0;          -- việc tạo có thể lâu hơn mọi câu truy vấn thường
SET lock_timeout = 0;               -- nó còn chờ các transaction cũ hơn; hết giờ ở đó sẽ để lại index INVALID
CREATE INDEX CONCURRENTLY orders_pending_idx ON orders (created_at) WHERE status = 'pending';

SELECT indexrelid::regclass FROM pg_index WHERE NOT indisvalid;   -- phải không trả về dòng nào

-- Nếu có: xoá đi làm lại, hoặc dựng lại tại chỗ
REINDEX INDEX CONCURRENTLY orders_pending_idx;`,
    },
    { type: 'heading', text: 'Replica: những bản sao chậm hơn một nhịp' },
    {
      type: 'p',
      text: 'Trong **streaming replication**, một standby nhận WAL của primary và phát lại, nên nó có đúng những bảng và index đó, giống tới từng byte. Nó trả lời được các câu truy vấn chỉ đọc. Mặc định việc này là **bất đồng bộ**: `COMMIT` không chờ standby. Nếu mất primary, những khoảnh khắc cuối có thể không có trên standby được đưa lên thay. Hệ quả thứ hai thì ngày nào cũng gặp. Người dùng lưu địa chỉ trên primary, trang kế tiếp đọc từ một replica chậm 300 ms, và địa chỉ cũ hiện trở lại. Hãy gửi các lượt đọc ngay sau khi ghi tới primary, hoặc chờ tới khi replica đã phát lại đến vị trí commit của bạn.',
    },
    {
      type: 'table',
      head: ['`synchronous_commit`, khi có standby đồng bộ', '`COMMIT` trả về khi', 'Được gì'],
      rows: [
        ['`local`', 'primary đã flush WAL của mình', 'Như bất đồng bộ: standby có thể thiếu các commit cuối'],
        ['`remote_write`', 'standby đã ghi, chưa flush', 'Chịu được việc PostgreSQL trên standby bị sập'],
        ['`on` (mặc định)', 'standby đã flush xuống đĩa', 'Không mất commit nào đã xác nhận chừng nào một trong hai máy còn sống'],
        ['`remote_apply`', 'standby đã phát lại xong', 'Thêm nữa, lượt đọc trên standby đó thấy được commit'],
      ],
    },
    {
      type: 'p',
      text: 'Nếu chỉ có một standby đồng bộ mà nó ngừng chạy, mọi commit đều đứng lại, nên hãy khai báo vài máy và chỉ yêu cầu một: `synchronous_standby_names = \'ANY 1 (s1, s2)\'`. Đo độ trễ (lag) trong `pg_stat_replication` trên primary: `replay_lag` tính theo thời gian, hoặc `pg_wal_lsn_diff(pg_current_wal_lsn(), replay_lsn)` tính theo byte. Có hai cái bẫy. **Replication slot** giữ WAL lại cho một standby đang vắng mặt, cho tới khi đầy đĩa, trừ khi `max_slot_wal_keep_size` đặt giới hạn. Và một câu truy vấn dài trên standby có thể bị dừng với lỗi `canceling statement due to conflict with recovery`, vì việc phát lại cần xoá những dòng mà nó còn đang đọc. Replica cũng không phải là bản backup: nó lặp lại một lệnh `DELETE` nhầm chỉ sau vài mili giây.',
    },
    { type: 'heading', text: 'PgBouncer: nhiều client, ít kết nối' },
    {
      type: 'p',
      text: 'Mỗi kết nối PostgreSQL là một tiến trình riêng. Phòng thí nghiệm Hiệu năng cho thấy vì sao ít kết nối bận rộn lại nhanh hơn nhiều kết nối. Khi năm mươi pod đều muốn có pool, hãy đặt **PgBouncer** ở giữa. Trong chế độ `transaction`, client chỉ được giao một kết nối tới server từ `BEGIN` tới `COMMIT`; hàng trăm client phần lớn ngồi chơi dùng chung hai mươi kết nối (`default_pool_size`). Cái giá: transaction kế tiếp của bạn có thể chạy trên một kết nối **khác**, nên mọi thứ thuộc về phiên đều không còn.',
    },
    {
      type: 'table',
      head: ['Trong chế độ transaction', 'Chạy được?', 'Thay bằng'],
      rows: [
        ['`SET statement_timeout = …`', 'Không, nó nằm lại trên kết nối mà người khác sẽ nhận', '`SET LOCAL` trong transaction, hoặc đặt trên role'],
        ['`LISTEN`', 'Không (`NOTIFY` thì được)', 'Một kết nối trực tiếp cho bên nghe'],
        ['`pg_advisory_lock()`', 'Không', '`pg_advisory_xact_lock()`'],
        ['Prepared statement của driver', 'Được, từ PgBouncer 1.21 khi `max_prepared_statements` lớn hơn 0 (mặc định 200 từ bản 1.24)', 'Với bản cũ hơn, hãy tắt trong driver'],
        ['Câu SQL `PREPARE`, bảng tạm dùng qua nhiều transaction', 'Không', '`ON COMMIT DROP`, hoặc chế độ session'],
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Toà nhà này giản lược chỗ nào',
      text: 'Mô hình phía sau phần mô phỏng, bài lab và thử thách dùng các hằng số chi phí mặc định của PostgreSQL, nhưng có thống kê hoàn hảo, trải đều các dòng của mỗi khách, không biết tới worker song song và coi mọi trang đều có sẵn trong bộ nhớ. Nó cũng giả định mỗi update không phải HOT thêm một mục vào mỗi index. Số trang và hình dạng của plan đúng với server thật; số mili giây thì không.',
    },
  ],
  check: [
    {
      question: 'Index nào phục vụ tốt nhất cho `WHERE tenant_id = $1 AND status = $2 AND created_at > $3`?',
      options: ['`(created_at, tenant_id, status)`', 'Ba index riêng, mỗi cột một cái', '`(tenant_id, created_at, status)`', '`(tenant_id, status, created_at)`'],
      answer: 3,
      explanation: 'Hai cột so sánh bằng đứng trước và khoảng đứng cuối, nên mọi mục khớp nằm trong một đoạn. Nếu khoảng đứng sớm hơn, lượt quét đi qua cả dòng của trạng thái khác, thậm chí của tenant khác. PostgreSQL ghép được nhiều index riêng bằng bitmap, nhưng phải đọc nhiều hơn hẳn.',
    },
    {
      question: '`EXPLAIN` cho thấy quét tuần tự với `WHERE status = \'delivered\'` dù có index trên `status`. 95 % số đơn đã giao. Bạn nên làm gì?',
      options: ['Đặt `enable_seqscan = off` trong `postgresql.conf`', 'Không cần làm gì với index: ở đây đọc cả bảng là plan rẻ hơn', 'Chạy `REINDEX`, vì index chắc đã hỏng', 'Hạ `random_page_cost` cho tới khi index được dùng'],
      answer: 1,
      explanation: 'Index chỉ có lợi khi nó dẫn tới một phần nhỏ của bảng. Ở đây đằng nào cũng phải ghé gần hết mọi trang, theo thứ tự bất lợi, lại cộng thêm chính index. Nếu câu truy vấn quan trọng, một index bao phủ hoặc một tổng tính sẵn có thể giúp.',
    },
    {
      question: 'Bạn thêm index trên `updated_at` cho một bảng có các dòng được update liên tục. Các lượt đọc không dùng nó vẫn như cũ, nhưng việc ghi đắt hơn hẳn. Lý do chính là gì?',
      options: ['Update làm thay đổi một cột có index, nên không còn là HOT, và mỗi lần đều ghi vào mọi index của bảng', 'Index mới giữ một lock trên bảng suốt thời gian nó tồn tại', 'Planner mất thêm thời gian vì có thêm một index phải xét', 'Timestamp nén kém trong B-tree'],
      answer: 0,
      explanation: 'Trước đó, một update không đụng tới cột có index thì không ghi mục index nào. Giờ lần update nào cũng đổi `updated_at`, và phiên bản dòng mới cần một mục trong tất cả các index, không chỉ trong index mới.',
    },
    {
      question: 'Đứng sau PgBouncer ở chế độ transaction, một service chạy `SET statement_timeout = \'2s\'` một lần sau khi kết nối. Chuyện gì xảy ra?',
      options: ['Nó áp dụng cho mọi transaction về sau của client này', 'PgBouncer từ chối câu lệnh', 'Nó nằm lại trên kết nối server đã chạy nó, nên tác động lên client khác và vắng mặt với client này', 'Nó áp dụng cho mọi client cho tới khi PgBouncer khởi động lại'],
      answer: 2,
      explanation: 'Ở chế độ transaction, client chỉ giữ kết nối tới server trong một transaction. Thiết lập cấp phiên nằm lại trên kết nối đó, và kết nối được giao cho người khác. Hãy dùng `SET LOCAL` trong transaction, hoặc đặt giá trị trên role.',
    },
  ],
};
