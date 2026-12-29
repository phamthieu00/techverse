import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Mã 200 mà vẫn sai' },
    {
      type: 'p',
      text: 'Một dịch vụ bình thường hỏng thì thấy ngay: báo lỗi, timeout, trang trống. Một tính năng dựa trên mô hình có thể trả lời nhanh, với mã 200, văn phong trôi chảy, mà vẫn sai, hoặc tốn gấp mười lần hôm trước. Các dashboard quen thuộc không cho thấy điều đó. Cần đo thêm ba thứ: một yêu cầu đã đi qua những gì (**trace**), nó tiêu tốn bao nhiêu (**token và chi phí**), và câu trả lời có ra gì không (**chất lượng**). Tháp Quan sát trên đảo DevOps trình bày phần căn bản về metric, log và trace. Bài này nói về những điểm khác khi có mô hình.',
    },
    { type: 'heading', text: 'Một việc, một trace' },
    {
      type: 'p',
      text: '**Trace** mô tả một việc từ đầu tới cuối. Nó gồm nhiều **span**: mỗi phần việc có lúc bắt đầu và lúc kết thúc là một span, lồng vào nhau đúng như công việc đã lồng. Với mô hình, mỗi lần gọi mô hình là một span, mỗi lần tìm kiếm và mỗi tool mà agent dùng cũng vậy. Tất cả mang cùng một mã trace, và mã này phải đi theo công việc xuyên qua các hàng đợi và dịch vụ.',
    },
    {
      type: 'code',
      title: 'Một hồ sơ hoàn tiền dưới dạng trace',
      code: `span                          thời gian   vào (cache)      ra     chi phí
hồ sơ hoàn tiền 48213         9.2 s                              $0.0446
├─ chat main-large            2.9 s       4,000           180    $0.0196
├─ execute_tool get_order     0.1 s
├─ chat main-large            2.8 s       5,500 (4,000)   220    $0.0120
├─ tìm quy định hoàn tiền     0.3 s
└─ chat main-large            3.1 s       7,000 (5,500)   240    $0.0130

tool và tìm kiếm 0.4 s, mô hình 8.8 s: database nhanh hơn cũng không đổi được gì
đầu vào lớn dần sau mỗi bước, vì agent gửi lại toàn bộ lịch sử của nó`,
    },
    {
      type: 'p',
      text: 'Từ đây đọc được ba điều mà không số trung bình nào cho thấy. Thời gian nằm ở các mô hình. Bước đầu tiên đắt nhất, vì chưa có gì trong cache. Và số bước đẩy hoá đơn lên: một hồ sơ mười hai bước tốn hơn gấp đôi nhiều so với hồ sơ sáu bước, trừ khi cache hoạt động. Khi hoá đơn hay thời gian chờ có gì lạ, hãy mở những trace đắt nhất trước, và đặt một trace bình thường bên cạnh.',
    },
    { type: 'heading', text: 'Những cái tên mà bên khác cũng hiểu' },
    {
      type: 'p',
      text: 'OpenTelemetry, chuẩn chung cho trace và metric, có bộ **quy ước cho AI tạo sinh** (semantic conventions for generative AI): các tên thống nhất cho thuộc tính của những span này. Tháng 12 năm 2026, chúng nằm trong một repository riêng, với bản phát hành đầu tiên mang số 0.1.0 từ tháng 11 năm 2026, và trạng thái vẫn là “development”. Các tên đã đổi vài lần và sẽ còn đổi. Dù vậy vẫn nên dùng, vì các công cụ hiểu chúng, nhưng hãy viết chúng ở một chỗ duy nhất trong code và ghim phiên bản.',
    },
    {
      type: 'table',
      head: ['Thuộc tính', 'Ví dụ', 'Bạn cần nó để làm gì'],
      rows: [
        ['`gen_ai.operation.name`', '`chat`', 'phân biệt lần gọi mô hình, tool và agent'],
        ['`gen_ai.request.model`, `gen_ai.response.model`', '`main-large`', 'đã xin mô hình nào và mô hình nào thật sự trả lời'],
        ['`gen_ai.usage.input_tokens`, `gen_ai.usage.output_tokens`', '5.500 và 220', 'hoá đơn'],
        ['`gen_ai.usage.cache_read.input_tokens`', '4.000', 'nhận ra khi prompt cache ngừng hoạt động'],
        ['`gen_ai.response.time_to_first_chunk`', '0,6', 'khoảng chờ mà người dùng cảm thấy'],
        ['`gen_ai.response.finish_reasons`', '`length`', 'câu trả lời bị cắt cụt, với mã 200'],
        ['`gen_ai.prompt.version`', '15', 'bản phát hành nào gây ra'],
        ['`error.type`', '`timeout`', 'lỗi theo từng loại'],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Hai chỗ trống bạn phải tự lấp',
      text: 'Theo quy ước, một span có thể bao trùm cả một lần gọi **kèm những lần thử lại tự động** của thư viện client. Khi đó ba lần thử trông như một câu trả lời chậm, nên hãy ghi lại từng lần thử, tốt nhất là ở gateway. Và chưa có thuộc tính thống nhất nào cho chi phí. Hãy tính nó ngay lúc ghi span và lưu kèm phiên bản bảng giá. Ai tính sau sẽ dùng giá hôm nay cho những lần gọi của tháng trước.',
    },
    { type: 'heading', text: 'Giữ lại gì, và ai được đọc' },
    {
      type: 'p',
      text: 'Các bộ đếm số yêu cầu, token, chi phí và thời gian bao trùm **mọi** lần gọi; chúng rất nhỏ. Trace đầy đủ thì lớn, nên chỉ giữ một phần. Nếu quyết định ngay từ đầu công việc, bạn vứt đi đúng những trường hợp hiếm. Hãy quyết định ở cuối (**tail sampling**): giữ mọi việc bị hỏng, bị cắt cụt, đắt, chậm hoặc bị đánh dấu là tệ, và một hai phần trăm số còn lại. Nhớ rằng bộ sưu tập như vậy không phải mẫu công bằng. Số trung bình phải lấy từ bộ đếm, không bao giờ lấy từ những trace bạn giữ lại.',
    },
    {
      type: 'list',
      ordered: false,
      items: [
        'Prompt và câu trả lời chứa những gì người ta viết: tên, bệnh tật, mật khẩu. Vì vậy trong quy ước, phần nội dung **mặc định là tắt**. Hãy để nó tắt trong kho trace thông thường.',
        'Nếu cần nội dung để tìm lỗi, hãy đặt nó vào một kho riêng, ít người đọc được, có nhật ký ai đã đọc gì, và tự xoá sau vài ngày, không phải vài năm. Span chỉ giữ một tham chiếu.',
        'Xoá dữ liệu cá nhân trước khi ghi, không phải lúc hiển thị. Người yêu cầu xoá dữ liệu cũng có ý nói tới cả trace.',
        'Một mã chung như mã cuộc trò chuyện giúp bộ phận hỗ trợ tìm ra một trường hợp mà không phải lục nội dung của tất cả mọi người.',
      ],
    },
    { type: 'heading', text: 'Những cảnh báo đáng để thức dậy' },
    {
      type: 'table',
      head: ['Tín hiệu', 'Một cảnh báo tốt', 'Vì sao không dùng cái hiển nhiên'],
      rows: [
        ['Thời gian tới token đầu tiên', 'phân vị 95 theo từng tuyến, trong 10 phút', 'Số trung bình trộn câu hỏi ngắn với tài liệu dài'],
        ['Chi phí', 'đô la mỗi việc hoàn thành, so với cùng giờ tuần trước', 'Hoá đơn ngày chỉ tới khi ngày đã hết, và nó tăng theo thành công'],
        ['Số lần thử mỗi yêu cầu', 'trên 1,2 suốt 10 phút', 'Lỗi có thể vẫn bằng không trong khi mọi thứ đều phải thử ba lần'],
        ['Tỷ lệ tuyến fallback', 'trên 5% suốt nửa giờ', 'Không có gì hỏng, chỉ chậm hơn hoặc đắt hơn, nên không ai báo'],
        ['Câu trả lời bị cắt cụt', 'tỷ lệ `length` cao hơn mức thường', 'Chúng được tính là thành công'],
        ['Chất lượng', 'mẫu được chấm mỗi tuần, theo loại câu hỏi', 'Mẫu của một ngày quá nhỏ để cho thấy điều gì'],
      ],
    },
    {
      type: 'code',
      title: 'Hai phép tính đằng sau bảng trên',
      code: `Mục tiêu     99% câu trả lời chat bắt đầu trong 3 s và kết thúc không lỗi
Lưu lượng    300,000 câu trong 30 ngày, tức là được phép trượt 3,000 câu
Hôm nay      10% bị trượt: gấp mười lần tốc độ cho phép
             phần cho phép của 30 ngày sẽ hết sau 3 ngày: gọi người dậy

Chất lượng   200 câu được chấm mỗi ngày, 90% tốt
             độ bất định 1.96 × √(0.9 × 0.1 / 200)   = ±4.2 điểm
             1,400 câu trong một tuần                 = ±1.6 điểm`,
    },
    {
      type: 'p',
      text: 'Phép tính thứ nhất là **error budget** (ngân sách lỗi) mà Tháp Quan sát giải thích kỹ. Với một tính năng AI, hãy viết mục tiêu sao cho câu trả lời tệ cũng tính là trượt ở những chỗ bạn phát hiện được: sai định dạng, thiếu nguồn cần trích dẫn, phải có người vào xử lý thay. Phép tính thứ hai cho biết vì sao con số chất lượng của một ngày riêng lẻ không phải lý do để báo động. Cách lấy mẫu và chấm một mẫu như vậy là chủ đề của Thao trường Evaluation.',
    },
    { type: 'heading', text: 'Một bản phát hành không chỉ có code' },
    {
      type: 'p',
      text: 'Hành vi của một tính năng phụ thuộc vào prompt, mô hình và các thiết lập của nó, mô tả tool, index tìm kiếm và các luật của gateway. Nếu mỗi thứ tự thay đổi riêng, tới thứ Năm không ai nói được hôm thứ Ba đã chạy cái gì. Hãy coi chúng là một bản phát hành: một tệp ghi phiên bản của mọi phần, một con số, một lượt đánh giá, một đường quay về. Con số đó đi vào mọi span. Khi ấy câu hỏi đầu tiên của mọi cuộc điều tra, “từ lúc nào, và từ bản nào”, sẽ có câu trả lời.',
    },
    {
      type: 'p',
      text: 'Có một phần thay đổi mà không cần bạn làm gì. Nhà cung cấp **ngừng cung cấp các mô hình cũ**. Tháng 12 năm 2026, Anthropic hứa báo trước ít nhất 60 ngày với các mô hình đã phát hành công khai, OpenAI ít nhất sáu tháng với các mô hình phát hành chính thức, còn bản xem trước (preview) thì ngắn hơn nhiều. Sau ngày đó, lời gọi trả về lỗi. Hãy ghi đúng một phiên bản mô hình cụ thể trong cấu hình thay vì một bí danh tự dịch chuyển, giữ danh sách ngày ngừng của mọi thứ bạn dùng, và chạy bộ đánh giá với mô hình kế nhiệm ngay khi có thông báo, đừng để tới tuần cuối.',
    },
    { type: 'heading', text: 'Giờ đầu tiên của một sự cố' },
    {
      type: 'list',
      ordered: true,
      items: [
        '**Từ lúc nào?** Đặt đường biểu diễn cạnh danh sách bản phát hành, thay đổi giá và thông báo của nhà cung cấp. Kể cả những thay đổi “không thể liên quan”.',
        '**Ở đâu?** Gom theo tính năng, tuyến, mô hình, bản phát hành và khách hàng. Một lỗi chỉ xuất hiện trong một nhóm là đã giải thích được một nửa.',
        '**Chặn thiệt hại.** Quay về bản trước, tắt tính năng, hoặc đi vòng qua nhà cung cấp. Trần ngân sách giới hạn được hoá đơn, và nó cũng dừng luôn dịch vụ.',
        '**Đọc trace.** Ba cái tệ nhất và ba cái bình thường, từng lần gọi một.',
        '**Sửa nguyên nhân**, rồi biến vụ việc thành một bài test và một cảnh báo, để lần sau tìm ra sớm hơn.',
      ],
    },
  ],
  check: [
    {
      question: 'Số yêu cầu, lỗi và người dùng vẫn như thường, nhưng chi phí mỗi việc hoàn thành đã tăng gấp đôi từ sáng nay. Nhìn vào đâu thì dễ tìm ra lý do nhanh nhất?',
      options: [
        'Tải bộ xử lý của các máy chủ ứng dụng',
        'Thời gian trả lời trung bình của cả tháng',
        'Những trace đắt nhất hôm nay đặt cạnh những trace bình thường hôm qua, gom theo bản phát hành và tuyến',
        'Số lượt đăng nhập mỗi giờ',
      ],
      answer: 2,
      explanation: 'Chi phí nằm trong các lần gọi, và trace cho thấy có nhiều lần gọi hơn, nhiều token hơn, mô hình khác, hay bị thử đi thử lại. Gom theo bản phát hành và tuyến cho biết cần nhìn vào đâu. Các con số còn lại đã được thấy là bình thường hoặc không thể cho thấy điều này.',
    },
    {
      question: 'Trace của bạn có một span dài 24 giây cho một lần gọi mô hình thường chỉ mất 7 giây. Nhà cung cấp lại ghi nhận ba yêu cầu. Chuyện gì đã xảy ra?',
      options: [
        'Thư viện client tự thử lại, và span bao trùm tất cả các lần thử',
        'Nhà cung cấp đếm yêu cầu một lần cho mỗi loại token',
        'Đồng hồ của nhà cung cấp lệch vài giây',
        'Câu trả lời đi theo luồng, nên bị chia thành ba yêu cầu',
      ],
      answer: 0,
      explanation: 'Span của thao tác có thể bao gồm những lần thử lại tự động của thư viện. Chỉ khi ghi từng lần thử mới thấy được chúng, và đó là một lý do để thử lại ở gateway và tắt việc này trong thư viện.',
    },
    {
      question: 'Một nhóm giữ mọi trace hỏng và đắt, cùng 1% số còn lại. Từ đó họ tính ra 30% yêu cầu bị hỏng. Sai ở đâu?',
      options: [
        'Một phần trăm là quá ít; năm phần trăm sẽ cho tỷ lệ đúng',
        'Vì bảo vệ dữ liệu, không được lưu những yêu cầu bị hỏng',
        'Không sai gì, vì trace chính xác hơn bộ đếm',
        'Bộ sưu tập này cố ý chứa quá nhiều trường hợp hỏng, nên tỷ lệ phải lấy từ bộ đếm trên mọi yêu cầu',
      ],
      answer: 3,
      explanation: 'Tail sampling cố ý gom những trường hợp đáng chú ý. Trace giải thích vì sao một thứ hỏng; nó hỏng thường xuyên tới đâu thì chỉ bộ đếm mới biết. Giữ nhiều hơn phần còn lại chỉ làm sai số nhỏ đi chứ không xoá được.',
    },
    {
      question: 'Mục tiêu cho phép 1% câu trả lời tệ trong 30 ngày. Từ sáng nay có 6% câu tệ. Với tốc độ này, phần cho phép của 30 ngày, nếu còn nguyên, sẽ kéo dài bao lâu?',
      options: ['30 ngày', '5 ngày', '6 ngày', '12 giờ'],
      answer: 1,
      explanation: 'Câu tệ tới nhanh gấp sáu lần mức cho phép, nên ngân sách kéo dài 30 / 6 = 5 ngày. Đó là lý do để hành động trong hôm nay, và không nhất thiết phải giữa đêm.',
    },
    {
      question: 'Vì sao cấu hình nên ghi một phiên bản mô hình cụ thể thay vì bí danh như “latest”?',
      options: [
        'Vì bí danh bị tính giá cao hơn',
        'Vì bí danh không dùng được với streaming',
        'Vì phiên bản cụ thể không bao giờ bị ngừng',
        'Vì khi đó hành vi chỉ đổi khi bạn phát hành, sau lượt đánh giá của chính bạn',
      ],
      answer: 3,
      explanation: 'Bí danh dịch chuyển khi nhà cung cấp quyết định, không có bản phát hành nào ở phía bạn và không qua kiểm thử. Phiên bản cụ thể rồi cũng bị ngừng, nên ngày ngừng phải nằm trong danh sách. Nhưng khi đó thay đổi là một thay đổi có kế hoạch.',
    },
  ],
};
