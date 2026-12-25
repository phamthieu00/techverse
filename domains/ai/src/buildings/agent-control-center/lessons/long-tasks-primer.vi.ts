import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Context là một ngân sách' },
    {
      type: 'p',
      text: 'Bài đầu tiên của toà nhà này kết thúc với một vòng lặp chạy được. Bài này nói về những lượt chạy dài năm mươi hay hai trăm lượt gọi mô hình. Mô hình không nhớ gì giữa các lần gọi, nên ở mỗi lượt harness gửi lại tất cả: system prompt, định nghĩa tool, mọi câu trả lời trước và mọi kết quả tool. Toàn bộ văn bản đó là **context**. Nó có một giới hạn cứng là context window. Và từ rất lâu trước giới hạn đó, nó đã có một giới hạn mềm: hướng dẫn về context engineering của Anthropic mô tả context là một tài nguyên hữu hạn với lợi ích giảm dần, vì văn bản xung quanh càng dài thì mô hình càng khó tìm đúng một chi tiết. Vậy câu hỏi cho mỗi token không phải là “có vừa không?” mà là “bước tiếp theo có cần nó không?”.',
    },
    {
      type: 'p',
      text: 'Hoá đơn cũng đi theo vòng lặp đó. Nếu một yêu cầu bắt đầu với 4.000 token và mỗi lượt thêm 1.500, thì từng yêu cầu tăng theo đường thẳng, còn **tổng** của chúng tăng theo bình phương số lượt. Prompt caching làm phần lặp lại rẻ đi, nhưng không miễn phí. Cột cuối dùng hệ số tiêu chuẩn của Anthropic tại thời điểm viết bài: ghi vào cache năm phút tốn 1,25 lần giá input, đọc từ cache tốn 0,1 lần. Vài mô hình mới hơn chỉ tính 0,05 lần hoặc thấp hơn khi đọc.',
    },
    {
      type: 'table',
      head: ['Số lượt', 'Yêu cầu cuối', 'Tổng token input', 'Tính tiền như, khi cache hoàn hảo'],
      rows: [
        ['10', '17.500', '107.500', '30.875'],
        ['20', '32.500', '365.000', '73.875'],
        ['40', '62.500', '1.330.000', '204.875'],
        ['80', '122.500', '5.060.000', '646.875'],
      ],
    },
    { type: 'heading', text: 'Bốn cách để giữ context nhỏ' },
    {
      type: 'table',
      head: ['Cách làm', 'Nó làm gì', 'Có thể mất gì'],
      rows: [
        ['**Đọc đúng lúc cần** (just in time)', 'giữ đường dẫn file, id và câu truy vấn trong context, chỉ nạp nội dung khi một bước cần tới', 'không mất gì, nhưng mỗi lần tra tốn một lượt'],
        ['**Xoá kết quả tool cũ**', 'thay các kết quả cũ nhất bằng một dòng giữ chỗ ngắn; bản thân các lời gọi vẫn còn thấy', 'những chi tiết không ai ghi lại; có thể đọc lại'],
        ['**Compaction**', 'cho một mô hình tóm tắt lịch sử rồi làm tiếp từ bản tóm tắt', 'bất cứ thứ gì bản tóm tắt bỏ sót, và mất hẳn'],
        ['**Ghi chú ngoài context**', 'agent ghi phát hiện và tiến độ vào một file hoặc kho lưu trữ rồi đọc lại', 'chỉ những gì chưa từng được ghi'],
      ],
    },
    {
      type: 'p',
      text: 'Hãy bắt đầu với hai cách đầu. Kết quả tool thường là phần lớn nhất của một lượt chạy dài, và ít hữu ích nhất sau khi đã được dùng xong, còn một kết quả bị xoá thì có thể lấy lại lần nữa. Nhưng việc xoá có một cái giá dễ bị bỏ qua. Prompt cache so khớp từ đầu yêu cầu cho tới chỗ khác biệt đầu tiên. Thay một kết quả ở gần đầu là mọi thứ phía sau bị tính như mới. Vì vậy hãy xoá thưa, và mỗi lần xoá thật nhiều. Ví dụ trong Claude API, việc xoá kết quả tool mặc định bắt đầu ở 100.000 token input và giữ lại ba lần dùng tool mới nhất, và một thiết lập tên `clear_at_least` bỏ qua những lần xoá được quá ít, không đáng để mất cache.',
    },
    { type: 'heading', text: 'Một bản tóm tắt làm mất những gì' },
    {
      type: 'p',
      text: '**Compaction** là cách mạnh nhất trong bốn cách, và là cách duy nhất không thể hoàn tác. Bộ tóm tắt phải phán đoán điều gì sẽ quan trọng về sau, mà nó phán đoán dựa trên những gì đã quan trọng tới lúc này. Tiến độ, các file gần đây và lỗi đang mở trông có vẻ quan trọng. Một câu như “đừng đụng tới `payments-api`, nó bị đóng băng tới thứ Hai” thì không, nếu `payments-api` còn chưa được nhắc tới. Lần gọi mô hình kế tiếp nhận được một bản tóm tắt gọn gàng, chắc chắn, thiếu đúng câu đó. Không có khoảng trống nào để nhận ra, nên agent không hỏi. Nó không phải là không vâng lời; nó chưa từng được bảo.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Ràng buộc không được nằm trong phần bị tóm tắt',
      text: 'Hãy rút các luật ra khỏi cuộc hội thoại ngay từ đầu: thứ gì không được đụng tới, các giới hạn, thế nào là xong. Giữ chúng **nguyên văn** trong system prompt hoặc trong một file ghi chú mà harness nạp lại sau mỗi lần compaction. Bản tóm tắt dài hơn chỉ trì hoãn việc mất mát, vì bản tóm tắt lại bị tóm tắt tiếp. Và khi một luật thật sự quan trọng, hãy để chính tool áp đặt nó, để việc quên không gây hậu quả gì.',
    },
    {
      type: 'code',
      title: 'Một file ghi chú sống sót qua mọi lần compaction',
      code: `# progress.md, nạp lúc bắt đầu và sau mỗi lần compaction

## Luật (chép từ người dùng, không diễn đạt lại)
- Đừng đụng tới payments-api, nó bị đóng băng tới thứ Hai.
- Mỗi dịch vụ một thay đổi. Báo cáo giá trị cũ của từng cái.

## Đã xong
dịch vụ       giá trị cũ  thay đổi
orders-api    30s         CH-1041
catalog-api   10s         CH-1042

## Tiếp theo
cart-api (đã đọc config, chưa mở thay đổi)`,
    },
    {
      type: 'p',
      text: 'Ghi chú tốt có hình thức cố định. Với các agent viết code làm việc qua nhiều phiên, kỹ sư của Anthropic dùng một file tiến độ, lịch sử git, và một danh sách tính năng dạng JSON mà trong đó agent chỉ được sửa trường `passes`. Văn bản tự do mời gọi mô hình viết lại chính mục tiêu của mình; một danh sách chỉ có một trường được sửa thì không. Hãy kiểm thử cả compaction: cố ý chạy nó giữa một lượt chạy đã ghi lại, rồi hỏi về các luật, việc còn dang dở và quyết định gần nhất. Điều gì agent không trả lời được thì bản tóm tắt đã làm mất.',
    },
    { type: 'heading', text: 'Sub-agent: thêm một context, không phải thêm một bộ não' },
    {
      type: 'p',
      text: '**Sub-agent** là cùng vòng lặp đó với một context riêng, trống rỗng. Một **orchestrator** (agent điều phối, hay lead) chia việc, khởi động các worker, rồi ghép kết quả lại. Có hai thứ để được lợi. Các phần độc lập chạy cùng lúc. Và một worker có thể đọc năm mươi trang rồi trả về một trang, nên bốn mươi chín trang kia không bao giờ vào context của lead. Anthropic nêu mức thường gặp của các báo cáo là 1.000 tới 2.000 token.',
    },
    {
      type: 'sequence',
      title: 'Những gì đi qua ranh giới giữa hai context',
      actors: ['Người dùng', 'Lead', 'Worker', 'Tool'],
      messages: [
        { from: 0, to: 1, label: 'mục tiêu, luật, mong muốn', note: 'chỉ lead từng thấy những thứ này' },
        { from: 1, to: 2, label: 'bản giao việc (brief)', note: 'tất cả những gì worker biết' },
        { from: 2, to: 3, label: 'hàng chục lần đọc', note: 'chúng ở lại trong context của worker' },
        { from: 3, to: 2, label: 'kết quả lớn' },
        { from: 2, to: 1, label: 'một báo cáo ngắn', note: 'tất cả những gì lead biết được' },
        { from: 1, to: 0, label: 'một câu trả lời' },
      ],
    },
    {
      type: 'p',
      text: 'Hai mũi tên giữa lead và worker đều là chỗ thông tin bị mất. Worker không biết người dùng đã nói gì, lead đã loại trừ những gì, hay một worker khác đang sửa gì ngay lúc này. Vì vậy một bản giao việc dùng được phải nêu mục tiêu, định dạng của câu trả lời, tool và nguồn cần dùng, giới hạn của phần việc, và **mọi luật của người dùng có thể áp dụng tới**. Báo cáo cũng cần được chăm chút như thế: đã làm gì, chưa làm gì, bằng chứng nằm ở đâu. “Xong” không phải là một báo cáo.',
    },
    {
      type: 'table',
      head: ['Tình huống', 'Nên chọn', 'Vì sao'],
      rows: [
        ['Nghiên cứu rộng với các câu hỏi độc lập', 'lead cùng các worker', 'các phần không phụ thuộc nhau, và phần lớn những gì đã đọc có thể quên đi'],
        ['Một thay đổi xuyên qua phần code gắn chặt với nhau', 'một agent', 'quyết định sau phụ thuộc quyết định trước; các worker sẽ mâu thuẫn nhau'],
        ['Nhiều mục giống nhau và tách rời', 'các worker, hoặc một vòng lặp code bình thường', 'nếu đã biết trước các bước thì không cần mô hình nào lập kế hoạch'],
        ['Một việc dài, chỉ đơn giản là quá lớn so với window', 'một agent có xoá kết quả cũ và ghi chú', 'một lần bàn giao làm mất nhiều hơn là việc xoá'],
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Chia việc thì tốn token',
      text: 'Mỗi worker trả tiền cho system prompt riêng, cho việc tự đọc phần tài liệu chung, và cho báo cáo của nó. Anthropic đo được các agent của họ dùng khoảng 4 lần số token của một cuộc chat, và hệ thống nghiên cứu nhiều agent dùng khoảng 15 lần. Cũng trong bài đó, bản nhiều agent đạt điểm cao hơn 90,2% so với một agent trên bộ đánh giá nghiên cứu nội bộ của họ, và họ nêu phần lớn việc viết code là loại không phù hợp. Hãy dùng nó để mua thời gian và context sạch, không phải để tiết kiệm.',
    },
    { type: 'heading', text: 'Sự cố, checkpoint và tác dụng bị lặp lại' },
    {
      type: 'p',
      text: 'Một công việc kéo dài cả giờ sẽ có lúc bị ngắt: một lần deploy, một rate limit, một kết nối bị rớt. **Checkpoint** lưu trạng thái ra ngoài tiến trình sau mỗi bước hoàn thành: các tin nhắn hoặc ghi chú, vị trí, và id của những gì đã tạo. Sau sự cố, harness nạp checkpoint gần nhất thay vì trả tiền lại cho cả lượt chạy. Nhưng một checkpoint luôn chậm hơn thực tế một chút. Nếu tiến trình chết giữa “thay đổi đã được gửi” và “trạng thái đã được lưu”, agent chạy tiếp sẽ gửi thay đổi lần nữa. Từ phía agent thì không thể lấp kín khe hở đó, nên tool phải **idempotent** (lặp lại mà không gây thêm tác dụng): bài đầu tiên đã giới thiệu key khiến một lời gọi lặp lại nhận về kết quả của lần đầu. Với các lượt chạy dài, hãy tạo key từ id của công việc và từng mục, như `job-318:orders-api`. Id của công việc giữ nguyên khi chạy tiếp, còn lượt chạy tiếp có thể mang run id mới và tool call id mới.',
    },
    {
      type: 'list',
      items: [
        '**Trace mọi yêu cầu, không chỉ câu trả lời.** Ở mỗi lượt hãy log token input, token lấy từ cache, tool được gọi, và các sự kiện như `compacted` hay `cleared`. Chỗ kích thước yêu cầu tụt xuống là lúc có thứ gì đó đã bị quên.',
        '**Giữ nguyên yêu cầu của vài lượt.** Một luật có nằm trong context hay không là việc tìm kiếm trong văn bản đó, không phải chuyện ý kiến.',
        '**Nối worker với lead của nó.** Mỗi worker có trace id riêng và id của trace cha, với bản giao việc là mục đầu tiên.',
        '**Đặt giới hạn cho cả công việc**, không chỉ cho từng lượt chạy: tổng token, tổng thời gian, số worker. Mười worker, mỗi cái có giới hạn hợp lý, vẫn có thể tiêu sạch ngân sách.',
        '**Đánh giá trạng thái cuối.** Hãy đếm những gì có thật trong hệ thống đích: 24 dịch vụ, 23 thay đổi, một cái bỏ qua. Báo cáo do agent viết chỉ là một lời khẳng định.',
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Toà nhà này đơn giản hoá những gì',
      text: 'Phần minh hoạ, bài thực hành và thử thách dùng một agent dựa trên luật với các kích thước tự đặt: window 64.000 token, 3.000 token cho một config, sáu giây mỗi lượt. Bản tóm tắt của nó có số chỗ cố định và giữ chi tiết mới nhất trước. Một bộ tóm tắt thật là một mô hình và lựa chọn khó đoán hơn, khi thì tốt hơn, khi thì tệ hơn. Còn phép tính về yêu cầu lớn dần, cache và việc lặp lại thì là thật.',
    },
  ],
  check: [
    {
      question: 'Mỗi lượt của một agent thêm cùng một số token. Bạn tăng gấp đôi số lượt. Tổng token input thay đổi thế nào?',
      options: [
        'Tăng gấp đôi, vì mỗi lượt thêm một lượng như nhau',
        'Giữ nguyên nếu context window đủ lớn',
        'Tăng lên gần gấp bốn, vì mỗi yêu cầu lặp lại toàn bộ lịch sử',
        'Gấp đôi nếu có prompt caching, gấp bốn nếu không',
      ],
      answer: 2,
      explanation: 'Mỗi yêu cầu chứa mọi yêu cầu trước nó, nên tổng tăng theo bình phương số lượt. Cache làm giảm giá của các token lặp lại. Nó không thay đổi số token được gửi đi.',
    },
    {
      question: 'Sau một lần compaction, agent vi phạm một luật mà người dùng đưa ra trong tin nhắn đầu tiên. Cách sửa nào đáng tin nhất cho mọi lượt chạy, dài hay ngắn?',
      options: [
        'Giữ luật nguyên văn trong một file được nạp lại sau mỗi lần compaction',
        'Bắt đầu compaction muộn hơn, để nó xảy ra ít hơn',
        'Cho bộ tóm tắt viết dài gấp đôi',
        'Lúc bắt đầu, yêu cầu agent xác nhận rằng nó đã hiểu luật',
      ],
      answer: 0,
      explanation: 'Ngưỡng muộn hơn và bản tóm tắt dài hơn chỉ đẩy việc mất luật sang một lượt chạy dài hơn, còn lời xác nhận chỉ là thêm một tin nhắn sẽ bị tóm tắt. Luật phải nằm ở chỗ mà compaction không viết lại.',
    },
    {
      question: 'Một harness xoá kết quả tool cũ nhất ở từng lượt một. Các yêu cầu vẫn nhỏ, nhưng hoá đơn tăng lên. Vì sao?',
      options: [
        'Dòng giữ chỗ tốn nhiều token hơn kết quả',
        'Mô hình phải sinh lại kết quả đã bị xoá',
        'Việc xoá được tính là một lời gọi tool và bị tính tiền như output',
        'Mỗi lần xoá làm thay đổi văn bản ở gần đầu, nên phần cache phía sau nó lần nào cũng bị mất',
      ],
      answer: 3,
      explanation: 'Cache chỉ khớp tới chỗ khác biệt đầu tiên. Thỉnh thoảng mới xoá, và xoá nhiều một lúc, thì cũng chỉ thỉnh thoảng mới mất cache.',
    },
    {
      question: 'Một agent lưu checkpoint sau mỗi bước. Nó bị sập ngay sau khi gửi một yêu cầu thay đổi, rồi được chạy tiếp. Điều gì ngăn được thay đổi thứ hai?',
      options: [
        'Checkpoint, vì nó chứa mọi bước đã hoàn thành',
        'Một key tạo từ công việc và từng mục, mà server thay đổi nhận ra được',
        'Một context lớn hơn, trong đó agent thấy được rằng mình đã gửi thay đổi',
        'Lưu checkpoint trước khi gửi yêu cầu thay vì sau đó',
      ],
      answer: 1,
      explanation: 'Sự cố rơi vào giữa tác dụng và việc ghi nhận, nên trạng thái đã lưu nói là “chưa làm”. Lưu trước khi gửi chỉ lật ngược vấn đề: sự cố khi đó để lại một thay đổi được ghi nhận mà chưa từng thực hiện. Chỉ phía nhận mới nhận ra được sự lặp lại.',
    },
  ],
};
