import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Từ lời đề nghị tới một hợp đồng' },
    {
      type: 'p',
      text: 'Bài đầu tiên của toà nhà này kết thúc bằng một schema, một bộ kiểm tra và một lần thử lại. Đó là lưới an toàn đúng đắn, nhưng nó chỉ hoạt động khi việc đã rồi. Bài này đưa hai thứ lên phía trước: **hình dạng** của câu trả lời được ép buộc ngay trong lúc viết, và **prompt** được sắp xếp để phần không đổi chỉ phải tính một lần chứ không phải ở mọi lần gọi. Cả hai biến prompt thành thứ vận hành được: parse ra sao và tốn bao nhiêu đều dự đoán được.',
    },
    {
      type: 'table',
      head: ['Cách làm', 'Bảo đảm điều gì', 'Vẫn có thể xảy ra điều gì'],
      rows: [
        ['“Hãy trả lời bằng JSON”', 'không gì cả; chỉ làm JSON dễ xuất hiện hơn', 'một câu dẫn phía trước, một code fence, thiếu trường, một giá trị enum lạ'],
        ['JSON mode', 'câu trả lời hoàn chỉnh là JSON hợp lệ', 'khoá nào, kiểu nào cũng được; không có schema nào được áp đặt'],
        ['Đầu ra ràng buộc theo schema', 'câu trả lời hoàn chỉnh khớp với schema', 'giá trị sai trong hình dạng đúng, một lời từ chối, câu trả lời bị cắt vì hết token'],
        ['Bộ kiểm tra của chính bạn', 'chỉ bản ghi hợp lệ mới được lưu', 'thêm lần gọi hoặc thêm việc cho con người nếu hợp đồng thiết kế dở'],
      ],
    },
    { type: 'heading', text: 'Giải mã có ràng buộc hoạt động thế nào' },
    {
      type: 'p',
      text: 'Mô hình vẫn cho điểm mọi token trong bộ từ vựng. Server đã biên dịch JSON Schema của bạn thành một ngữ pháp, và trước khi lấy mẫu một token, nó **che** (mask) mọi token không thể nối tiếp một câu trả lời hợp lệ: xác suất của chúng thành không và phần còn lại được chuẩn hoá lại. Sau `{"priority":` chỉ còn các giá trị của enum. Vì vậy câu trả lời có ràng buộc không cần mẹo parse nào, và cũng vì vậy nó có thể sai theo một kiểu mới: mặt nạ không biết điều gì là đúng. Nếu câu trả lời trung thực không có trong ngữ pháp, mô hình sẽ chọn cái tốt nhất trong số những cái sai.',
    },
    {
      type: 'code',
      title: 'Cùng bộ điểm, khi không và khi có mặt nạ',
      code: `sau  {"priority":"high","order":         email không có mã đơn hàng nào

token         điểm     tự do    order: chuỗi      order: chuỗi hoặc null
null          2.8      0.674    bị che            0.846   <- được chọn
"unknown"     1.6      0.203    bị che            bị che
"A-12345"     1.1      0.123    1.000  <- chọn    0.154

pattern của chuỗi: ^A-[0-9]{5}$          "A-12345" đúng khuôn dạng và là bịa ra`,
    },
    { type: 'heading', text: 'Thiết kế schema' },
    {
      type: 'p',
      text: '**Cho sự thiếu vắng một giá trị.** Một chuỗi bắt buộc và không được null sẽ ép mô hình bịa. Trường tuỳ chọn tránh được điều đó, nhưng khi ấy một khoá bị thiếu có thể mang hai nghĩa: email không có mã đơn, hoặc mô hình quên ghi. Trường **bắt buộc và cho phép null** tách bạch hai trường hợp, vì mô hình buộc phải nói ra `null`. Các nhà cung cấp cũng khuyên theo hướng này: chế độ strict của OpenAI yêu cầu liệt kê mọi trường trong `required` và dùng union với `null` cho trường tuỳ chọn, còn tài liệu của Anthropic khuyên dùng trường bắt buộc có cho phép `null` để tránh giá trị bị mất hay bị bịa.',
    },
    {
      type: 'p',
      text: '**Cho sự bất ngờ một giá trị.** Enum đóng rất tiện cho đoạn code rẽ nhánh theo nó, và là cái bẫy với những đầu vào không ai tính trước: một lá đơn xin việc biến thành `invoice`. Hãy thêm `other`, đếm xem nó được dùng bao nhiêu lần, và đọc các trường hợp đó. Chúng cho bạn biết đang thiếu nhóm nào.',
    },
    {
      type: 'code',
      title: 'Một hợp đồng có lối thoát cho cả hai trường hợp',
      code: `{
  "type": "object",
  "additionalProperties": false,
  "required": ["evidence", "category", "order"],
  "properties": {
    "evidence": { "type": "string",
                  "description": "The sentence of the email that decides the category, quoted." },
    "category": { "type": "string", "enum": ["refund", "delivery", "invoice", "other"] },
    "order":    { "type": ["string", "null"],
                  "description": "Order number exactly as written. null if the email has none." }
  }
}`,
    },
    {
      type: 'list',
      items: [
        '**Phần mô tả là một phần của prompt.** Mô hình đọc nó. Hãy nói rõ khi nào một trường là null, con số tính bằng đơn vị gì, và văn bản cần trích nguyên văn hay tóm tắt.',
        '**Thứ tự có ý nghĩa.** Câu trả lời được viết từ trái sang phải, và cả hai nhà cung cấp nêu ở đây thường giữ thứ tự của schema. Một câu trích ngắn đặt trước quyết định giúp quyết định dựa vào nó; đặt sau thì nó chỉ còn là lời biện minh. Dù vậy, code của bạn vẫn nên đọc trường theo tên.',
        '**Giữ cho phẳng và nhỏ.** Lồng sâu và nhiều phương án thì biên dịch lâu hơn và khó điền hơn. Hai lần gọi đơn giản thường tốt hơn một schema khổng lồ.',
        '**Ưu tiên dữ kiện hơn định dạng.** Hãy xin `"amount": 49.9` và `"currency": "EUR"`, đừng xin `"€49.90"`, rồi để code lo phần định dạng và tính toán.',
      ],
    },
    {
      type: 'table',
      head: ['Kiểm tra tháng 12/2026', 'Structured Outputs của OpenAI', 'Structured outputs của Claude'],
      rows: [
        ['Schema đặt ở đâu', '`text.format` với `strict: true` (Responses API)', '`output_config.format` với `type: "json_schema"`'],
        ['`additionalProperties`', 'phải là `false` ở mọi object', 'phải là `false` ở mọi object'],
        ['Trường tuỳ chọn', 'không được phép: liệt kê hết trong `required`, dùng union với `null`', 'được phép; khuyên dùng bắt buộc kèm `null`'],
        ['`minimum`, `maximum`', 'có hỗ trợ, trừ mô hình fine-tune', 'bị từ chối với lỗi 400'],
        ['`maxLength`', 'có hỗ trợ, trừ mô hình fine-tune', 'được nhận nhưng không được ép buộc'],
        ['`oneOf`, `not`', '`not` không được hỗ trợ và `oneOf` không nằm trong danh sách hỗ trợ; dùng `anyOf`', 'bị từ chối; dùng `anyOf`'],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Một tập con của JSON Schema, và không phải cùng một tập con',
      text: 'Bảng trên cho thấy một schema mất tính khả chuyển nhanh tới mức nào. Một hàm trợ giúp trong SDK có thể biến một ràng buộc mà API không hỗ trợ thành một câu trong phần mô tả. Vì vậy hãy giữ một schema đầy đủ làm nguồn chuẩn, suy ra bản cho từng nhà cung cấp từ đó, và chạy **bản đầy đủ** trong bộ kiểm tra của bạn sau mỗi lần gọi. Quy tắc thay đổi theo mô hình và phiên bản API: hãy đọc trang tài liệu hiện hành trước khi dựa vào nó.',
    },
    { type: 'heading', text: 'Xem lý do dừng trước khi parse' },
    {
      type: 'p',
      text: 'Lời bảo đảm chỉ đúng với câu trả lời đã **hoàn tất**. Có hai chuyện bình thường làm câu trả lời kết thúc sớm, và cả hai đều đi kèm mã HTTP 200. Giới hạn token có thể cắt nó giữa một chuỗi: mọi token tới lúc đó đều hợp lệ, mà văn bản không phải JSON. Và mô hình có thể **từ chối**: hành vi an toàn được ưu tiên hơn schema, và thứ trả về là một câu văn hoặc không có gì. Nếu bạn parse trước, cả hai đều hiện trong log thành “JSON không hợp lệ”, rồi sẽ có người bắt đầu sửa một prompt vốn không có lỗi.',
    },
    {
      type: 'table',
      head: ['Kết thúc', 'Responses API của OpenAI', 'Messages API của Claude', 'Cần làm gì'],
      rows: [
        ['Hoàn tất', '`status: "completed"`, không có refusal', '`stop_reason: "end_turn"`', 'parse, kiểm tra, lưu'],
        ['Bị cắt', '`status: "incomplete"`, lý do `max_output_tokens`', '`stop_reason: "max_tokens"`', 'thêm một lần với giới hạn cao hơn, sau đó chia nhỏ đầu vào hoặc chuyển cho người'],
        ['Từ chối', 'một phần nội dung kiểu `refusal`', '`stop_reason: "refusal"`', 'đừng lặp lại; chuyển cho người hoặc dùng phương án dự phòng định sẵn'],
        ['Đúng khuôn nhưng sai', 'bộ kiểm tra của bạn phát hiện', 'bộ kiểm tra của bạn phát hiện', 'thử lại một lần, trích kèm thông báo lỗi'],
      ],
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Mỗi kiểu lỗi cần một lần thử thứ hai khác nhau',
      text: 'Gửi lại y nguyên yêu cầu bị cắt thì nó lại bị cắt ở đúng chỗ đó. Lời từ chối hiếm khi đổi khi lặp lại. Chỉ dòng cuối, giá trị sai, mới hưởng lợi từ thông báo của bộ kiểm tra. Các mô hình Claude mới còn báo trường hợp hiếm gặp khi không thể thoả schema bằng `stop_reason: "schema_enforcement_failed"`: hãy chỉ chấp nhận `end_turn` và coi mọi thứ khác là “không có đầu ra dùng được”. Hãy đặt giới hạn đầu ra theo độ dài đo được cộng một khoảng dư, đừng đặt tối đa: một đầu vào kích ra danh sách vô tận sẽ dùng hết những gì bạn cho phép, mà token đầu ra lại là loại đắt.',
    },
    { type: 'heading', text: 'Prompt caching: trả tiền cho phần đầu một lần' },
    {
      type: 'p',
      text: 'Trước khi viết bất cứ gì, mô hình phải tính key và value cho cả prompt (xem bài về phục vụ mô hình ở Lõi LLM). Nếu yêu cầu kế tiếp bắt đầu bằng đúng những token đó, phần việc ấy dùng lại được. Đó là **prompt caching**, hay prefix caching. Nó giảm giá của các token lặp lại và thời gian tới token đầu tiên, mà không đổi câu trả lời, vì mô hình vẫn thấy cùng một prompt. Một quy tắc giải thích mọi điều còn lại: một mục cache đại diện cho một **phần đầu** (prefix). Việc so khớp bắt đầu từ token đầu tiên và dừng ở khác biệt đầu tiên, và không gì sau khác biệt đó dùng lại được.',
    },
    {
      type: 'stack',
      title: 'Xếp prompt theo mức độ thay đổi của từng phần',
      layers: [
        { label: 'Định nghĩa tool', detail: 'thay đổi theo bản phát hành; luôn cùng một thứ tự', tone: 'primary' },
        { label: 'System prompt và schema', detail: 'thay đổi theo bản phát hành', tone: 'primary' },
        { label: 'Ví dụ và tài liệu tham chiếu', detail: 'thỉnh thoảng thay đổi; điểm cuối của phần đầu được cache', tone: 'accent' },
        { label: 'Cuộc hội thoại tới lúc này', detail: 'chỉ dài thêm ở cuối, nên các lượt trước cũng cache được', tone: 'accent' },
        { label: 'Giờ hiện tại, dữ liệu người dùng, câu hỏi', detail: 'mỗi lần một khác: luôn để cuối', tone: 'warn' },
      ],
    },
    {
      type: 'table',
      head: ['Kiểm tra tháng 12/2026', 'Ghi phần đầu', 'Đọc lại', 'Thời gian sống'],
      rows: [
        ['Claude', 'gấp 1,25 lần giá input cho 5 phút, 2 lần cho 1 giờ', '0,1 lần; từ 0,05 trở xuống ở nhiều mô hình mới', 'tính lại từ đầu mỗi lần dùng'],
        ['OpenAI, GPT-5.6 trở đi', '1,25 lần cho 30 phút, 2,5 lần cho 12 giờ', '0,1 lần; 0,05 ở một số mô hình', 'có thể giữ lâu hơn mức tối thiểu'],
        ['OpenAI, các mô hình cũ hơn', 'không tính phí riêng', 'giảm giá; tuỳ mô hình', 'từ vài phút tới 24 giờ, tuỳ thiết lập'],
        ['Gemini, implicit caching', 'hiện chưa tính phí; đã công bố 1,25 lần cho Gemini 4 từ 12/01/2027', '0,05 tới 0,2 lần, tuỳ mô hình và hạng dịch vụ', 'không cam kết'],
      ],
    },
    {
      type: 'code',
      title: 'Khi nào thì có lợi? (ghi 1.25, đọc 0.1, phần đầu dài P token)',
      code: `số yêu cầu cùng phần đầu          không cache  có cache
1                                 1.00 P       1.25 P     đắt hơn
2                                 2.00 P       1.35 P     rẻ hơn từ đây
10                               10.00 P       2.15 P

với mục cache một giờ (ghi 2)
2                                 2.00 P       2.10 P     chưa có lợi
3                                 3.00 P       2.20 P     rẻ hơn từ đây

phần đầu lần nào cũng khác: 1.25 P mỗi yêu cầu, mãi mãi`,
    },
    {
      type: 'list',
      items: [
        '**Đồng hồ hoặc id ở gần đầu.** Dấu thời gian ở dòng đầu tiên làm phần đầu của mọi yêu cầu khác nhau. Hãy đặt nó sau phần được cache, hoặc chỉ ghi ngày.',
        '**Thứ tự không ổn định.** Tool được gom song song, set, object JSON không sắp khoá, ví dụ chọn ngẫu nhiên. Nội dung như nhau, từng byte thì không.',
        '**Một thiết lập khác cũng thuộc phần đầu.** Mô hình thì luôn luôn. Với cả OpenAI lẫn Claude, đổi schema đầu ra là bắt đầu một phần đầu mới, nên đừng sinh schema theo từng yêu cầu.',
        '**Quá ngắn hoặc quá muộn.** Mỗi mô hình có một độ dài tối thiểu (512 tới 4.096 token trong danh sách hiện tại của Claude), phần đầu ngắn hơn thì không được cache mà cũng không báo lỗi. Mục cache hết hạn khi lưu lượng thưa.',
        '**Một đợt dồn dập.** Mục cache chỉ đọc được khi câu trả lời đầu tiên đã bắt đầu. Năm mươi yêu cầu song song lúc cache còn trống có thể đều phải trả tiền ghi: hãy gửi trước một yêu cầu.',
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Theo dõi trên production',
      text: 'Khi cache ngừng hiệu quả, không có gì hỏng cả. Nhưng câu trả lời nào cũng báo điều đó: `cache_read_input_tokens` và `cache_creation_input_tokens` với Claude, `input_tokens_details.cached_tokens` với Responses API của OpenAI. Trong Claude API, `input_tokens` chỉ đếm số token sau breakpoint cuối cùng, nên kích thước prompt là tổng của cả ba trường. Hãy ghi lại tỷ lệ input đọc từ cache và đặt cảnh báo cho nó, bên cạnh tỷ lệ lỗi.',
    },
    { type: 'heading', text: 'Quản lý phiên bản hợp đồng như một khối' },
    {
      type: 'p',
      text: 'Chỉ dẫn, ví dụ, schema, giới hạn đầu ra và mô hình đi cùng nhau: `extract@v12` chỉ tất cả những thứ đó. Code đọc câu trả lời phụ thuộc vào schema, nên hãy thay đổi nó như thay đổi một API. Trước tiên thêm trường mới ở dạng cho phép null và để bên đọc chấp nhận cả hai dạng, sau đó điền dữ liệu, rồi mới coi nó là bắt buộc ở bên đọc. Mỗi bản phát hành cũng làm trống cache của phần đầu một lần. Khi phát hành dần, hai phần đầu cùng tồn tại, mỗi phần cần lưu lượng riêng để giữ cache ấm, và hoá đơn trong lúc phát hành không phải là dự báo cho giai đoạn sau. Hãy lưu phiên bản kèm từng bản ghi để có thể tìm và làm lại phần việc của một phiên bản hoá ra bị sai.',
    },
  ],
  check: [
    {
      question: 'Bộ trích xuất của bạn dùng đầu ra ràng buộc theo schema. Trường `vat_id` là chuỗi bắt buộc. Bạn dự đoán gì với những hoá đơn không có mã số thuế?',
      options: [
        'Một lỗi API, vì không thể thoả schema',
        'Một object rỗng, vì mô hình bỏ qua trường đó',
        'Một con số trông hợp lý nhưng không có trong tài liệu',
        'Từ `null`, vì mô hình biết giá trị bị thiếu',
      ],
      answer: 2,
      explanation: 'Mặt nạ chỉ cho phép chuỗi ở chỗ đó, nên mô hình viết ra chuỗi có khả năng nhất. Câu trả lời vẫn qua được schema. Hãy cho phép `null`, nói rõ trong phần mô tả khi nào dùng nó, và đối chiếu mã trích ra với văn bản gốc.',
    },
    {
      question: 'Một dịch vụ parse câu trả lời và ghi log “JSON không hợp lệ” cho khoảng 1% tài liệu dài, dù schema được ép buộc. Bạn kiểm tra gì trước?',
      options: [
        'Lý do dừng và giới hạn đầu ra của các lần gọi đó',
        'Temperature, có thể quá cao đối với JSON',
        'System prompt có câu “chỉ trả về JSON” hay chưa',
        'Bộ parse có hỗ trợ object lồng nhau không',
      ],
      answer: 0,
      explanation: 'Việc ép buộc chỉ bao trùm câu trả lời đã hoàn tất. Tài liệu dài sinh câu trả lời dài, và chúng đụng giới hạn token giữa một giá trị. Lý do dừng cho biết điều đó. Temperature và câu chữ không còn quan trọng khi ngữ pháp quyết định token nào được phép.',
    },
    {
      question: 'Một prompt gồm tool, system prompt, một cuốn cẩm nang 20.000 token và câu hỏi, được cache tới hết cẩm nang. Có người sửa một từ trong system prompt. Yêu cầu kế tiếp sẽ ra sao?',
      options: [
        'Chỉ system prompt phải tính lại; tool và cẩm nang lấy từ cache',
        'Mọi thứ đọc từ cache, vì một từ thì dưới độ dài tối thiểu',
        'Yêu cầu thất bại cho tới khi mục cũ hết hạn',
        'System prompt và cẩm nang phải tính lại, vì cả hai nằm sau khác biệt đầu tiên',
      ],
      answer: 3,
      explanation: 'Một mục cache đại diện cho một phần đầu. Bản thân cẩm nang không đổi, nhưng văn bản đứng trước nó đã đổi, nên trạng thái đã lưu không còn khớp. Nhiều nhất thì phần tool đứng trước chỗ sửa dùng lại được, nếu từng có một phần đầu kết thúc ở đó được lưu.',
    },
    {
      question: 'Với giá ghi 1,25 và giá đọc 0,1 lần giá input, cần bao nhiêu yêu cầu có cùng phần đầu thì cache rẻ hơn không cache?',
      options: [
        'Một, vì token trong cache luôn rẻ hơn',
        'Hai: 1,25 + 0,1 nhỏ hơn 2',
        'Năm, vì tiền ghi phải gỡ lại từ từ',
        'Mười, vì mỗi lần đọc tốn một phần mười',
      ],
      answer: 1,
      explanation: 'Yêu cầu đầu tốn 1,25 P, nhiều hơn khi không cache. Yêu cầu thứ hai thêm 0,1 P, tổng cộng 1,35 P so với 2 P. Điều này chỉ đúng nếu yêu cầu thứ hai tới trong thời gian sống và bắt đầu bằng đúng những token đó.',
    },
  ],
};
