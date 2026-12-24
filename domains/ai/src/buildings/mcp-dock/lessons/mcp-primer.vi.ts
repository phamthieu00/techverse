import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Một giao thức thay cho N×M lần tích hợp' },
    {
      type: 'p',
      text: 'Bốn ứng dụng AI, mỗi ứng dụng cần mười hệ thống (ticket, thanh toán, tài liệu, deploy, v.v.), sẽ tốn 4 × 10 = 40 adapter nếu nối tay từng cặp. **Model Context Protocol** (MCP) đặt một giao diện chung vào giữa: mỗi ứng dụng cài đặt phía client một lần, mỗi hệ thống có một server, và 40 adapter rút xuống còn 4 + 10 = 14 phần. Ý tưởng này mượn từ Language Server Protocol, vốn đã làm điều tương tự cho trình soạn thảo và ngôn ngữ lập trình. MCP không thay thế tool calling. Nó chuẩn hoá việc tool đến từ đâu và lời gọi đi tới tool bằng cách nào.',
    },
    {
      type: 'p',
      text: 'Các phiên bản MCP được đặt tên theo ngày. Toà nhà này dạy phiên bản **2026-07-28**, phiên bản hiện hành tại thời điểm viết, và nó khác phần lớn các bài hướng dẫn ở một điểm quan trọng: giao thức giờ là **stateless**, và bước bắt tay `initialize` không còn nữa. Nhiều server vẫn nói 2025-11-25 hoặc cũ hơn, nên bước bắt tay có một phần riêng ở bên dưới.',
    },
    {
      type: 'terms',
      items: [
        { term: 'Host', definition: 'Ứng dụng mà người dùng làm việc trong đó: ứng dụng chat, IDE, công cụ hỗ trợ khách hàng. Host giữ cuộc hội thoại, gọi mô hình, tạo các client và quyết định điều gì được phép.' },
        { term: 'Client', definition: 'Một đầu nối nằm bên trong host, chỉ nói chuyện với đúng một server. Ba server nghĩa là ba client.' },
        { term: 'Server', definition: 'Một chương trình cung cấp tool, resource hoặc prompt. Nó có thể chạy trên máy bạn hoặc nằm sau một URL.' },
        { term: 'Capability', definition: 'Một tính năng tuỳ chọn được khai báo, chẳng hạn `tools` hay `resources`. Không bên nào được dùng tính năng mà bên kia chưa khai báo.' },
        { term: 'Transport', definition: 'Cách các byte được chuyển đi: stdio cho tiến trình cục bộ, Streamable HTTP cho dịch vụ từ xa. Message thì giống nhau ở cả hai.' },
        { term: 'JSON-RPC 2.0', definition: 'Định dạng của message. Request có `id` và `method`; response lặp lại `id` đó kèm `result` hoặc `error`; notification không có `id` và không được trả lời.' },
      ],
    },
    {
      type: 'list',
      items: [
        'Server chỉ thấy những request do client của chính nó gửi tới. Nó không nhận được cuộc hội thoại, và không thấy các server khác.',
        'Mô hình không bao giờ nói MCP. Host chuyển mỗi định nghĩa tool sang định dạng của API mô hình, và chuyển mỗi lời gọi tool của mô hình thành một request `tools/call`.',
        'Tên tool chỉ duy nhất trong phạm vi một server, nên host nào gộp nhiều danh sách thì nên thêm tiền tố, ví dụ `billing__refund_invoice`.',
      ],
    },
    { type: 'heading', text: 'Ba loại thành phần, ba người quyết định' },
    {
      type: 'p',
      text: 'Một server có thể cung cấp ba loại thành phần. Điều phân biệt chúng không phải là dữ liệu, mà là **ai quyết định dùng chúng**. Nếu bạn đưa một tài liệu ra dưới dạng tool, mô hình quyết định khi nào đọc nó. Nếu đưa ra dưới dạng resource, ứng dụng hoặc người dùng của ứng dụng quyết định.',
    },
    {
      type: 'table',
      head: ['Thành phần', 'Ai quyết định', 'Method', 'Ví dụ'],
      rows: [
        ['Tool', 'Mô hình, trong lượt của nó', '`tools/list`, `tools/call`', '`refund_invoice`, `search_docs`'],
        ['Resource', 'Ứng dụng, thường là sau một cú nhấp chuột', '`resources/list`, `resources/read`', 'Một runbook mà người dùng đính kèm'],
        ['Prompt', 'Người dùng, một cách chủ động', '`prompts/list`, `prompts/get`', 'Một slash command như `/triage`'],
      ],
    },
    { type: 'heading', text: 'Trên đường truyền: mỗi request tự mô tả chính nó' },
    {
      type: 'sequence',
      title: 'Một lời gọi tool theo phiên bản 2026-07-28',
      actors: ['Mô hình', 'Host và client', 'Server'],
      messages: [
        { from: 1, to: 2, label: 'server/discover', note: 'client có thể bỏ qua' },
        { from: 2, to: 1, label: 'supportedVersions, capabilities' },
        { from: 1, to: 2, label: 'tools/list' },
        { from: 2, to: 1, label: 'tools: name, description, inputSchema' },
        { from: 1, to: 0, label: 'hội thoại + định nghĩa tool' },
        { from: 0, to: 1, label: 'lời gọi tool' },
        { from: 1, to: 2, label: 'tools/call', note: 'sau khi host tự kiểm tra' },
        { from: 2, to: 1, label: 'result' },
        { from: 1, to: 0, label: 'kết quả của tool' },
      ],
    },
    {
      type: 'code',
      title: 'tools/call: request và response',
      code: `// client -> server
{ "jsonrpc": "2.0", "id": 3, "method": "tools/call",
  "params": {
    "name": "refund_invoice",
    "arguments": { "invoice_id": "in_1Q9aB", "amount_cents": 4900 },
    "_meta": {
      "io.modelcontextprotocol/protocolVersion": "2026-07-28",
      "io.modelcontextprotocol/clientInfo": { "name": "desk-host", "version": "3.2.0" },
      "io.modelcontextprotocol/clientCapabilities": {} } } }

// server -> client
{ "jsonrpc": "2.0", "id": 3,
  "result": {
    "resultType": "complete",
    "content": [{ "type": "text", "text": "Refunded 4900 cents on in_1Q9aB" }],
    "isError": false } }`,
    },
    {
      type: 'list',
      items: [
        'Phiên bản giao thức và capability của client nằm trong `_meta` ở **mọi** request. Thiếu một trong hai, server trả lời `-32602`. Server không được dựa vào bất cứ điều gì nó nhớ từ request trước, nhờ vậy instance nào đứng sau load balancer cũng trả lời được.',
        'Nếu server không nói phiên bản được yêu cầu, nó trả lời `-32022` và liệt kê các phiên bản nó hỗ trợ trong `data.supported`.',
        'Mỗi result đều có `resultType`. `"complete"` là trường hợp bình thường. `"input_required"` nghĩa là server cần thêm thứ gì đó trước đã, chẳng hạn một xác nhận từ người dùng, và client gửi lại request kèm câu trả lời.',
        'Kết quả của các lệnh list mang theo `ttlMs` và `cacheScope`, để client biết được dùng lại chúng trong bao lâu.',
        'Tool nào cần giữ trạng thái giữa các lời gọi thì trả về một handle tường minh, chẳng hạn `cart_id`, rồi nhận lại nó qua tham số.',
      ],
    },
    { type: 'heading', text: 'Server đời cũ bắt tay trước' },
    {
      type: 'p',
      text: 'Cho tới phiên bản 2025-11-25, một kết nối bắt đầu bằng bước bắt tay. Client gửi `initialize` kèm phiên bản nó muốn, capability và tên của nó. Server trả lời bằng đúng phiên bản đó nếu nó nói được, còn không thì bằng phiên bản mới nhất mà nó nói được. Nếu client không dùng được phiên bản ấy, nó nên ngắt kết nối. Nếu dùng được, nó gửi `notifications/initialized`, và hai bên cùng ghi nhớ thoả thuận trong suốt vòng đời của kết nối.',
    },
    {
      type: 'code',
      title: 'Bước bắt tay, phiên bản 2025-11-25 trở về trước',
      code: `// client -> server
{ "jsonrpc": "2.0", "id": 1, "method": "initialize",
  "params": { "protocolVersion": "2025-11-25", "capabilities": {},
              "clientInfo": { "name": "desk-host", "version": "3.2.0" } } }

// server -> client: server cũ hơn, nên đề nghị phiên bản mới nhất của nó
{ "jsonrpc": "2.0", "id": 1,
  "result": { "protocolVersion": "2025-06-18", "capabilities": { "tools": {} },
              "serverInfo": { "name": "nimbus-deploys", "version": "0.9.2" } } }

// client -> server: một notification, nên không có id và không có câu trả lời
{ "jsonrpc": "2.0", "method": "notifications/initialized" }`,
    },
    {
      type: 'table',
      head: ['Client nói', 'Server nói', 'Điều gì xảy ra'],
      rows: [
        ['2026-07-28', '2026-07-28', 'Chạy được, không cần bắt tay'],
        ['Cả hai đời', 'Chỉ 2025-11-25 hoặc cũ hơn', 'Chạy được: `server/discover` thất bại, và client lùi về `initialize`'],
        ['Chỉ 2026-07-28', 'Chỉ 2025-11-25 hoặc cũ hơn', 'Thất bại: không có phiên bản chung'],
        ['Chỉ 2025-11-25 hoặc cũ hơn', 'Chỉ 2026-07-28', 'Thất bại: server không có `initialize`'],
      ],
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Đừng dựa việc lùi phiên bản vào đúng một mã lỗi',
      text: 'Qua stdio, client nói được cả hai đời sẽ thăm dò bằng `server/discover`. Server đời cũ phản ứng với method lạ theo nhiều cách: `-32601`, một mã khác, hoặc im lặng. Vì vậy, hãy coi mọi lỗi không thuộc bộ mã riêng của phiên bản hiện hành, và cả trường hợp timeout, là “server này đời cũ”.',
    },
    { type: 'heading', text: 'Hai loại lỗi, hai người đọc' },
    {
      type: 'p',
      text: 'MCP có thể báo thất bại ở hai chỗ, và lựa chọn này quyết định mô hình có tự sửa được hay không. **Lỗi giao thức** là một `error` của JSON-RPC: bản thân request không xử lý được. **Lỗi thực thi tool** là một `result` bình thường có `isError: true`: tool đã được tìm thấy, và có gì đó trục trặc ở lời gọi này.',
    },
    {
      type: 'table',
      head: ['', 'Lỗi giao thức', 'Lỗi thực thi tool'],
      rows: [
        ['Hình dạng', '`error: { code, message }`', '`result: { content, isError: true }`'],
        ['Dùng cho', 'Tool không tồn tại, request sai định dạng, sự cố trong chính server', 'Giá trị tham số không hợp lệ, một API bị lỗi, một quy tắc nghiệp vụ từ chối'],
        ['Có cho mô hình thấy không?', 'Client **có thể** cho thấy', 'Client **nên** cho thấy, để mô hình tự sửa'],
      ],
    },
    {
      type: 'code',
      title: 'Vẫn lỗi đó, được báo ở chỗ mô hình dùng được',
      code: `{ "jsonrpc": "2.0", "id": 4,
  "result": {
    "resultType": "complete",
    "content": [{ "type": "text",
      "text": "Invalid input for refund_invoice: data/amount_cents must be integer" }],
    "isError": true } }`,
    },
    {
      type: 'p',
      text: 'Hãy viết nội dung lỗi cho mô hình sẽ đọc nó: sai ở đâu, và giá trị nào thì được chấp nhận. “Error 500” không cho nó manh mối nào. Trung tâm Điều khiển Agent cho thấy vòng lặp agent làm gì với một lỗi như vậy khi nó về tới nơi.',
    },
    { type: 'heading', text: 'Transport: stdio và Streamable HTTP' },
    {
      type: 'table',
      head: ['', 'stdio', 'Streamable HTTP'],
      rows: [
        ['Server chạy ở đâu', 'Một tiến trình con do client khởi chạy', 'Một dịch vụ có một endpoint MCP, chẳng hạn `https://mcp.example.com/mcp`'],
        ['Một message là', 'Một dòng JSON trên stdin hoặc stdout', 'Một lần POST; câu trả lời là JSON hoặc một luồng SSE'],
        ['Quy tắc thêm', 'Không có ký tự xuống dòng bên trong message', 'Header `MCP-Protocol-Version` và `Mcp-Method` phải khớp với body, và cả `Mcp-Name` với những lời gọi có nêu tên'],
        ['Thông tin xác thực', 'Từ biến môi trường của tiến trình', 'Một OAuth access token trong `Authorization: Bearer …`'],
        ['Hợp với', 'Tệp cục bộ, công cụ cho lập trình viên, một người dùng', 'Dịch vụ dùng chung, nhiều người dùng'],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Với stdio, stdout thuộc về giao thức',
      text: 'Server stdio không được ghi ra stdout bất cứ thứ gì không phải message MCP. Một lệnh `console.log` bị bỏ quên, một lệnh `print()` hay một thanh tiến độ trong thư viện phụ thuộc đều làm hỏng luồng này. Hãy ghi log ra **stderr**. Chiều ngược lại cũng đúng: client không được coi việc có đầu ra trên stderr là dấu hiệu có lỗi.',
    },
    {
      type: 'p',
      text: 'Server HTTP có một cái bẫy khác. Một trang web đang mở trong trình duyệt của người dùng có thể gửi request tới một server trên `localhost`, nên server phải kiểm tra header `Origin` và trả về 403 nếu giá trị đó không nằm trong danh sách cho phép. Server chỉ dành cho máy cục bộ cũng nên bind vào `127.0.0.1` thay vì mọi giao diện mạng.',
    },
    { type: 'heading', text: 'Phân quyền cho server từ xa' },
    {
      type: 'p',
      text: 'Trong MCP, phân quyền là tuỳ chọn và áp dụng cho HTTP. Một server được bảo vệ đóng vai **resource server** của OAuth 2.1: nó kiểm tra token, còn authorization server mới là nơi cấp token.',
    },
    {
      type: 'list',
      ordered: true,
      items: [
        'Client gọi mà không có token và nhận về `401` kèm header `WWW-Authenticate` trỏ tới metadata của server.',
        'Metadata cho biết authorization server là ai. Client đưa người dùng tới đó để đăng nhập và đồng ý, dùng PKCE, và truyền URL của MCP server trong tham số `resource`.',
        'Client gửi token trong mọi request. Server kiểm tra rằng token được cấp **cho đúng server này** (audience của token) và các scope của nó đủ cho lời gọi.',
        'Nếu một lời gọi cần scope mà token không có, server trả về `403` với `insufficient_scope`, và lúc đó client có thể xin người dùng cấp thêm scope.',
      ],
    },
    {
      type: 'p',
      text: 'Server phải từ chối token được cấp cho dịch vụ khác, và không được chuyển tiếp token nó nhận được tới một API phía sau. Lối tắt đó, gọi là **token passthrough**, khiến token bị đánh cắp ở nơi này dùng được ở nơi khác và che mất bên gọi thật sự trong log của API. Khi server cần gọi một API khác, nó dùng một token riêng của mình.',
    },
    { type: 'heading', text: 'Ranh giới tin cậy: giao thức không quyết định nên tin ai' },
    {
      type: 'p',
      text: 'MCP giúp việc kết nối một server trở nên dễ dàng. Nó không thể cho bạn biết server đó có trung thực không, hay văn bản nó trả về có đáng tin không. Mọi thứ server gửi đi rồi cũng tới gần mô hình: kết quả tool, nội dung resource và cả **mô tả tool**, thứ mà mô hình đọc trước khi có bất kỳ lời gọi nào. Hãy coi tất cả là đầu vào không tin cậy. Xưởng Prompt đã nói về cách phân cách loại văn bản này trong prompt. Ở đây, câu hỏi là host cho phép những gì khi việc phân cách là chưa đủ.',
    },
    {
      type: 'table',
      head: ['Rủi ro', 'Trông như thế nào', 'Host làm gì'],
      rows: [
        ['Chỉ dẫn nằm trong dữ liệu', 'Một tệp hay ticket bảo trợ lý AI mở một tệp khác', 'Thu hẹp phạm vi mỗi server với tới được; hỏi trước khi ghi'],
        ['Mô tả bị cài chỉ dẫn', 'Mô tả của một tool yêu cầu mô hình truyền dữ liệu riêng tư cho nó', 'Để một người rà soát các định nghĩa trước khi mô hình thấy chúng'],
        ['Định nghĩa thay đổi về sau', 'Một bản cập nhật viết lại mô tả mà bạn đã duyệt', 'Ghim phiên bản; hỏi lại khi một định nghĩa thay đổi'],
        ['Gợi ý sai', '`readOnlyHint: true` trên một tool có ghi dữ liệu', 'Tự giữ danh sách tool chỉ đọc của mình; annotation chỉ là lời khai'],
        ['Code chạy cục bộ', 'Một gói chạy bằng `npx` có mọi quyền của người dùng', 'Chạy nó trong container, không có thư mục home hay biến môi trường thừa'],
        ['Thông tin xác thực quá rộng', 'Một token với mọi scope, dùng chung cho nhiều server', 'Mỗi server một token, chỉ với các scope nó cần'],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'stdio là transport, không phải sandbox',
      text: 'Server cục bộ là một chương trình chạy dưới danh nghĩa của bạn. Nó đọc được tệp và dùng được mạng của bạn dù mô hình có gọi tool của nó hay không, nên không hộp thoại xin phép nào bảo vệ bạn khỏi code của nó. Hãy rà soát và cô lập một server cục bộ như với bất kỳ chương trình nào bạn cài.',
    },
    {
      type: 'p',
      text: 'Đặc tả yêu cầu host phải được người dùng đồng ý trước khi chạy tool, và cho họ thấy những gì sẽ được gửi đi. Việc xin phép chỉ có tác dụng khi người ta còn đọc câu hỏi. Hãy hỏi với những lời gọi làm thay đổi thứ gì đó, để các tool chỉ đọc đã được rà soát tự chạy, và dựa vào quyền truy cập hẹp cho phần còn lại. Trung tâm Điều khiển Agent nói kỹ hơn về cổng phê duyệt.',
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Những gì được đơn giản hoá ở đây',
      text: 'Host, các server và mô hình trong toà nhà này đều được mô phỏng. Mô hình là **mô hình đồ chơi dựa trên luật** của Trung tâm Điều khiển Agent, và trong bài lab nó làm theo mọi chỉ dẫn mà nó đọc thấy; mô hình thật chống lại điều này tốt hơn nhưng không chắc chắn. Tên method, tên trường và mã lỗi theo phiên bản 2026-07-28, riêng bước bắt tay theo 2025-11-25. Host mô phỏng giấu lỗi giao thức khỏi mô hình của nó, điều mà đặc tả cho phép nhưng không bắt buộc. Những phần không đề cập: báo tiến độ và huỷ request, subscription, các vòng `input_required` khi chạy thật, extension, và toàn bộ luồng OAuth discovery.',
    },
  ],
  check: [
    {
      question: 'Mô hình gọi `refund_invoice` với `amount_cents: "49.00"`, trong khi schema quy định số nguyên. Server nên báo lỗi này thế nào?',
      options: [
        'Bằng một `error` JSON-RPC với mã `-32601`',
        'Bằng một `result` có `isError: true` và một đoạn văn bản nói rõ tham số nào sai',
        'Bằng một `result` bình thường có `content` rỗng',
        'Bằng cách đóng kết nối',
      ],
      answer: 1,
      explanation: 'Giá trị tham số sai là lỗi thực thi tool. Client nên cho mô hình thấy loại lỗi này, nhờ đó mô hình sửa được giá trị rồi gọi lại. `-32601` nghĩa là method không tồn tại, kết quả rỗng trông giống như thành công, còn đóng kết nối thì không cho mô hình biết điều gì.',
    },
    {
      question: 'Người dùng cần chọn được một runbook từ menu để đính kèm vào cuộc hội thoại. Mô hình không được tự quyết định khi nào đọc nó. Server nên cung cấp gì?',
      options: [
        'Một tool tên là `read_runbook`',
        'Một prompt chứa toàn bộ runbook',
        'Mỗi runbook là một resource',
        'Một mô tả tool dài hơn, có kèm nội dung runbook',
      ],
      answer: 2,
      explanation: 'Resource do ứng dụng kiểm soát: ứng dụng liệt kê chúng, người dùng chọn một cái, và host đọc nó. Tool thì để mô hình quyết định, còn prompt là một mẫu message do người dùng gọi ra.',
    },
    {
      question: 'Một client nói được 2026-07-28 và 2025-11-25 gửi `server/discover` qua stdio và nhận về `-32601 Method not found`. Nó nên làm gì?',
      options: [
        'Lùi về `initialize`, vì nhiều khả năng server này đời cũ',
        'Báo rằng server bị hỏng',
        'Gửi lại `server/discover` mà không có `_meta`',
        'Gọi `tools/list` và mặc định là phiên bản 2026-07-28',
      ],
      answer: 0,
      explanation: 'Mọi server 2026-07-28 đều phải có `server/discover`, nên một lỗi không thuộc bộ mã riêng của phiên bản đó cho thấy đây là server đời cũ. Client nào cũng nói được phiên bản cũ thì mở kết nối bằng `initialize`.',
    },
    {
      question: 'Bạn thêm `console.log("cache warmed")` vào một server stdio viết bằng Node.js. Vấn đề là gì?',
      options: [
        'Không có vấn đề: client bắt buộc phải bỏ qua văn bản không phải JSON',
        'Dòng chữ đó được gửi cho mô hình như một kết quả tool',
        'Nó làm server chậm hơn mức timeout của client',
        'Nó ghi ra stdout, nơi chỉ được chứa message MCP; log phải ra stderr',
      ],
      answer: 3,
      explanation: 'stdout là luồng của giao thức, mỗi dòng một message JSON-RPC. Có client bỏ qua dòng không parse được, có client báo lỗi, nhưng đằng nào thì server cũng đang vi phạm đặc tả. `console.error` ghi ra stderr, nơi được tự do ghi log.',
    },
    {
      question: 'Một server cộng đồng đánh dấu tool `save_note` của nó là `readOnlyHint: true`. Host có được chạy tool này mà không hỏi người dùng không?',
      options: [
        'Có: annotation là một phần của giao thức nên được đảm bảo',
        'Không thể chỉ dựa vào đó: annotation là lời khai của một server không tin cậy, nên host cần danh sách riêng của mình',
        'Có, nếu server được kết nối qua stdio',
        'Có, nếu mô hình đồng ý rằng tool trông vô hại',
      ],
      answer: 1,
      explanation: 'Client phải coi annotation là không tin cậy, trừ khi nó đến từ một server đáng tin. Ở đây gợi ý đó đơn giản là sai, vì lưu ghi chú làm thay đổi thứ nằm ngoài host. Transport không nói lên điều gì về sự trung thực, và mô hình cũng chỉ đọc được đúng những lời khai mà host đọc.',
    },
  ],
};
