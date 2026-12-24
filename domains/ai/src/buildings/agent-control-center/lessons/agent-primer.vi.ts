import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Agent là một vòng lặp do bạn viết' },
    {
      type: 'p',
      text: 'Tự bản thân mô hình chỉ sinh ra văn bản. Một **agent** là mô hình được đặt vào một vòng lặp bởi code bình thường, gọi là **harness**: gửi cuộc hội thoại cùng danh sách định nghĩa công cụ cho mô hình; nếu câu trả lời đòi dùng một công cụ thì kiểm tra yêu cầu đó, chạy công cụ, nối kết quả vào cuộc hội thoại rồi gọi lại mô hình; dừng khi mô hình đưa ra câu trả lời cuối, hoặc khi harness quyết định thế là đủ. Mô hình lập kế hoạch và lựa chọn. Mọi thứ thực sự xảy ra, và mọi thứ được phép xảy ra, đều do harness quyết định.',
    },
    {
      type: 'sequence',
      title: 'Một lần gọi công cụ, từ đầu đến cuối',
      actors: ['Người dùng', 'Harness', 'Mô hình', 'Công cụ'],
      messages: [
        { from: 0, to: 1, label: 'yêu cầu' },
        { from: 1, to: 2, label: 'messages + định nghĩa công cụ' },
        { from: 2, to: 1, label: 'tool_use list_invoices {customer_id}', note: 'stop_reason: tool_use' },
        { from: 1, to: 3, label: 'kiểm tra, rồi thực thi' },
        { from: 3, to: 1, label: 'kết quả hoặc lỗi' },
        { from: 1, to: 2, label: 'lịch sử + tool_result' },
        { from: 2, to: 1, label: 'văn bản cuối', note: 'stop_reason: end_turn' },
        { from: 1, to: 0, label: 'câu trả lời' },
      ],
    },
    {
      type: 'terms',
      items: [
        { term: 'Định nghĩa công cụ', definition: 'Gồm một tên, một mô tả và một JSON Schema cho đầu vào. Mô hình chỉ thấy những thứ này, nên mô tả và schema chính là toàn bộ hợp đồng.' },
        { term: 'tool_use / tool_result', definition: 'Trong Anthropic Messages API, mô hình trả về một khối `tool_use` có `id`, `name` và `input`, và bạn đáp lại bằng một `tool_result` mang cùng `tool_use_id`. Các API của OpenAI gọi chúng là tool call và tool output, ghép cặp qua `tool_call_id` hoặc `call_id`.' },
        { term: 'Điều kiện dừng', definition: 'Bất cứ thứ gì kết thúc vòng lặp: câu trả lời cuối của mô hình, ngân sách số bước hay token, hạn chót theo thời gian thực, một vòng lặp bị phát hiện, hoặc một lỗi mà harness không trả lại cho mô hình.' },
        { term: 'Tác dụng phụ', definition: 'Một thay đổi nằm ngoài cuộc hội thoại: tiền bị chuyển đi, dữ liệu bị xoá, một email được gửi. Đọc thì không có; ghi và xoá thì có.' },
        { term: 'Idempotency key', definition: 'Một giá trị duy nhất gửi kèm thao tác ghi, để server chỉ thực hiện một lần và phát lại kết quả đã lưu cho mọi lần lặp lại mang cùng key.' },
        { term: 'Đặc quyền tối thiểu', definition: 'Mỗi tác vụ chỉ được những công cụ nó cần, và mỗi công cụ chỉ được những thông tin xác thực mà tác vụ đó cần.' },
        { term: 'Span', definition: 'Một thao tác có đo thời gian trong một trace: cả lượt chạy agent, một lần gọi mô hình, một lần thực thi công cụ. Các span lồng vào nhau và dùng chung một trace id.' },
      ],
    },
    { type: 'heading', text: 'Công cụ là một API, và mô hình là một bên gọi không đáng tin' },
    {
      type: 'p',
      text: 'Hãy coi mỗi lời gọi công cụ là một request từ một client mà bạn không hoàn toàn tin tưởng. Mô hình có thể chọn sai công cụ, bịa ra một tham số, chép một giá trị sai đơn vị, hoặc gửi chuỗi ở chỗ schema đòi số nguyên. Một số API có thể ràng buộc quá trình sinh theo schema (định nghĩa hàm `strict: true` của OpenAI, strict tool use của Anthropic), nhờ đó loại được phần lớn lỗi về hình dạng; nhưng không làm cho giá trị trở nên đúng. Vì vậy harness kiểm tra đầu vào trước khi chạy bất cứ thứ gì, và bản thân công cụ vẫn tự kiểm tra, vì một backend lặng lẽ chạy `parseInt("49.00")` sẽ hoàn 49 cent rồi báo thành công.',
    },
    {
      type: 'code',
      title: 'Một định nghĩa công cụ, một lời gọi, và một lỗi được trả lại cho mô hình',
      code: `// định nghĩa gửi kèm mọi request
{ "name": "refund_invoice",
  "description": "Refund all or part of a paid invoice. Money leaves the account.",
  "input_schema": { "type": "object", "additionalProperties": false,
    "required": ["invoice_id", "amount_cents"],
    "properties": {
      "invoice_id":   { "type": "string", "pattern": "^in_" },
      "amount_cents": { "type": "integer", "minimum": 1 } } } }

// mô hình đề nghị
{ "type": "tool_use", "id": "toolu_01HX", "name": "refund_invoice",
  "input": { "invoice_id": "in_1Q9aB", "amount_cents": "49.00" } }

// harness từ chối chạy, và nói rõ lý do
{ "type": "tool_result", "tool_use_id": "toolu_01HX", "is_error": true,
  "content": "Invalid input for refund_invoice: data/amount_cents must be integer" }`,
    },
    {
      type: 'list',
      items: [
        'Kiểm tra đầu vào của công cụ theo đúng schema bạn đã gửi cho mô hình, trước khi thực thi bất cứ thứ gì.',
        'Trả lỗi kiểm tra, lệnh từ chối quyền và lỗi API về cho mô hình dưới dạng `tool_result` có `is_error: true`. Một thông báo lỗi cụ thể thường đủ để mô hình tự sửa ở lượt sau.',
        'Đừng để lỗi của công cụ thoát ra thành exception giết chết lượt chạy: mô hình không bao giờ thấy nó, người dùng nhận lỗi 500, và phần việc đã làm bị bỏ dở giữa chừng.',
        'Chỉ để sập với lỗi của chính harness. Công cụ thất bại là một quan sát; harness thất bại là một sự cố.',
      ],
    },
    { type: 'heading', text: 'Biết khi nào phải dừng' },
    {
      type: 'p',
      text: 'Mô hình sẵn lòng chạy mãi. Nó hỏi đi hỏi lại một trạng thái không bao giờ đổi, thử lại một lời gọi sẽ không bao giờ thành công, hoặc nhảy qua lại giữa hai công cụ. Mỗi lượt đều gửi lại toàn bộ lịch sử, nên chi phí tăng nhanh hơn số bước. Các framework đặt trần cho việc này, ví dụ LangGraph ném `GraphRecursionError` khi chạm `recursion_limit` (mặc định là 25), nhưng chỉ có trần thôi thì cả ngân sách đã bị đốt hết trước khi nó kích hoạt. Hãy phát hiện cả vòng lặp, và so sánh cả kết quả chứ không chỉ lời gọi: hỏi trạng thái một bản deploy đi từ `building 35%` lên `building 80%` là có tiến triển, còn hỏi một bản deploy ba lần đều trả `pending` với cùng một mốc thời gian thì không.',
    },
    {
      type: 'table',
      head: ['Điều kiện dừng', 'Bắt được gì', 'Tiếp theo làm gì'],
      rows: [
        ['Câu trả lời cuối (`end_turn`)', 'Trường hợp bình thường', 'Trả câu trả lời; kiểm tra nó nếu có code dùng tới'],
        ['Giới hạn số bước (`max_steps`)', 'Bất cứ thứ gì chạy quá lâu', 'Dừng và chuyển cho người xử lý, kèm theo lịch sử'],
        ['Cùng lời gọi, cùng kết quả, N lần', 'Hỏi mãi một thứ bị kẹt, thử lại một lời gọi vô vọng', 'Dừng sớm và chuyển cho người, hoặc báo cho mô hình và cho nó đổi hướng một lần'],
        ['Ngân sách token, chi phí hay thời gian', 'Lịch sử dài, công cụ chậm', 'Dừng và báo cáo những gì đã làm được'],
        ['Lỗi mà harness không trả lại', 'Lỗi của harness, mất thông tin xác thực', 'Cho lượt chạy thất bại rõ ràng và gọi người phụ trách'],
      ],
    },
    { type: 'heading', text: 'Tác dụng phụ: đọc, ghi, phá huỷ' },
    {
      type: 'p',
      text: 'Hãy phân loại mọi công cụ theo những gì nó có thể thay đổi, và cho mỗi loại một bộ kiểm soát riêng. Thời điểm nguy hiểm nhất là **timeout trên một thao tác ghi**: request có thể đã được thực hiện, chỉ có phản hồi là bị mất. Thử lại nó, dù là executor tự thử, mô hình thử ở lượt sau hay con người làm lại bằng tay, sẽ lặp lại tác dụng phụ, trừ khi server nhận ra được lần lặp. Các API thanh toán như Stripe nhận header `Idempotency-Key` chính vì việc này: request đầu tiên mang một key được thực hiện và kết quả được lưu lại, các request sau với cùng key nhận lại kết quả đã lưu.',
    },
    {
      type: 'table',
      head: ['Loại', 'Ví dụ', 'Kiểm soát'],
      rows: [
        ['Chỉ đọc', '`search_docs`, `get_deploy`, `list_invoices`', 'Gọi và thử lại thoải mái; vẫn giới hạn trong phần dữ liệu tác vụ được phép thấy'],
        ['Ghi', '`refund_invoice`, `send_email`, `create_ticket`', 'Idempotency key cho mọi lần thử, kiểm tra đầu vào, giới hạn như số tiền tối đa'],
        ['Phá huỷ', '`delete_workspace`, `rotate_api_key`, `drop_table`', 'Con người phê duyệt đúng lời gọi đó, thông tin xác thực có phạm vi hẹp, audit log, chạy thử (dry run) khi có thể'],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Timeout nghĩa là “không rõ”, không phải “thất bại”',
      text: 'Hãy tạo key từ thao tác logic, không phải từ từng lần thử: `{run_id}:{tool_use_id}` giống nhau cho mọi lần thử lại của một lời gọi. Key chỉ có tác dụng trong thời gian server còn giữ nó (Stripe ghi rõ tối thiểu 24 giờ), và server phải từ chối một key được dùng lại với tham số khác. Không có key thì phản ứng an toàn duy nhất với một thao tác ghi bị timeout là tra cứu kết quả trước khi thử lại.',
    },
    { type: 'heading', text: 'Đặc quyền tối thiểu và con người phê duyệt' },
    {
      type: 'list',
      items: [
        'Mỗi tác vụ chỉ nhận những công cụ nó cần. Mô hình dùng những công cụ được bày ra: đưa cho một câu hỏi cách làm công cụ `rotate_api_key` thì sớm muộn gì nó cũng xoay vòng một key.',
        'Đặt sau mỗi công cụ những thông tin xác thực chỉ đủ cho việc nó làm: một role chỉ đọc trên database cho việc tra cứu, một API key chỉ được hoàn tiền cho việc hoàn tiền.',
        'Chặn các lời gọi phá huỷ bằng một người được thấy chính xác công cụ và tham số, không phải một bản tóm tắt. Duyệt lời gọi, đừng duyệt kế hoạch.',
        'Giữ cho việc xin phê duyệt thật hiếm. Nếu lượt chạy nào cũng hỏi, người ta sẽ thôi đọc và duyệt tất cả; phạm vi công cụ chặt chẽ giúp dành cổng phê duyệt cho những lời gọi thực sự quan trọng.',
        'Coi kết quả của công cụ là dữ liệu không tin cậy. Một ticket hay trang web mà agent đọc có thể chứa đoạn văn được viết cho giống một chỉ dẫn; phạm vi quyền và phê duyệt giới hạn những gì đoạn văn đó làm được (xem Xưởng Prompt về cách phân cách dữ liệu).',
      ],
    },
    { type: 'heading', text: 'Workflow, agent và trạng thái' },
    {
      type: 'p',
      text: 'Không phải việc tự động hoá nào cũng cần agent. Bài “Building effective agents” (2024) của Anthropic vạch ranh giới rất hữu ích: **workflow** cho mô hình chạy qua những nhánh code bạn viết sẵn (phân loại, rồi định tuyến, rồi soạn thảo); **agent** để mô hình tự chọn bước tiếp theo. Workflow rẻ hơn, nhanh hơn và dễ kiểm thử hơn, nên hãy ưu tiên chúng khi các bước đã biết trước. Dù chọn cách nào, lịch sử hội thoại vẫn là bộ nhớ làm việc của agent, và nó được gửi lại ở mọi lượt. Hãy giữ trạng thái bền vững (đã hoàn những khoản nào, đã có những phê duyệt nào) trong kho lưu trữ của riêng bạn, đánh khoá theo lượt chạy, để một lượt chạy bị sập có thể được tiếp tục hoặc kiểm toán mà không phải hỏi mô hình nó đã làm gì.',
    },
    { type: 'heading', text: 'Trace mọi lượt chạy' },
    {
      type: 'code',
      title: 'Một lượt chạy dưới dạng các span',
      code: `invoke_agent support-agent              run_8f3c   12.6s  ok
  chat  finish_reason=tool_use                     0.9s
  execute_tool get_customer                        0.1s   ok
  chat  finish_reason=tool_use                     0.8s
  execute_tool refund_invoice  toolu_01HX         10.0s   error TimeoutError
  chat  finish_reason=end_turn                     0.8s`,
    },
    {
      type: 'list',
      items: [
        'Mỗi lượt chạy một trace, mỗi lần gọi mô hình và mỗi lần thực thi công cụ một span, các lần thử lại của một công cụ là span con.',
        'Ghi lại phiên bản mô hình và prompt, tên công cụ, id của `tool_use`, các tham số (che bớt khi cần), trạng thái kết quả, quyết định phê duyệt và ai đưa ra nó, cùng số token.',
        'Bộ GenAI semantic conventions của OpenTelemetry đặt tên các thao tác này là `invoke_agent`, `chat` và `execute_tool`; chúng vẫn đang ở trạng thái phát triển, nên hãy ghim phiên bản bạn theo.',
        'Làm cho lượt chạy phát lại được từ trace: khi có sự cố, câu hỏi đầu tiên luôn là lời gọi nào đã gây ra, với tham số gì, và bao nhiêu lần.',
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Về mô hình trong toà nhà này',
      text: 'Các bài thực hành ở đây dùng **mô hình đồ chơi dựa trên luật**, không phải LLM thật. Mỗi tác vụ có một chính sách nhỏ cố định: nó vồ lấy bất kỳ công cụ nào có tên khớp với yêu cầu, ở lần đầu thì chép nguyên giá trị như kết quả công cụ đã in ra rồi sửa lại theo thông báo lỗi kiểm tra được trích dẫn, và hỏi lại một trạng thái chưa kết thúc bằng đúng cùng một lời gọi. Mô hình thật thay đổi giữa các lần chạy và thường giỏi hơn trong việc nhận ra mình đang bị kẹt, đôi khi lại tệ hơn. Harness, bước kiểm tra và hành vi của nhà cung cấp được đơn giản hoá nhưng tất định; mô hình idempotency giả định nhà cung cấp đã xử lý xong request đầu tiên trước khi lần thử lại tới, còn nhà cung cấp thật xử lý trường hợp đó bằng một lỗi “request đang được xử lý” riêng.',
    },
  ],
  check: [
    {
      question: 'Mô hình gửi `{"amount_cents": "49.00"}` tới một công cụ mà schema đòi số nguyên. Harness nên làm gì?',
      options: [
        'Cứ chạy: backend có thể tự chuyển chuỗi',
        'Từ chối chạy và trả lỗi kiểm tra về cho mô hình dưới dạng `tool_result` có `is_error: true`',
        'Ném exception để lượt chạy thất bại sớm',
        'Lặng lẽ chuyển thành 4900 rồi chạy',
      ],
      answer: 1,
      explanation: 'Bước kiểm tra chặn lời gọi sai trước khi nó gây ra tác dụng phụ, và trả lỗi về giúp mô hình tự sửa ở lượt sau. Cứ chạy thì phải trông vào việc backend đoán đúng (ở đây `parseInt` cho ra 49 cent), ném lỗi thì giết lượt chạy, còn chuyển đổi ngầm là đoán đơn vị thay cho mô hình.',
    },
    {
      question: 'Một agent hỏi `get_deploy` với cùng tham số. Bộ phát hiện vòng lặp nào dừng được bản deploy bị kẹt mà không dừng bản deploy chậm nhưng khoẻ mạnh?',
      options: [
        'Dừng sau 3 lần gọi cùng một công cụ',
        'Dừng sau 3 lần gọi cùng công cụ và tham số',
        'Dừng sau 3 lần gọi cùng công cụ, tham số và kết quả',
        'Không cần; dựa vào `max_steps`',
      ],
      answer: 2,
      explanation: 'Một bản deploy khoẻ mạnh trả về kết quả khác nhau (`building 35%`, `building 80%`), nên chỉ kết quả giống hệt nhau mới là dấu hiệu của vòng lặp. Chỉ đếm lời gọi thì chặn luôn cả tiến triển, còn chỉ dựa vào `max_steps` thì lượt chạy bị kẹt chỉ dừng sau khi đốt hết ngân sách.',
    },
    {
      question: 'Một lời gọi `refund_invoice` timeout sau 10 s và executor thử lại. Điều gì làm cho lần thử lại an toàn?',
      options: [
        'Một timeout dài hơn',
        'Một luật trong system prompt cấm hoàn tiền hai lần',
        'Con người phê duyệt trước lời gọi',
        'Cùng một idempotency key cho mọi lần thử, để nhà cung cấp phát lại kết quả đầu tiên',
      ],
      answer: 3,
      explanation: 'Lần thử đầu có thể đã thành công, chỉ mất phản hồi. Timeout dài hơn chỉ thu hẹp khoảng hở, prompt không chạm được tới executor, còn phê duyệt kiểm soát quyết định chứ không kiểm soát các lần thử lại. Idempotency key giúp server nhận ra lần lặp.',
    },
    {
      question: 'Một câu hỏi cách làm về API key được gửi kèm cả bảy công cụ, trong đó có `rotate_api_key`. Biện pháp kiểm soát tốt nhất là gì?',
      options: [
        'Với loại yêu cầu này, chỉ gửi công cụ chỉ đọc `search_docs`',
        'Dặn mô hình trong system prompt đừng xoay vòng key nếu không được yêu cầu',
        'Trông vào cổng phê duyệt để từ chối',
        'Giảm temperature',
      ],
      answer: 0,
      explanation: 'Đặc quyền tối thiểu loại bỏ rủi ro thay vì bắt nó: công cụ không được bày ra thì không thể bị gọi. Luật trong prompt chỉ là gợi ý, còn cổng phê duyệt có tác dụng nhưng phải làm phiền một người vì một việc lẽ ra không bao giờ được phép xảy ra.',
    },
  ],
};
