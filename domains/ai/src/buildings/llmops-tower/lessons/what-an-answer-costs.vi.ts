import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Bốn loại token' },
    {
      type: 'p',
      text: 'Nhà cung cấp tính tiền theo token, và không phải token nào cũng cùng giá. **Đầu vào** (input) là mọi thứ bạn gửi đi: chỉ dẫn, ví dụ, tài liệu, cuộc trò chuyện tới lúc đó. **Đầu vào lấy từ cache** là phần ở đầu mà nhà cung cấp vừa thấy ít lâu trước; nó chỉ tốn một phần nhỏ. **Đầu ra** (output) là thứ mô hình viết, đắt gấp mấy lần đầu vào vì phải tạo từng token một. **Token suy nghĩ** (thinking) là đầu ra mà người dùng không bao giờ thấy. Chúng bị tính tiền như phần nhìn thấy, và với một mô hình biết lập luận thì chúng thường là phần lớn hơn.',
    },
    {
      type: 'table',
      head: ['Loại', 'Mô hình lớn', 'Mô hình nhỏ', 'Ai quyết định số lượng'],
      rows: [
        ['Đầu vào, không có trong cache', '$4,00', '$0,40', 'bạn: prompt, tài liệu, lịch sử'],
        ['Đầu vào từ prompt cache', '$0,40', '$0,04', 'bạn: thứ tự các phần trong prompt'],
        ['Đầu ra nhìn thấy', '$20,00', '$2,00', 'công việc, định dạng bạn đòi, giới hạn'],
        ['Suy nghĩ', '$20,00', '$2,00', 'mô hình, và mức nỗ lực bạn cho phép'],
      ],
    },
    {
      type: 'p',
      text: 'Các giá này tính cho một triệu token. Chúng được bịa ra và làm tròn để bạn nhẩm được mọi phép tính; tỷ lệ giữa chúng thì ở mức thường gặp. Mọi ví dụ trong toà nhà này đều dùng chúng. Một số nhà cung cấp còn thu tiền cho việc ghi vào prompt cache, nên hãy đọc bảng giá trước khi chép lại một phép tính.',
    },
    { type: 'heading', text: 'Tính tay một hoá đơn' },
    {
      type: 'code',
      title: 'Một trợ lý trả lời 300.000 câu hỏi mỗi tháng',
      code: `một câu hỏi trên mô hình lớn
  đầu vào     6,000 token, trong đó 4,500 từ prompt cache
  đầu ra        300 nhìn thấy + 500 suy nghĩ

  1,500 × $4.00/M   = $0.0060
  4,500 × $0.40/M   = $0.0018
    300 × $20.00/M  = $0.0060
    500 × $20.00/M  = $0.0100
                      $0.0238

một tháng     300,000 × $0.0238  =  $7,140
  riêng phần suy nghĩ               $3,000   (42%)
  nếu không có prompt cache        $12,000`,
    },
    {
      type: 'p',
      text: 'Một bảng như vậy đáng giá hơn mọi danh sách mẹo, vì nó cho thấy thay đổi ở đâu mới có ý nghĩa. Ở đây phần dài nhất của yêu cầu, 4.500 token trong cache, lại là phần rẻ nhất. Xưởng Prompt giải thích cách giữ cho prompt luôn dùng được cache; nếu điều đó hỏng, hoá đơn này tăng thêm hai phần ba mà không có thêm một câu hỏi nào.',
    },
    {
      type: 'table',
      head: ['Thay đổi', 'Tiết kiệm mỗi tháng', 'Rủi ro'],
      rows: [
        ['Giảm nửa phần suy nghĩ, bớt 250 token', '$1.500', 'Câu khó sẽ kém đi. Hãy thử riêng theo độ khó, đừng nhìn số trung bình.'],
        ['Bớt 100 token nhìn thấy', '$600', 'Nhỏ. Người đọc thường còn thích hơn.'],
        ['Bớt 500 token đầu vào không có cache', '$600', 'Bạn đang bỏ phần khác nhau giữa các câu hỏi, nên hãy kiểm tra xem nó có thật sự thừa không.'],
        ['Bớt 500 token đầu vào có cache', '$60', 'Gần như không bõ công chạy một lượt đánh giá.'],
      ],
    },
    { type: 'heading', text: 'Những câu trả lời đã có sẵn' },
    {
      type: 'p',
      text: '**Cache chính xác** (exact cache) lưu câu trả lời hoàn chỉnh theo tất cả những gì đã tạo ra nó: câu chữ, mô hình, phiên bản prompt, các thiết lập và dữ liệu mà người dùng được phép xem. Nó không bao giờ đưa câu trả lời của một câu hỏi khác, và nó hiếm khi trúng, vì ít ai gõ y hệt một câu. **Cache ngữ nghĩa** (semantic cache) so ý nghĩa. Nó biến câu hỏi thành embedding, một dãy số đại diện cho ý nghĩa, và trả về câu trả lời đã lưu khi có một câu hỏi tương tự nằm trên ngưỡng. Nó trúng thường xuyên hơn nhiều. Cái giá là một loại lỗi mới: câu trả lời đúng, cho câu hỏi của người khác.',
    },
    {
      type: 'code',
      title: 'Khi nào cache ngữ nghĩa có lãi',
      code: `300,000 câu hỏi, 20% trúng = 60,000 lần trúng
tiết kiệm mỗi lần trúng            $0.0238
thiệt hại mỗi lần trúng sai        $2.00     (một cuộc gọi lên tổng đài)

trúng sai      tiết kiệm   thiệt hại   kết quả
0.3%   180     $1,428     −$  360      +$1,068
1.0%   600     $1,428     −$1,200      +$  228
3.0% 1,800     $1,428     −$3,600      −$2,172

điểm hoà vốn: $0.0238 / $2.00 = 1.2% trúng sai`,
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Trúng sai trông giống hệt thành công',
      text: 'Nó nhanh, không tốn tiền và không báo lỗi. Không gì trên dashboard cho thấy nó. Hãy gửi thêm một mẫu nhỏ trong số các lần trúng tới mô hình rồi so sánh. Không có một ngưỡng nào an toàn cho mọi câu hỏi, vì “huỷ đơn hàng” và “huỷ đơn hàng đã gửi đi rồi” nằm gần nhau hơn cả hai cách nói thật lòng của cùng một mong muốn. Hãy giữ ngoài cache mọi thứ phụ thuộc vào một con người, vào thời gian hay vào trạng thái đơn hàng, hoặc đưa các dữ kiện này vào phần khoá phải khớp hoàn toàn.',
    },
    { type: 'heading', text: 'Mô hình nhỏ đi trước' },
    {
      type: 'p',
      text: 'Phần lớn câu hỏi là dễ. Có hai cách tận dụng điều đó. **Router** (bộ định tuyến) quyết định trước khi trả lời xem sẽ hỏi mô hình nào; nó tốn ít, nhưng phải phán đoán một câu hỏi chưa ai thử. **Cascade** (dây chuyền) để mô hình nhỏ trả lời, kiểm tra kết quả, và chỉ hỏi mô hình lớn khi bước kiểm tra thấy nghi ngờ. Bước kiểm tra có thể là một luật (JSON có đọc được không, có dẫn nguồn không), một bộ phân loại, hoặc một câu hỏi thứ hai cho mô hình. Mọi thứ phụ thuộc vào việc nó bắt được bao nhiêu câu trả lời tệ.',
    },
    {
      type: 'code',
      title: 'Một cascade tốn bao nhiêu và làm được gì',
      code: `chỉ mô hình nhỏ      đúng 82%     $0.00238
chỉ mô hình lớn      đúng 94%     $0.02380
bước kiểm tra        bắt 75% câu sai, nghi oan 8% câu đúng, $0.00050
mô hình lớn trên phần được chuyển lên: đúng 80% (đây là những câu khó hơn)

chuyển lên   18% × 0.75 + 82% × 0.08       = 13.50% + 6.56%  = 20.06%
đúng         82% × 0.92 + 20.06% × 0.80    = 75.44% + 16.05% = 91.5%
chi phí      0.00238 + 0.00050 + 20.06% × 0.02380            = $0.00765`,
    },
    {
      type: 'table',
      head: ['', 'Nhỏ', 'Cascade', 'Lớn'],
      rows: [
        ['Chi phí mỗi câu hỏi', '$0,0024', '$0,0077', '$0,0238'],
        ['Đúng', '82%', '91,5%', '94%'],
        ['Chi phí mỗi câu trả lời đúng', '$0,0029', '$0,0084', '$0,0253'],
        ['Tính thêm $0,50 cho mỗi câu không giải quyết được', '$0,0924', '$0,0502', '$0,0538'],
      ],
    },
    {
      type: 'p',
      text: 'Tính theo token thì mô hình nhỏ thắng, còn ở dòng cuối nó đắt nhất, và đắt hơn hẳn. Ở đây cascade hơn mô hình lớn một chút, và chỉ khi mỗi câu không giải quyết được tốn dưới khoảng $0,64; trên mức đó, 2,5 điểm chất lượng đáng giá hơn số token. Cascade còn có một cái giá mà không bảng chi phí nào cho thấy. Người dùng không thấy gì cho tới khi câu trả lời của mô hình nhỏ viết xong và được kiểm tra. Với chat thì thường quá lâu, với việc chạy nền thì không sao.',
    },
    { type: 'heading', text: 'Việc có thể chờ' },
    {
      type: 'p',
      text: 'Các nhà cung cấp lớn bán giao diện **batch** (xử lý theo lô) cho những việc không có ai ngồi chờ: bạn nộp một tệp chứa hàng nghìn yêu cầu rồi lấy câu trả lời sau, chậm nhất trong 24 giờ và thường sớm hơn nhiều. Vào tháng 12 năm 2026, Anthropic, Google và OpenAI đều tính một nửa giá thường cho nó. Phân loại ticket của đêm qua, tóm tắt một kho lưu trữ và chạy bộ đánh giá là những việc thuộc về đây. Hãy tính trước việc một số yêu cầu hết hạn hoặc hỏng, và gắn cho mỗi yêu cầu một mã riêng của bạn, vì câu trả lời có thể về không theo thứ tự.',
    },
    { type: 'heading', text: 'Giá của một việc đã giải quyết xong' },
    {
      type: 'p',
      text: 'Giá mỗi triệu token nói được rất ít về việc một tính năng tốn bao nhiêu. Một mô hình rẻ hơn nhưng cần thử lần hai, cần prompt dài hơn hoặc cần người xử lý tiếp có thể lại là mô hình đắt. Hãy đếm những gì đã chi cho tới khi một việc được **giải quyết xong**: mọi lần gọi kể cả lần hỏng, mọi bước của agent, các bước kiểm tra, và thời gian của người tiếp nhận. Chia cho số việc đã giải quyết xong. Con số này so sánh được với giá trị của việc đó, và nó cũng là con số đúng để đặt cảnh báo. Hoá đơn tăng theo số người dùng là tin vui; giá mỗi việc giải quyết xong mà tăng thì là lỗi.',
    },
    {
      type: 'list',
      ordered: true,
      items: [
        'Viết ra hoá đơn của một yêu cầu điển hình, theo từng loại token.',
        'Gắn khách hàng, tính năng và phiên bản prompt vào mọi lần gọi, để sau này gom được chi phí.',
        'Rút ngắn phần đắt: trước hết là suy nghĩ và đầu ra, rồi tới đầu vào không có cache.',
        'Chuyển việc có thể chờ sang giao diện batch.',
        'Sau đó mới thêm cache, router và cascade. Mỗi thứ đều cần phép đo chất lượng riêng.',
      ],
    },
  ],
  check: [
    {
      question: 'Một yêu cầu tới mô hình lớn của bài này có 10.000 token đầu vào, trong đó 8.000 từ prompt cache, và 500 token đầu ra. Nó tốn bao nhiêu?',
      options: ['$0,0500', '$0,0112', '$0,0212', '$0,0132'],
      answer: 2,
      explanation: '2.000 × $4/M là $0,0080, 8.000 × $0,40/M là $0,0032 và 500 × $20/M là $0,0100. Cộng lại $0,0212. Không có cache thì sẽ là $0,05, còn $0,0112 là quên phần đầu ra.',
    },
    {
      question: 'Hoá đơn của một tính năng gồm 45% suy nghĩ, 25% đầu ra nhìn thấy, 20% đầu vào không có cache và 10% đầu vào có cache. Nhóm muốn dành một tuần để tiết kiệm. Bước đầu tiên tốt nhất là gì?',
      options: [
        'Đo chất lượng ở mức suy nghĩ thấp hơn, tách riêng câu dễ và câu khó',
        'Rút ngắn phần chỉ dẫn ở đầu prompt',
        'Bỏ các ví dụ khỏi phần prompt có cache',
        'Dịch prompt sang một ngôn ngữ cần ít token hơn',
      ],
      answer: 0,
      explanation: 'Khối lớn nhất là phần suy nghĩ, nên chỉ một phần nhỏ của nó đã đáng giá hơn toàn bộ phần có cache. Việc tách theo độ khó rất quan trọng, vì số trung bình che mất chuyện chỉ các câu khó bị ảnh hưởng. Phần đầu prompt chủ yếu nằm trong 10% có cache.',
    },
    {
      question: 'Một lần trúng của cache ngữ nghĩa tiết kiệm $0,01. Một lần trúng sai gây thiệt hại trung bình $0,80. Tỷ lệ trúng sai tối đa bao nhiêu thì cache vẫn có lãi?',
      options: ['8%', '1,25%', '12,5%', '0,8%'],
      answer: 1,
      explanation: 'Mỗi lần trúng tiết kiệm $0,01 và mỗi lần sai tốn $0,80, nên điểm hoà vốn là 0,01 / 0,80 = 1,25% tổng số lần trúng. Tỷ lệ này phải được đo bằng cách hỏi lại mô hình cho một mẫu trong số các lần trúng.',
    },
    {
      question: 'Vì sao cascade thường không hợp với một cuộc chat mà người dùng đọc theo từng chữ?',
      options: [
        'Mô hình lớn không thể tiếp tục một cuộc trò chuyện do mô hình nhỏ bắt đầu',
        'Mô hình nhỏ không hỗ trợ streaming',
        'Bước kiểm tra làm câu trả lời dài hơn, nên đắt hơn',
        'Những chữ đầu tiên chỉ hiện được sau khi câu trả lời của mô hình nhỏ viết xong và được kiểm tra',
      ],
      answer: 3,
      explanation: 'Thứ đã hiện ra thì không rút lại được, nên cả câu trả lời nhỏ phải được viết và đánh giá trước. Trong trường hợp xấu, sau đó mới tới lượt mô hình lớn. Router quyết định từ trước thì giữ được luồng.',
    },
    {
      question: 'Mô hình A tốn $0,02 mỗi trường hợp và giải quyết được 60%. Mô hình B tốn $0,05 và giải quyết được 95%. Mỗi trường hợp không xong được chuyển cho người và tốn $3. Phát biểu nào đúng?',
      options: [
        'A rẻ hơn, vì mỗi trường hợp tốn ít hơn 60%',
        'Tính cả phần của con người thì hai bên tốn gần như nhau',
        'A tốn $1,22 mỗi trường hợp, B tốn $0,20, nên B rẻ hơn khoảng sáu lần',
        'Không thể quyết định nếu chưa biết số token',
      ],
      answer: 2,
      explanation: 'A: 0,02 + 40% × $3 = $1,22. B: 0,05 + 5% × $3 = $0,20. Giá mô hình ở đây gần như không quan trọng, tỷ lệ giải quyết xong mới quyết định. Số token đã nằm sẵn trong chi phí mỗi trường hợp.',
    },
  ],
};
