import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Window function giữ nguyên các dòng' },
    {
      type: 'p',
      text: 'GROUP BY trả lời "mỗi khách hàng bao nhiêu?" và đổi lại là gộp mất các dòng. Nhiều câu hỏi cần cả dòng lẫn những dòng xung quanh nó: mỗi đơn hàng đặt cạnh tổng của khách, mỗi ngày đặt cạnh ngày trước đó, số dư sau từng bút toán. Một **window function** (hàm cửa sổ) tính một giá trị từ các dòng khác mà vẫn để mọi dòng ở nguyên chỗ. Mệnh đề `OVER` cho biết nó được nhìn những dòng nào: `PARTITION BY` chia các dòng thành những nhóm độc lập, `ORDER BY` sắp thứ tự trong từng nhóm.',
    },
    {
      type: 'code',
      title: 'Vào sáu dòng, ra sáu dòng',
      code: `SELECT order_id, customer_id, ordered_on, amount,
       SUM(amount)     OVER (PARTITION BY customer_id) AS customer_total,
       LAG(ordered_on) OVER (PARTITION BY customer_id ORDER BY ordered_on) AS previous
FROM   orders
WHERE  customer_id IN (1, 2);

 order_id | customer_id | ordered_on | amount | customer_total |  previous
----------+-------------+------------+--------+----------------+------------
      101 |           1 | 2026-02-27 | 250000 |         770000 |
      102 |           1 | 2026-03-03 | 180000 |         770000 | 2026-02-27
      103 |           1 | 2026-03-08 |  90000 |         770000 | 2026-03-03
      108 |           1 | 2026-03-21 | 250000 |         770000 | 2026-03-08
      104 |           2 | 2026-03-05 | 420000 |         840000 |
      105 |           2 | 2026-03-19 | 420000 |         840000 | 2026-03-05
(6 rows)`,
    },
    {
      type: 'p',
      text: 'Theo thứ tự logic của query, window function chạy sau WHERE, GROUP BY và HAVING, trước DISTINCT, ORDER BY cuối cùng và LIMIT. Từ đó có hai hệ quả. Chúng chỉ thấy những dòng đã qua WHERE, nên lọc lấy tháng 3 cũng giấu luôn tháng 2 khỏi `LAG`. Và WHERE không dùng được kết quả của chúng vì lúc đó kết quả chưa tồn tại: hãy tính trong một subquery hoặc CTE rồi lọc ở bên ngoài. (BigQuery, Snowflake và DuckDB có cách viết tắt `QUALIFY`; PostgreSQL thì không.)',
    },
    { type: 'heading', text: 'Frame, và giá trị mặc định không ai viết ra' },
    {
      type: 'p',
      text: 'Các hàm tổng hợp dùng làm window function, cùng `FIRST_VALUE`, `LAST_VALUE` và `NTH_VALUE`, không nhìn cả partition. Chúng nhìn một **frame** (khung), tức một dải dòng quanh dòng hiện tại. Nếu bạn viết ORDER BY mà không viết frame, chuẩn SQL tự điền `RANGE BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW`. Ở chế độ RANGE, "dòng hiện tại" nghĩa là dòng đó cùng mọi **peer** của nó, tức những dòng bằng nhau theo ORDER BY của window. Khi không có ORDER BY, mọi dòng đều là peer nên frame là cả partition; vì vậy `customer_total` ở trên mới là tổng đầy đủ.',
    },
    {
      type: 'table',
      head: ['Chế độ frame', 'Nó đếm cái gì', '2 PRECEDING nghĩa là', 'Dùng cho'],
      rows: [
        ['ROWS', 'Từng dòng vật lý', 'Hai dòng ngay trước dòng này, dù cách xa bao lâu về thời gian', 'Tổng luỹ kế trên một thứ tự duy nhất; "N sự kiện gần nhất"'],
        ['RANGE', 'Giá trị của cột ORDER BY', 'Những dòng có giá trị nhỏ hơn tối đa 2; với ngày thì là một interval như INTERVAL \'2 days\'', '"N ngày gần nhất" khi có ngày không có dòng nào'],
        ['GROUPS', 'Các nhóm peer', 'Hai giá trị khác nhau liền trước, cùng mọi dòng của chúng', 'Hiếm: "N ngày gần nhất có dữ liệu"'],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Hai kết quả của frame mặc định mà ai cũng ngạc nhiên một lần',
      text: '**Tổng luỹ kế nhảy cóc.** Nếu hai bút toán cùng ngày, cả hai đều nhận tổng ở cuối ngày đó, và lỗi chỉ lộ ra vào ngày đầu tiên có hai bút toán. **`LAST_VALUE` trả về chính dòng hiện tại**, hoặc peer cuối cùng của nó, vì frame kết thúc ở đó. Cả hai đều không báo lỗi. Hãy kết thúc ORDER BY của window bằng một khoá duy nhất, và viết rõ frame mỗi khi hàm có dùng tới nó.',
    },
    {
      type: 'code',
      title: 'Viết đúng điều mình muốn',
      code: `-- Số dư luỹ kế: thứ tự duy nhất, mỗi lần một dòng.
SUM(amount) OVER (PARTITION BY account ORDER BY booked_on, entry_id
                  ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW)

-- Giá trị cuối của partition: cho frame kéo tới cuối...
LAST_VALUE(status) OVER (PARTITION BY order_id ORDER BY changed_at, change_id
                         ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING)
-- ...hoặc đảo thứ tự rồi lấy giá trị đầu.
FIRST_VALUE(status) OVER (PARTITION BY order_id ORDER BY changed_at DESC, change_id DESC)

-- Bảy ngày dương lịch, kể cả khi có ngày không có dòng nào.
SUM(revenue) OVER (PARTITION BY branch ORDER BY day
                   RANGE BETWEEN INTERVAL '6 days' PRECEDING AND CURRENT ROW)`,
    },
    { type: 'heading', text: 'Xếp hạng, dòng lân cận và những mẫu dựng từ chúng' },
    {
      type: 'table',
      head: ['Hàm', 'Với các giá trị 900, 900, 700', 'Có dùng frame?', 'Cách dùng điển hình'],
      rows: [
        ['ROW_NUMBER()', '1, 2, 3 (giá trị bằng nhau theo thứ tự bất kỳ)', 'Không', 'Đúng một hoặc N dòng mỗi nhóm, khử trùng'],
        ['RANK()', '1, 1, 3', 'Không', 'Xếp hạng thi đấu: đồng hạng rồi bỏ cách'],
        ['DENSE_RANK()', '1, 1, 2', 'Không', 'N giá trị khác nhau cao nhất, cùng mọi dòng của chúng'],
        ['LAG(x), LEAD(x)', 'Giá trị của dòng trước hoặc dòng sau', 'Không', 'Thay đổi so với lần trước, khoảng cách giữa các sự kiện'],
        ['SUM, AVG, COUNT, MIN, MAX', 'Tuỳ frame', 'Có', 'Tổng luỹ kế và tổng trượt'],
        ['FIRST_VALUE, LAST_VALUE, NTH_VALUE', 'Tuỳ frame', 'Có', 'Giá trị mở đầu và giá trị chốt'],
      ],
    },
    {
      type: 'code',
      title: 'Top N mỗi nhóm, và giữ phiên bản mới nhất của một dòng',
      code: `-- Hai đơn lớn nhất của mỗi khách hàng.
SELECT customer_id, order_id, amount
FROM (
  SELECT o.*, ROW_NUMBER() OVER (PARTITION BY customer_id
                                 ORDER BY amount DESC, order_id) AS rn
  FROM orders o
) ranked
WHERE rn <= 2;

-- Mỗi khoản thanh toán một dòng: sự kiện mới nhất thắng, event_id phân định khi bằng nhau.
SELECT *
FROM (
  SELECT e.*, ROW_NUMBER() OVER (PARTITION BY payment_id
                                 ORDER BY received_at DESC, event_id DESC) AS rn
  FROM payment_events e
) latest
WHERE rn = 1;`,
    },
    {
      type: 'p',
      text: '`SELECT DISTINCT` không thay được query thứ hai: nó chỉ loại những dòng bằng nhau ở mọi cột được chọn, mà một số tiền đã sửa lại khiến các dòng khác nhau. Nếu thiếu khoá phân định, `ROW_NUMBER` vẫn trả về mỗi khoản một dòng, nhưng là dòng nào thì có thể đổi giữa hai lần chạy cùng một query. Đó là cách một pipeline không còn chạy lại được cho cùng kết quả dù chẳng ai sửa gì.',
    },
    {
      type: 'p',
      text: '**Gaps and islands** (khoảng trống và hòn đảo) là mẫu kinh điển thứ ba: tìm những đoạn liền mạch trong một chuỗi. Đánh số các dòng theo ngày rồi lấy ngày trừ đi số đó. Trong một đoạn liền mạch, cả hai cùng tăng một sau mỗi dòng nên hiệu giữ nguyên; một khoảng trống làm hiệu thay đổi. Gom nhóm theo hiệu rồi lấy MIN, MAX và COUNT. Dạng còn lại của mẫu này đánh dấu một hòn đảo mới tại nơi `LAG` cho thấy bước nhảy, `CASE WHEN ts - LAG(ts) OVER (ORDER BY ts) > INTERVAL \'30 minutes\' THEN 1 ELSE 0 END`, rồi biến các dấu đó thành số nhóm bằng một SUM luỹ kế. Đó là cách các sự kiện trở thành phiên truy cập.',
    },
    { type: 'heading', text: 'CTE: đặt tên, bản sao và đệ quy' },
    {
      type: 'p',
      text: 'Một **common table expression** (`WITH daily AS (…)`) đặt tên cho một subquery, để một query dài đọc được từ trên xuống dưới. Nó có được tính riêng không? Trong PostgreSQL 12 trở lên, một CTE là SELECT thuần, không đệ quy, không có hàm volatile và chỉ được tham chiếu **một lần** sẽ được gộp vào query ngoài, y như một subquery trong FROM. Nếu được tham chiếu từ hai lần, nó được **materialize**: tính một lần rồi lưu lại, và điều kiện lọc của query ngoài không được đẩy vào trong. `AS MATERIALIZED` và `AS NOT MATERIALIZED` cho phép bạn tự quyết. Trước phiên bản 12 mọi CTE đều bị materialize, và nhiều mẹo cùng lời cảnh báo cũ bắt nguồn từ thời đó.',
    },
    {
      type: 'code',
      title: 'Một CTE đệ quy đi dọc cây danh mục',
      code: `WITH RECURSIVE tree AS (
    SELECT id, name, 1 AS depth
    FROM   categories
    WHERE  id = 10                          -- điểm bắt đầu
  UNION ALL
    SELECT c.id, c.name, t.depth + 1
    FROM   categories c
    JOIN   tree t ON c.parent_id = t.id     -- con của vòng trước
) CYCLE id SET is_cycle USING path          -- PostgreSQL 14 trở lên
SELECT id, name, depth FROM tree WHERE NOT is_cycle ORDER BY path;`,
    },
    {
      type: 'list',
      ordered: true,
      items: [
        'SELECT thứ nhất chạy một lần. Các dòng của nó đi vào kết quả và vào một **bảng làm việc** (working table).',
        'SELECT thứ hai chạy với `tree` chỉ có nghĩa là bảng làm việc, tức những dòng tìm được ở vòng trước. Các dòng của nó đi vào kết quả và trở thành bảng làm việc kế tiếp.',
        'Query kết thúc khi một vòng không tìm thấy gì. Một danh mục là tổ tiên của chính nó sẽ khiến query chạy mãi; mệnh đề `CYCLE`, hoặc `UNION` thay cho `UNION ALL` khi các dòng không mang độ sâu, sẽ chặn việc đó.',
      ],
    },
    { type: 'heading', text: 'Đọc plan' },
    {
      type: 'code',
      title: 'EXPLAIN (COSTS OFF) của query top 2, PostgreSQL 18',
      code: ` Subquery Scan on ranked
   ->  WindowAgg
         Window: w1 AS (PARTITION BY o.customer_id ORDER BY o.amount, o.order_id ROWS UNBOUNDED PRECEDING)
         Run Condition: (row_number() OVER w1 <= 2)
         ->  Sort
               Sort Key: o.customer_id, o.amount DESC, o.order_id
               ->  Seq Scan on orders o`,
    },
    {
      type: 'list',
      items: [
        '**Đọc từ trong ra ngoài.** Phép quét đọc bảng, Sort đưa các partition về cạnh nhau theo thứ tự của window, WindowAgg đi qua các dòng đã sắp xếp một lượt. Phần tốn kém thường là sort: nếu không vừa `work_mem` (mặc định 4 MB) nó phải ghi ra đĩa, và `EXPLAIN (ANALYZE)` ghi `Sort Method: external merge  Disk: …`.',
        '**Index có thể thay cho sort.** Với một index trên `(customer_id, amount DESC, order_id)`, các dòng có thể tới sẵn theo thứ tự. Planner có dùng nó hay không còn tuỳ số dòng phải lấy từ bảng.',
        '**Mỗi thứ tự window khác nhau có thể cần một Sort riêng.** Những window giống nhau ở PARTITION BY và ORDER BY dùng chung một lần sort. Hãy định nghĩa một lần bằng `WINDOW w AS (…)` rồi dùng `OVER w`.',
        '**Run Condition** (PostgreSQL 15 trở lên) nghĩa là điều kiện lọc trên số thứ tự đã được đẩy vào WindowAgg, nên nó ngừng đếm một partition khi điều kiện không thể còn đúng.',
        '**Một node `CTE Scan`** nghĩa là CTE đã bị materialize. Nếu bên trên nó có một điều kiện lọc mạnh, hãy thử `NOT MATERIALIZED`.',
      ],
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Hãy thử query window với các giá trị bằng nhau',
      text: 'Phần lớn lỗi trong bài này vô hình trên dữ liệu gọn gàng. Trước khi tin một query window, hãy chạy nó trên hai dòng cùng ngày, một ngày không có dòng nào, một partition chỉ có một dòng và một giá trị NULL ở cột sắp thứ tự (PostgreSQL xếp NULL cuối cùng khi tăng dần và đầu tiên khi giảm dần).',
    },
  ],
  check: [
    {
      question: '`SUM(amount) OVER (PARTITION BY account ORDER BY booked_on)` cho hai bút toán cùng ngày cùng một số dư. Vì sao?',
      options: [
        'SUM bỏ qua những dòng có số tiền bằng nhau',
        'PARTITION BY gộp những dòng có cùng ngày',
        'Frame mặc định là RANGE tới dòng hiện tại, và ở chế độ RANGE nó gồm mọi dòng có cùng booked_on',
        'Query cần một ORDER BY ở cuối để cộng các dòng theo thứ tự',
      ],
      answer: 2,
      explanation: 'Những dòng bằng nhau theo thứ tự của window là peer, và một frame RANGE kết thúc ở CURRENT ROW sẽ kết thúc ở peer cuối cùng. Một khoá duy nhất ở cuối thứ tự của window xoá bỏ peer và cũng xác định bút toán nào đến trước.',
    },
    {
      question: 'Bảng doanh số theo ngày không có dòng cho những ngày không bán được gì. Frame nào cho tổng bảy ngày dương lịch gần nhất?',
      options: [
        "RANGE BETWEEN INTERVAL '6 days' PRECEDING AND CURRENT ROW",
        'ROWS BETWEEN 6 PRECEDING AND CURRENT ROW',
        'GROUPS BETWEEN 6 PRECEDING AND CURRENT ROW',
        'Không có mệnh đề frame, với PARTITION BY day',
      ],
      answer: 0,
      explanation: 'RANGE với một interval so sánh ngày. ROWS và GROUPS đếm các dòng và các ngày khác nhau có tồn tại, nên chúng với ngược xa hơn mỗi khi thiếu một ngày.',
    },
    {
      question: 'Bạn cần sự kiện mới nhất của mỗi khoản thanh toán, và vài sự kiện có cùng received_at. Điều gì khiến kết quả giống nhau ở mọi lần chạy?',
      options: [
        'SELECT DISTINCT ON theo số tiền',
        'RANK() thay cho ROW_NUMBER()',
        'Một LIMIT trong subquery',
        'Một cột duy nhất như event_id ở cuối ORDER BY bên trong OVER',
      ],
      answer: 3,
      explanation: 'Khi có giá trị bằng nhau, ROW_NUMBER chọn một trong số đó và không gì nói trước là dòng nào. RANK sẽ trả về cả hai. Một khoá duy nhất ở cuối thì không còn gì ngang nhau để phải phân định.',
    },
    {
      question: 'Trong PostgreSQL 16, một CTE không có hàm volatile được dùng hai lần ở query ngoài, mỗi lần kèm một điều kiện lọc mạnh. Mặc định điều gì xảy ra?',
      options: [
        'Nó được gộp vào query ngoài và cả hai điều kiện lọc dùng được index của bảng',
        'Nó được tính trọn vẹn một lần rồi lưu lại; các điều kiện lọc áp dụng lên những dòng đã lưu',
        'PostgreSQL từ chối query vì một CTE chỉ được dùng một lần',
        'Nó được tính hai lần, mỗi tham chiếu một lần',
      ],
      answer: 1,
      explanation: 'Một CTE được tham chiếu nhiều hơn một lần sẽ bị materialize, trừ khi bạn viết NOT MATERIALIZED. Nếu chỉ tham chiếu một lần, nó sẽ được gộp và điều kiện lọc có thể chạm tới bảng.',
    },
  ],
};
