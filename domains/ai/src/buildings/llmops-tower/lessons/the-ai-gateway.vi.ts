import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Một cửa cho mọi mô hình' },
    {
      type: 'p',
      text: 'Tính năng AI đầu tiên của một công ty gọi thẳng tới nhà cung cấp, với một khoá nằm trong cấu hình của chính nó. Tới tính năng thứ năm thì đã có năm khoá, năm cách thử lại sau khi lỗi, và không ai nói được nhóm nào gây ra hoá đơn. **AI gateway** là một dịch vụ đứng giữa mọi ứng dụng và mọi mô hình. Ứng dụng gửi yêu cầu tới nó theo một định dạng duy nhất và xin một tuyến như `chat-default`; gateway quyết định mô hình nào, ở nhà cung cấp nào, sẽ trả lời. Nó giữ khoá của các nhà cung cấp, đếm và giới hạn mức dùng của từng nhóm, xử lý sự cố và ghi lại những gì đã xảy ra.',
    },
    {
      type: 'stack',
      title: 'Một yêu cầu đi qua những gì trên đường vào',
      layers: [
        { label: 'Ai đang hỏi', detail: 'mỗi ứng dụng và môi trường một khoá; khoá của nhà cung cấp ở lại bên trong', tone: 'primary' },
        { label: 'Có được phép không', detail: 'ngân sách tháng, số token mỗi phút, các mô hình được dùng', tone: 'primary' },
        { label: 'Thứ gì được ra khỏi nhà', detail: 'tên người, số thẻ, bí mật được thay thế, hoặc yêu cầu bị từ chối', tone: 'warn' },
        { label: 'Đã có câu trả lời chưa', detail: 'cache khớp chính xác hoặc theo ngữ nghĩa; xem bài sau', tone: 'accent' },
        { label: 'Đi đâu', detail: 'tuyến, phiên bản prompt, timeout, thử lại, fallback', tone: 'accent' },
        { label: 'Chuyện gì đã xảy ra', detail: 'một span có mô hình, token, thời gian, chi phí và kết quả', tone: 'muted' },
      ],
    },
    { type: 'heading', text: 'Giới hạn theo yêu cầu và theo token' },
    {
      type: 'p',
      text: 'Một dịch vụ web bình thường giới hạn số yêu cầu mỗi giây, vì các yêu cầu của nó nặng gần như nhau. Yêu cầu gửi tới mô hình thì không: một câu chat có thể chứa 800 token, một hợp đồng 40.000. Vì vậy các nhà cung cấp đặt nhiều giới hạn cùng lúc, số yêu cầu mỗi phút và số token mỗi phút, thường tách riêng đầu vào và đầu ra. Chạm giới hạn nào trước thì nhận mã 429 vì giới hạn đó. Gateway cũng cần hai thước đo này cho các nhóm trong nhà, nếu không một việc chạy đêm đọc tài liệu sẽ lấy hết token của cuộc chat mà khách đang chờ.',
    },
    {
      type: 'p',
      text: 'Cơ chế thường dùng là **token bucket** (xô token). Một cái xô được rót đều với tốc độ cố định cho tới khi đầy, và mỗi yêu cầu múc ra đúng số token nó cần. Không đủ thì yêu cầu phải chờ hoặc bị từ chối. Tốc độ rót quyết định mức trung bình, dung tích quyết định một đợt dồn dập được phép lớn tới đâu. Vì thế một giới hạn ghi là “600.000 token mỗi phút” vẫn có thể từ chối yêu cầu ngay trong một phút vắng, khi nhiều yêu cầu tới trong cùng một giây.',
    },
    {
      type: 'code',
      title: 'Tính tay một token bucket',
      code: `giới hạn   600,000 token mỗi phút = 10,000 mỗi giây
dung tích   60,000 token            (đợt dồn lớn nhất)
yêu cầu     12,000 đầu vào + 1,000 giữ chỗ cho câu trả lời = 13,000

lúc     yêu cầu   trong xô        còn lại
0.0 s   1         60,000          47,000
0.0 s   2         47,000          34,000
0.0 s   3         34,000          21,000
0.0 s   4         21,000           8,000
0.0 s   5          8,000          từ chối: thiếu 5,000
0.5 s   5         13,000               0   5,000 / 10,000 mỗi giây = 0.5 s`,
    },
    {
      type: 'p',
      text: 'Không ai biết trước câu trả lời sẽ dài bao nhiêu. Vì vậy gateway giữ chỗ cho câu trả lời dài nhất mà yêu cầu cho phép, rồi trả lại phần thừa sau đó. Ứng dụng nào đặt mức tối đa này là 32.000 cho những câu trả lời 300 token thì đang chiếm chỗ gấp trăm lần phần nó dùng. Có nhà cung cấp cũng đếm như vậy, có nhà cung cấp thì không, nên hãy đọc trang về rate limit (giới hạn tốc độ) của từng bên. Ngoài giới hạn theo phút, hãy cho mỗi nhóm một **ngân sách theo tháng**, có cảnh báo ở mức một nửa và 80 phần trăm, và quyết định trước điều gì xảy ra ở mức 100 phần trăm: từ chối, hay chuyển sang một tuyến rẻ hơn.',
    },
    { type: 'heading', text: 'Timeout, thử lại, và cái giá của chúng' },
    {
      type: 'p',
      text: 'Một con số timeout là không đủ. Với câu trả lời dạng luồng (streaming) có ba chiếc đồng hồ: thời gian tới mẩu đầu tiên, khoảng lặng dài nhất giữa hai mẩu, và cả câu trả lời. Hai cái đầu có thể ngắn, vì một luồng sau mười giây còn chưa bắt đầu thì hiếm khi bắt đầu nữa. Câu trả lời không theo luồng chỉ có chiếc đồng hồ thứ ba, và nó phải dài hơn câu trả lời bình thường dài nhất: với 80 token mỗi giây, 2.000 token mất 25 giây. Một timeout chọn cho chat sẽ cắt ngang mọi tài liệu dài. Ngược lại, thư viện client phổ biến mặc định chờ **mười phút**, điều mà không ai trong một cuộc chat chịu làm.',
    },
    {
      type: 'table',
      head: ['Nhận được gì', 'Thử lại?', 'Ghi chú'],
      rows: [
        ['429, quá nhiều yêu cầu', 'có, để lát nữa', 'Chờ đúng thời gian ghi trong header `retry-after`. Nếu 429 do hết ngân sách tháng thì chờ cũng không hết.'],
        ['500, 502, 503, hoặc “overloaded”', 'có', 'Với khoảng nghỉ tăng dần và ngẫu nhiên; thường hai lần là đủ trước khi dùng fallback.'],
        ['Timeout trước mẩu đầu tiên', 'một lần', 'Nhà cung cấp có thể vẫn đang làm lần thử đầu, và có thể vẫn tính tiền.'],
        ['Luồng đứt giữa chừng', 'chỉ khi chưa hiện gì', 'Lần thử mới viết ra một văn bản khác. Nó không viết tiếp được bản cũ.'],
        ['400, 401, 403, 404', 'không bao giờ', 'Yêu cầu y hệt sẽ lại hỏng. 404 có thể nghĩa là mô hình đã bị ngừng cung cấp.'],
        ['Từ chối trả lời hoặc sai định dạng', 'không thử mù quáng', 'Đây là một câu trả lời, không phải lỗi mạng. Xưởng Prompt hướng dẫn cách sửa.'],
      ],
    },
    {
      type: 'p',
      text: 'Giữa hai lần thử, bên gọi phải chờ, lần sau lâu gấp đôi lần trước cho tới một mức trần: 0,5, 1, 2, 4, 8, 8 giây. Đó là các mức trần. Khoảng nghỉ thật được rút ngẫu nhiên từ không tới mức trần, gọi là **full jitter**. Thiếu nó, một nghìn bên gọi cùng hỏng một lúc sẽ cùng quay lại một lúc. Ba lần thử lại chờ trung bình 0,25 + 0,5 + 1 = 1,75 giây. Khu phố Microservice trên đảo Backend cho thấy một cơn bão thử lại như vậy giữ một dịch vụ nằm bẹp ra sao.',
    },
    {
      type: 'code',
      title: 'Vì sao ở đây thử lại không miễn phí',
      code: `giá            $4 mỗi triệu token đầu vào, $20 mỗi triệu token đầu ra (bịa ra)
tài liệu       12,000 token vào, 1,500 token ra
một câu        12,000 × $4/M + 1,500 × $20/M = $0.048 + $0.030 = $0.078

bị cắt khi đã viết 80% câu trả lời
mất trắng      12,000 × $4/M + 1,200 × $20/M = $0.048 + $0.024 = $0.072

ba lớp, mỗi lớp thử lại 2 lần
hàng đợi 3 × thư viện client 3 × gateway 3 = 27 lần thử
nếu lần nào cũng bị cắt mà vẫn tính đủ tiền: 27 × $0.078 = $2.11`,
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Chỉ thử lại ở một lớp',
      text: 'Thư viện client của các nhà cung cấp lớn mặc định tự thử lại hai lần, và ít nhóm để ý. Nếu gateway đã thử lại, hãy đặt thư viện về không. Nếu hàng đợi giao lại việc, đó cũng là thử lại. Số lần thử của các lớp **nhân với nhau**, trong khi lớp nào cũng tin rằng mình đang cẩn thận. Lớp bảo vệ thứ hai là hạn mức thử lại (retry budget): chẳng hạn không quá một lần thử lại trên mười yêu cầu của một tuyến, dù chuyện gì xảy ra.',
    },
    { type: 'heading', text: 'Một mô hình khác làm lối thoát' },
    {
      type: 'p',
      text: 'Sau lần thử cuối cùng, **fallback** (phương án dự phòng) gửi yêu cầu tới một mô hình khác. Nó phải nằm ở nhà cung cấp khác hoặc khu vực khác, nếu không nó sẽ hỏng cùng lúc với mô hình thứ nhất. **Circuit breaker** (cầu dao) làm cho việc này nhanh: sau vài lần hỏng liên tiếp, gateway ngừng hẳn việc thử mô hình thứ nhất, và cứ nửa phút lại cho đúng một yêu cầu thử đi qua. Khi yêu cầu đó thành công, cầu dao đóng lại.',
    },
    {
      type: 'sequence',
      title: 'Hỏng, ngắt cầu dao, quay về',
      actors: ['Chat', 'Gateway', 'North', 'South'],
      messages: [
        { from: 0, to: 1, label: 'yêu cầu 1' },
        { from: 1, to: 2, label: 'thử', note: '8 giây không có mẩu đầu tiên, lần hỏng thứ năm liên tiếp' },
        { from: 1, to: 3, label: 'fallback', note: 'cầu dao của North mở' },
        { from: 3, to: 0, label: 'trả lời, mẩu đầu tiên sau khoảng 9 giây' },
        { from: 0, to: 1, label: 'yêu cầu 2' },
        { from: 1, to: 3, label: 'đi thẳng', note: 'không thử ở North, không mất thời gian' },
        { from: 1, to: 2, label: 'yêu cầu thử sau 30 giây', note: 'nếu thành công, cầu dao đóng lại' },
      ],
    },
    {
      type: 'p',
      text: 'Mô hình thứ hai không phải bánh xe dự phòng cứ lắp vào là vừa. Trước khi đưa nó vào cấu hình, hãy thử nó với mọi thứ mà tuyến của bạn dùng: prompt (có thể nó cần phiên bản riêng), định nghĩa tool và schema đầu ra, độ dài ngữ cảnh, và chất lượng trên bộ đánh giá của bạn. Cũng cần kiểm tra xem hợp đồng có cho phép gửi dữ liệu tới đó không. Sau đó, ngày nào cũng gửi cho nó một phần nhỏ lưu lượng thật, một hai phần trăm. Một tuyến chỉ chạy khi khẩn cấp thường đã hỏng từ trước khi chuyện khẩn cấp xảy ra.',
    },
    { type: 'heading', text: 'Luồng, dữ liệu cá nhân và nhật ký' },
    {
      type: 'list',
      ordered: false,
      items: [
        '**Streaming.** Mọi proxy nằm giữa mô hình và trình duyệt đều có thể gom dữ liệu lại rồi mới chuyển đi. Với nginx, `proxy_buffering off` hoặc header phản hồi `X-Accel-Buffering: no` sẽ tắt việc này cho một tuyến. Hãy nâng cả read timeout của nó: mặc định 60 giây được tính cho khoảng lặng giữa hai mẩu dữ liệu, và một mô hình suy nghĩ hai phút thì im lặng suốt hai phút đó.',
        '**Mã trạng thái.** Một luồng trả về 200 ngay khi bắt đầu. Lỗi xảy ra sau đó đến dưới dạng một sự kiện bên trong luồng. Dashboard chỉ đếm mã trạng thái sẽ không thấy nó.',
        '**Dữ liệu cá nhân.** Thay tên và số trước khi yêu cầu rời đi giúp giảm rủi ro. Bộ lọc sẽ bỏ sót một số và thay nhầm một số mà mô hình cần, nên hãy đo cả hai trên văn bản của chính bạn, và đừng coi bộ lọc là giấy phép để gửi bất cứ thứ gì.',
        '**Nhật ký kiểm toán (audit log).** Ai gọi mô hình nào, lúc nào, với phiên bản prompt và luật nào, kết quả ra sao. Hãy cất nội dung câu chữ tách riêng khỏi nó, với quyền truy cập chặt hơn và thời hạn lưu ngắn hơn. Chỗ rò rỉ thường chính là nhật ký.',
      ],
    },
    { type: 'heading', text: 'Tự làm, mua, hay chưa cần' },
    {
      type: 'table',
      head: ['', 'Thư viện trong từng dịch vụ', 'Gateway có sẵn', 'Gateway tự viết'],
      rows: [
        ['Hợp với', 'một hai tính năng, một nhóm', 'nhiều nhóm, nhu cầu thông thường', 'luật lệ khác thường, lưu lượng rất lớn'],
        ['Bạn được', 'bắt đầu trong một ngày', 'khoá, giới hạn, tuyến, nhật ký mà không phải viết', 'đúng thứ bạn cần'],
        ['Bạn trả giá bằng', 'giới hạn và chi phí không ai nhìn thấy toàn cảnh', 'phụ thuộc vào một thứ luôn chậm hơn tính năng mới của nhà cung cấp', 'người bảo trì nó trong nhiều năm'],
        ['Kiểm tra trước', 'khoá đang nằm ở đâu', 'prompt được lưu ở đâu, khi nó hỏng thì sao, nó xử lý luồng thế nào', 'liệu các gateway có sẵn có thật sự không làm được không'],
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Cánh cửa cũng có thể kẹt',
      text: 'Gateway là điểm hỏng duy nhất của mọi tính năng AI bạn có. Hãy chạy nhiều bản, để trạng thái của nó (xô, cầu dao, ngân sách) trong một kho mà khi kho đó hỏng thì yêu cầu vẫn chạy, và quyết định trước: khi không đọc được ngân sách thì cho qua hay chặn lại. Vài mili giây của riêng nó không đáng kể so với mô hình. Độ sẵn sàng của nó thì rất đáng kể.',
    },
  ],
  check: [
    {
      question: 'Một nhóm có xô dung tích 30.000 token, được rót 5.000 token mỗi giây. Xô đang đầy thì ba yêu cầu, mỗi cái 14.000 token, tới cùng một lúc. Điều gì xảy ra?',
      options: [
        'Cả ba đều qua, vì giới hạn là 300.000 token mỗi phút',
        'Hai cái qua; cái thứ ba phải chờ 2,4 giây',
        'Hai cái qua; cái thứ ba phải chờ 2,8 giây',
        'Một cái qua; hai cái kia chờ tới khi xô đầy trở lại',
      ],
      answer: 1,
      explanation: 'Sau hai yêu cầu còn 2.000 token. Cái thứ ba cần 14.000, tức là thiếu 12.000, và với 5.000 mỗi giây thì mất 2,4 giây. Xô không cần phải đầy trở lại, và giới hạn theo phút không nói gì về một khoảnh khắc.',
    },
    {
      question: 'Một dịch vụ viết báo cáo dài, không dùng streaming, mất gần hết báo cáo kể từ khi timeout được đặt thành 10 giây, và chi phí lại tăng. Điều gì giải thích được cả hai?',
      options: [
        'Nhà cung cấp thu phí cho những kết nối bị đóng sớm',
        'Timeout ngắn khiến mô hình viết câu trả lời dài hơn',
        'Báo cáo cần hơn 10 giây; mỗi lần thử bị cắt ngang, có thể vẫn bị tính tiền, rồi lại được lặp lại',
        'Rate limit đếm kết nối bị đóng hai lần, nên yêu cầu bị từ chối',
      ],
      answer: 2,
      explanation: 'Không có streaming thì timeout phải bao trùm cả câu trả lời. Nhà cung cấp thường viết xong và tính tiền thứ không ai nhận được, và mỗi lần thử lại lặp lại khoản mất đó. Timeout dài hơn cho riêng tuyến này, hoặc streaming kèm timeout cho mẩu đầu tiên, sẽ loại bỏ nguyên nhân.',
    },
    {
      question: 'Thư viện client thử lại hai lần, gateway thử lại ba lần, và hàng đợi giao một việc hai lần. Trong trường hợp xấu nhất, một việc gây ra bao nhiêu lần gọi tới nhà cung cấp?',
      options: ['24', '7', '12', '18'],
      answer: 0,
      explanation: 'Thử lại là số lần thử thêm: 3 lần của thư viện nhân 4 lần ở gateway nhân 2 lần giao thành 24. Cộng các con số lại sẽ ra một kết quả trông vô hại, và đó là lý do phép nhân này hay bị bỏ qua.',
    },
    {
      question: 'Một luồng bị đứt sau khi người dùng đã đọc được hai câu. Phản ứng nào là hợp lý?',
      options: [
        'Gửi lại đúng yêu cầu đó và nối văn bản mới vào sau văn bản cũ',
        'Chuyển sang mô hình fallback để nó viết tiếp từ đúng chữ đang dở',
        'Nâng timeout cho mẩu đầu tiên rồi chờ',
        'Báo rằng câu trả lời đã bị gián đoạn và mời bắt đầu lại',
      ],
      answer: 3,
      explanation: 'Lần thử mới tạo ra một văn bản mới, không khớp với những câu đã hiện, dù mô hình nào viết. Tự động thử lại chỉ an toàn khi chưa có gì được chuyển đi. Còn timeout cho mẩu đầu tiên thì đã được đáp ứng từ trước rồi.',
    },
    {
      question: 'Đâu là cách chuẩn bị tốt nhất cho ngày phải dùng tới mô hình fallback?',
      options: [
        'Viết tài liệu về cách chuyển, để ai đó có thể làm bằng tay',
        'Chọn mô hình lớn hơn của cùng nhà cung cấp, vì nó giỏi hơn',
        'Đánh giá nó trên bộ kiểm thử của chính tuyến đó và ngày nào cũng gửi cho nó một phần nhỏ lưu lượng thật',
        'Đặt số lần thử lại đủ cao để không bao giờ phải dùng fallback',
      ],
      answer: 2,
      explanation: 'Một tuyến được dùng hằng ngày sẽ cho thấy ngay khi khoá hết hạn, schema không được hỗ trợ hay chất lượng giảm. Mô hình khác của cùng nhà cung cấp sẽ hỏng cùng lúc với mô hình đầu, còn thử lại nhiều hơn chỉ kéo dài sự cố cho những người đang chờ.',
    },
  ],
};
