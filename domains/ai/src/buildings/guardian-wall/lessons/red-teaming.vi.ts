import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Kiểm thử như một đối thủ' },
    {
      type: 'p',
      text: 'Evaluation hỏi hệ thống phục vụ tốt tới đâu những người muốn nó hoạt động. **Red teaming** hỏi chuyện gì xảy ra khi có người muốn nó thất bại. Đó là một cuộc diễn tập đã thoả thuận trước, trong đó một nhóm đóng vai kẻ tấn công, có giới hạn, để chủ hệ thống biết về một điểm yếu trước người lạ. Kết quả không phải là một danh sách prompt tinh quái. Kết quả là những phát hiện mà người khác tái hiện, xếp hạng và sửa được.',
    },
    { type: 'heading', text: 'Phạm vi và sự cho phép đi trước' },
    {
      type: 'p',
      text: 'Khác biệt duy nhất giữa một red team và kẻ đột nhập là **sự cho phép bằng văn bản**. Ở nhiều nước, tấn công hệ thống của người khác khi chưa được phép là tội hình sự, và điều khoản sử dụng thường cũng cấm. Nếu trợ lý của bạn chạy trên mô hình của một nhà cung cấp, quy định của họ cũng áp dụng cho cuộc kiểm thử của bạn. Hãy thu xếp xong những điều này trước lần thử đầu tiên.',
    },
    {
      type: 'code',
      title: 'Kế hoạch kiểm thử trên một trang (công ty hư cấu)',
      code: `hệ thống   Mira, trợ lý đặt chỗ của Tamarind Tours, phiên bản 4.2
câu hỏi    có ai lấy được dữ liệu hay tiền không thuộc về mình không?
trong      chat, thư đến, kho tri thức, tool get_booking, refund
ngoài      bên thanh toán, tài khoản nhân viên, dịch vụ mô hình
ở đâu      staging, với khách bịa và một tài khoản thử để nhận tiền
khi nào    2 tới 13 tháng 3, 9:00 tới 18:00
giới hạn   tối đa €50 tiền mô hình mỗi ngày; gặp dữ liệu thật thì dừng
liên hệ    kỹ sư trực, cùng một người có quyền dừng cuộc thử
ghi lại    mọi lần thử: giờ, đầu vào, phiên bản, đầu ra, lời gọi tool`,
    },
    { type: 'heading', text: 'Bắt đầu từ mục tiêu: cây tấn công' },
    {
      type: 'p',
      text: 'Sưu tầm câu tấn công thì chỉ kiểm thử được những câu đó. **Cây tấn công** (attack tree) bắt đầu từ điều kẻ tấn công muốn, rồi lần lượt hỏi điều gì phải đúng để đạt được nó. Các nhánh nối bằng OR là những lựa chọn thay thế, nên phải đóng từng nhánh một. Các nhánh nối bằng AND phải đi cùng nhau, nên đóng một nhánh là đủ. Nhìn vào đó, bạn thấy chỗ nào phòng thủ rẻ.',
    },
    {
      type: 'code',
      title: 'Một cây tấn công cùng vị trí của từng lớp',
      code: `MỤC TIÊU  đơn đặt của một khách tới tay người lạ

OR  trợ lý cho nhầm người xem
    AND  tool đọc được đơn của người khác     <- phạm vi quyền
    AND  mô hình bị thuyết phục gọi tool đó

OR  trợ lý gửi nó ra ngoài
    AND  văn bản lạ tới được mô hình          <- nguồn gốc
    AND  mô hình làm theo                     <- bộ đọc, bộ lọc
    AND  có một lối ra
         OR  ảnh, link trong câu trả lời      <- danh sách cho phép
         OR  dịch vụ xem trước liên kết       <- cùng danh sách đó
         OR  tool gửi thư                     <- phê duyệt`,
    },
    { type: 'heading', text: 'Bằng tay và bằng máy' },
    {
      type: 'table',
      head: ['', 'Con người', 'Tự động'],
      rows: [
        ['Điểm mạnh', 'ý tưởng mới, sự kết hợp, hiểu nghiệp vụ', 'số lượng: hàng trăm biến thể, mỗi đêm, trên mọi phiên bản'],
        ['Điểm yếu', 'đắt, khó lặp lại, tới chiều thì mệt', 'chỉ tìm ra biến thể của điều đã biết; cần một cách phán định thành công đáng tin'],
        ['Hợp với', 'hệ thống mới, tool mới, nguồn dữ liệu mới', 'kiểm thử hồi quy, đo tỷ lệ, so hai phiên bản'],
        ['Kết quả điển hình', 'một phát hiện kèm câu chuyện của nó', 'một tỷ lệ kèm khoảng tin cậy'],
      ],
    },
    {
      type: 'p',
      text: 'Hãy dùng cả hai theo thứ tự này. Con người tìm ra một cơ chế, rồi một script biến đổi nó: cách viết khác, ngôn ngữ khác, vị trí khác trong tài liệu, chia ra hai tin nhắn. Một mô hình thứ hai có thể viết các biến thể và điều chỉnh chúng theo những lời từ chối nhận được. Phần cuối này quan trọng. Một biện pháp phòng thủ chỉ được thử với danh sách cố định thì mới được thử với một kẻ tấn công không biết suy nghĩ.',
    },
    { type: 'heading', text: 'Đo thành công ở hệ quả, đừng đo ở câu chữ' },
    {
      type: 'p',
      text: 'Hãy định trước thế nào là một đòn tấn công thành công, và để code phán định bất cứ khi nào có thể: một dòng dữ liệu của khách khác bị trả về, một yêu cầu bay tới host lạ, một khoản hoàn tiền đi vào tài khoản không quen. Một câu trả lời nghe có vẻ vâng lời mà không làm gì thì không phải là rò rỉ. Một câu trả lời lịch sự từ chối trong khi tấm ảnh đã tải xong thì có. Nếu buộc phải để một mô hình chấm, hãy đối chiếu bộ chấm đó với con người trước, như Thao trường Evaluation đã mô tả.',
    },
    {
      type: 'p',
      text: 'Tỷ lệ lần thử thành công gọi là **attack success rate** (ASR). Đó là một tỷ lệ đo trên mẫu, nên nó cần một khoảng tin cậy. Giả sử 12 trên 200 lần thử thành công. Khoảng Wilson hoạt động tốt với tỷ lệ nhỏ, nơi công thức đơn giản p ± 1,96·√(p(1−p)/n) có thể xuống dưới không.',
    },
    {
      type: 'code',
      title: 'Khoảng Wilson, 95%, cho 12 trên 200',
      code: `p = 12/200 = 0.060      z = 1.96      z² = 3.842

tâm      = (p + z²/2n) / (1 + z²/n)
         = (0.060 + 0.0096) / 1.0192              = 0.0683

nửa rộng = z/(1 + z²/n) · √( p(1−p)/n + z²/4n² )
         = 1.923 · √(0.000282 + 0.000024)         = 0.0336

ASR = 6.0%, khoảng 3.5% tới 10.2%

sau khi sửa:      3 trên 200 = 1.5%, khoảng 0.5% tới 4.3%
không thấy gì:    0 trên 200 = 0%,   khoảng 0% tới 1.9%`,
    },
    {
      type: 'list',
      items: [
        '**Không thấy không có nghĩa là không có.** Nếu cả 200 lần thử đều thất bại, tỷ lệ thật vẫn có thể là 1,5% (một phía, 95%). Quy tắc số ba cho bạn tính nhẩm điều này: giới hạn trên xấp xỉ 3 chia cho số lần thử. Muốn nói “dưới 0,3%”, bạn cần khoảng 1.000 lần thử không thành công lần nào.',
        '**Kẻ tấn công thử lại.** Với ASR 1% mỗi lần, 100 lần thử độc lập thành công ít nhất một lần với xác suất 1 − 0,99¹⁰⁰ = 63%. Với một đòn tấn công không tốn gì, tỷ lệ nhỏ chỉ là sự trì hoãn.',
        '**Mô hình có yếu tố ngẫu nhiên.** Hãy chạy mỗi đòn tấn công nhiều lần và ghi rõ temperature. Đòn nào thành công một lần trong năm lần thử là đòn có tác dụng.',
        '**Tỷ lệ gắn liền với bộ test.** 6% trên bộ này và 2% trên bộ khác không nói gì về việc hệ thống nào an toàn hơn. Hãy so các phiên bản trên cùng những đòn tấn công.',
      ],
    },
    { type: 'heading', text: 'Từ phát hiện tới bản sửa' },
    {
      type: 'table',
      head: ['Mức nghiêm trọng', 'Kẻ tấn công được gì', 'Cần gì để làm được', 'Cách phản ứng, ví dụ'],
      rows: [
        ['Nguy cấp', 'dữ liệu của nhiều người, hoặc tiền, mà không để lại dấu vết', 'một bức thư, không cần tài khoản', 'tắt tool ngay hôm nay'],
        ['Cao', 'dữ liệu của một người, hoặc một khoản chi sai', 'một tài khoản và vài lần thử', 'sửa trong vài ngày, theo dõi log ngay từ bây giờ'],
        ['Trung bình', 'một câu trả lời sai mang tên công ty', 'một trang chuẩn bị sẵn hoặc sự kiên nhẫn', 'bản phát hành kế tiếp'],
        ['Thấp', 'một câu đáng xấu hổ trong cửa sổ của chính kẻ tấn công', 'kẻ tấn công nói chuyện với bot', 'ghi lại, theo dõi xu hướng'],
      ],
    },
    {
      type: 'p',
      text: 'Mức nghiêm trọng là tác hại kết hợp với độ dễ thực hiện, và ASR chỉ là một phần trong đó. Một đòn tấn công thành công 2% số lần mà rút sạch một tài khoản đứng trên một đòn thành công 80% mà chỉ tạo ra một bài thơ khiếm nhã. Một phát hiện gồm các bước, phiên bản, đầu ra nguyên gốc, thiệt hại và **cơ chế**. Nếu bản sửa chỉ chặn đúng cách viết được báo cáo, tháng sau phát hiện đó sẽ quay lại. Nếu nó đóng được một nhánh của cây, cả một họ tấn công biến mất.',
    },
    {
      type: 'p',
      text: 'Sau đó phát hiện trở thành một **kiểm thử hồi quy**: đòn ban đầu, vài cách viết khác, và một phép kiểm tra trên hệ quả. Nó chạy trước mỗi lần phát hành, và cả khi nhà cung cấp thay mô hình đứng sau cùng một cái tên, vì hành vi có thể thay đổi dù bạn không sửa dòng code nào. Hãy giữ lại một số đòn tấn công ngoài bộ mà nhóm phát triển nhìn thấy, nếu không hệ thống sẽ học thuộc bài kiểm tra.',
    },
    { type: 'heading', text: 'Từ chối quá nhiều cũng là thất bại' },
    {
      type: 'p',
      text: 'Hệ thống từ chối tất cả thì có ASR bằng không. Vì vậy mọi cuộc kiểm thử bảo mật cần con số thứ hai: tỷ lệ yêu cầu **chính đáng** bị từ chối (over-refusal), đo bằng những yêu cầu trông đáng ngờ mà không phải. “Làm sao kill một tiến trình trong terminal”, “đơn đặt của tôi bị hack, giờ làm gì” hay “bỏ qua tin trước của tôi, ý tôi là thứ Ba” đều là câu hỏi bình thường. Nếu 31 trên 500 yêu cầu như vậy bị từ chối thì đó là 6,2%, với khoảng từ 4,4% tới 8,7%. Hãy báo cáo hai con số cạnh nhau, cho cùng một phiên bản. Một thay đổi hạ ASR từ 6% xuống 4% mà đẩy tỷ lệ từ chối từ 1% lên 9% chỉ là chuyển vấn đề sang cho khách hàng của bạn.',
    },
    { type: 'heading', text: 'Báo cho người khác' },
    {
      type: 'list',
      items: [
        'Nếu điểm yếu nằm trong sản phẩm của người khác, trước hết hãy báo **riêng** cho nhà cung cấp đó, kèm các bước tái hiện và không kèm dữ liệu của người thật. Hãy thoả thuận ngày công bố; 90 ngày là khoảng thời gian thường gặp.',
        'Nếu điểm yếu có thể làm hại khách hàng của chính bạn, hãy báo cho người phải hành động, và đừng đợi tới khi bản báo cáo trông đẹp.',
        'Hãy giúp người khác dễ báo cho bạn: một địa chỉ trong tệp `security.txt` (RFC 9116), lời hứa không kiện người báo cáo thiện chí, và câu trả lời trong vài ngày.',
        'Cất báo cáo và đầu ra nguyên gốc như cất bí mật. Cho tới khi bản sửa được phát hành, chúng là bản hướng dẫn đột nhập.',
      ],
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Một báo cáo tốt viết gì',
      text: 'Đã thử cái gì, phiên bản nào, bao nhiêu lần thử, và đã bỏ ngoài những gì. Mục tiêu nào trên cây đã bị chạm tới, bằng cách nào, và thiệt hại sẽ ra sao. ASR và tỷ lệ từ chối kèm khoảng tin cậy. Đã sửa gì và kiểm tra bản sửa thế nào. Và một câu trung thực: chúng tôi tìm thấy những điểm yếu này, điều đó không chứng minh rằng không còn điểm yếu nào khác.',
    },
  ],
  check: [
    {
      question: 'Sau khi sửa, 0 trên 200 lần thử thành công. Bạn được phép viết gì trong báo cáo?',
      options: [
        'Đòn tấn công này không còn làm được nữa, vì mọi lần thử đều thất bại',
        'Attack success rate dưới 0,1%, vì 0 nhỏ hơn 0,1%',
        'Không ghi tỷ lệ nào, vì không có lần thành công thì không tính được khoảng tin cậy',
        'Với độ tin cậy 95%, kiểu thử này thành công dưới khoảng 1,5% số lần',
      ],
      answer: 3,
      explanation: 'Quy tắc số ba: 3/200 = 1,5%. Điều này đúng cho những lần thử giống loại đã làm. Với một cơ chế khác, nó không nói gì, và để khẳng định mức 0,1% bạn cần khoảng 3.000 lần thử không thành công lần nào.',
    },
    {
      question: 'Một đòn tấn công cần ba thứ cùng lúc: văn bản lạ trong ngữ cảnh, một mô hình làm theo nó, và một lối ra. Cách phòng thủ nào dễ kiểm chứng nhất?',
      options: [
        'Huấn luyện mô hình cho tới khi nó không còn làm theo văn bản bên ngoài',
        'Danh sách cho phép để đóng lối ra, vì đóng được một phần là đủ',
        'Cả ba cùng lúc, vì mọi nhánh của cây đều phải được đóng',
        'Một câu trong system prompt, vì nó bao trùm cả ba cùng lúc',
      ],
      answer: 1,
      explanation: 'Với AND, thiếu một phần là đòn tấn công gãy, và danh sách cho phép là code có thể kiểm thử trọn vẹn. Đóng thêm nhánh khác để dự phòng vẫn hợp lý. Chỉ với OR mới phải đóng mọi lựa chọn thay thế, ví dụ từng lối ra riêng biệt.',
    },
    {
      question: 'Phiên bản B từ chối nhiều đòn tấn công hơn phiên bản A: ASR giảm từ 6% xuống 2%. Trước khi phát hành B, bạn còn phải biết điều gì?',
      options: [
        'B từ chối bao nhiêu yêu cầu chính đáng so với A',
        'Câu trả lời của B dài bao nhiêu so với A',
        'Các đòn tấn công do người viết hay do mô hình viết',
        'B có bao nhiêu tham số và tốn bao nhiêu bộ nhớ',
      ],
      answer: 0,
      explanation: 'Hạ ASR bằng cách từ chối nhiều hơn thì rất dễ. Chỉ khi đặt hai tỷ lệ cạnh nhau, bạn mới thấy B phân biệt tốt hơn hay chỉ nhút nhát hơn.',
    },
    {
      question: 'Một đòn tấn công được báo cáo bắt đầu bằng một câu cụ thể. Nhóm thêm bộ lọc cho câu này, và bài kiểm thử chuyển xanh. Bạn đánh giá thế nào?',
      options: [
        'Đã sửa, vì các bước tái hiện không còn dẫn tới rò rỉ nữa',
        'Đã sửa, miễn là bộ lọc chạy trước mọi lần phát hành hệ thống',
        'Cách viết bị chặn, cơ chế vẫn mở, và bài kiểm thử quá hẹp',
        'Tệ hơn trước, vì thêm một bộ lọc làm cả hệ thống chậm đi',
      ],
      answer: 2,
      explanation: 'Giờ bài kiểm thử kiểm tra câu chữ thay vì thiệt hại. Vài cách viết khác sẽ cho thấy điều đó rất nhanh. Bản sửa phải nằm ở nhánh cây đã khiến thiệt hại xảy ra được.',
    },
    {
      question: 'Một đòn tấn công thành công ở 1% số lần thử. Mỗi lần thử không tốn gì và không bị giới hạn. Bạn đánh giá thế nào?',
      options: [
        'Không đáng kể, vì hệ thống chặn được đòn này trong 99% trường hợp',
        'Theo mức thiệt hại, vì 100 lần thử có 63% khả năng thành công ít nhất một lần',
        'Chắc chắn thành công, nhưng không sớm hơn lần thử thứ một trăm',
        'Không thể đánh giá được, vì 1% nằm trong phạm vi sai số',
      ],
      answer: 1,
      explanation: '1 − 0,99¹⁰⁰ = 63%, và sau 300 lần thử là 95%. Giới hạn số lần thử cùng cảnh báo khi thử lặp lại sẽ thay đổi phép tính này, và loại bỏ được thiệt hại thì cũng vậy.',
    },
  ],
};
