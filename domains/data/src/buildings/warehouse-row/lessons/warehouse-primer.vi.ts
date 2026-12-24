import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Hai hình dạng cho cùng một dữ liệu' },
    {
      type: 'p',
      text: 'Cơ sở dữ liệu của ứng dụng bán hàng là một hệ **OLTP**: nó xử lý hàng nghìn giao dịch nhỏ mỗi phút, mỗi giao dịch đọc hoặc sửa vài dòng, và nó chỉ giữ trạng thái hiện tại. Khi khách hàng đổi địa chỉ, địa chỉ cũ bị ghi đè. Data warehouse là một hệ **OLAP**: nó trả lời một số ít câu hỏi lớn, mỗi câu quét hàng triệu dòng, và nó phải nhớ được điều gì đúng vào năm ngoái. Hai kiểu tải này đòi hỏi những thiết kế bảng khác nhau. Các engine warehouse như BigQuery, Snowflake, Redshift và ClickHouse còn lưu dữ liệu **theo cột**, nên một câu query chỉ đọc những cột nó nhắc tới; chuyện đó ảnh hưởng tới chi phí ra sao là chủ đề của Đài quan sát BigQuery. Toà nhà này nói về chính các bảng.',
    },
    {
      type: 'table',
      head: ['', 'OLTP (ứng dụng)', 'OLAP (warehouse)'],
      rows: [
        ['Query điển hình', 'Lấy hoặc cập nhật đơn 108', 'Doanh thu theo thành phố và tháng trong hai năm'],
        ['Số dòng chạm tới', 'Vài dòng, qua index', 'Hàng triệu dòng, bằng cách quét'],
        ['Schema', 'Chuẩn hoá (3NF), để tránh bất thường khi cập nhật', 'Mô hình chiều: fact và dimension, cố ý phi chuẩn hoá'],
        ['Lịch sử', 'Trạng thái hiện tại; giá trị cũ bị ghi đè', 'Được giữ lại, để tái hiện được báo cáo năm ngoái'],
        ['Cách lưu trữ', 'Theo từng dòng', 'Thường theo từng cột'],
      ],
    },
    { type: 'heading', text: 'Khai báo grain trước tiên' },
    {
      type: 'p',
      text: 'Quy trình thiết kế của Ralph Kimball có bốn bước, theo đúng thứ tự: chọn **quy trình nghiệp vụ** (nhận đơn hàng), khai báo **grain** (mỗi đơn đã thanh toán một dòng), xác định các **dimension** (ai, cái gì, khi nào, ở đâu), và chỉ sau đó mới xác định các **fact**, những con số đo ở đúng grain đó. Grain là một câu bạn có thể ghi vào phần mô tả của bảng, và mọi dòng đều phải tuân theo nó. Trộn lẫn grain là lỗi mô hình hoá phổ biến nhất: đặt tổng tiền đơn hàng và tiền từng dòng hàng vào cùng một bảng, và bất cứ phép SUM nào cũng sẽ đếm một phần tiền hai lần.',
    },
    {
      type: 'code',
      title: 'Một bảng fact và một dimension của nó (PostgreSQL)',
      code: `-- Grain: mỗi đơn đã thanh toán một dòng.
CREATE TABLE fact_orders (
  order_id     bigint  PRIMARY KEY,                 -- degenerate dimension
  customer_sk  integer NOT NULL REFERENCES dim_customer (customer_sk),
  date_sk      integer NOT NULL REFERENCES dim_date (date_sk),
  amount       numeric(12, 0) NOT NULL              -- measure additive, VND
);

-- Mỗi phiên bản của một khách hàng một dòng.
CREATE TABLE dim_customer (
  customer_sk  integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,  -- surrogate key
  customer_id  bigint,                               -- natural key từ CRM
  name         text NOT NULL,
  city         text NOT NULL,
  valid_from   date NOT NULL,
  valid_to     date NOT NULL DEFAULT '9999-12-31',
  is_current   boolean NOT NULL DEFAULT true
);`,
    },
    {
      type: 'terms',
      items: [
        { term: 'Bảng fact', definition: 'Mỗi sự kiện hay phép đo ở grain đã khai báo một dòng: các measure dạng số cùng khoá ngoại tới các dimension. Dài và hẹp.' },
        { term: 'Bảng dimension', definition: 'Ngữ cảnh cho fact: ai, cái gì, ở đâu và khi nào, dưới dạng các cột văn bản mô tả để lọc và gom nhóm. Ngắn và rộng.' },
        { term: 'Grain', definition: 'Chính xác một dòng của bảng fact đại diện cho điều gì. Được khai báo trước mọi thứ khác, và không bao giờ trộn lẫn.' },
        { term: 'Natural key', definition: 'Định danh mà hệ thống nguồn dùng, như customer_id của CRM. Nó định danh khách hàng, chứ không định danh một phiên bản của khách hàng.' },
        { term: 'Surrogate key', definition: 'Một số nguyên vô nghĩa mà warehouse gán cho từng dòng dimension. Fact trỏ vào nó, nên mỗi fact trỏ tới đúng một phiên bản.' },
        { term: 'Conformed dimension', definition: 'Một dimension duy nhất, cùng khoá và cùng giá trị, được nhiều bảng fact dùng chung, để số liệu của chúng đặt cạnh nhau so sánh được.' },
      ],
    },
    { type: 'heading', text: 'Star schema và snowflake schema' },
    {
      type: 'p',
      text: 'Trong **star schema**, mỗi dimension là một bảng, cách fact đúng một phép join: `dim_customer` mang thành phố và vùng dưới dạng cột thường, dù vùng bị lặp lại ở mọi khách hàng cùng thành phố. **Snowflake schema** chuẩn hoá dimension thành thêm các bảng nữa: `dim_customer` → `dim_city` → `dim_region`. Cái tên này chẳng liên quan gì tới sản phẩm Snowflake. Star là lựa chọn mặc định cho phân tích: dimension nhỏ hơn fact rất nhiều nên sự trùng lặp chẳng tốn bao nhiêu, còn mỗi phép join thêm vào thì câu query nào và người phân tích nào cũng phải trả giá.',
    },
    {
      type: 'table',
      head: ['', 'Star', 'Snowflake'],
      rows: [
        ['Số join để gom nhóm theo vùng', 'Một', 'Ba'],
        ['Lưu trữ dimension', 'Một ít văn bản bị lặp', 'Không lặp'],
        ['Với công cụ BI và người phân tích', 'Đơn giản, dễ đoán', 'Nhiều join hơn phải viết cho đúng'],
        ['Đổi tên một vùng', 'Cập nhật nhiều dòng dimension', 'Cập nhật một dòng'],
      ],
    },
    { type: 'heading', text: 'Slowly changing dimension' },
    {
      type: 'p',
      text: 'Khách hàng chuyển nhà, sản phẩm đổi danh mục, nhân viên bán hàng đổi nhóm. Cách dimension xử lý những thay đổi đó quyết định fact cũ có giữ được ngữ cảnh cũ hay không. Lựa chọn được đưa ra **theo từng thuộc tính**: sửa lại một cái tên viết sai thì nên ghi đè, còn chuyển sang một thành phố mà doanh thu vùng được báo cáo theo thì phải giữ lịch sử.',
    },
    {
      type: 'table',
      head: ['Type', 'Khi thay đổi', 'Lịch sử', 'Dùng cho'],
      rows: [
        ['0', 'Bỏ qua thay đổi', 'Giữ giá trị gốc mãi mãi', 'Ngày sinh, kênh đăng ký'],
        ['1', 'Ghi đè dòng', 'Không có: fact cũ giờ hiện giá trị mới', 'Sửa lỗi, thuộc tính không ai báo cáo theo lịch sử'],
        ['2', 'Đóng dòng hiện tại, chèn phiên bản mới với surrogate key mới', 'Đầy đủ', 'Mọi thứ bạn dùng để gom nhóm fact lịch sử'],
        ['3', 'Giữ giá trị cũ trong một cột `previous_city`', 'Lùi lại một bước', 'So sánh trước và sau một lần tái cơ cấu'],
      ],
    },
    {
      type: 'code',
      title: 'Các dòng type 2 của một khách hàng, và phép tra cứu theo thời điểm lúc nạp',
      code: ` customer_sk | customer_id | name |  city  | valid_from |  valid_to  | is_current
-------------+-------------+------+--------+------------+------------+------------
           1 |           1 | An   | Hà Nội | 2026-01-01 | 2026-03-21 | f
           6 |           1 | An   | TP.HCM | 2026-03-21 | 9999-12-31 | t

-- Giải surrogate key một lần, lúc nạp fact.
INSERT INTO fact_orders (order_id, customer_sk, order_date, amount)
SELECT o.order_id, d.customer_sk, o.ordered_on, o.amount
FROM   staging.orders o
JOIN   dim_customer d
       ON  d.customer_id = o.customer_id
       AND o.ordered_on >= d.valid_from      -- khoảng nửa mở:
       AND o.ordered_on <  d.valid_to;       -- [valid_from, valid_to)`,
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'BETWEEN đếm hai lần ngày thay đổi',
      text: 'Khi `valid_to` của phiên bản đã đóng bằng `valid_from` của phiên bản kế tiếp, như ở trên, `ordered_on BETWEEN valid_from AND valid_to` đúng với **cả hai** phiên bản vào ngày `2026-03-21`, và đơn đặt hôm đó bị nạp hai lần. Hoặc dùng phép so nửa mở, hoặc lưu `valid_to` là ngày trước hôm thay đổi rồi mới dùng BETWEEN. Hãy chọn một quy ước cho toàn bộ warehouse và ghi lại thành văn bản.',
    },
    {
      type: 'p',
      text: 'Vì fact lưu surrogate key, báo cáo không cần chút logic ngày tháng nào: `JOIN dim_customer d ON d.customer_sk = f.customer_sk` cho mỗi đơn đúng khách hàng **như lúc đó** vào ngày đặt đơn. Muốn báo cáo theo khách hàng **như hiện nay**, hãy join từ phiên bản đó sang dòng hiện hành của cùng `customer_id`. Điều tuyệt đối không được làm là join một dimension type 2 chỉ bằng natural key: khi đó mỗi fact gặp mọi phiên bản và bị đếm một lần cho mỗi phiên bản.',
    },
    { type: 'heading', text: 'Measure additive, semi-additive và non-additive' },
    {
      type: 'table',
      head: ['Loại', 'Được cộng theo', 'Ví dụ'],
      rows: [
        ['Additive', 'Mọi dimension, kể cả thời gian', 'Doanh thu, số đơn vị đã giao, số đơn'],
        ['Semi-additive', 'Một số dimension, không bao giờ theo thời gian', 'Tồn kho, số dư tài khoản, số ticket đang mở'],
        ['Non-additive', 'Không dimension nào', 'Tỉ lệ, phần trăm, đơn giá, số đếm distinct'],
      ],
    },
    {
      type: 'p',
      text: 'Số dư là một mức, không phải một dòng chảy: tổng của bảy số dư hằng ngày chẳng phải số dư của thứ gì cả. Theo thời gian, hãy lấy giá trị cuối kỳ hoặc giá trị trung bình; theo tài khoản hay theo kho trong cùng một ngày thì SUM vẫn đúng. Với một tỉ lệ như fill rate, hãy lưu tử số và mẫu số, vốn là additive, rồi chia sau khi cộng. Trung bình của các phần trăm hằng ngày coi một ngày vắng khách nặng ngang một ngày đông khách.',
    },
    { type: 'heading', text: 'Conformed dimension và dimension tới muộn' },
    {
      type: 'p',
      text: 'Một warehouse lớn dần theo từng quy trình nghiệp vụ: đơn hàng, rồi giao vận, rồi trả hàng. Nếu mỗi bảng fact có một dimension khách hàng riêng, thành phố của chúng sẽ lệch nhau và không ai đặt được số trả hàng cạnh doanh thu. Hãy xây `dim_customer` và `dim_date` một lần, dưới dạng **conformed dimension**, và cho mọi bảng fact trỏ vào chúng. Bảng liệt kê các quy trình đối chiếu với những dimension chúng dùng chung, gọi là bus matrix, là cách các nhóm lập kế hoạch cho việc này.',
    },
    {
      type: 'p',
      text: 'Dữ liệu nguồn hiếm khi tới đúng thứ tự. Một đơn có thể tới warehouse trước khách hàng của nó, vì export từ CRM chạy muộn hơn hoặc một đối tác gửi file trễ một ngày. Khi đó phép tra cứu bằng inner join lặng lẽ loại bỏ đơn hàng. Có hai mẫu xử lý chuẩn. Một **unknown member** cố định, thường là `customer_sk = -1`, giữ những fact sẽ không bao giờ có khách hàng. Một **inferred member** là dòng giữ chỗ được chèn với natural key ngay khi có fact cần tới, gắn cờ `is_inferred`, và được hoàn thiện tại chỗ, giữ nguyên surrogate key, khi bản ghi thật tới.',
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Toà nhà này đơn giản hoá những gì',
      text: 'Hiệu lực được theo dõi theo ngày, nên một thay đổi và một đơn hàng trong cùng ngày đều được gán cho phiên bản mới; hệ thống thật thường dùng timestamp. Múi giờ bị bỏ qua (xem Nhà máy ETL để biết chúng gây ra gì cho một batch hằng ngày). Các dimension rất nhỏ và được nạp từng dòng, trong khi merge thật là các câu lệnh `MERGE` hay `INSERT … ON CONFLICT` theo tập hợp, thường do dbt snapshot sinh ra. Các mô phỏng không có `dim_date`, và cách sửa bằng inferred member bỏ qua trường hợp khách hàng đổi thành phố giữa lúc tạo dòng giữ chỗ và lúc có bản ghi thật đầu tiên.',
    },
  ],
  check: [
    {
      question: 'Một bảng fact mới được thiết kế để chứa cả tổng tiền đơn hàng lẫn tiền từng dòng hàng, “cho đỡ một phép join”. Điều đó sai ở đâu?',
      options: ['Không sai gì, miễn là cả hai cột đều là số', 'Nó trộn hai grain, nên bất kỳ SUM nào trên bảng cũng đếm một phần tiền hai lần', 'Bảng fact không được có nhiều hơn một measure', 'Nó biến bảng thành snowflake schema'],
      answer: 1,
      explanation: 'Mỗi dòng phải mang cùng một ý nghĩa. Khi đơn hàng và dòng hàng nằm chung một bảng, tổng tiền đơn và các dòng của nó mô tả cùng một khoản tiền ở hai grain.',
    },
    {
      question: 'dim_customer là type 2, còn fact_orders lưu customer_id thay vì customer_sk. Báo cáo join `ON d.customer_id = f.customer_id`. Điều gì xảy ra với một khách hàng có hai phiên bản?',
      options: ['Mỗi đơn chỉ được join với phiên bản hiện hành', 'Mỗi đơn được join với phiên bản có hiệu lực vào ngày của nó', 'Mỗi đơn được join với cả hai phiên bản và bị đếm hai lần', 'Phép join lỗi vì customer_id không duy nhất'],
      answer: 2,
      explanation: 'Natural key định danh khách hàng, không định danh phiên bản. Trong dimension type 2 nó bị lặp, nên phép join bị fan-out. Hãy lưu surrogate key, giải ra lúc nạp.',
    },
    {
      question: 'Phiên bản A có `valid_to = 2026-03-21`, phiên bản B có `valid_from = 2026-03-21`. Một đơn ngày 2026-03-21 được tra bằng `ordered_on BETWEEN valid_from AND valid_to`. Nó sinh ra bao nhiêu dòng fact?',
      options: ['Không dòng nào', 'Một, cho phiên bản A', 'Một, cho phiên bản B', 'Hai'],
      answer: 3,
      explanation: 'BETWEEN bao gồm cả hai đầu mút, nên ngày đó khớp ngày cuối của A và ngày đầu của B. Với quy ước này hãy dùng `>= valid_from AND < valid_to`.',
    },
    {
      question: 'fact_account_balance có mỗi tài khoản mỗi ngày một dòng. Tổng số dư đúng của tháng 3 là gì?',
      options: ['SUM(balance) qua mọi ngày trong tháng 3', 'SUM(balance) qua mọi tài khoản vào ngày 31/3', 'AVG(balance) qua mọi tài khoản và mọi ngày, nhân với số tài khoản', 'COUNT(DISTINCT balance)'],
      answer: 1,
      explanation: 'Số dư là semi-additive: cộng được theo tài khoản tại một thời điểm, nhưng không bao giờ cộng theo ngày.',
    },
    {
      question: 'Đơn hàng liên tục tới trước bản ghi CRM của khách hàng. Cách nào giữ được mọi đơn và quy đơn về đúng khách hàng thật khi bản ghi tới?',
      options: ['Nạp chúng với customer_sk NULL', 'Trỏ chúng vào unknown member, -1', 'Chèn một dòng inferred giữ chỗ rồi sau đó điền tại chỗ, giữ nguyên surrogate key', 'Chèn một dòng inferred giữ chỗ và coi bản ghi thật là một thay đổi type 2'],
      answer: 2,
      explanation: 'Khoá NULL bị các phép join loại bỏ, unknown member không bao giờ trả fact về, còn thay đổi type 2 để fact ở lại dòng giữ chỗ. Điền dòng inferred tại chỗ giữ đúng khoá mà các fact đang dùng.',
    },
  ],
};
