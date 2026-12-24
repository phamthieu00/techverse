import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Một kho dữ liệu không có server để chọn cỡ' },
    {
      type: 'p',
      text: 'BigQuery tách lưu trữ khỏi tính toán. Bảng nằm trong hệ thống lưu trữ phân tán của Google dưới dạng cột, mỗi cột được lưu riêng. Query chạy trên các **slot**, đơn vị tính toán mà BigQuery cấp cho query khi nó bắt đầu và thu lại khi nó kết thúc; không slot nào sở hữu dữ liệu. Vì vậy bạn không bao giờ phải chọn cỡ máy, một bảng không ai query thì chỉ tốn tiền lưu trữ, và một query viết dở không làm server quá tải. Nó chỉ đơn giản là đọc nhiều hơn, mà với cách tính giá mặc định thì đọc chính là thứ bạn trả tiền. Toà nhà này dạy cách biết trước một query sẽ đọc bao nhiêu.',
    },
    {
      type: 'table',
      head: ['', 'On-demand (mặc định)', 'Capacity (các edition)'],
      rows: [
        ['Bạn trả tiền cho', 'Số byte mỗi query xử lý', 'Số slot, trong suốt thời gian chúng được cấp'],
        ['Giá niêm yết tại Mỹ', '$6,25 mỗi TiB; 1 TiB đầu tiên mỗi tháng miễn phí', '$0,04, $0,06 hoặc $0,10 mỗi slot-giờ: Standard, Enterprise, Enterprise Plus'],
        ['Năng lực tính toán', 'Tối đa 2.000 slot đồng thời mỗi project, các query dùng chung', 'Mức baseline và mức tối đa bạn đặt cho reservation'],
        ['Một lần quét toàn bảng do bất cẩn', 'Tốn tiền', 'Tốn thời gian, và làm chậm mọi việc khác trong cùng reservation'],
        ['Rào chắn', '`maximum_bytes_billed`, quota tuỳ chỉnh theo ngày', 'Kích thước tối đa của reservation'],
      ],
    },
    { type: 'heading', text: 'Hoá đơn bằng số cột nhân số partition' },
    {
      type: 'p',
      text: 'Với on-demand, một query bị tính trọn kích thước của mọi cột nó nhắc tới, trong mọi partition mà nó không loại được. Kích thước ở đây là kích thước **logic**: nó phụ thuộc vào kiểu dữ liệu, không phụ thuộc dữ liệu nén tốt đến đâu. Một giá trị `INT64`, `DATE` hay `TIMESTAMP` là 8 byte, `NUMERIC` là 16, `STRING` là 2 byte cộng độ dài UTF-8, `ARRAY` hay `STRUCT` là tổng những gì nó chứa, còn `NULL` là 0. Nhờ vậy giá tiền đoán trước được, và điều này giải thích hai chuyện hay gây bất ngờ. `SELECT *` đắt vì nó đòi mọi cột, kể cả những cột rất nặng mà chẳng ai xem. Còn `LIMIT 10` không tiết kiệm được gì trên một bảng thông thường, vì nó được áp lên kết quả, sau khi các cột đã đọc xong. (Trên bảng được cluster, một `LIMIT` đứng một mình có thể khiến việc quét dừng sớm, nhưng đừng trông vào đó để kiểm soát chi phí.) Muốn xem vài dòng thì dùng `bq head` hoặc tab Preview, cả hai đều miễn phí.',
    },
    {
      type: 'code',
      title: 'Hỏi giá trước, rồi đặt giới hạn',
      code: `$ bq query --use_legacy_sql=false --dry_run \\
    'SELECT * FROM analytics.events LIMIT 10'
Query successfully validated. Assuming the tables are not modified, running this query will process 6688546825000 bytes of data.
# 6,08 TiB x $6,25 = khoảng $38, cho mười dòng

$ bq query --use_legacy_sql=false --maximum_bytes_billed=10737418240 \\
    'SELECT * FROM analytics.events LIMIT 10'
BigQuery error in query operation: Error processing job '...': Query exceeded limit for bytes billed: 10737418240. 6688547536896 or higher required.
# bị từ chối trước khi đọc bất cứ thứ gì: không mất tiền`,
    },
    {
      type: 'p',
      text: 'Trình kiểm tra query trong console hiển thị đúng con số ước tính đó ngay khi bạn gõ: “This query will process 6.08 TiB when run.” Số byte được làm tròn lên megabyte kế tiếp, tối thiểu 10 MB cho mỗi query và cho mỗi bảng được tham chiếu, nên hàng nghìn query tí hon cũng không hề miễn phí. Mặc định một project được xử lý 200 TiB mỗi ngày theo on-demand; hãy hạ quota `QueryUsagePerDay` đó xuống mức mà bạn chấp nhận mất trong một buổi chiều.',
    },
    { type: 'heading', text: 'Bảng partition: bỏ qua cả ngày trước khi đọc' },
    {
      type: 'p',
      text: 'Bảng partition được chia theo một cột: cột `DATE`, `TIMESTAMP` hay `DATETIME` theo giờ, ngày, tháng hoặc năm, theo thời điểm nạp, hoặc theo từng khoảng của một số nguyên. Khi điều kiện lọc trên cột đó suy ra được chỉ từ văn bản của query, BigQuery loại các partition còn lại trước khi query bắt đầu, và chúng không bị đọc cũng không bị tính tiền. Con số của dry run đã phản ánh việc này, nên đó cũng là cách để kiểm tra xem prune có hoạt động không. Một bảng có tối đa 10.000 partition và một job sửa được tối đa 4.000. Google khuyên mỗi partition nên từ 10 GB trở lên tính trung bình; partition theo giờ cho một bảng nhỏ chỉ làm phình metadata.',
    },
    {
      type: 'list',
      items: [
        '**Prune được**: `event_ts >= TIMESTAMP \'2026-03-09\'`, và `event_ts > CURRENT_TIMESTAMP() - INTERVAL 1 DAY`. Cột đứng một mình, còn vế kia là một biểu thức hằng.',
        '**Cũng prune được**: `DATE(event_ts) = \'2026-03-15\'`, `TIMESTAMP_TRUNC(event_ts, DAY)`, `EXTRACT(YEAR FROM event_ts)`, và `FORMAT_TIMESTAMP` với `%F`, `%Y-%m-%d` hoặc `%Y%m%d`. Chúng nằm trong một danh sách ngắn các hàm được hỗ trợ.',
        '**Quét tất cả**: mọi hàm khác, ví dụ `EXTRACT(HOUR FROM event_ts) = 20` hay `FORMAT_TIMESTAMP(\'%G-W%V\', event_ts)`, và phép tính trên cột, ví dụ `event_ts + INTERVAL 1 DAY > CURRENT_TIMESTAMP()`.',
        '**Quét tất cả**: một giá trị chỉ biết được lúc chạy, ví dụ `event_ts > (SELECT MAX(loaded_at) FROM etl.state)`, hoặc phép so sánh với một cột khác.',
        '**Quét tất cả**: `event_ts >= … OR user_id = 42`. Dòng ở bất kỳ partition nào cũng có thể thoả vế thứ hai.',
      ],
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Bắt buộc phải có điều kiện lọc',
      text: 'Với `ALTER TABLE analytics.events SET OPTIONS (require_partition_filter = TRUE)`, một query thiếu điều kiện lọc dùng được sẽ lỗi ngay lập tức: `Cannot query over table \'shop-prod.analytics.events\' without a filter that can be used for partition elimination`. Một lỗi ngay ngày đầu rẻ hơn nhiều so với một lần quét toàn bảng mỗi giờ.',
    },
    { type: 'heading', text: 'Bảng cluster: bỏ qua block trong lúc đọc' },
    {
      type: 'p',
      text: 'Clustering sắp xếp các dòng, bên trong từng partition nếu bảng có partition, theo tối đa bốn cột, rồi lưu chúng thành các block. BigQuery giữ giá trị nhỏ nhất và lớn nhất của các cột clustering cho từng block, và điều kiện lọc sẽ bỏ qua những block không thể khớp. Thứ tự quan trọng y như trong danh bạ điện thoại: với `CLUSTER BY event_name, country`, lọc theo `event_name`, hoặc theo cả hai, thì nhanh; chỉ lọc theo `country` thì không được tối ưu. Cũng như với partition, bọc cột trong một hàm là mất tác dụng. Clustering hợp với những cột có nhiều giá trị, như `user_id`, mà nếu partition thì sẽ sinh ra quá nhiều partition, và việc duy trì nó không tốn tiền: BigQuery tự sắp xếp lại dữ liệu mới ở chế độ nền. Đổi clustering của một bảng đang có chỉ ảnh hưởng tới dữ liệu ghi sau đó.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Có clustering thì con số ước tính là chặn trên',
      text: 'Block nào bỏ qua được thì đến lúc query chạy mới biết, nên dry run tính mọi block trong các partition còn lại và nói rõ điều đó: `running this query will process upper bound of 5607630000 bytes of data`. Hoá đơn có thể thấp hơn nhiều. Tuy vậy `maximum_bytes_billed` lại được so với chính chặn trên đó, nên một query trên bảng cluster có thể bị từ chối dù chi phí thật thấp hơn giới hạn. Nếu bạn cần một con số ước tính đáng tin, hãy partition bảng nữa.',
    },
    { type: 'heading', text: 'Trường lồng nhau: phép join bạn không cần' },
    {
      type: 'code',
      title: 'Một đơn hàng cùng các dòng hàng của nó trong một dòng',
      code: `CREATE TABLE shop.orders (
  order_id     INT64,
  customer_id  INT64,
  ordered_at   TIMESTAMP,
  shipping_fee NUMERIC,
  items ARRAY<STRUCT<sku STRING, quantity INT64, price NUMERIC>>
)
PARTITION BY DATE(ordered_at);

-- Số lượng theo sản phẩm. UNNEST biến mỗi phần tử mảng thành một dòng.
SELECT i.sku, SUM(i.quantity) AS units
FROM shop.orders AS o, UNNEST(o.items) AS i
WHERE DATE(o.ordered_at) = '2026-03-15'
GROUP BY i.sku;

-- Mỗi đơn một dòng: tổng hợp mảng ngay tại chỗ, nên phí ship chỉ được tính một lần.
SELECT o.order_id,
       o.shipping_fee,
       (SELECT SUM(i.quantity * i.price) FROM UNNEST(o.items) AS i) AS goods
FROM shop.orders AS o
WHERE DATE(o.ordered_at) = '2026-03-15';`,
    },
    {
      type: 'p',
      text: 'Nếu `orders` và `order_items` là hai bảng riêng, query phải đọc `order_id` ở cả hai và phải **shuffle** các dòng giữa những slot để các khoá khớp nhau gặp được nhau. Khi lưu dưới dạng `ARRAY<STRUCT>`, các dòng hàng đã nằm sẵn cạnh đơn của chúng: không join, không shuffle, và chỉ những trường con bạn gọi tên mới bị đọc (`items.sku` và `items.quantity` trong query đầu, không có `items.price`). `UNNEST` vẫn nhân số dòng lên, nên `SUM(o.shipping_fee)` trong query đầu sẽ tính phí ship một lần cho mỗi dòng hàng, y như một phép join; query thứ hai tránh được điều đó. Phép join bằng dấu phẩy còn làm mất những đơn có mảng rỗng. Hãy dùng `LEFT JOIN UNNEST(o.items) AS i` để giữ chúng lại.',
    },
    { type: 'heading', text: 'Đừng tính hai lần' },
    {
      type: 'table',
      head: ['', 'Cache kết quả', 'Materialized view', 'Scheduled query ghi ra bảng'],
      rows: [
        ['Thiết lập', 'Không cần, bật mặc định', '`CREATE MATERIALIZED VIEW`', 'Một query và một lịch chạy'],
        ['Được dùng khi', 'Văn bản giống hệt và không bảng nào được tham chiếu thay đổi', 'Nó chứa đủ dòng và cột mà query cần, kể cả khi query chỉ gọi tên bảng gốc', 'Bạn tự query bảng kết quả'],
        ['Có mới không?', 'Có; bảng thay đổi là kết quả bị bỏ', 'Có; dòng mới được đọc từ bảng gốc rồi gộp vào', 'Tính đến lần chạy gần nhất'],
        ['Bạn trả tiền cho', 'Không gì cả', 'Lưu trữ, các lần làm mới, và một lượt quét nhỏ mỗi query', 'Trọn query ở mỗi lần chạy'],
        ['Không dùng được với', '`CURRENT_DATE()` và tương tự, streaming insert, một chú thích bị sửa', 'Window function, phần lớn outer join, `CURRENT_DATE()`', 'Bất cứ thứ gì cần cập nhật tức thời'],
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Kết quả xấp xỉ tiết kiệm thời gian, không tiết kiệm byte',
      text: '`COUNT(DISTINCT user_id)` phải nhớ mọi người dùng nó đã gặp. `APPROX_COUNT_DISTINCT(user_id)` chỉ giữ một sketch nhỏ có kích thước cố định (HyperLogLog++) và thường lệch chỉ khoảng 1% so với con số chính xác. Cả hai đọc cùng một cột, nên với on-demand chúng tốn **như nhau**; thứ bạn tiết kiệm được là thời gian slot và bộ nhớ, điều có ý nghĩa khi trả tiền theo capacity và với những query hỏng vì `Resources exceeded during query execution`. Muốn tiết kiệm cả byte, hãy lưu mỗi ngày một sketch bằng `HLL_COUNT.INIT` rồi gộp chúng bằng `HLL_COUNT.MERGE`. Con số chính xác theo từng ngày thì không cộng lại như thế được: một người dùng quay lại sẽ bị đếm hai lần.',
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Các mô phỏng đã đơn giản hoá những gì',
      text: 'Bảng trong toà nhà này là một mô hình: 540 ngày, khoảng 25 triệu sự kiện mỗi ngày, độ dài chuỗi trung bình cố định, và mỗi block đúng 500.000 dòng, trong khi BigQuery thật tự điều chỉnh kích thước block. Điều kiện lọc bỏ qua cột clustering đầu tiên được coi là không prune được gì; đó là điều tài liệu cam kết, còn thực tế đôi khi có thể khá hơn. Giá là giá niêm yết tại Mỹ vào tháng 12/2026, chưa trừ phần miễn phí; các region khác có giá khác, nên hãy xem trang bảng giá.',
    },
  ],
  check: [
    {
      question: '`SELECT * FROM analytics.events LIMIT 10` chạy on-demand trên một bảng 6 TiB có partition nhưng không cluster. Bạn bị tính tiền cho bao nhiêu?',
      options: ['Mười dòng, làm tròn lên mức tối thiểu 10 MB', 'Một partition, vì mười dòng nằm gọn trong đó', 'Khoảng 6 TiB', 'Không gì cả, vì query có LIMIT được coi là xem trước'],
      answer: 2,
      explanation: 'Bạn trả tiền cho mọi cột được chọn trong mọi partition không bị prune. Query không lọc theo cột partition và `*` chọn mọi cột, nên đó là cả bảng. `LIMIT` chỉ cắt bớt kết quả. Nếu dùng `bq head` hoặc tab Preview thì đã miễn phí.',
    },
    {
      question: 'Bảng được partition theo `DATE(event_ts)`. Điều kiện lọc nào vẫn quét mọi partition?',
      options: [
        '`event_ts > (SELECT MAX(loaded_at) FROM etl.state)`',
        '`event_ts >= TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL 7 DAY)`',
        '`DATE(event_ts) = \'2026-03-15\'`',
        '`event_ts >= TIMESTAMP \'2026-03-09\' AND user_id = 42`',
      ],
      answer: 0,
      explanation: 'Partition được chọn trước khi query chạy, nên chặn dưới phải là một biểu thức hằng. Lúc đó chưa biết kết quả của subquery. `CURRENT_TIMESTAMP()` là hằng số trong phạm vi một query, `DATE()` là hàm được hỗ trợ, và thêm một điều kiện nối bằng `AND` thì không hại gì.',
    },
    {
      question: 'Dry run trên một bảng vừa partition vừa cluster báo chặn trên là 40 GiB. Khi đặt `--maximum_bytes_billed` là 10 GiB thì query bị từ chối, nhưng bỏ giới hạn đi thì chỉ bị tính 1 GiB. Vì sao?',
      options: [
        'Dry run đã bỏ qua điều kiện lọc partition',
        'Giới hạn được so với con số ước tính, còn block pruning chỉ diễn ra trong lúc query chạy',
        'Lần chạy thứ hai được trả lời từ cache kết quả',
        'Bảng cluster được tính theo giá thấp hơn',
      ],
      answer: 1,
      explanation: 'Partition pruning biết được ngay khi lập kế hoạch, block pruning thì không. Giới hạn được so với chặn trên của kế hoạch. Kết quả lấy từ cache thì đã bị tính 0 byte, và không có giá riêng nào cho bảng cluster.',
    },
    {
      question: 'Một bảng có `CLUSTER BY country, event_name`. Gần như mọi query chỉ lọc theo `event_name`. Nên thay đổi điều gì?',
      options: [
        'Không gì cả; thứ tự các cột clustering không quan trọng',
        'Chuyển sang partition theo `event_name`',
        'Thêm `LIMIT` vào các query',
        'Đưa `event_name` lên đầu các cột clustering, và ghi lại dữ liệu đang có',
      ],
      answer: 3,
      explanation: 'Các block được sắp theo cột clustering đầu tiên, nên điều kiện lọc phải bắt đầu từ cột đó. Đổi khai báo chỉ ảnh hưởng tới dữ liệu mới; các dòng đang có phải được ghi lại mới sắp theo cách mới. Không thể partition bảng theo một cột `STRING`.',
    },
    {
      question: 'Với on-demand, một query dùng `COUNT(DISTINCT user_id)` được thay bằng query dùng `APPROX_COUNT_DISTINCT(user_id)`. Giá tiền thay đổi thế nào?',
      options: ['Giữ nguyên: cả hai đều đọc trọn cột `user_id`', 'Giảm, vì chỉ đọc một mẫu các dòng', 'Giảm khoảng 1%', 'Tăng, vì phải lưu sketch'],
      answer: 0,
      explanation: 'Xấp xỉ nằm ở bước tổng hợp, không nằm ở bước quét. Nó cần ít bộ nhớ và ít slot-giây hơn, nên có thể tiết kiệm tiền khi trả theo capacity, nhưng số byte xử lý thì y hệt.',
    },
  ],
};
