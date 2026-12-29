import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Từ trang web tới văn bản huấn luyện' },
    {
      type: 'p',
      text: 'Mô hình ngôn ngữ bắt đầu là những con số ngẫu nhiên, và trở nên hữu ích nhờ dự đoán token kế tiếp của một văn bản cực lớn. Giai đoạn đầu tiên và tốn kém nhất này gọi là **pretraining** (tiền huấn luyện). Văn bản lấy từ dữ liệu thu thập trên web, sách, code và bài báo khoa học, và phần lớn nguyên liệu thô bị bỏ đi. Những gì còn lại quyết định kết quả nhiều hơn bất cứ chi tiết nào của kiến trúc.',
    },
    {
      type: 'table',
      head: ['Bước', 'Loại bỏ gì', 'Điều gì có thể sai'],
      rows: [
        ['Trích văn bản', 'menu, thông báo cookie, mã đánh dấu', 'bảng và công thức bị vỡ'],
        ['Nhận diện ngôn ngữ', 'trang viết bằng ngôn ngữ bạn không cần', 'văn bản ngắn và phương ngữ bị xếp nhầm'],
        ['Lọc theo quy tắc', 'danh sách từ, trang hỏng, đoạn lặp vô tận', 'thơ, code và danh sách trông cũng như bị hỏng'],
        ['Bộ phân loại chất lượng', 'những gì không giống các ví dụ tốt', 'gu của người chọn ví dụ trở thành gu của mô hình'],
        ['**Khử trùng lặp**', 'bản sao và bản gần giống', 'quá gắt: các biến thể chính đáng biến mất'],
        ['Riêng tư và giấy phép', 'dữ liệu cá nhân, văn bản không được phép dùng', 'bộ lọc bỏ sót, nên phải ghi lại nguồn gốc'],
        ['Phối trộn', 'không bỏ gì; định tỷ lệ code, toán và các ngôn ngữ', 'nguồn nhỏ lặp lại quá nhiều sẽ bị học thuộc'],
      ],
    },
    {
      type: 'p',
      text: 'Khử trùng lặp được in đậm là có lý do. Một trang xuất hiện một nghìn lần thì nặng gấp một nghìn lần, mô hình học thuộc lòng nó, và các bản sao của dữ liệu kiểm tra lọt vào văn bản huấn luyện. Bản sao y hệt thì tìm bằng hash. Với bản gần giống, **MinHash** so sánh các tập cụm từ ngắn: mỗi tài liệu có một chữ ký gồm nhiều hash nhỏ, và tỷ lệ hash bằng nhau ước lượng độ chồng lấp `s` của hai tập. Để khỏi phải so mọi cặp, chữ ký được cắt thành `b` dải, mỗi dải `r` hash, và chỉ những tài liệu trùng nhau trọn vẹn ít nhất một dải mới là ứng viên. Xác suất của việc đó là `1 − (1 − sʳ)ᵇ`.',
    },
    {
      type: 'code',
      title: 'Ai trở thành ứng viên, với 14 dải mỗi dải 8 hash',
      code: `độ chồng lấp s       0.50    0.60    0.70    0.75    0.80    0.90
khả năng bị phát hiện 5%     21%     56%     77%     92%    99.96%

một bậc thoải: ít dải và dải dài hơn thì bậc dời sang phải, nhiều dải hơn thì dời sang trái`,
    },
    { type: 'heading', text: 'Con số duy nhất được làm nhỏ lại' },
    {
      type: 'p',
      text: 'Sau mỗi token, mô hình gán xác suất cho từng token có thể tới tiếp theo. Loss chỉ nhìn vào một trong số đó: token đã thật sự tới. **Cross-entropy** là trung bình của `−ln p` trên mọi vị trí. Xác suất bằng 1 thì không mất gì, xác suất nhỏ thì mất nhiều. **Perplexity** là `e` mũ loss, và đọc được như số lựa chọn: perplexity bằng 3 nghĩa là mô hình phân vân như thể phải chọn giữa ba token có khả năng ngang nhau.',
    },
    {
      type: 'code',
      title: 'Bốn dự đoán',
      code: `xác suất của token đã tới              1/2      1/4      1/8      1/2
−ln p                                0.693    1.386    2.079    0.693     trung bình 1.213 nat
−log2 p                                  1        2        3        1     trung bình 1.75 bit

perplexity = e^1.213 = 2^1.75 = 3.36`,
    },
    {
      type: 'list',
      items: [
        '**Lúc bắt đầu** mọi token có khả năng gần như nhau, nên loss phải gần `ln V`: 3,76 với 43 ký tự của mô hình tí hon ở đây, 11,76 với bộ từ vựng 128.256 mục. Lần chạy bắt đầu cao hơn hẳn mức đó là do khởi tạo kém.',
        '**Lúc kết thúc** loss không về không, vì ngôn ngữ không thể đoán trước hoàn toàn. Loss đẹp quá mức nghĩa là đáp án rò rỉ vào đầu vào, hoặc mô hình đã từng thấy văn bản đó.',
        '**Giữa các mô hình** chỉ so được loss khi cùng tokenizer và cùng văn bản kiểm tra. Token dài hơn thì khó đoán hơn và cho loss trên mỗi token cao hơn mà không hề kém hơn.',
      ],
    },
    { type: 'heading', text: 'Lớn bao nhiêu, và trong bao lâu' },
    {
      type: 'p',
      text: 'Khối lượng tính của một lần huấn luyện ước lượng được trong một dòng. Mỗi tham số tham gia khoảng một phép nhân và một phép cộng cho mỗi token, tức 2 phép tính ở chiều đi. Chiều về cần khoảng gấp đôi, vì phải tính gradient cho cả đầu vào lẫn trọng số. Tổng cộng là **`6 · N · D`** phép tính dấu phẩy động cho `N` tham số và `D` token. Điểm attention được tính thêm vào; với ngữ cảnh dài, phần này không nhỏ.',
    },
    {
      type: 'code',
      title: 'Cùng một ước lượng ở bốn cỡ',
      code: `                         N               D              6·N·D
mô hình tí hon ở đây     15,136          128,000        1.16 × 10¹⁰     vài giây trên laptop
mô hình ngôn ngữ nhỏ     1 tỷ            20 tỷ          1.2 × 10²⁰      xem bên dưới
Chinchilla (2022)        70 tỷ           1.4 nghìn tỷ   5.9 × 10²³
Llama 3 405B (2024)      405 tỷ          15.6 nghìn tỷ  3.8 × 10²⁵      báo cáo ghi 3.8 × 10²⁵

một H100: 989 × 10¹² phép tính/s ở BF16 theo datasheet, thực tế có lẽ được 40%
1.2 × 10²⁰ ÷ (0.4 × 989 × 10¹²) = 303,000 s = 84 giờ trên một GPU, 10.5 giờ trên tám GPU`,
    },
    {
      type: 'p',
      text: 'Với ngân sách cố định, bạn có thể huấn luyện một mô hình lớn trong thời gian ngắn hoặc một mô hình nhỏ thật lâu. Bài báo Chinchilla năm 2022 thử nhiều tổ hợp và thấy rằng kích thước và dữ liệu nên tăng cùng nhau. Mô hình của chính họ, 70 tỷ tham số và 1,4 nghìn tỷ token, đại diện cho quy tắc ước lượng còn lại tới nay: **khoảng 20 token cho mỗi tham số**. Với `D = 20 · N`, ngân sách là `C = 120 · N²`, nên ngân sách gấp mười chỉ cho mô hình lớn gấp khoảng ba lần, huấn luyện trên lượng văn bản gấp ba.',
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Điều quy tắc này không nói',
      text: 'Nó giảm chi phí huấn luyện, không phải chi phí sử dụng. Một mô hình nhỏ được huấn luyện vượt xa quy tắc thì kém hiệu quả vào ngày hoàn thành và rẻ hơn mọi ngày sau đó. Báo cáo Llama 3 nói rằng các mô hình nhỏ của họ được cố ý huấn luyện lâu hơn nhiều so với mức tối ưu về tính toán: 15 nghìn tỷ token cho 8 tỷ tham số là gần 1.900 token mỗi tham số. Hệ số 20 cũng phụ thuộc vào dữ liệu và công thức huấn luyện, nên các dự án nghiêm túc tự đo nó bằng một loạt lần chạy nhỏ.',
    },
    { type: 'heading', text: 'Một mô hình trên nhiều máy' },
    {
      type: 'p',
      text: 'Với Adam ở FP32, mỗi tham số cần 16 byte khi huấn luyện: trọng số, gradient của nó và hai trung bình trượt, mỗi thứ 4 byte. Với 8 tỷ tham số, đó là 128 GB khi chưa lưu một activation nào, nhiều hơn bộ nhớ của một H100. Vì vậy phải chia việc ra, và có ba hướng để cắt. Các lần chạy lớn dùng cả ba cùng lúc.',
    },
    {
      type: 'table',
      head: ['', 'Chia cái gì', 'Cái gì phải truyền đi', 'Giới hạn'],
      rows: [
        ['**Data parallel**', 'batch; GPU nào cũng có cả mô hình', 'toàn bộ gradient, mỗi bước một lần', 'mô hình phải vừa bộ nhớ, trừ khi chia cả trọng số và trạng thái optimizer (ZeRO, FSDP)'],
        ['**Tensor parallel**', 'các ma trận bên trong một lớp', 'activation, vài lần trong mỗi lớp', 'cần đường nối nhanh nhất, nên chỉ nằm trong một máy chủ'],
        ['**Pipeline parallel**', 'các lớp, chia theo nhóm', 'activation ở ranh giới giữa các nhóm', 'các chặng phải chờ nhau ở đầu và cuối mỗi batch'],
      ],
    },
    { type: 'heading', text: 'Giữ cho lần chạy sống sót' },
    {
      type: 'p',
      text: '**Mixed precision** (độ chính xác hỗn hợp) làm phần lớn phép tính ở 16 bit, vừa nhanh hơn vừa giảm một nửa lượng truyền. **BF16** có dải giá trị của FP32 nhưng chỉ có 7 bit sau số 1 đứng đầu: ngay sau 1,0 là 1,0078, nên một cập nhật cỡ 0,0001 sẽ biến mất. Vì thế bản thân trọng số được giữ ở FP32 và chỉ các bản sao mới bị làm tròn. FP16 mịn hơn nhưng dừng ở 65.504, và gradient nhỏ thành số không nếu loss không được nhân lên trước.',
    },
    {
      type: 'p',
      text: 'Hàng nghìn GPU không thể chạy nhiều tuần mà không có sự cố. Báo cáo Llama 3 đếm được 419 lần gián đoạn ngoài dự kiến trong 54 ngày, tức cứ 3,1 giờ một lần. **Checkpoint** lưu trọng số, trạng thái optimizer, số bước và vị trí trong dữ liệu. Lưu thường xuyên thì tốn thời gian, lưu thưa thì mất công việc đã làm. Một công thức gần đúng có từ lâu cho khoảng cách tốt nhất là `√(2 · thời gian ghi · thời gian giữa hai sự cố)`.',
    },
    {
      type: 'code',
      title: 'Bao lâu lưu một lần, khi cứ 11,135 giây có một sự cố',
      code: `ghi làm dừng huấn luyện 60 s         khoảng cách √(2 × 60 × 11,135) = 1,156 s ≈ 19 phút
  thời gian dành cho việc ghi        60 / 1,156              = 5.2%
  công việc mất, nửa khoảng mỗi lần  578 / 11,135            = 5.2%

ghi làm dừng huấn luyện 10 s         khoảng cách √(2 × 10 × 11,135) =   472 s ≈  8 phút
  cả hai khoản cộng lại                                      = 4.2%

checkpoint của 8 tỷ tham số kèm hai trung bình trượt: 12 byte mỗi tham số, 96 GB`,
    },
    {
      type: 'table',
      head: ['Đường cong cho thấy', 'Nguyên nhân dễ gặp', 'Phản ứng đầu tiên'],
      rows: [
        ['Loss vọt lên rồi trở lại', 'một batch dữ liệu bất thường', 'ghi log batch đó; giới hạn chuẩn của gradient'],
        ['Loss vọt lên rồi ở lại, hoặc thành NaN', 'learning rate quá cao, tràn số ở FP16', 'quay về checkpoint, giảm learning rate, kiểm tra độ chính xác'],
        ['Loss huấn luyện giảm, validation tăng', 'văn bản bị lặp lại quá nhiều lần', 'thêm dữ liệu hoặc khử trùng lặp kỹ hơn'],
        ['Cả hai thấp một cách đáng ngờ', 'mục tiêu lộ trong đầu vào, hoặc văn bản kiểm tra nằm trong dữ liệu huấn luyện', 'thử mask; tìm phần trùng nhau'],
        ['Loss sau khi khởi động lại khác lúc trước', 'trạng thái optimizer hoặc vị trí dữ liệu không được khôi phục', 'so một bước có và không có khởi động lại'],
      ],
    },
    { type: 'heading', text: 'Khi đề thi nằm sẵn trong sách giáo khoa' },
    {
      type: 'p',
      text: 'Các benchmark công khai nằm trên web, kèm lời giải, với nhiều bản sao. Nếu chúng lọt vào văn bản huấn luyện thì điểm số chỉ đo trí nhớ. Đó là **contamination** (nhiễm dữ liệu kiểm tra), và nhìn vào điểm số thì không thấy được. Trong một nghiên cứu năm 2024 (GSM1k, arXiv 2405.00332), người ta tự viết khoảng 1.200 bài toán phổ thông mới theo phong cách của một benchmark nổi tiếng. Một số họ mô hình kém đi tới 8 điểm trên các bài mới, còn những mô hình mạnh nhất gần như không khác. Hãy tìm trong văn bản huấn luyện những chuỗi từ dài của mọi bộ kiểm tra, ưu tiên bài kiểm tra mới hơn dữ liệu, và giữ kín một phần bài kiểm tra. Thao trường Evaluation nói kỹ về phần còn lại.',
    },
    { type: 'heading', text: 'Những gì pretraining không cho bạn' },
    {
      type: 'p',
      text: 'Mô hình vừa pretraining xong chỉ biết viết tiếp văn bản. Được hỏi một câu, nó có thể đáp bằng ba câu hỏi nữa, vì các danh sách câu hỏi thường nối tiếp như vậy. **Instruction tuning** huấn luyện nó thêm trên các cuộc hội thoại, với loss chỉ tính trên phần trả lời. Sau đó **preference tuning** học từ các phép so sánh xem trong hai câu trả lời người ta thích câu nào hơn. Cả hai chỉ dùng một phần rất nhỏ khối lượng tính của pretraining, và cả hai diễn ra ở Lò Tinh chỉnh.',
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Trước khi tiêu tiền thật',
      text: 'Kiểm tra xem loss đầu tiên có gần ln V không. Cho mô hình học thuộc mười câu: nếu không học nổi thì có lỗi. So một lần chạy nhỏ với một kết quả đã biết. Chạy ba cỡ nhỏ và xem các loss có nằm trên một đường cong trơn không. Cố ý dừng một lần chạy rồi khởi động lại. Xong hết mới bắt đầu lần chạy dài. Phép thử thứ nhất và thứ tư làm được ngay trong lab của toà nhà này trong vài phút.',
    },
  ],
  check: [
    {
      question: 'Một mô hình mới khởi tạo với bộ từ vựng 50.257 mục có loss 10,8 ở bước đầu tiên. Bạn kết luận gì?',
      options: [
        'Learning rate quá cao',
        'Bình thường: ln 50.257 xấp xỉ 10,8',
        'Dữ liệu có nhiều bản trùng',
        'Thiếu mask',
      ],
      answer: 1,
      explanation: 'Khi chưa biết gì, token nào cũng có xác suất gần 1/V, và loss là ln V. Thiếu mask thì sẽ lộ ra muộn hơn, bằng một loss giảm quá thấp.',
    },
    {
      question: 'Ngân sách của bạn tăng 100 lần. Theo quy tắc 20 token mỗi tham số, bạn dùng nó thế nào?',
      options: [
        'Mô hình lớn gấp 100 trên cùng văn bản',
        'Mô hình như cũ trên văn bản gấp 100',
        'Mô hình lớn gấp 50 trên văn bản gấp đôi',
        'Mô hình lớn gấp 10 trên văn bản gấp 10',
      ],
      answer: 3,
      explanation: 'Chi phí là 6·N·D, và N với D tăng cùng nhau. Mười nhân mười là một trăm.',
    },
    {
      question: 'Vì sao trọng số được giữ ở FP32 dù các phép nhân chạy ở BF16?',
      options: [
        'Vì các cập nhật nhỏ sẽ biến mất khi làm tròn ở BF16',
        'Vì BF16 không biểu diễn được số lớn hơn 65.504',
        'Vì GPU không lưu được số BF16 trong bộ nhớ',
        'Vì đằng nào loss cũng phải tính ở FP32',
      ],
      answer: 0,
      explanation: 'Gần 1,0, các số BF16 cách nhau 0,0078. Hàng nghìn bước nhỏ cùng hướng sẽ lần lượt bị làm tròn mất. Giới hạn 65.504 là của FP16.',
    },
    {
      question: 'Một nhà cung cấp công bố perplexity 6 cho mô hình của họ, còn mô hình của bạn đạt 9 trên văn bản của bạn. Phép so sánh này nói lên điều gì?',
      options: [
        'Mô hình của nhà cung cấp tốt hơn một phần ba',
        'Mô hình của bạn cần temperature thấp hơn',
        'Không gì cả, trừ khi cùng tokenizer và cùng văn bản kiểm tra',
        'Mô hình của bạn chưa được huấn luyện đủ lâu',
      ],
      answer: 2,
      explanation: 'Perplexity được tính trên mỗi token của một văn bản cụ thể. Cắt văn bản kiểu khác hoặc dùng văn bản dễ hơn sẽ làm con số thay đổi mà chất lượng không hề đổi.',
    },
    {
      question: 'Tensor parallel thường chỉ nằm trong một máy chủ. Lý do là gì?',
      options: [
        'Các máy chủ khác không biết learning rate',
        'Activation phải được trao đổi vài lần trong mỗi lớp',
        'Gradient sẽ bị tính hai lần',
        'Chỉ một máy chủ ghi được checkpoint',
      ],
      answer: 1,
      explanation: 'Một lớp có ma trận bị chia không thể đi tiếp trước khi các phần của kết quả được ghép lại. Việc đó cần đường nối nhanh nhất có thể, và chúng nằm bên trong máy chủ.',
    },
  ],
};
