import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Kỳ thi đã xong, công việc mới bắt đầu' },
    {
      type: 'p',
      text: 'Bài đầu tiên của toà nhà này kết thúc với một cánh cổng: phiên bản tốt hơn một cách đo được trên các ví dụ held-out thì được phát hành. Cánh cổng đó trả lời một câu hỏi, “nó có tốt hơn trên những câu hỏi ta đã gom không?”. Sau khi phát hành còn những câu hỏi khác. Người ta có thật sự giải quyết được vấn đề không? Tháng sau nó có còn chạy tốt không, khi các câu hỏi, mô hình phía sau API và có thể cả bộ chấm đều đã thay đổi? Bài này nói về việc đo ở chính nơi câu trả lời được dùng, và về việc đưa những gì tìm thấy ở đó trở lại bộ test.',
    },
    { type: 'heading', text: 'Bốn cách thử một thay đổi trên lưu lượng thật' },
    {
      type: 'table',
      head: ['Cách làm', 'Ai thấy phiên bản mới', 'Cho thấy được gì', 'Không cho thấy được gì'],
      rows: [
        ['**Chạy shadow**', 'không ai; nó nhận một bản sao của các yêu cầu', 'chất lượng, độ dài, chi phí và tốc độ trên câu hỏi hôm nay', 'người ta phản ứng ra sao, và lỗi nằm sau các tool đã thay bằng stub'],
        ['**Canary**', 'một phần nhỏ, trong thời gian ngắn', 'sập, lời gọi tool thất bại, trả lời chậm', 'khác biệt nhỏ về chất lượng; dữ liệu không đủ'],
        ['**A/B test**', 'một tỷ lệ cố định, ngẫu nhiên, trong thời gian đã định', 'người dùng có được lợi hơn không', 'vì sao; muốn biết thì phải đọc hội thoại'],
        ['**Phát hành toàn bộ**', 'tất cả mọi người', 'các vấn đề hiếm gặp', 'một phép so sánh, vì không còn ai dùng bản cũ'],
      ],
    },
    {
      type: 'p',
      text: 'Hãy dùng chúng theo thứ tự này, vì bước sau mà hỏng thì tốn kém hơn bước trước. Khi chạy shadow, hãy thay mọi tool có ghi bằng một bản giả (stub), nếu không khách sẽ được hoàn tiền hai lần. Cuốn SRE workbook của Google mô tả canary là việc triển khai một thay đổi ở một phần và trong thời gian giới hạn, cùng với việc đánh giá nó, và nửa sau thường bị quên: hãy quyết định **trước khi** bắt đầu những con số nào được so với nhóm đối chứng và tới giá trị nào thì thay đổi tự quay lui. Hãy phát hành prompt, model id, thiết lập và định nghĩa tool như một đơn vị có phiên bản. Nếu không, chẳng ai nói được quay lui là quay về đâu.',
    },
    { type: 'heading', text: 'Một A/B test xứng với tên gọi' },
    {
      type: 'list',
      items: [
        '**Chia theo người, không theo tin nhắn.** Nếu từng cuộc trò chuyện được chia lại, một khách sẽ gặp cả hai phiên bản, và hành vi về sau chẳng thuộc về bên nào. Hãy dùng hash của mã khách hàng.',
        '**Chọn một metric chính có ý nghĩa với người dùng**, như “không liên hệ lại về cùng vấn đề trong ba ngày”. Nó chậm hơn một điểm số. Đó là cái giá của việc đo đúng thứ cần đo.',
        '**Thêm guardrail.** Một metric guardrail không cần tốt lên; nó chỉ không được xấu hơn một giới hạn đã thống nhất. Thời gian phản hồi, chi phí mỗi cuộc trò chuyện, khiếu nại và số lần chuyển cho người thật là những ví dụ quen thuộc. Thiếu chúng, bạn sẽ phát hành một cải tiến mà không ai chờ nổi.',
        '**Chốt trước kích thước và ngày kết thúc**, và chạy trọn tuần, vì khách Chủ nhật hỏi khác khách thứ Ba.',
        '**Kiểm tra việc chia nhóm trước tiên.** Nếu bạn định chia 50:50 mà hai nhóm lệch nhau nhiều hơn mức ngẫu nhiên giải thích được, thì bộ chia hoặc log đã hỏng, và không con số nào khác đáng tin nữa.',
      ],
    },
    {
      type: 'code',
      title: 'Thí nghiệm phải lớn tới đâu?',
      code: `hôm nay giải quyết được 72%, mức ý nghĩa 5%, power 80%, hai nhóm bằng nhau

tăng lên 77%    khoảng   1,200 cuộc trò chuyện mỗi nhóm
tăng lên 74.5%  khoảng   4,900
tăng lên 73%    khoảng  31,300
(mỗi khách một cuộc trò chuyện; nếu nhiều hơn thì cần mẫu lớn hơn)

tác động nhỏ đi một nửa thì cần lưu lượng gấp khoảng bốn lần

xem và dừng ở lần đầu p < 0.05, khi hoàn toàn không có tác động:
  1 lần xem     5% người thắng giả
  5 lần xem    14%
 10 lần xem    19%
 20 lần xem    25%`,
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Đừng dừng ở ngày đẹp đầu tiên',
      text: 'Nửa sau của khung trên là lỗi phổ biến nhất trong các thí nghiệm online. Giá trị p bằng 0,05 chỉ giữ đúng lời hứa cho **một** lần xem, vào thời điểm đã định. Ai kiểm tra hằng ngày và dừng ở giá trị đẹp đầu tiên là đang phát hành những dao động ngẫu nhiên. Bạn có thể xem guardrail mỗi ngày, để kịp ngăn thiệt hại. Nếu muốn quyết định sớm cả với metric chính, hãy dùng phương pháp được làm ra cho việc đó, gọi là kiểm định tuần tự (sequential test). Cách đọc biểu đồ của một thí nghiệm đã xong có ở Nhà trưng bày Trực quan hoá trên Lục địa Dữ liệu.',
    },
    { type: 'heading', text: 'Phản hồi là một mẫu tự chọn lấy mình' },
    {
      type: 'table',
      head: ['Tín hiệu', 'Ví dụ', 'Nó đánh lừa bạn thế nào'],
      rows: [
        ['Trực tiếp', 'nút đánh giá, số sao, bình luận', 'ít người đánh giá, và người không hài lòng đánh giá nhiều hơn; tỷ lệ phụ thuộc vào cái nút'],
        ['Gián tiếp', 'hỏi lại, chép câu trả lời, gọi tổng đài, bỏ đi', 'có mặt đủ mọi người, nhưng bạn phải đoán ý nghĩa'],
        ['Kết quả', 'ticket không bị mở lại, đặt chỗ hoàn tất', 'gần sự thật nhất, và nhiều ngày sau mới có'],
        ['Xem lại', 'con người hoặc một judge chấm một mẫu', 'chậm và tốn kém, và chỉ tốt bằng chính rubric'],
      ],
    },
    {
      type: 'p',
      text: 'Còn một cái bẫy thứ hai: thứ người ta **thích** không phải lúc nào cũng là thứ giúp được họ. Trong một nghiên cứu về năm trợ lý AI, cả con người lẫn các mô hình ưu tiên (preference model) học từ lựa chọn của họ đôi khi chuộng một câu trả lời viết thuyết phục và đồng tình với người dùng hơn một câu trả lời đúng. Vì vậy, một nhóm tối ưu theo nút đánh giá có thể đang dạy trợ lý của mình nịnh. Hãy dùng nút đánh giá để tìm những cuộc trò chuyện đáng đọc, và dùng kết quả để quyết định.',
    },
    {
      type: 'p',
      text: 'Khi xem lại hội thoại, hãy lấy **hai mẫu**. Mẫu ngẫu nhiên cho bạn tỷ lệ thật, nhưng phần lớn hội thoại trong đó đều ổn và tẻ nhạt. Mẫu có chủ đích, gồm câu hỏi lặp lại, lời lẽ bực bội, vòng lặp tool dài và hành động bị từ chối, tìm ra lỗi rất nhanh. Đừng bao giờ gộp hai mẫu mà không có trọng số: nếu ca khó chiếm 15% lưu lượng nhưng một nửa mẫu của bạn, trung bình thẳng sẽ mô tả một công ty đang khủng hoảng. Hãy tính mỗi nhóm theo tỷ trọng của nó trong lưu lượng.',
    },
    { type: 'heading', text: 'Judge cần được sát hạch, hết lần này tới lần khác' },
    {
      type: 'p',
      text: 'Một mô hình chấm câu trả lời là một dụng cụ đo, và dụng cụ đo thì phải hiệu chuẩn nhiều lần. Bài đầu tiên đã giới thiệu Cohen’s kappa cho việc đó. Trên production có thêm ba điều. Mỗi tháng hãy gán nhãn vài chục cuộc trò chuyện **mới**, vì mức đồng thuận trên câu trả lời năm ngoái nói rất ít về hôm nay. Hãy tính kappa **theo từng nhóm**, cho câu trả lời dài và ngắn hoặc theo ngôn ngữ: một judge có thể đồng thuận tốt về tổng thể mà vẫn cho qua gần như mọi câu trả lời dài. Và hãy chờ đợi việc rubric thay đổi. Các nhà nghiên cứu quan sát người chấm đầu ra của mô hình thấy rằng chính các tiêu chí thay đổi ngay trong lúc chấm, nên hãy ghi lại mỗi nhãn thuộc về phiên bản rubric nào.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Chọn theo một điểm số sẽ làm đổi ý nghĩa của điểm số đó',
      text: 'Nếu bản phát hành nào cũng là ứng viên judge thích nhất, trợ lý sẽ trôi dần về khẩu vị của judge, từng bản một, mà không ai động vào judge. Điểm số tăng, còn khách thì viết lại lần thứ hai. Hãy luôn đặt judge cạnh một tín hiệu mà nó không tác động được. Khi hai bên tách xa nhau, hãy ngừng phát hành và đọc hội thoại. Thử thách của toà nhà này diễn lại đúng chuyện đó.',
    },
    { type: 'heading', text: 'Ba thứ bị trôi (drift)' },
    {
      type: 'table',
      head: ['Thứ gì dịch chuyển', 'Bạn nhận ra bằng cách nào', 'Cần làm gì'],
      rows: [
        ['**Các câu hỏi**: sản phẩm mới, ngôn ngữ khác, mùa khác', 'cơ cấu chủ đề thay đổi; nhiều câu trả lời kiểu “tôi không biết” hơn', 'lấy một mẫu mới và thêm các chủ đề mới vào bộ test'],
        ['**Mô hình của trợ lý**: nhà cung cấp cập nhật thứ nằm sau một cái tên', 'bộ test cố định cho kết quả khác dù không có gì được phát hành', 'dùng model id có ngày tháng, chạy một bộ nhỏ mỗi ngày, lên kế hoạch cho lúc mô hình bị ngừng'],
        ['**Judge**: mô hình hoặc prompt khác', 'điểm của các câu trả lời cũ **không đổi** lại thay đổi', 'giữ 100 câu trả lời đã chấm làm mốc neo và chấm lại chúng mỗi tháng'],
      ],
    },
    {
      type: 'p',
      text: 'Trên biểu đồ cả ba trông giống hệt nhau: một đường bị bẻ cong. Muốn tách chúng ra, hãy giữ yên mọi thứ còn lại. Câu hỏi cũ, câu trả lời cũ, điểm mới: do judge. Câu hỏi cũ, câu trả lời mới, điểm mới: do mô hình. Chỉ câu hỏi là mới: do thế giới. Tác động có thể rất lớn. Một nghiên cứu năm 2023 đặt cùng những câu hỏi cho hai phiên bản của cùng một dịch vụ mô hình thương mại, cách nhau ba tháng. Ở một bài toán, phân biệt số nguyên tố với hợp số, độ chính xác tụt từ 84% xuống 51%.',
    },
    { type: 'heading', text: 'Từ sự cố thành ca test, mà không có khách hàng trong đó' },
    {
      type: 'sequence',
      title: 'Vòng lặp sau khi phát hành',
      actors: ['Production', 'Log', 'Con người', 'Bộ test', 'Cổng phát hành'],
      messages: [
        { from: 0, to: 1, label: 'cuộc trò chuyện, đã che dữ liệu', note: 'phiên bản prompt, model id, tool, chi phí' },
        { from: 1, to: 2, label: 'mẫu ngẫu nhiên và mẫu có chủ đích' },
        { from: 2, to: 3, label: 'lỗi trở thành một ca test', note: 'được viết lại, kèm hành vi mong đợi' },
        { from: 3, to: 4, label: 'chạy trước mỗi lần phát hành' },
        { from: 4, to: 0, label: 'phiên bản tiếp theo' },
      ],
    },
    {
      type: 'p',
      text: 'Một ca test tốt thì nhỏ và đã được chứng minh: phiên bản hỏng trượt nó, phiên bản đã sửa vượt qua, và nó nêu hành vi mong đợi chứ không phải một câu trả lời nguyên văn. Hãy gộp các ca trùng, nếu không một sự cố ồn ào sẽ lấn át mọi thứ khác. Và hãy giữ một phần ca mới tránh xa những người viết prompt; nếu không, bộ held-out sẽ lặng lẽ biến thành bộ huấn luyện.',
    },
    {
      type: 'p',
      text: 'Mọi điều trên đều cần log hội thoại, mà người ta kể cho trợ lý nhiều hơn những gì họ sẽ điền vào một biểu mẫu. Vì vậy trước hết hãy quyết định bạn cần gì. Che tên, số và địa chỉ **trước khi** lưu, giữ văn bản thô vài ngày chứ không phải vài năm, giới hạn ai được đọc và ghi lại ai đã đọc, và cho người dùng biết rằng hội thoại có được xem lại. Việc che dữ liệu không bao giờ trọn vẹn: một câu chuyện có thể chỉ ra một người mà không cần tên. Vì thế ca test được viết lại chứ không sao chép. Cách đó cũng giúp bộ test vẫn dùng được khi một khách yêu cầu xoá dữ liệu của mình.',
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Toà nhà này đơn giản hoá những gì',
      text: 'Phần minh hoạ, bài thực hành và thử thách mô phỏng một trợ lý có chất lượng thật được ghi sẵn, để mỗi quyết định có thể được đánh dấu đúng hay sai. Các mức tác động, con số 40% còn nhìn thấy được khi chia theo cuộc trò chuyện thay vì theo khách, và tỷ lệ cho qua của các judge đều được đặt ra. Kích thước mẫu, giá trị p và kappa thì được tính bằng các công thức thông dụng.',
    },
  ],
  check: [
    {
      question: 'Một A/B test được lên kế hoạch 14 ngày. Ngày thứ 5, metric chính cho p = 0,03 nghiêng về ứng viên, và một đồng nghiệp muốn phát hành. Câu trả lời nào tốt nhất?',
      options: [
        'Phát hành, vì p dưới 0,05',
        'Phát hành cho một nửa số khách và tiếp tục kiểm tra mỗi ngày',
        'Chờ tới ngày kết thúc đã định, vì xem nhiều lần khiến người thắng giả xuất hiện nhiều hơn hẳn 5%',
        'Dừng thí nghiệm, vì kết quả tới sớm như vậy lúc nào cũng sai',
      ],
      answer: 2,
      explanation: 'Mức 5% áp dụng cho một lần xem duy nhất vào thời điểm đã định. Nếu tác động là thật thì ngày 14 nó sẽ còn rõ hơn. Guardrail thì khác: có thể kiểm tra mỗi ngày, để ngăn thiệt hại.',
    },
    {
      question: '45% lượt đánh giá là tốt. Một mẫu ngẫu nhiên do con người đọc cho thấy 78% vấn đề đã được giải quyết. Hai con số này khớp với nhau thế nào?',
      options: [
        'Khách không hài lòng đánh giá nhiều hơn, nên lượt đánh giá mô tả những người đánh giá chứ không phải mọi khách',
        'Người xem lại quá dễ tính, vì lượt đánh giá tới từ chính khách hàng',
        'Một trong hai con số chắc chắn tính sai',
        'Mẫu ngẫu nhiên quá nhỏ để so với lượt đánh giá',
      ],
      answer: 0,
      explanation: 'Lượt đánh giá là một mẫu tự chọn lấy mình. Chúng hữu ích để tìm những cuộc trò chuyện đáng đọc. Còn muốn có tỷ lệ, hãy dùng một mẫu ngẫu nhiên hoặc một kết quả có ở mọi khách hàng.',
    },
    {
      question: 'Cả tháng không phát hành gì, nhưng điểm judge hằng tuần giảm sáu điểm. Bạn cho judge chấm lại 100 câu trả lời đã lưu từ hai tháng trước, và chúng nhận đúng điểm như hồi đó. Điều đó loại trừ khả năng nào?',
      options: [
        'Câu hỏi của khách hàng đã thay đổi',
        'Nhà cung cấp đã thay đổi mô hình của trợ lý',
        'Có một vấn đề thật nào đó',
        'Judge đã thay đổi',
      ],
      answer: 3,
      explanation: 'Câu trả lời như cũ, điểm như cũ: dụng cụ vẫn đo như trước. Tiếp theo, hãy gửi một bộ câu hỏi cũ cố định cho trợ lý. Nếu câu trả lời mới kém hơn, mô hình của nó đã dịch chuyển. Nếu không, chính câu hỏi trên production đã thay đổi.',
    },
    {
      question: 'Một phiên bản mới chạy shadow trên 5.000 yêu cầu và trông hoàn hảo. Tới canary thì việc đặt lịch thất bại. Sao lại có thể như vậy?',
      options: [
        'Chạy shadow chỉ dùng câu hỏi nhân tạo',
        'Khi chạy shadow, tool đặt lịch đã được thay bằng một stub chấp nhận mọi đầu vào',
        'Canary lúc nào cũng kém tin cậy hơn chạy shadow',
        'Lần chạy shadow quá ngắn để đạt mức ý nghĩa',
      ],
      answer: 1,
      explanation: 'Tool có ghi thì không được chạy hai lần, nên chạy shadow phải thay chúng. Bất cứ chuyện gì xảy ra phía sau stub đều không nhìn thấy được. Một stub ít nhất biết kiểm tra đầu vào theo schema thật sẽ bắt được nhiều lỗi loại này.',
    },
  ],
};
