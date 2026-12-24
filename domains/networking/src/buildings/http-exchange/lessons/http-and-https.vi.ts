import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    {
      type: 'p',
      text: 'HTTP là giao thức hỏi/đáp: client gửi một **request** (yêu cầu) và server trả về đúng một **response** (phản hồi). Trong HTTP/1.1, cả hai đều là văn bản thuần có cùng hình dạng: một dòng mở đầu, các header, một dòng trống và phần body tuỳ chọn.',
    },
    {
      type: 'code',
      title: 'GET https://shop.techverse.example/products/42',
      code: [
        'GET /products/42 HTTP/1.1',
        'Host: shop.techverse.example',
        'Accept: application/json',
        'Authorization: Bearer eyJhbGciOiJFUzI1NiJ9...',
        'User-Agent: curl/8.7.1',
        '',
        'HTTP/1.1 200 OK',
        'Content-Type: application/json; charset=utf-8',
        'Content-Length: 54',
        'Cache-Control: max-age=60',
        'Date: Wed, 23 Dec 2026 09:15:02 GMT',
        '',
        '{"id":42,"name":"Mechanical keyboard","price":1890000}',
      ].join('\n'),
    },
    {
      type: 'list',
      items: [
        '**Request line**: method (`GET`), target (`/products/42`) và phiên bản giao thức.',
        '**Status line**: phiên bản, một status code ba chữ số (`200`) và một cụm từ mô tả ngắn.',
        '**Header**: các dòng `Tên: giá trị` mang siêu dữ liệu về thông điệp. Một dòng trống kết thúc phần header.',
        '**Body**: phần nội dung tuỳ chọn nằm sau dòng trống. `Content-Length` và `Content-Type` cho biết kích thước và định dạng của nó.',
      ],
    },
    { type: 'heading', text: 'Method và status code' },
    {
      type: 'table',
      head: ['Method', 'Dùng để', 'Safe', 'Idempotent'],
      rows: [
        ['`GET`', 'Đọc một tài nguyên', 'có', 'có'],
        ['`HEAD`', 'Chỉ đọc phần header của một tài nguyên', 'có', 'có'],
        ['`POST`', 'Tạo mới hoặc kích hoạt một hành động', 'không', 'không'],
        ['`PUT`', 'Thay thế tài nguyên tại URL này', 'không', 'có'],
        ['`PATCH`', 'Sửa một phần của tài nguyên', 'không', 'không bảo đảm'],
        ['`DELETE`', 'Xoá một tài nguyên', 'không', 'có'],
      ],
    },
    {
      type: 'p',
      text: '**Safe** (an toàn) nghĩa là request chỉ đọc: client không yêu cầu thay đổi gì. **Idempotent** nghĩa là gửi hai lần thì server vẫn ở cùng trạng thái như khi gửi một lần. Điều này quyết định cái gì được phép retry. Sau một lần timeout, không ai biết server đã xử lý request hay chưa, nên client và proxy cứ thoải mái gửi lại `GET`, `PUT` và `DELETE`, nhưng gửi lại một `POST` có thể tạo ra đơn hàng thứ hai hoặc một lần thanh toán thứ hai.',
    },
    {
      type: 'table',
      head: ['Nhóm', 'Ý nghĩa', 'Những mã nên biết'],
      rows: [
        ['1xx', 'Thông tin: cứ tiếp tục', 'Hiếm gặp trong code ứng dụng. `101 Switching Protocols` mở đầu một kết nối WebSocket.'],
        ['2xx', 'Thành công', '`200 OK`; `201 Created` (một tài nguyên mới đã được tạo); `204 No Content` (xong, không có gì để trả về)'],
        ['3xx', 'Chuyển hướng: hãy tìm ở chỗ khác', '`301 Moved Permanently` (từ nay hãy dùng URL trong `Location`); `304 Not Modified` (bản bạn đang cache vẫn dùng được)'],
        [
          '4xx',
          'Lỗi phía client: vấn đề nằm ở chính request',
          '`400 Bad Request`; `401 Unauthorized` (chưa có thông tin xác thực hợp lệ); `403 Forbidden` (đã biết là ai, nhưng không được phép); `404 Not Found`; `429 Too Many Requests` (bị giới hạn tần suất, hãy gửi chậm lại)',
        ],
        [
          '5xx',
          'Lỗi phía server: request ổn, server thất bại',
          '`500 Internal Server Error` (ứng dụng gặp lỗi); `502 Bad Gateway` (proxy nhận phản hồi không hợp lệ từ server phía sau); `503 Service Unavailable` (quá tải hoặc đang bảo trì); `504 Gateway Timeout` (proxy chờ server phía sau rồi bỏ cuộc)',
        ],
      ],
    },
    { type: 'heading', text: 'Header và tính phi trạng thái' },
    {
      type: 'terms',
      items: [
        {
          term: 'Host',
          definition: 'Trang mà request muốn gửi tới. Một địa chỉ IP thường phục vụ nhiều tên miền, và đây là cách server phân biệt chúng. Bắt buộc trong HTTP/1.1.',
        },
        {
          term: 'Content-Type',
          definition: 'Định dạng của body, ví dụ `application/json` hoặc `text/html; charset=utf-8`. Thiếu nó, bên nhận phải đoán.',
        },
        { term: 'Cache-Control', definition: 'Ai được lưu response và trong bao lâu: `max-age=60`, `private`, `no-store`.' },
        { term: 'Authorization', definition: 'Thông tin xác thực của bên gọi, ví dụ một bearer token. Được gửi lại trong mọi request.' },
      ],
    },
    {
      type: 'p',
      text: 'HTTP là giao thức **stateless** (phi trạng thái): mỗi request phải mang theo mọi thứ server cần để trả lời, vì bản thân giao thức không nhớ gì từ request này sang request khác. "Đã đăng nhập" chỉ có nghĩa là mỗi request đều kèm một cookie hoặc header `Authorization`. Nhờ vậy load balancer mới có thể giao bất kỳ request nào cho bất kỳ server nào.',
    },
    { type: 'heading', text: 'Trước khi byte đầu tiên được gửi' },
    {
      type: 'list',
      ordered: true,
      items: [
        '**DNS**: phân giải `shop.techverse.example` thành `198.51.100.80`.',
        '**TCP**: bắt tay ba bước với port `443`. Một lượt đi về.',
        '**TLS**: handshake, kiểm tra chứng chỉ, thống nhất khoá chung. Thêm một lượt đi về nữa với TLS 1.3.',
        '**HTTP**: đến lúc này request mới được gửi đi, đã mã hoá. Nếu một bước trước đó thất bại, request không bao giờ rời khỏi client.',
      ],
    },
    {
      type: 'stack',
      title: 'Một request HTTPS trên đường truyền: mỗi tầng chở tầng kế tiếp làm payload của nó',
      layers: [
        { label: 'Ethernet', detail: 'MAC của laptop → MAC của gateway, được thay ở mỗi chặng', tone: 'muted' },
        { label: 'IP', detail: '192.168.10.20 → 198.51.100.80, định tuyến qua từng chặng', tone: 'accent' },
        { label: 'TCP', detail: 'Port 51514 → 443, số thứ tự, truyền lại', tone: 'accent' },
        { label: 'TLS', detail: 'Mã hoá và xác thực các byte HTTP', tone: 'good' },
        { label: 'HTTP', detail: 'GET /products/42, header, body: phần mà code của bạn nhìn thấy', tone: 'primary' },
      ],
    },
    {
      type: 'p',
      text: '**HTTPS chính là HTTP gửi qua một kết nối TLS.** Method, header và status code không thay đổi. TLS thêm vào ba điều: **tính bí mật** (path, header, cookie và body đều được mã hoá), **tính toàn vẹn** (không ai trên đường đi sửa được một byte mà không bị phát hiện) và **danh tính server** (chứng chỉ chứng minh bạn đang nói chuyện với đúng `shop.techverse.example`).',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Những gì HTTPS không che giấu',
      text: 'Người quan sát trên mạng vẫn thấy địa chỉ IP và port đích, lượng dữ liệu trao đổi và thời điểm trao đổi, và thường thấy cả hostname: nó đi dưới dạng không mã hoá trong trường **SNI** của TLS ClientHello, và trong truy vấn DNS trước đó.',
    },
    {
      type: 'list',
      items: [
        '**HTTP/1.1**: thông điệp dạng văn bản, mỗi kết nối xử lý một request tại một thời điểm. **Keep-alive** dùng lại kết nối TCP cho request kế tiếp thay vì tốn thêm một lần bắt tay, và trình duyệt mở vài kết nối song song.',
        '**HTTP/2**: frame nhị phân và **multiplexing**: nhiều request và response đan xen thành các stream trên một kết nối TCP duy nhất. Một segment TCP bị mất vẫn làm mọi stream phải đứng chờ.',
        '**HTTP/3**: vẫn ngữ nghĩa ấy nhưng chạy trên **QUIC**, vốn dùng UDP và tích hợp sẵn TLS 1.3. Các stream được chuyển độc lập, nên một gói bị mất chỉ làm chậm stream của chính nó.',
      ],
    },
  ],
  check: [
    {
      question: 'Client gửi POST /orders và kết nối timeout trước khi có response. Vì sao tự động retry ở đây lại rủi ro, trong khi retry PUT /orders/42 thì không?',
      options: [
        'Request POST không thể gửi hai lần trên cùng một kết nối TCP',
        'Timeout luôn có nghĩa là server đã từ chối request',
        'POST không idempotent: có thể server đã xử lý request đầu tiên, nên retry có thể tạo ra đơn hàng thứ hai',
        'Request PUT không bao giờ được xử lý cho đến khi client xác nhận',
      ],
      answer: 2,
      explanation: 'Timeout không cho biết server đã xử lý hay chưa. Gửi lại một request idempotent như PUT thì kết quả cuối cùng vẫn như nhau, còn gửi lại POST có thể thực hiện hành động hai lần. Đó là lý do các API thanh toán yêu cầu idempotency key.',
    },
    {
      question: 'Người dùng nhận 504 Gateway Timeout từ load balancer đứng trước api.techverse.example. Nên kiểm tra ở đâu trước?',
      options: [
        'Các server ứng dụng phía sau load balancer: chúng đã không trả lời kịp',
        'Các record DNS của tên miền',
        'Cache trình duyệt của người dùng',
        'Định dạng request: client đã gửi nội dung sai cú pháp',
      ],
      answer: 0,
      explanation: 'Mã 504 do một proxy tạo ra: proxy vẫn sống và tới được, nhưng đã chờ server phía sau rồi bỏ cuộc. DNS, TCP và TLS tới load balancer đều đã hoạt động, còn request sai cú pháp thì phải là 4xx. Phần chậm hoặc không tới được nằm ở upstream.',
    },
    {
      question: 'Ai đó dùng chung Wi-Fi quán cà phê bắt được lưu lượng HTTPS của bạn tới shop.techverse.example. Họ biết được gì?',
      options: [
        'Tất cả: HTTPS chỉ bảo vệ mật khẩu',
        'Toàn bộ URL, nhưng không thấy cookie và body',
        'Không gì cả, kể cả việc bạn kết nối tới server nào',
        'Địa chỉ IP đích và thường cả hostname, nhưng không thấy path, header, cookie hay body',
      ],
      answer: 3,
      explanation: 'TLS mã hoá toàn bộ thông điệp HTTP, kể cả path và mọi header. Header IP và TCP phải đọc được thì gói tin mới được chuyển đi, còn hostname thường xuất hiện ở dạng không mã hoá trong trường SNI của ClientHello.',
    },
    {
      question: 'Trình duyệt báo lỗi chứng chỉ khi mở https://shop.techverse.example. Tại thời điểm đó, những bước nào của request đã thành công?',
      options: [
        'Không bước nào: lỗi chứng chỉ nghĩa là không tìm thấy server',
        'Phân giải DNS và bắt tay TCP; request HTTP chưa hề được gửi',
        'DNS, TCP, TLS và request HTTP; chỉ có response bị chặn',
        'Chỉ có phân giải DNS',
      ],
      answer: 1,
      explanation: 'Các bước diễn ra theo thứ tự: DNS, rồi TCP, rồi TLS, rồi HTTP. Chứng chỉ được kiểm tra trong TLS handshake, vậy tên đã được phân giải và kết nối TCP đã mở. Vì TLS thất bại, trình duyệt không bao giờ gửi request HTTP.',
    },
  ],
};
