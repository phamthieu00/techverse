import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Phía bên kia của bến' },
    {
      type: 'p',
      text: 'Bài đầu tiên của toà nhà này nhìn MCP từ phía host: server nào được cập bến, và tin chúng tới mức nào. Giờ bạn là người xây server, và nó ở xa: nhiều người dùng, host của người khác, một API thật phía sau. Hai người đọc sẽ đánh giá công việc của bạn. Một **mô hình** đọc tên tool, mô tả, kết quả và lỗi của bạn, cùng `instructions` của server nếu host chuyển tới, và hầu như không có gì khác để dựa vào. Một **người đánh giá bảo mật** xem bạn nhận token nào và đưa dữ liệu của ai ra ngoài. Mọi tên gọi và quy tắc dưới đây theo phiên bản 2026-07-28 của đặc tả.',
    },
    { type: 'heading', text: 'Ít tool, chia theo công việc' },
    {
      type: 'p',
      text: 'Cách nhanh nhất để có một server là sinh ra mỗi endpoint của API một tool. Đó cũng là lỗi phổ biến nhất. API được chia cho lập trình viên, những người đọc tài liệu một lần rồi ghép các lời gọi trong code. Trừ khi host chỉ nạp định nghĩa lúc cần, mô hình đọc lại mọi định nghĩa ở từng yêu cầu, và lần nào cũng phải đoán cách ghép. Bốn mươi định nghĩa tốn hàng nghìn token trước khi người dùng nói câu nào, và khi ba tool nghe na ná nhau thì sớm muộn cũng có lúc gọi nhầm.',
    },
    {
      type: 'table',
      head: ['Quyết định', 'Yếu', 'Tốt hơn'],
      rows: [
        ['Cách chia', '`patch_order`, `create_refund`, `create_shipment_event`', '`orders_cancel`, làm cả ba việc theo đúng thứ tự'],
        ['Tên', '`cancel`', '`orders_cancel`: tiền tố giúp phân biệt với tool của server khác'],
        ['Mô tả', '“Huỷ một đơn hàng.”', '“Huỷ một đơn chưa giao đi. Bắt đầu hoàn tiền. Không thể hoàn tác. Với đơn đã giao, dùng orders_start_return.”'],
        ['Tham số', '`user: string`', '`customer_id: string`, kèm pattern và một ví dụ'],
        ['Tầm với', '`call_api(method, path, body)`', 'không có tool như vậy: một lần phê duyệt sẽ bao trùm mọi thứ, và không schema nào kiểm tra được nó'],
      ],
    },
    {
      type: 'code',
      title: 'Một tool trong tools/list',
      code: `{
  "name": "orders_list_open",
  "title": "Open orders",
  "description": "List the open orders of the signed-in customer, newest first. Returns at most 100 per call. If next_cursor is present, call again with it to get the rest.",
  "inputSchema": {
    "type": "object",
    "properties": {
      "cursor": { "type": "string", "description": "next_cursor of the previous result" }
    },
    "additionalProperties": false
  },
  "outputSchema": {
    "type": "object",
    "properties": {
      "orders": { "type": "array", "items": {
        "type": "object",
        "properties": {
          "id": { "type": "string" }, "placed_on": { "type": "string" },
          "status": { "type": "string" }, "total_cents": { "type": "integer" } },
        "required": ["id", "placed_on", "status", "total_cents"] } },
      "next_cursor": { "type": "string" }
    },
    "required": ["orders"]
  },
  "annotations": { "readOnlyHint": true, "openWorldHint": false }
}`,
    },
    { type: 'heading', text: 'Kết quả cho một người đọc có ngân sách' },
    {
      type: 'p',
      text: '`outputSchema` là một lời hứa: đã khai báo thì server **phải** trả về `structuredContent` khớp với nó, và client nên kiểm tra điều đó. Với các client cũ, đặc tả đề nghị đặt cùng JSON đó vào cả một khối text. Schema còn buộc bạn trả lời một câu hỏi hữu ích: ai cần những trường nào? Hãy trả về tên và ngày tháng, chỉ giữ các id nội bộ mà lời gọi sau cần tới, và để phần còn lại ở server. Nếu người dùng muốn tổng tiền, hãy để server cộng. Mô hình cộng 240 con số rất kém, và dòng nào cũng phải trả tiền.',
    },
    {
      type: 'list',
      items: [
        '**Host giới hạn kết quả dài.** Có host cắt bớt. Ví dụ Claude Code mặc định lưu kết quả văn bản dài hơn 50.000 ký tự hoặc 25.000 token vào một file, và lúc đầu mô hình chỉ thấy đường dẫn. Kích thước trang của bạn nên thấp hơn hẳn mức mà các host của người dùng cho phép.',
        '**Tool tự phân trang kết quả của mình.** `cursor` và `nextCursor` của giao thức dành cho các method liệt kê, như `tools/list` và `resources/list`. Với các dòng dữ liệu của một tool, bạn tự định nghĩa tham số cursor, như ở trên.',
        '**Hãy nói rõ khi còn thiếu.** “Đang hiện 100 trên 240, truyền next_cursor để lấy thêm” giúp mô hình không trình bày một phần như thể là tất cả.',
        '**Trạng thái cần một handle.** Giao thức không giữ phiên nào. Một giỏ hàng hay một bản xuất có id để lời gọi sau truyền lại. Id đó là một cái tên, không phải một quyền: ở mỗi lời gọi hãy kiểm tra nó thuộc về người dùng này, và cho nó hết hạn.',
      ],
    },
    { type: 'heading', text: 'Lỗi cho mô hình biết phải làm gì' },
    {
      type: 'p',
      text: 'Một lời gọi thất bại là chuyện bình thường, và câu chữ của lỗi quyết định chuyện gì xảy ra tiếp theo. Hãy báo nó như một kết quả với `isError: true`, như bài đầu tiên đã giải thích, và viết ba điều: sai ở đâu, thế nào thì được chấp nhận, và tìm ở đâu. “Có lỗi xảy ra, vui lòng thử lại” nhận được đúng thứ nó yêu cầu: vẫn lời gọi đó, thêm một lần nữa. Thái cực ngược lại, chuyển nguyên exception của API, trao tên máy chủ và tên người dùng cơ sở dữ liệu cho bất kỳ ai ở phía bên kia mà vẫn không giúp gì cho mô hình.',
    },
    {
      type: 'code',
      title: 'Ba câu trả lời cho cùng một lỗi',
      code: `Something went wrong. Please try again.
  -> mô hình lặp lại lời gọi

ApiError 422 at http://orders-7f9c.internal:8080/v3/orders/1042 (db=orders_rw)
  -> mô hình không học được gì, kẻ tấn công học được nhiều

order_id "1042" is not valid. Order ids look like "ord_1042".
Use the id from orders_list_open.
  -> lời gọi kế tiếp đúng`,
    },
    { type: 'heading', text: 'Annotation giúp các host trung thực' },
    {
      type: 'p',
      text: 'Annotation mô tả hành vi của một tool để host chọn hộp thoại phù hợp. Giá trị mặc định của chúng rất thận trọng: không có annotation thì tool được coi là có ghi, có thể phá huỷ, không chắc lặp lại an toàn và có chạm tới thế giới bên ngoài. Hãy đặt `readOnlyHint`, `destructiveHint`, `idempotentHint` và `openWorldHint` đúng sự thật, vì các host tin bạn sẽ ít phải hỏi hơn. Nhưng không host nào bị chúng ràng buộc, và host không được dựa vào chúng nếu không tin server. `readOnlyHint: true` không bảo vệ ai cả. Thứ bảo vệ là việc tool **không thể** ghi, vì server dùng một credential chỉ có quyền đọc.',
    },
    { type: 'heading', text: 'Ai đang gọi, và token được làm ra cho ai?' },
    {
      type: 'sequence',
      title: 'Từ một địa chỉ tới một token dành cho server này',
      actors: ['Host', 'MCP server', 'Authorization server', 'API'],
      messages: [
        { from: 0, to: 1, label: 'tools/call, không có token' },
        { from: 1, to: 0, label: '401, WWW-Authenticate: resource_metadata, scope' },
        { from: 0, to: 1, label: 'GET /.well-known/oauth-protected-resource/orders' },
        { from: 1, to: 0, label: 'resource, authorization_servers' },
        { from: 0, to: 2, label: 'đăng nhập với PKCE và resource=https://mcp.shop.example/orders', note: 'người dùng đồng ý trong trình duyệt' },
        { from: 2, to: 0, label: 'access token, aud = resource đó' },
        { from: 0, to: 1, label: 'tools/call kèm token', note: 'chữ ký, issuer, hạn dùng, audience, scope' },
        { from: 1, to: 3, label: 'gọi API bằng một token khác', note: 'token của client dừng lại ở server' },
      ],
    },
    {
      type: 'p',
      text: 'Bản thân việc đăng nhập là OAuth thông thường, được giải thích ở Cổng gác Danh tính trong Pháo đài Bảo mật. Có ba điểm riêng của MCP. Server công bố **protected resource metadata** (RFC 9728), để một client chỉ biết địa chỉ cũng tìm được đúng nơi đăng nhập. Client nêu tên server trong tham số **`resource`** (RFC 8707), ở yêu cầu authorization và lần nữa ở yêu cầu token, và authorization server ghi tên đó vào token làm audience (nơi token được phép dùng). Và server **phải** kiểm tra audience đó rồi từ chối mọi thứ khác. Chữ ký hợp lệ chỉ chứng minh ai đã cấp token. Không kiểm tra audience thì bất kỳ token nào của công ty cũng mở được server của bạn, kể cả token bị đánh cắp từ một hàng xóm bảo mật kém hơn.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Không bao giờ chuyển tiếp token',
      text: 'Gửi tiếp token nhận được cho API phía sau trông rất tiện, và MCP cấm điều đó. API sẽ không còn phân biệt được server của bạn với người dùng, các giới hạn và log của bạn bị đi vòng qua, và để nó chạy được bạn sẽ phải nhận những token làm ra cho API. Hãy lấy một token riêng cho API. Nếu đó là một service account được đọc mọi thứ, thì chính **bạn** phải so chủ của từng bản ghi với `sub` của người gọi, ở mọi lời gọi.',
    },
    {
      type: 'p',
      text: 'Một server kết nối tới bên thứ ba thay mặt người dùng còn có thể trở thành **confused deputy** (người được uỷ quyền bị lừa). Giả sử nó đăng ký ở một dịch vụ lịch với một client id dùng chung cho mọi người. Người dùng đầu tiên đồng ý, và dịch vụ lịch ghi nhớ bằng một cookie. Giờ một kẻ tấn công đăng ký client của riêng mình ở server của bạn, với địa chỉ chuyển hướng do hắn kiểm soát, rồi gửi cho người dùng một đường link. Dịch vụ lịch thấy client id quen thuộc, không hỏi gì, và authorization code rơi vào tay kẻ tấn công. Cách phòng là một trang xin đồng ý của chính bạn, **theo từng người dùng và từng client, trước khi** chuyển tiếp tới bên thứ ba, cộng với việc so khớp chính xác địa chỉ chuyển hướng.',
    },
    { type: 'heading', text: 'Văn bản của bạn là một phần prompt của người khác' },
    {
      type: 'p',
      text: 'Mô tả, kết quả và lỗi đều rơi vào context của một mô hình có thể đang cầm những tool khác: mail, file, trình duyệt. Nếu kẻ tấn công viết được bất kỳ phần nào trong đó, hắn có thể thử ra lệnh. Mô tả thuộc về code của bạn: hãy review chúng như code, và đừng bao giờ ghép chúng từ dữ liệu khách hàng. Kết quả thì khác, vì một ghi chú đơn hàng hay một đánh giá **chính là** dữ liệu khách hàng. Bạn không thể làm cho nó vô hại, nhưng có thể trả nó trong một trường riêng, đặt tên đúng với bản chất của nó, bỏ nó ra ở nơi không ai hỏi, và đừng để nó là thứ duy nhất đứng giữa một người lạ và một thao tác ghi: `orders_cancel` kiểm tra quyền của người gọi, bất kể ghi chú nói gì.',
    },
    { type: 'heading', text: 'Thay đổi một server mà người khác đang dựa vào' },
    {
      type: 'table',
      head: ['Thay đổi', 'Ai nhận ra', 'Làm thế nào'],
      rows: [
        ['Thêm tham số tuỳ chọn', 'không ai', 'thêm nó với giá trị mặc định giữ nguyên hành vi cũ'],
        ['Thêm tham số bắt buộc, đổi ý nghĩa', 'các prompt đã lưu, workflow, code quanh tool', 'đưa ra tool thứ hai như `orders_cancel_v2`, và ghi trong mô tả cũ thứ gì thay thế nó'],
        ['Bỏ một trường khỏi kết quả', 'các client kiểm tra theo `outputSchema`', 'làm như trên; thêm trường thường vô hại, trừ khi schema cấm trường lạ'],
        ['Đổi câu chữ trong mô tả', 'mọi mô hình, ngay lập tức', 'chạy bộ câu hỏi đánh giá trước và sau; host có ghim định nghĩa sẽ hỏi lại người dùng'],
        ['Bỏ một tool', 'bên gọi nhận lỗi dành cho tool không tồn tại', 'theo dõi mức sử dụng trong log cho tới khi gần bằng không'],
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Toà nhà này đơn giản hoá những gì',
      text: 'Trong phiên bản này, định nghĩa tool không có trường version, nên phiên bản nằm trong tên. Một danh sách đã thay đổi tới được client qua `ttlMs` của danh sách hoặc một notification `list_changed`. Bài thực hành và thử thách dùng một host dựa trên luật với kích thước token và giới hạn giả định, và coi như chữ ký đã được kiểm tra. Các claim trong token và các câu trả lời 401, 403 thì theo đúng đặc tả.',
    },
  ],
  check: [
    {
      question: 'API của công ty bạn có 60 endpoint. Đâu là điểm khởi đầu tốt nhất cho một MCP server?',
      options: [
        'Mỗi endpoint một tool, sinh ra từ mô tả API, để không thiếu gì',
        'Một tool duy nhất nhận method và path, để định nghĩa luôn ngắn',
        'Một nhóm nhỏ tool cho những việc người dùng thật sự cần, mỗi tool tự ghép các lời gọi cần thiết',
        'Sáu mươi tool, nhưng mô tả thật ngắn để tiết kiệm token',
      ],
      answer: 2,
      explanation: 'Mô hình phải chọn giữa tất cả các tool này, và ở nhiều host nó trả tiền cho mọi định nghĩa ở từng yêu cầu. Tool sinh tự động đẩy việc ghép lời gọi sang cho nó, còn một tool chung chung thì không thể mô tả, kiểm tra hay phê duyệt một cách có ý nghĩa.',
    },
    {
      question: 'Một token tới với chữ ký hợp lệ, đúng issuer và scope `orders:read`. `aud` của nó là `https://api.shop.example`, còn server của bạn là `https://mcp.shop.example/orders`. Bạn làm gì?',
      options: [
        'Trả 401, vì nó được cấp cho một resource khác',
        'Chấp nhận, vì issuer và scope đều đúng',
        'Chấp nhận khi đọc và từ chối khi ghi',
        'Chuyển tiếp nó tới API, nơi nó được cấp cho',
      ],
      answer: 0,
      explanation: 'Server chỉ được nhận token cấp cho chính mình. Nhận token này nghĩa là mọi token của API, dù lấy được bằng cách nào, đều dùng được ở server của bạn. Còn chuyển tiếp chính là token passthrough, điều mà MCP cấm.',
    },
    {
      question: 'Tool liệt kê của bạn trả 1.000 dòng trong một kết quả. Host của một người dùng chỉ hiện 60 dòng đầu, và mô hình nói “bạn có 60 đơn hàng”. Sai ở đâu?',
      options: [
        'Mô hình đáng lẽ phải gọi `tools/list` với một cursor',
        'Host đã vi phạm giao thức khi rút ngắn kết quả',
        'Thiếu `outputSchema`, nên mô hình không đếm được',
        'Kết quả dài hơn mức host cho phép, và không có gì nói rằng còn thiếu dòng hay cách lấy chúng',
      ],
      answer: 3,
      explanation: 'Host bảo vệ context của mình bằng một giới hạn. Trang nhỏ hơn, một tham số cursor của tool và một câu về số dòng còn lại sẽ giải quyết việc này. Cursor của `tools/list` dùng để lật trang các tool, không phải dữ liệu của bạn.',
    },
    {
      question: 'Server của bạn gọi API đơn hàng bằng một service account đọc được mọi đơn. Trợ lý của một khách hỏi `ord_2001`, vốn thuộc về người khác. Thứ gì phải chặn việc đó?',
      options: [
        'API, vì nó biết ai là chủ đơn hàng',
        'Server của bạn, bằng cách so chủ đơn hàng với người dùng trong token ngay ở lời gọi này',
        'Host, bằng cách hiện một hộp thoại xác nhận',
        'Annotation `readOnlyHint: true`, vì đọc thì vô hại',
      ],
      answer: 1,
      explanation: 'API chỉ thấy service account và trả lời. Người dùng sẵn sàng xác nhận yêu cầu của chính mình, còn hint thì không áp đặt được gì. Nơi duy nhất biết cả người dùng lẫn bản ghi là server của bạn.',
    },
  ],
};
