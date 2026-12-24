import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Câu query mô tả kết quả, không mô tả quy trình' },
    {
      type: 'p',
      text: 'SQL là ngôn ngữ khai báo: bạn mô tả những dòng mình muốn, còn cơ sở dữ liệu tự quyết định cách lấy chúng. Planner có thể dùng index, đảo thứ tự join hay chạy song song, nhưng **kết quả** luôn phải giống hệt những gì một chuỗi bước cố định, đơn giản sẽ tạo ra. Nắm được thứ tự logic ấy là chìa khoá để đoán trước một câu query trả về gì, và để hiểu vì sao một câu query trông có vẻ đúng lại sai.',
    },
    {
      type: 'code',
      title: 'Doanh thu đã thanh toán theo thành phố',
      code: `SELECT   c.city, COUNT(*) AS orders, SUM(o.amount) AS revenue   -- 5
FROM     customers c                                              -- 1
JOIN     orders o ON o.customer_id = c.customer_id                -- 1
WHERE    o.status = 'paid'                                        -- 2
GROUP BY c.city                                                   -- 3
HAVING   SUM(o.amount) > 500000                                   -- 4
ORDER BY revenue DESC                                             -- 6
LIMIT    10;                                                      -- 7`,
    },
    {
      type: 'table',
      head: ['Bước', 'Mệnh đề', 'Tác động lên các dòng'],
      rows: [
        ['1', 'FROM, JOIN', 'Dựng tập làm việc: mọi cặp dòng thoả điều kiện ON'],
        ['2', 'WHERE', 'Giữ những dòng có điều kiện là TRUE; chạy trước khi gom nhóm nên không dùng được hàm tổng hợp'],
        ['3', 'GROUP BY', 'Gộp các dòng cùng khoá thành một dòng cho mỗi nhóm'],
        ['4', 'HAVING', 'Giữ những nhóm có điều kiện là TRUE; được dùng hàm tổng hợp'],
        ['5', 'SELECT', 'Tính các cột đầu ra và alias của chúng; DISTINCT diễn ra ở đây'],
        ['6', 'ORDER BY', 'Sắp xếp đầu ra; mệnh đề duy nhất được dùng alias của SELECT'],
        ['7', 'LIMIT', 'Cắt bớt đầu ra đã sắp xếp'],
      ],
    },
    { type: 'heading', text: 'Join làm gì với số dòng' },
    {
      type: 'p',
      text: 'Join ghép các dòng thành cặp. Nếu mỗi đơn hàng thuộc về một khách hàng, join orders với customers vẫn giữ mỗi đơn một dòng. Nhưng join một bảng với một bảng **một-nhiều** sẽ sinh ra mỗi dòng khớp ở phía nhiều một dòng, và mọi cột của phía một bị lặp lại trên từng dòng đó. Cộng một cột của phía một sau phép join như vậy sẽ cộng nó một lần cho mỗi dòng khớp. Đó là **fan-out**, và nó không hề báo lỗi.',
    },
    {
      type: 'terms',
      items: [
        { term: 'Inner join', definition: 'Chỉ giữ những cặp có điều kiện ON là TRUE. Dòng nào không có cặp sẽ biến mất.' },
        { term: 'LEFT JOIN', definition: 'Giữ mọi dòng của bảng bên trái. Dòng bên trái không có cặp xuất hiện một lần, với NULL ở mọi cột của bảng bên phải.' },
        { term: 'Grain', definition: 'Một dòng của bảng mang ý nghĩa gì: một đơn hàng, một kiện hàng, một khách hàng trong một ngày. Chỉ join những bảng mà bạn biết rõ grain.' },
        { term: 'Fan-out', definition: 'Join sang phía nhiều của một quan hệ làm nhân số dòng lên, nên tổng và số đếm của phía một bị phình ra.' },
      ],
    },
    { type: 'heading', text: 'NULL: giá trị không có mặt' },
    {
      type: 'p',
      text: 'NULL nghĩa là chưa biết hoặc bị thiếu. Mọi phép so sánh với NULL, kể cả `NULL = NULL`, đều cho ra **UNKNOWN**, giá trị chân lý thứ ba bên cạnh TRUE và FALSE. WHERE, ON và HAVING chỉ giữ một dòng khi điều kiện là TRUE, nên ở đó UNKNOWN cư xử như FALSE. Hãy dùng `IS NULL` và `IS NOT NULL` để kiểm tra NULL.',
    },
    {
      type: 'table',
      head: ['Biểu thức', 'Kết quả'],
      rows: [
        ['NULL = NULL', 'UNKNOWN'],
        ['NULL >= DATE \'2026-03-01\'', 'UNKNOWN'],
        ['TRUE AND UNKNOWN', 'UNKNOWN'],
        ['FALSE AND UNKNOWN', 'FALSE'],
        ['TRUE OR UNKNOWN', 'TRUE'],
        ['NULL IS NULL', 'TRUE'],
      ],
    },
    {
      type: 'list',
      items: [
        '`COUNT(*)` đếm số dòng; `COUNT(cột)` chỉ đếm những dòng mà cột đó khác NULL.',
        '`SUM`, `AVG`, `MIN` và `MAX` bỏ qua NULL, và trả về NULL khi không có gì để tổng hợp. Hãy bọc chúng trong `COALESCE(…, 0)` khi bạn cần số 0.',
        '`NOT IN (subquery)` không trả về dòng nào nếu subquery có chứa NULL; nên dùng `NOT EXISTS`.',
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'LEFT JOIN bị WHERE vô hiệu hoá',
      text: 'Một điều kiện trên bảng bên phải mà đặt trong WHERE sẽ cho ra UNKNOWN với mọi dòng đệm NULL, nên những dòng ấy bị loại và LEFT JOIN hoạt động y như inner join. Hãy đặt điều kiện quyết định **dòng nào được khớp** vào mệnh đề ON, còn điều kiện quyết định **kết quả nào được giữ** vào WHERE.',
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Kiểm tra grain trước khi cộng',
      text: 'Trước khi tin một con số tổng, hãy so `COUNT(*)` của các dòng sau join với `COUNT(DISTINCT khoá)` của bảng có cột số mà bạn đang cộng. Nếu hai số khác nhau, hãy tổng hợp phía nhiều trước, trong một CTE hoặc subquery, về mỗi khoá một dòng, rồi mới join.',
    },
  ],
  check: [
    {
      question: 'Vì sao ORDER BY dùng được alias revenue, còn WHERE thì không?',
      options: [
        'Alias chỉ dùng được với số',
        'ORDER BY chạy sau khi SELECT đã tính xong alias; WHERE chạy trước SELECT',
        'WHERE chạy sau ORDER BY',
        'Đó là lỗi của đa số cơ sở dữ liệu',
      ],
      answer: 1,
      explanation: 'Về mặt logic, FROM, WHERE, GROUP BY và HAVING đều chạy trước SELECT, nên lúc đó alias chưa tồn tại. ORDER BY chạy sau SELECT nên tham chiếu được nó.',
    },
    {
      question: 'Một LEFT JOIN từ customers sang orders có `WHERE o.ordered_on >= \'2026-03-01\'`. Chuyện gì xảy ra với khách hàng không có đơn nào?',
      options: [
        'Họ xuất hiện một lần với các giá trị NULL',
        'Họ xuất hiện với số đếm bằng 0',
        'Họ bị loại, vì NULL >= một ngày cho ra UNKNOWN và WHERE chỉ giữ TRUE',
        'Câu query báo lỗi',
      ],
      answer: 2,
      explanation: 'LEFT JOIN giữ họ lại với NULL ở o.ordered_on, nhưng điều kiện WHERE cho ra UNKNOWN trên dòng đó, nên nó bị lọc bỏ. Hãy chuyển điều kiện vào mệnh đề ON để giữ họ lại.',
    },
    {
      question: 'Sau một LEFT JOIN, một khách hàng không có đơn nào có một dòng đệm NULL. COUNT(*) và COUNT(o.order_id) trả về gì cho họ?',
      options: ['0 và 0', '1 và 0', '1 và 1', 'NULL và 0'],
      answer: 1,
      explanation: 'COUNT(*) đếm chính dòng đó; COUNT(o.order_id) bỏ qua nó vì cột là NULL.',
    },
    {
      question: 'Bảng orders được join với shipments, và một đơn có thể có ba kiện hàng. SUM(o.amount) theo từng khách hàng sẽ làm gì?',
      options: [
        'Mỗi đơn chỉ được tính một lần, vì order_id là khoá chính',
        'Báo lỗi, vì amount bị lặp',
        'Mỗi đơn được tính một lần cho mỗi kiện hàng, làm doanh thu bị thổi phồng',
        'Bỏ qua những đơn có nhiều kiện hàng',
      ],
      answer: 2,
      explanation: 'Phép join cho ra mỗi kiện hàng một dòng và chép amount của đơn lên từng dòng. Hãy tổng hợp shipments về mỗi đơn một dòng trước khi join.',
    },
  ],
};
