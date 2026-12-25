import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'API là lời hứa với những đoạn code bạn không sửa được' },
    {
      type: 'p',
      text: 'Bài đầu tiên của toà nhà này đi theo một request qua handler. Bài này nói về lời hứa mà handler đưa ra. Khi một ứng dụng di động, một đối tác hay một đội khác bắt đầu gọi endpoint của bạn, mọi chi tiết họ quan sát được đều thành một phần của **hợp đồng** (contract): URL, mã trạng thái, tên một trường, thứ tự của danh sách, và chuyện gì xảy ra khi cùng một request đến hai lần. Bạn có thể deploy server mười lần một ngày. Bạn không thể deploy lại ứng dụng trên chiếc điện thoại cập nhật lần cuối hồi tháng Ba. Vì thế câu hỏi khó không nằm ở luồng chạy suôn sẻ của hôm nay, mà ở những câu trả lời thất lạc, những danh sách cứ dài ra và những thay đổi không được phép làm hỏng ai.',
    },
    { type: 'heading', text: 'Tài nguyên, phương thức và mã trạng thái' },
    {
      type: 'p',
      text: 'Trong API kiểu REST, URL gọi tên một **sự vật** còn phương thức cho biết làm gì với nó: `GET /v1/orders/ord-7301`, chứ không phải `POST /getOrder`. Tập hợp dùng danh từ số nhiều, và tài nguyên con như `/v1/orders/ord-7301/refunds` diễn tả quan hệ sở hữu. Với một hành động không đơn thuần là tạo, thay thế hay xoá, hãy mô hình hoá kết quả của nó: một lần hoàn tiền là thứ bạn `POST` lên, có id và trạng thái để đọc lại sau. `PATCH` sửa một phần tài nguyên. Theo định nghĩa nó không idempotent, vì một bản vá có thể nói "cộng thêm 1". Mã trạng thái là dành cho máy. Client, proxy, thư viện retry và dashboard hành động theo nó mà không đọc body, nên đừng bao giờ trả `200` với một lỗi nằm bên trong.',
    },
    {
      type: 'table',
      head: ['Tình huống', 'Mã trạng thái', 'Bên gọi nên làm gì'],
      rows: [
        ['Đã tạo', '`201` kèm header `Location`', 'Đi tiếp'],
        ['Đã nhận, việc còn chạy nền', '`202` kèm một URL để hỏi thăm', 'Hỏi URL đó sau'],
        ['Đầu vào sai định dạng hoặc không hợp lệ', '`400`, hoặc `422` khi đọc được nhưng phạm quy tắc', 'Sửa request; gửi lại không giúp gì'],
        ['Thiếu hoặc sai thông tin xác thực / biết là ai nhưng không được phép', '`401` / `403`', 'Đăng nhập lại / dừng'],
        ['Xung đột với trạng thái hiện tại', '`409`, hoặc `412` khi điều kiện `If-Match` không thoả', 'Đọc lại tài nguyên rồi quyết định'],
        ['Quá nhiều request', '`429` kèm `Retry-After`', 'Chờ rồi gửi lại'],
        ['Server hoặc hệ thống phía sau hỏng', '`500`, `502`, `503`, `504`', 'Gửi lại có backoff, nhưng chỉ khi lặp lại là an toàn'],
      ],
    },
    { type: 'heading', text: 'Một khuôn cho mọi lỗi' },
    {
      type: 'p',
      text: 'RFC 9457 (thay cho RFC 7807) định nghĩa **problem details**: một object JSON nhỏ với media type `application/problem+json`. `type` là một URI định danh loại vấn đề, và là thành viên duy nhất mà chương trình nên dựa vào để rẽ nhánh. `title` là dòng chữ ngắn cho loại đó, `status` lặp lại mã HTTP, `detail` giải thích riêng lần xảy ra này, còn `instance` định danh nó. Bạn được phép thêm thành viên của riêng mình, ví dụ danh sách các trường không hợp lệ. Dù chọn khuôn nào, hãy dùng đúng một khuôn ở mọi nơi, kể cả cho lỗi do gateway sinh ra.',
    },
    {
      type: 'code',
      title: 'Một lỗi kiểm tra đầu vào dưới dạng problem details',
      code: `$ curl -si https://api.shop.example/v1/orders -H 'Content-Type: application/json' -d '{"sku":"MUG-1","quantity":0}'
HTTP/2 422
content-type: application/problem+json

{
  "type": "https://api.shop.example/problems/invalid-order",
  "title": "The order is not valid",
  "status": 422,
  "detail": "quantity must be at least 1",
  "instance": "/v1/orders/requests/req-5f21",
  "errors": [{ "field": "quantity", "rule": "min", "value": 0 }]
}`,
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Đừng để lộ, và đừng dò chữ',
      text: 'Một stack trace hay lỗi SQL trong `detail` giúp kẻ tấn công nhiều hơn giúp client; hãy ghi nó vào log theo request id và chỉ trả về id. Ở chiều ngược lại, client nào dò tìm một từ trong `detail` sẽ hỏng vào ngày có người sửa lại câu chữ. Hãy viết tài liệu cho `type` và chỉ hứa đúng thứ đó.',
    },
    { type: 'heading', text: 'Chia trang: offset và cursor' },
    {
      type: 'p',
      text: 'Danh sách không giới hạn vẫn chạy ổn cho tới vị khách đầu tiên có 200.000 đơn hàng. Cách giới hạn dễ nghĩ tới nhất là **offset**: `?page=7&limit=100` trở thành `LIMIT 100 OFFSET 600`. Nó có hai khuyết điểm. Cơ sở dữ liệu phải tạo ra rồi vứt bỏ 600 dòng đứng trước, nên trang 5.000 tốn công gấp hàng nghìn lần trang 1. Và offset đếm từ một điểm đầu luôn dịch chuyển: khi có đơn mới lên đầu danh sách giữa hai request, mọi dòng lùi xuống một bậc và dòng cuối của trang 1 quay lại làm dòng đầu của trang 2. Khi một dòng phía trên bị xoá, có một dòng không bao giờ được cho ai xem.',
    },
    {
      type: 'p',
      text: '**Cursor** (còn gọi là keyset) nói rõ tiếp tục từ đâu thay vì bỏ qua bao nhiêu dòng: "sau dòng có khoá sắp xếp này". Dòng mới ở đầu danh sách không còn ảnh hưởng, và khi có index phù hợp thì trang nào cũng tốn như nhau. Khoá sắp xếp phải **duy nhất**. Nếu 45 đơn nhập hàng loạt có chung `created_at` và một trang kết thúc ngay giữa nhóm đó, `created_at < last` nhảy qua vĩnh viễn phần còn lại của nhóm, còn `<=` lại giao lần nữa những đơn đầu nhóm. Hãy thêm primary key để phân định khi trùng, và so sánh cả hai cột cùng lúc.',
    },
    {
      type: 'code',
      title: 'Chia trang kiểu keyset có cột phân định',
      code: `-- Trang 1
SELECT id, created_at, total_cents FROM orders WHERE partner_id = 7
ORDER BY created_at DESC, id DESC LIMIT 101;              -- nhiều hơn một trang một dòng: còn trang sau không?

-- Trang sau: phép so sánh theo dòng xét created_at trước, chỉ xét id khi trùng
SELECT id, created_at, total_cents FROM orders
WHERE partner_id = 7 AND (created_at, id) < ('2026-12-21T09:14:07Z', 'ord-7301')
ORDER BY created_at DESC, id DESC LIMIT 101;

GET /v1/orders?limit=100&after=eyJjIjoiMjAyNi0xMi0yMVQwOToxNDowN1oiLCJpIjoib3JkLTczMDEifQ
{ "data": [ … ], "next": "/v1/orders?limit=100&after=eyJjIjoi…" }`,
    },
    {
      type: 'table',
      head: ['', 'Offset', 'Cursor'],
      rows: [
        ['Có dòng thêm hoặc xoá khi client đang lật trang', 'Dòng bị lặp hoặc biến mất', 'Không ảnh hưởng tới các dòng đã có trong danh sách'],
        ['Chi phí của trang ở sâu', 'Tăng theo độ sâu', 'Không đổi, nếu có index trên khoá sắp xếp'],
        ['Nhảy thẳng tới trang 37', 'Được', 'Không, chỉ có trang sau (và trang trước, khi đảo phép so sánh)'],
        ['Hợp với', 'Bảng quản trị nhỏ, kết quả tìm kiếm chẳng ai lật sâu', 'Feed, export, đồng bộ, mọi thứ mà chương trình đi tới tận cuối'],
      ],
    },
    {
      type: 'p',
      text: 'Hãy để cursor **không đọc được từ bên ngoài** (đã mã hoá thành chuỗi, và tài liệu ghi rõ "đừng tự tạo") để bạn còn đổi được nội dung bên trong. Đặt trần cho `limit` ở phía server. Nghĩ kỹ trước khi hứa trả `total` chính xác ở mỗi trang: phép đếm phải ghé qua mọi dòng khớp điều kiện, ở mỗi request. Cursor theo `created_at` cũng không phải là luồng thay đổi. Đơn hàng bị sửa sau khi đã giao sẽ không quay lại, và một transaction commit muộn có thể xuất hiện ở phía sau cursor. Để đồng bộ dữ liệu, hãy cung cấp sự kiện hoặc một dãy thay đổi có thứ tự.',
    },
    { type: 'heading', text: 'Idempotency key: để POST gửi lại được an toàn' },
    {
      type: 'p',
      text: 'Timeout không cho client biết điều gì đã xảy ra: có thể request bị mất, cũng có thể chỉ câu trả lời bị mất. Với `GET`, `PUT` và `DELETE`, client cứ việc gửi lại. Với một `POST` trừ tiền thẻ thì không, trừ khi hợp đồng có hỗ trợ. Client sinh một **idempotency key** ngẫu nhiên cho thao tác và gửi nó kèm mọi lần thử. Server lưu key cùng kết quả, và trả lời lần gửi lại từ nơi đã lưu. Tên header `Idempotency-Key` được dùng rộng rãi trong các API thanh toán. Có một bản thảo IETF mô tả nó, và vào thời điểm viết bài này nó vẫn là bản thảo.',
    },
    {
      type: 'sequence',
      title: 'Câu trả lời bị mất, key cứu nguy',
      actors: ['Client', 'API', 'Cơ sở dữ liệu', 'Nhà cung cấp thẻ'],
      messages: [
        { from: 0, to: 1, label: 'POST /v1/payments', note: 'Idempotency-Key: 4f1c…' },
        { from: 1, to: 2, label: 'INSERT key … ON CONFLICT DO NOTHING', note: '1 dòng: của tôi' },
        { from: 1, to: 3, label: 'trừ $49.90' },
        { from: 3, to: 1, label: 'ch_8a5e' },
        { from: 1, to: 2, label: 'lưu 201 + body dưới key đó' },
        { from: 1, to: 0, label: '201 Created', note: 'thất lạc trên đường' },
        { from: 0, to: 1, label: 'POST /v1/payments', note: 'cùng key' },
        { from: 1, to: 2, label: 'INSERT key … ON CONFLICT DO NOTHING', note: '0 dòng: gửi lại' },
        { from: 1, to: 0, label: '201 Created', note: 'câu trả lời đã lưu' },
      ],
    },
    {
      type: 'list',
      items: [
        '**Key thuộc về ý định.** Hãy tạo nó khi người dùng bắt đầu checkout và giữ nó cùng checkout. Key tạo bên trong hàm gửi request sẽ đổi sau mỗi lần thử và chẳng bảo vệ được gì.',
        '**Giành key một cách nguyên tử.** `SELECT` rồi mới `INSERT` sẽ để hai lần thử đồng thời cùng thấy trống. Hãy để ràng buộc unique quyết định ai đến trước.',
        '**Trả lời cả những ca khó xử.** Bản thảo gợi ý `400` khi thiếu key bắt buộc, `409` khi request đầu còn đang chạy, và `422` khi key quay lại với body khác. Hãy lưu dấu vân tay của body để phân biệt được.',
        '**Giới hạn phạm vi và tuổi thọ.** Lưu key theo từng tài khoản, và giữ lâu hơn thời gian mọi client còn thử lại, thường là một ngày trở lên.',
        '**Chuyển tiếp nó.** Nếu server sập sau khi trừ tiền mà chưa kịp lưu câu trả lời, chỉ nhà cung cấp mới nhận ra lần gửi lại. Hãy gửi cho họ một key suy ra từ key của bạn.',
      ],
    },
    { type: 'heading', text: 'Đổi hợp đồng mà không phá vỡ nó' },
    {
      type: 'table',
      head: ['Thay đổi', 'Client hiện có còn an toàn?', 'Vì sao'],
      rows: [
        ['Thêm trường tuỳ chọn trong request, hoặc thêm trường trong response', 'Có, nếu client bỏ qua thứ nó không biết', 'Hãy ghi điều đó vào tài liệu ngay từ ngày đầu'],
        ['Thêm giá trị mới cho một enum trong response', 'Thường là không', 'Client khắt khe sẽ lỗi khi gặp giá trị lạ; hãy ghi rõ là có thể có thêm giá trị'],
        ['Đổi tên hay bỏ một trường, đổi kiểu hoặc đơn vị', 'Không', 'Thêm trường mới, điền cả hai, bỏ trường cũ sau thời gian chuyển đổi'],
        ['Biến trường tuỳ chọn thành bắt buộc, hoặc siết kiểm tra đầu vào', 'Không', 'Request trước đây chạy được nay bị từ chối'],
        ['Đổi thứ tự sắp xếp hay cỡ trang mặc định', 'Không', 'Nó quan sát được, nên đã có người dựa vào'],
      ],
    },
    {
      type: 'p',
      text: 'Phần lớn thay đổi có thể là phép thêm, và khi đó bạn không cần phiên bản nào cả. Với phần còn lại, hãy đặt số phiên bản chính ở chỗ ai cũng thấy, trong đường dẫn (`/v1/`) hoặc trong header, và chạy song song cả hai phiên bản. Đường dẫn dễ định tuyến, dễ ghi log và dễ thử trong trình duyệt; header thì giữ URL ổn định. Hãy báo trước ngày kết thúc bằng hai response header `Deprecation` và `Sunset`, đo xem ai còn gọi phiên bản cũ, rồi nói chuyện với họ. Một phiên bản còn tốn chi phí chừng nào người gọi cuối cùng còn đó, nên hãy hiếm khi tạo phiên bản mới.',
    },
    { type: 'heading', text: 'gRPC và Protocol Buffers' },
    {
      type: 'p',
      text: '**gRPC** bắt đầu từ hợp đồng. Tệp `.proto` khai báo message và service, và một trình biên dịch sinh ra client cùng server có kiểu cho từng ngôn ngữ. Message đi trên HTTP/2 ở định dạng nhị phân **Protocol Buffers**. Trên đường truyền, một trường được nhận diện bằng **số**, không phải bằng tên: trước mỗi giá trị là một tag chứa `(số trường << 3) | wire type`. Đơn hàng dưới đây chiếm 15 byte, so với 52 byte khi viết bằng JSON.',
    },
    {
      type: 'code',
      title: 'orders.proto, và một message trên đường truyền',
      code: `syntax = "proto3";
package shop.orders.v1;

service Orders {
  rpc GetOrder(GetOrderRequest) returns (Order);              // unary
  rpc WatchOrder(GetOrderRequest) returns (stream Order);     // server streaming
  rpc ImportOrders(stream Order) returns (ImportSummary);     // client streaming
  rpc SyncStock(stream StockChange) returns (stream StockAck);// bidirectional streaming
}

message Order {
  string id = 1;
  OrderStatus status = 2;
  int64 total_cents = 3;
  reserved 4;                  // trước đây: string coupon_code
  reserved "coupon_code";
}

0a 08 6f 72 64 2d 37 33 30 31   trường 1, độ dài 8, "ord-7301"
10 02                           trường 2, varint 2 (ORDER_STATUS_PAID)
18 fe 26                        trường 3, varint 4990`,
    },
    {
      type: 'list',
      items: [
        '**Đổi tên trường là an toàn trên đường truyền, đổi số thì không.** Tên lại trở nên quan trọng nếu bạn dùng cả dạng JSON.',
        '**Không bao giờ dùng lại một số.** Client cũ còn gửi `coupon_code` ở trường 4 sẽ đổ nó vào trường 4 mới của bạn. Hãy đánh dấu số và tên đã xoá là `reserved`.',
        '**Trường lạ được giữ lại**, nên một service cũ đứng giữa có thể chuyển tiếp message có trường mới mà không làm mất nó, miễn là nó không dựng lại message theo từng trường.',
        '**Vắng mặt và bằng 0 trông giống nhau** với kiểu vô hướng thường của proto3. Nếu "chưa đặt" có nghĩa khác 0, hãy khai báo trường là `optional`. Mở đầu mỗi enum bằng một giá trị `UNSPECIFIED = 0`.',
        'Số từ 1 tới 15 chỉ cần tag một byte, nên hãy dành chúng cho các trường luôn có mặt. Dải 19.000 tới 19.999 được giữ cho chính Protocol Buffers.',
      ],
    },
    {
      type: 'p',
      text: '**Deadline** (hạn chót) là một phần của mỗi lời gọi gRPC, và mặc định thì không có: client không đặt hạn có thể chờ mãi mãi. Hãy luôn đặt một hạn. Khi quá hạn, client nhận `DEADLINE_EXCEEDED` và lời gọi ở phía server bị huỷ, nhưng code của bạn phải nhận ra việc huỷ và tự dừng công việc của mình. Hãy truyền khoảng thời gian còn lại cho các lời gọi mà bạn thực hiện tiếp; trong Go, bạn làm vậy bằng cách truyền `context`. Cũng như `504`, quá hạn không cho biết việc đã được làm hay chưa, nên idempotency ở đây quan trọng không kém. Lỗi có bộ mã riêng, như `INVALID_ARGUMENT`, `NOT_FOUND`, `RESOURCE_EXHAUSTED` và `UNAVAILABLE`; mã cuối là mã thường gửi lại được an toàn.',
    },
    {
      type: 'code',
      title: 'Một lời gọi với deadline 200 ms',
      code: `$ grpcurl -plaintext -max-time 0.2 -d '{"id":"ord-7301"}' orders.internal.example:50051 shop.orders.v1.Orders/GetOrder
ERROR:
  Code: DeadlineExceeded
  Message: context deadline exceeded`,
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Một kết nối, một pod bận rộn',
      text: 'gRPC giữ một kết nối HTTP/2 duy nhất và gửi mọi lời gọi qua đó. Load balancer làm việc theo kết nối (Service thường của Kubernetes là như vậy) sẽ dồn tất cả vào cùng một pod, dù bạn thêm bao nhiêu pod. Hãy cân bằng theo từng request bằng một proxy hiểu HTTP/2, hoặc để client tự cân bằng qua headless Service. Giới hạn mặc định cho một message nhận vào là 4 MB, nên ở đây cũng cần chia trang hoặc stream các kết quả lớn.',
    },
    { type: 'heading', text: 'Khi nào dùng cái nào?' },
    {
      type: 'table',
      head: ['', 'REST với JSON', 'gRPC'],
      rows: [
        ['Bên gọi', 'Trình duyệt, đối tác, bất cứ ai có `curl`', 'Các service của chính bạn; trình duyệt cần gRPC-Web và một proxy'],
        ['Hợp đồng', 'Viết bên cạnh code (OpenAPI), nên hãy kiểm tra trong CI', 'Tệp `.proto` là nguồn của cả hai phía'],
        ['Cache', 'Cache HTTP và CDN hiểu được', 'Không có sẵn'],
        ['Streaming', 'Làm được với server-sent events hoặc WebSocket', 'Bốn kiểu gọi, nằm ngay trong hợp đồng'],
        ['Gỡ lỗi', 'Đọc được ngay trên đường truyền', 'Cần schema và công cụ như `grpcurl`'],
      ],
    },
    {
      type: 'p',
      text: 'Cách sắp xếp thường gặp là REST ở rìa hệ thống và gRPC giữa các service. Kích thước message hiếm khi là lý do để chọn; client sinh sẵn, deadline và stream mới là lý do. Nếu một đội sở hữu cả hai phía và lưu lượng nhỏ, một API JSON có tài liệu tốt sẽ ít máy móc hơn.',
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Toà nhà này giản lược chỗ nào',
      text: 'Trong phần mô phỏng và thử thách, việc giành key và lưu câu trả lời luôn thành công, và thẻ luôn được chấp nhận. API thanh toán thật còn phải quyết định lưu gì khi nhà cung cấp từ chối, và dọn các key có request chết giữa chừng. Bài lab đếm số dòng thay vì đo thời gian, và coi mọi đơn hàng có cùng kích thước.',
    },
  ],
  check: [
    {
      question: 'Một đối tác lật trang qua `GET /orders?page=N`, mới nhất trước, trong khi đơn mới vẫn liên tục đến. Đối tác sẽ nhận thấy gì?',
      options: ['API trả 409 cho tới khi danh sách ổn định', 'Có đơn đến hai lần, vì mỗi lần thêm mới đẩy các dòng phía sau xuống', 'Không gì cả: cơ sở dữ liệu giữ một snapshot chung cho mọi trang', 'Đơn mới thế chỗ đơn cũ ở trang 1, và đối tác mất đúng những đơn đó'],
      answer: 1,
      explanation: 'Mỗi request là một câu truy vấn mới, và offset của nó đếm từ đầu danh sách hiện tại. Một dòng thêm ở đầu đẩy dòng cuối của trang này sang trang kế. Cursor tiếp tục từ một dòng cụ thể, nên phần đầu có dài thêm cũng không sao.',
    },
    {
      question: 'Danh sách được sắp theo `created_at DESC`, và trang sau là `WHERE created_at < :last`. Một đợt nhập hằng đêm ghi 45 dòng cùng một timestamp. Sai ở đâu?',
      options: ['Không sai, miễn là có index trên `created_at`', 'Phép so sánh phải là `<=`, khi đó không mất gì và không lặp gì', 'Nếu một trang kết thúc giữa 45 dòng ấy, phần còn lại không bao giờ được giao; hãy sắp xếp và so sánh theo `(created_at, id)`', 'Cursor phải được mã hoá bí mật'],
      answer: 2,
      explanation: 'Cursor không phân biệt được 45 dòng đó. So sánh chặt nhảy qua phần còn lại của nhóm; so sánh tính cả thì lặp lại phần đầu, và mắc kẹt khi nhóm dài bằng một trang. Một cột phân định duy nhất làm cho vị trí trở nên chính xác.',
    },
    {
      question: 'Một ứng dụng gửi `Idempotency-Key: <UUID mới>` từ bên trong hàm retry, và khách bị trừ tiền hai lần. Thay đổi nào là đúng?',
      options: ['Tạo key khi checkout bắt đầu và dùng lại cho mọi lần thử', 'Rút ngắn thời gian server giữ key', 'Trả 422 cho request gửi lại', 'Dùng hash của body làm key'],
      answer: 0,
      explanation: 'Với key mới ở mỗi lần thử, server chỉ thấy các thao tác mới. Key phải là tên cho ý định của khách. Hash của body còn gộp luôn hai lần mua giống nhau mà cả hai đều là chủ ý.',
    },
    {
      question: 'Bạn bỏ trường 4 (`string coupon_code`) khỏi một message Protocol Buffers. Sau đó đồng nghiệp muốn thêm `string gift_note`. Schema nên trông thế nào?',
      options: ['`gift_note = 4`, vì số đó đã trống trở lại', '`gift_note = 4`, kèm một phiên bản package mới', 'Đánh số lại các trường còn lại cho khỏi thủng', '`reserved 4;`, và `gift_note` nhận một số chưa từng dùng'],
      answer: 3,
      explanation: 'Số chính là danh tính của trường trên đường truyền. Client cũ vẫn gửi mã giảm giá ở trường 4, và nó sẽ bị đọc thành lời nhắn quà tặng. Cả hai đều là chuỗi, nên thậm chí không có lỗi nào được báo.',
    },
  ],
};
