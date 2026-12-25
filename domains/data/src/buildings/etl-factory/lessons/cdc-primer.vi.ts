import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Từ "chép cả ngày" sang "chép các thay đổi"' },
    {
      type: 'p',
      text: 'Lượt nạp hằng đêm trong nhà máy này hỏi nguồn xem hôm qua dòng nào đã đổi. Cách đó ổn cho tới khi có người cần bản sao chỉ chậm vài phút, cần biết dòng nào đã bị xoá, hoặc cần mọi trạng thái mà một dòng đã đi qua. **Change data capture** (CDC, bắt thay đổi dữ liệu) đảo ngược câu hỏi: thay vì hỏi bảng bây giờ trông thế nào, pipeline nhận từng lệnh insert, update và delete dưới dạng sự kiện rồi áp dụng vào bản sao.',
    },
    {
      type: 'table',
      head: ['', 'Polling updated_at', 'Trigger', 'Đọc log'],
      rows: [
        ['Cách làm', 'SELECT … WHERE updated_at > :last', 'Một trigger ghi mọi thay đổi vào bảng phụ', 'Giải mã write-ahead log (WAL)'],
        ['Lệnh xoá', 'Không bao giờ thấy', 'Thấy', 'Thấy'],
        ['Trạng thái giữa hai lần đọc', 'Mất', 'Thấy', 'Thấy'],
        ['Dòng của commit muộn', 'Có thể bị bỏ sót', 'Thấy', 'Thấy, theo thứ tự commit'],
        ['Chi phí cho nguồn', 'Mỗi lần poll một query có index', 'Ghi thêm trong mọi transaction', 'Ít CPU, nhưng WAL bị giữ lại tới khi được đọc'],
        ['Cần có', 'Một cột updated_at đáng tin', 'Quyền thêm trigger', 'Quyền replication và một trình đọc log phải vận hành'],
      ],
    },
    { type: 'heading', text: 'Những gì polling không thấy được' },
    {
      type: 'list',
      items: [
        '**Dòng đã xoá.** Một dòng không còn nữa thì không khớp mệnh đề WHERE nào. Bản sao giữ nó mãi mãi, trừ khi ứng dụng đánh dấu dòng đã xoá, hoặc thỉnh thoảng có một job so sánh toàn bộ khoá.',
        '**Commit muộn.** Trong PostgreSQL, `now()` là lúc transaction bắt đầu. Một transaction chạy từ 09:08 tới 09:18 sẽ commit các dòng mang giờ 09:08, trong khi lần poll lúc 09:16 đã đẩy watermark vượt qua chúng. Mỗi lần poll đọc lại vài phút gần nhất sẽ che được lỗ này, miễn là không transaction nào dài hơn khoảng gối đầu.',
        '**Timestamp bằng nhau.** Với `updated_at > :last`, những dòng có cùng timestamp cuối nhưng tới sau sẽ bị bỏ qua. Với `>=` chúng được đọc hai lần, điều này vô hại nếu bước ghi là merge.',
        '**Lệnh update quên cột đó.** Một câu `UPDATE` thủ công thiếu `updated_at = now()` là vô hình. Một trigger tự đặt cột này an toàn hơn một quy ước.',
      ],
    },
    { type: 'heading', text: 'Đọc log' },
    {
      type: 'p',
      text: 'PostgreSQL ghi mỗi thay đổi vào WAL trước khi các trang bảng đã đổi được ghi xuống đĩa, để tự phục hồi sau sự cố. **Logical decoding** biến các bản ghi đó trở lại thành thay đổi của dòng và giao chúng theo từng transaction, đúng thứ tự commit. Nó cần `wal_level = logical` (phải khởi động lại ở PostgreSQL 18 trở về trước), một role có thuộc tính `REPLICATION`, một **publication** liệt kê các bảng, và một **replication slot** ghi nhớ consumer đã đọc tới đâu. Debezium là một trình đọc được dùng rộng rãi: nó chạy như một source connector của Kafka Connect và ghi mỗi bảng một topic.',
    },
    {
      type: 'code',
      title: 'Tự tay xem một slot, với plugin test_decoding',
      code: `SELECT pg_create_logical_replication_slot('peek', 'test_decoding');

BEGIN;
UPDATE orders SET amount = 150 WHERE order_id = 1003;
UPDATE orders SET status = 'paid' WHERE order_id = 1003;
COMMIT;
DELETE FROM orders WHERE order_id = 1001;

SELECT data FROM pg_logical_slot_peek_changes('peek', NULL, NULL);
 BEGIN 771
 table public.orders: UPDATE: order_id[integer]:1003 status[text]:'pending' amount[integer]:150
 table public.orders: UPDATE: order_id[integer]:1003 status[text]:'paid' amount[integer]:150
 COMMIT 771
 BEGIN 772
 table public.orders: DELETE: order_id[integer]:1001
 COMMIT 772

SELECT pg_drop_replication_slot('peek');   -- đừng bao giờ bỏ quên một slot`,
    },
    {
      type: 'terms',
      items: [
        { term: 'LSN', definition: 'Log sequence number: một vị trí trong WAL. Nó chỉ tăng, nên phân định được thay đổi nào mới hơn.' },
        { term: 'Replication slot', definition: 'Một vị trí có tên trên máy chủ. PostgreSQL giữ mọi WAL mà slot còn cần, kể cả khi không có consumer nào kết nối.' },
        { term: 'Snapshot ban đầu', definition: 'Một lần đọc toàn bộ các bảng tại đúng vị trí khởi đầu của slot. Log không lùi về tới dòng đầu tiên, nên thiếu nó bản sao chỉ biết những dòng đã đổi từ lúc đó.' },
        { term: 'Replica identity', definition: 'WAL ghi lại những giá trị cũ nào cho một lệnh update hay delete. Mặc định chỉ có khoá chính. `ALTER TABLE … REPLICA IDENTITY FULL` ghi cả dòng cũ, đổi lại là nhiều WAL hơn.' },
        { term: 'Tombstone', definition: 'Một message Kafka có khoá và giá trị null. Debezium gửi một cái sau mỗi sự kiện xoá (`tombstones.on.delete`, mặc định true), để log compaction bỏ được mọi message của khoá đó.' },
      ],
    },
    {
      type: 'sequence',
      title: 'Khởi động một connector mà không mất và không lặp thay đổi nào',
      actors: ['Connector', 'PostgreSQL', 'Kafka'],
      messages: [
        { from: 0, to: 1, label: 'tạo slot ở vị trí L', note: 'xuất một snapshot tại L' },
        { from: 0, to: 1, label: 'SELECT mọi dòng theo snapshot đó' },
        { from: 1, to: 0, label: 'các dòng', note: 'op = r' },
        { from: 0, to: 2, label: 'mỗi dòng một message' },
        { from: 0, to: 1, label: 'START_REPLICATION từ L' },
        { from: 1, to: 0, label: 'các thay đổi sau L', note: 'op = c, u, d' },
        { from: 0, to: 2, label: 'message có khoá là khoá chính' },
        { from: 0, to: 1, label: 'xác nhận vị trí', note: 'WAL cũ hơn được phép xoá' },
      ],
    },
    {
      type: 'code',
      title: 'Một sự kiện update của Debezium, rút gọn',
      code: `key:   {"order_id": 1003}
value: {
  "op": "u",
  "before": null,
  "after": {"order_id": 1003, "status": "paid", "amount": 150},
  "source": {"db": "shop", "schema": "public", "table": "orders",
             "txId": 771, "lsn": 24023128, "ts_ms": 1776330600000}
}`,
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Hai chỗ trống hơn bạn tưởng',
      text: '`before` là null ở các lệnh update và chỉ chứa khoá ở các lệnh delete, trừ khi replica identity là FULL. Còn một giá trị lớn được lưu tách rời (TOAST) mà không thay đổi thì hoàn toàn không có trong bản ghi WAL: Debezium đặt vào đó giá trị giữ chỗ `__debezium_unavailable_value`. Một job áp dụng cứ thế ghi vào sẽ phá mất giá trị thật. Bảng không có khoá chính còn tệ hơn: PostgreSQL từ chối update và delete trên bảng đó khi nó nằm trong một publication có bao gồm các lệnh này.',
    },
    { type: 'heading', text: 'Áp dụng thay đổi sao cho lặp lại cũng vô hại' },
    {
      type: 'p',
      text: 'Việc giao là **ít nhất một lần**. Connector lưu vị trí theo từng quãng, nên sau khi sập nó gửi lại đoạn cuối. Thứ tự chỉ được bảo đảm theo từng khoá: khoá chính là khoá của message, nên mọi thay đổi của một dòng nằm chung một partition. Ba quy tắc biến điều đó thành một bản sao đúng. Rút mỗi batch về thay đổi mới nhất của từng khoá. Chỉ nhận một thay đổi nếu LSN của nó cao hơn LSN dòng đó đang có. Giữ dòng đã xoá dưới dạng dòng được đánh dấu, vì một chỗ trống không thể từ chối một lệnh insert cũ tới lần nữa.',
    },
    {
      type: 'code',
      title: 'Áp dụng idempotent cho một micro-batch',
      code: `MERGE INTO orders_replica t
USING (
  SELECT * FROM (
    SELECT b.*, ROW_NUMBER() OVER (PARTITION BY order_id ORDER BY lsn DESC) AS rn
    FROM batch b
  ) x WHERE rn = 1                       -- MERGE lỗi nếu hai dòng nguồn trúng một dòng đích
) s
ON t.order_id = s.order_id
WHEN MATCHED AND s.lsn > t.lsn THEN      -- tin cũ thì bỏ qua
  UPDATE SET status = s.status, amount = s.amount,
             lsn = s.lsn, is_deleted = (s.op = 'd')
WHEN NOT MATCHED THEN
  INSERT (order_id, status, amount, lsn, is_deleted)
  VALUES (s.order_id, s.status, s.amount, s.lsn, s.op = 'd');

CREATE VIEW orders_current AS
SELECT order_id, status, amount FROM orders_replica WHERE NOT is_deleted;`,
    },
    {
      type: 'p',
      text: 'Đừng dùng `updated_at` để chọn thay đổi mới nhất. Hai lệnh update trong một transaction mang cùng giá trị, và sự kiện xoá không có timestamp mới: mặc định nó chỉ mang khoá, còn với `REPLICA IDENTITY FULL` thì nó mang timestamp của lần update cuối. Nếu máy chủ nguồn bị thay thế, LSN bắt đầu lại trong một lịch sử khác: hãy lên kế hoạch chụp snapshot mới cho ngày đó. Các dòng đánh dấu có thể dọn đi khi chúng đã cũ hơn mọi lần phát lại mà bạn cho phép, chẳng hạn lâu hơn thời gian lưu của topic. Nếu nguồn thật sự phải quên một người, việc dọn phải đi tới cả bản sao lẫn topic.',
    },
    { type: 'heading', text: 'Slot làm đầy đĩa' },
    {
      type: 'p',
      text: 'Một slot giữ WAL cho tới khi consumer của nó xác nhận, và mặc định không có giới hạn (`max_slot_wal_keep_size = -1`). Một connector đã dừng, một slot sót lại từ lần thử nghiệm, hay một connector trên một database im ắng nằm cạnh một database bận rộn đều kết thúc như nhau: `pg_wal` phình ra tới khi đĩa đầy và PostgreSQL dừng. Trường hợp hàng xóm bận rộn làm người ta bất ngờ vì mọi thứ đều xanh: WAL là của chung cả máy chủ, nhưng connector chỉ thấy thay đổi của database mình và không có gì để xác nhận.',
    },
    {
      type: 'code',
      title: 'Câu query nên đặt cảnh báo',
      code: `SELECT slot_name, database, active, wal_status,
       pg_size_pretty(pg_wal_lsn_diff(pg_current_wal_lsn(), restart_lsn)) AS retained
FROM pg_replication_slots
ORDER BY pg_wal_lsn_diff(pg_current_wal_lsn(), restart_lsn) DESC;

  slot_name  | database | active | wal_status | retained
-------------+----------+--------+------------+----------
 old_test    | shop     | f      | extended   | 212 GB
 dbz_orders  | shop     | t      | reserved   | 38 MB
(2 rows)`,
    },
    {
      type: 'list',
      items: [
        '**Cảnh báo** theo lượng WAL mỗi slot giữ lại, không chỉ theo dung lượng đĩa, và xoá những slot không ai đọc.',
        '**Heartbeat** (`heartbeat.interval.ms` cùng `heartbeat.action.query`) ghi đều đặn một dòng nhỏ vào database được capture, nên vị trí vẫn tiến lên cả khi việc kinh doanh im ắng. Mặc định heartbeat bị tắt.',
        '**`max_slot_wal_keep_size`** là phương án cuối cùng. Slot vượt giới hạn thành `lost`, cơ sở dữ liệu sống sót, và consumer cần một snapshot mới. PostgreSQL 18 thêm `idle_replication_slot_timeout` cho những slot không có ai kết nối.',
        '**Failover**: một logical slot chỉ tồn tại trên một máy chủ. Từ PostgreSQL 17 nó có thể được đồng bộ sang standby; trước đó, failover nghĩa là phải tạo lại slot và kiểm tra xem có khoảng hở không.',
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Khi bảng đổi hình dạng',
      text: 'Logical decoding không vận chuyển DDL. Sau `ALTER TABLE … ADD COLUMN`, sự kiện kế tiếp đơn giản là có thêm một trường. Thêm một cột cho phép NULL là an toàn nếu bản sao có cột đó trước. Đổi tên trông như một trường biến mất và một trường khác xuất hiện, và một consumer điền NULL vào trường thiếu sẽ lặng lẽ làm trống cả một cột, đúng tai nạn trong kịch bản cột bị đổi tên của toà nhà này. Hãy làm theo từng bước: thêm cột mới, ghi cả hai, chuyển người đọc sang, rồi mới xoá cột cũ. Một schema registry có luật tương thích sẽ từ chối phiên bản gây vỡ trước khi nó tới topic.',
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Dòng dữ liệu hay sự việc?',
      text: 'CDC trên bảng nghiệp vụ công bố luôn schema nội bộ của bạn: mọi consumer giờ phụ thuộc vào tên cột. Với một bản sao trong kho dữ liệu thì không sao. Còn để báo cho dịch vụ khác biết một đơn đã được thanh toán, hãy phát một sự kiện có chủ đích qua bảng **outbox**, được dạy ở Kafka Junction trên đảo Backend; cùng trình đọc log này có thể chuyển nó đi. Và nếu mỗi ngày một bản sao là đủ, lượt nạp tăng dần bình thường vẫn là cỗ máy rẻ hơn để vận hành.',
    },
  ],
  check: [
    {
      question: 'Một poller đọc `WHERE updated_at > :last` mỗi 15 phút và không bao giờ lỗi. Dòng nào nó sẽ bỏ sót vĩnh viễn?',
      options: [
        'Một dòng được update ba lần giữa hai lần poll',
        'Một dòng do một transaction bắt đầu trước lần poll cuối và commit sau đó chèn vào',
        'Một dòng có lệnh update đặt lại đúng các giá trị cũ',
        'Một dòng được chèn một giây sau lần poll cuối',
      ],
      answer: 1,
      explanation: 'Dòng đó mang giờ bắt đầu của transaction, cũ hơn watermark khi nó trở nên nhìn thấy được. Một dòng update ba lần được đọc một lần với trạng thái mới nhất: mất các bước ở giữa, chứ không mất dòng.',
    },
    {
      question: 'Vì sao job áp dụng giữ các đơn đã xoá dưới dạng dòng có `is_deleted = true`?',
      options: [
        'Kafka cần chúng để compact topic',
        'MERGE không xoá được dòng',
        'LSN của lệnh xoá phải ở lại, để một lệnh insert hay update cũ hơn tới lần nữa bị từ chối',
        'Để số dòng khớp với nguồn',
      ],
      answer: 2,
      explanation: 'Sau một lần phát lại, sự kiện tạo của một đơn đã xoá lại tới. Nếu dòng đã biến mất, không gì cho biết sự kiện này là cũ, và đơn đó quay lại. Compaction dùng tombstone trong topic, đó là chuyện khác.',
    },
    {
      question: '`pg_wal` tăng hàng gigabyte mỗi giờ. Slot duy nhất đang active, connector của nó khoẻ mạnh, và database của nó không có lệnh ghi nào từ hôm qua. Chuyện gì đang xảy ra?',
      options: [
        'Connector quá chậm và bị tụt lại',
        'Autovacuum bị chặn nên không xoá được WAL',
        'Slot bị hỏng và phải tạo lại',
        'Một database khác trên máy chủ ghi WAL, và connector không có thay đổi nào của mình để xác nhận vị trí',
      ],
      answer: 3,
      explanation: 'WAL là của chung mọi database trên máy chủ, còn một logical slot chỉ gắn với một database. Một thay đổi heartbeat đều đặn trong database được capture giúp connector xác nhận các vị trí mới hơn.',
    },
    {
      question: 'Một batch chứa hai lệnh update của đơn 1003 có cùng `updated_at`. Chọn đúng thay đổi trước khi MERGE bằng cách nào?',
      options: [
        'Theo LSN cao nhất',
        'Cái nào cũng được, vì timestamp bằng nhau',
        'Theo `updated_at` mới nhất, với ROW_NUMBER',
        'Chuyển tiếp cả hai; MERGE áp dụng chúng theo thứ tự',
      ],
      answer: 0,
      explanation: 'Các thay đổi trong một transaction có cùng `now()`, nên chỉ vị trí trong log phân biệt được chúng. MERGE báo lỗi khi một dòng nguồn thứ hai muốn sửa cùng một dòng đích.',
    },
  ],
};
