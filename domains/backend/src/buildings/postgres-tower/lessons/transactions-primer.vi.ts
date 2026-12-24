import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Một transaction hứa hẹn điều gì' },
    {
      type: 'p',
      text: 'Một **transaction** gom các câu lệnh lại để chúng cùng thành công hoặc cùng thất bại: `BEGIN`, vài lượt đọc và ghi, rồi `COMMIT` (hoặc `ROLLBACK`). PostgreSQL chạy mọi câu lệnh bên trong một transaction; nếu không có `BEGIN` tường minh, mỗi câu lệnh tự là một transaction. Các cam kết này thường được tóm gọn là ACID, và chữ khiến người ta bất ngờ nhất khi lên production là chữ **I**: các transaction chạy cùng lúc, và mức cô lập quyết định chúng nhìn thấy nhau tới đâu.',
    },
    {
      type: 'terms',
      items: [
        { term: 'Atomicity (tính nguyên tử)', definition: 'Mọi thay đổi của transaction cùng hiện ra lúc COMMIT, hoặc không thay đổi nào hiện ra cả. Sập máy hay ROLLBACK giữa chừng đều không để lại gì.' },
        { term: 'Consistency (tính nhất quán)', definition: 'Các ràng buộc (khoá chính, khoá ngoại, CHECK) luôn đúng trước và sau mỗi transaction. Những luật chỉ nằm trong mã ứng dụng thì không được bảo vệ bởi điều này.' },
        { term: 'Isolation (tính cô lập)', definition: 'Các transaction chạy đồng thời không thấy phần việc chưa commit của nhau. Chúng thấy phần đã commit của nhau tới đâu thì tuỳ mức cô lập.' },
        { term: 'Durability (tính bền vững)', definition: 'Khi COMMIT đã trả về, thay đổi đã nằm trong write-ahead log trên đĩa và sống sót qua một lần sập máy.' },
      ],
    },
    { type: 'heading', text: 'MVCC: bên đọc không chặn bên ghi' },
    {
      type: 'p',
      text: 'PostgreSQL không bao giờ sửa một dòng tại chỗ. Một câu `UPDATE` ghi ra một **phiên bản dòng** mới, đóng dấu bằng id của transaction ghi (`xmin`), và đánh dấu phiên bản cũ là đã kết thúc (`xmax`); về sau `VACUUM` dọn đi những phiên bản không còn ai thấy. Mỗi câu lệnh đọc dữ liệu qua một **snapshot**: tập các transaction đã commit tại thời điểm lấy snapshot. Vì vậy một câu `SELECT` thường không bao giờ phải chờ bên ghi, và không bao giờ thấy dữ liệu chưa commit. Còn hai bên cùng ghi vào một dòng thì phải chờ nhau: bên thứ hai bị chặn ở **row lock** cho tới khi bên thứ nhất commit hoặc rollback.',
    },
    {
      type: 'table',
      head: ['Mức', 'Lúc lấy snapshot', 'Non-repeatable read', 'Lost update', 'Write skew'],
      rows: [
        ['`READ COMMITTED` (mặc định)', 'Ở mỗi câu lệnh', 'Có thể xảy ra', 'Có thể xảy ra', 'Có thể xảy ra'],
        ['`REPEATABLE READ`', 'Ở câu lệnh đầu tiên', 'Được ngăn', 'Được ngăn: lỗi 40001', 'Có thể xảy ra'],
        ['`SERIALIZABLE`', 'Ở câu lệnh đầu tiên, kèm kiểm tra SSI', 'Được ngăn', 'Được ngăn: lỗi 40001', 'Được ngăn: lỗi 40001'],
      ],
    },
    {
      type: 'p',
      text: 'Dirty read không bao giờ xảy ra trong PostgreSQL: xin `READ UNCOMMITTED` thì bạn vẫn nhận Read Committed. Ở hai mức chặt hơn, một transaction định cập nhật một dòng mà transaction khác đã sửa và commit sau snapshot của nó sẽ thất bại với `could not serialize access due to concurrent update` (SQLSTATE `40001`), thay vì ghi đè lên một phiên bản nó chưa từng thấy.',
    },
    { type: 'heading', text: 'Lost update' },
    {
      type: 'sequence',
      title: 'Hai lượt thanh toán, Read Committed, stock = 3',
      actors: ['checkout-1', 'PostgreSQL', 'checkout-2'],
      messages: [
        { from: 0, to: 1, label: 'SELECT stock → 3' },
        { from: 2, to: 1, label: 'SELECT stock → 3', note: 'cùng dữ liệu đã commit' },
        { from: 0, to: 1, label: 'UPDATE … SET stock = 2', note: 'dòng bị khoá' },
        { from: 2, to: 1, label: 'UPDATE … SET stock = 2', note: 'chờ lock' },
        { from: 0, to: 1, label: 'COMMIT' },
        { from: 1, to: 2, label: 'UPDATE 1', note: 'lại ghi 2' },
        { from: 2, to: 1, label: 'COMMIT', note: 'bán hai, stock 2' },
      ],
    },
    {
      type: 'p',
      text: 'Câu `UPDATE` thứ hai có chờ thật, và Read Committed có đọc lại dòng sau khi chờ thật. Nhưng giá trị mới được tính trong mã ứng dụng từ một lượt đọc cũ rồi gửi đi như một hằng số, nên chẳng còn gì để tính lại. Cách sửa là để cơ sở dữ liệu tự làm phép tính, hoặc khoá dòng trước khi đọc.',
    },
    {
      type: 'code',
      title: 'Ba cách bán một chiếc hàng',
      code: `-- 1. Lost update ở Read Committed: giá trị được tính từ một lượt đọc cũ
SELECT stock FROM inventory WHERE product_id = 42;          -- 3
UPDATE inventory SET stock = 2 WHERE product_id = 42;       -- 3 - 1, tính trong code

-- 2. Nguyên tử: cơ sở dữ liệu kiểm tra lại phiên bản mới nhất sau mỗi lần chờ
UPDATE inventory SET stock = stock - 1
 WHERE product_id = 42 AND stock >= 1;                      -- UPDATE 0 nghĩa là hết hàng

-- 3. Bi quan: khoá trước, rồi mới đọc và ghi
SELECT stock FROM inventory WHERE product_id = 42 FOR UPDATE;
UPDATE inventory SET stock = $1 WHERE product_id = 42;`,
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Mức chặt hơn cần vòng lặp retry',
      text: 'Repeatable Read và Serializable bảo vệ bạn bằng cách huỷ transaction với lỗi `40001`. Điều đó chỉ an toàn khi ứng dụng bắt lỗi và chạy lại **toàn bộ** transaction với một snapshot mới. Không có retry thì sự bảo vệ ấy biến thành một lỗi 500 cho người dùng.',
    },
    { type: 'heading', text: 'Row lock và deadlock' },
    {
      type: 'p',
      text: '`UPDATE`, `DELETE` và `SELECT … FOR UPDATE` khoá những dòng chúng đụng tới cho tới khi transaction kết thúc. Một backend bị chặn sẽ chờ transaction id của bên đang giữ lock; trong `pg_stat_activity` nó hiện `wait_event_type = Lock`. Nếu hai transaction, mỗi bên giữ một dòng mà bên kia cần, thì không bên nào đi tiếp được: đó là **deadlock**. Sau khi chờ hết `deadlock_timeout` (mặc định 1 giây), backend đang chờ sẽ chạy bộ phát hiện deadlock, và nếu tìm thấy vòng tròn thì nó huỷ chính transaction của mình với lỗi `deadlock detected` (SQLSTATE `40P01`).',
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Ngăn vòng tròn, đừng chỉnh timeout',
      text: 'Hãy lấy lock theo một thứ tự chung, chẳng hạn `ORDER BY id FOR UPDATE` trước khi sửa nhiều dòng. Giữ transaction thật ngắn: không gọi HTTP hay chờ người dùng giữa `BEGIN` và `COMMIT`. Timeout chỉ quyết định lúc nào một transaction bị kẹt được phát hiện.',
    },
  ],
  check: [
    {
      question: 'Hai transaction Read Committed cùng chạy `SELECT stock` (cả hai nhận 3) rồi `UPDATE inventory SET stock = 2`. Sau khi cả hai commit, tồn kho là bao nhiêu?',
      options: ['1, vì câu UPDATE thứ hai chờ rồi đọc lại dòng', '2, vì cả hai đều ghi hằng số 2', '3, vì một trong hai bị rollback', 'Phát sinh lỗi 40001'],
      answer: 1,
      explanation: 'Câu UPDATE thứ hai chờ lock rồi kiểm tra lại dòng, nhưng vế SET của nó là một hằng số tính từ lượt đọc cũ. Nó lại ghi 2: một lost update. Nếu viết `SET stock = stock - 1` thì kết quả đã là 1.',
    },
    {
      question: 'Ở Repeatable Read, một transaction định cập nhật một dòng mà transaction khác đã sửa và commit sau snapshot của nó. Điều gì xảy ra?',
      options: ['Nó âm thầm ghi đè lên phiên bản mới hơn', 'Nó chờ mãi mãi', 'Nó thất bại với SQLSTATE 40001 và phải được chạy lại', 'Nó thấy phiên bản mới hơn và áp thay đổi lên đó'],
      answer: 2,
      explanation: 'Repeatable Read không bao giờ cho một transaction ghi đè lên phiên bản nó không thấy được. PostgreSQL báo `could not serialize access due to concurrent update`; ứng dụng chạy lại với snapshot mới.',
    },
    {
      question: 'Vì sao một câu SELECT thường không bao giờ phải chờ một transaction đang cập nhật chính dòng đó?',
      options: ['Vì SELECT lấy shared lock trên cả bảng trước', 'Vì MVCC giữ lại phiên bản dòng cũ, và snapshot của câu SELECT vẫn đọc được nó', 'Vì PostgreSQL tuần tự hoá mọi lượt đọc', 'Vì thay đổi chưa commit hiện ra với bên đọc'],
      answer: 1,
      explanation: 'Câu UPDATE ghi ra một phiên bản mới và để nguyên phiên bản cũ cho tới khi VACUUM. Snapshot của bên đọc không bao gồm bên ghi chưa commit, nên nó đọc phiên bản cũ mà không phải chờ.',
    },
    {
      question: 'Hai giao dịch chuyển tiền A (tài khoản 1 → 2) và B (tài khoản 2 → 1) thỉnh thoảng bị deadlock. Thay đổi nào ngăn được chuyện này?',
      options: ['Tăng deadlock_timeout lên 10 giây', 'Chạy cả hai ở SERIALIZABLE', 'Khoá cả hai tài khoản theo thứ tự id tăng dần trước khi sửa tài khoản nào', 'Thêm index trên accounts(id)'],
      answer: 2,
      explanation: 'Deadlock cần các lock được lấy theo thứ tự ngược nhau. Với một thứ tự chung, cả hai giao dịch xếp hàng chờ cùng một lock đầu tiên. Timeout chỉ đổi lúc vòng tròn bị phát hiện, còn SERIALIZABLE vẫn dùng đúng những row lock ấy.',
    },
  ],
};
